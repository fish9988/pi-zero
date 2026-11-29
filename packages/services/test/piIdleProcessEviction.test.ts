import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDisabledBotsService,
  createDisabledCloudContentService,
  createDisabledHighspeedCardService,
  createDisabledMarketingTouchService,
  createDisabledOffPeakTaskService,
} from "#src/pi-runtime/adapters/piDisabledCommercialServices.js";
import {
  DEFAULT_PI_IDLE_TTL_MS,
  DEFAULT_PI_MAX_LIVE_IDLE_PROCESSES,
  resolvePiIdleProcessPolicy,
  selectIdleProcessesToEvict,
  type PiLiveProcessCandidate,
} from "#src/pi-runtime/domain/piIdleEvictionPolicy.js";
import { PiIdleProcessReaper } from "#src/pi-runtime/adapters/piIdleProcessReaper.js";
import { PiModelCatalog } from "#src/pi-runtime/adapters/piModelCatalog.js";
import { getActivePiProcessCount } from "#src/pi-runtime/adapters/piProcessRegistry.js";
import { setTestPiOverride } from "#src/pi-runtime/adapters/piDiscover.js";
import { PiWorkspaceHub } from "#src/pi-runtime/adapters/piWorkspaceHub.js";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const FAKE_PI_PATH = resolve(import.meta.dirname, "fixtures/fake-pi/fake-pi.mjs");

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 10_000,
  intervalMs = 25,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

afterEach(() => {
  setTestPiOverride(null);
});

describe("P0-1: Pi idle process eviction policy (domain)", () => {
  it("resolves defaults and parses environment overrides safely", () => {
    expect(resolvePiIdleProcessPolicy()).toMatchObject({
      maxLiveIdleProcesses: DEFAULT_PI_MAX_LIVE_IDLE_PROCESSES,
      idleTtlMs: DEFAULT_PI_IDLE_TTL_MS,
    });

    expect(
      resolvePiIdleProcessPolicy(undefined, {
        PI_ZERO_MAX_IDLE_PROCESSES: "2",
        PI_ZERO_IDLE_TTL_MS: "120000",
      }),
    ).toMatchObject({
      maxLiveIdleProcesses: 2,
      idleTtlMs: 120_000,
    });

    expect(
      resolvePiIdleProcessPolicy(undefined, {
        PI_ZERO_MAX_IDLE_PROCESSES: "off",
        PI_ZERO_IDLE_TTL_MS: "0",
      }),
    ).toMatchObject({
      maxLiveIdleProcesses: Number.POSITIVE_INFINITY,
      idleTtlMs: 0,
    });
  });

  it("evicts expired idle processes by TTL first, then oldest overflow by LRU, while protecting busy and non-evictable sessions", () => {
    const now = 1_000_000;
    const candidates: PiLiveProcessCandidate[] = [
      { workspaceKey: "w1", sessionId: "s-busy-old", lastActivityAt: 100, busy: true, canEvict: true },
      { workspaceKey: "w1", sessionId: "s-no-file", lastActivityAt: 200, busy: false, canEvict: false },
      { workspaceKey: "w1", sessionId: "s-ttl-expired", lastActivityAt: now - 700_000, busy: false, canEvict: true },
      { workspaceKey: "w1", sessionId: "s-lru-oldest", lastActivityAt: now - 50_000, busy: false, canEvict: true },
      { workspaceKey: "w1", sessionId: "s-lru-mid", lastActivityAt: now - 20_000, busy: false, canEvict: true },
      { workspaceKey: "w1", sessionId: "s-lru-newest", lastActivityAt: now - 5_000, busy: false, canEvict: true },
    ];

    const decisions = selectIdleProcessesToEvict(candidates, now, {
      maxLiveIdleProcesses: 2,
      idleTtlMs: 600_000,
      sweepIntervalMs: 60_000,
    });

    expect(decisions).toEqual([
      { workspaceKey: "w1", sessionId: "s-ttl-expired", reason: "ttl" },
      { workspaceKey: "w1", sessionId: "s-lru-oldest", reason: "lru" },
    ]);
  });
});

describe("P0-1: PiIdleProcessReaper scheduling & real fake-pi hibernation/resume", () => {
  it("serializes overlapping sweeps and stops cleanly on dispose", async () => {
    const evicted: string[] = [];
    let live = [
      { workspaceKey: "w", sessionId: "s1", lastActivityAt: 10, busy: false, canEvict: true },
      { workspaceKey: "w", sessionId: "s2", lastActivityAt: 20, busy: false, canEvict: true },
    ];
    const reaper = new PiIdleProcessReaper({
      policy: { maxLiveIdleProcesses: 1, idleTtlMs: 0, sweepIntervalMs: 60_000 },
      host: {
        listLiveProcessCandidates: () => live,
        hibernateSessionIfIdle: async (_w, sessionId) => {
          await new Promise((r) => setTimeout(r, 15));
          evicted.push(sessionId);
          live = live.filter((item) => item.sessionId !== sessionId);
          return true;
        },
      },
    });

    const [first, second] = await Promise.all([reaper.sweepNow(1_000), reaper.sweepNow(1_000)]);
    expect(evicted).toEqual(["s1"]);
    expect(first).toEqual([{ workspaceKey: "w", sessionId: "s1", reason: "lru" }]);
    expect(second).toEqual(first);
    reaper.dispose();
  });

  it("hibernates overflow idle fake-pi processes, preserves history, and transparently wakes up on next prompt", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "pi-idle-evict-"));
    const workspaceDir = join(tempDir, "workspace");
    const agentDir = join(tempDir, "agent");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      PI_CONFIG_DIR: ".pi-test",
    };
    setTestPiOverride(FAKE_PI_PATH);

    const catalog = new PiModelCatalog({ env, defaultCwd: workspaceDir });
    const hub = new PiWorkspaceHub({
      catalog,
      env,
      idleProcessPolicy: {
        maxLiveIdleProcesses: 2,
        idleTtlMs: 300_000,
        sweepIntervalMs: 60_000,
      },
    });

    try {
      const { mkdir } = await import("node:fs/promises");
      await mkdir(workspaceDir, { recursive: true });
      const bucket = hub.getOrCreateWorkspace({ workspacePath: workspaceDir });

      const runTurn = async (sessionId: string, prompt: string, cmdId: string) => {
        const ctrl =
          bucket.sessions.get(sessionId) ??
          hub.createSessionController(bucket, { sessionId });
        const prevAssistantCount = ctrl
          .getRowsRange(undefined, 50)
          .rows.filter((r) => r.kind === "assistantText").length;
        const ack = await ctrl.executeCommand({
          commandId: cmdId,
          clientId: "test-client",
          type: "sendText",
          payload: { text: prompt },
        });
        expect(ack.status).toBe("accepted");
        await waitForCondition(
          () =>
            ctrl.getSummary().phase === "completedSuccess" &&
            ctrl.getRowsRange(undefined, 50).rows.filter((r) => r.kind === "assistantText")
              .length > prevAssistantCount,
        );
        return ctrl;
      };

      const s1 = await runTurn("sess-1", "hello first", "cmd-1");
      const s1FileBefore = s1.getSessionFilePath();
      expect(s1FileBefore).toBeTruthy();

      await new Promise((r) => setTimeout(r, 20));
      const s2 = await runTurn("sess-2", "hello second", "cmd-2");
      await new Promise((r) => setTimeout(r, 20));
      const s3 = await runTurn("sess-3", "hello third", "cmd-3");

      // 上限为 2，第 3 个完成后最早的 sess-1 应自动休眠，sess-2/sess-3 保持存活
      await waitForCondition(() => s1.getLiveClient() === null);
      expect(s2.getLiveClient()).not.toBeNull();
      expect(s3.getLiveClient()).not.toBeNull();

      // 休眠后历史消息与 sessionFile 均完整保留
      const rowsBeforeResume = s1.getRowsRange(undefined, 50).rows;
      expect(rowsBeforeResume.length).toBeGreaterThanOrEqual(2);
      expect(s1.getSessionFilePath()).toBe(s1FileBefore);

      // 给已休眠的 sess-1 再次发消息：无感唤醒新进程并继续同一 sessionFile
      await runTurn("sess-1", "follow up after hibernate", "cmd-4");
      expect(s1.getLiveClient()).not.toBeNull();
      expect(s1.getSessionFilePath()).toBe(s1FileBefore);
      expect(s1.getRowsRange(undefined, 50).rows.length).toBeGreaterThan(rowsBeforeResume.length);

      // 推进时间超过 TTL，所有空闲进程统一休眠
      const futureDecisions = await hub.sweepIdleProcesses(Date.now() + 600_000);
      expect(futureDecisions.length).toBeGreaterThanOrEqual(2);
      expect(s1.getLiveClient()).toBeNull();
      expect(s2.getLiveClient()).toBeNull();
      expect(s3.getLiveClient()).toBeNull();
      expect(getActivePiProcessCount()).toBe(0);
    } finally {
      await hub.disposeAllAndWait();
      catalog.dispose();
      await rm(tempDir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("P0-2: Commercial telemetry, legacy engine switch, and commercial .env cleanup", () => {
  it("removes @arms/rum-electron and @opentelemetry/* from desktop manifest and root patches", async () => {
    const [rootPkg, desktopPkg, envProd, envDev, envExample, servicesNode] = await Promise.all([
      readFile(join(REPO_ROOT, "package.json"), "utf8"),
      readFile(join(REPO_ROOT, "packages/desktop/package.json"), "utf8"),
      readFile(join(REPO_ROOT, ".env.production"), "utf8"),
      readFile(join(REPO_ROOT, ".env.development"), "utf8"),
      readFile(join(REPO_ROOT, ".env.example"), "utf8"),
      readFile(join(REPO_ROOT, "packages/services/src/node.ts"), "utf8"),
    ]);

    expect(rootPkg).not.toContain("@arms/rum-electron");
    expect(desktopPkg).not.toContain("@arms/rum-electron");
    expect(desktopPkg).not.toContain("@opentelemetry/");
    expect(desktopPkg).not.toContain("@larksuiteoapi/node-sdk");

    expect(existsSync(join(REPO_ROOT, "packages/formal-proof"))).toBe(false);
    expect(existsSync(join(REPO_ROOT, "packages/share-ui"))).toBe(false);

    for (const envText of [envProd, envDev, envExample]) {
      expect(envText).not.toContain("zcode.z.ai");
      expect(envText).not.toContain("chat.z.ai");
      expect(envText).not.toContain("api.z.ai");
      expect(envText).not.toContain("client_P8X5CMWmlaRO9gyO-KSqtg");
    }

    expect(servicesNode).not.toContain("ZCODE_AGENT_ENGINE");
  });

  it("provides zero-IO disabled stubs for retired commercial Host services", async () => {
    const marketing = createDisabledMarketingTouchService();
    const cloud = createDisabledCloudContentService();
    const bots = createDisabledBotsService();
    const offPeak = createDisabledOffPeakTaskService();
    const highspeed = createDisabledHighspeedCardService();

    expect((await marketing.query({ locale: "zh-CN" })).deliveries).toEqual([]);
    await expect(cloud.release({ leaseId: "x" })).resolves.toBeUndefined();
    expect((await bots.getConfig()).bots).toEqual([]);
    expect((await offPeak.getCodingPlanSupport()).supported).toBe(false);
    expect((await highspeed.getSnapshot()).card).toBeNull();
  });
});

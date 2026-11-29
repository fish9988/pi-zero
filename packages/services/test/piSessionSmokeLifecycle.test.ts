import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setTestPiOverride } from "#src/pi-runtime/adapters/piDiscover.js";
import { PiModelCatalog } from "#src/pi-runtime/adapters/piModelCatalog.js";
import { getActivePiProcessCount } from "#src/pi-runtime/adapters/piProcessRegistry.js";
import { PiWorkspaceHub } from "#src/pi-runtime/adapters/piWorkspaceHub.js";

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

describe("P2: Fake-Pi core conversation lifecycle smoke", () => {
  it("covers streaming reply, tool execution, mid-flight abort, follow-up turn, and multi-session isolation", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "pi-smoke-lifecycle-"));
    const workspaceDir = join(tempDir, "workspace");
    const agentDir = join(tempDir, "agent");
    await mkdir(workspaceDir, { recursive: true });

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
        maxLiveIdleProcesses: 4,
        idleTtlMs: 300_000,
        sweepIntervalMs: 60_000,
      },
    });

    try {
      const bucket = hub.getOrCreateWorkspace({ workspacePath: workspaceDir });
      const s1 = hub.createSessionController(bucket, { sessionId: "smoke-session-1" });

      // 1. 普通消息 + 流式回复完成
      const ack1 = await s1.executeCommand({
        commandId: "cmd-stream-1",
        clientId: "smoke-client",
        type: "sendText",
        payload: { text: "hello pi smoke" },
      });
      expect(ack1.status).toBe("accepted");

      await waitForCondition(
        () =>
          s1.getSummary().phase === "completedSuccess" &&
          s1.getRowsRange(undefined, 50).rows.some((r) => r.kind === "assistantText"),
      );

      // 2. 工具调用生命周期（tool_execution_start -> tool_execution_end -> assistant reply）
      const prevRowsAfterTurn1 = s1.getRowsRange(undefined, 100).rows.length;
      const ack2 = await s1.executeCommand({
        commandId: "cmd-tools-2",
        clientId: "smoke-client",
        type: "sendText",
        payload: { text: "inspect project [tools:batch]" },
      });
      expect(ack2.status).toBe("accepted");

      await waitForCondition(
        () =>
          s1.getSummary().phase === "completedSuccess" &&
          s1.getRowsRange(undefined, 100).rows.length > prevRowsAfterTurn1 + 1,
      );
      const rowsAfterTools = s1.getRowsRange(undefined, 100).rows;
      expect(rowsAfterTools.some((r) => r.kind === "toolCall")).toBe(true);

      // 3. 慢速流式输出中主动 interrupt 中断，不卡死并回到非运行态
      const ack3 = await s1.executeCommand({
        commandId: "cmd-slow-3",
        clientId: "smoke-client",
        type: "sendText",
        payload: { text: "long streaming reply [slow]" },
      });
      expect(ack3.status).toBe("accepted");

      await waitForCondition(() => s1.getSummary().phase === "running");

      const abortAck = await s1.executeCommand({
        commandId: "cmd-abort-3",
        clientId: "smoke-client",
        type: "stop",
      });
      expect(abortAck.status).toBe("accepted");

      await waitForCondition(() => s1.getSummary().phase !== "running");

      // 4. 中断后二次续聊仍可正常恢复完成
      const prevAssistantAfterAbort = s1
        .getRowsRange(undefined, 100)
        .rows.filter((r) => r.kind === "assistantText").length;
      const ack4 = await s1.executeCommand({
        commandId: "cmd-followup-4",
        clientId: "smoke-client",
        type: "sendText",
        payload: { text: "continue after abort" },
      });
      expect(ack4.status).toBe("accepted");

      await waitForCondition(
        () =>
          s1.getSummary().phase === "completedSuccess" &&
          s1.getRowsRange(undefined, 100).rows.filter((r) => r.kind === "assistantText").length >
            prevAssistantAfterAbort,
      );

      // 5. 同工作区多会话切换与隔离
      const s2 = hub.createSessionController(bucket, { sessionId: "smoke-session-2" });
      const ack5 = await s2.executeCommand({
        commandId: "cmd-s2-1",
        clientId: "smoke-client",
        type: "sendText",
        payload: { text: "independent session two" },
      });
      expect(ack5.status).toBe("accepted");

      await waitForCondition(
        () =>
          s2.getSummary().phase === "completedSuccess" &&
          s2.getRowsRange(undefined, 50).rows.some((r) => r.kind === "assistantText"),
      );

      expect(s1.getSessionFilePath()).not.toBe(s2.getSessionFilePath());
      expect(s2.getRowsRange(undefined, 50).rows.some((r) => r.kind === "toolCall")).toBe(false);
    } finally {
      await hub.disposeAllAndWait();
      catalog.dispose();
      await rm(tempDir, { recursive: true, force: true });
    }

    expect(getActivePiProcessCount()).toBe(0);
  });
});

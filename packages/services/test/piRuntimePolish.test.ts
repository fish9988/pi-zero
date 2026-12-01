import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PROTOCOL_V4_LIMITS,
  parseCommandEnvelope,
  type CommandEnvelope,
} from "@zcode/shared/zcode-protocol-v4";
import { createPiConfigService } from "#src/pi-config/adapters/piConfigService.js";
import type { PiAgentService } from "#src/pi-runtime/contract.js";
import {
  applyPiExtensionUiEvent,
  clearPiSessionExtensionUiState,
  getPiSessionExtensionUiSnapshot,
  subscribePiExtensionUiState,
} from "#src/pi-runtime/adapters/piExtensionUiStateStore.js";
import { PiModelCatalog } from "#src/pi-runtime/adapters/piModelCatalog.js";
import { hydratePiClientInitialState } from "#src/pi-runtime/adapters/piModelSync.js";
import type { PiRpcClient } from "#src/pi-runtime/adapters/piRpcClient.js";
import {
  dispatchPiAuxCommand,
  type PiSessionCommandHost,
} from "#src/pi-runtime/adapters/piSessionCommands.js";
import { applyPiLiveSessionSettingsPatch } from "#src/pi-runtime/adapters/piSessionHydration.js";
import {
  PiSessionIndexScanner,
  encodePiSessionBucketDir,
} from "#src/pi-runtime/adapters/piSessionIndexScanner.js";
import { PiEventProjector } from "#src/pi-runtime/domain/piEventProjector.js";
import { createInitialSessionConfig } from "#src/pi-runtime/domain/piSnapshotFactory.js";
import { extractPartialPiToolArgs } from "#src/pi-runtime/domain/piToolMapper.js";

function createProjector(sessionId = "sess-polish-1"): PiEventProjector {
  return new PiEventProjector({
    sessionId,
    workspacePath: "/tmp/pi-polish-ws",
    logEpoch: "epoch-1",
    attemptId: "attempt-1",
    config: createInitialSessionConfig({
      catalogModels: [],
      defaultThinkingLevel: "medium",
      mode: "build",
    }),
  });
}

async function writeSessionJsonl(input: {
  dir: string;
  fileName: string;
  sessionId: string;
  cwd: string;
  userText: string;
}): Promise<string> {
  await mkdir(input.dir, { recursive: true });
  const filePath = path.join(input.dir, input.fileName);
  const ts = "2026-06-01T10:00:00.000Z";
  const lines = [
    JSON.stringify({
      type: "session",
      version: 3,
      id: input.sessionId,
      timestamp: ts,
      cwd: input.cwd,
    }),
    JSON.stringify({
      type: "message",
      id: "m1",
      parentId: null,
      timestamp: ts,
      message: {
        role: "user",
        content: [{ type: "text", text: input.userText }],
        timestamp: Date.parse(ts),
      },
    }),
  ];
  await writeFile(filePath, `${lines.join("\n")}\n`, "utf8");
  return filePath;
}

describe("Pi runtime streaming & performance polish", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("streams live outputPreview on tool_execution_update for MCP and custom extension tools", () => {
    const projector = createProjector();
    projector.beginUserTurn({
      commandId: "cmd-1",
      clientId: "client-1",
      text: "run mcp search and custom tool",
      nowMs: 1_000,
    });

    projector.applyPiEvent(
      {
        type: "tool_execution_start",
        toolCallId: "tc-mcp-1",
        toolName: "mcp__exa__web_search",
        args: { query: "pi zero" },
      },
      1_010,
    );

    const update1 = projector.applyPiEvent(
      {
        type: "tool_execution_update",
        toolCallId: "tc-mcp-1",
        toolName: "mcp__exa__web_search",
        partialResult: { content: [{ type: "text", text: "Searching 3 sources...\n" }] },
      },
      1_020,
    );
    expect(update1?.deltas.some((d) => d.op === "row.upserted")).toBe(true);

    const runningRow = projector
      .getSnapshot()
      .rows.window.find((r) => r.kind === "toolCall" && r.toolCallId === "tc-mcp-1");
    expect(runningRow?.kind === "toolCall" && runningRow.outputPreview?.text).toBe(
      "Searching 3 sources...\n",
    );

    // 重复相同预览不触发多余 upsert。
    const duplicate = projector.applyPiEvent(
      {
        type: "tool_execution_update",
        toolCallId: "tc-mcp-1",
        toolName: "mcp__exa__web_search",
        partialResult: { content: [{ type: "text", text: "Searching 3 sources...\n" }] },
      },
      1_025,
    );
    expect(duplicate).toBeNull();

    // 自定义 Pi 扩展工具同样投影流式预览，并在终态清空 outputPreview。
    projector.applyPiEvent(
      {
        type: "tool_execution_start",
        toolCallId: "tc-ext-1",
        toolName: "custom_browser_probe",
        args: { url: "https://example.com" },
      },
      1_030,
    );
    projector.applyPiEvent(
      {
        type: "tool_execution_update",
        toolCallId: "tc-ext-1",
        toolName: "custom_browser_probe",
        partialResult: { content: [{ type: "text", text: "Loaded DOM (42 nodes)" }] },
      },
      1_040,
    );
    const extRunning = projector
      .getSnapshot()
      .rows.window.find((r) => r.kind === "toolCall" && r.toolCallId === "tc-ext-1");
    expect(extRunning?.kind === "toolCall" && extRunning.outputPreview?.text).toBe(
      "Loaded DOM (42 nodes)",
    );

    projector.applyPiEvent(
      {
        type: "tool_execution_end",
        toolCallId: "tc-ext-1",
        toolName: "custom_browser_probe",
        isError: false,
        result: { content: [{ type: "text", text: "Done" }] },
      },
      1_050,
    );
    const extDone = projector
      .getSnapshot()
      .rows.window.find((r) => r.kind === "toolCall" && r.toolCallId === "tc-ext-1");
    expect(extDone?.kind === "toolCall" && extDone.status).toBe("success");
    expect(extDone?.kind === "toolCall" && extDone.outputPreview).toBeUndefined();
  });

  it("extractPartialPiToolArgs extracts url, filePath, cmd, script, and title from streaming partial JSON", () => {
    expect(
      extractPartialPiToolArgs(
        "web_fetch",
        '{"url": "https://docs.example.com/guide", "title": "Streaming Guide',
      ),
    ).toEqual({
      url: "https://docs.example.com/guide",
      title: "Streaming Guide",
    });

    expect(
      extractPartialPiToolArgs("read", '{"filePath": "packages/services/src/index.ts'),
    ).toEqual({
      file_path: "packages/services/src/index.ts",
      path: "packages/services/src/index.ts",
    });

    expect(extractPartialPiToolArgs("bash", '{"cmd": "pnpm typecheck')).toEqual({
      command: "pnpm typecheck",
    });

    expect(extractPartialPiToolArgs("powershell", '{"script": "Get-ChildItem')).toEqual({
      command: "Get-ChildItem",
    });
  });

  it("lazily materializes PiEventProjector.getSnapshot().rows.window after delta bursts and preserves immutability", () => {
    const projector = createProjector();
    projector.beginUserTurn({
      commandId: "cmd-lazy-1",
      clientId: "client-1",
      text: "stream burst",
      nowMs: 2_000,
    });
    const beforeBurst = projector.getSnapshot();
    expect(beforeBurst.rows.totalCount).toBe(2);

    projector.applyPiEvent(
      {
        type: "message_update",
        assistantMessageEvent: { type: "text_start", contentIndex: 0 },
      },
      2_010,
    );

    const sliceSpy = vi.spyOn(Array.prototype, "slice");
    try {
      for (let i = 0; i < 60; i += 1) {
        projector.applyPiEvent(
          {
            type: "message_update",
            assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: `t${i} ` },
          },
          2_020 + i,
        );
      }
      // 高频 token 增量期间未读取 snapshot，不得触发全量数组 slice。
      expect(sliceSpy).not.toHaveBeenCalled();
    } finally {
      sliceSpy.mockRestore();
    }

    const afterBurst = projector.getSnapshot();
    const cachedSecondRead = projector.getSnapshot();
    expect(cachedSecondRead).toBe(afterBurst);
    expect(afterBurst.rows.totalCount).toBe(3);
    expect(afterBurst.rows.window).toHaveLength(3);
    const textRow = afterBurst.rows.window.at(-1);
    expect(textRow?.kind === "assistantText" && textRow.text).toContain("t0 t1 ");
    expect(textRow?.kind === "assistantText" && textRow.text).toContain("t59 ");
    // 旧快照保持不可变。
    expect(beforeBurst.rows.totalCount).toBe(2);
    expect(beforeBurst.rows.window).toHaveLength(2);

    // 超过 snapshotTailWindowRows 时窗口按上限裁剪，totalCount 与 firstRowId 保持准确。
    const extraTurns = PROTOCOL_V4_LIMITS.snapshotTailWindowRows + 10;
    for (let i = 0; i < extraTurns; i += 1) {
      projector.applyPiEvent(
        {
          type: "message_update",
          assistantMessageEvent: { type: "text_start", contentIndex: i + 1 },
        },
        3_000 + i,
      );
    }
    const capped = projector.getSnapshot();
    expect(capped.rows.window).toHaveLength(PROTOCOL_V4_LIMITS.snapshotTailWindowRows);
    expect(capped.rows.totalCount).toBe(3 + extraTurns);
    expect(capped.rows.firstRowId).toBe(1);
  });

  it("skips blocking getAvailableModels RPC in hydratePiClientInitialState when catalog is already warm", async () => {
    const catalog = new PiModelCatalog();
    cleanups.push(() => catalog.dispose());

    const sampleModel = {
      provider: "anthropic",
      id: "claude-sonnet-4-5",
      name: "Claude Sonnet 4.5",
      reasoning: true,
      contextWindow: 200_000,
    };

    const getStateCold = vi.fn().mockResolvedValue({
      sessionFile: "/tmp/s1.jsonl",
      model: sampleModel,
      thinkingLevel: "high",
    });
    const getAvailableModelsCold = vi.fn().mockResolvedValue({ models: [sampleModel] });
    const coldClient = {
      getState: getStateCold,
      getAvailableModels: getAvailableModelsCold,
    } as unknown as PiRpcClient;

    const baseConfig = createInitialSessionConfig({
      catalogModels: [],
      defaultThinkingLevel: "medium",
      mode: "build",
    });

    // 目录冷启动时调用 getAvailableModels 并写入缓存。
    await hydratePiClientInitialState(coldClient, catalog, baseConfig);
    expect(getStateCold).toHaveBeenCalledTimes(1);
    expect(getAvailableModelsCold).toHaveBeenCalledTimes(1);
    expect(catalog.getSnapshot().models).toHaveLength(1);

    // 目录温热后再次拉起子进程跳过阻塞式 getAvailableModels。
    const getStateWarm = vi.fn().mockResolvedValue({
      sessionFile: "/tmp/s2.jsonl",
      model: sampleModel,
      thinkingLevel: "high",
    });
    const getAvailableModelsWarm = vi.fn().mockResolvedValue({ models: [sampleModel] });
    const warmClient = {
      getState: getStateWarm,
      getAvailableModels: getAvailableModelsWarm,
    } as unknown as PiRpcClient;

    const warmRes = await hydratePiClientInitialState(warmClient, catalog, baseConfig);
    expect(getStateWarm).toHaveBeenCalledTimes(1);
    expect(getAvailableModelsWarm).not.toHaveBeenCalled();
    expect(warmRes.modelKey).toBe("anthropic/claude-sonnet-4-5");
    expect(warmRes.sessionFile).toBe("/tmp/s2.jsonl");
  });

  it("scanWorkspace and findBySessionId fast-path scan only the target workspace bucket without touching unrelated buckets", async () => {
    const sandbox = await mkdtemp(path.join(os.tmpdir(), "pi-scanner-fastpath-"));
    cleanups.push(() => rm(sandbox, { recursive: true, force: true }));

    const agentDir = path.join(sandbox, "agent");
    const targetWs = path.join(sandbox, "ws-target");
    const otherWs = path.join(sandbox, "ws-unrelated");
    await Promise.all([mkdir(targetWs, { recursive: true }), mkdir(otherWs, { recursive: true })]);

    const targetFile = await writeSessionJsonl({
      dir: path.join(agentDir, "sessions", encodePiSessionBucketDir(targetWs)),
      fileName: "2026-06-01_sess-target.jsonl",
      sessionId: "sess-target",
      cwd: targetWs,
      userText: "target workspace prompt",
    });
    const unrelatedFile = await writeSessionJsonl({
      dir: path.join(agentDir, "sessions", encodePiSessionBucketDir(otherWs)),
      fileName: "2026-06-01_sess-other.jsonl",
      sessionId: "sess-other",
      cwd: otherWs,
      userText: "unrelated workspace prompt",
    });

    const scanner = new PiSessionIndexScanner({
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
    });
    cleanups.push(() => scanner.dispose());

    const loadSpy = vi.spyOn(
      scanner as unknown as { loadFileRecord: (file: string) => Promise<unknown> },
      "loadFileRecord",
    );

    const workspaceRecords = await scanner.scanWorkspace(targetWs, targetWs);
    expect(workspaceRecords.map((r) => r.sessionId)).toEqual(["sess-target"]);
    const loadedFiles = loadSpy.mock.calls.map(([file]) => file);
    expect(loadedFiles).toContain(targetFile);
    expect(loadedFiles).not.toContain(unrelatedFile);

    // findBySessionId 传入已知工作区提示时同样不扫描无关工作区桶。
    loadSpy.mockClear();
    const freshScanner = new PiSessionIndexScanner({
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
    });
    cleanups.push(() => freshScanner.dispose());
    const freshLoadSpy = vi.spyOn(
      freshScanner as unknown as { loadFileRecord: (file: string) => Promise<unknown> },
      "loadFileRecord",
    );

    const found = await freshScanner.findBySessionId("sess-target", targetWs);
    expect(found?.sessionId).toBe("sess-target");
    expect(freshLoadSpy.mock.calls.map(([file]) => file)).not.toContain(unrelatedFile);

    // 非标准桶目录中的会话仍可通过回退全量扫描被发现。
    const customBucketWs = path.join(sandbox, "ws-custom-bucket");
    await mkdir(customBucketWs, { recursive: true });
    await writeSessionJsonl({
      dir: path.join(agentDir, "sessions", "--manually-renamed-bucket--"),
      fileName: "2026-06-01_sess-fallback.jsonl",
      sessionId: "sess-fallback",
      cwd: customBucketWs,
      userText: "fallback prompt",
    });
    const fallbackRecords = await freshScanner.scanWorkspace(customBucketWs, customBucketWs);
    expect(fallbackRecords.map((r) => r.sessionId)).toEqual(["sess-fallback"]);
  });

  it("forwards /compact customInstructions to client.compact and rejects compact while a turn is running", async () => {
    const projector = createProjector("sess-compact-1");
    const compactMock = vi.fn().mockResolvedValue({ summary: "ok" });
    const fakeClient = { compact: compactMock } as unknown as PiRpcClient;
    const ensureClient = vi.fn().mockResolvedValue(fakeClient);
    const host = {
      sessionId: "sess-compact-1",
      projector,
      ensureClient,
      getLiveClient: () => fakeClient,
      broadcastCommit: vi.fn(),
    } as unknown as PiSessionCommandHost;

    // 1. 协议校验允许 compact 携带可选 instructions，并原样透传给 client.compact。
    const parsed = parseCommandEnvelope({
      commandId: "cmd-compact-1",
      clientId: "client-1",
      sessionId: "sess-compact-1",
      type: "compact",
      payload: { instructions: "  Keep auth decisions and API schema  " },
      issuedAt: 1_000,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const ackWithInstructions = await dispatchPiAuxCommand(host, parsed.envelope);
    expect(ackWithInstructions.status).toBe("accepted");
    expect(compactMock).toHaveBeenCalledWith("Keep auth decisions and API schema");

    // 2. 仅空白 instructions 按无自定义指令处理。
    compactMock.mockClear();
    const blankEnvelope: CommandEnvelope = {
      commandId: "cmd-compact-2",
      clientId: "client-1",
      sessionId: "sess-compact-1",
      type: "compact",
      payload: { instructions: "   " },
      issuedAt: 1_001,
    };
    const ackBlank = await dispatchPiAuxCommand(host, blankEnvelope);
    expect(ackBlank.status).toBe("accepted");
    expect(compactMock).toHaveBeenCalledWith(undefined);

    // 3. 回合运行中触发 compact 必须返回 guard.session.busy，不得在流式期间误调 client.compact。
    compactMock.mockClear();
    ensureClient.mockClear();
    projector.beginUserTurn({
      commandId: "cmd-running-turn",
      clientId: "client-1",
      text: "working...",
      nowMs: 5_000,
    });
    const busyAck = await dispatchPiAuxCommand(host, {
      commandId: "cmd-compact-busy",
      clientId: "client-1",
      sessionId: "sess-compact-1",
      type: "compact",
      payload: { instructions: "focus on tests" },
      issuedAt: 5_001,
    });
    expect(busyAck.status).toBe("rejected");
    expect(busyAck.reasonCode).toBe("guard.session.busy");
    expect(ensureClient).not.toHaveBeenCalled();
    expect(compactMock).not.toHaveBeenCalled();
  });

  it("projects ctx.ui.notify and set_editor_text in piExtensionUiStateStore with monotonic seq without creating blocking interactions", () => {
    const sessionId = "sess-ext-ui-1";
    cleanups.push(() => clearPiSessionExtensionUiState(sessionId));

    const notifiedSessions: string[] = [];
    const unsubscribe = subscribePiExtensionUiState((sid) => notifiedSessions.push(sid));
    cleanups.push(unsubscribe);

    const changedNotify1 = applyPiExtensionUiEvent(
      sessionId,
      {
        type: "extension_ui_request",
        id: "n-1",
        method: "notify",
        message: "\u001b[32mSaved checkpoint\u001b[0m",
        notifyType: "warning",
      },
      1_000,
    );
    expect(changedNotify1).toBe(true);
    const snap1 = getPiSessionExtensionUiSnapshot(sessionId);
    expect(snap1.lastNotification?.message).toBe("Saved checkpoint");
    expect(snap1.lastNotification?.notifyType).toBe("warning");
    expect(snap1.lastNotification?.seq).toBeGreaterThan(0);

    const changedEditor1 = applyPiExtensionUiEvent(
      sessionId,
      {
        type: "extension_ui_request",
        id: "ed-1",
        method: "set_editor_text",
        text: "\u001b[36mReview:\u001b[0m\n  - check edge cases",
      },
      1_001,
    );
    expect(changedEditor1).toBe(true);
    const snap2 = getPiSessionExtensionUiSnapshot(sessionId);
    expect(snap2.pendingEditorText?.text).toBe("Review:\n  - check edge cases");
    expect(snap2.pendingEditorText!.seq).toBeGreaterThan(snap1.lastNotification!.seq);

    // 允许空字符串清空编辑器，且 seq 严格单调递增。
    const changedEditorClear = applyPiExtensionUiEvent(
      sessionId,
      {
        type: "extension_ui_request",
        id: "ed-2",
        method: "set_editor_text",
        text: "",
      },
      1_002,
    );
    expect(changedEditorClear).toBe(true);
    const snap3 = getPiSessionExtensionUiSnapshot(sessionId);
    expect(snap3.pendingEditorText?.text).toBe("");
    expect(snap3.pendingEditorText!.seq).toBeGreaterThan(snap2.pendingEditorText!.seq);
    expect(notifiedSessions.filter((id) => id === sessionId)).toHaveLength(3);

    // 流式归约器不会为 notify / set_editor_text 生成阻塞交互弹窗。
    const projector = createProjector(sessionId);
    expect(
      projector.applyPiEvent(
        {
          type: "extension_ui_request",
          id: "ed-3",
          method: "set_editor_text",
          text: "prefill text",
        },
        1_003,
      ),
    ).toBeNull();
    expect(
      projector.applyPiEvent(
        {
          type: "extension_ui_request",
          id: "n-2",
          method: "notify",
          message: "hello",
          notifyType: "info",
        },
        1_004,
      ),
    ).toBeNull();
    expect(projector.getSnapshot().pendingInteractions).toHaveLength(0);
  });

  it("propagates compaction.enabled, steeringMode, and followUpMode live to active Pi RPC sessions", async () => {
    const setAutoCompaction1 = vi.fn().mockResolvedValue(undefined);
    const setSteeringMode1 = vi.fn().mockResolvedValue(undefined);
    const setFollowUpMode1 = vi.fn().mockResolvedValue(undefined);
    const setAutoCompaction2 = vi.fn().mockRejectedValue(new Error("transient ipc error"));
    const setSteeringMode2 = vi.fn().mockResolvedValue(undefined);
    const setFollowUpMode2 = vi.fn().mockResolvedValue(undefined);
    const deadSetAutoCompaction = vi.fn().mockResolvedValue(undefined);

    const syncedCount = await applyPiLiveSessionSettingsPatch(
      [
        {
          alive: true,
          setAutoCompaction: setAutoCompaction1,
          setSteeringMode: setSteeringMode1,
          setFollowUpMode: setFollowUpMode1,
        },
        {
          alive: true,
          setAutoCompaction: setAutoCompaction2,
          setSteeringMode: setSteeringMode2,
          setFollowUpMode: setFollowUpMode2,
        },
        {
          alive: false,
          setAutoCompaction: deadSetAutoCompaction,
          setSteeringMode: vi.fn().mockResolvedValue(undefined),
          setFollowUpMode: vi.fn().mockResolvedValue(undefined),
        },
      ],
      { autoCompaction: false, steeringMode: "all", followUpMode: "one-at-a-time" },
    );

    expect(syncedCount).toBe(2);
    expect(setAutoCompaction1).toHaveBeenCalledWith(false);
    expect(setSteeringMode1).toHaveBeenCalledWith("all");
    expect(setFollowUpMode1).toHaveBeenCalledWith("one-at-a-time");
    expect(setAutoCompaction2).toHaveBeenCalledWith(false);
    expect(setSteeringMode2).toHaveBeenCalledWith("all");
    expect(setFollowUpMode2).toHaveBeenCalledWith("one-at-a-time");
    expect(deadSetAutoCompaction).not.toHaveBeenCalled();

    // 通过 piConfigService.mutateSettings 写入或重置设置时，非阻塞同步给 agentService.syncLiveSessionSettings。
    const sandbox = await mkdtemp(path.join(os.tmpdir(), "pi-live-settings-sync-"));
    cleanups.push(() => rm(sandbox, { recursive: true, force: true }));
    const agentDir = path.join(sandbox, "agent");
    const projectWs = path.join(sandbox, "project");
    await mkdir(projectWs, { recursive: true });

    const syncLiveSessionSettings = vi.fn().mockResolvedValue(1);
    const configService = createPiConfigService({
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
      agentService: { syncLiveSessionSettings } as unknown as PiAgentService,
    });
    cleanups.push(() => configService.dispose());

    await configService.mutateSettings({
      op: "set",
      key: "compaction.enabled",
      valueJson: "false",
      scope: "global",
    });
    expect(syncLiveSessionSettings).toHaveBeenCalledWith({ autoCompaction: false }, undefined);

    syncLiveSessionSettings.mockClear();
    await configService.mutateSettings({
      op: "set",
      key: "steeringMode",
      valueJson: '"all"',
      scope: "project",
      workspacePath: projectWs,
    });
    expect(syncLiveSessionSettings).toHaveBeenCalledWith(
      { steeringMode: "all" },
      { workspacePath: projectWs },
    );

    syncLiveSessionSettings.mockClear();
    await configService.mutateSettings({
      op: "set",
      key: "followUpMode",
      valueJson: '"all"',
      scope: "global",
    });
    expect(syncLiveSessionSettings).toHaveBeenCalledWith({ followUpMode: "all" }, undefined);

    syncLiveSessionSettings.mockClear();
    await configService.mutateSettings({
      op: "reset",
      key: "compaction.enabled",
      scope: "global",
    });
    expect(syncLiveSessionSettings).toHaveBeenCalledWith({ autoCompaction: true }, undefined);

    // 无关配置项不触发实时会话同步。
    syncLiveSessionSettings.mockClear();
    await configService.mutateSettings({
      op: "set",
      key: "compaction.reserveTokens",
      valueJson: "8192",
      scope: "global",
    });
    expect(syncLiveSessionSettings).not.toHaveBeenCalled();
  });
});

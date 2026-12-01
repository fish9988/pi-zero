import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandEnvelope, ToolCallRow } from "@zcode/shared/zcode-protocol-v4";
import { createPiConfigService } from "#src/pi-config/adapters/piConfigService.js";
import { createPiAgentService } from "#src/pi-runtime/adapters/piAgentService.js";
import { PiModelCatalog } from "#src/pi-runtime/adapters/piModelCatalog.js";
import { probeDynamicPiCommands } from "#src/pi-runtime/adapters/piModelSync.js";
import { PiRpcClient } from "#src/pi-runtime/adapters/piRpcClient.js";
import {
  dispatchPiAuxCommand,
  dispatchPiSendText,
  type PiSessionCommandHost,
} from "#src/pi-runtime/adapters/piSessionCommands.js";
import { PiEventProjector } from "#src/pi-runtime/domain/piEventProjector.js";
import { hydratePiJsonlSession } from "#src/pi-runtime/domain/piJsonlHydrator.js";
import { parsePiInlineBashCommand } from "#src/pi-runtime/domain/piInlineBash.js";
import { createInitialSessionConfig } from "#src/pi-runtime/domain/piSnapshotFactory.js";

function createProjector(sessionId = "sess-bash-retry-1"): PiEventProjector {
  return new PiEventProjector({
    sessionId,
    workspacePath: "/tmp/pi-bash-retry-ws",
    logEpoch: "epoch-1",
    attemptId: "attempt-1",
    config: createInitialSessionConfig({
      catalogModels: [],
      defaultThinkingLevel: "medium",
      mode: "build",
    }),
  });
}

function createSendTextEnvelope(commandId: string, text: string): CommandEnvelope {
  return {
    type: "sendText",
    sessionId: "sess-bash-retry-1",
    commandId,
    clientId: "client-1",
    clientSeq: 1,
    payload: { text },
  };
}

function createMockHost(input: { projector: PiEventProjector; client: Partial<PiRpcClient> }): {
  host: PiSessionCommandHost;
  startFreshTurn: ReturnType<typeof vi.fn>;
  broadcastCommit: ReturnType<typeof vi.fn>;
} {
  const startFreshTurn = vi.fn().mockResolvedValue({
    commandId: "cmd-llm",
    status: "accepted" as const,
    revisionAtDecision: 1,
  });
  const broadcastCommit = vi.fn();
  const liveClient = input.client as unknown as PiRpcClient;
  const host: PiSessionCommandHost = {
    sessionId: input.projector.getSnapshot().sessionId,
    projector: input.projector,
    catalog: new PiModelCatalog(),
    getLiveClient: () => liveClient,
    ensureClient: async () => liveClient,
    resolvePromptPayload: async (text) => ({ message: text, images: [] }),
    broadcastCommit,
    applyLiveModelSwitch: async () => ({ thought: "medium", thoughtLevels: ["medium"] }),
    applyModeSwitch: async () => {},
    startFreshTurn,
    waitForInFlightPromptDispatch: async () => {},
    handleEditUserQuery: async () => ({
      commandId: "edit",
      status: "accepted",
      revisionAtDecision: 1,
    }),
    handleDeleteSession: async () => ({
      commandId: "del",
      status: "accepted",
      revisionAtDecision: 1,
    }),
  };
  return { host, startFreshTurn, broadcastCommit };
}

describe("Pi native !cmd/!!cmd local bash, abortBash/abortRetry, and zero-spawn slash commands", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("parses single-line !cmd and !!cmd while ignoring fenced code, multiline, markdown images, and attachments", () => {
    expect(parsePiInlineBashCommand("!echo hi")).toEqual({
      command: "echo hi",
      excludeFromContext: false,
    });
    expect(parsePiInlineBashCommand("  !! git status  ")).toEqual({
      command: "git status",
      excludeFromContext: true,
    });
    expect(parsePiInlineBashCommand("!")).toBeNull();
    expect(parsePiInlineBashCommand("!!   ")).toBeNull();
    expect(parsePiInlineBashCommand("!!! urgent")).toBeNull();
    expect(parsePiInlineBashCommand("![screenshot](img.png)")).toBeNull();
    expect(parsePiInlineBashCommand("!echo hi\n```sh\nls\n```")).toBeNull();
    expect(parsePiInlineBashCommand("!echo line1\necho line2")).toBeNull();
    expect(parsePiInlineBashCommand("!echo hi", [{ ref: "att-1" }])).toBeNull();
    expect(parsePiInlineBashCommand("!echo hi", undefined, [{ id: "q1" }])).toBeNull();
  });

  it("routes !echo hi to client.bash('echo hi', false) and !!git status to client.bash('git status', true) without starting an LLM turn", async () => {
    const projector = createProjector();
    const bashMock = vi
      .fn()
      .mockResolvedValueOnce({
        output: "hi\n",
        exitCode: 0,
        cancelled: false,
        truncated: false,
      })
      .mockResolvedValueOnce({
        output: "On branch main\nnothing to commit\n",
        exitCode: 0,
        cancelled: false,
        truncated: false,
      });
    const { host, startFreshTurn } = createMockHost({
      projector,
      client: { alive: true, bash: bashMock },
    });

    const ack1 = await dispatchPiSendText(host, createSendTextEnvelope("cmd-1", "!echo hi"), {
      text: "!echo hi",
    });
    expect(ack1.status).toBe("accepted");
    expect(bashMock).toHaveBeenNthCalledWith(1, "echo hi", false);
    expect(startFreshTurn).not.toHaveBeenCalled();

    // 等待 bashPromise 微任务收口。
    await vi.waitFor(() => {
      expect(projector.getSnapshot().control.phase).toBe("completedSuccess");
    });

    const firstTool = projector
      .getAllRows()
      .find((row): row is ToolCallRow => row.kind === "toolCall");
    expect(firstTool?.toolName).toBe("Bash");
    expect(firstTool?.status).toBe("success");
    expect(firstTool?.input).toEqual({ command: "echo hi", localBash: true, exitCode: 0 });
    expect(firstTool?.output?.text).toBe("hi\n");
    expect(firstTool?.output?.display).toMatchObject({ kind: "bash_output", output: "hi\n" });

    const ack2 = await dispatchPiSendText(host, createSendTextEnvelope("cmd-2", "!!git status"), {
      text: "!!git status",
    });
    expect(ack2.status).toBe("accepted");
    expect(bashMock).toHaveBeenNthCalledWith(2, "git status", true);
    expect(startFreshTurn).not.toHaveBeenCalled();

    await vi.waitFor(() => {
      expect(projector.getSnapshot().control.phase).toBe("completedSuccess");
    });

    const toolRows = projector
      .getAllRows()
      .filter((row): row is ToolCallRow => row.kind === "toolCall");
    expect(toolRows).toHaveLength(2);
    expect(toolRows[1]?.status).toBe("success");
    expect(toolRows[1]?.input).toEqual({
      command: "git status",
      localBash: true,
      exitCode: 0,
      excludeFromContext: true,
    });
    expect(toolRows[1]?.output?.text).toContain("On branch main");
  });

  it("projects non-zero exit code on local bash toolCall and rejects inline bash while busy", async () => {
    const projector = createProjector();
    const bashMock = vi.fn().mockResolvedValue({
      output: "grep: missing file\n",
      exitCode: 2,
      cancelled: false,
      truncated: false,
    });
    const { host } = createMockHost({
      projector,
      client: { alive: true, bash: bashMock },
    });

    const ack = await dispatchPiSendText(host, createSendTextEnvelope("cmd-err", "!grep foo bar"), {
      text: "!grep foo bar",
    });
    expect(ack.status).toBe("accepted");

    await vi.waitFor(() => {
      expect(projector.getSnapshot().control.phase).toBe("completedSuccess");
    });
    const tool = projector.getAllRows().find((r): r is ToolCallRow => r.kind === "toolCall");
    expect(tool?.status).toBe("error");
    expect(tool?.input).toMatchObject({ command: "grep foo bar", exitCode: 2 });
    expect(tool?.error?.code).toBe("exit_2");

    // 运行中发送 !cmd 应明确拒绝而非抢占活跃回合。
    projector.beginUserTurn({
      commandId: "cmd-running",
      clientId: "client-1",
      text: "explain architecture",
      nowMs: Date.now(),
    });
    const busyAck = await dispatchPiSendText(host, createSendTextEnvelope("cmd-busy", "!pwd"), {
      text: "!pwd",
    });
    expect(busyAck.status).toBe("rejected");
    expect(busyAck.reasonCode).toBe("guard.session.busy");
    expect(bashMock).toHaveBeenCalledTimes(1);
  });

  it("calls abortBash() and abortRetry() on stop command during active bash execution and retry backoff", async () => {
    const projector = createProjector();
    let resolveBash!: (val: {
      output: string;
      exitCode: number;
      cancelled: boolean;
      truncated: boolean;
    }) => void;
    const bashPromise = new Promise<{
      output: string;
      exitCode: number;
      cancelled: boolean;
      truncated: boolean;
    }>((resolve) => {
      resolveBash = resolve;
    });
    const abortBash = vi.fn().mockResolvedValue(undefined);
    const abortRetry = vi.fn().mockResolvedValue(undefined);
    const abort = vi.fn().mockResolvedValue(undefined);
    const clearQueue = vi.fn().mockResolvedValue({ steering: [], followUp: [] });
    const getState = vi.fn().mockResolvedValue({ isStreaming: false });

    const { host } = createMockHost({
      projector,
      client: {
        alive: true,
        bash: vi.fn().mockReturnValue(bashPromise),
        abortBash,
        abortRetry,
        abort,
        clearQueue,
        getState,
        sendExtensionUiResponse: vi.fn(),
      },
    });

    await dispatchPiSendText(host, createSendTextEnvelope("cmd-sleep", "!!sleep 30"), {
      text: "!!sleep 30",
    });
    expect(projector.getSnapshot().control.phase).toBe("running");

    const stopAck = await dispatchPiAuxCommand(host, {
      type: "stop",
      sessionId: "sess-bash-retry-1",
      commandId: "cmd-stop-1",
      clientId: "client-1",
      clientSeq: 2,
      payload: {},
    });
    expect(stopAck.status).toBe("accepted");
    expect(abortBash).toHaveBeenCalledTimes(1);
    expect(abortRetry).toHaveBeenCalledTimes(1);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(projector.getSnapshot().control.phase).toBe("completedInterrupted");

    resolveBash({ output: "partial", exitCode: 130, cancelled: true, truncated: false });
    await Promise.resolve();
    const bashTool = projector.getAllRows().find((r): r is ToolCallRow => r.kind === "toolCall");
    expect(bashTool?.status).toBe("cancelled");
    expect(bashTool?.output?.text).toBe("partial");

    // 模拟 auto_retry_start attempt #1（包含需脱敏密钥）后点击「取消重试」走 stop。
    projector.beginUserTurn({
      commandId: "cmd-retry-turn",
      clientId: "client-1",
      text: "retry test",
      nowMs: 1_000,
    });
    projector.applyPiEvent(
      {
        type: "auto_retry_start",
        attempt: 1,
        maxAttempts: 3,
        delayMs: 5_000,
        errorMessage: "HTTP 429 rate limit with Bearer sk-secret-token-1234567890",
      },
      1_500,
    );
    const retryState = projector.getSnapshot().control.apiRetry;
    expect(retryState).not.toBeNull();
    expect(retryState?.attempt).toBe(1);
    expect(retryState?.maxAttempts).toBe(3);
    expect(retryState?.nextRetryAt).toBe(6_500);
    expect(retryState?.reasonCode).not.toContain("sk-secret-token-1234567890");

    const cancelRetryAck = await dispatchPiAuxCommand(host, {
      type: "stop",
      sessionId: "sess-bash-retry-1",
      commandId: "cmd-stop-retry",
      clientId: "client-1",
      clientSeq: 3,
      payload: {},
    });
    expect(cancelRetryAck.status).toBe("accepted");
    expect(abortRetry).toHaveBeenCalledTimes(2);
    expect(projector.getSnapshot().control.apiRetry).toBeNull();
    expect(projector.getSnapshot().control.phase).toBe("completedInterrupted");
  });

  it("preserves excludeFromContext and exitCode when hydrating bashExecution from JSONL", () => {
    const jsonl = [
      JSON.stringify({
        type: "session",
        version: 3,
        id: "sess-hydrate-bash",
        timestamp: "2026-06-01T10:00:00.000Z",
        cwd: "/tmp/ws",
      }),
      JSON.stringify({
        type: "message",
        id: "m1",
        parentId: null,
        timestamp: "2026-06-01T10:00:01.000Z",
        message: {
          role: "bashExecution",
          command: "git status",
          output: "clean",
          exitCode: 0,
          cancelled: false,
          truncated: false,
          excludeFromContext: true,
          timestamp: Date.parse("2026-06-01T10:00:01.000Z"),
        },
      }),
    ].join("\n");

    const hydrated = hydratePiJsonlSession({
      rawContent: jsonl,
      fallbackSessionId: "sess-hydrate-bash",
      fallbackCwd: "/tmp/ws",
      fallbackMtimeMs: Date.now(),
      catalogModels: [],
      defaultThinkingLevel: "medium",
    });
    const bashRow = hydrated.rows.find((r): r is ToolCallRow => r.kind === "toolCall");
    expect(bashRow?.toolName).toBe("Bash");
    expect(bashRow?.input).toEqual({
      command: "git status",
      localBash: true,
      exitCode: 0,
      excludeFromContext: true,
    });
  });

  it("listSlashCommands returns built-in + disk skills & prompts on an idle workspace with zero pi subprocess spawns", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "pi-slash-zero-spawn-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));

    const agentDir = path.join(tmpRoot, "agent");
    const workspaceDir = path.join(tmpRoot, "workspace");

    await mkdir(path.join(agentDir, "skills", "global-review"), { recursive: true });
    await writeFile(
      path.join(agentDir, "skills", "global-review", "SKILL.md"),
      "---\nname: global-review\ndescription: Global code review skill\n---\nReview carefully.\n",
      "utf8",
    );
    await mkdir(path.join(workspaceDir, ".pi", "skills", "project-deploy"), { recursive: true });
    await writeFile(
      path.join(workspaceDir, ".pi", "skills", "project-deploy", "SKILL.md"),
      "---\nname: project-deploy\ndescription: Project deploy helper\n---\nDeploy safely.\n",
      "utf8",
    );
    await mkdir(path.join(agentDir, "prompts"), { recursive: true });
    await writeFile(
      path.join(agentDir, "prompts", "summarize.md"),
      "---\ndescription: Summarize recent diff\n---\nSummarize the changes.\n",
      "utf8",
    );
    await mkdir(path.join(workspaceDir, ".pi", "prompts"), { recursive: true });
    await writeFile(
      path.join(workspaceDir, ".pi", "prompts", "pr-check.md"),
      "---\ndescription: Pre-PR checklist\n---\nRun PR checks.\n",
      "utf8",
    );

    const spawnSpy = vi.spyOn(PiRpcClient, "spawn");
    const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir };
    const agentService = createPiAgentService({ env });
    cleanups.push(() => agentService.disposeAllAndWait());
    const configService = createPiConfigService({ agentService, env });
    cleanups.push(() => configService.dispose());

    // 并发调用两次 listSlashCommands，验证零子进程冷启动 + in-flight 合并。
    const [cmdsA, cmdsB] = await Promise.all([
      configService.listSlashCommands({ workspacePath: workspaceDir }),
      configService.listSlashCommands({ workspacePath: workspaceDir }),
    ]);

    expect(spawnSpy).not.toHaveBeenCalled();
    expect(cmdsA).toEqual(cmdsB);

    const byName = new Map(cmdsA.map((c) => [c.name, c]));
    expect(byName.get("compact")?.source).toBe("builtin");
    expect(byName.get("tree")?.source).toBe("builtin");
    expect(byName.get("skill:global-review")).toMatchObject({
      source: "skill",
      descriptionEn: "Global code review skill",
    });
    expect(byName.get("skill:project-deploy")).toMatchObject({
      source: "skill",
      descriptionEn: "Project deploy helper",
    });
    expect(byName.get("summarize")).toMatchObject({
      source: "prompt",
      descriptionEn: "Summarize recent diff",
    });
    expect(byName.get("pr-check")).toMatchObject({
      source: "prompt",
      descriptionEn: "Pre-PR checklist",
    });

    // 关闭 enableSkillCommands 后缓存立即失效并隐藏 skill 命令，且仍零子进程。
    await configService.mutateSettings({
      op: "set",
      key: "enableSkillCommands",
      valueJson: "false",
      scope: "project",
      workspacePath: workspaceDir,
    });
    const afterDisable = await configService.listSlashCommands({ workspacePath: workspaceDir });
    expect(afterDisable.some((c) => c.source === "skill")).toBe(false);
    expect(afterDisable.some((c) => c.name === "pr-check" && c.source === "prompt")).toBe(true);
    expect(spawnSpy).not.toHaveBeenCalled();

    // 当工作区已有活跃 PiRpcClient 时，probeDynamicPiCommands 复用存活连接读取扩展命令。
    const liveCommands = await probeDynamicPiCommands({
      liveClient: {
        alive: true,
        getCommands: vi.fn().mockResolvedValue({
          commands: [{ name: "ext-audit", description: "Extension audit", source: "extension" }],
        }),
      } as unknown as PiRpcClient,
      cwd: workspaceDir,
    });
    expect(liveCommands).toEqual([
      { name: "ext-audit", description: "Extension audit", source: "extension" },
    ]);
    expect(spawnSpy).not.toHaveBeenCalled();
  });
});

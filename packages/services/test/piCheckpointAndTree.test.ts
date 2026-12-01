import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGitCheckpointService } from "#src/git/gitCheckpointService.js";
import { executePiSessionEcosystemAction } from "#src/pi-config/adapters/piRuntimeAndEcosystem.js";
import {
  buildPiSessionTreeSnapshot,
  computePiRewindJsonl,
  computePiSetEntryLabelJsonl,
  computePiSwitchBranchJsonl,
  renderPiSessionToHtml,
} from "#src/pi-config/domain/piSessionTreeAndExport.js";
import type { PiAgentService } from "#src/pi-runtime/contract.js";
import { createPiAgentService } from "#src/pi-runtime/adapters/piAgentService.js";
import {
  PiAttachmentStore,
  formatConversationQuotesPrefix,
} from "#src/pi-runtime/adapters/piAttachmentStore.js";
import { PiModelCatalog } from "#src/pi-runtime/adapters/piModelCatalog.js";
import { buildPiOneShotPrompt } from "#src/pi-runtime/adapters/piOneShotTextRunner.js";
import {
  executePiApplyFileRewind,
  executePiEditUserQuery,
  type PiEditUserQueryHost,
} from "#src/pi-runtime/adapters/piSessionRewind.js";
import { PiTurnCheckpointManager } from "#src/pi-runtime/adapters/piTurnCheckpointManager.js";
import { PiEventProjector } from "#src/pi-runtime/domain/piEventProjector.js";
import { createInitialSessionConfig } from "#src/pi-runtime/domain/piSnapshotFactory.js";

const execFileAsync = promisify(execFile);

async function runGit(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Pi Test",
      GIT_AUTHOR_EMAIL: "pi-test@example.com",
      GIT_COMMITTER_NAME: "Pi Test",
      GIT_COMMITTER_EMAIL: "pi-test@example.com",
    },
  });
}

function createTestProjector(sessionId = "sess-cp-1"): PiEventProjector {
  return new PiEventProjector({
    sessionId,
    workspacePath: "/tmp/pi-cp-ws",
    logEpoch: "epoch-1",
    attemptId: "attempt-1",
    config: createInitialSessionConfig({
      catalogModels: [],
      defaultThinkingLevel: "medium",
      mode: "build",
    }),
  });
}

describe("Pi checkpoints, DAG session tree, secret redaction & conversationQuotes", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("preserves session header, metadata entries, and unrelated sibling branches when rewinding to the first user message", () => {
    const header = JSON.stringify({
      type: "session",
      version: 3,
      id: "sess-first-rewind",
      timestamp: "2026-06-01T10:00:00.000Z",
      cwd: "/tmp/ws",
    });
    const modelChange = JSON.stringify({
      type: "model_change",
      id: "mc1",
      parentId: null,
      timestamp: "2026-06-01T10:00:01.000Z",
      provider: "anthropic",
      modelId: "claude-sonnet-4-5",
    });
    const sessionInfo = JSON.stringify({
      type: "session_info",
      id: "si1",
      parentId: null,
      timestamp: "2026-06-01T10:00:02.000Z",
      name: "Important Session",
    });
    const u1 = JSON.stringify({
      type: "message",
      id: "u1",
      parentId: null,
      timestamp: "2026-06-01T10:00:03.000Z",
      message: { role: "user", content: [{ type: "text", text: "First prompt" }] },
    });
    const a1 = JSON.stringify({
      type: "message",
      id: "a1",
      parentId: "u1",
      timestamp: "2026-06-01T10:00:04.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "First reply" }] },
    });
    const u2 = JSON.stringify({
      type: "message",
      id: "u2",
      parentId: "a1",
      timestamp: "2026-06-01T10:00:05.000Z",
      message: { role: "user", content: [{ type: "text", text: "Second prompt" }] },
    });
    const siblingRoot = JSON.stringify({
      type: "message",
      id: "u_alt",
      parentId: null,
      timestamp: "2026-06-01T10:00:06.000Z",
      message: { role: "user", content: [{ type: "text", text: "Sibling root attempt" }] },
    });

    const raw = [header, modelChange, sessionInfo, u1, a1, u2, siblingRoot].join("\n") + "\n";
    const result = computePiRewindJsonl(raw, "u1");

    expect(result.leafId).toBeNull();
    expect(result.droppedLines).toBe(3);
    expect(result.nextText).toContain('"type":"session"');
    expect(result.nextText).toContain('"id":"mc1"');
    expect(result.nextText).toContain('"id":"si1"');
    expect(result.nextText).toContain('"id":"u_alt"');
    expect(result.nextText).not.toContain('"id":"u1"');
    expect(result.nextText).not.toContain('"id":"a1"');
    expect(result.nextText).not.toContain('"id":"u2"');
    expect(result.backupText).toContain('"id":"u1"');
    expect(result.backupText).toContain('"id":"u2"');
  });

  it("builds enriched DAG tree metadata, supports non-destructive switchBranch and setLabel", async () => {
    const sandbox = await mkdtemp(path.join(os.tmpdir(), "pi-tree-dag-"));
    cleanups.push(() => rm(sandbox, { recursive: true, force: true }));
    const sessionFile = path.join(sandbox, "sess-dag.jsonl");

    const lines = [
      JSON.stringify({
        type: "session",
        version: 3,
        id: "sess-dag",
        timestamp: "2026-06-01T10:00:00.000Z",
        cwd: sandbox,
      }),
      JSON.stringify({
        type: "message",
        id: "u1",
        parentId: null,
        timestamp: "2026-06-01T10:00:01.000Z",
        message: { role: "user", content: [{ type: "text", text: "Root question" }] },
      }),
      JSON.stringify({
        type: "message",
        id: "a1",
        parentId: "u1",
        timestamp: "2026-06-01T10:00:02.000Z",
        message: { role: "assistant", content: [{ type: "text", text: "Root answer" }] },
      }),
      JSON.stringify({
        type: "message",
        id: "u2a",
        parentId: "a1",
        timestamp: "2026-06-01T10:00:03.000Z",
        message: { role: "user", content: [{ type: "text", text: "Branch A" }] },
      }),
      JSON.stringify({
        type: "message",
        id: "u2b",
        parentId: "a1",
        timestamp: "2026-06-01T10:00:04.000Z",
        message: { role: "user", content: [{ type: "text", text: "Branch B" }] },
      }),
    ];
    const initialRaw = `${lines.join("\n")}\n`;
    await writeFile(sessionFile, initialRaw, "utf8");

    const tree1 = buildPiSessionTreeSnapshot({
      sessionId: "sess-dag",
      sessionFile,
      rawContent: initialRaw,
    });
    expect(tree1.leafId).toBe("u2b");
    const byId = new Map(tree1.nodes.map((n) => [n.id, n]));
    expect(byId.get("u1")).toMatchObject({ depth: 0, childCount: 1, isOnActiveBranch: true });
    expect(byId.get("a1")).toMatchObject({ depth: 1, childCount: 2, isOnActiveBranch: true });
    expect(byId.get("u2a")).toMatchObject({
      depth: 2,
      siblingIndex: 0,
      siblingCount: 2,
      isOnActiveBranch: false,
      isLeaf: false,
    });
    expect(byId.get("u2b")).toMatchObject({
      depth: 2,
      siblingIndex: 1,
      siblingCount: 2,
      isOnActiveBranch: true,
      isLeaf: true,
    });

    // 非破坏性追加标签不改变当前活动分支与 HEAD
    const labeled = computePiSetEntryLabelJsonl({
      rawContent: initialRaw,
      targetId: "u2a",
      label: "good-checkpoint",
      id: "lbl_1",
      timestampIso: "2026-06-01T10:00:05.000Z",
    });
    const treeLabeled = buildPiSessionTreeSnapshot({
      sessionId: "sess-dag",
      sessionFile,
      rawContent: labeled.nextText,
    });
    expect(treeLabeled.leafId).toBe("u2b");
    expect(treeLabeled.nodes.find((n) => n.id === "u2a")?.label).toBe("good-checkpoint");
    expect(treeLabeled.nodes.find((n) => n.id === "u2b")?.isLeaf).toBe(true);

    // 非破坏性切换分支到 u2a：u2b 仍保留在树中，仅活动分支指针移动
    const switched = computePiSwitchBranchJsonl({
      rawContent: labeled.nextText,
      entryId: "u2a",
      id: "sw_1",
      timestampIso: "2026-06-01T10:00:06.000Z",
    });
    const treeSwitched = buildPiSessionTreeSnapshot({
      sessionId: "sess-dag",
      sessionFile,
      rawContent: switched.nextText,
    });
    expect(treeSwitched.leafId).toBe("u2a");
    expect(treeSwitched.nodes.find((n) => n.id === "u2a")).toMatchObject({
      isActiveBranch: true,
      isOnActiveBranch: true,
      isLeaf: true,
      label: "good-checkpoint",
    });
    expect(treeSwitched.nodes.find((n) => n.id === "u2b")).toMatchObject({
      isActiveBranch: false,
      isOnActiveBranch: false,
      isLeaf: false,
    });

    // 端到端通过 executePiSessionEcosystemAction 验证 setLabel 与 switchBranch
    const stopSessionRuntime = vi.fn().mockResolvedValue(undefined);
    const reloadSessionAfterRewind = vi.fn().mockResolvedValue(undefined);
    const fakeAgent = {
      getSessionFilePath: vi.fn().mockResolvedValue(sessionFile),
      stopSessionRuntime,
      reloadSessionAfterRewind,
    } as unknown as PiAgentService;

    const labelRes = await executePiSessionEcosystemAction(
      {
        op: "setLabel",
        workspacePath: sandbox,
        sessionId: "sess-dag",
        targetId: "a1",
        label: "baseline",
      },
      { agentDir: sandbox, managedRuntimeDir: sandbox, agentService: fakeAgent },
    );
    expect(labelRes).toEqual({
      op: "setLabel",
      result: { sessionId: "sess-dag", targetId: "a1", label: "baseline" },
    });

    const switchRes = await executePiSessionEcosystemAction(
      {
        op: "switchBranch",
        workspacePath: sandbox,
        sessionId: "sess-dag",
        entryId: "u2a",
      },
      { agentDir: sandbox, managedRuntimeDir: sandbox, agentService: fakeAgent },
    );
    expect(switchRes).toEqual({
      op: "switchBranch",
      result: { sessionId: "sess-dag", entryId: "u2a", leafId: "u2a" },
    });
    expect(stopSessionRuntime).toHaveBeenCalledTimes(1);
    expect(reloadSessionAfterRewind).toHaveBeenCalledWith(sandbox, "sess-dag");

    const diskAfter = await readFile(sessionFile, "utf8");
    const treeDisk = buildPiSessionTreeSnapshot({
      sessionId: "sess-dag",
      sessionFile,
      rawContent: diskAfter,
    });
    expect(treeDisk.leafId).toBe("u2a");
    expect(treeDisk.nodes.find((n) => n.id === "a1")?.label).toBe("baseline");
    expect(treeDisk.nodes.some((n) => n.id === "u2b")).toBe(true);
  });

  it("redacts sk-... keys, Bearer tokens, and secret assignments in /export HTML while escaping XSS", () => {
    const fakeOpenAiKey = "sk-proj1234567890abcdefghijklmnop";
    const fakeBearer = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.supersecretpayload";
    const fakeApiKeyAssign = "my_private_api_secret_987654";

    const raw =
      [
        JSON.stringify({
          type: "session",
          version: 3,
          id: "sess-export-redact",
          timestamp: "2026-06-01T10:00:00.000Z",
          cwd: "/tmp/ws",
        }),
        JSON.stringify({
          type: "session_info",
          id: "si1",
          parentId: null,
          timestamp: "2026-06-01T10:00:01.000Z",
          name: `Debug ${fakeOpenAiKey}`,
        }),
        JSON.stringify({
          type: "message",
          id: "u1",
          parentId: "si1",
          timestamp: "2026-06-01T10:00:02.000Z",
          message: {
            role: "user",
            content: [
              {
                type: "text",
                text: `Use key ${fakeOpenAiKey} and Authorization: Bearer ${fakeBearer} <script>alert(1)</script>`,
              },
            ],
          },
        }),
        JSON.stringify({
          type: "message",
          id: "a1",
          parentId: "u1",
          timestamp: "2026-06-01T10:00:03.000Z",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: `Checking api_key=${fakeApiKeyAssign}` },
              { type: "text", text: `Done with Bearer ${fakeBearer}` },
            ],
          },
        }),
      ].join("\n") + "\n";

    const rendered = renderPiSessionToHtml({
      rawContent: raw,
      sessionId: "sess-export-redact",
      exportedAtIso: "2026-06-01T12:00:00.000Z",
    });

    expect(rendered.messageCount).toBe(2);
    expect(rendered.html).not.toContain(fakeOpenAiKey);
    expect(rendered.html).not.toContain(fakeBearer);
    expect(rendered.html).not.toContain(fakeApiKeyAssign);
    expect(rendered.title).not.toContain(fakeOpenAiKey);
    expect(rendered.html).toContain("&lt;redacted&gt;");
    expect(rendered.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(rendered.html).not.toContain("<script>alert(1)</script>");
  });

  it("serializes conversationQuotes into <code_review_comments> prompt prefix and advertises quote support", async () => {
    const store = new PiAttachmentStore();
    cleanups.push(() => store.dispose());

    const quotes = [
      {
        path: "packages/services/src/auth.ts:42-48",
        text: "if (token === expected) {\n  return true;\n}",
        comment: "Use timingSafeEqual to avoid timing side-channels",
        senderId: "internal-user-id-123",
        messageId: "msg-internal-999",
      },
      {
        path: "packages/ui/src/Button.tsx:12",
        text: "<button onClick={submit} />",
        comment: "Add aria-label for accessibility",
        agent: "reviewer",
      },
    ];

    const prefix = formatConversationQuotesPrefix(quotes);
    expect(prefix).toContain("<code_review_comments>");
    expect(prefix).toContain("</code_review_comments>");
    expect(prefix).toContain('path="packages/services/src/auth.ts:42-48"');
    expect(prefix).toContain("Use timingSafeEqual to avoid timing side-channels");
    expect(prefix).toContain('agent="reviewer"');
    expect(prefix).not.toContain("internal-user-id-123");
    expect(prefix).not.toContain("msg-internal-999");

    const payload = await store.resolvePromptPayload(
      "Please fix both review items.",
      undefined,
      quotes,
    );
    expect(payload.message.startsWith("<code_review_comments>")).toBe(true);
    expect(payload.message.endsWith("Please fix both review items.")).toBe(true);
    expect(payload.images).toEqual([]);

    // 空正文时仍完整下发审阅批注
    const quoteOnly = await store.resolvePromptPayload("", undefined, [quotes[0]!]);
    expect(quoteOnly.message).toContain("<code_review_comments>");
    expect(quoteOnly.message).toContain("Use timingSafeEqual");

    // 验证 agentService 开启行内代码批注能力且 buildPiOneShotPrompt 正常拼接消息
    const service = createPiAgentService();
    cleanups.push(() => service.disposeAllAndWait());
    expect(await service.supportsConversationQuoteComment()).toBe(true);
    expect(
      buildPiOneShotPrompt({
        messages: [
          { role: "system", content: "Generate a concise commit message." },
          { role: "user", content: "diff --git a/a.ts b/a.ts" },
        ],
      }),
    ).toContain("[System]\nGenerate a concise commit message.");
  });

  it("integrates IGitCheckpointService for turn preview, external-conflict blocking, and dual-scope rewind", async () => {
    const sandbox = await mkdtemp(path.join(os.tmpdir(), "pi-git-cp-"));
    cleanups.push(() => rm(sandbox, { recursive: true, force: true }));

    // 1. 非 Git 目录优雅降级，绝不抛错阻断回合
    const nonGitDir = path.join(sandbox, "plain-folder");
    await mkdir(nonGitDir, { recursive: true });
    const gitCheckpointService = createGitCheckpointService();
    const nonGitMgr = new PiTurnCheckpointManager({
      sessionId: "sess-non-git",
      cwd: nonGitDir,
      gitCheckpointService,
    });
    cleanups.push(() => nonGitMgr.dispose());
    expect(
      await nonGitMgr.captureBeforeTurn({ turnId: "turn_1", headerRowId: 1, userRowId: 2 }),
    ).toBe(false);
    expect(nonGitMgr.isAvailable()).toBe(false);

    // 2. 真实 Git 仓库：捕获回合前/后检查点 -> 预览 -> 外部冲突拦截 -> 恢复
    const repoDir = path.join(sandbox, "repo");
    await mkdir(repoDir, { recursive: true });
    await runGit(repoDir, ["init"]);
    const trackedFile = path.join(repoDir, "app.ts");
    const addedFile = path.join(repoDir, "created.ts");
    await writeFile(trackedFile, "export const version = 1;\n", "utf8");
    await runGit(repoDir, ["add", "."]);
    await runGit(repoDir, ["commit", "-m", "initial"]);

    const mgr = new PiTurnCheckpointManager({
      sessionId: "sess-git-1",
      cwd: repoDir,
      gitCheckpointService,
    });
    cleanups.push(() => mgr.dispose());

    const captured = await mgr.captureBeforeTurn({
      turnId: "turn_1",
      headerRowId: 1,
      userRowId: 2,
    });
    expect(captured).toBe(true);

    // 模拟 Pi 工具修改已有文件并新建文件
    await writeFile(trackedFile, "export const version = 2;\n", "utf8");
    await writeFile(addedFile, "export const created = true;\n", "utf8");
    await mgr.captureAfterTurn("turn_1");

    const previewClean = await mgr.previewRewind(
      { rowId: 1, turnId: "turn_1" },
      {
        files: 2,
        additions: 2,
        deletions: 1,
        items: [
          {
            path: "app.ts",
            additions: 1,
            deletions: 1,
            writeCount: 1,
            toolNames: ["Edit"],
            patches: [],
          },
          {
            path: "created.ts",
            additions: 1,
            deletions: 0,
            writeCount: 1,
            toolNames: ["Write"],
            patches: [],
          },
        ],
      },
    );
    expect(previewClean.canApply).toBe(true);
    expect(previewClean.unsafeFiles).toEqual([]);
    expect(previewClean.safeFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "app.ts", action: "restore", toolNames: ["Edit"] }),
        expect.objectContaining({ path: "created.ts", action: "delete", toolNames: ["Write"] }),
      ]),
    );

    // 模拟回合结束后用户在外部手工编辑 app.ts -> 预览与 editUserQuery(workspaceMode="rewind") 必须拦截
    await writeFile(trackedFile, "export const version = 999;\n", "utf8");
    const previewConflict = await mgr.previewRewind({ rowId: 2, turnId: "turn_1" });
    expect(previewConflict.canApply).toBe(false);
    expect(previewConflict.unsafeFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "app.ts", reason: "external_modified" }),
      ]),
    );

    const projector = createTestProjector("sess-git-1");
    projector.beginUserTurn({
      commandId: "cmd-1",
      clientId: "cli-1",
      text: "Update version to 2",
      nowMs: 1_000,
    });
    projector.completeHandledPrompt(1_100);
    const catalog = new PiModelCatalog();
    cleanups.push(() => catalog.dispose());
    const startFreshTurn = vi.fn().mockResolvedValue({
      commandId: "cmd-edit-1",
      status: "accepted",
      revisionAtDecision: 1,
    });
    const editHost: PiEditUserQueryHost = {
      sessionId: "sess-git-1",
      cwd: repoDir,
      catalog,
      projector,
      checkpoints: mgr,
      getLiveClient: () => null,
      getSessionFilePath: () => undefined,
      closeClientAndWait: vi.fn().mockResolvedValue(undefined),
      reloadFromHydratedDisk: vi.fn(),
      rewindInMemoryBeforeRow: vi.fn(),
      applyModeSwitch: vi.fn().mockResolvedValue(undefined),
      startFreshTurn,
    };

    const blockedAck = await executePiEditUserQuery(editHost, "cmd-edit-1", "cli-1", {
      target: { rowId: 2, entityId: "user_2" },
      newText: "Actually keep version 1",
      workspaceMode: "rewind",
    });
    expect(blockedAck.status).toBe("accepted");
    expect(blockedAck.result).toMatchObject({
      type: "editUserQuery",
      disposition: "blocked",
      reasonCode: "workspace_conflict",
    });
    expect(startFreshTurn).not.toHaveBeenCalled();

    // 撤销外部冲突后，applyFileRewind 成功恢复 app.ts 并删除 created.ts
    await writeFile(trackedFile, "export const version = 2;\n", "utf8");
    const applyAck = await executePiApplyFileRewind(
      { sessionId: "sess-git-1", projector, checkpoints: mgr },
      "cmd-rewind-files-1",
      { target: { rowId: 1, entityId: "turn_1" } },
    );
    expect(applyAck.status).toBe("accepted");
    expect(applyAck.result).toMatchObject({
      type: "applyFileRewind",
      applied: true,
    });
    expect(await readFile(trackedFile, "utf8")).toBe("export const version = 1;\n");
    expect(existsSync(addedFile)).toBe(false);
  });
});

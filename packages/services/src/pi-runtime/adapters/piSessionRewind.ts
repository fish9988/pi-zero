/**
 * Pi `.jsonl` 会话文件按 userOrdinal 安全就地截断与重新水合适配器（零循环依赖）。
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import type { ModelSelection } from "@zcode/shared";
import type { CommandAck, CommandPayloadMap, UserInputRow } from "@zcode/shared/zcode-protocol-v4";
import { createServiceLogger } from "#src/logger/serviceLogger.js";
import { computePiJsonlRewindBeforeUserOrdinal } from "#src/pi-runtime/domain/piJsonlBranchParser.js";
import {
  hydratePiJsonlSession,
  type HydratedPiSessionResult,
} from "#src/pi-runtime/domain/piJsonlHydrator.js";
import {
  createCommandAck,
  isSessionRunningPhase,
} from "#src/pi-runtime/domain/piSnapshotFactory.js";
import { formatRedactedPiError } from "#src/pi-runtime/adapters/piDiscover.js";
import { normalizePiExecutionMode } from "#src/pi-runtime/adapters/piModelSync.js";
import type { PiModelCatalog } from "#src/pi-runtime/adapters/piModelCatalog.js";
import type {
  PiEventProjector,
  ProjectionCommit,
} from "#src/pi-runtime/domain/piEventProjector.js";
import type { PiRpcClient } from "#src/pi-runtime/adapters/piRpcClient.js";
import type { PiTurnCheckpointManager } from "#src/pi-runtime/adapters/piTurnCheckpointManager.js";

const logger = createServiceLogger("pi-session-rewind");

/** 按 userOrdinal 就地原子截断 Pi `.jsonl` 并重新水合（保留 `.rewound-*.bak` 备份）。 */
export async function rewindPiSessionFileBeforeOrdinal(input: {
  readonly filePath: string;
  readonly sessionId: string;
  readonly cwd: string;
  readonly userOrdinal: number;
  readonly catalog: PiModelCatalog;
}): Promise<HydratedPiSessionResult | null> {
  if (!existsSync(input.filePath)) return null;
  const raw = await readFile(input.filePath, "utf8");
  const computed = computePiJsonlRewindBeforeUserOrdinal(raw, input.userOrdinal);
  if (!computed) return null;
  const backupPath = `${input.filePath}.rewound-${Date.now()}.bak`;
  await writeFile(backupPath, raw, "utf8").catch(() => {});
  const tmpPath = `${input.filePath}.tmp-${randomUUID()}`;
  await writeFile(tmpPath, computed.nextText, "utf8");
  await rename(tmpPath, input.filePath);
  const snap = input.catalog.getSnapshot();
  return hydratePiJsonlSession({
    rawContent: computed.nextText,
    fallbackSessionId: input.sessionId,
    fallbackCwd: input.cwd,
    fallbackMtimeMs: Date.now(),
    catalogModels: snap.models,
    defaultModel: snap.defaultModel,
    defaultThinkingLevel: snap.defaultThinkingLevel,
  });
}

export interface PiEditUserQueryHost {
  readonly sessionId: string;
  readonly cwd: string;
  readonly catalog: PiModelCatalog;
  readonly projector: PiEventProjector;
  readonly checkpoints?: PiTurnCheckpointManager | undefined;
  broadcastCommit?(commit: ProjectionCommit | null): void;
  getLiveClient(): PiRpcClient | null;
  getSessionFilePath(): string | undefined;
  closeClientAndWait(): Promise<void>;
  reloadFromHydratedDisk(filePath: string, hydrated: HydratedPiSessionResult): void;
  rewindInMemoryBeforeRow(rowId: number, logEpoch: string): void;
  applyModeSwitch(mode: string): Promise<void>;
  startFreshTurn(
    input: {
      commandId: string;
      clientId: string;
      text: string;
      attachments?: UserInputRow["attachments"] | undefined;
      conversationQuotes?: UserInputRow["conversationQuotes"] | undefined;
      modelSelection?: ModelSelection | undefined;
      inputOrigin?: "desktop" | "mobile" | undefined;
    },
    options?: { readonly nonBlocking?: boolean | undefined },
  ): Promise<CommandAck>;
}

/** 执行独立文件撤销命令（`applyFileRewind`）：校验会话空闲 -> 预览并安全恢复检查点 -> 标记回合文件为已撤销。 */
export async function executePiApplyFileRewind(
  host: Pick<PiEditUserQueryHost, "sessionId" | "projector" | "checkpoints" | "broadcastCommit">,
  commandId: string,
  payload: CommandPayloadMap["applyFileRewind"],
): Promise<CommandAck> {
  if (isSessionRunningPhase(host.projector.getSnapshot().control.phase)) {
    return createCommandAck({
      commandId,
      status: "rejected",
      revisionAtDecision: host.projector.getRevision(),
      reasonCode: "guard.session.busy",
      message: "Cannot rewind files while a turn is running.",
    });
  }
  const turnId = host.projector.resolveTurnIdForRow(payload.target);
  const turnChanges = host.projector.getTurnFileChanges(payload.target);
  if (!host.checkpoints) {
    return createCommandAck({
      commandId,
      status: "accepted",
      revisionAtDecision: host.projector.getRevision(),
      result: {
        type: "applyFileRewind",
        applied: false,
        preview: {
          canApply: false,
          safeFiles: [],
          unsafeFiles: turnChanges.items.map((item) => ({
            path: item.path,
            operationCount: Math.max(1, item.writeCount),
            reason: "checkpoint_missing",
            toolNames: [...item.toolNames],
          })),
          ignoredFiles: [],
        },
        response: "Checkpoint service unavailable.",
      },
    });
  }

  const outcome = await host.checkpoints.restoreToBeforeTurn(
    { rowId: payload.target.rowId, entityId: payload.target.entityId, turnId },
    turnChanges,
  );
  if (outcome.applied && outcome.restoredTurnIds.length > 0) {
    host.broadcastCommit?.(host.projector.markTurnFilesReverted(outcome.restoredTurnIds));
  }
  return createCommandAck({
    commandId,
    status: "accepted",
    revisionAtDecision: host.projector.getRevision(),
    result: {
      type: "applyFileRewind",
      applied: outcome.applied,
      preview: outcome.preview,
      response: outcome.applied
        ? `Restored ${outcome.preview.safeFiles.length} file(s) to pre-turn checkpoint.`
        : outcome.blocked
          ? "File rewind blocked due to external workspace modifications."
          : "No files needed restoration.",
    },
  });
}

/** 执行 `editUserQuery`：停进程 -> 可选工作区文件回滚（冲突时返回 blocked 预览） -> 磁盘/内存回退 -> 重放新提问。 */
export async function executePiEditUserQuery(
  host: PiEditUserQueryHost,
  commandId: string,
  clientId: string,
  payload: CommandPayloadMap["editUserQuery"],
  inputOrigin?: "desktop" | "mobile" | undefined,
): Promise<CommandAck> {
  const targetInfo = host.projector.findUserRowInfo(payload.target.rowId);
  if (!targetInfo) {
    return createCommandAck({
      commandId,
      status: "rejected",
      revisionAtDecision: host.projector.getRevision(),
      reasonCode: "proto.targetRowNotFound",
      message: "Target user message not found for edit",
    });
  }

  const liveClient = host.getLiveClient();
  if (isSessionRunningPhase(host.projector.getSnapshot().control.phase) && liveClient) {
    await liveClient.clearQueue().catch(() => {});
    await liveClient.abort().catch(() => {});
  }
  await host.closeClientAndWait();

  const checkpointTarget = {
    rowId: payload.target.rowId,
    entityId: payload.target.entityId,
    turnId: targetInfo.row.turnId,
  };
  if (payload.workspaceMode === "rewind" && host.checkpoints) {
    const turnChanges = host.projector.getTurnFileChanges({
      rowId: payload.target.rowId,
      entityId: targetInfo.row.turnId,
    });
    const fileOutcome = await host.checkpoints.restoreToBeforeTurn(checkpointTarget, turnChanges);
    if (fileOutcome.blocked) {
      // 存在外部修改或检查点缺失：返回 blocked + 预览，让 ConversationFileRewindDialog 引导用户选择“仅回退对话”。
      return createCommandAck({
        commandId,
        status: "accepted",
        revisionAtDecision: host.projector.getRevision(),
        result: {
          type: "editUserQuery",
          disposition: "blocked",
          sessionId: host.sessionId,
          reasonCode: "workspace_conflict",
          preview: fileOutcome.preview,
        },
      });
    }
    if (fileOutcome.applied && fileOutcome.restoredTurnIds.length > 0) {
      host.broadcastCommit?.(host.projector.markTurnFilesReverted(fileOutcome.restoredTurnIds));
    }
  }
  host.checkpoints?.pruneFromTurn(checkpointTarget);

  let rewoundFromDisk = false;
  const sessionFile = host.getSessionFilePath();
  if (sessionFile) {
    try {
      const hydrated = await rewindPiSessionFileBeforeOrdinal({
        filePath: sessionFile,
        sessionId: host.sessionId,
        cwd: host.cwd,
        userOrdinal: targetInfo.userOrdinal,
        catalog: host.catalog,
      });
      if (hydrated) {
        host.reloadFromHydratedDisk(sessionFile, hydrated);
        rewoundFromDisk = true;
      }
    } catch (error) {
      logger.warn(undefined, `Pi editUserQuery 磁盘回退失败: ${formatRedactedPiError(error)}`);
    }
  }
  if (!rewoundFromDisk) {
    host.rewindInMemoryBeforeRow(payload.target.rowId, `pi-${randomUUID()}`);
  }
  const effectiveMode =
    payload.planEnabled === true
      ? "plan"
      : payload.mode
        ? normalizePiExecutionMode(payload.mode)
        : undefined;
  if (effectiveMode) await host.applyModeSwitch(effectiveMode);
  const startAck = await host.startFreshTurn(
    {
      commandId,
      clientId,
      text: payload.newText,
      attachments:
        payload.attachments !== undefined ? payload.attachments : targetInfo.row.attachments,
      conversationQuotes:
        payload.conversationQuotes !== undefined
          ? payload.conversationQuotes
          : targetInfo.row.conversationQuotes,
      modelSelection: payload.modelSelection ?? targetInfo.row.modelSelection,
      inputOrigin,
    },
    { nonBlocking: true },
  );
  if (startAck.status !== "accepted") return startAck;
  return createCommandAck({
    commandId,
    status: "accepted",
    revisionAtDecision: host.projector.getRevision(),
    result: { type: "editUserQuery", disposition: "rewind", sessionId: host.sessionId },
  });
}

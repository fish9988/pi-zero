/**
 * Pi 会话回合级 Git 文件检查点管理器（适配器层，复用现有 IGitCheckpointService）。
 *
 * - 每个新回合开始前按 `(turnId, headerRowId, userRowId)` 捕获一次工作区快照（非 Git 目录或失败时静默降级）；
 * - 回合结算后捕获结束快照，供三方冲突检测区分“Pi 修改”与“用户/外部修改”；
 * - 负责 `conversationFileRewindPreviewV4` 预览、独立 `applyFileRewind` 以及 `editUserQuery(workspaceMode="rewind")` 恢复。
 */
import type { GitCheckpointMeta } from "@zcode/shared";
import type {
  V4ConversationFileChangesResult,
  V4ConversationFileRewindPreviewResult,
} from "@zcode/shared/zcode-protocol-v4";
import type { IGitCheckpointService } from "#src/git/gitCheckpoint.js";
import { createServiceLogger } from "#src/logger/serviceLogger.js";
import { formatRedactedPiError } from "#src/pi-runtime/adapters/piDiscover.js";

const logger = createServiceLogger("pi-turn-checkpoint");

export interface PiTurnCheckpointRecord {
  readonly turnId: string;
  readonly headerRowId: number;
  readonly userRowId: number;
  readonly beforeCheckpoint: GitCheckpointMeta;
  afterCheckpoint?: GitCheckpointMeta | undefined;
  reverted: boolean;
}

export interface PiTurnCheckpointLookup {
  readonly rowId: number;
  readonly entityId?: string | undefined;
  readonly turnId?: string | undefined;
}

function normalizePathKey(
  rawPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  // Bugfix 原因：Windows 文件路径盘符与目录名大小写不敏感，对比工具写入路径与 Git diff 路径需统一小写。
  const normalized = rawPath.trim().replace(/\\/g, "/");
  return platform === "win32" ? normalized.toLowerCase() : normalized;
}

function buildToolInfoMap(
  turnChanges?: V4ConversationFileChangesResult | undefined,
): Map<string, { operationCount: number; toolNames: string[] }> {
  const map = new Map<string, { operationCount: number; toolNames: string[] }>();
  if (!turnChanges) return map;
  for (const item of turnChanges.items) {
    const key = normalizePathKey(item.path);
    if (!key) continue;
    map.set(key, {
      operationCount: Math.max(1, item.writeCount),
      toolNames: [...item.toolNames],
    });
  }
  return map;
}

function lookupToolInfo(
  map: Map<string, { operationCount: number; toolNames: string[] }>,
  file: { path: string; workspaceRelativePath: string; repoRelativePath: string },
): { operationCount: number; toolNames: string[] } {
  return (
    map.get(normalizePathKey(file.workspaceRelativePath)) ??
    map.get(normalizePathKey(file.path)) ??
    map.get(normalizePathKey(file.repoRelativePath)) ?? {
      operationCount: 1,
      toolNames: ["git_checkpoint"],
    }
  );
}

export class PiTurnCheckpointManager {
  private readonly records: PiTurnCheckpointRecord[] = [];
  private readonly service: IGitCheckpointService | undefined;
  private readonly cwd: string;
  private readonly sessionId: string;
  private unavailableReason: string | null = null;
  private pendingCapture: Promise<void> | null = null;

  constructor(options: {
    readonly sessionId: string;
    readonly cwd: string;
    readonly gitCheckpointService?: IGitCheckpointService | undefined;
  }) {
    this.sessionId = options.sessionId;
    this.cwd = options.cwd;
    this.service = options.gitCheckpointService;
  }

  isAvailable(): boolean {
    return this.service !== undefined && this.unavailableReason === null;
  }

  hasCheckpointForTurn(turnId: string): boolean {
    return this.records.some((record) => record.turnId === turnId && !record.reverted);
  }

  /** 在回合开始前捕获工作区基线快照；非 Git 工作区或服务缺失时静默降级不阻断对话。 */
  async captureBeforeTurn(input: {
    readonly turnId: string;
    readonly headerRowId: number;
    readonly userRowId: number;
  }): Promise<boolean> {
    if (!this.service || this.unavailableReason !== null) return false;
    const task = (async (): Promise<boolean> => {
      try {
        const meta = await this.service!.createCheckpoint({ workspacePath: this.cwd });
        this.records.push({
          turnId: input.turnId,
          headerRowId: input.headerRowId,
          userRowId: input.userRowId,
          beforeCheckpoint: meta,
          reverted: false,
        });
        return true;
      } catch (error) {
        const message = formatRedactedPiError(error);
        if (/not inside a Git repository|Git binary is not available/i.test(message)) {
          this.unavailableReason = message;
        }
        logger.debug(
          undefined,
          `Pi 回合前检查点跳过 session=${this.sessionId} turn=${input.turnId}: ${message}`,
        );
        return false;
      }
    })();
    this.pendingCapture = task.then(() => undefined);
    return task;
  }

  /** 回合结算后记录结束快照，作为后续预览与回滚检测外部人工改动的基线。 */
  async captureAfterTurn(turnId: string): Promise<void> {
    if (!this.service || this.unavailableReason !== null) return;
    await this.waitForPendingCapture();
    const record = this.records.find((item) => item.turnId === turnId);
    if (!record || record.afterCheckpoint) return;
    try {
      record.afterCheckpoint = await this.service.createCheckpoint({ workspacePath: this.cwd });
    } catch (error) {
      logger.debug(
        undefined,
        `Pi 回合后检查点跳过 session=${this.sessionId} turn=${turnId}: ${formatRedactedPiError(error)}`,
      );
    }
  }

  async waitForPendingCapture(): Promise<void> {
    await this.pendingCapture?.catch(() => undefined);
  }

  findRecord(target: PiTurnCheckpointLookup): PiTurnCheckpointRecord | undefined {
    for (let i = this.records.length - 1; i >= 0; i -= 1) {
      const record = this.records[i]!;
      if (
        record.headerRowId === target.rowId ||
        record.userRowId === target.rowId ||
        (target.turnId && record.turnId === target.turnId) ||
        (target.entityId && record.turnId === target.entityId)
      ) {
        return record;
      }
    }
    return undefined;
  }

  /** 预览将工作区恢复到指定回合前快照所影响的安全文件与外部冲突文件。 */
  async previewRewind(
    target: PiTurnCheckpointLookup,
    turnChanges?: V4ConversationFileChangesResult | undefined,
  ): Promise<V4ConversationFileRewindPreviewResult> {
    await this.waitForPendingCapture();
    const record = this.findRecord(target);
    const toolInfoMap = buildToolInfoMap(turnChanges);

    if (!this.service || !record) {
      const missingFiles = (turnChanges?.items ?? []).map((item) => ({
        path: item.path,
        operationCount: Math.max(1, item.writeCount),
        reason: "checkpoint_missing" as const,
        toolNames: [...item.toolNames],
      }));
      return {
        canApply: false,
        safeFiles: [],
        unsafeFiles: missingFiles,
        ignoredFiles: [],
      };
    }

    const latestAfter = this.findLatestAfterCheckpointFrom(record);
    let currentCp: GitCheckpointMeta | null = null;
    try {
      currentCp = await this.service.createCheckpoint({ workspacePath: this.cwd });
      const baseline = latestAfter ?? currentCp;
      const turnDiff = await this.service.diffCheckpoints({
        workspacePath: this.cwd,
        fromCheckpointId: baseline.checkpointId,
        toCheckpointId: record.beforeCheckpoint.checkpointId,
      });

      // 通过对比回合结束基线与当前实时快照，识别用户或外部进程在回合结束后的手工修改。
      const externallyModified = new Set<string>();
      if (latestAfter && latestAfter.commitOid !== currentCp.commitOid) {
        const externalDiff = await this.service.diffCheckpoints({
          workspacePath: this.cwd,
          fromCheckpointId: latestAfter.checkpointId,
          toCheckpointId: currentCp.checkpointId,
        });
        for (const file of externalDiff.files) {
          externallyModified.add(normalizePathKey(file.workspaceRelativePath));
          externallyModified.add(normalizePathKey(file.path));
          if (file.originalPath) {
            externallyModified.add(normalizePathKey(file.originalPath));
          }
        }
      }

      const safeFiles: V4ConversationFileRewindPreviewResult["safeFiles"] = [];
      const unsafeFiles: V4ConversationFileRewindPreviewResult["unsafeFiles"] = [];
      for (const file of turnDiff.files) {
        const displayPath = file.workspaceRelativePath || file.repoRelativePath || file.path;
        const info = lookupToolInfo(toolInfoMap, file);
        const relKey = normalizePathKey(file.workspaceRelativePath);
        const absKey = normalizePathKey(file.path);
        if (externallyModified.has(relKey) || externallyModified.has(absKey)) {
          unsafeFiles.push({
            path: displayPath,
            operationCount: info.operationCount,
            reason: "external_modified",
            toolNames: info.toolNames,
          });
        } else {
          safeFiles.push({
            action: file.kind === "deleted" ? "delete" : "restore",
            operationCount: info.operationCount,
            path: displayPath,
            toolNames: info.toolNames,
          });
        }
      }

      return {
        canApply: safeFiles.length > 0 && unsafeFiles.length === 0,
        safeFiles,
        unsafeFiles,
        ignoredFiles: [],
      };
    } catch (error) {
      const message = formatRedactedPiError(error);
      logger.warn(
        undefined,
        `Pi 文件回退预览失败 session=${this.sessionId} turn=${record.turnId}: ${message}`,
      );
      return {
        canApply: false,
        safeFiles: [],
        unsafeFiles: [
          {
            path: this.cwd,
            operationCount: 0,
            reason: "checkpoint_unreadable",
            message,
            toolNames: [],
          },
        ],
        ignoredFiles: [],
      };
    } finally {
      if (currentCp) {
        await this.service
          .deleteCheckpoint({
            workspacePath: this.cwd,
            checkpointId: currentCp.checkpointId,
          })
          .catch(() => {});
      }
    }
  }

  /** 将工作区安全恢复到指定回合前快照；存在外部冲突时拒绝覆盖并返回详细冲突预览。 */
  async restoreToBeforeTurn(
    target: PiTurnCheckpointLookup,
    turnChanges?: V4ConversationFileChangesResult | undefined,
  ): Promise<{
    readonly applied: boolean;
    readonly blocked: boolean;
    readonly preview: V4ConversationFileRewindPreviewResult;
    readonly restoredTurnIds: readonly string[];
    readonly checkpointId?: string | undefined;
  }> {
    await this.waitForPendingCapture();
    const record = this.findRecord(target);
    const preview = await this.previewRewind(target, turnChanges);
    if (!this.service || !record) {
      return {
        applied: false,
        blocked: preview.unsafeFiles.length > 0,
        preview,
        restoredTurnIds: [],
      };
    }
    if (preview.unsafeFiles.length > 0) {
      return { applied: false, blocked: true, preview, restoredTurnIds: [] };
    }
    if (preview.safeFiles.length === 0) {
      return {
        applied: false,
        blocked: false,
        preview,
        restoredTurnIds: [],
        checkpointId: record.beforeCheckpoint.checkpointId,
      };
    }

    const latestAfter = this.findLatestAfterCheckpointFrom(record);
    let ephemeralFrom: GitCheckpointMeta | null = null;
    try {
      const fromCp =
        latestAfter ??
        (ephemeralFrom = await this.service.createCheckpoint({ workspacePath: this.cwd }));
      const restored = await this.service.restoreBetweenCheckpoints({
        workspacePath: this.cwd,
        fromCheckpointId: fromCp.checkpointId,
        toCheckpointId: record.beforeCheckpoint.checkpointId,
        force: false,
      });
      if (!restored.success) {
        const conflictPreview: V4ConversationFileRewindPreviewResult = {
          canApply: false,
          safeFiles: [],
          unsafeFiles: (restored.conflicts ?? []).map((conflict) => ({
            path: conflict.workspaceRelativePath || conflict.path,
            operationCount: 1,
            reason: "external_modified",
            message: conflict.reason,
            toolNames: [],
          })),
          ignoredFiles: [],
        };
        return { applied: false, blocked: true, preview: conflictPreview, restoredTurnIds: [] };
      }

      const idx = this.records.indexOf(record);
      const restoredTurnIds: string[] = [];
      for (let i = idx; i < this.records.length; i += 1) {
        const item = this.records[i]!;
        item.reverted = true;
        restoredTurnIds.push(item.turnId);
      }
      return {
        applied: true,
        blocked: false,
        preview,
        restoredTurnIds,
        checkpointId: record.beforeCheckpoint.checkpointId,
      };
    } finally {
      if (ephemeralFrom) {
        await this.service
          .deleteCheckpoint({
            workspacePath: this.cwd,
            checkpointId: ephemeralFrom.checkpointId,
          })
          .catch(() => {});
      }
    }
  }

  /** 对话回退时裁剪该回合及之后的检查点记录，并异步清理其隐藏 Git ref。 */
  pruneFromTurn(target: PiTurnCheckpointLookup): void {
    const record = this.findRecord(target);
    if (!record) return;
    const idx = this.records.indexOf(record);
    if (idx < 0) return;
    const removed = this.records.splice(idx);
    this.deleteRemovedCheckpoints(removed);
  }

  dispose(): void {
    const removed = this.records.splice(0);
    this.deleteRemovedCheckpoints(removed);
  }

  private findLatestAfterCheckpointFrom(
    target: PiTurnCheckpointRecord,
  ): GitCheckpointMeta | undefined {
    const idx = this.records.indexOf(target);
    for (let i = this.records.length - 1; i >= Math.max(0, idx); i -= 1) {
      const candidate = this.records[i]?.afterCheckpoint;
      if (candidate) return candidate;
    }
    return undefined;
  }

  private deleteRemovedCheckpoints(records: readonly PiTurnCheckpointRecord[]): void {
    if (!this.service || records.length === 0) return;
    for (const record of records) {
      void this.service
        .deleteCheckpoint({
          workspacePath: this.cwd,
          checkpointId: record.beforeCheckpoint.checkpointId,
        })
        .catch(() => {});
      if (record.afterCheckpoint) {
        void this.service
          .deleteCheckpoint({
            workspacePath: this.cwd,
            checkpointId: record.afterCheckpoint.checkpointId,
          })
          .catch(() => {});
      }
    }
  }
}

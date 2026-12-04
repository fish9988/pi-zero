/**
 * Pi 磁盘历史索引差量合并与单会话离线水合/旧版只读存档加载辅助（adapters 层）。
 *
 * 严格零子进程：仅读取 `.jsonl` 文件或只读旧版 SQLite 存档，绝不拉起 Pi 子进程。
 */
import { randomUUID } from "node:crypto";
import { Emitter } from "@zcode/rpc";
import {
  resolveWorkspaceKey,
  type SessionLifecycleSnapshot,
  type ZCodeSessionInfo,
} from "@zcode/shared";
import type {
  CommandAck,
  ConversationSnapshot,
  ConversationTopicWireCandidate,
  SessionSummary,
  SessionsIndexTopicWireCandidate,
  WireConversationRow,
  WorkspaceConfigTopicWireCandidate,
} from "@zcode/shared/zcode-protocol-v4";
import type { ZCodeAgentWorkspaceTarget } from "#src/zcode-agent/zcodeAgent.js";
import type { TopicSubscriptionState } from "#src/pi-runtime/adapters/piFrameEncoder.js";
import { createLegacyReadOnlyConversationSnapshot } from "#src/pi-runtime/domain/piArchiveSnapshotFactory.js";
import {
  hydratePiJsonlSession,
  type HydratedPiSessionResult,
} from "#src/pi-runtime/domain/piJsonlHydrator.js";
import { readLegacyZCodeArchiveSession } from "#src/pi-runtime/adapters/legacySessionArchive.js";
import type { PiModelCatalog } from "#src/pi-runtime/adapters/piModelCatalog.js";
import type { PiSessionController } from "#src/pi-runtime/adapters/piSessionController.js";
import {
  normalizeWorkspacePathKey,
  type PiDiskSessionRecord,
  type PiSessionIndexScanner,
} from "#src/pi-runtime/adapters/piSessionIndexScanner.js";

function areSessionSummariesEqual(a: SessionSummary, b: SessionSummary): boolean {
  return (
    a.sessionId === b.sessionId &&
    a.workspaceId === b.workspaceId &&
    a.title === b.title &&
    a.titleSource === b.titleSource &&
    a.phase === b.phase &&
    a.lastOutcome === b.lastOutcome &&
    a.sessionEnded === b.sessionEnded &&
    a.hasBackgroundWork === b.hasBackgroundWork &&
    a.lastActivityAt === b.lastActivityAt &&
    a.lastAssistantPreview === b.lastAssistantPreview &&
    a.createdAt === b.createdAt
  );
}

/**
 * 计算磁盘扫描前后的外部会话差量：
 * - 已被内存 live controller 接管的会话静默更新缓存而不发盘面 delta，避免自写 `fs.watch` 回声风暴；
 * - 已在本轮删除的 `deletedSessionIds` 不会被外部扫描复活。
 */
export function diffDiskSessionSummaries(input: {
  prev: ReadonlyMap<string, PiDiskSessionRecord>;
  next: readonly PiDiskSessionRecord[];
  ownedSessionIds: ReadonlySet<string>;
  deletedSessionIds: ReadonlySet<string>;
}): {
  nextMap: Map<string, PiDiskSessionRecord>;
  upserted: SessionSummary[];
  removed: string[];
} {
  const nextMap = new Map<string, PiDiskSessionRecord>();
  const upserted: SessionSummary[] = [];

  for (const record of input.next) {
    if (input.deletedSessionIds.has(record.sessionId)) continue;
    nextMap.set(record.sessionId, record);
    if (input.ownedSessionIds.has(record.sessionId)) continue;
    const prevRecord = input.prev.get(record.sessionId);
    if (!prevRecord || !areSessionSummariesEqual(prevRecord.summary, record.summary)) {
      upserted.push(record.summary);
    }
  }

  const removed: string[] = [];
  for (const prevId of input.prev.keys()) {
    if (
      !nextMap.has(prevId) &&
      !input.ownedSessionIds.has(prevId) &&
      !input.deletedSessionIds.has(prevId)
    ) {
      removed.push(prevId);
    }
  }

  return { nextMap, upserted, removed };
}

/** 合并内存活跃控制器与磁盘扫描索引（live 控制器优先，按最近活跃时间倒序）。 */
export function mergePublishedSessionSummaries(
  sessions: ReadonlyMap<string, PiSessionController>,
  diskSessions: ReadonlyMap<string, PiDiskSessionRecord>,
  deletedSessionIds: ReadonlySet<string>,
): SessionSummary[] {
  const merged = new Map<string, SessionSummary>();
  for (const [sessionId, record] of diskSessions) {
    if (deletedSessionIds.has(sessionId)) continue;
    merged.set(sessionId, record.summary);
  }
  for (const [sessionId, controller] of sessions) {
    if (deletedSessionIds.has(sessionId)) continue;
    if (controller.isPublishedToIndex()) {
      merged.set(sessionId, controller.getSummary());
    }
  }
  return [...merged.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
}

/** 由磁盘摘要直接构造 `ZCodeSessionInfo`，供 `listSessions` 零子进程返回。 */
export function buildDiskSummaryLegacySessionInfo(
  summary: SessionSummary,
  workspacePath: string,
  workspaceIdentity?: string | undefined,
): ZCodeSessionInfo {
  const status: ZCodeSessionInfo["status"] =
    summary.phase === "error"
      ? "error"
      : summary.phase === "completedSuccess" || summary.phase === "completedInterrupted"
        ? "completed"
        : "idle";
  return {
    sessionId: summary.sessionId,
    workspace: {
      workspacePath,
      workspaceKey: resolveWorkspaceKey({
        workspacePath,
        ...(workspaceIdentity ? { workspaceIdentity } : {}),
      }),
      ...(workspaceIdentity ? { workspaceIdentity } : {}),
    },
    ...(summary.parentSessionId ? { parentSessionId: summary.parentSessionId } : {}),
    sessionKind: "interactive",
    title: summary.title,
    titleSource: summary.titleSource ?? "default",
    mode: "build",
    status,
    createdAt: summary.createdAt,
    updatedAt: summary.lastActivityAt,
  };
}

/** 离线读取单个 Pi `.jsonl` 文件并水合为可直接装入 `PiSessionController` 的结果。 */
export async function loadHydratedPiSessionFromDisk(input: {
  scanner: PiSessionIndexScanner;
  record: PiDiskSessionRecord;
  workspacePath: string;
  catalog: PiModelCatalog;
}): Promise<{ readonly filePath: string; readonly hydrated: HydratedPiSessionResult } | null> {
  return loadHydratedPiSessionFileFromDisk({
    scanner: input.scanner,
    filePath: input.record.file,
    sessionId: input.record.sessionId,
    fallbackCwd: input.record.cwd || input.workspacePath,
    fallbackMtimeMs: input.record.modifiedAt,
    catalog: input.catalog,
  });
}

/** 按指定 `.jsonl` 文件路径直接离线水合（兼容首轮 `rewindTo` 后仅剩 1 行 header 的空壳会话）。 */
export async function loadHydratedPiSessionFileFromDisk(input: {
  scanner: PiSessionIndexScanner;
  filePath: string;
  sessionId: string;
  fallbackCwd: string;
  fallbackMtimeMs?: number | undefined;
  catalog: PiModelCatalog;
}): Promise<{ readonly filePath: string; readonly hydrated: HydratedPiSessionResult } | null> {
  const rawContent = await input.scanner.readFullSessionFile(input.filePath);
  if (rawContent === null) return null;
  const snap = input.catalog.getSnapshot();
  const hydrated = hydratePiJsonlSession({
    rawContent,
    fallbackSessionId: input.sessionId,
    fallbackCwd: input.fallbackCwd,
    fallbackMtimeMs: input.fallbackMtimeMs ?? Date.now(),
    catalogModels: snap.models,
    defaultModel: snap.defaultModel,
    defaultThinkingLevel: snap.defaultThinkingLevel,
  });
  return { filePath: input.filePath, hydrated };
}

/** 回退后重新加载会话：兼容末轮回退与首轮回退（1 行 header 空壳，不在侧栏索引里）。 */
export async function reloadRewoundPiSessionFromDisk(input: {
  scanner: PiSessionIndexScanner;
  bucket: PiWorkspaceBucket;
  sessionId: string;
  fallbackFilePath: string | null;
  catalog: PiModelCatalog;
}): Promise<{ readonly filePath: string; readonly hydrated: HydratedPiSessionResult } | null> {
  const record = await input.scanner.findBySessionId(input.sessionId, input.bucket.workspaceKey);
  if (input.bucket.disposed) return null;
  if (record) {
    input.bucket.diskSessions.set(input.sessionId, record);
    return loadHydratedPiSessionFromDisk({
      scanner: input.scanner,
      record,
      workspacePath: input.bucket.workspacePath,
      catalog: input.catalog,
    });
  }
  input.bucket.diskSessions.delete(input.sessionId);
  if (!input.fallbackFilePath) return null;
  return loadHydratedPiSessionFileFromDisk({
    scanner: input.scanner,
    filePath: input.fallbackFilePath,
    sessionId: input.sessionId,
    fallbackCwd: input.bucket.workspacePath,
    catalog: input.catalog,
  });
}

/** 为不存在于 Pi `.jsonl` 磁盘索引的旧版 ZCode 历史会话构造只读存档快照（零子进程）。 */
export async function buildLegacyReadOnlyArchivePayload(input: {
  sessionId: string;
  env?: NodeJS.ProcessEnv | undefined;
}): Promise<{ readonly snapshot: ConversationSnapshot; readonly rows: WireConversationRow[] }> {
  const recovered = await readLegacyZCodeArchiveSession(input.sessionId, { env: input.env });
  return createLegacyReadOnlyConversationSnapshot({
    sessionId: input.sessionId,
    logEpoch: `pi-legacy-${randomUUID()}`,
    attemptId: `legacy-${randomUUID()}`,
    nowMs: Date.now(),
    title: recovered?.title,
    recoveredRows: recovered?.recoveredRows,
  });
}

/** 对照 live 控制器与磁盘索引核对会话存在性；未知/旧版 ID 一律返回 `exists: false, deleted: false`。 */
export function buildReconciledSessionsResult(input: {
  sessionIds: readonly string[];
  sessions: ReadonlyMap<string, PiSessionController>;
  diskSessions: ReadonlyMap<string, PiDiskSessionRecord>;
  deletedSessionIds: ReadonlySet<string>;
}) {
  return {
    sessions: input.sessionIds.map((sessionId) => {
      const controller = input.sessions.get(sessionId);
      let summary: SessionSummary | undefined;
      if (controller && controller.isPublishedToIndex()) {
        summary = controller.getSummary();
      } else if (!input.deletedSessionIds.has(sessionId)) {
        summary = input.diskSessions.get(sessionId)?.summary;
      }
      if (!summary) {
        return { sessionId, exists: false as const, deleted: false as const };
      }
      return {
        sessionId,
        exists: true as const,
        deleted: false,
        ...(summary.parentSessionId ? { parentSessionId: summary.parentSessionId } : {}),
        title: summary.title,
        titleSource: summary.titleSource ?? "default",
        createdAt: summary.createdAt,
        updatedAt: summary.lastActivityAt,
        ...(summary.lastOutcome ? { lastOutcome: summary.lastOutcome } : {}),
      };
    }),
  };
}

export interface PiWorkspaceBucket {
  readonly workspaceKey: string;
  readonly workspacePath: string;
  readonly workspaceIdentity: string | undefined;
  readonly generation: number;
  readonly identity: string;
  readonly sessions: Map<string, PiSessionController>;
  diskSessions: Map<string, PiDiskSessionRecord>;
  readonly deletedSessionIds: Set<string>;
  readonly hydratingDiskSessions: Map<string, Promise<PiSessionController | null>>;
  readonly hydratingOpenSessions: Map<string, Promise<PiSessionController>>;
  initialScanDone: boolean;
  initialScanPromise: Promise<void> | null;
  refreshPromise: Promise<void> | null;
  refreshPending: boolean;
  watcherDispose: (() => void) | null;
  readonly deferredTimers: Set<ReturnType<typeof setTimeout>>;
  disposed: boolean;
  readonly conversationFrameEmitter: Emitter<ConversationTopicWireCandidate>;
  readonly sessionsIndexFrameEmitter: Emitter<SessionsIndexTopicWireCandidate>;
  readonly workspaceConfigFrameEmitter: Emitter<WorkspaceConfigTopicWireCandidate>;
  readonly sessionLifecycleEmitter: Emitter<SessionLifecycleSnapshot>;
  readonly sessionsIndexLogEpoch: string;
  sessionsIndexSeq: number;
  readonly sessionsIndexSubs: Map<string, TopicSubscriptionState>;
  readonly workspaceConfigLogEpoch: string;
  workspaceConfigSeq: number;
  readonly workspaceConfigSubs: Map<string, TopicSubscriptionState>;
  readonly commandAckCache: Map<string, CommandAck>;
}

export function createPiWorkspaceBucket(
  target: ZCodeAgentWorkspaceTarget,
  workspaceKey: string,
  generation: number,
): PiWorkspaceBucket {
  return {
    workspaceKey,
    workspacePath: target.workspacePath,
    workspaceIdentity: target.workspaceIdentity,
    generation,
    identity: `pi-ws-${randomUUID()}`,
    sessions: new Map(),
    diskSessions: new Map(),
    deletedSessionIds: new Set(),
    hydratingDiskSessions: new Map(),
    hydratingOpenSessions: new Map(),
    initialScanDone: false,
    initialScanPromise: null,
    refreshPromise: null,
    refreshPending: false,
    watcherDispose: null,
    deferredTimers: new Set(),
    disposed: false,
    conversationFrameEmitter: new Emitter(),
    sessionsIndexFrameEmitter: new Emitter(),
    workspaceConfigFrameEmitter: new Emitter(),
    sessionLifecycleEmitter: new Emitter(),
    sessionsIndexLogEpoch: `pi-idx-${randomUUID()}`,
    sessionsIndexSeq: 0,
    sessionsIndexSubs: new Map(),
    workspaceConfigLogEpoch: `pi-cfg-${randomUUID()}`,
    workspaceConfigSeq: 0,
    workspaceConfigSubs: new Map(),
    commandAckCache: new Map(),
  };
}

export async function disposePiWorkspaceBucket(
  bucket: PiWorkspaceBucket,
  onUnavailable: () => void,
): Promise<void> {
  bucket.disposed = true;
  bucket.watcherDispose?.();
  bucket.watcherDispose = null;
  for (const timer of bucket.deferredTimers) clearTimeout(timer);
  bucket.deferredTimers.clear();
  const controllers = [...bucket.sessions.values()];
  bucket.sessions.clear();
  bucket.diskSessions.clear();
  bucket.sessionsIndexSubs.clear();
  bucket.workspaceConfigSubs.clear();
  onUnavailable();
  await Promise.all(controllers.map((controller) => controller.disposeAndWait()));
  bucket.conversationFrameEmitter.dispose();
  bucket.sessionsIndexFrameEmitter.dispose();
  bucket.workspaceConfigFrameEmitter.dispose();
  bucket.sessionLifecycleEmitter.dispose();
}

export function buildAllDiscoveredPiSessions(input: {
  readonly diskRecords: readonly import("#src/pi-runtime/adapters/piSessionIndexScanner.js").PiDiskSessionRecord[];
  readonly workspaces: ReadonlyMap<string, PiWorkspaceBucket>;
  readonly platform?: NodeJS.Platform | undefined;
}): import("#src/pi-runtime/contract.js").PiDiscoveredSessionRecord[] {
  const deletedIds = new Set<string>();
  for (const bucket of input.workspaces.values()) {
    for (const deletedId of bucket.deletedSessionIds) deletedIds.add(deletedId);
  }
  const bySessionId = new Map<
    string,
    import("#src/pi-runtime/contract.js").PiDiscoveredSessionRecord
  >();
  for (const record of input.diskRecords) {
    if (deletedIds.has(record.sessionId)) continue;
    bySessionId.set(record.sessionId, {
      sessionId: record.sessionId,
      cwd: record.cwd,
      normalizedCwd: record.normalizedCwd,
      file: record.file,
      title: record.summary.title,
      titleSource: record.summary.titleSource === "custom" ? "custom" : "default",
      createdAt: record.summary.createdAt,
      lastActivityAt: record.summary.lastActivityAt,
      ...(record.summary.lastOutcome ? { lastOutcome: record.summary.lastOutcome } : {}),
      ...(record.summary.parentSessionId
        ? { parentSessionId: record.summary.parentSessionId }
        : {}),
      live: false,
    });
  }
  for (const bucket of input.workspaces.values()) {
    if (bucket.disposed) continue;
    for (const [sessionId, controller] of bucket.sessions) {
      if (deletedIds.has(sessionId) || controller.readOnly || !controller.isPublishedToIndex()) {
        continue;
      }
      const summary = controller.getSummary();
      const cwd = controller.cwd || bucket.workspacePath;
      const normalizedCwd = normalizeWorkspacePathKey(cwd, input.platform);
      if (!normalizedCwd) continue;
      const existing = bySessionId.get(sessionId);
      const file = controller.getSessionFilePath() ?? existing?.file;
      bySessionId.set(sessionId, {
        sessionId,
        cwd,
        normalizedCwd,
        ...(file ? { file } : {}),
        title: summary.title || existing?.title || "",
        titleSource: summary.titleSource === "custom" ? "custom" : "default",
        createdAt: summary.createdAt,
        lastActivityAt: Math.max(summary.lastActivityAt, existing?.lastActivityAt ?? 0),
        ...(summary.lastOutcome ? { lastOutcome: summary.lastOutcome } : {}),
        ...(summary.parentSessionId ? { parentSessionId: summary.parentSessionId } : {}),
        live: true,
      });
    }
  }
  return [...bySessionId.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
}

/** 将运行时设置补丁（best-effort、互不阻塞）下发到所有仍存活的 Pi RPC 客户端。 */
export async function applyPiLiveSessionSettingsPatch(
  clients: readonly Pick<
    import("#src/pi-runtime/adapters/piRpcClient.js").PiRpcClient,
    "alive" | "setAutoCompaction" | "setSteeringMode" | "setFollowUpMode"
  >[],
  patch: import("#src/pi-runtime/contract.js").PiLiveSessionSettingsPatch,
): Promise<number> {
  const liveClients = clients.filter((client) => client.alive);
  if (liveClients.length === 0) return 0;
  await Promise.allSettled(
    liveClients.map((client) => {
      const tasks: Promise<void>[] = [];
      if (typeof patch.autoCompaction === "boolean") {
        tasks.push(client.setAutoCompaction(patch.autoCompaction));
      }
      if (patch.steeringMode === "all" || patch.steeringMode === "one-at-a-time") {
        tasks.push(client.setSteeringMode(patch.steeringMode));
      }
      if (patch.followUpMode === "all" || patch.followUpMode === "one-at-a-time") {
        tasks.push(client.setFollowUpMode(patch.followUpMode));
      }
      return Promise.allSettled(tasks);
    }),
  );
  return liveClients.length;
}

/** 遍历工作区桶并把 `compaction.enabled` / `steeringMode` / `followUpMode` 热同步至存活会话。 */
export async function syncPiLiveSessionSettingsAcrossWorkspaces(input: {
  readonly workspaces: ReadonlyMap<string, PiWorkspaceBucket>;
  readonly patch: import("#src/pi-runtime/contract.js").PiLiveSessionSettingsPatch;
  readonly workspacePath?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
}): Promise<number> {
  const targetPathKey = input.workspacePath?.trim()
    ? normalizeWorkspacePathKey(input.workspacePath, input.platform)
    : null;
  const clients: import("#src/pi-runtime/adapters/piRpcClient.js").PiRpcClient[] = [];
  for (const bucket of input.workspaces.values()) {
    if (bucket.disposed) continue;
    if (
      targetPathKey &&
      normalizeWorkspacePathKey(bucket.workspacePath, input.platform) !== targetPathKey
    ) {
      continue;
    }
    for (const ctrl of bucket.sessions.values()) {
      const client = ctrl.getLiveClient();
      if (client) clients.push(client);
    }
  }
  return applyPiLiveSessionSettingsPatch(clients, input.patch);
}

/**
 * 在工作区桶注册表中按精确键或 Windows/路径归一化回退查找已有桶，同时严格保持不同 `workspaceIdentity` 隔离。
 */
export function findMatchingPiWorkspaceBucket(input: {
  readonly workspaces: ReadonlyMap<string, PiWorkspaceBucket>;
  readonly target: ZCodeAgentWorkspaceTarget;
  readonly platform?: NodeJS.Platform | undefined;
  readonly requireUnscopedForFallback?: boolean | undefined;
}): PiWorkspaceBucket | undefined {
  const direct = input.workspaces.get(resolveWorkspaceKey(input.target));
  if (direct) return direct;
  // Bugfix 原因：Windows 盘符大小写（`c:\Repo` vs `C:\Repo`）、斜杠方向、尾部斜杠差异，或桶按 `workspaceIdentity`
  // 建键而调用方仅传 `{ workspacePath }` 时，精确 Map.get 会 miss；这里在不破坏不同 workspaceIdentity 隔离前提下按归一化路径回退匹配。
  const targetIdentity = input.target.workspaceIdentity?.trim();
  if (input.requireUnscopedForFallback && targetIdentity) return undefined;
  const normalizedTarget = input.target.workspacePath?.trim()
    ? normalizeWorkspacePathKey(input.target.workspacePath, input.platform)
    : "";
  if (!normalizedTarget) return undefined;
  let fallbackWithIdentity: PiWorkspaceBucket | undefined;
  for (const bucket of input.workspaces.values()) {
    if (bucket.disposed) continue;
    if (normalizeWorkspacePathKey(bucket.workspacePath, input.platform) !== normalizedTarget) {
      continue;
    }
    if (targetIdentity) {
      if (bucket.workspaceIdentity?.trim() === targetIdentity) return bucket;
      continue;
    }
    if (!bucket.workspaceIdentity?.trim()) return bucket;
    if (!input.requireUnscopedForFallback) fallbackWithIdentity ??= bucket;
  }
  return fallbackWithIdentity;
}

/** 在指定（或全部）工作区桶中查找任意存活 `PiRpcClient`。 */
export function findLiveClientInWorkspaceBuckets(input: {
  readonly workspaces: ReadonlyMap<string, PiWorkspaceBucket>;
  readonly workspacePath?: string | undefined;
  readonly workspaceIdentity?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
}): import("#src/pi-runtime/adapters/piRpcClient.js").PiRpcClient | null {
  if (input.workspacePath?.trim() || input.workspaceIdentity?.trim()) {
    const bucket = findMatchingPiWorkspaceBucket({
      workspaces: input.workspaces,
      target: {
        workspacePath: input.workspacePath?.trim() ?? "",
        ...(input.workspaceIdentity?.trim()
          ? { workspaceIdentity: input.workspaceIdentity.trim() }
          : {}),
      },
      platform: input.platform,
    });
    if (!bucket) return null;
    for (const ctrl of bucket.sessions.values()) {
      const client = ctrl.getLiveClient();
      if (client) return client;
    }
    return null;
  }
  for (const bucket of input.workspaces.values()) {
    for (const ctrl of bucket.sessions.values()) {
      const client = ctrl.getLiveClient();
      if (client) return client;
    }
  }
  return null;
}

/** 从匹配工作区桶中移除并销毁指定会话，返回已知的 `.jsonl` 路径与受影响桶列表。 */
export async function removeSessionFromWorkspaceBuckets(input: {
  readonly workspaces: ReadonlyMap<string, PiWorkspaceBucket>;
  readonly target: ZCodeAgentWorkspaceTarget;
  readonly sessionId: string;
  readonly platform?: NodeJS.Platform | undefined;
  readonly emitRemoved: (bucket: PiWorkspaceBucket, sessionId: string) => void;
}): Promise<{ readonly knownFile: string | null; readonly touchedCount: number }> {
  let knownFile: string | null = null;
  const direct = findMatchingPiWorkspaceBucket({
    workspaces: input.workspaces,
    target: input.target,
    platform: input.platform,
  });
  const buckets = [
    ...(direct ? [direct] : []),
    ...[...input.workspaces.values()].filter(
      (c) =>
        c !== direct && (c.sessions.has(input.sessionId) || c.diskSessions.has(input.sessionId)),
    ),
  ];
  for (const bucket of buckets) {
    const controller = bucket.sessions.get(input.sessionId);
    const disk = bucket.diskSessions.get(input.sessionId);
    knownFile ??= controller?.getSessionFilePath() ?? disk?.file ?? null;
    bucket.sessions.delete(input.sessionId);
    bucket.diskSessions.delete(input.sessionId);
    bucket.deletedSessionIds.add(input.sessionId);
    if (controller) await controller.disposeAndWait();
    input.emitRemoved(bucket, input.sessionId);
  }
  return { knownFile, touchedCount: buckets.length };
}

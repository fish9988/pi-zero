/**
 * Pi 空闲子进程自动休眠与并发保活上限纯决策层（domain 层，0 IO / 0 Timer）。
 *
 * 规则：
 * 1. `busy === true` 或 `canEvict === false` 的会话绝不驱逐；
 * 2. 若 `idleTtlMs > 0`，所有空闲超时（`nowMs - lastActivityAt >= idleTtlMs`）的活进程先标记为 `"ttl"` 驱逐；
 * 3. 在剩余未超时且可驱逐的活进程中，若数量超过 `maxLiveIdleProcesses`，按 `lastActivityAt` 升序
 *    （同时间戳按 `workspaceKey`、`sessionId` 字典序）驱逐最旧部分并标记为 `"lru"`。
 */

export const DEFAULT_PI_MAX_LIVE_IDLE_PROCESSES = 4;
export const DEFAULT_PI_IDLE_TTL_MS = 10 * 60 * 1_000;
export const DEFAULT_PI_IDLE_SWEEP_INTERVAL_MS = 60 * 1_000;

export interface PiIdleProcessPolicyOptions {
  /** 允许同时保活的空闲 Pi 子进程最大数量（`>= 0`，`Infinity` 表示不限）。默认 4。 */
  readonly maxLiveIdleProcesses?: number | undefined;
  /** 空闲超时休眠阈值（毫秒；`<= 0` 或 `Infinity` 表示关闭超时休眠）。默认 10 分钟。 */
  readonly idleTtlMs?: number | undefined;
  /** 后台周期巡检间隔（毫秒）。默认 60 秒。 */
  readonly sweepIntervalMs?: number | undefined;
}

export interface ResolvedPiIdleProcessPolicy {
  readonly maxLiveIdleProcesses: number;
  readonly idleTtlMs: number;
  readonly sweepIntervalMs: number;
}

export interface PiLiveProcessCandidate {
  readonly workspaceKey: string;
  readonly sessionId: string;
  readonly lastActivityAt: number;
  /** 正在运行、等待阻塞交互、启动中或存在未暂停队列消息时为 true。 */
  readonly busy: boolean;
  /** 是否具备无损恢复条件（如已绑定持久化 sessionFile 或尚无对话内容）。 */
  readonly canEvict: boolean;
}

export type PiIdleEvictionReason = "ttl" | "lru";

export interface PiIdleEvictionDecision {
  readonly workspaceKey: string;
  readonly sessionId: string;
  readonly reason: PiIdleEvictionReason;
}

function parseNonNegativeIntEnv(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === "infinity" || trimmed === "none" || trimmed === "off") {
    return Number.POSITIVE_INFINITY;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return Math.floor(parsed);
}

function resolveMaxLiveIdleProcesses(
  explicit: number | undefined,
  env: NodeJS.ProcessEnv | undefined,
): number {
  const value = explicit ?? parseNonNegativeIntEnv(env?.["PI_ZERO_MAX_IDLE_PROCESSES"]);
  if (value === undefined) return DEFAULT_PI_MAX_LIVE_IDLE_PROCESSES;
  if (value === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY;
  if (!Number.isFinite(value) || value < 0) return DEFAULT_PI_MAX_LIVE_IDLE_PROCESSES;
  return Math.floor(value);
}

function resolveIdleTtlMs(
  explicit: number | undefined,
  env: NodeJS.ProcessEnv | undefined,
): number {
  const value = explicit ?? parseNonNegativeIntEnv(env?.["PI_ZERO_IDLE_TTL_MS"]);
  if (value === undefined) return DEFAULT_PI_IDLE_TTL_MS;
  if (value === Number.POSITIVE_INFINITY || value === 0) return 0;
  if (!Number.isFinite(value) || value < 0) return DEFAULT_PI_IDLE_TTL_MS;
  return Math.floor(value);
}

function resolveSweepIntervalMs(
  explicit: number | undefined,
  idleTtlMs: number,
): number {
  if (explicit !== undefined && Number.isFinite(explicit) && explicit >= 10) {
    return Math.floor(explicit);
  }
  if (idleTtlMs > 0 && idleTtlMs < DEFAULT_PI_IDLE_SWEEP_INTERVAL_MS) {
    return Math.max(1_000, Math.floor(idleTtlMs / 2));
  }
  return DEFAULT_PI_IDLE_SWEEP_INTERVAL_MS;
}

export function resolvePiIdleProcessPolicy(
  options?: PiIdleProcessPolicyOptions | undefined,
  env?: NodeJS.ProcessEnv | undefined,
): ResolvedPiIdleProcessPolicy {
  const maxLiveIdleProcesses = resolveMaxLiveIdleProcesses(options?.maxLiveIdleProcesses, env);
  const idleTtlMs = resolveIdleTtlMs(options?.idleTtlMs, env);
  const sweepIntervalMs = resolveSweepIntervalMs(options?.sweepIntervalMs, idleTtlMs);
  return {
    maxLiveIdleProcesses,
    idleTtlMs,
    sweepIntervalMs,
  };
}

function compareCandidateAge(a: PiLiveProcessCandidate, b: PiLiveProcessCandidate): number {
  if (a.lastActivityAt !== b.lastActivityAt) return a.lastActivityAt - b.lastActivityAt;
  if (a.workspaceKey !== b.workspaceKey) return a.workspaceKey < b.workspaceKey ? -1 : 1;
  if (a.sessionId !== b.sessionId) return a.sessionId < b.sessionId ? -1 : 1;
  return 0;
}

export function selectIdleProcessesToEvict(
  candidates: readonly PiLiveProcessCandidate[],
  nowMs: number,
  policy: ResolvedPiIdleProcessPolicy,
): PiIdleEvictionDecision[] {
  const evictable = candidates.filter((item) => !item.busy && item.canEvict);
  if (evictable.length === 0) return [];

  const decisions: PiIdleEvictionDecision[] = [];
  const remaining: PiLiveProcessCandidate[] = [];

  for (const item of evictable) {
    if (policy.idleTtlMs > 0 && nowMs - item.lastActivityAt >= policy.idleTtlMs) {
      decisions.push({
        workspaceKey: item.workspaceKey,
        sessionId: item.sessionId,
        reason: "ttl",
      });
    } else {
      remaining.push(item);
    }
  }

  if (
    Number.isFinite(policy.maxLiveIdleProcesses) &&
    remaining.length > policy.maxLiveIdleProcesses
  ) {
    remaining.sort(compareCandidateAge);
    const overflow = remaining.length - policy.maxLiveIdleProcesses;
    for (let i = 0; i < overflow; i += 1) {
      const target = remaining[i]!;
      decisions.push({
        workspaceKey: target.workspaceKey,
        sessionId: target.sessionId,
        reason: "lru",
      });
    }
  }

  return decisions;
}

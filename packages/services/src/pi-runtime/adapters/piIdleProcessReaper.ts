/**
 * Pi 空闲子进程统一巡检与无损休眠调度器（adapters 层）。
 *
 * 唯一状态所有者为 PiWorkspaceHub，本类作为其内部定时器/并发串行化执行器：
 * - 仅在存在至少一个活 Pi 进程时保持 `.unref()` 周期巡检定时器；
 * - 进程活跃度变更时通过微任务防抖触发一次 LRU 检查，避免同步重入；
 * - 同一时刻最多一个巡检在途，若巡检期间又有新触发则自动补跑一次。
 */
import { createServiceLogger } from "#src/logger/serviceLogger.js";
import {
  resolvePiIdleProcessPolicy,
  selectIdleProcessesToEvict,
  type PiIdleEvictionDecision,
  type PiIdleEvictionReason,
  type PiIdleProcessPolicyOptions,
  type PiLiveProcessCandidate,
  type ResolvedPiIdleProcessPolicy,
} from "#src/pi-runtime/domain/piIdleEvictionPolicy.js";

const logger = createServiceLogger("pi-idle-reaper");

export interface PiIdleReaperHost {
  listLiveProcessCandidates(): readonly PiLiveProcessCandidate[];
  hibernateSessionIfIdle(
    workspaceKey: string,
    sessionId: string,
    reason: PiIdleEvictionReason,
  ): Promise<boolean>;
}

export interface PiIdleSessionLike {
  getLiveProcessCandidate(workspaceKey: string): PiLiveProcessCandidate | null;
  hibernateIfIdle(reason: PiIdleEvictionReason): Promise<boolean>;
}

export interface PiIdleWorkspaceBucketLike {
  readonly disposed: boolean;
  readonly sessions: ReadonlyMap<string, PiIdleSessionLike>;
}

/** 直接基于 PiWorkspaceHub 的 workspaces Map 创建空闲子进程巡检器，保持 Hub 精简。 */
export function createPiWorkspaceIdleReaper(options: {
  workspaces: ReadonlyMap<string, PiIdleWorkspaceBucketLike>;
  policy?: PiIdleProcessPolicyOptions | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  now?: (() => number) | undefined;
}): PiIdleProcessReaper {
  return new PiIdleProcessReaper({
    policy: options.policy,
    env: options.env,
    now: options.now,
    host: {
      listLiveProcessCandidates: () => {
        const candidates: PiLiveProcessCandidate[] = [];
        for (const [workspaceKey, bucket] of options.workspaces) {
          if (bucket.disposed) continue;
          for (const controller of bucket.sessions.values()) {
            const candidate = controller.getLiveProcessCandidate(workspaceKey);
            if (candidate) candidates.push(candidate);
          }
        }
        return candidates;
      },
      hibernateSessionIfIdle: async (workspaceKey, sessionId, reason) => {
        const bucket = options.workspaces.get(workspaceKey);
        if (!bucket || bucket.disposed) return false;
        const controller = bucket.sessions.get(sessionId);
        return controller ? controller.hibernateIfIdle(reason) : false;
      },
    },
  });
}

export class PiIdleProcessReaper {
  readonly policy: ResolvedPiIdleProcessPolicy;
  private readonly host: PiIdleReaperHost;
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private microtaskScheduled = false;
  private sweepInFlight: Promise<readonly PiIdleEvictionDecision[]> | null = null;
  private rerunRequested = false;
  private disposed = false;

  constructor(options: {
    host: PiIdleReaperHost;
    policy?: PiIdleProcessPolicyOptions | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    now?: (() => number) | undefined;
  }) {
    this.host = options.host;
    this.policy = resolvePiIdleProcessPolicy(options.policy, options.env);
    this.now = options.now ?? (() => Date.now());
  }

  /** 会话新启进程或回合结算回空闲时调用：同步维护定时器并异步触发一次去重 LRU 检查。 */
  notifyProcessActivityChanged(): void {
    if (this.disposed) return;
    this.syncTimerState();
    if (this.microtaskScheduled) return;
    this.microtaskScheduled = true;
    queueMicrotask(() => {
      this.microtaskScheduled = false;
      if (this.disposed) return;
      void this.sweepNow();
    });
  }

  /** 执行一次空闲巡检并返回实际休眠的决策列表；并发调用共享同一轮并在结束后按需补跑。 */
  async sweepNow(nowMs = this.now()): Promise<readonly PiIdleEvictionDecision[]> {
    if (this.disposed) return [];
    if (this.sweepInFlight) {
      this.rerunRequested = true;
      return this.sweepInFlight;
    }

    const run = (async (): Promise<readonly PiIdleEvictionDecision[]> => {
      const evicted: PiIdleEvictionDecision[] = [];
      let currentNow = nowMs;
      do {
        this.rerunRequested = false;
        const candidates = this.host.listLiveProcessCandidates();
        if (candidates.length === 0) {
          this.stopTimer();
          break;
        }
        const decisions = selectIdleProcessesToEvict(candidates, currentNow, this.policy);
        for (const decision of decisions) {
          if (this.disposed) break;
          const ok = await this.host
            .hibernateSessionIfIdle(decision.workspaceKey, decision.sessionId, decision.reason)
            .catch(() => false);
          if (ok) {
            evicted.push(decision);
            logger.info(
              undefined,
              `Pi 空闲子进程已休眠 session=${decision.sessionId} reason=${decision.reason}`,
            );
          }
        }
        currentNow = this.now();
      } while (this.rerunRequested && !this.disposed);

      this.syncTimerState();
      return evicted;
    })().finally(() => {
      if (this.sweepInFlight === run) this.sweepInFlight = null;
    });

    this.sweepInFlight = run;
    return run;
  }

  dispose(): void {
    this.disposed = true;
    this.rerunRequested = false;
    this.stopTimer();
  }

  private syncTimerState(): void {
    if (this.disposed) {
      this.stopTimer();
      return;
    }
    const shouldMonitor =
      (this.policy.idleTtlMs > 0 || Number.isFinite(this.policy.maxLiveIdleProcesses)) &&
      this.host.listLiveProcessCandidates().length > 0;
    if (!shouldMonitor) {
      this.stopTimer();
      return;
    }
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.disposed) void this.sweepNow();
    }, this.policy.sweepIntervalMs);
    this.timer.unref?.();
  }

  private stopTimer(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}

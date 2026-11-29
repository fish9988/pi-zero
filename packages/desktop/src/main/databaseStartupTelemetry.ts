import {
  type DatabaseStartupState,
  type ArmsCustomEventPayload,
} from "@zcode/shared";
import { logger } from "./logger.js";

type Attempt = { lastStage: string; stageAt: number; databaseFinished: boolean; terminal: boolean };
const attempts = new Map<string, Attempt>();

function send(
  _state: DatabaseStartupState,
  _name: string,
  _value: number,
  _properties: ArmsCustomEventPayload["properties"] = {},
) {
  // Pi Zero 已移除商业 ARMS 上报；仅保留本地启动失败日志记录。
}

/** 输入是 Host 聚合镜像；不访问数据库/故障磁盘、不写逐样本日志。 */
export function reportDatabaseStartupState(state: DatabaseStartupState): void {
  let attempt = attempts.get(state.attemptId);
  if (!attempt) {
    if (attempts.size >= 128) attempts.delete(attempts.keys().next().value!);
    attempt = {
      lastStage: "starting",
      stageAt: state.startedAt,
      databaseFinished: false,
      terminal: false,
    };
    attempts.set(state.attemptId, attempt);
    send(state, "database_startup_started", 1);
  }
  if (attempt.terminal) return;
  const stage = `${state.phase}:${state.databasePhase ?? "none"}`;
  if (stage !== attempt.lastStage) {
    send(state, "database_startup_stage", Math.max(0, state.updatedAt - attempt.stageAt), {
      completed_stage: attempt.lastStage,
    });
    attempt.lastStage = stage;
    attempt.stageAt = state.updatedAt;
  }
  if (!attempt.databaseFinished && ["starting_services", "ready", "failed"].includes(state.phase)) {
    attempt.databaseFinished = true;
    send(state, "database_startup_result", state.updatedAt - state.startedAt, {
      status: state.phase === "failed" ? "failed" : "ready",
      sqlite_code: state.sqliteCode,
      system_code: state.systemCode,
      migration_id: state.migrationId,
      migration_kind:
        state.phase === "failed" && state.migration?.kind === "none"
          ? "unknown"
          : (state.migration?.kind ?? "unknown"),
      migration_executed_count: state.migration?.executedCount,
      migration_committed_count: state.migration?.committedCount,
    });
    for (const baseline of state.migrationBaselines ?? [])
      send(state, "database_startup_baseline", 1, {
        database_id: baseline.databaseId,
        database_kind: baseline.databaseKind,
        last_applied_migration_id:
          baseline.lastAppliedMigrationId === null
            ? "none"
            : (baseline.lastAppliedMigrationId ?? "unknown"),
      });
  }
  if (state.phase !== "ready" && state.phase !== "failed") return;
  attempt.terminal = true;
  send(
    state,
    state.phase === "ready" ? "app_startup_ready" : "app_startup_failed",
    state.updatedAt - state.startedAt,
  );
  for (const disk of state.disk)
    send(
      state,
      disk.observedAvailableDropPeakBytes === null
        ? "database_startup_disk_unavailable"
        : "database_startup_disk",
      disk.observedAvailableDropPeakBytes ?? 1,
      {
        scope_id: disk.scopeId,
        quality: disk.quality,
        peak_known: disk.observedAvailableDropPeakBytes !== null,
        observed_available_drop_peak_bytes: disk.observedAvailableDropPeakBytes ?? "unknown",
        stale_ms:
          disk.sampledAt === null ? "unknown" : Math.max(0, state.updatedAt - disk.sampledAt),
      },
    );
  logger.info("[database-startup] terminal", {
    attemptId: state.attemptId,
    status: state.phase,
    durationMs: state.updatedAt - state.startedAt,
    errorCode: state.errorCode,
    disk: state.disk,
  });
}

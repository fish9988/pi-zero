import type { LocalTtftRecord } from "@zcode/shared";

/**
 * Pi Zero 已移除 OpenTelemetry Span 构造与 OTLP 上报，保留空实现避免外部引用报错。
 */
export function createLocalTtftSpans(
  _record: LocalTtftRecord,
  _resource: unknown,
  _includeRecord: boolean,
  _completeRecord: LocalTtftRecord,
): readonly unknown[] {
  return [];
}

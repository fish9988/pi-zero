/**
 * Pi Zero 纯本地桌面端已移除 OpenTelemetry OTLP TTFT 指标导出器。
 * 保留 `enqueue` / `shutdown` 接口兼容主进程 IPC 与退出屏障，不做任何外网导出。
 */
export function createLocalTtftExporter(_options: {
  env: Record<string, string | undefined>;
  now?: () => number;
  version: string;
  logger: { warn(...args: unknown[]): void };
}): {
  enqueue(input: unknown): boolean;
  shutdown(): Promise<void>;
} {
  return {
    enqueue: () => false,
    shutdown: async () => {},
  };
}

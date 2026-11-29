import type { DisabledSpanExporter } from "./rendererActionTraceExporter.js";

export interface RendererActionTraceBroker {
  enqueue(batch: unknown): boolean;
  flush(): Promise<void>;
  shutdown(): Promise<void>;
}

/**
 * Pi Zero 已移除 OpenTelemetry 远端动作追踪导出；保留无副作用 Broker 接口兼容现有 IPC 接线。
 */
export function createRendererActionTraceBroker(_options: {
  exporter: DisabledSpanExporter | undefined;
  logger: {
    debug(...args: unknown[]): void;
    warn(...args: unknown[]): void;
  };
  shutdownTimeoutMs?: number;
  flushTimeoutMs?: number;
  exportTimeoutMs?: number;
}): RendererActionTraceBroker {
  return {
    enqueue: () => false,
    flush: async () => {},
    shutdown: async () => {},
  };
}

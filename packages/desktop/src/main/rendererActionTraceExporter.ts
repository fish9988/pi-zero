/**
 * Pi Zero 纯本地桌面端已移除 OpenTelemetry OTLP 导出依赖（`@opentelemetry/*`）。
 * 保留既有工具函数签名（端点/header 解析），导出器始终返回 `undefined` 以确保零外网遥测。
 */

export interface DisabledSpanExporter {
  export(spans: readonly unknown[], resultCallback: (result: { code: number }) => void): void;
  shutdown(): Promise<void>;
}

type EnvRecord = Record<string, string | undefined>;

export function resolveRendererActionTraceEndpoint(env: EnvRecord): string | undefined {
  const traceEndpoint = validHttpUrl(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT);
  if (traceEndpoint) return traceEndpoint;
  const commonEndpoint = validHttpUrl(env.OTEL_EXPORTER_OTLP_ENDPOINT);
  if (!commonEndpoint) return undefined;
  const parsed = new URL(commonEndpoint);
  parsed.pathname = `${parsed.pathname.replace(/\/$/u, "")}/v1/traces`;
  return parsed.toString();
}

export function parseRendererActionTraceHeaders(
  value: string | undefined,
): Record<string, string> | undefined {
  if (!value?.trim()) return undefined;
  const headers: Record<string, string> = {};
  for (const pair of value.split(",")) {
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    const key = safeDecode(pair.slice(0, separator).trim());
    const headerValue = safeDecode(pair.slice(separator + 1).trim());
    if (key && headerValue) headers[key] = headerValue;
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

export function createRendererActionTraceExporter(
  _env: EnvRecord,
): DisabledSpanExporter | undefined {
  return undefined;
}

export function validHttpUrl(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized) return undefined;
  try {
    const parsed = new URL(normalized);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password
    ) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

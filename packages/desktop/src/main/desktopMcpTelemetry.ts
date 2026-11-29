import type { ZCodeMcpTelemetryEvent } from "@zcode/shared";

interface DesktopMcpTelemetryContext {
  appVersion: string;
  armsEnv: string;
  deviceMid: string;
}

export function configureDesktopMcpTelemetry(_next: DesktopMcpTelemetryContext): void {
  // Pi Zero 已移除商业 ARMS MCP 遥测上报。
}

export function reportMcpTelemetryToArms(
  _event: ZCodeMcpTelemetryEvent,
  _runtimeSurface: "local" | "remote",
): void {
  // Pi Zero 已移除商业 ARMS MCP 遥测上报。
}

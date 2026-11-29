import type { ZCodeRuntimeEnv } from "@zcode/shared";

/**
 * Pi Zero 已移除商业 ARMS Browser RUM SDK，保留无副作用空实现兼容现有渲染入口。
 */
export function initArmsBrowserRumOnce(_runtimeEnv: ZCodeRuntimeEnv): boolean {
  return false;
}

export function scheduleArmsBrowserRumInit(_runtimeEnv: ZCodeRuntimeEnv, _maxAttempts = 50): void {
  // Pi Zero 纯本地桌面端不初始化 ARMS Browser RUM。
}

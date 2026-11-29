/**
 * Pi Zero 纯本地桌面端已移除商业 ARMS RUM 遥测 SDK（`@arms/rum-electron`）。
 * 保留已完成的 `armsInitPromise` 导出以兼容既有启动屏障，不执行任何外部采集或上报。
 */
export const armsInitPromise: Promise<void> = Promise.resolve();

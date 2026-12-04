/**
 * 统一微动效时长与缓动曲线（Tactile Operational Motion）。
 * 数值与 packages/ui/src/styles.css 中的 --zcode-duration-* / --zcode-ease-* 保持单一语义口径，
 * 供 motion/react 与轻量 WAAPI 交互复用，避免各组件散落不一致的贝塞尔曲线。
 */
export const ZCODE_MOTION_EASE = {
  /** 主减速曲线：入场、滑移、高度展开。 */
  out: [0.22, 1, 0.36, 1] as const,
  /** 轻回弹曲线：发送就绪、胶囊弹入、开关与勾选确认（克制过冲，不做卡通弹跳）。 */
  spring: [0.34, 1.45, 0.64, 1] as const,
  /** 利落退场曲线：浮层/气泡/按钮退出。 */
  in: [0.4, 0, 1, 1] as const,
} as const;

export const ZCODE_MOTION_DURATION_S = {
  micro: 0.12,
  fast: 0.16,
  base: 0.2,
  enter: 0.24,
} as const;

export const ZCODE_MOTION_DURATION_MS = {
  micro: 120,
  fast: 160,
  base: 200,
  enter: 240,
} as const;

/** 检测当前系统是否启用「减少动态效果」，供命令式 WAAPI 脉冲提前退出。 */
export function isReducedMotionPreferred(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

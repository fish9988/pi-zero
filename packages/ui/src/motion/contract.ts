/**
 * motion-ui 对外契约：统一微动效时长、缓动曲线与复制状态图标原语。
 * 所有导出均为纯展示或无副作用辅助函数，不持有业务状态，不阻塞渲染热路径。
 */
export type MotionDurationKey = "micro" | "fast" | "base" | "enter";

export type MotionEaseKey = "out" | "spring" | "in";

export interface CopyStateIconProps {
  copied: boolean;
  className?: string;
  copyClassName?: string;
  checkClassName?: string;
}

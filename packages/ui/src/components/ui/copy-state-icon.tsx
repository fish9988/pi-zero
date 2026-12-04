import { CheckIcon, CopyIcon } from "lucide-react";
import { cn } from "@/components/lib/utils.js";

/**
 * 复制 ↔ 已复制对勾微动效槽：
 * 两个图标叠加在同一 grid 单元内，仅通过 GPU 合成的 opacity + transform 交叉形变，
 * 零布局抖动，并在 prefers-reduced-motion: reduce 下退化为瞬切。
 */
export function CopyStateIcon({
  copied,
  className = "size-3.5",
  copyClassName,
  checkClassName,
}: {
  copied: boolean;
  className?: string;
  copyClassName?: string;
  checkClassName?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-copy-state={copied ? "copied" : "idle"}
      className="relative inline-grid place-items-center"
    >
      <CopyIcon
        className={cn(
          "col-start-1 row-start-1 transition-[transform,opacity] duration-[180ms] ease-[var(--zcode-ease-out)] motion-reduce:transition-none motion-reduce:transform-none",
          className,
          copied ? "scale-75 rotate-12 opacity-0" : "scale-100 rotate-0 opacity-100",
          copyClassName,
        )}
      />
      <CheckIcon
        className={cn(
          "col-start-1 row-start-1 text-success transition-[transform,opacity] duration-[200ms] ease-[var(--zcode-ease-spring)] motion-reduce:transition-none motion-reduce:transform-none",
          className,
          copied ? "scale-100 rotate-0 opacity-100" : "scale-50 -rotate-12 opacity-0",
          checkClassName,
        )}
      />
    </span>
  );
}

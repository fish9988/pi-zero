import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  TID_V4_TURN_NAVIGATOR,
  TID_V4_TURN_NAVIGATOR_ITEM,
  TID_V4_TURN_NAVIGATOR_TOOLTIP,
  testId,
} from "@zcode/shared/test-ids";
import { cn } from "@/components/lib/utils.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import {
  createConversationTurnNavigatorItemsSelector,
  type ConversationTurnNavigatorItem,
  resolveConversationTurnNavigatorActiveUnitIndex,
  resolveConversationTurnNavigatorBarVisualState,
  resolveConversationTurnNavigatorVisualFocusItemIndex,
  type ConversationTurnNavigatorVirtualItem,
} from "@/v4/conversationTurnNavigatorHelpers.js";
import type { ConversationTurnRenderUnitsPartition } from "@/v4/conversationTurnRenderUnits.js";

/** 鼠标离开左侧导轨或浮层卡片后的关闭宽限时长，避免从导轨移入卡片时闪烁关闭。 */
const OUTLINE_CLOSE_GRACE_MS = 120;
const OPTIMISTIC_ACTIVE_CLEAR_MS = 450;

export interface ConversationTurnNavigatorProps {
  enabled?: boolean;
  /** 按「历史 + 尾轮」分区的 render unit；历史段引用在流式帧之间不变。 */
  renderUnits: ConversationTurnRenderUnitsPartition;
  scrollOffsetPx: number;
  viewportHeightPx: number;
  virtualItems: readonly ConversationTurnNavigatorVirtualItem[];
  activeQueryRowId?: number;
  isHydratingDirectory?: boolean;
  onJumpToQuery: (target: { unitIndex: number; rowId: number }, behavior: ScrollBehavior) => void;
}

function usePrefersReducedMotion() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefersReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return prefersReducedMotion;
}

function formatSingleLineOutlineText(preview: string): string {
  return preview.replace(/\s+/g, " ").trim();
}

function ConversationTurnNavigatorImpl({
  enabled = true,
  renderUnits,
  scrollOffsetPx,
  viewportHeightPx,
  virtualItems,
  activeQueryRowId,
  isHydratingDirectory = false,
  onJumpToQuery,
}: ConversationTurnNavigatorProps) {
  const { intl } = useZCodeIntl();
  const prefersReducedMotion = usePrefersReducedMotion();
  const [interactionItemIndex, setInteractionItemIndex] = useState<number | undefined>(undefined);
  const [isOutlineOpen, setIsOutlineOpen] = useState(false);
  const [optimisticActiveRowId, setOptimisticActiveRowId] = useState<number | undefined>(undefined);
  const closeTimerRef = useRef<number | null>(null);
  const optimisticClearTimerRef = useRef<number | null>(null);
  const outlineListRef = useRef<HTMLDivElement>(null);

  const selectItems = useMemo(() => createConversationTurnNavigatorItemsSelector(), []);
  const items = useMemo(
    () =>
      selectItems(renderUnits, {
        assistantEmptyPreview: intl.formatMessage({
          id: "chat.turnNavigator.emptyAssistant",
        }),
        assistantRunningPreview: intl.formatMessage({
          id: "chat.turnNavigator.runningAssistant",
        }),
        userFallbackPreview: intl.formatMessage({
          id: "chat.turnNavigator.userFallback",
        }),
      }),
    [intl, renderUnits, selectItems],
  );

  const failedUnitIndexes = useMemo(() => {
    const failed = new Set<number>();
    renderUnits.history.forEach((unit, index) => {
      if (unit.header?.state === "failed") {
        failed.add(index);
      }
    });
    const offset = renderUnits.history.length;
    renderUnits.tail.forEach((unit, index) => {
      if (unit.header?.state === "failed") {
        failed.add(offset + index);
      }
    });
    return failed;
  }, [renderUnits]);

  const activeUnitIndex = useMemo(
    () =>
      resolveConversationTurnNavigatorActiveUnitIndex({
        items,
        scrollOffsetPx,
        viewportHeightPx,
        virtualItems,
      }),
    [items, scrollOffsetPx, viewportHeightPx, virtualItems],
  );
  const itemIndexes = useMemo(() => {
    const byRowId = new Map<number, number>();
    const firstByUnitIndex = new Map<number, number>();
    items.forEach((item, index) => {
      byRowId.set(item.rowId, index);
      if (!firstByUnitIndex.has(item.unitIndex)) {
        firstByUnitIndex.set(item.unitIndex, index);
      }
    });
    return { byRowId, firstByUnitIndex };
  }, [items]);

  const resolvedActiveRowId =
    optimisticActiveRowId !== undefined && itemIndexes.byRowId.has(optimisticActiveRowId)
      ? optimisticActiveRowId
      : activeQueryRowId;
  const activeItemIndex =
    (resolvedActiveRowId === undefined
      ? undefined
      : itemIndexes.byRowId.get(resolvedActiveRowId)) ??
    (activeUnitIndex === undefined
      ? undefined
      : itemIndexes.firstByUnitIndex.get(activeUnitIndex)) ??
    -1;
  const visualFocusItemIndex = resolveConversationTurnNavigatorVisualFocusItemIndex({
    activeItemIndex,
    interactionItemIndex,
  });

  const railScrollRef = useRef<HTMLDivElement>(null);
  const getRailScrollElement = useCallback(() => railScrollRef.current, []);
  const getRailItemKey = useCallback((index: number) => items[index]?.key ?? index, [items]);
  const railVirtualizer = useVirtualizer({
    enabled,
    count: items.length,
    estimateSize: () => 10,
    getItemKey: getRailItemKey,
    getScrollElement: getRailScrollElement,
    overscan: 6,
  });
  const virtualRows = railVirtualizer.getVirtualItems();

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      if (optimisticClearTimerRef.current !== null) {
        window.clearTimeout(optimisticClearTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (optimisticActiveRowId !== undefined && activeQueryRowId === optimisticActiveRowId) {
      if (optimisticClearTimerRef.current !== null) {
        window.clearTimeout(optimisticClearTimerRef.current);
        optimisticClearTimerRef.current = null;
      }
      setOptimisticActiveRowId(undefined);
    }
  }, [activeQueryRowId, optimisticActiveRowId]);

  useEffect(() => {
    if (!enabled || activeItemIndex < 0 || items.length < 2) return;
    railVirtualizer.scrollToIndex(activeItemIndex, { align: "auto" });
    const element = railScrollRef.current;
    if (!element) return;
    window.queueMicrotask(() => {
      if (railScrollRef.current !== element) return;
      // 目录从 tail 一次扩展到上千项时，scrollToIndex 与 virtualizer 的
      // measurement 更新处于同一个 commit，Chromium 可能合并 scroll 通知。补发通知
      // 只同步 rail observer，确保活动项对应的可视窗口立即挂载。
      element.dispatchEvent(new Event("scroll"));
    });
  }, [activeItemIndex, enabled, items.length, railVirtualizer]);

  useEffect(() => {
    if (!isOutlineOpen || activeItemIndex < 0) return;
    const container = outlineListRef.current;
    if (!container) return;
    const activeRow = container.querySelector<HTMLElement>('[data-outline-active="true"]');
    activeRow?.scrollIntoView({ block: "nearest" });
  }, [activeItemIndex, isOutlineOpen]);

  const cancelScheduledClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const handleOpenOutline = useCallback(() => {
    cancelScheduledClose();
    setIsOutlineOpen(true);
  }, [cancelScheduledClose]);

  const handleScheduleCloseOutline = useCallback(() => {
    cancelScheduledClose();
    setInteractionItemIndex(undefined);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setIsOutlineOpen(false);
    }, OUTLINE_CLOSE_GRACE_MS);
  }, [cancelScheduledClose]);

  const handleJumpToItem = useCallback(
    (item: ConversationTurnNavigatorItem) => {
      setOptimisticActiveRowId(item.rowId);
      if (optimisticClearTimerRef.current !== null) {
        window.clearTimeout(optimisticClearTimerRef.current);
      }
      optimisticClearTimerRef.current = window.setTimeout(() => {
        optimisticClearTimerRef.current = null;
        setOptimisticActiveRowId(undefined);
      }, OPTIMISTIC_ACTIVE_CLEAR_MS);
      onJumpToQuery(
        { unitIndex: item.unitIndex, rowId: item.rowId },
        prefersReducedMotion ? "auto" : "smooth",
      );
    },
    [onJumpToQuery, prefersReducedMotion],
  );

  if (items.length < 2) {
    return null;
  }

  return (
    <nav
      aria-label={intl.formatMessage({ id: "chat.turnNavigator.label" })}
      aria-busy={isHydratingDirectory}
      data-testid={TID_V4_TURN_NAVIGATOR}
      data-item-count={items.length}
      data-rendered-item-count={virtualRows.length}
      data-outline-open={isOutlineOpen ? "true" : "false"}
      // 降低容器可见阈值至 640px，确保 1440px 屏幕展开右侧工作台后目录导轨仍可用。
      className="pointer-events-none invisible absolute inset-y-0 left-0 z-20 w-10 -translate-x-2 opacity-0 transition-[opacity,transform,visibility] duration-150 ease-out motion-reduce:transition-none @min-[640px]/conversation:visible @min-[640px]/conversation:translate-x-0 @min-[640px]/conversation:opacity-100"
    >
      <div
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
        onPointerEnter={handleOpenOutline}
        onPointerLeave={handleScheduleCloseOutline}
        onFocusCapture={handleOpenOutline}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            handleScheduleCloseOutline();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && isOutlineOpen) {
            event.stopPropagation();
            cancelScheduledClose();
            setIsOutlineOpen(false);
          }
        }}
      >
        <div
          ref={railScrollRef}
          // 只声明 overflow-y-auto 时，浏览器会把 overflow-x 计算为 auto；
          // hover 放大后可能触发横向滚动条，因此 rail 只开放纵向滚动。
          className={cn(
            "!scrollbar-hide pointer-events-auto max-h-[calc(100vh-12rem)] w-8 overflow-x-hidden overflow-y-auto py-1.5 transition-opacity duration-150 motion-reduce:transition-none",
            isOutlineOpen && "opacity-0",
          )}
          onScroll={() => setInteractionItemIndex(undefined)}
        >
          <div className="relative w-8" style={{ height: `${railVirtualizer.getTotalSize()}px` }}>
            {virtualRows.map((virtualRow) => {
              const itemIndex = virtualRow.index;
              const item = items[itemIndex];
              if (!item) return null;
              return (
                <ConversationTurnNavigatorItemView
                  key={item.key}
                  item={item}
                  itemIndex={itemIndex}
                  itemCount={items.length}
                  start={virtualRow.start}
                  active={itemIndex === activeItemIndex}
                  failed={failedUnitIndexes.has(item.unitIndex)}
                  visualDistance={
                    visualFocusItemIndex === undefined
                      ? undefined
                      : Math.min(3, Math.abs(itemIndex - visualFocusItemIndex))
                  }
                  onInteractionChange={setInteractionItemIndex}
                  onJumpToItem={handleJumpToItem}
                />
              );
            })}
          </div>
        </div>

        {isOutlineOpen ? (
          <div
            ref={outlineListRef}
            role="region"
            aria-label={intl.formatMessage({ id: "chat.turnNavigator.label" })}
            data-testid={testId(TID_V4_TURN_NAVIGATOR_TOOLTIP, "outline")}
            className="pointer-events-auto absolute left-0 top-1/2 z-30 max-h-[min(60vh,420px)] w-68 max-w-[calc(100vw-2rem)] -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover/98 p-1.5 text-popover-foreground shadow-lg backdrop-blur-xs"
          >
            <div className="flex flex-col gap-0.5">
              {items.map((item, itemIndex) => {
                const active = itemIndex === activeItemIndex;
                const failed = failedUnitIndexes.has(item.unitIndex);
                const labelText = formatSingleLineOutlineText(item.userPreview);
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? "location" : undefined}
                    data-outline-item-index={itemIndex}
                    data-outline-active={active ? "true" : "false"}
                    data-outline-running={item.isRunning ? "true" : "false"}
                    data-outline-failed={failed ? "true" : "false"}
                    onClick={() => handleJumpToItem(item)}
                    className={cn(
                      "group flex w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors duration-100 hover:bg-hover focus-visible:bg-hover focus-visible:outline-none motion-reduce:transition-none",
                      active && "text-foreground",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "block h-0.5 w-3 shrink-0 rounded-full transition-colors duration-100 motion-reduce:transition-none",
                        active
                          ? "bg-foreground"
                          : "bg-foreground-subtlest/70 group-hover:bg-foreground/80",
                      )}
                    />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-ui-sm leading-5",
                        active
                          ? "font-medium text-foreground"
                          : "font-normal text-foreground-subtle group-hover:text-foreground",
                      )}
                    >
                      {labelText}
                    </span>
                    {item.isRunning ? (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 animate-pulse rounded-full bg-brand motion-reduce:animate-none"
                      />
                    ) : failed ? (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-destructive"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </nav>
  );
}

// 静息态导轨条目按实际视觉输入隔离 memo，避免流式帧触发全量导轨重绘。
const ConversationTurnNavigatorItemView = memo(function ConversationTurnNavigatorItemView({
  item,
  itemIndex,
  itemCount,
  start,
  active,
  failed,
  visualDistance,
  onInteractionChange,
  onJumpToItem,
}: {
  item: ConversationTurnNavigatorItem;
  itemIndex: number;
  itemCount: number;
  start: number;
  active: boolean;
  failed: boolean;
  visualDistance: number | undefined;
  onInteractionChange: (index: number | undefined) => void;
  onJumpToItem: (item: ConversationTurnNavigatorItem) => void;
}) {
  const { intl } = useZCodeIntl();
  const visualState = resolveConversationTurnNavigatorBarVisualState({
    itemIndex: 0,
    visualFocusItemIndex: visualDistance,
  });
  const showScrollActiveColor = visualDistance === undefined && active;
  return (
    <div
      className="absolute left-0 top-0 h-2.5 w-8"
      style={{ transform: `translateY(${start}px)` }}
    >
      <button
        type="button"
        aria-current={active ? "location" : undefined}
        aria-label={intl.formatMessage(
          { id: "chat.turnNavigator.jumpToQuery" },
          { index: String(itemIndex + 1) },
        )}
        aria-posinset={itemIndex + 1}
        aria-setsize={itemCount}
        data-testid={testId(TID_V4_TURN_NAVIGATOR_ITEM, item.key)}
        data-item-index={itemIndex}
        data-unit-index={item.unitIndex}
        data-turn-id={item.turnId}
        data-query-row-id={item.rowId}
        data-active={active ? "true" : "false"}
        data-running={item.isRunning ? "true" : "false"}
        data-failed={failed ? "true" : "false"}
        data-visual-color-tone={visualState.colorTone}
        data-visual-scale={String(visualState.scaleX)}
        data-visual-tone={visualState.tone}
        onBlur={() => onInteractionChange(undefined)}
        onClick={() => onJumpToItem(item)}
        onFocus={() => onInteractionChange(itemIndex)}
        onPointerEnter={() => onInteractionChange(itemIndex)}
        onPointerLeave={() => onInteractionChange(undefined)}
        className="flex h-2.5 w-8 items-center justify-start gap-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-input-border-focused focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        {/* 入场位移与状态缩放分层，避免覆盖同一个 transform；按钮命中区域保持不动。 */}
        <span className="zcode-turn-navigator-enter block" aria-hidden="true">
          <span
            className={cn(
              "block h-0.5 origin-left rounded-full transition-[width,opacity,transform,background-color] duration-150 ease-out motion-reduce:transition-none",
              active ? "w-4" : "w-3",
              visualState.colorTone === "focus" && "bg-foreground",
              visualState.colorTone === "muted" &&
                (showScrollActiveColor ? "bg-foreground" : "bg-foreground-subtlest"),
            )}
            style={{
              opacity: showScrollActiveColor
                ? 0.92
                : item.isRunning
                  ? Math.max(visualState.opacity, 0.72)
                  : visualState.opacity,
              transform: `scaleX(${visualState.scaleX})`,
            }}
          />
        </span>
        {item.isRunning ? (
          <span
            aria-hidden="true"
            className="size-1 shrink-0 animate-pulse rounded-full bg-brand motion-reduce:animate-none"
          />
        ) : failed ? (
          <span aria-hidden="true" className="size-1 shrink-0 rounded-full bg-destructive" />
        ) : null}
      </button>
    </div>
  );
});

export const ConversationTurnNavigator = memo(ConversationTurnNavigatorImpl, (previous, next) => {
  if (previous.enabled !== next.enabled) return false;
  // CSS 隐藏时保留外壳的过渡，但不传播正文更新；恢复 enabled 会读取完整的最新 props。
  if (next.enabled === false) return true;
  return (
    previous.renderUnits === next.renderUnits &&
    previous.isHydratingDirectory === next.isHydratingDirectory &&
    previous.onJumpToQuery === next.onJumpToQuery &&
    previous.activeQueryRowId === next.activeQueryRowId &&
    // 已有精确 query 锚点时，像素偏移不会改变目录显示。尚未挂载锚点时仍更新 unit fallback。
    (next.activeQueryRowId !== undefined ||
      (previous.scrollOffsetPx === next.scrollOffsetPx &&
        previous.viewportHeightPx === next.viewportHeightPx &&
        previous.virtualItems === next.virtualItems))
  );
});

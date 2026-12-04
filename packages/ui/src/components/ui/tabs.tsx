import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Tabs as TabsPrimitive } from "radix-ui";

import { cn } from "@/components/lib/utils.js";

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn("group/tabs flex data-horizontal:flex-col", className)}
      {...props}
    />
  );
}

const tabsListVariants = cva(
  "group/tabs-list relative inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

interface TabsActiveIndicatorRect {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: string;
  vertical: boolean;
  ready: boolean;
  animated: boolean;
}

const EMPTY_TABS_INDICATOR: TabsActiveIndicatorRect = {
  left: 0,
  top: 0,
  width: 0,
  height: 0,
  borderRadius: "6px",
  vertical: false,
  ready: false,
  animated: false,
};

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") {
    ref(value);
  } else if (ref && "current" in ref) {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

function TabsList({
  className,
  variant = "default",
  children,
  ref,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & VariantProps<typeof tabsListVariants>) {
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const [indicator, setIndicator] = React.useState<TabsActiveIndicatorRect>(EMPTY_TABS_INDICATOR);

  const handleListRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      assignRef(ref, node);
    },
    [ref],
  );

  React.useEffect(() => {
    const list = listRef.current;
    if (!list) return;

    const measure = () => {
      const active = list.querySelector<HTMLElement>(
        '[data-slot="tabs-trigger"][data-state="active"]',
      );
      if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
        setIndicator((prev) => (prev.ready ? { ...prev, ready: false, animated: false } : prev));
        return;
      }
      const vertical =
        list.closest('[data-slot="tabs"]')?.getAttribute("data-orientation") === "vertical";
      const next = {
        left: active.offsetLeft,
        top: active.offsetTop,
        width: active.offsetWidth,
        height: active.offsetHeight,
        borderRadius: window.getComputedStyle(active).borderRadius || "6px",
        vertical,
      };
      setIndicator((prev) => {
        const animated = prev.ready;
        if (
          prev.ready &&
          prev.animated === animated &&
          prev.left === next.left &&
          prev.top === next.top &&
          prev.width === next.width &&
          prev.height === next.height &&
          prev.borderRadius === next.borderRadius &&
          prev.vertical === next.vertical
        ) {
          return prev;
        }
        return { ...next, ready: true, animated };
      });
    };

    measure();
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(list, {
      attributes: true,
      attributeFilter: ["data-state"],
      childList: true,
      subtree: true,
    });
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    resizeObserver?.observe(list);
    return () => {
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
    };
  }, []);

  const isLine = variant === "line";
  const indicatorStyle: React.CSSProperties = isLine
    ? indicator.vertical
      ? {
          opacity: indicator.ready ? 1 : 0,
          transform: `translate3d(0, ${indicator.top}px, 0) scaleY(${indicator.height})`,
        }
      : {
          opacity: indicator.ready ? 1 : 0,
          transform: `translate3d(${indicator.left}px, 0, 0) scaleX(${indicator.width})`,
        }
    : {
        opacity: indicator.ready ? 1 : 0,
        transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
        width: `${indicator.width}px`,
        height: `${indicator.height}px`,
        borderRadius: indicator.borderRadius,
      };

  return (
    <TabsPrimitive.List
      ref={handleListRef}
      data-slot="tabs-list"
      data-variant={variant}
      data-indicator-ready={indicator.ready ? "true" : undefined}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    >
      {/* 活动标签滑动指示器：line 变体纯 transform 缩放不触发布局，default 变体平滑跟随选中胶囊。 */}
      <span
        aria-hidden="true"
        data-slot="tabs-active-indicator"
        style={indicatorStyle}
        className={cn(
          "pointer-events-none absolute z-0 motion-reduce:transition-none",
          indicator.animated
            ? isLine
              ? "transition-[transform,opacity] duration-[180ms] ease-[var(--zcode-ease-out)]"
              : "transition-[transform,width,height,opacity] duration-[180ms] ease-[var(--zcode-ease-out)]"
            : "transition-none",
          isLine
            ? indicator.vertical
              ? "top-0 -right-1 h-px w-0.5 origin-top bg-foreground"
              : "bottom-0 left-0 h-0.5 w-px origin-left bg-foreground"
            : "top-0 left-0 bg-background dark:bg-input/30",
        )}
      />
      {children}
    </TabsPrimitive.List>
  );
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative z-[1] inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-ui-base font-medium whitespace-nowrap text-foreground/60 transition-[color,background-color,border-color] duration-150 ease-[var(--zcode-ease-out)] motion-reduce:transition-none group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start group-data-vertical/tabs:py-[calc(--spacing(1.25))] hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        "data-active:bg-background data-active:text-foreground dark:data-active:border-input dark:data-active:bg-input/30 dark:data-active:text-foreground group-data-[indicator-ready=true]/tabs-list:data-active:bg-transparent dark:group-data-[indicator-ready=true]/tabs-list:data-active:bg-transparent",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100 group-data-[indicator-ready=true]/tabs-list:after:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 text-ui-base outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };

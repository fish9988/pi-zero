import { memo, useEffect, useRef, useState, type Ref } from "react";
import { Bell, Clock, Filter, Folder, Hash, ListFilter, Search, X } from "lucide-react";
import type { ProjectSidebarProps, ProjectSidebarView } from "@/project-sidebar/contract.js";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { formatCommandShortcutLabel } from "@/lib/keyboardShortcuts.js";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu.js";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";

/** 列表头部独立于导航和滚动内容，搜索与视图仍使用现有 owner。 */
// 项目展开不改变搜索或视图；memo 只隔离父更新，真实视图与语言变化仍正常传播。
export const ProjectSidebarListHeader = memo(function ProjectSidebarListHeader({
  onOpenCommandCenter,
  view,
  onViewChange,
  groupedActionsRef,
  filterQuery = "",
  onFilterQueryChange,
}: {
  onOpenCommandCenter: ProjectSidebarProps["onOpenCommandCenter"];
  view: ProjectSidebarView;
  onViewChange(view: ProjectSidebarView): void;
  groupedActionsRef?: Ref<HTMLDivElement>;
  filterQuery?: string;
  onFilterQueryChange?: (query: string) => void;
}) {
  const { intl } = useZCodeIntl();
  const [filterOpen, setFilterOpen] = useState(false);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const isFilterVisible = Boolean(onFilterQueryChange) && (filterOpen || filterQuery.length > 0);

  useEffect(() => {
    if (filterOpen) {
      filterInputRef.current?.focus();
    }
  }, [filterOpen]);

  return (
    <>
      <div
        className="flex min-w-0 shrink-0 items-center gap-1 px-2 pb-2"
        data-testid="sidebar-search-toolbar"
      >
        <span
          data-testid="sidebar-list-title"
          className="min-w-0 flex-1 truncate px-2.5 text-ui-base font-medium text-foreground-subtle"
        >
          {intl.formatMessage({ id: "taskList.title" })}
        </span>
        <div
          ref={groupedActionsRef}
          className={view === "grouped" ? "flex items-center gap-1" : "hidden"}
        />
        {onFilterQueryChange ? (
          <ControlHintTooltip title={intl.formatMessage({ id: "taskSearch.title" })}>
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(
                "shrink-0 text-foreground-subtle hover:text-foreground",
                isFilterVisible && "bg-selected text-foreground",
              )}
              data-testid="sidebar-filter-toggle"
              aria-label={intl.formatMessage({ id: "taskSearch.title" })}
              aria-pressed={isFilterVisible}
              onClick={() => {
                if (isFilterVisible) {
                  onFilterQueryChange("");
                  setFilterOpen(false);
                } else {
                  setFilterOpen(true);
                }
              }}
            >
              <Filter className="size-3.5" />
            </Button>
          </ControlHintTooltip>
        ) : null}
        <ControlHintTooltip
          // 原因：快捷键拼入标题会继承标题样式；用独立 shortcut 复用标准键帽。
          title={intl.formatMessage({ id: "commandCenter.open" })}
          shortcut={formatCommandShortcutLabel("k")}
        >
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-foreground-subtle hover:text-foreground"
            data-testid="sidebar-search-open"
            aria-label={intl.formatMessage({ id: "commandCenter.open" })}
            onClick={onOpenCommandCenter}
          >
            <Search className="size-3.5" />
          </Button>
        </ControlHintTooltip>
        <DropdownMenu>
          <ControlHintTooltip title={intl.formatMessage({ id: "project.view" })}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-foreground-subtle hover:text-foreground"
                data-testid="sidebar-view-menu"
                aria-label={intl.formatMessage({ id: "project.view" })}
              >
                <ListFilter className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
          </ControlHintTooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={view}
              onValueChange={(value) => {
                if (
                  value === "projects" ||
                  value === "grouped" ||
                  value === "timeline" ||
                  value === "unread"
                )
                  onViewChange(value);
              }}
            >
              <DropdownMenuRadioItem data-testid="sidebar-view-projects" value="projects">
                <Folder className="size-4 text-foreground-subtle" aria-hidden="true" />
                {intl.formatMessage({ id: "project.viewByProject" })}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem data-testid="sidebar-view-grouped" value="grouped">
                <Hash className="size-4 text-foreground-subtle" aria-hidden="true" />
                {intl.formatMessage({ id: "taskGroup.view" })}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem data-testid="sidebar-view-timeline" value="timeline">
                <Clock className="size-4 text-foreground-subtle" aria-hidden="true" />
                {intl.formatMessage({ id: "project.viewRecentlyUpdated" })}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem data-testid="sidebar-view-unread" value="unread">
                <Bell className="size-4 text-foreground-subtle" aria-hidden="true" />
                {intl.formatMessage({ id: "project.viewUnread" })}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {onFilterQueryChange ? (
        <div
          aria-hidden={!isFilterVisible || undefined}
          inert={!isFilterVisible || undefined}
          className={cn(
            "grid shrink-0 transition-[grid-template-rows,opacity] duration-[180ms] ease-[var(--zcode-ease-out)] motion-reduce:transition-none",
            isFilterVisible ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <div
              className="px-2 pb-2"
              data-testid={isFilterVisible ? "sidebar-filter-bar" : undefined}
            >
              <div className="relative flex min-w-0 items-center">
                <Search
                  className="pointer-events-none absolute left-2 size-3.5 text-foreground-subtlest"
                  aria-hidden="true"
                />
                <input
                  ref={filterInputRef}
                  type="text"
                  tabIndex={isFilterVisible ? undefined : -1}
                  value={filterQuery}
                  onChange={(event) => onFilterQueryChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      onFilterQueryChange("");
                      setFilterOpen(false);
                    }
                  }}
                  placeholder={intl.formatMessage({ id: "taskSearch.placeholder" })}
                  aria-label={intl.formatMessage({ id: "taskSearch.placeholder" })}
                  data-testid={isFilterVisible ? "sidebar-filter-input" : undefined}
                  className="h-7 w-full min-w-0 rounded-lg border border-input-border bg-input pl-7 pr-6 text-mobile-input-safe text-foreground placeholder:text-foreground-subtlest transition-colors hover:border-input-border-hover focus:border-input-border-focused focus:bg-input-focused focus:outline-none sm:text-ui-sm"
                />
                {filterQuery ? (
                  <button
                    type="button"
                    aria-label={intl.formatMessage({ id: "archives.clearSearch" })}
                    data-testid="sidebar-filter-clear"
                    onClick={() => {
                      onFilterQueryChange("");
                      filterInputRef.current?.focus();
                    }}
                    className="absolute right-1.5 flex size-4 items-center justify-center rounded-sm text-foreground-subtlest transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-input-border-focused"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
});

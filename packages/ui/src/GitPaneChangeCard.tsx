import { useMemo } from "react";
import type { GitDiffResult } from "@zcode/shared";
import {
  ChevronDownIcon,
  CopyIcon,
  FolderOpenIcon,
  ListTreeIcon,
  LoaderCircleIcon,
  MessageSquarePlusIcon,
  Undo2Icon,
} from "lucide-react";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { DiffViewer } from "@/components/ui/diff-viewer.js";
import { cn } from "@/components/lib/utils.js";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu.js";
import { getDiffFallbackMessageId, getGitPaneDiffPreviewPlan } from "@/GitPane/helpers.js";
import { FileDisplayInline } from "@/lib/fileDisplay.js";
import type { GitPaneFileChange } from "@/hooks/useGitRepository.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { CodePreviewSettings } from "@/store/index.js";
import type { ResolvedTheme } from "@/useTheme.js";
import { LightweightDiffPreview } from "@/components/ui/lightweight-diff-preview.js";

export function GitPaneChangeCard({
  change,
  contextMenuLabels,
  diffState,
  isDiffLoading,
  isExpanded,
  canRevealInFileManager,
  canDiscard = false,
  isCommenting = false,
  isDiscarding = false,
  codePreviewSettings,
  resolvedTheme,
  onCopyAbsolutePath,
  onCopyRelativePath,
  onOpenChange,
  onRevealInFileManager,
  onRevealInFileTree,
  onCommentForPi,
  onDiscardChange,
}: {
  change: GitPaneFileChange;
  contextMenuLabels: {
    copyAbsolutePath: string;
    copyRelativePath: string;
    revealInFileManager: string;
    revealInFileTree: string;
  };
  diffState: GitDiffResult | null;
  isDiffLoading: boolean;
  isExpanded: boolean;
  canRevealInFileManager: boolean;
  canDiscard?: boolean;
  isCommenting?: boolean;
  isDiscarding?: boolean;
  codePreviewSettings: CodePreviewSettings;
  resolvedTheme: ResolvedTheme;
  onCopyAbsolutePath: (change: GitPaneFileChange) => void;
  onCopyRelativePath: (change: GitPaneFileChange) => void;
  onOpenChange: (change: GitPaneFileChange, nextOpen: boolean) => void;
  onRevealInFileManager: (change: GitPaneFileChange) => void;
  onRevealInFileTree?: (change: GitPaneFileChange) => void;
  onCommentForPi?: (change: GitPaneFileChange) => void;
  onDiscardChange?: (change: GitPaneFileChange) => void;
}) {
  const { intl, locale } = useZCodeIntl();
  const isZh = locale.toLowerCase().startsWith("zh");
  const commentForPiLabel = isZh ? "批注发给 Pi" : "Comment for Pi";
  const discardChangeLabel = isZh ? "撤销修改" : "Discard changes";

  const diffPreviewPlan = useMemo(() => getGitPaneDiffPreviewPlan(diffState), [diffState]);
  const multiFileDiffFiles = useMemo(() => {
    if (diffState?.availability !== "patch" || diffState.afterContent === null) {
      return null;
    }

    // DiffViewer 是 memo 组件，oldFile/newFile 如果在 JSX 里内联创建，
    // 父级任意刷新都会让大 diff 视图浅比较失效。
    return {
      oldFile: {
        name: change.workspaceRelativePath,
        contents: diffState.beforeContent ?? "",
        cacheKey: `old:${diffState.path}:${diffState.beforeContent?.length ?? 0}:${diffState.beforeContent?.slice(0, 100) ?? ""}:${diffState.beforeContent?.slice(-100) ?? ""}`,
      },
      newFile: {
        name: change.workspaceRelativePath,
        contents: diffState.afterContent,
        cacheKey: `new:${diffState.path}:${diffState.afterContent.length}:${diffState.afterContent.slice(0, 100)}:${diffState.afterContent.slice(-100) ?? ""}`,
      },
    };
  }, [
    change.workspaceRelativePath,
    diffState?.afterContent,
    diffState?.availability,
    diffState?.beforeContent,
    diffState?.path,
  ]);

  const showQuickActions = Boolean(onCommentForPi || (canDiscard && onDiscardChange));

  return (
    <div className="w-full min-w-0">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className={cn(
              "group/change-row sticky top-0 z-10 flex h-8 w-full items-center gap-1.5 bg-background px-3 transition-colors hover:bg-surface-hover supports-[backdrop-filter]:backdrop-blur-sm",
              isExpanded && "bg-surface-hover",
            )}
          >
            {/* Review 打开会一次性挂载几十个可视/overscan 行；每行都用 Radix Collapsible
                会额外创建 provider/presence 和测量链路，CDP CPU profile 里 click 后主线程集中耗在
                React 提交阶段。这里保持普通按钮 + 仅展开行渲染内容，同时将快捷操作按钮放在同级容器，
                避免嵌套 button 破坏可访问性与键盘聚焦。 */}
            <button
              type="button"
              aria-expanded={isExpanded}
              className="flex h-full min-w-0 flex-1 items-center gap-2 overflow-hidden text-left"
              onClick={() => onOpenChange(change, !isExpanded)}
            >
              <div className="min-w-0 flex-1 overflow-hidden">
                <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                  <FileDisplayInline
                    path={change.workspaceRelativePath}
                    options={{
                      showFilePath: true,
                      className: "inline-flex min-w-0 max-w-full items-center gap-2",
                      fileNameClassName: "truncate text-ui-base text-foreground",
                      filePathClassName: "truncate text-ui-base text-foreground-subtlest",
                    }}
                  />
                </div>
              </div>
              <div className="shrink-0 whitespace-nowrap pl-1 text-ui-base">
                <span className="text-diff-added">+{change.added}</span>
                <span className="ml-1.5 text-diff-removed">-{change.removed}</span>
              </div>
            </button>

            {showQuickActions ? (
              <div
                className={cn(
                  "flex shrink-0 items-center gap-1 transition-opacity",
                  isExpanded || isCommenting || isDiscarding
                    ? "opacity-100"
                    : "opacity-0 group-focus-within/change-row:opacity-100 group-hover/change-row:opacity-100",
                )}
              >
                {onCommentForPi ? (
                  <ControlHintTooltip title={commentForPiLabel} side="bottom">
                    <button
                      type="button"
                      disabled={isCommenting}
                      aria-label={commentForPiLabel}
                      data-testid="git-change-comment-pi"
                      onClick={(event) => {
                        event.stopPropagation();
                        onCommentForPi(change);
                      }}
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 bg-surface px-1.5 text-ui-xs font-medium text-foreground-subtle transition-colors hover:border-border-hover hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                    >
                      {isCommenting ? (
                        <LoaderCircleIcon className="size-3 animate-spin" />
                      ) : (
                        <MessageSquarePlusIcon className="size-3" />
                      )}
                      <span className="hidden sm:inline">{commentForPiLabel}</span>
                    </button>
                  </ControlHintTooltip>
                ) : null}
                {canDiscard && onDiscardChange ? (
                  <ControlHintTooltip title={discardChangeLabel} side="bottom">
                    <button
                      type="button"
                      disabled={isDiscarding}
                      aria-label={discardChangeLabel}
                      data-testid="git-change-discard"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDiscardChange(change);
                      }}
                      className="inline-grid size-6 place-items-center rounded-md text-foreground-subtle transition-colors hover:bg-destructive-surface hover:text-destructive-surface-foreground disabled:pointer-events-none disabled:opacity-50"
                    >
                      {isDiscarding ? (
                        <LoaderCircleIcon className="size-3.5 animate-spin" />
                      ) : (
                        <Undo2Icon className="size-3.5" />
                      )}
                    </button>
                  </ControlHintTooltip>
                ) : null}
              </div>
            ) : null}

            <button
              type="button"
              aria-label={
                isExpanded
                  ? isZh
                    ? "收起变更"
                    : "Collapse diff"
                  : isZh
                    ? "展开变更"
                    : "Expand diff"
              }
              aria-expanded={isExpanded}
              onClick={() => onOpenChange(change, !isExpanded)}
              className="inline-grid size-6 shrink-0 place-items-center rounded-md text-foreground-subtle transition-colors hover:text-foreground"
            >
              <ChevronDownIcon
                className={cn("size-4 shrink-0 transition-transform", isExpanded && "rotate-180")}
              />
            </button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          {onCommentForPi ? (
            <ContextMenuItem onSelect={() => onCommentForPi(change)}>
              <MessageSquarePlusIcon className="size-4" />
              {commentForPiLabel}
            </ContextMenuItem>
          ) : null}
          {canDiscard && onDiscardChange ? (
            <ContextMenuItem
              disabled={isDiscarding}
              onSelect={() => onDiscardChange(change)}
              className="text-destructive-surface-foreground focus:text-destructive-surface-foreground"
            >
              <Undo2Icon className="size-4" />
              {discardChangeLabel}
            </ContextMenuItem>
          ) : null}
          {showQuickActions ? <ContextMenuSeparator /> : null}
          <ContextMenuItem
            disabled={!canRevealInFileManager}
            onSelect={() => onRevealInFileManager(change)}
          >
            <FolderOpenIcon className="size-4" />
            {contextMenuLabels.revealInFileManager}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onCopyAbsolutePath(change)}>
            <CopyIcon className="size-4" />
            {contextMenuLabels.copyAbsolutePath}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onCopyRelativePath(change)}>
            <CopyIcon className="size-4" />
            {contextMenuLabels.copyRelativePath}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={!onRevealInFileTree}
            onSelect={() => onRevealInFileTree?.(change)}
          >
            <ListTreeIcon className="size-4" />
            {contextMenuLabels.revealInFileTree}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {isExpanded ? (
        <div className="w-full min-w-0 overflow-x-auto overflow-y-hidden bg-background">
          {isDiffLoading ? (
            <div className="flex items-center justify-center py-4 text-ui-base text-foreground-subtle">
              {intl.formatMessage({ id: "common.loading" })}
            </div>
          ) : diffState?.availability === "patch" && diffPreviewPlan.kind === "plain-text" ? (
            <div className="w-full min-w-0">
              <GitPanePlainTextDiffPreview
                lines={diffPreviewPlan.lines}
                codePreviewSettings={codePreviewSettings}
              />
            </div>
          ) : diffState?.availability === "patch" &&
            diffPreviewPlan.kind === "patch" &&
            diffState.patch ? (
            <div className="w-full min-w-0">
              {/* 大文件展开只需要先看到变更 hunk。继续走 before/after 的 MultiFileDiff
                会同步比较整文件并拖慢点击反馈；这里改走 patch 输入，让高亮继续由 worker 异步完成。 */}
              <DiffViewer
                patch={diffState.patch}
                diffClassName="block"
                fontSizePx={codePreviewSettings.fontSizePx}
                lightTheme={codePreviewSettings.lightTheme}
                darkTheme={codePreviewSettings.darkTheme}
                themeType={resolvedTheme}
              />
            </div>
          ) : diffState?.availability === "patch" &&
            diffState.afterContent !== null &&
            multiFileDiffFiles ? (
            <div className="w-full min-w-0">
              {/* 手机远控右侧栏宽度较窄，展开的文件 diff 不能依赖父级隐藏溢出。
                外层允许横向滚动，长行 diff 才不会在窄屏被裁掉。 */}
              <DiffViewer
                oldFile={multiFileDiffFiles.oldFile}
                newFile={multiFileDiffFiles.newFile}
                diffClassName="block"
                fontSizePx={codePreviewSettings.fontSizePx}
                lightTheme={codePreviewSettings.lightTheme}
                darkTheme={codePreviewSettings.darkTheme}
                themeType={resolvedTheme}
              />
            </div>
          ) : (
            <div className="px-4 py-3 text-ui-base text-foreground-subtle">
              {intl.formatMessage({
                id: getDiffFallbackMessageId(diffState?.availability ?? "unavailable"),
              })}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function GitPanePlainTextDiffPreview({
  lines,
  codePreviewSettings,
}: {
  lines: readonly string[];
  codePreviewSettings: CodePreviewSettings;
}) {
  // 超大 patch 或深 hunk 进入富 diff 渲染会把主线程耗在同步解析/DOM 构建上。
  // 轻量 hunk 预览复用共享 diff 行号/gutter 样式，避免和右侧 DiffViewer 视觉分叉。
  return (
    <LightweightDiffPreview
      codePreviewSettings={codePreviewSettings}
      data-git-plain-text-diff-preview
      lines={lines}
    />
  );
}

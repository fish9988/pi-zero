import { useCallback, useEffect, useMemo, useState } from "react";
import type { PiSessionTreeNode, PiSessionTreeSnapshot } from "@zcode/shared/pi-config";
import {
  Check,
  CornerDownRight,
  GitBranch,
  GitFork,
  LoaderCircle,
  Scissors,
  Tag,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { toast } from "@/components/ui/toast.js";
import { useOptionalServices } from "@/hooks/useServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { PiBranchTreeDialogProps } from "./contract.js";

const MAX_VISUAL_DEPTH = 8;

function formatTimestamp(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function PiBranchTreeDialog({
  open,
  workspacePath,
  sessionId,
  onClose,
  onForked,
  onRewound,
}: PiBranchTreeDialogProps) {
  const services = useOptionalServices();
  const piService = services?.piConfigService;
  const { locale } = useZCodeIntl();
  const isZh = locale.toLowerCase().startsWith("zh");
  const tr = useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);

  const [tree, setTree] = useState<PiSessionTreeSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmPruneId, setConfirmPruneId] = useState<string | null>(null);
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState("");
  const [labelFilter, setLabelFilter] = useState<"all" | "labeled" | string>("all");

  const loadTree = useCallback(async () => {
    if (!piService || !sessionId) return;
    setLoading(true);
    try {
      const res = await piService.runSessionAction({
        op: "getTree",
        workspacePath,
        sessionId,
      });
      if (res.op === "getTree") {
        setTree(res.tree);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [piService, sessionId, workspacePath]);

  useEffect(() => {
    if (open) {
      setConfirmPruneId(null);
      setEditingLabelId(null);
      setLabelDraft("");
      setLabelFilter("all");
      void loadTree();
    }
  }, [loadTree, open]);

  const uniqueLabels = useMemo(() => {
    if (!tree) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const node of tree.nodes) {
      if (node.label && !seen.has(node.label)) {
        seen.add(node.label);
        out.push(node.label);
      }
    }
    return out;
  }, [tree]);

  const labeledCount = useMemo(
    () => (tree ? tree.nodes.filter((n) => Boolean(n.label)).length : 0),
    [tree],
  );

  const visibleNodes = useMemo(() => {
    if (!tree) return [];
    if (labelFilter === "all") return tree.nodes;
    if (labelFilter === "labeled") return tree.nodes.filter((n) => Boolean(n.label));
    return tree.nodes.filter((n) => n.label === labelFilter);
  }, [labelFilter, tree]);

  const handleSwitchBranch = async (node: PiSessionTreeNode) => {
    if (!piService || !sessionId) return;
    setBusyId(`switch:${node.id}`);
    try {
      const res = await piService.runSessionAction({
        op: "switchBranch",
        workspacePath,
        sessionId,
        entryId: node.id,
      });
      if (res.op === "switchBranch") {
        toast(
          tr(
            "已切换到该分支节点（原有兄弟历史已完整保留）",
            "Switched branch (sibling history preserved)",
          ),
        );
        setConfirmPruneId(null);
        onRewound?.();
        onClose();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleFork = async (node: PiSessionTreeNode) => {
    if (!piService || !sessionId) return;
    setBusyId(`fork:${node.id}`);
    try {
      const res = await piService.runSessionAction({
        op: "fork",
        workspacePath,
        sessionId,
        entryId: node.id,
      });
      if (res.op === "fork") {
        toast(tr(`已分叉新会话：${res.result.title}`, `Forked session: ${res.result.title}`));
        onForked?.(res.result.sessionId);
        onClose();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handlePrune = async (node: PiSessionTreeNode) => {
    if (!piService || !sessionId) return;
    if (confirmPruneId !== node.id) {
      setConfirmPruneId(node.id);
      return;
    }
    setBusyId(`rewind:${node.id}`);
    try {
      const res = await piService.runSessionAction({
        op: "rewindTo",
        workspacePath,
        sessionId,
        entryId: node.id,
      });
      if (res.op === "rewindTo") {
        toast(
          tr(
            `已永久修剪分支历史（移除 ${res.result.droppedLines} 条记录）`,
            `Pruned branch history (removed ${res.result.droppedLines} entries)`,
          ),
        );
        setConfirmPruneId(null);
        onRewound?.();
        onClose();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const startLabelEdit = (node: PiSessionTreeNode) => {
    setEditingLabelId(node.id);
    setLabelDraft(node.label ?? "");
  };

  const commitLabel = async (nodeId: string, nextLabel: string | null) => {
    if (!piService || !sessionId) return;
    setBusyId(`label:${nodeId}`);
    try {
      const res = await piService.runSessionAction({
        op: "setLabel",
        workspacePath,
        sessionId,
        targetId: nodeId,
        label: nextLabel,
      });
      if (res.op === "setLabel") {
        setEditingLabelId(null);
        setLabelDraft("");
        await loadTree();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-3xl" data-testid="pi-branch-tree-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitBranch className="size-4" />
            {tr("Pi 会话分支树", "Pi Session Branch Tree")}
          </DialogTitle>
          <DialogDescription>
            {tr(
              "非破坏性切换分支继续对话（保留所有兄弟分支），支持标签书签与分叉新会话；修剪历史会永久截断目标及后续节点。",
              "Switch branches non-destructively while keeping sibling history, tag bookmarks, or fork into a new session. Pruning permanently truncates the target and descendants.",
            )}
          </DialogDescription>
        </DialogHeader>

        {!loading && tree && tree.nodes.length > 0 ? (
          <div data-testid="pi-branch-tree-filters" className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLabelFilter("all")}
              className={`rounded-full border px-2.5 py-0.5 text-ui-xs transition-colors ${
                labelFilter === "all"
                  ? "border-border bg-selected font-medium text-foreground"
                  : "border-border bg-surface text-foreground-subtle hover:text-foreground"
              }`}
            >
              {tr(`全部 (${tree.nodes.length})`, `All (${tree.nodes.length})`)}
            </button>
            <button
              type="button"
              data-testid="pi-tree-filter-labeled"
              onClick={() => setLabelFilter("labeled")}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-ui-xs transition-colors ${
                labelFilter === "labeled"
                  ? "border-border bg-selected font-medium text-foreground"
                  : "border-border bg-surface text-foreground-subtle hover:text-foreground"
              }`}
            >
              <Tag className="size-3" />
              {tr(`已标记 (${labeledCount})`, `Labeled (${labeledCount})`)}
            </button>
            {uniqueLabels.map((lbl) => (
              <button
                key={lbl}
                type="button"
                onClick={() => setLabelFilter(lbl)}
                className={`rounded-full border px-2.5 py-0.5 text-ui-xs transition-colors ${
                  labelFilter === lbl
                    ? "border-border bg-selected font-medium text-foreground"
                    : "border-border bg-surface text-foreground-subtle hover:text-foreground"
                }`}
              >
                #{lbl}
              </button>
            ))}
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-ui-sm text-foreground-subtle">
            <LoaderCircle className="size-4 animate-spin" />
            {tr("正在读取会话分支树…", "Loading session tree…")}
          </div>
        ) : !tree || tree.nodes.length === 0 ? (
          <div className="py-8 text-center text-ui-sm text-foreground-subtle">
            {tr("当前会话尚无分支节点记录。", "No session tree entries yet.")}
          </div>
        ) : visibleNodes.length === 0 ? (
          <div className="py-8 text-center text-ui-sm text-foreground-subtle">
            {tr("当前标签筛选下没有匹配的节点。", "No nodes match the selected label filter.")}
          </div>
        ) : (
          <div
            data-testid="pi-branch-tree-list"
            className="max-h-[55vh] space-y-1 overflow-y-auto rounded-xl border border-border bg-card p-2"
          >
            {visibleNodes.map((node) => {
              const isConfirmingPrune = confirmPruneId === node.id;
              const isEditingLabel = editingLabelId === node.id;
              const onActiveBranch = node.isOnActiveBranch ?? node.isActiveBranch;
              const rawDepth = node.depth ?? 0;
              const visualDepth = Math.min(rawDepth, MAX_VISUAL_DEPTH);
              const hasSiblings = (node.siblingCount ?? 1) > 1;
              const siblingBadge = hasSiblings
                ? `${(node.siblingIndex ?? 0) + 1}/${node.siblingCount}`
                : null;

              return (
                <div
                  key={node.id}
                  data-testid={`pi-tree-node-${node.id}`}
                  data-depth={rawDepth}
                  data-active-branch={onActiveBranch ? "true" : "false"}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                    onActiveBranch
                      ? "border-border bg-surface/70"
                      : "border-transparent bg-transparent opacity-80 hover:border-border/60 hover:opacity-100"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    {/* DAG 深度缩进与分支连接线 */}
                    <div
                      className="flex shrink-0 items-center self-stretch"
                      style={{ paddingLeft: `${visualDepth * 16}px` }}
                    >
                      {rawDepth > 0 ? (
                        <span
                          aria-hidden="true"
                          className={`mr-1.5 inline-flex h-5 w-3.5 items-center justify-center border-b border-l rounded-bl-sm ${
                            onActiveBranch ? "border-foreground/45" : "border-border"
                          }`}
                        />
                      ) : null}
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 size-2 shrink-0 rounded-full ${
                          node.isLeaf
                            ? "bg-foreground ring-2 ring-foreground/20"
                            : onActiveBranch
                              ? "bg-success-surface-foreground"
                              : "bg-foreground-subtlest/50"
                        }`}
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-md px-1.5 py-0.5 font-mono text-ui-xs ${
                            onActiveBranch
                              ? "bg-success-surface text-success-surface-foreground"
                              : "bg-surface text-foreground-subtle"
                          }`}
                        >
                          {node.role ?? node.type}
                        </span>
                        {node.isLeaf ? (
                          <span className="rounded-md bg-selected px-1.5 py-0.5 text-ui-xs font-medium text-foreground">
                            HEAD
                          </span>
                        ) : null}
                        {siblingBadge ? (
                          <span
                            className="rounded-md border border-border px-1.5 py-0.5 font-mono text-ui-xs text-foreground-subtle"
                            title={tr("同级兄弟分支编号", "Sibling branch index")}
                          >
                            {siblingBadge}
                          </span>
                        ) : null}
                        {node.label && !isEditingLabel ? (
                          <span
                            data-testid={`pi-tree-label-${node.id}`}
                            className="inline-flex items-center gap-1 rounded-full bg-selected px-2 py-0.5 text-ui-xs font-medium text-foreground"
                          >
                            <Tag className="size-2.5" />
                            {node.label}
                          </span>
                        ) : null}
                        <span className="font-mono text-ui-xs text-foreground-subtlest">
                          {formatTimestamp(node.timestamp)}
                        </span>
                      </div>

                      <p className="mt-1 truncate text-ui-sm text-foreground">
                        {node.preview || node.label || node.id}
                      </p>

                      {isEditingLabel ? (
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <input
                            type="text"
                            value={labelDraft}
                            onChange={(e) => setLabelDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void commitLabel(node.id, labelDraft);
                              } else if (e.key === "Escape") {
                                setEditingLabelId(null);
                              }
                            }}
                            placeholder={tr("输入标签名（留空清除）", "Enter label (empty clears)")}
                            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-input px-2 text-ui-xs text-foreground outline-none focus:border-foreground/50"
                            autoFocus
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyId !== null}
                            onClick={() => void commitLabel(node.id, labelDraft)}
                            data-testid={`pi-tree-label-save-${node.id}`}
                          >
                            <Check className="size-3" />
                          </Button>
                          {node.label ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busyId !== null}
                              onClick={() => void commitLabel(node.id, null)}
                              title={tr("清除标签", "Clear label")}
                            >
                              <X className="size-3" />
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingLabelId(null)}
                          >
                            {tr("取消", "Cancel")}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => startLabelEdit(node)}
                      title={tr("编辑标签", "Edit label")}
                      data-testid={`pi-tree-tag-${node.id}`}
                    >
                      <Tag className="size-3.5" />
                    </Button>
                    {!node.isLeaf ? (
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        disabled={busyId !== null}
                        onClick={() => void handleSwitchBranch(node)}
                        data-testid={`pi-tree-switch-${node.id}`}
                      >
                        <CornerDownRight className="size-3.5" />
                        {tr("切换/分支继续", "Switch branch")}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => void handleFork(node)}
                      data-testid={`pi-tree-fork-${node.id}`}
                    >
                      <GitFork className="size-3.5" />
                      {tr("分叉", "Fork")}
                    </Button>
                    {node.canRewind ? (
                      <Button
                        type="button"
                        variant={isConfirmingPrune ? "destructive" : "ghost"}
                        size="sm"
                        disabled={busyId !== null}
                        onClick={() => void handlePrune(node)}
                        data-testid={`pi-tree-rewind-${node.id}`}
                      >
                        <Scissors className="size-3.5" />
                        {isConfirmingPrune
                          ? tr("确认修剪", "Confirm prune")
                          : tr("修剪历史", "Prune")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

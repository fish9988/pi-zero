/**
 * Pi 扩展状态与小组件贴合条（贴于输入框右上角外沿）：
 * - 承接 Pi RPC `extension_ui_request` 的 `setStatus` / `setWidget` / `notify` / `set_editor_text`；
 * - 展示 Supermemory 召回计数、扩展开关状态等 TUI 独立信息，并把 `notify` 转发为 Toast、`set_editor_text` 预填至输入框；
 * - 无状态时渲染 null（0 占位高度），超出 3 条或包含多行 widget 时收敛至轻量 Popover。
 */
import { memo, useEffect, useRef, useState } from "react";
import type { PiSessionExtensionUiSnapshot } from "@zcode/shared/pi-config";
import { Layers, Sparkles } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover.js";
import { toast } from "@/components/ui/toast.js";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { useOptionalServices } from "@/hooks/useServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";

const MAX_INLINE_STATUS_PILLS = 3;

// 按 sessionId 记录已消费的单调序号，防止重渲染或切回会话时重复弹 Toast 或覆盖用户已编辑草稿。
const handledNotificationSeqBySession = new Map<string, number>();
const handledEditorTextSeqBySession = new Map<string, number>();

export const PiExtensionStatusStrip = memo(function PiExtensionStatusStrip({
  sessionId,
  onSetEditorText,
}: {
  sessionId: string | null | undefined;
  onSetEditorText?: (text: string) => void;
}) {
  const service = useOptionalServices()?.piConfigService ?? null;
  const { locale } = useZCodeIntl();
  const isZh = locale.toLowerCase().startsWith("zh");
  const tr = (zh: string, en: string) => (isZh ? zh : en);
  const [state, setState] = useState<PiSessionExtensionUiSnapshot | null>(null);
  const onSetEditorTextRef = useRef(onSetEditorText);
  onSetEditorTextRef.current = onSetEditorText;

  useEffect(() => {
    // Bugfix: 切换会话时先清空旧会话快照并用 cancelled + 请求序号丢弃迟到的异步响应，
    // 防止旧会话的 notify / set_editor_text 串入新会话并污染新会话草稿。
    setState(null);
    if (!service || !sessionId) return;
    let cancelled = false;
    let fetchSeq = 0;
    const loadState = async () => {
      const requestSeq = ++fetchSeq;
      try {
        const res = await service.runSessionAction({ op: "getExtensionUiState", sessionId });
        if (cancelled || requestSeq !== fetchSeq) return;
        if (res.op === "getExtensionUiState" && res.state.sessionId === sessionId) {
          setState(res.state);
        }
      } catch {
        // ignore transient RPC errors
      }
    };
    void loadState();
    const sub = service.onDidChange((event) => {
      if (event.area === "extensionUi" && (!event.sessionId || event.sessionId === sessionId)) {
        void loadState();
      }
    });
    return () => {
      cancelled = true;
      sub.dispose();
    };
  }, [service, sessionId]);

  const activeState = sessionId && state?.sessionId === sessionId ? state : null;
  const lastNotification = activeState?.lastNotification;
  useEffect(() => {
    if (!sessionId || !lastNotification) return;
    const seqKey = lastNotification.seq ?? lastNotification.at;
    if ((handledNotificationSeqBySession.get(sessionId) ?? -1) >= seqKey) return;
    handledNotificationSeqBySession.set(sessionId, seqKey);
    const variant = lastNotification.notifyType === "info" ? "info" : "warning";
    const durationMs =
      lastNotification.notifyType === "error"
        ? 5_000
        : lastNotification.notifyType === "warning"
          ? 4_000
          : 3_500;
    toast(lastNotification.message, {
      variant,
      durationMs,
      dedupeKey: `pi-ext-notify:${sessionId}:${lastNotification.id}:${seqKey}`,
    });
  }, [lastNotification, sessionId]);

  const pendingEditorText = activeState?.pendingEditorText;
  useEffect(() => {
    if (!sessionId || !pendingEditorText) return;
    const applyEditorText = onSetEditorTextRef.current;
    if (!applyEditorText) return;
    if ((handledEditorTextSeqBySession.get(sessionId) ?? -1) >= pendingEditorText.seq) return;
    handledEditorTextSeqBySession.set(sessionId, pendingEditorText.seq);
    applyEditorText(pendingEditorText.text);
  }, [pendingEditorText, sessionId]);

  if (!activeState || (activeState.statuses.length === 0 && activeState.widgets.length === 0)) {
    return null;
  }

  const inlineStatuses = activeState.statuses.slice(0, MAX_INLINE_STATUS_PILLS);
  const overflowStatuses = activeState.statuses.slice(MAX_INLINE_STATUS_PILLS);
  const hasPopoverDetails = overflowStatuses.length > 0 || activeState.widgets.length > 0;
  const widgetLineCount = activeState.widgets.reduce((sum, w) => sum + w.lines.length, 0);

  return (
    <div
      data-testid="pi-extension-status-strip"
      className="mb-1 flex w-full min-w-0 flex-wrap items-center justify-end gap-1.5 px-1"
    >
      {inlineStatuses.map((entry) => (
        <ControlHintTooltip key={entry.key} title={`${entry.key}: ${entry.text}`} side="top">
          <span
            data-testid={`pi-ext-status-${entry.key}`}
            className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-border/75 bg-popover/85 px-2 py-0.5 text-[11px] leading-4 text-foreground-subtle shadow-2xs backdrop-blur-xs"
          >
            <Sparkles className="size-2.5 shrink-0 text-primary/80" aria-hidden="true" />
            <span className="truncate">{entry.text}</span>
          </span>
        </ControlHintTooltip>
      ))}
      {hasPopoverDetails ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="pi-ext-status-more"
              className="inline-flex items-center gap-1 rounded-full border border-border/75 bg-popover/85 px-2 py-0.5 text-[11px] leading-4 text-foreground-subtle shadow-2xs transition-colors hover:border-border-hover hover:text-foreground"
            >
              <Layers className="size-2.5 shrink-0" aria-hidden="true" />
              <span>
                {overflowStatuses.length > 0
                  ? `+${overflowStatuses.length}`
                  : tr(
                      `${activeState.widgets.length} 面板`,
                      `${activeState.widgets.length} widgets`,
                    )}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" side="top" className="w-80 space-y-2.5 p-3 text-ui-sm">
            <div className="flex items-center justify-between text-xs font-medium text-foreground-subtle">
              <span>{tr("Pi 扩展状态", "Pi Extension Status")}</span>
              {widgetLineCount > 0 ? (
                <span className="text-[11px] text-foreground-subtlest">
                  {tr(
                    `${activeState.widgets.length} 个组件`,
                    `${activeState.widgets.length} widgets`,
                  )}
                </span>
              ) : null}
            </div>
            {activeState.statuses.length > 0 ? (
              <div className="space-y-1">
                {activeState.statuses.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex items-start justify-between gap-2 rounded-md bg-secondary/45 px-2 py-1 text-xs"
                  >
                    <span className="shrink-0 font-mono text-[11px] text-foreground-subtlest">
                      {entry.key}
                    </span>
                    <span className="min-w-0 break-words text-right text-foreground">
                      {entry.text}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            {activeState.widgets.length > 0 ? (
              <div className="space-y-2 border-t border-border/60 pt-2">
                {activeState.widgets.map((widget) => (
                  <div key={widget.key} className="space-y-1">
                    <div className="font-mono text-[11px] font-medium text-foreground-subtlest">
                      {widget.key}
                    </div>
                    <div className="max-h-36 overflow-auto rounded-md bg-secondary/40 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-foreground">
                      {widget.lines.map((line, idx) => (
                        <div key={idx} className="whitespace-pre-wrap break-words">
                          {line}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
});

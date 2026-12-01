import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PiBtwResult } from "@zcode/shared/pi-config";
import type { ConversationRow } from "@zcode/shared/zcode-protocol-v4";
import {
  ArrowUpRight,
  Check,
  Copy,
  CornerDownLeft,
  LoaderCircle,
  MessageSquareQuote,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MessageResponse } from "@/components/ai-elements/message.js";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { toast } from "@/components/ui/toast.js";
import { useOptionalServices } from "@/hooks/useServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { PiBtwPopoverProps } from "./contract.js";

interface SideChatTurn {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
  readonly status: PiBtwResult["status"];
  readonly error?: string | undefined;
  readonly durationMs: number;
  readonly createdAt: number;
  readonly usedMainContext: boolean;
}

const MAX_CACHED_SESSIONS = 24;
const MAX_TURNS_PER_SESSION = 20;
const MAX_MAIN_DIGEST_ENTRIES = 6;
const MAX_MAIN_ENTRY_CHARS = 420;
const MAX_MAIN_DIGEST_CHARS = 2600;
const MAX_SIDE_HISTORY_TURNS = 6;
const MAX_SIDE_HISTORY_CHARS = 2400;

/**
 * 按会话键缓存侧边小聊历史，关闭面板后再次打开不会丢失多轮上下文；
 * 使用 FIFO/LRU 上限控制内存，仅保存当前窗口会话内的临时侧边对话。
 */
const sideChatHistoryBySession = new Map<string, readonly SideChatTurn[]>();

function buildSideChatSessionKey(workspacePath: string, sessionId?: string | null): string {
  return `${workspacePath}\0${sessionId?.trim() || "__draft__"}`;
}

function readSideChatHistory(sessionKey: string): readonly SideChatTurn[] {
  return sideChatHistoryBySession.get(sessionKey) ?? [];
}

function writeSideChatHistory(sessionKey: string, turns: readonly SideChatTurn[]): void {
  sideChatHistoryBySession.delete(sessionKey);
  if (turns.length === 0) {
    return;
  }
  const bounded = turns.slice(-MAX_TURNS_PER_SESSION);
  sideChatHistoryBySession.set(sessionKey, bounded);
  while (sideChatHistoryBySession.size > MAX_CACHED_SESSIONS) {
    const oldestKey = sideChatHistoryBySession.keys().next().value;
    if (oldestKey === undefined) break;
    sideChatHistoryBySession.delete(oldestKey);
  }
}

function truncateCompact(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

interface MainContextDigest {
  readonly text: string;
  readonly messageCount: number;
  readonly turnCount: number;
}

/**
 * 从主对话可见行中提取紧凑摘要（最近若干轮用户提问与助手答复），
 * 过滤大段工具输出，避免冷启动的 `/btw` 进程对主对话一无所知或超出上下文预算。
 */
function buildMainConversationDigest(
  rows: readonly ConversationRow[] | undefined,
): MainContextDigest {
  if (!rows || rows.length === 0) {
    return { text: "", messageCount: 0, turnCount: 0 };
  }

  const entries: Array<{ role: "User" | "Assistant"; turnId: string; text: string }> = [];
  for (const row of rows) {
    if (row.kind === "userInput") {
      const text = row.text.trim();
      if (!text) continue;
      entries.push({ role: "User", turnId: row.turnId, text });
    } else if (row.kind === "assistantText") {
      const text = row.text.trim();
      if (!text) continue;
      const last = entries[entries.length - 1];
      if (last && last.role === "Assistant" && last.turnId === row.turnId) {
        last.text = `${last.text}\n${text}`;
      } else {
        entries.push({ role: "Assistant", turnId: row.turnId, text });
      }
    }
  }

  if (entries.length === 0) {
    return { text: "", messageCount: 0, turnCount: 0 };
  }

  const recent = entries.slice(-MAX_MAIN_DIGEST_ENTRIES);
  const formattedParts: string[] = [];
  let totalChars = 0;
  const turnIds = new Set<string>();

  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const entry = recent[i];
    if (!entry) continue;
    const line = `[${entry.role}] ${truncateCompact(entry.text, MAX_MAIN_ENTRY_CHARS)}`;
    if (totalChars + line.length > MAX_MAIN_DIGEST_CHARS && formattedParts.length > 0) {
      break;
    }
    formattedParts.unshift(line);
    turnIds.add(entry.turnId);
    totalChars += line.length + 1;
  }

  return {
    text: formattedParts.join("\n"),
    messageCount: formattedParts.length,
    turnCount: turnIds.size,
  };
}

function buildSideChatHistoryBlock(turns: readonly SideChatTurn[]): string {
  const validTurns = turns.filter(
    (turn) => turn.status === "completed" && turn.answer.trim().length > 0,
  );
  if (validTurns.length === 0) return "";
  const recent = validTurns.slice(-MAX_SIDE_HISTORY_TURNS);
  const blocks: string[] = [];
  let totalChars = 0;

  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const turn = recent[i];
    if (!turn) continue;
    const block = `Q: ${truncateCompact(turn.question, 320)}\nA: ${truncateCompact(turn.answer, 520)}`;
    if (totalChars + block.length > MAX_SIDE_HISTORY_CHARS && blocks.length > 0) {
      break;
    }
    blocks.unshift(block);
    totalChars += block.length + 2;
  }

  return blocks.join("\n\n");
}

function composeSideChatPrompt(params: {
  question: string;
  mainContextDigest: string;
  includeMainContext: boolean;
  priorTurns: readonly SideChatTurn[];
}): string {
  const mainBlock = params.includeMainContext ? params.mainContextDigest.trim() : "";
  const sideBlock = buildSideChatHistoryBlock(params.priorTurns);

  if (!mainBlock && !sideBlock) {
    return params.question;
  }

  const sections: string[] = [
    "Answer the user's side question concisely and directly using the provided conversation context.",
  ];
  if (mainBlock) {
    sections.push(`<main_conversation_context>\n${mainBlock}\n</main_conversation_context>`);
  }
  if (sideBlock) {
    sections.push(`<side_chat_history>\n${sideBlock}\n</side_chat_history>`);
  }
  sections.push(`<question>\n${params.question}\n</question>`);
  return sections.join("\n\n");
}

function formatSideChatPromotionSummary(turns: readonly SideChatTurn[], isZh: boolean): string {
  const heading = isZh
    ? "以下是我刚才在侧边小聊中讨论的内容，请基于这些结论继续推进："
    : "Here is a summary from my side chat — please continue from these notes:";
  const body = turns
    .slice(-6)
    .map((turn, index) => {
      const answerText =
        turn.status === "completed" && turn.answer.trim()
          ? turn.answer.trim()
          : isZh
            ? "（暂无有效回复）"
            : "(No reply)";
      return `### ${isZh ? `问题 ${index + 1}` : `Question ${index + 1}`}\n${turn.question}\n\n${answerText}`;
    })
    .join("\n\n---\n\n");
  return `${heading}\n\n${body}`;
}

export function PiBtwPopover({
  open,
  workspacePath,
  sessionId,
  initialQuestion,
  conversationRows,
  onClose,
  onInsertToComposer,
  onPromoteToSession,
  onForked,
}: PiBtwPopoverProps) {
  const services = useOptionalServices();
  const piService = services?.piConfigService;
  const { locale } = useZCodeIntl();
  const isZh = locale.toLowerCase().startsWith("zh");
  const tr = useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);

  const sessionKey = buildSideChatSessionKey(workspacePath, sessionId);
  const [question, setQuestion] = useState(initialQuestion ?? "");
  const [turns, setTurns] = useState<readonly SideChatTurn[]>(() =>
    readSideChatHistory(sessionKey),
  );
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [includeMainContext, setIncludeMainContext] = useState(true);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [promoting, setPromoting] = useState(false);

  const running = pendingQuestion !== null;
  const sessionKeyRef = useRef(sessionKey);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const threadScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const mainContextDigest = useMemo(
    () => buildMainConversationDigest(conversationRows),
    [conversationRows],
  );
  const mainContextDigestRef = useRef(mainContextDigest);
  mainContextDigestRef.current = mainContextDigest;
  const includeMainContextRef = useRef(includeMainContext);
  includeMainContextRef.current = includeMainContext;

  // 切换工作区或会话时切换对应侧边小聊历史，并清掉前一个会话的过渡状态。
  useEffect(() => {
    sessionKeyRef.current = sessionKey;
    setTurns(readSideChatHistory(sessionKey));
    setPendingQuestion(null);
    setCopiedTurnId(null);
  }, [sessionKey]);

  const runQuestion = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed || !piService) return;

      const targetSessionKey = sessionKeyRef.current;
      const priorTurns = turnsRef.current;
      const useContext = includeMainContextRef.current;
      const digestText = mainContextDigestRef.current.text;
      const composedPrompt = composeSideChatPrompt({
        question: trimmed,
        mainContextDigest: digestText,
        includeMainContext: useContext,
        priorTurns,
      });

      setPendingQuestion(trimmed);
      setQuestion("");
      const startedAt = Date.now();

      try {
        const res = await piService.runSessionAction({
          op: "btw",
          request: {
            workspacePath,
            ...(sessionId ? { sessionId } : {}),
            question: composedPrompt,
          },
        });
        if (res.op === "btw") {
          const nextTurn: SideChatTurn = {
            id: res.result.id || `btw-${Date.now()}`,
            question: trimmed,
            answer: res.result.answer,
            status: res.result.status,
            error: res.result.error,
            durationMs: res.result.durationMs,
            createdAt: res.result.createdAt,
            usedMainContext: useContext && digestText.length > 0,
          };
          const updatedTurns = [...readSideChatHistory(targetSessionKey), nextTurn].slice(
            -MAX_TURNS_PER_SESSION,
          );
          writeSideChatHistory(targetSessionKey, updatedTurns);
          if (sessionKeyRef.current === targetSessionKey) {
            setTurns(updatedTurns);
          }
        }
      } catch (err) {
        const errorTurn: SideChatTurn = {
          id: `err-${Date.now()}`,
          question: trimmed,
          answer: "",
          status: "error",
          error: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - startedAt,
          createdAt: Date.now(),
          usedMainContext: useContext && digestText.length > 0,
        };
        const updatedTurns = [...readSideChatHistory(targetSessionKey), errorTurn].slice(
          -MAX_TURNS_PER_SESSION,
        );
        writeSideChatHistory(targetSessionKey, updatedTurns);
        if (sessionKeyRef.current === targetSessionKey) {
          setTurns(updatedTurns);
        }
      } finally {
        if (sessionKeyRef.current === targetSessionKey) {
          setPendingQuestion(null);
        }
      }
    },
    [piService, sessionId, workspacePath],
  );

  const runQuestionRef = useRef(runQuestion);
  runQuestionRef.current = runQuestion;
  const lastAutoRunQuestionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      lastAutoRunQuestionRef.current = null;
      return;
    }
    const trimmed = initialQuestion?.trim();
    if (trimmed && lastAutoRunQuestionRef.current !== trimmed) {
      lastAutoRunQuestionRef.current = trimmed;
      void runQuestionRef.current(trimmed);
      return;
    }
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [initialQuestion, open]);

  useEffect(() => {
    if (!open) return;
    const container = threadScrollRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [open, pendingQuestion, turns.length]);

  const handleCopy = useCallback(
    async (turnId: string, answer: string) => {
      if (!answer.trim()) return;
      try {
        await navigator.clipboard.writeText(answer);
        setCopiedTurnId(turnId);
        toast(tr("已复制回答", "Answer copied"));
        setTimeout(() => {
          setCopiedTurnId((current) => (current === turnId ? null : current));
        }, 1500);
      } catch {
        toast(tr("复制失败", "Copy failed"));
      }
    },
    [tr],
  );

  const handleInsertToComposer = useCallback(
    (answer: string) => {
      const trimmed = answer.trim();
      if (!trimmed) return;
      if (onInsertToComposer) {
        onInsertToComposer(trimmed);
        toast(tr("已填入主输入框", "Inserted into main composer"));
        return;
      }
      void navigator.clipboard
        .writeText(trimmed)
        .then(() => toast(tr("已复制回答（可粘贴至输入框）", "Copied reply to clipboard")))
        .catch(() => toast(tr("复制失败", "Copy failed")));
    },
    [onInsertToComposer, tr],
  );

  const handleClearHistory = useCallback(() => {
    writeSideChatHistory(sessionKeyRef.current, []);
    setTurns([]);
    setCopiedTurnId(null);
    inputRef.current?.focus();
  }, []);

  const handlePromoteToSession = useCallback(async () => {
    if (turnsRef.current.length === 0 || promoting) return;
    const summaryText = formatSideChatPromotionSummary(turnsRef.current, isZh);
    setPromoting(true);
    try {
      if (onPromoteToSession) {
        await onPromoteToSession(summaryText);
        return;
      }
      if (sessionId && piService) {
        const res = await piService.runSessionAction({
          op: "fork",
          workspacePath,
          sessionId,
        });
        if (res.op === "fork") {
          onForked?.(res.result.sessionId);
          await navigator.clipboard.writeText(summaryText).catch(() => undefined);
          toast(
            tr(
              "已分叉为独立会话，侧边讨论摘要已复制到剪贴板",
              "Forked into standalone session; side chat summary copied",
            ),
          );
          onClose();
          return;
        }
      }
      if (onInsertToComposer) {
        onInsertToComposer(summaryText);
        toast(
          tr("已将侧边讨论填入主输入框以开始新对话", "Inserted side chat summary into composer"),
        );
        onClose();
        return;
      }
      await navigator.clipboard.writeText(summaryText);
      toast(tr("已复制侧边讨论摘要", "Copied side chat summary"));
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setPromoting(false);
    }
  }, [
    isZh,
    onClose,
    onForked,
    onInsertToComposer,
    onPromoteToSession,
    piService,
    promoting,
    sessionId,
    tr,
    workspacePath,
  ]);

  if (!open) return null;

  const hasMainContext = mainContextDigest.messageCount > 0;
  const hasHistory = turns.length > 0;

  return (
    <div
      data-testid="pi-btw-popover"
      className="mx-auto mb-2 w-full max-w-2xl rounded-xl border border-popover-border bg-popover p-3.5 shadow-lg"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-ui-sm font-medium text-foreground">
          <MessageSquareQuote className="size-4 shrink-0 text-foreground-subtle" />
          <span className="truncate">{tr("/btw 侧边小聊", "/btw Side Chat")}</span>
          <span className="rounded-md bg-surface px-1.5 py-0.5 text-ui-xs font-normal text-foreground-subtle">
            {tr("不写入主会话", "Ephemeral")}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {hasHistory ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 gap-1 px-2 text-ui-xs text-foreground-subtle hover:text-foreground"
                disabled={running || promoting}
                onClick={() => void handlePromoteToSession()}
                data-testid="pi-btw-promote"
              >
                {promoting ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <ArrowUpRight className="size-3.5" />
                )}
                {tr("转为独立会话", "Promote to session")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 gap-1 px-2 text-ui-xs text-foreground-subtle hover:text-foreground"
                disabled={running}
                onClick={handleClearHistory}
                data-testid="pi-btw-clear"
              >
                <Trash2 className="size-3.5" />
                {tr("清空", "Clear")}
              </Button>
            </>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tr("关闭侧边小聊", "Close side chat")}
            onClick={onClose}
            data-testid="pi-btw-close"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface/60 px-2.5 py-1.5">
        <button
          type="button"
          role="switch"
          aria-checked={includeMainContext}
          onClick={() => setIncludeMainContext((prev) => !prev)}
          data-testid="pi-btw-context-toggle"
          className="inline-flex items-center gap-2 text-left text-ui-xs text-foreground transition-colors hover:text-foreground"
        >
          <span
            className={cn(
              "inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors",
              includeMainContext ? "bg-brand" : "bg-border",
            )}
          >
            <span
              className={cn(
                "size-3 rounded-full bg-background shadow-xs transition-transform",
                includeMainContext ? "translate-x-3" : "translate-x-0",
              )}
            />
          </span>
          <Sparkles className="size-3.5 shrink-0 text-foreground-subtle" />
          <span className="font-medium">{tr("携带主对话上下文", "Include main context")}</span>
        </button>
        <span className="text-ui-xs text-foreground-subtle">
          {includeMainContext
            ? hasMainContext
              ? tr(
                  `已同步最近 ${mainContextDigest.turnCount} 轮`,
                  `Synced last ${mainContextDigest.turnCount} ${mainContextDigest.turnCount === 1 ? "turn" : "turns"}`,
                )
              : tr("当前主对话为空", "No main thread messages yet")
            : tr("仅基于侧边对话回答", "Side chat only")}
        </span>
      </div>

      {hasHistory || running ? (
        <div
          ref={threadScrollRef}
          data-testid="pi-btw-result"
          className="mb-2.5 max-h-72 space-y-2.5 overflow-y-auto pr-0.5"
        >
          {turns.map((turn, index) => {
            const isLatest = index === turns.length - 1;
            return (
              <div
                key={turn.id}
                className="rounded-lg border border-border bg-surface p-2.5"
                data-testid={isLatest ? "pi-btw-latest-turn" : undefined}
              >
                <div className="mb-2 flex items-start justify-between gap-2 border-b border-border/60 pb-1.5">
                  <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-ui-sm font-medium text-foreground">
                    {turn.question}
                  </p>
                  {turn.usedMainContext ? (
                    <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-ui-xs text-foreground-subtle">
                      {tr("含上下文", "With context")}
                    </span>
                  ) : null}
                </div>

                {turn.status !== "completed" ? (
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 flex-1 text-ui-sm text-destructive-surface-foreground">
                      {turn.error ??
                        (turn.status === "aborted"
                          ? tr("侧边小聊已中止", "Side chat aborted")
                          : tr("侧边小聊执行失败", "Side chat failed"))}
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 gap-1 px-2 text-ui-xs"
                      disabled={running || !piService}
                      onClick={() => void runQuestion(turn.question)}
                    >
                      <RotateCcw className="size-3.5" />
                      {tr("重试", "Retry")}
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="text-ui-base leading-relaxed text-foreground">
                      <MessageResponse
                        className="min-w-0 break-words text-ui-base [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                        workspacePath={workspacePath}
                      >
                        {turn.answer}
                      </MessageResponse>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-1.5 text-ui-xs text-foreground-subtle">
                      <span className="font-mono tabular-nums">
                        {(turn.durationMs / 1000).toFixed(1)}s
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-ui-xs"
                          onClick={() => void handleCopy(turn.id, turn.answer)}
                          data-testid={isLatest ? "pi-btw-copy" : undefined}
                        >
                          {copiedTurnId === turn.id ? (
                            <Check className="size-3.5" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                          {copiedTurnId === turn.id ? tr("已复制", "Copied") : tr("复制", "Copy")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-ui-xs"
                          onClick={() => handleInsertToComposer(turn.answer)}
                          data-testid={isLatest ? "pi-btw-insert" : undefined}
                        >
                          <CornerDownLeft className="size-3.5" />
                          {tr("填入主输入框", "Insert to composer")}
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })}

          {running ? (
            <div
              data-testid="pi-btw-loading"
              className="rounded-lg border border-border bg-surface p-2.5"
            >
              <p className="mb-1.5 whitespace-pre-wrap break-words text-ui-sm font-medium text-foreground">
                {pendingQuestion}
              </p>
              <div className="flex items-center gap-2 text-ui-sm text-foreground-subtle">
                <LoaderCircle className="size-3.5 animate-spin" />
                <span>
                  {includeMainContext && hasMainContext
                    ? tr("正在结合主对话上下文回答…", "Answering with main conversation context…")
                    : tr("正在思考侧边回答…", "Querying Pi side chat…")}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          value={question}
          disabled={running}
          onChange={(e) => setQuestion(e.currentTarget.value)}
          placeholder={
            hasHistory
              ? tr(
                  "继续追问…（Enter 发送，Esc 关闭）",
                  "Ask a follow-up… (Enter to send, Esc to close)",
                )
              : tr(
                  "针对当前对话随时侧边提问，不污染主线历史…",
                  "Ask a quick side question without interrupting the main thread…",
                )
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && question.trim()) {
              e.preventDefault();
              void runQuestion(question);
            } else if (e.key === "Escape") {
              onClose();
            }
          }}
          data-testid="pi-btw-input"
        />
        <Button
          type="button"
          size="sm"
          disabled={running || !question.trim() || !piService}
          onClick={() => void runQuestion(question)}
          data-testid="pi-btw-send"
        >
          {running ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <Send className="size-3.5" />
          )}
          {tr("提问", "Ask")}
        </Button>
      </div>
    </div>
  );
}

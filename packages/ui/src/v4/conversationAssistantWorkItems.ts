import { isSessionToolName } from "@/ToolCallBlocks/session/contract.js";
import type { IntlInstance } from "@/i18n/IntlProvider.js";
import * as workflowToolNames from "@/lib/workflowToolNames.js";
import { isZCodeCuaToolName } from "@/lib/cuaPermissionAction.js";
import { joinFilePath } from "@/lib/path.js";
import { readRawToolCallFileSummaries } from "@/ToolCallBlocks/fileSummaries.js";
import { resolveToolCallIdentity } from "@/lib/toolIdentity.js";
import type { ConversationRow, SubagentRow, ToolCallRow } from "@zcode/shared/zcode-protocol-v4";
import { isShellToolCallAwaitingCommand } from "@/lib/exploreToolCall.js";
import {
  isConversationReasoningRowVisible,
  type ConversationReasoningVisibility,
} from "@/v4/conversationRowContext.js";
import type { AssistantWorkRow } from "@/v4/conversationTurnRenderUnits.js";
import { toolCallRowToLegacyNode } from "@/v4/toolCallRowAdapter.js";

export type ConversationAssistantWorkRenderItem =
  | { kind: "row"; key: string; row: AssistantWorkRow }
  | { kind: "agentToolCall"; key: string; row: ToolCallRow; subagentRow: SubagentRow };

const SUBAGENT_TOOL_NAMES = new Set(["Agent", "Task", "subagent"]);
const isToolCallRow = (row: AssistantWorkRow): row is ToolCallRow => row.kind === "toolCall";
const isAgentToolCallRow = (row: AssistantWorkRow): row is ToolCallRow =>
  isToolCallRow(row) && SUBAGENT_TOOL_NAMES.has(row.toolName);

function shouldDeferUnclassifiedShellToolCall(row: AssistantWorkRow): boolean {
  if (!isToolCallRow(row) || (row.status !== "inputStreaming" && row.status !== "running")) {
    return false;
  }
  const legacyNode = toolCallRowToLegacyNode(row);
  return isShellToolCallAwaitingCommand({
    kind: legacyNode.toolCall.kind,
    input: legacyNode.toolCall.input,
  });
}

/**
 * Agent 工具行 ↔ subagent 行必须按 parentToolCallId 精确配对。
 *
 * 同一轮并发 Agent 工具的 tool call 行按模型输出顺序出现，但 SubagentSpawned
 * 事件按异步调度顺序到达；旧 FIFO 会把一个 Agent 的标题与另一个 childSessionId 拼在一起。
 * 仅对缺少新字段的历史数据保留“同 turn 唯一剩余一对”的无歧义兼容。
 */
function pairSubagentRows(rows: readonly AssistantWorkRow[]): {
  subagentByAgentToolRowId: Map<number, SubagentRow>;
  claimedSubagentRowIds: Set<number>;
} {
  const subagentByAgentToolRowId = new Map<number, SubagentRow>();
  const claimedSubagentRowIds = new Set<number>();
  const agentToolByTurnAndCallId = new Map<string, ToolCallRow>();
  const agentToolRows: ToolCallRow[] = [];
  const subagentRows: SubagentRow[] = [];
  const legacySubagentRows: SubagentRow[] = [];

  for (const row of rows) {
    if (isAgentToolCallRow(row)) {
      agentToolRows.push(row);
      agentToolByTurnAndCallId.set(`${row.turnId}\0${row.toolCallId}`, row);
    } else if (row.kind === "subagent") {
      subagentRows.push(row);
    }
  }
  for (const row of subagentRows) {
    if (!row.parentToolCallId) {
      legacySubagentRows.push(row);
      continue;
    }
    const host = agentToolByTurnAndCallId.get(`${row.turnId}\0${row.parentToolCallId}`);
    if (host && host.turnId === row.turnId && !subagentByAgentToolRowId.has(host.rowId)) {
      subagentByAgentToolRowId.set(host.rowId, row);
      claimedSubagentRowIds.add(row.rowId);
    }
  }

  const remainingAgentToolsByTurn = new Map<string, ToolCallRow[]>();
  for (const row of agentToolRows) {
    if (subagentByAgentToolRowId.has(row.rowId)) continue;
    const turnRows = remainingAgentToolsByTurn.get(row.turnId);
    if (turnRows) {
      turnRows.push(row);
    } else {
      remainingAgentToolsByTurn.set(row.turnId, [row]);
    }
  }
  const legacySubagentsByTurn = new Map<string, SubagentRow[]>();
  for (const row of legacySubagentRows) {
    const turnRows = legacySubagentsByTurn.get(row.turnId);
    if (turnRows) {
      turnRows.push(row);
    } else {
      legacySubagentsByTurn.set(row.turnId, [row]);
    }
  }
  for (const [turnId, subagentRows] of legacySubagentsByTurn) {
    const toolRows = remainingAgentToolsByTurn.get(turnId);
    if (toolRows?.length !== 1 || subagentRows.length !== 1) continue;
    const host = toolRows[0];
    const subagent = subagentRows[0];
    if (!host || !subagent) continue;
    subagentByAgentToolRowId.set(host.rowId, subagent);
    claimedSubagentRowIds.add(subagent.rowId);
  }

  return { subagentByAgentToolRowId, claimedSubagentRowIds };
}

export function buildAssistantWorkRenderItems(
  rows: readonly AssistantWorkRow[],
  reasoningVisibility: ConversationReasoningVisibility & { messageStreamShowTodos?: boolean },
): ConversationAssistantWorkRenderItem[] {
  const visibleRows = rows.filter(
    (row) =>
      (row.kind !== "reasoning" ||
        ((row.state !== "streaming" || row.text.length > 0) &&
          isConversationReasoningRowVisible(row.rowId, reasoningVisibility))) &&
      (row.kind !== "toolCall" ||
        reasoningVisibility.messageStreamShowTodos === true ||
        resolveToolCallIdentity(toolCallRowToLegacyNode(row).toolCall).family !== "todo") &&
      !shouldDeferUnclassifiedShellToolCall(row),
  );
  const { subagentByAgentToolRowId, claimedSubagentRowIds } = pairSubagentRows(visibleRows);
  const items: ConversationAssistantWorkRenderItem[] = [];
  for (const row of visibleRows) {
    if (row.kind === "subagent" && claimedSubagentRowIds.has(row.rowId)) continue;
    const subagentRow = isToolCallRow(row) ? subagentByAgentToolRowId.get(row.rowId) : undefined;
    if (isToolCallRow(row) && subagentRow) {
      items.push({ kind: "agentToolCall", key: `agent:${row.rowId}`, row, subagentRow });
    } else {
      items.push({ kind: "row", key: `row:${row.rowId}`, row });
    }
  }
  return items;
}

export function getAssistantSummaryToolCategory(
  row: AssistantWorkRow,
): "explore" | "run" | "change" | "session" | null {
  if (row.kind !== "toolCall" || row.status === "pendingApproval") return null;
  const tool = toolCallRowToLegacyNode(row).toolCall;
  // 复用专用 renderer 的名字判定，避免 snake_case workflow 被通用 list/search 归类吞掉。
  if (Object.values(workflowToolNames).some((matches) => matches(tool))) return null;
  // 会话工具保留独立类别以维持代表图标优先级，统计时按调用次数合入执行数量。
  if (isSessionToolName(tool.toolName ?? tool.kind)) return "session";
  const family = resolveToolCallIdentity(tool).family;
  if (["file-read", "search", "web-fetch", "explore"].includes(family)) return "explore";
  if (
    family === "shell" ||
    family === "node-repl" ||
    [tool.toolName, tool.kind].some(isZCodeCuaToolName)
  )
    return "run";
  if (family === "file-write") return "change";
  if (SUBAGENT_TOOL_NAMES.has(row.toolName)) return null;
  // MCP 与 Pi 自定义扩展工具统一归入执行类，避免连续工具流被打断成孤立平铺行。
  return "run";
}

/** 正文、Workflow、Subagent 与未归类工具是边界；不重新拼接真实工具关系。 */
export function groupConsecutiveAssistantSummaries(
  items: readonly ConversationAssistantWorkRenderItem[],
) {
  const groups: { key: string; items: ConversationAssistantWorkRenderItem[] }[] = [];
  let current: (typeof groups)[number] | undefined;
  for (const item of items) {
    const summary =
      item.kind !== "agentToolCall" &&
      (item.row.kind === "reasoning" || getAssistantSummaryToolCategory(item.row) !== null);
    if (!summary) {
      groups.push({ key: item.key, items: [item] });
      current = undefined;
      continue;
    }
    if (!current) {
      current = { key: item.key, items: [] };
      groups.push(current);
    }
    current.items.push(item);
  }
  return groups;
}

// 工具行不可变；过去只缓存路径，文件列表仍在每次渲染重建 diff。两处共用完整摘要缓存。
const fileSummariesByRow = new WeakMap<
  ToolCallRow,
  ReturnType<typeof readRawToolCallFileSummaries>
>();
function fileSummaries(row: ToolCallRow) {
  const cached = fileSummariesByRow.get(row);
  if (cached) return cached;
  const tool = toolCallRowToLegacyNode(row).toolCall;
  const summaries = readRawToolCallFileSummaries(tool.raw, tool);
  fileSummariesByRow.set(row, summaries);
  return summaries;
}
function changedPaths(row: ToolCallRow): readonly string[] {
  // filePath 是目录展示字段；计数使用包含文件名的原始完整 path。
  return fileSummaries(row)
    .map((file) => file.path)
    .filter(Boolean);
}

// 路径别名曾被当作不同文件；计数和列表必须共用词法去重键，不依赖宿主文件系统。
function summaryFilePath(path: string, workspacePath?: string): string {
  const joined = (workspacePath ? joinFilePath(workspacePath, path) : path).replace(/\\/g, "/");
  const root = joined.startsWith("//")
    ? (joined.match(/^\/\/[^/]+\/[^/]+/)?.[0] ?? "//")
    : (joined.match(/^[A-Za-z]:\//)?.[0] ?? (joined.startsWith("/") ? "/" : ""));
  const parts: string[] = [];
  for (const part of joined.slice(root.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length && parts.at(-1) !== "..") parts.pop();
    else if (part !== ".." || !root) parts.push(part);
  }
  return root + (root && !root.endsWith("/") && parts.length ? "/" : "") + parts.join("/");
}

export function formatAssistantSummaryStatistics(
  items: readonly ConversationAssistantWorkRenderItem[],
  intl: IntlInstance,
  workspacePath?: string,
  completed = false,
): string {
  let explore = 0,
    run = 0,
    unresolved = 0;
  const files = new Set<string>();
  for (const item of items) {
    const category =
      item.kind === "agentToolCall" ? null : getAssistantSummaryToolCategory(item.row);
    if (category === "explore") explore++;
    // 统计工具调用，不统计返回的目标数；同一会话的多次操作也分别计数。
    if (category === "run" || category === "session") run++;
    if (category === "change" && item.row.kind === "toolCall") {
      const paths = changedPaths(item.row);
      if (!paths.length) unresolved++;
      for (const path of paths) files.add(summaryFilePath(path, workspacePath));
    }
  }
  const parts = (
    [
      ["explore", explore],
      ["run", run],
      ["change", files.size],
      ["unresolved", unresolved],
    ] as const
  )
    .filter(([, count]) => count > 0)
    .map(([category, count]) =>
      // 项目 intl 只替换占位符，不解析 ICU；复用 one/other 键，避免把模板原文显示给用户。
      intl.formatMessage(
        {
          id: `chat.summaryGroup.${category}.${completed ? "completed." : ""}${count === 1 ? "one" : "other"}`,
        },
        { count },
      ),
    );
  return (
    parts.join(intl.formatMessage({ id: "chat.summaryGroup.separator" })) ||
    intl.formatMessage({ id: "chat.summaryGroup.reasoning" })
  );
}

/** 整轮可见尾项决定可追加的组；不能把 history/正文的展示拆分当成独立生命周期。 */
export function getAssistantSummaryTailRowId(
  rows: readonly ConversationRow[],
  visibility: ConversationReasoningVisibility & { messageStreamShowTodos?: boolean },
): number | undefined {
  if (rows.at(-1)?.kind === "userInput") return undefined;
  const workRows = rows.filter(
    (row): row is AssistantWorkRow => row.kind !== "turnHeader" && row.kind !== "userInput",
  );
  return buildAssistantWorkRenderItems(workRows, visibility).at(-1)?.row.rowId;
}

/** 活动摘要与结构闭合分别派生，不能把暂时没有活动项误判为闭合。 */
export function getActiveAssistantSummaryItem(
  items: readonly ConversationAssistantWorkRenderItem[],
) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    const row = item.row;
    if (
      row.kind === "reasoning"
        ? row.state === "streaming"
        : row.kind === "toolCall" && (row.status === "inputStreaming" || row.status === "running")
    )
      return item;
  }
  return undefined;
}

/** 只为统计选择代表图标，不改变工具顺序或活动摘要的图标。 */
export function getAssistantSummaryIconItem(items: readonly ConversationAssistantWorkRenderItem[]) {
  let selected: ConversationAssistantWorkRenderItem | undefined;
  let selectedPriority = Infinity;
  for (const item of items) {
    const category = getAssistantSummaryToolCategory(item.row);
    if (!category || item.row.kind !== "toolCall") continue;
    const tool = toolCallRowToLegacyNode(item.row).toolCall;
    const priority = [tool.toolName, tool.kind].some(isZCodeCuaToolName)
      ? 0
      : resolveToolCallIdentity(tool).family === "node-repl"
        ? 1
        : category === "change"
          ? 2
          : category === "run"
            ? 3
            : 4;
    if (priority < selectedPriority) {
      selected = item;
      selectedPriority = priority;
    }
  }
  return selected;
}

/** 仅 Change 的计数可展示文件；思考不计数，混合工具保留原统计。 */
export function getAssistantSummaryChangeFiles(
  items: readonly ConversationAssistantWorkRenderItem[],
  workspacePath?: string,
) {
  const files = new Map<string, ReturnType<typeof readRawToolCallFileSummaries>[number]>();
  let unresolved = 0;
  for (const item of items) {
    const category = getAssistantSummaryToolCategory(item.row);
    if (category && category !== "change") return undefined;
    if (category !== "change" || item.row.kind !== "toolCall") continue;
    const summaries = fileSummaries(item.row);
    if (!summaries.length) unresolved++;
    for (const file of summaries) {
      const path = summaryFilePath(file.path, workspacePath);
      if (!files.has(path)) files.set(path, { ...file, path });
    }
  }
  return files.size ? { files: [...files.values()], unresolved } : undefined;
}

export const DEFAULT_VISIBLE_PROCESS_WINDOW_ITEMS = 40;

export interface WorkProcessSummary {
  readonly stepCount: number;
  readonly activeLabel: string | null;
  readonly readCount: number;
  readonly editCount: number;
  readonly runCount: number;
  readonly errorCount: number;
}

export interface SummarizeWorkProcessOptions {
  /** 外置尾部正文正在流式/收尾输出（已提升出 assistantHistoryRows）时同步告知过程头。 */
  readonly isDraftingResponse?: boolean;
}

/** 只有包含工具调用、思考过程或子代理的工作段才进入定高过程窗，纯文本问答保持裸流展示。 */
export function hasWorkProcessActivity(rows: readonly AssistantWorkRow[]): boolean {
  return rows.some(
    (row) => row.kind === "toolCall" || row.kind === "reasoning" || row.kind === "subagent",
  );
}

function truncateProcessText(text: string, maxLength = 56): string {
  const singleLine = text.replace(/\s+/gu, " ").trim();
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, maxLength - 1).trimEnd()}…`;
}

function readToolTargetLabel(row: ToolCallRow): string | null {
  const input = toolCallRowToLegacyNode(row).toolCall.input;
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    for (const key of [
      "description",
      "command",
      "cmd",
      "file_path",
      "filePath",
      "path",
      "pattern",
      "query",
      "url",
      "question",
      "title",
    ]) {
      const value = record[key];
      if (typeof value === "string" && value.trim().length > 0) {
        const trimmed = value.trim();
        if (key === "file_path" || key === "filePath" || key === "path") {
          const base = trimmed.split(/[\\/]/u).filter(Boolean).at(-1);
          return truncateProcessText(base || trimmed);
        }
        return truncateProcessText(trimmed);
      }
    }
  }
  return row.toolName.trim() ? truncateProcessText(row.toolName) : null;
}

function formatActiveToolProcessLabel(row: ToolCallRow, isZh: boolean): string {
  const tool = toolCallRowToLegacyNode(row).toolCall;
  const family = resolveToolCallIdentity(tool).family;
  const target = readToolTargetLabel(row);
  const verb =
    family === "file-read"
      ? isZh
        ? "正在读取"
        : "Reading"
      : family === "file-write"
        ? isZh
          ? "正在编辑"
          : "Editing"
        : family === "search" || family === "explore" || family === "web-fetch"
          ? isZh
            ? "正在搜索"
            : "Searching"
          : family === "shell" || family === "node-repl"
            ? isZh
              ? "正在运行"
              : "Running"
            : isZh
              ? "正在调用"
              : "Calling";
  return target ? `${verb} ${target}` : verb;
}

/** 汇总单轮工作过程步数、工具分类计数、失败数与当前活动步骤标题，供定高过程窗顶部状态栏展示。 */
export function summarizeWorkProcess(
  rows: readonly AssistantWorkRow[],
  locale = "zh-CN",
  options?: SummarizeWorkProcessOptions,
): WorkProcessSummary {
  const isZh = locale.toLowerCase().startsWith("zh");
  let toolAndSubagentCount = 0;
  let reasoningCount = 0;
  let readCount = 0;
  let editCount = 0;
  let runCount = 0;
  let errorCount = 0;
  let activeRow: AssistantWorkRow | undefined;
  let lastToolOrReasoning: AssistantWorkRow | undefined;

  for (const row of rows) {
    if (row.kind === "toolCall") {
      toolAndSubagentCount += 1;
      lastToolOrReasoning = row;
      const category = getAssistantSummaryToolCategory(row);
      if (category === "explore") readCount += 1;
      else if (category === "change") editCount += 1;
      else if (category === "run" || category === "session") runCount += 1;
      if (row.status === "error") {
        errorCount += 1;
      }
      if (row.status === "running" || row.status === "inputStreaming") {
        activeRow = row;
      }
    } else if (row.kind === "subagent") {
      toolAndSubagentCount += 1;
      lastToolOrReasoning = row;
      if (row.status === "failed") {
        errorCount += 1;
      }
      if (row.status === "running") {
        activeRow = row;
      }
    } else if (row.kind === "reasoning") {
      reasoningCount += 1;
      lastToolOrReasoning = row;
      if (row.state === "streaming") {
        activeRow = row;
      }
    } else if (row.kind === "assistantText" && row.state === "streaming") {
      // Bugfix：此前循环未将流式 assistantText 标为 activeRow，导致思考/工具完成后开始输出正文时
      // targetRow 仍回退到 lastToolOrReasoning，过程头误留在「正在思考」；同时正文不计入 stepCount。
      activeRow = row;
    }
  }

  const stepCount = toolAndSubagentCount > 0 ? toolAndSubagentCount : reasoningCount;
  const targetRow =
    activeRow ?? (options?.isDraftingResponse ? undefined : (lastToolOrReasoning ?? rows.at(-1)));
  let activeLabel: string | null = null;
  if (targetRow) {
    if (targetRow.kind === "toolCall") {
      activeLabel = formatActiveToolProcessLabel(targetRow, isZh);
    } else if (targetRow.kind === "reasoning") {
      activeLabel = isZh ? "正在思考" : "Thinking";
    } else if (targetRow.kind === "subagent") {
      activeLabel = isZh ? "正在执行子任务" : "Running subagent";
    } else if (targetRow.kind === "assistantText") {
      activeLabel = isZh ? "正在整理回复" : "Drafting response";
    }
  } else if (options?.isDraftingResponse) {
    activeLabel = isZh ? "正在整理回复" : "Drafting response";
  }
  return { stepCount, activeLabel, readCount, editCount, runCount, errorCount };
}

/** 长任务窗口切片：默认仅渲染尾部最近 N 条，避免 50~100+ 步长任务把 DOM 撑爆。 */
export function sliceVisibleProcessItems<T>(
  items: readonly T[],
  showAll: boolean,
  maxVisible = DEFAULT_VISIBLE_PROCESS_WINDOW_ITEMS,
): { readonly visibleItems: readonly T[]; readonly hiddenCount: number } {
  if (showAll || items.length <= maxVisible) {
    return { visibleItems: items, hiddenCount: 0 };
  }
  return {
    visibleItems: items.slice(-maxVisible),
    hiddenCount: items.length - maxVisible,
  };
}

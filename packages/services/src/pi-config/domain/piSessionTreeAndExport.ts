/**
 * Pi v3 `.jsonl` 会话分支树构建、安全就地回退（rewindTo）、分叉（fork）与离线 HTML 导出（纯 domain 层，0 IO）。
 */
import type { PiSessionTreeNode, PiSessionTreeSnapshot } from "@zcode/shared/pi-config";
import { redactPiDiagnosticSecrets } from "#src/pi-runtime/index.js";
import { isPlainRecord } from "./piConfigHelpers.js";

interface RawJsonlLine {
  readonly text: string;
  readonly parsed: Record<string, unknown> | null;
  readonly id: string | null;
  readonly parentId: string | null;
  readonly type: string;
}

function parseRawJsonlLines(rawContent: string): {
  headerLine: string | null;
  headerObj: Record<string, unknown> | null;
  lines: RawJsonlLine[];
} {
  let headerLine: string | null = null;
  let headerObj: Record<string, unknown> | null = null;
  const lines: RawJsonlLine[] = [];
  for (const raw of rawContent.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      lines.push({ text: line, parsed: null, id: null, parentId: null, type: "invalid" });
      continue;
    }
    if (!isPlainRecord(parsed) || typeof parsed["type"] !== "string") {
      lines.push({ text: line, parsed: null, id: null, parentId: null, type: "invalid" });
      continue;
    }
    if (parsed["type"] === "session" && headerLine === null) {
      headerLine = line;
      headerObj = parsed;
      continue;
    }
    lines.push({
      text: line,
      parsed,
      id: typeof parsed["id"] === "string" && parsed["id"].trim() !== "" ? parsed["id"] : null,
      parentId:
        typeof parsed["parentId"] === "string" && parsed["parentId"].trim() !== ""
          ? parsed["parentId"]
          : null,
      type: parsed["type"],
    });
  }
  return { headerLine, headerObj, lines };
}

function parseTs(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.trunc(value);
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return fallback;
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (!isPlainRecord(block)) continue;
    if (block["type"] === "text" && typeof block["text"] === "string") {
      parts.push(block["text"]);
    } else if (block["type"] === "toolCall" && typeof block["name"] === "string") {
      parts.push(`[Tool: ${block["name"]}]`);
    }
  }
  return parts.join(" ").trim();
}

function trimPreview(text: string, maxLen = 120): string {
  const single = text.replace(/\s+/g, " ").trim();
  if (single.length <= maxLen) return single;
  return `${single.slice(0, maxLen - 1)}…`;
}

/** 从 Pi v3 `.jsonl` 文本构建完整 DAG 分支树快照（含深度、子节点数、兄弟索引、标签与活动分支标示）。 */
export function buildPiSessionTreeSnapshot(input: {
  sessionId: string;
  sessionFile: string | null;
  rawContent: string;
}): PiSessionTreeSnapshot {
  const { lines } = parseRawJsonlLines(input.rawContent);
  const byId = new Map<string, RawJsonlLine>();
  const labelsByTarget = new Map<string, string>();
  let rawLeafId: string | null = null;

  for (const line of lines) {
    if (line.id) {
      byId.set(line.id, line);
      rawLeafId = line.id;
    }
    if (line.type === "label" && line.parsed && typeof line.parsed["targetId"] === "string") {
      const targetId = line.parsed["targetId"];
      const rawLabel = line.parsed["label"];
      const trimmed = typeof rawLabel === "string" ? rawLabel.trim() : "";
      if (trimmed) {
        labelsByTarget.set(targetId, trimmed);
      } else {
        labelsByTarget.delete(targetId);
      }
    }
  }

  const activeIds = new Set<string>();
  let cursor = rawLeafId;
  while (cursor && !activeIds.has(cursor)) {
    activeIds.add(cursor);
    const node = byId.get(cursor);
    if (!node) break;
    cursor = node.parentId;
  }

  interface VisibleDraftNode {
    readonly id: string;
    readonly rawParentId: string | null;
    readonly type: string;
    readonly role?: string | undefined;
    readonly preview: string;
    readonly timestamp: number;
    readonly model?: string | undefined;
    readonly canRewind: boolean;
    readonly order: number;
  }

  const visibleDrafts: VisibleDraftNode[] = [];
  const visibleById = new Map<string, VisibleDraftNode>();

  for (const line of lines) {
    if (!line.id || !line.parsed) continue;
    if (line.type === "label" || line.type === "usage") continue;
    let role: string | undefined;
    let preview = "";
    let model: string | undefined;
    let canRewind = false;

    if (line.type === "message" && isPlainRecord(line.parsed["message"])) {
      const msg = line.parsed["message"];
      role = typeof msg["role"] === "string" ? msg["role"] : undefined;
      if (role === "system" || role === "toolResult") continue;
      if (role === "user") {
        preview = trimPreview(extractTextFromContent(msg["content"]) || "(empty prompt)");
        canRewind = true;
      } else if (role === "assistant") {
        preview = trimPreview(extractTextFromContent(msg["content"]) || "(assistant turn)");
        if (typeof msg["model"] === "string") model = msg["model"];
      } else if (role === "bashExecution") {
        const cmd = typeof msg["command"] === "string" ? msg["command"] : "";
        preview = trimPreview(`$ ${cmd}`);
      } else {
        preview = trimPreview(role ?? "message");
      }
    } else if (line.type === "compaction") {
      preview = trimPreview(
        typeof line.parsed["summary"] === "string"
          ? `Compaction: ${line.parsed["summary"]}`
          : "Context compacted",
      );
    } else if (line.type === "model_change") {
      const prov = typeof line.parsed["provider"] === "string" ? line.parsed["provider"] : "";
      const mod = typeof line.parsed["modelId"] === "string" ? line.parsed["modelId"] : "";
      model = prov && mod ? `${prov}/${mod}` : mod || undefined;
      preview = `Switched model -> ${model ?? "unknown"}`;
    } else if (line.type === "session_info" && typeof line.parsed["name"] === "string") {
      preview = `Renamed: ${trimPreview(line.parsed["name"])}`;
    } else {
      continue;
    }

    const draft: VisibleDraftNode = {
      id: line.id,
      rawParentId: line.parentId,
      type: line.type,
      role,
      preview,
      timestamp: parseTs(line.parsed["timestamp"]),
      model,
      canRewind,
      order: visibleDrafts.length,
    };
    visibleDrafts.push(draft);
    visibleById.set(draft.id, draft);
  }

  // 将透明元节点（label / custom 分支切换指针 / toolResult / system）向上折叠到最近可见父节点，
  // 保证 DAG 深度、兄弟分叉计数与 HEAD 叶节点标记严格反映真实对话树结构。
  const resolveVisibleAncestor = (startId: string | null): string | null => {
    const visited = new Set<string>();
    let current = startId;
    while (current && !visited.has(current)) {
      visited.add(current);
      if (visibleById.has(current)) return current;
      current = byId.get(current)?.parentId ?? null;
    }
    return null;
  };

  const leafId = resolveVisibleAncestor(rawLeafId);
  const visibleParentById = new Map<string, string | null>();
  const childrenByParent = new Map<string | null, VisibleDraftNode[]>();
  for (const draft of visibleDrafts) {
    const parentId = resolveVisibleAncestor(draft.rawParentId);
    visibleParentById.set(draft.id, parentId);
    const list = childrenByParent.get(parentId) ?? [];
    list.push(draft);
    childrenByParent.set(parentId, list);
  }

  const nodes: PiSessionTreeNode[] = [];
  const emitted = new Set<string>();
  const visit = (
    draft: VisibleDraftNode,
    depth: number,
    siblingIndex: number,
    siblingCount: number,
  ): void => {
    if (emitted.has(draft.id)) return;
    emitted.add(draft.id);
    const children = childrenByParent.get(draft.id) ?? [];
    const onActiveBranch = activeIds.has(draft.id);
    const label = labelsByTarget.get(draft.id);
    nodes.push({
      id: draft.id,
      parentId: visibleParentById.get(draft.id) ?? null,
      type: draft.type,
      ...(draft.role ? { role: draft.role } : {}),
      preview: draft.preview,
      timestamp: draft.timestamp,
      isActiveBranch: onActiveBranch,
      isOnActiveBranch: onActiveBranch,
      isLeaf: draft.id === leafId,
      ...(label ? { label } : {}),
      ...(draft.model ? { model: draft.model } : {}),
      canRewind: draft.canRewind,
      depth,
      childCount: children.length,
      siblingIndex,
      siblingCount,
    });
    children.forEach((child, idx) => visit(child, depth + 1, idx, children.length));
  };

  const roots = childrenByParent.get(null) ?? [];
  roots.forEach((root, idx) => visit(root, 0, idx, roots.length));
  // 兜底：若存在环或孤儿节点未能从根访问，按原始顺序补齐。
  for (const draft of visibleDrafts) {
    if (!emitted.has(draft.id)) visit(draft, 0, 0, 1);
  }

  return {
    sessionId: input.sessionId,
    sessionFile: input.sessionFile,
    leafId,
    nodes,
  };
}

/**
 * 纯函数计算就地回退结果（移植自 pi-studio `pi-session-rewind.ts`）：
 * 移除 `entryId` 及其所有后代和后续坏行，并将父节点置为末尾叶子行；原行文本逐字节保留。
 */
export function computePiRewindJsonl(
  rawContent: string,
  entryId: string,
): {
  readonly nextText: string;
  readonly backupText: string;
  readonly droppedLines: number;
  readonly leafId: string | null;
} {
  const { headerLine, lines } = parseRawJsonlLines(rawContent);
  const target = lines.find((line) => line.id === entryId);
  if (!target) throw new Error(`Entry "${entryId}" not found in session file`);

  const byId = new Map<string, RawJsonlLine>();
  for (const line of lines) {
    if (line.id) byId.set(line.id, line);
  }
  const rewound = new Set<RawJsonlLine>([target]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const line of lines) {
      if (rewound.has(line) || !line.parentId) continue;
      const parent = byId.get(line.parentId);
      if (parent && rewound.has(parent)) {
        rewound.add(line);
        grew = true;
      }
    }
  }

  const targetIndex = lines.indexOf(target);
  const kept: RawJsonlLine[] = [];
  const removed: RawJsonlLine[] = [];
  lines.forEach((line, index) => {
    if (rewound.has(line) || (line.id === null && index > targetIndex)) removed.push(line);
    else kept.push(line);
  });

  const leafId = target.parentId;
  let cutLine: RawJsonlLine | null = null;
  if (leafId !== null) {
    cutLine = kept.find((line) => line.id === leafId) ?? null;
    if (!cutLine) {
      throw new Error(`Parent entry "${leafId}" missing from session file`);
    }
  }
  // 修复根因：目标为首条用户消息（parentId === null）时 cutLine 为 null，旧实现错误置空 ordered，
  // 导致所有未被回退的元数据行（model_change / session_info / label）与无关兄弟分支被整体抹除。
  // 当 cutLine === null 时保留全部 kept 行，同时仍保留 headerLine。
  const ordered = cutLine === null ? kept : [...kept.filter((line) => line !== cutLine), cutLine];
  const bodyLines = ordered.map((line) => line.text);
  const nextText = `${(headerLine ? [headerLine, ...bodyLines] : bodyLines).join("\n")}\n`;
  const backupText = removed.length > 0 ? `${removed.map((line) => line.text).join("\n")}\n` : "";

  return {
    nextText,
    backupText,
    droppedLines: removed.length,
    leafId,
  };
}

/** 非破坏性追加 Pi v3 `label` 标签条目（空字符串/null 表示清除标签），不改变当前活动分支。 */
export function computePiSetEntryLabelJsonl(input: {
  readonly rawContent: string;
  readonly targetId: string;
  readonly label: string | null;
  readonly id: string;
  readonly timestampIso: string;
}): { readonly nextText: string; readonly label: string | null } {
  const { lines } = parseRawJsonlLines(input.rawContent);
  let targetFound = false;
  let currentLeafId: string | null = null;
  for (const line of lines) {
    if (line.id) {
      currentLeafId = line.id;
      if (line.id === input.targetId) targetFound = true;
    }
  }
  if (!targetFound) {
    throw new Error(`Target entry "${input.targetId}" not found in session file`);
  }
  const normalized = input.label?.trim() ? input.label.trim().slice(0, 80) : null;
  const entryLine = JSON.stringify({
    type: "label",
    id: input.id,
    parentId: currentLeafId,
    timestamp: input.timestampIso,
    targetId: input.targetId,
    label: normalized ?? "",
  });
  const suffix = input.rawContent.length === 0 || input.rawContent.endsWith("\n") ? "" : "\n";
  return {
    nextText: `${input.rawContent}${suffix}${entryLine}\n`,
    label: normalized,
  };
}

/** 非破坏性切换活动分支：在文件末尾追加 Pi v3 `custom` 指针条目指向 `entryId`，保留全部兄弟历史。 */
export function computePiSwitchBranchJsonl(input: {
  readonly rawContent: string;
  readonly entryId: string;
  readonly id: string;
  readonly timestampIso: string;
}): { readonly nextText: string; readonly leafId: string } {
  const { lines } = parseRawJsonlLines(input.rawContent);
  const target = lines.find((line) => line.id === input.entryId);
  if (!target) {
    throw new Error(`Branch target entry "${input.entryId}" not found in session file`);
  }
  const pointerLine = JSON.stringify({
    type: "custom",
    customType: "pi-zero:branch-switch",
    id: input.id,
    parentId: input.entryId,
    timestamp: input.timestampIso,
    data: { targetId: input.entryId },
  });
  const suffix = input.rawContent.length === 0 || input.rawContent.endsWith("\n") ? "" : "\n";
  return {
    nextText: `${input.rawContent}${suffix}${pointerLine}\n`,
    leafId: input.entryId,
  };
}

/** 从指定节点（或当前活动叶节点）复制活动分支生成全新 Pi v3 `.jsonl` 会话内容。 */
export function computePiForkJsonl(input: {
  rawContent: string;
  newSessionId: string;
  fallbackCwd: string;
  nowIso: string;
  parentSession?: string | undefined;
  entryId?: string | null | undefined;
  title?: string | undefined;
}): { readonly content: string; readonly title: string; readonly cwd: string } {
  const { headerObj, lines } = parseRawJsonlLines(input.rawContent);
  const byId = new Map<string, RawJsonlLine>();
  let latestId: string | null = null;
  for (const line of lines) {
    if (line.id) {
      byId.set(line.id, line);
      latestId = line.id;
    }
  }
  const targetLeaf = input.entryId?.trim() || latestId;
  if (targetLeaf && !byId.has(targetLeaf)) {
    throw new Error(`Fork target entry "${targetLeaf}" not found in session file`);
  }

  const branch: RawJsonlLine[] = [];
  const seen = new Set<string>();
  let cursor = targetLeaf;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const node = byId.get(cursor);
    if (!node) break;
    branch.push(node);
    cursor = node.parentId;
  }
  branch.reverse();

  const cwd =
    headerObj && typeof headerObj["cwd"] === "string" && headerObj["cwd"].trim()
      ? headerObj["cwd"].trim()
      : input.fallbackCwd;
  const resolvedTitle = input.title?.trim() || "Forked Session";
  const newHeader = {
    type: "session",
    version: 3,
    id: input.newSessionId,
    timestamp: input.nowIso,
    cwd,
    ...(input.parentSession?.trim() ? { parentSession: input.parentSession.trim() } : {}),
  };
  const outLines = [JSON.stringify(newHeader), ...branch.map((line) => line.text)];
  const infoId = `fork_info_${input.newSessionId.slice(0, 8)}`;
  outLines.push(
    JSON.stringify({
      type: "session_info",
      id: infoId,
      parentId: branch[branch.length - 1]?.id ?? null,
      timestamp: input.nowIso,
      name: resolvedTitle,
    }),
  );
  return {
    content: `${outLines.join("\n")}\n`,
    title: resolvedTitle,
    cwd,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeSafeHtml(text: string): string {
  // 先做凭据脱敏再做 HTML 转义，防止导出的离线归档泄露 API Key / Bearer Token 且保持 XSS 安全。
  return escapeHtml(redactPiDiagnosticSecrets(text));
}

/** 将 Pi `.jsonl` 活动分支离线渲染为独立、XSS 安全、脱敏且零外链的 HTML 归档页。 */
export function renderPiSessionToHtml(input: {
  rawContent: string;
  sessionId: string;
  exportedAtIso: string;
}): { readonly html: string; readonly title: string; readonly messageCount: number } {
  const { lines } = parseRawJsonlLines(input.rawContent);
  const byId = new Map<string, RawJsonlLine>();
  let leafId: string | null = null;
  for (const line of lines) {
    if (line.id) {
      byId.set(line.id, line);
      leafId = line.id;
    }
  }
  const active: RawJsonlLine[] = [];
  if (leafId) {
    const seen = new Set<string>();
    let cursor: string | null = leafId;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = byId.get(cursor);
      if (!node) break;
      active.push(node);
      cursor = node.parentId;
    }
    active.reverse();
  } else {
    active.push(...lines);
  }

  let title = `Pi Session ${input.sessionId}`;
  let messageCount = 0;
  const blocks: string[] = [];

  for (const line of active) {
    if (!line.parsed) continue;
    if (
      line.type === "session_info" &&
      typeof line.parsed["name"] === "string" &&
      line.parsed["name"].trim()
    ) {
      title = redactPiDiagnosticSecrets(line.parsed["name"].trim());
      continue;
    }
    if (line.type === "compaction") {
      blocks.push(`<div class="marker">Context compacted</div>`);
      continue;
    }
    if (line.type !== "message" || !isPlainRecord(line.parsed["message"])) continue;
    const msg = line.parsed["message"];
    const role = msg["role"];
    if (role === "system" || role === "toolResult") continue;
    if (role === "user") {
      messageCount += 1;
      const body = extractTextFromContent(msg["content"]);
      blocks.push(
        `<article class="msg user"><div class="role">User</div><pre class="body">${escapeSafeHtml(body)}</pre></article>`,
      );
    } else if (role === "assistant") {
      messageCount += 1;
      const content = Array.isArray(msg["content"]) ? msg["content"] : [];
      const parts: string[] = [];
      for (const item of content) {
        if (!isPlainRecord(item)) continue;
        if (item["type"] === "thinking" && typeof item["thinking"] === "string") {
          parts.push(
            `<details class="thinking"><summary>Thinking</summary><pre>${escapeSafeHtml(item["thinking"])}</pre></details>`,
          );
        } else if (item["type"] === "toolCall" && typeof item["name"] === "string") {
          parts.push(`<div class="tool">Tool: <code>${escapeSafeHtml(item["name"])}</code></div>`);
        } else if (item["type"] === "text" && typeof item["text"] === "string") {
          parts.push(`<pre class="body">${escapeSafeHtml(item["text"])}</pre>`);
        }
      }
      blocks.push(
        `<article class="msg assistant"><div class="role">Assistant</div>${parts.join("")}</article>`,
      );
    } else if (role === "bashExecution") {
      messageCount += 1;
      const cmd = typeof msg["command"] === "string" ? msg["command"] : "";
      const out = typeof msg["output"] === "string" ? msg["output"] : "";
      blocks.push(
        `<article class="msg user"><div class="role">Shell</div><pre class="body">$ ${escapeSafeHtml(cmd)}${out ? `\n${escapeSafeHtml(out)}` : ""}</pre></article>`,
      );
    }
  }

  const safeTitle = escapeSafeHtml(title);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 860px; margin: 32px auto; padding: 0 20px; background: #0f1115; color: #e6e8ec; line-height: 1.6; }
  header { border-bottom: 1px solid #262a34; padding-bottom: 14px; margin-bottom: 24px; }
  header h1 { margin: 0 0 6px; font-size: 20px; }
  header .meta { font-size: 12px; color: #949ba8; }
  .msg { border: 1px solid #262a34; border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; background: #161922; }
  .msg.user { background: #1b2232; border-color: #2c3a57; }
  .role { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #8b95a7; margin-bottom: 8px; font-weight: 600; }
  pre.body { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: inherit; }
  details.thinking { margin-bottom: 10px; padding: 8px 10px; border-radius: 6px; background: #11141c; color: #9aa3b2; font-size: 13px; }
  details.thinking pre { white-space: pre-wrap; margin: 6px 0 0; font-family: inherit; }
  .tool { font-size: 12px; color: #9ec5fe; margin: 6px 0; }
  .marker { text-align: center; font-size: 12px; color: #8b95a7; margin: 16px 0; }
</style>
</head>
<body>
<header>
  <h1>${safeTitle}</h1>
  <div class="meta">Session ${escapeHtml(input.sessionId)} · Exported ${escapeHtml(input.exportedAtIso)} · ${messageCount} messages</div>
</header>
<main>${blocks.join("\n")}</main>
</body>
</html>`;

  return { html, title, messageCount };
}

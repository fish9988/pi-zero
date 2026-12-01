/**
 * Pi 原生 `!cmd` / `!!cmd` 零 Token 本地 Shell 执行纯域解析与 V4 投影增量构造（domain 层，无 IO/计时器）。
 */
import type { ConversationDelta } from "@zcode/shared/zcode-protocol-v4";
import {
  buildPhaseTransitionPatch,
  buildToolCallRow,
  buildTurnHeaderRow,
  buildUserInputRow,
} from "#src/pi-runtime/domain/piRowBuilders.js";
import {
  deriveSessionTitle,
  isSessionRunningPhase,
} from "#src/pi-runtime/domain/piSnapshotFactory.js";
import { buildPiToolOutput } from "#src/pi-runtime/domain/piToolMapper.js";
import {
  buildTurnSettlementDeltas,
  resetTurnTransientTracking,
  type PiProjectorRuntimeState,
} from "#src/pi-runtime/domain/piTurnSettlement.js";

export interface ParsedPiInlineBashCommand {
  readonly command: string;
  readonly excludeFromContext: boolean;
}

/**
 * 解析 Pi 原生 `!cmd`（结果进 LLM 上下文）与 `!!cmd`（零 Token 不进上下文）单行本地命令。
 * 携带附件/引用、Markdown 图片（`![alt](url)`）、代码围栏或多行正文一律放行给普通对话。
 */
export function parsePiInlineBashCommand(
  text: string,
  attachments?: readonly unknown[] | undefined,
  conversationQuotes?: readonly unknown[] | undefined,
): ParsedPiInlineBashCommand | null {
  if (attachments && attachments.length > 0) return null;
  if (conversationQuotes && conversationQuotes.length > 0) return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("!") || trimmed.startsWith("!!!")) return null;
  if (/^!\[[^\]]*\]\(/.test(trimmed)) return null;
  if (trimmed.includes("```") || /[\r\n]/.test(trimmed)) return null;
  const excludeFromContext = trimmed.startsWith("!!");
  const command = (excludeFromContext ? trimmed.slice(2) : trimmed.slice(1)).trim();
  if (!command) return null;
  return { command, excludeFromContext };
}

export interface BeginLocalBashTurnInput {
  readonly commandId: string;
  readonly clientId: string;
  readonly text: string;
  readonly command: string;
  readonly excludeFromContext: boolean;
  readonly nowMs: number;
  readonly inputOrigin?: "desktop" | "mobile" | undefined;
}

export interface CompleteLocalBashTurnInput {
  readonly turnId: string;
  readonly toolRowId: number;
  readonly toolCallId: string;
  readonly command: string;
  readonly excludeFromContext: boolean;
  readonly output: string;
  readonly exitCode: number;
  readonly cancelled: boolean;
  readonly truncated: boolean;
  readonly fullOutputPath?: string | undefined;
  readonly errorMessage?: string | undefined;
  readonly nowMs: number;
}

/** 为 `!cmd` / `!!cmd` 构造运行态本地 Bash 回合（零 LLM 请求，可被 Stop / Esc 中止）。 */
export function buildBeginLocalBashTurnDeltas(
  state: PiProjectorRuntimeState,
  input: BeginLocalBashTurnInput,
): {
  readonly turnId: string;
  readonly toolRowId: number;
  readonly toolCallId: string;
  readonly deltas: ConversationDelta[];
} {
  const baseSeq = state.snapshot.seq;
  state.turnCounter += 1;
  const turnId = `turn_${state.turnCounter}`;
  const headerRowId = ++state.nextRowId;
  const userRowId = ++state.nextRowId;
  const toolRowId = ++state.nextRowId;
  const toolCallId = `bash_${toolRowId}`;
  const parsedInput: Record<string, unknown> = {
    command: input.command,
    localBash: true,
    ...(input.excludeFromContext ? { excludeFromContext: true } : {}),
  };
  const inputText = JSON.stringify(parsedInput);

  state.activeTurnId = turnId;
  state.activeTurnHeaderRowId = headerRowId;
  state.activeTurnStartedAt = input.nowMs;
  state.activeWorkSegments = undefined;
  state.currentResponseId = undefined;
  state.activeReasoningRowId = null;
  state.activeTextRowId = null;
  state.emittedTextInCurrentAssistantMsg = false;
  state.turnOutputTokens = 0;
  state.turnAborted = false;
  state.turnFailedError = null;
  state.stoppingRequested = false;
  resetTurnTransientTracking(state);
  state.toolCallsByCallId.set(toolCallId, {
    rowId: toolRowId,
    toolCallId,
    rawToolName: "bash",
    canonicalToolName: "Bash",
    inputText,
    rawArgs: parsedInput,
    canonicalInput: parsedInput,
    startedAt: input.nowMs,
  });

  const patch = buildPhaseTransitionPatch({
    phase: "running",
    stopState: "stoppable",
    followupMode: state.snapshot.config.followupMode,
    queue: state.snapshot.queue,
    nowMs: input.nowMs,
    activeTurnId: turnId,
    sourceCommandId: input.commandId,
    lastError: null,
    apiRetry: null,
  });
  if (state.snapshot.meta.title === "" && state.snapshot.meta.titleSource === "default") {
    const derived = deriveSessionTitle(input.text);
    if (derived) patch.meta = { title: derived, titleSource: "default" };
  }

  return {
    turnId,
    toolRowId,
    toolCallId,
    deltas: [
      {
        op: "row.appended",
        row: buildTurnHeaderRow({
          rowId: headerRowId,
          turnId,
          createdAt: input.nowMs,
          createdAtSeq: baseSeq + 1,
          sourceCommandId: input.commandId,
        }),
      },
      {
        op: "row.appended",
        row: buildUserInputRow({
          rowId: userRowId,
          turnId,
          createdAt: input.nowMs,
          createdAtSeq: baseSeq + 2,
          text: input.text,
          commandId: input.commandId,
          clientId: input.clientId,
          canEdit: false,
          inputOrigin: input.inputOrigin,
        }),
      },
      {
        op: "row.appended",
        row: buildToolCallRow({
          rowId: toolRowId,
          turnId,
          createdAt: input.nowMs,
          createdAtSeq: baseSeq + 3,
          toolCallId,
          toolName: "Bash",
          status: "running",
          inputText,
          parsedInput,
          startedAt: input.nowMs,
        }),
      },
      { op: "state.updated", patch },
    ],
  };
}

/** 结算 `!cmd` / `!!cmd` 本地 Bash 执行结果：回填输出与退出码并收敛回合状态。 */
export function buildCompleteLocalBashTurnDeltas(
  state: PiProjectorRuntimeState,
  input: CompleteLocalBashTurnInput,
): ConversationDelta[] {
  const existing = state.getRowById(input.toolRowId);
  const alreadyCancelled = existing?.kind === "toolCall" && existing.status === "cancelled";
  const cancelled = input.cancelled || alreadyCancelled;
  const isError = !cancelled && (input.exitCode !== 0 || Boolean(input.errorMessage));
  const outputText = input.output || input.errorMessage || "";
  const built = buildPiToolOutput({
    rawToolName: "bash",
    canonicalToolName: "Bash",
    rawArgs: { command: input.command },
    result: {
      content: [{ type: "text", text: outputText }],
      details: {
        exitCode: input.exitCode,
        truncated: input.truncated,
        ...(input.fullOutputPath ? { fullOutputPath: input.fullOutputPath } : {}),
      },
    },
    isError,
  });
  const parsedInput: Record<string, unknown> = {
    command: input.command,
    localBash: true,
    exitCode: input.exitCode,
    ...(input.excludeFromContext ? { excludeFromContext: true } : {}),
  };
  const deltas: ConversationDelta[] = [];
  if (existing && existing.kind === "toolCall") {
    const { outputPreview: _preview, progress: _progress, error: _prevErr, ...rest } = existing;
    deltas.push({
      op: "row.upserted",
      row: {
        ...rest,
        status: cancelled ? "cancelled" : isError ? "error" : "success",
        inputText: JSON.stringify(parsedInput),
        input: parsedInput,
        endedAt: input.nowMs,
        output: built.output,
        ...(built.error ? { error: built.error } : {}),
      },
    });
  }
  state.toolCallsByCallId.delete(input.toolCallId);

  if (state.activeTurnId === input.turnId && isSessionRunningPhase(state.snapshot.control.phase)) {
    state.agentLifecycleSeq += 1;
    const explicitError =
      !cancelled && input.errorMessage
        ? {
            code: "fault.pi.bashFailed",
            message: input.errorMessage,
            recoverable: true,
            at: input.nowMs,
            source: "runtime" as const,
          }
        : null;
    deltas.push(...buildTurnSettlementDeltas(state, input.nowMs, cancelled, explicitError));
  }
  return deltas;
}

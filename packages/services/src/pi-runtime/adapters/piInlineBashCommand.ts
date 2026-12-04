/**
 * Pi 原生 `!cmd` / `!!cmd` 本地 Shell 命令执行器（adapters 层）：
 * 直接调用 `client.bash(command, excludeFromContext)` 并投影 `ToolCallRow`，零 LLM 回合。
 */
import type {
  CommandAck,
  CommandEnvelope,
  CommandPayloadMap,
} from "@zcode/shared/zcode-protocol-v4";
import { createServiceLogger } from "#src/logger/serviceLogger.js";
import type {
  PiEventProjector,
  ProjectionCommit,
} from "#src/pi-runtime/domain/piEventProjector.js";
import type { ParsedPiInlineBashCommand } from "#src/pi-runtime/domain/piInlineBash.js";
import {
  createCommandAck,
  isSessionRunningPhase,
} from "#src/pi-runtime/domain/piSnapshotFactory.js";
import { formatRedactedPiError } from "#src/pi-runtime/adapters/piDiscover.js";
import type { PiRpcClient } from "#src/pi-runtime/adapters/piRpcClient.js";

export interface PiInlineBashCommandHost {
  readonly sessionId: string;
  readonly projector: PiEventProjector;
  ensureClient(): Promise<PiRpcClient>;
  broadcastCommit(commit: ProjectionCommit | null): void;
}

const logger = createServiceLogger("pi-inline-bash");

export async function executePiInlineBashCommand(
  host: PiInlineBashCommandHost,
  envelope: Pick<CommandEnvelope, "commandId" | "clientId" | "inputOrigin">,
  payload: Pick<CommandPayloadMap["sendText"], "text" | "inputOrigin">,
  parsed: ParsedPiInlineBashCommand,
): Promise<CommandAck> {
  const { projector } = host;
  const started = projector.beginLocalBashTurn({
    commandId: envelope.commandId,
    clientId: envelope.clientId,
    text: payload.text,
    command: parsed.command,
    excludeFromContext: parsed.excludeFromContext,
    nowMs: Date.now(),
    inputOrigin: envelope.inputOrigin ?? payload.inputOrigin,
  });
  host.broadcastCommit(started.commit);

  const settle = (outcome: {
    output?: string;
    exitCode: number;
    cancelled?: boolean;
    truncated?: boolean;
    fullOutputPath?: string | undefined;
    errorMessage?: string | undefined;
  }) => {
    host.broadcastCommit(
      projector.completeLocalBashTurn({
        turnId: started.turnId,
        toolRowId: started.toolRowId,
        toolCallId: started.toolCallId,
        command: parsed.command,
        excludeFromContext: parsed.excludeFromContext,
        output: outcome.output ?? "",
        exitCode: outcome.exitCode,
        cancelled: outcome.cancelled === true,
        truncated: outcome.truncated === true,
        fullOutputPath: outcome.fullOutputPath,
        errorMessage: outcome.errorMessage,
        nowMs: Date.now(),
      }),
    );
  };
  const makeAcceptedAck = () =>
    createCommandAck({
      commandId: envelope.commandId,
      status: "accepted",
      revisionAtDecision: projector.getRevision(),
      result: { type: "inputAccepted", delivery: "startNow", inputId: envelope.commandId },
    });

  let client: PiRpcClient;
  try {
    client = await host.ensureClient();
  } catch (error) {
    const redacted = formatRedactedPiError(error);
    logger.warn(undefined, `Pi 本地 bash 启动失败 session=${host.sessionId}: ${redacted}`);
    settle({ exitCode: 1, errorMessage: redacted });
    return createCommandAck({
      commandId: envelope.commandId,
      status: "failed",
      revisionAtDecision: projector.getRevision(),
      reasonCode: "fault.pi.bashFailed",
      message: redacted,
    });
  }

  const snapAfterEnsure = projector.getSnapshot();
  if (
    snapAfterEnsure.control.stopState === "stopping" ||
    !isSessionRunningPhase(snapAfterEnsure.control.phase)
  ) {
    settle({ exitCode: 130, cancelled: true });
    return makeAcceptedAck();
  }

  // 直接发起 Pi 原生 bash RPC（零 LLM 回合），立刻返回 accepted ACK 以便输入框清空并激活 Stop/Esc -> abortBash()。
  const bashPromise = client.bash(parsed.command, parsed.excludeFromContext);
  void bashPromise.then(
    (res) =>
      settle({
        output: res.output ?? "",
        exitCode: typeof res.exitCode === "number" ? res.exitCode : 0,
        cancelled: res.cancelled === true,
        truncated: res.truncated === true,
        fullOutputPath: res.fullOutputPath,
      }),
    (error) => {
      const redacted = formatRedactedPiError(error);
      logger.warn(undefined, `Pi 本地 bash 执行失败 session=${host.sessionId}: ${redacted}`);
      settle({ exitCode: 1, errorMessage: redacted });
    },
  );
  return makeAcceptedAck();
}

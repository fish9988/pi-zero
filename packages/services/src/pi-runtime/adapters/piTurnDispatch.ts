/**
 * Pi 单回合提示词投递与检查点同步辅助（适配器层，从 PiSessionController 拆出以保持单文件 <= 800 行）。
 */
import type { ModelSelection } from "@zcode/shared";
import type { CommandAck, UserInputRow } from "@zcode/shared/zcode-protocol-v4";
import { createServiceLogger } from "#src/logger/serviceLogger.js";
import type {
  PiEventProjector,
  ProjectionCommit,
} from "#src/pi-runtime/domain/piEventProjector.js";
import {
  createCommandAck,
  isSessionRunningPhase,
} from "#src/pi-runtime/domain/piSnapshotFactory.js";
import type { PiAttachmentStore } from "#src/pi-runtime/adapters/piAttachmentStore.js";
import { formatRedactedPiError } from "#src/pi-runtime/adapters/piDiscover.js";
import type { PiRpcClient } from "#src/pi-runtime/adapters/piRpcClient.js";
import type { PiTurnCheckpointManager } from "#src/pi-runtime/adapters/piTurnCheckpointManager.js";

const logger = createServiceLogger("pi-session-controller");

export interface PiFreshTurnInput {
  readonly commandId: string;
  readonly clientId: string;
  readonly text: string;
  readonly attachments?: UserInputRow["attachments"] | undefined;
  readonly conversationQuotes?: UserInputRow["conversationQuotes"] | undefined;
  readonly modelSelection?: ModelSelection | undefined;
  readonly inputOrigin?: "desktop" | "mobile" | undefined;
}

export interface PiFreshTurnHost {
  readonly sessionId: string;
  readonly projector: PiEventProjector;
  readonly attachments: PiAttachmentStore;
  readonly checkpoints: PiTurnCheckpointManager;
  isDisposed(): boolean;
  ensureClient(): Promise<PiRpcClient>;
  syncModelConfigToClient(client: PiRpcClient): Promise<PiRpcClient>;
  broadcastCommit(commit: ProjectionCommit | null): void;
}

export function createPiFreshTurnDispatcher(
  host: PiFreshTurnHost,
  input: PiFreshTurnInput,
): {
  readonly makeStartAck: () => CommandAck;
  readonly dispatchToPi: () => Promise<CommandAck>;
} {
  const activeTurn = host.projector.getActiveTurnMeta();
  const checkpointPromise = activeTurn
    ? host.checkpoints.captureBeforeTurn(activeTurn).then((captured) => {
        if (captured && !host.isDisposed()) {
          host.broadcastCommit(host.projector.markTurnHasCheckpoint(activeTurn.turnId));
        }
      })
    : Promise.resolve();

  const makeStartAck = () =>
    createCommandAck({
      commandId: input.commandId,
      status: "accepted",
      revisionAtDecision: host.projector.getRevision(),
      result: { type: "inputAccepted", delivery: "startNow", inputId: input.commandId },
    });

  const isTurnInterrupted = () => {
    const snap = host.projector.getSnapshot();
    return (
      host.isDisposed() ||
      snap.control.stopState === "stopping" ||
      !isSessionRunningPhase(snap.control.phase)
    );
  };

  const dispatchToPi = async (): Promise<CommandAck> => {
    try {
      const initialClient = await host.ensureClient();
      if (isTurnInterrupted()) return makeStartAck();
      const activeClient = await host.syncModelConfigToClient(initialClient);
      if (isTurnInterrupted()) return makeStartAck();
      await checkpointPromise;
      if (isTurnInterrupted()) return makeStartAck();
      const resolved = await host.attachments.resolvePromptPayload(
        input.text,
        input.attachments,
        input.conversationQuotes,
      );
      if (isTurnInterrupted()) return makeStartAck();
      host.projector.replacePendingUserEcho(input.text, resolved.message);
      const seqBefore = host.projector.getAgentLifecycleSeq();
      const ack = await activeClient.prompt(resolved.message, { images: resolved.images });
      host.broadcastCommit(
        ack?.disposition === "handled"
          ? host.projector.completeHandledPrompt(Date.now())
          : host.projector.applyOptimisticRunningIfUnchanged(seqBefore, Date.now()),
      );
      return makeStartAck();
    } catch (error) {
      const redacted = formatRedactedPiError(error);
      logger.warn(undefined, `Pi prompt 执行失败 session=${host.sessionId}: ${redacted}`);
      if (!host.isDisposed()) {
        host.broadcastCommit(host.projector.failActiveTurn(redacted, Date.now(), "runtime"));
      }
      return createCommandAck({
        commandId: input.commandId,
        status: "failed",
        revisionAtDecision: host.projector.getRevision(),
        reasonCode: "fault.pi.promptFailed",
        message: redacted,
      });
    }
  };

  return { makeStartAck, dispatchToPi };
}

/**
 * pi-conversation-ui 公开契约。
 */
import type { ModelSelection, ZCodeSlashCommand, ZCodeTaskMeta } from "@zcode/shared";
import type { PiSessionEcosystemAction, PiSessionEcosystemResult } from "@zcode/shared/pi-config";
import type { ConversationRow } from "@zcode/shared/zcode-protocol-v4";

export interface PiSessionActionServices {
  readonly piConfigService?:
    | {
        runSessionAction(op: PiSessionEcosystemAction): Promise<PiSessionEcosystemResult>;
      }
    | undefined;
  readonly zcodeTaskService: {
    renameTask(params: {
      taskId: string;
      workspacePath: string;
      title: string;
      workspaceIdentity?: string | undefined;
    }): Promise<ZCodeTaskMeta>;
    deleteTask(params: {
      taskId: string;
      workspacePath: string;
      workspaceIdentity?: string | undefined;
    }): Promise<void>;
  };
  readonly settingService: {
    get(): Promise<{ readonly defaultModelSelection?: ModelSelection | null | undefined }>;
  };
}

export interface PiBtwPopoverProps {
  readonly open: boolean;
  readonly workspacePath: string;
  readonly sessionId?: string | null | undefined;
  readonly initialQuestion?: string | undefined;
  readonly conversationRows?: readonly ConversationRow[] | undefined;
  readonly onClose: () => void;
  readonly onInsertToComposer?: ((text: string) => void) | undefined;
  readonly onPromoteToSession?: ((summaryText: string) => void | Promise<void>) | undefined;
  readonly onForked?: ((newSessionId: string) => void) | undefined;
}

export interface PiBranchTreeDialogProps {
  readonly open: boolean;
  readonly workspacePath: string;
  readonly sessionId: string | null;
  readonly onClose: () => void;
  readonly onForked?: (newSessionId: string) => void;
  readonly onRewound?: () => void;
}

export interface PiConversationOverlayProps {
  readonly workspacePath: string;
  readonly sessionId: string | null;
  readonly btwOpen: boolean;
  readonly btwInitialQuestion?: string | undefined;
  readonly conversationRows?: readonly ConversationRow[] | undefined;
  readonly onBtwOpenChange: (open: boolean, initialQuestion?: string) => void;
  readonly onInsertToComposer?: ((text: string) => void) | undefined;
  readonly onPromoteSideChatToSession?: ((summaryText: string) => void | Promise<void>) | undefined;
  readonly treeOpen: boolean;
  readonly onTreeOpenChange: (open: boolean) => void;
  readonly onExportHtml: () => void;
  readonly onForked?: (newSessionId: string) => void;
  readonly onRewound?: () => void;
}

export type PiSlashCommandList = readonly ZCodeSlashCommand[];

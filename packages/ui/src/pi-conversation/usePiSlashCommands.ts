import { useEffect, useMemo, useState } from "react";
import type { ZCodeSlashCommand } from "@zcode/shared";
import {
  PI_NATIVE_SLASH_COMMANDS,
  PI_THINKING_LEVELS,
  type PiSlashCommandDef,
  type PiThinkingLevel,
} from "@zcode/shared/pi-config";
import type { ConversationRow } from "@zcode/shared/zcode-protocol-v4";
import { useOptionalServices } from "@/hooks/useServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";

function toZCodeSlashCommand(def: PiSlashCommandDef, isZh: boolean): ZCodeSlashCommand {
  const description = isZh ? def.descriptionZh : def.descriptionEn;
  const inputHint = def.argsHint ? `/${def.name} ${def.argsHint}` : `/${def.name}`;
  return {
    name: def.name,
    description,
    inputHint,
    source: def.source === "builtin" ? "builtin" : "custom",
  };
}

/**
 * 严格返回 Pi 1.5.2 原生 24 条斜杠命令 + 实时 `get_commands`（扩展/Prompt/Skill）。
 * 绝不合并任何旧 ZCode 非 Pi 命令（如 `/goal`、`/vibe`、`/plan`、`/side`）。
 */
export function usePiSlashCommands(
  workspacePath: string | null | undefined,
  workspaceIdentity?: string | null | undefined,
): ZCodeSlashCommand[] {
  const services = useOptionalServices();
  const piService = services?.piConfigService;
  const { locale } = useZCodeIntl();
  const isZh = locale.toLowerCase().startsWith("zh");
  const [liveDefs, setLiveDefs] = useState<readonly PiSlashCommandDef[]>(PI_NATIVE_SLASH_COMMANDS);

  useEffect(() => {
    if (!piService) {
      setLiveDefs(PI_NATIVE_SLASH_COMMANDS);
      return;
    }
    let cancelled = false;
    const load = () => {
      // Bugfix 原因：透传 `workspaceIdentity`，避免虚拟项目或按 identity 建键的工作区在 Host 侧找不到活体 Pi 客户端。
      const params =
        workspacePath || workspaceIdentity
          ? {
              ...(workspacePath ? { workspacePath } : {}),
              ...(workspaceIdentity ? { workspaceIdentity } : {}),
            }
          : undefined;
      void piService
        .listSlashCommands(params)
        .then((defs) => {
          if (!cancelled && defs.length > 0) {
            setLiveDefs(defs);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setLiveDefs(PI_NATIVE_SLASH_COMMANDS);
          }
        });
    };
    load();
    const disposable = piService.onDidChange((event) => {
      if (event.area === "resources" || event.area === "settings") {
        load();
      }
    });
    return () => {
      cancelled = true;
      disposable.dispose();
    };
  }, [piService, workspaceIdentity, workspacePath]);

  return useMemo(() => liveDefs.map((def) => toZCodeSlashCommand(def, isZh)), [isZh, liveDefs]);
}

export type PiLocalSlashSettingsSection =
  | "general"
  | "modelProvider"
  | "pi-credentials"
  | "pi-context"
  | "pi-mcp-tools"
  | "pi-keybindings-network"
  | "usage";

export type PiLocalSlashDispatch =
  | { readonly kind: "btw"; readonly question: string }
  | { readonly kind: "export" }
  | { readonly kind: "tree" }
  | { readonly kind: "fork" }
  | { readonly kind: "clone" }
  | { readonly kind: "new" }
  | { readonly kind: "name"; readonly title: string }
  | { readonly kind: "model"; readonly target: string }
  | { readonly kind: "thinking"; readonly level: string }
  | { readonly kind: "resume"; readonly query: string }
  | { readonly kind: "session" }
  | { readonly kind: "copy" }
  | { readonly kind: "git" }
  | { readonly kind: "delete" }
  | {
      readonly kind: "settings";
      readonly section?: PiLocalSlashSettingsSection;
    }
  | { readonly kind: "reload" };

export interface ParsePiLocalSlashOptions {
  /** 当前工作区已注册的非内置/扩展斜杠命令名集合（小写、无前导 `/`），用于避免内置设置入口误抢占同名插件命令（如 `/mcp`）。 */
  readonly extensionCommandNames?: ReadonlySet<string> | undefined;
}

/** 解析由前端 Pi 生态直接承接的斜杠命令（不含 attachments）。 */
export function parsePiLocalSlashCommand(
  content: string,
  hasAttachments = false,
  options?: ParsePiLocalSlashOptions,
): PiLocalSlashDispatch | null {
  if (hasAttachments) return null;
  const trimmed = content.trim();
  if (!trimmed.startsWith("/")) return null;
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  const name = (match[1] ?? "").toLowerCase();
  const args = (match[2] ?? "").trim();

  switch (name) {
    case "btw":
      return { kind: "btw", question: args };
    case "export":
      return { kind: "export" };
    case "tree":
      return { kind: "tree" };
    case "fork":
      return { kind: "fork" };
    case "clone":
      return { kind: "clone" };
    case "new":
      return { kind: "new" };
    case "name":
    case "rename":
      return { kind: "name", title: args };
    case "model":
      return { kind: "model", target: args };
    case "thinking":
    case "effort":
      return { kind: "thinking", level: args };
    case "scoped-models":
      return { kind: "settings", section: "pi-context" };
    case "resume":
      return { kind: "resume", query: args };
    case "session":
      return { kind: "session" };
    case "copy":
      return { kind: "copy" };
    case "git":
      return { kind: "git" };
    case "delete":
      return { kind: "delete" };
    case "settings":
      return { kind: "settings", section: "general" };
    case "login":
    case "logout":
      return { kind: "settings", section: "pi-credentials" };
    case "mcp":
      // Bugfix 原因：携带参数的 `/mcp <args>` 或已安装扩展插件注册了 `/mcp`（如 pi-mcp-adapter）时，
      // 应透传给 Pi RPC 执行，而非无条件劫持打开设置页。
      if (args.length > 0 || options?.extensionCommandNames?.has("mcp")) {
        return null;
      }
      return { kind: "settings", section: "pi-mcp-tools" };
    case "hotkeys":
      return { kind: "settings", section: "pi-keybindings-network" };
    case "usage":
    case "changelog":
      return { kind: "settings", section: "usage" };
    case "reload":
      return { kind: "reload" };
    default:
      return null;
  }
}

export function resolvePiThinkingLevelArg(raw: string): PiThinkingLevel | null {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "max") return "xhigh";
  return (PI_THINKING_LEVELS as readonly string[]).includes(normalized)
    ? (normalized as PiThinkingLevel)
    : null;
}

export function extractLastAssistantReplyFromRows(
  rows: readonly ConversationRow[] | undefined,
): string {
  if (!rows || rows.length === 0) return "";
  let lastTurnId: string | null = null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row?.kind === "assistantText" && row.text.trim()) {
      lastTurnId = row.turnId;
      break;
    }
  }
  if (!lastTurnId) return "";
  return rows
    .filter(
      (row): row is Extract<ConversationRow, { kind: "assistantText" }> =>
        row.kind === "assistantText" && row.turnId === lastTurnId && row.text.trim().length > 0,
    )
    .map((row) => row.text.trim())
    .join("\n\n");
}

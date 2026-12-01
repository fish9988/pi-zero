export type QuickPickCommandIcon =
  | "appearance"
  | "branchTree"
  | "browser"
  | "compact"
  | "diff"
  | "export"
  | "folder"
  | "logs"
  | "mcp"
  | "message"
  | "models"
  | "reload"
  | "settings"
  | "sidebarClose"
  | "sidebarOpen"
  | "sideChat"
  | "skills"
  | "terminal"
  | "themeDark"
  | "themeLight";

export type QuickPickCommandSectionId =
  | "suggested"
  | "chat"
  | "navigation"
  | "panels"
  | "configure"
  | "app";

export const QUICK_PICK_SECTION_ORDER: QuickPickCommandSectionId[] = [
  "suggested",
  "chat",
  "navigation",
  "panels",
  "configure",
  "app",
];

export interface QuickPickCommand {
  id: string;
  sectionId: QuickPickCommandSectionId;
  titleId: string;
  /** 可选双语直出标题，用于 Pi 原生快捷指令（不依赖旧 ZCode 静态词条）。 */
  title?: {
    readonly zh: string;
    readonly en: string;
  };
  icon: QuickPickCommandIcon;
  shortcut?: string;
  keywords: string[];
  disabled?: boolean;
  run: () => void | Promise<void>;
}

export function resolveQuickPickCommandTitle(
  command: QuickPickCommand,
  formatMessage: (descriptor: { id: string }) => string,
  locale: string,
): string {
  if (command.title) {
    return locale.toLowerCase().startsWith("zh") ? command.title.zh : command.title.en;
  }
  return formatMessage({ id: command.titleId });
}

interface QuickPickCommandHandlers {
  createTask: () => void;
  openWorkspace: () => void;
  openSettings: () => void;
  openPiModelsCredentialsSettings?: () => void;
  openPiModelsThinkingSettings?: () => void;
  openSkillsSettings: () => void;
  openMcpSettings: () => void;
  openAppearanceSettings?: () => void;
  openPiSideChat?: () => void;
  openPiBranchTree?: () => void;
  compactPiContext?: () => void;
  exportPiHtml?: () => void;
  switchTheme: () => void;
  toggleSidebar: () => void;
  toggleTerminal: () => void;
  togglePreview: () => void;
  openTerminalTab: () => void;
  openBrowserTab: () => void;
  openReviewTab: () => void;
  /** 只有桌面本机 Host 提供扩展门面时才有（docs/plugins/extension-host.md §12.1）。 */
  reloadExtensions?: () => void;
  /** 打开扩展日志标签（§16.8）：与 reloadExtensions 同一条件。 */
  openExtensionLogs?: () => void;
}

interface CreateQuickPickCommandsOptions {
  allowOpenWorkspace: boolean;
  isSidebarVisible: boolean;
  hasActiveSession?: boolean;
  supportsEmbeddedBrowser?: boolean;
  supportsTerminal?: boolean;
  supportsReview?: boolean;
  themeTarget: "dark" | "light";
  shortcuts: {
    newTask: string;
    openWorkspace: string;
    toggleSidebar: string;
    toggleTerminal: string;
  };
  handlers: QuickPickCommandHandlers;
}

export function createQuickPickCommands({
  allowOpenWorkspace,
  isSidebarVisible,
  hasActiveSession = true,
  supportsEmbeddedBrowser = true,
  supportsTerminal = true,
  supportsReview = true,
  themeTarget,
  shortcuts,
  handlers,
}: CreateQuickPickCommandsOptions): QuickPickCommand[] {
  const commands: QuickPickCommand[] = [
    {
      id: "new-task",
      sectionId: "suggested",
      titleId: "quickPick.command.newTask",
      icon: "message",
      shortcut: shortcuts.newTask,
      keywords: ["new", "task", "session", "/new", "任务", "新任务", "新建任务", "新会话"],
      run: handlers.createTask,
    },
    {
      id: "open-workspace",
      sectionId: "suggested",
      titleId: "quickPick.command.openWorkspace",
      icon: "folder",
      shortcut: shortcuts.openWorkspace,
      keywords: ["open", "workspace", "folder", "project", "打开", "文件夹", "项目"],
      disabled: !allowOpenWorkspace,
      run: handlers.openWorkspace,
    },
    {
      id: "suggested-settings",
      sectionId: "suggested",
      titleId: "quickPick.command.settings",
      icon: "settings",
      keywords: ["settings", "preferences", "配置", "设置"],
      run: handlers.openSettings,
    },
    ...(handlers.openPiSideChat
      ? [
          {
            id: "pi-side-chat",
            sectionId: "chat",
            titleId: "quickPick.command.piSideChat",
            title: {
              zh: "侧边小聊 (/btw)",
              en: "Side Chat (/btw)",
            },
            icon: "sideChat",
            keywords: [
              "btw",
              "/btw",
              "side",
              "side chat",
              "sidechat",
              "ask",
              "question",
              "pi",
              "侧边",
              "小聊",
              "问答",
              "旁白",
            ],
            run: handlers.openPiSideChat,
          } satisfies QuickPickCommand,
        ]
      : []),
    ...(handlers.openPiBranchTree
      ? [
          {
            id: "pi-branch-tree",
            sectionId: "chat",
            titleId: "quickPick.command.piBranchTree",
            title: {
              zh: "打开分支树 (/tree)",
              en: "Open Branch Tree (/tree)",
            },
            icon: "branchTree",
            keywords: [
              "tree",
              "/tree",
              "branch",
              "fork",
              "rewind",
              "dag",
              "pi",
              "分支",
              "分支树",
              "分叉",
              "回退",
            ],
            disabled: !hasActiveSession,
            run: handlers.openPiBranchTree,
          } satisfies QuickPickCommand,
        ]
      : []),
    ...(handlers.compactPiContext
      ? [
          {
            id: "pi-compact-context",
            sectionId: "chat",
            titleId: "quickPick.command.piCompact",
            title: {
              zh: "压缩上下文 (/compact)",
              en: "Compact Context (/compact)",
            },
            icon: "compact",
            keywords: [
              "compact",
              "/compact",
              "compress",
              "context",
              "summarize",
              "pi",
              "压缩",
              "上下文",
              "总结",
            ],
            disabled: !hasActiveSession,
            run: handlers.compactPiContext,
          } satisfies QuickPickCommand,
        ]
      : []),
    ...(handlers.exportPiHtml
      ? [
          {
            id: "pi-export-html",
            sectionId: "chat",
            titleId: "quickPick.command.piExportHtml",
            title: {
              zh: "导出 HTML (/export)",
              en: "Export HTML (/export)",
            },
            icon: "export",
            keywords: [
              "export",
              "/export",
              "html",
              "download",
              "archive",
              "pi",
              "导出",
              "离线",
              "存档",
            ],
            disabled: !hasActiveSession,
            run: handlers.exportPiHtml,
          } satisfies QuickPickCommand,
        ]
      : []),
    {
      id: "toggle-sidebar",
      sectionId: "panels",
      titleId: "quickPick.command.toggleSidebar",
      icon: isSidebarVisible ? "sidebarClose" : "sidebarOpen",
      shortcut: shortcuts.toggleSidebar,
      keywords: ["sidebar", "left sidebar", "toggle sidebar", "侧栏", "侧边栏", "切换侧栏"],
      run: handlers.toggleSidebar,
    },
    {
      id: "toggle-terminal",
      sectionId: "panels",
      titleId: "quickPick.command.toggleTerminal",
      icon: "terminal",
      shortcut: shortcuts.toggleTerminal,
      keywords: ["terminal", "shell", "console", "终端"],
      run: handlers.toggleTerminal,
    },
    ...(supportsEmbeddedBrowser
      ? [
          {
            id: "toggle-preview",
            sectionId: "panels",
            titleId: "quickPick.command.togglePreview",
            icon: "browser",
            keywords: [
              "preview",
              "browser",
              "web",
              "show",
              "hide",
              "预览",
              "浏览器",
              "网页",
              "显示",
              "隐藏",
            ],
            run: handlers.togglePreview,
          } satisfies QuickPickCommand,
        ]
      : []),
    {
      id: "add-terminal-tab",
      sectionId: "panels",
      titleId: "quickPick.command.addTerminalTab",
      icon: "terminal",
      keywords: ["add", "terminal", "tab", "new terminal", "添加终端", "终端标签"],
      run: handlers.openTerminalTab,
    },
    ...(supportsEmbeddedBrowser
      ? [
          {
            id: "add-browser-tab",
            sectionId: "panels",
            titleId: "quickPick.command.addBrowserTab",
            icon: "browser",
            keywords: ["add", "browser", "tab", "preview", "添加浏览器", "浏览器标签"],
            run: handlers.openBrowserTab,
          } satisfies QuickPickCommand,
        ]
      : []),
    {
      id: "add-review-tab",
      sectionId: "panels",
      titleId: "quickPick.command.addReviewTab",
      icon: "diff",
      keywords: ["add", "review", "diff", "changes", "git", "添加审查", "审查标签", "变更"],
      run: handlers.openReviewTab,
    },
    ...(handlers.openPiModelsCredentialsSettings
      ? [
          {
            id: "pi-models-credentials-settings",
            sectionId: "configure",
            titleId: "quickPick.command.piModelsCredentials",
            title: {
              zh: "打开 Pi 模型与凭据设置",
              en: "Open Pi Models & Credentials Settings",
            },
            icon: "models",
            keywords: [
              "pi",
              "model",
              "models",
              "credentials",
              "auth",
              "api key",
              "oauth",
              "provider",
              "模型",
              "凭据",
              "密钥",
              "登录",
            ],
            run: handlers.openPiModelsCredentialsSettings,
          } satisfies QuickPickCommand,
        ]
      : []),
    ...(handlers.openPiModelsThinkingSettings
      ? [
          {
            id: "pi-models-thinking-settings",
            sectionId: "configure",
            titleId: "settings.modelsThinking.title",
            icon: "models",
            keywords: [
              "pi",
              "model",
              "models",
              "thinking",
              "effort",
              "provider",
              "模型",
              "思考",
              "供应商",
            ],
            run: handlers.openPiModelsThinkingSettings,
          } satisfies QuickPickCommand,
        ]
      : []),
    {
      id: "skills-settings",
      sectionId: "configure",
      titleId: "quickPick.command.skills",
      title: {
        zh: "打开 Pi 扩展与技能设置",
        en: "Open Pi Extensions & Skills Settings",
      },
      icon: "skills",
      keywords: [
        "pi",
        "extensions",
        "extension",
        "skills",
        "skill",
        "prompts",
        "packages",
        "配置",
        "扩展",
        "技能",
        "插件",
      ],
      run: handlers.openSkillsSettings,
    },
    {
      id: "mcp-settings",
      sectionId: "configure",
      titleId: "quickPick.command.mcpServers",
      icon: "mcp",
      keywords: ["mcp", "server", "servers", "tools", "codemode", "MCP", "服务器", "工具"],
      run: handlers.openMcpSettings,
    },
    ...(handlers.openAppearanceSettings
      ? [
          {
            id: "appearance-settings",
            sectionId: "configure",
            titleId: "quickPick.command.appearance",
            title: {
              zh: "打开外观与主题设置",
              en: "Open Appearance & Theme Settings",
            },
            icon: "appearance",
            keywords: ["appearance", "theme", "font", "code", "ui", "外观", "主题", "字体", "界面"],
            run: handlers.openAppearanceSettings,
          } satisfies QuickPickCommand,
        ]
      : []),
    {
      id: "switch-theme",
      sectionId: "configure",
      titleId:
        themeTarget === "dark"
          ? "quickPick.command.switchThemeToDark"
          : "quickPick.command.switchThemeToLight",
      icon: themeTarget === "dark" ? "themeDark" : "themeLight",
      keywords: ["theme", "dark", "light", "主题", "深色", "浅色"],
      run: handlers.switchTheme,
    },
    {
      id: "settings",
      sectionId: "configure",
      titleId: "quickPick.command.settings",
      icon: "settings",
      keywords: ["settings", "preferences", "配置", "设置"],
      run: handlers.openSettings,
    },
  ];

  if (handlers.reloadExtensions) {
    commands.push({
      id: "reload-extensions",
      sectionId: "app",
      titleId: "quickPick.command.reloadExtensions",
      icon: "reload",
      keywords: ["extension", "extensions", "reload", "plugin", "扩展", "重新加载", "插件"],
      run: handlers.reloadExtensions,
    });
  }

  if (handlers.openExtensionLogs) {
    commands.push({
      id: "open-extension-logs",
      sectionId: "app",
      titleId: "quickPick.command.openExtensionLogs",
      icon: "logs",
      keywords: ["extension", "extensions", "logs", "console", "plugin", "扩展", "日志", "插件"],
      run: handlers.openExtensionLogs,
    });
  }

  return commands.filter(
    (command) =>
      (supportsTerminal ||
        (command.id !== "toggle-terminal" && command.id !== "add-terminal-tab")) &&
      (supportsReview || command.id !== "add-review-tab"),
  );
}

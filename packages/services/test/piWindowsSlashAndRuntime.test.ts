import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mergePiSlashCommands } from "@zcode/shared/pi-config";
import { createPiConfigService } from "#src/pi-config/adapters/piConfigService.js";
import { extractStaticRegisteredCommandsFromSource } from "#src/pi-config/adapters/piExtensionStaticScanner.js";
import { readPiDiskSlashCommandEntries } from "#src/pi-config/adapters/piResourcesStore.js";
import { resolveNpmCliLaunch } from "#src/pi-config/adapters/piRuntimeManager.js";
import { listPiSkills } from "#src/pi-config/adapters/piSkillsPromptsStore.js";
import { buildSafePiPackageArgs } from "#src/pi-config/domain/piConfigHelpers.js";
import { createPiAgentService } from "#src/pi-runtime/adapters/piAgentService.js";
import {
  resolveDefaultManagedRuntimeDir,
  resolvePiAgentDir,
} from "#src/pi-runtime/adapters/piDiscover.js";
import { PiModelCatalog } from "#src/pi-runtime/adapters/piModelCatalog.js";
import { PiRpcClient } from "#src/pi-runtime/adapters/piRpcClient.js";
import { PiWorkspaceHub } from "#src/pi-runtime/adapters/piWorkspaceHub.js";

const FAKE_PI_PATH = fileURLToPath(new URL("./fixtures/fake-pi/fake-pi.mjs", import.meta.url));

describe("Pi Windows slash command parity & runtime fixes", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("seeds global extension commands from PiModelCatalog.runProbe() and invalidates slashCache on catalog update & live client attach", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "pi-win-slash-catalog-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));
    const agentDir = path.join(tmpRoot, "agent");
    const workspaceDir = path.join(tmpRoot, "workspace");
    await mkdir(agentDir, { recursive: true });
    await mkdir(workspaceDir, { recursive: true });

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      ZCODE_TEST_PI: FAKE_PI_PATH,
    };
    const catalog = new PiModelCatalog({ env });
    cleanups.push(() => catalog.dispose());

    const liveChangeListeners = new Set<
      (event: { workspacePath?: string; workspaceIdentity?: string }) => void
    >();
    let liveCommands: Array<{
      name: string;
      description?: string;
      source: "extension" | "prompt" | "skill";
    }> = [];
    const fakeAgentService = {
      listDynamicCommands: vi.fn(async () => liveCommands),
      onDynamicCommandsChanged: (
        listener: (event: { workspacePath?: string; workspaceIdentity?: string }) => void,
      ) => {
        liveChangeListeners.add(listener);
        return () => {
          liveChangeListeners.delete(listener);
        };
      },
    } as unknown as Parameters<typeof createPiConfigService>[0]["agentService"];

    const configService = createPiConfigService({
      catalog,
      agentService: fakeAgentService,
      env,
    });
    cleanups.push(() => configService.dispose());

    const changeAreas: string[] = [];
    const changeSub = configService.onDidChange((e) => changeAreas.push(e.area));
    cleanups.push(() => changeSub.dispose());

    // 1. 首次查询：目录未探测且无活体客户端，不应把 5 分钟缓存锁死。
    const beforeProbe = await configService.listSlashCommands({ workspacePath: workspaceDir });
    expect(beforeProbe.some((c) => c.name === "audit")).toBe(false);

    // 2. PiModelCatalog 探测完成后，自动携带 fake-pi 的 get_commands 扩展命令并失效 slashCache + 广播 resources 变更。
    await catalog.refresh(workspaceDir);
    expect(catalog.getSnapshot().commandsProbed).toBe(true);
    expect((catalog.getSnapshot().commands ?? []).some((c) => c.source === "extension")).toBe(true);
    expect(changeAreas).toContain("resources");

    const afterCatalog = await configService.listSlashCommands({ workspacePath: workspaceDir });
    const catalogExtCmd = (catalog.getSnapshot().commands ?? []).find(
      (c) => c.source === "extension",
    );
    expect(catalogExtCmd).toBeDefined();
    expect(
      afterCatalog.some((c) => c.name === catalogExtCmd!.name && c.source === "extension"),
    ).toBe(true);

    // 3. 活体 PiRpcClient 就绪或 /reload 重启触发 onDynamicCommandsChanged 后，即使仍在 5 分钟 TTL 内也立即刷新为最新扩展命令。
    liveCommands = [
      { name: "win-live-ext", description: "Live extension command", source: "extension" },
    ];
    for (const listener of liveChangeListeners) {
      listener({ workspacePath: workspaceDir });
    }
    const afterLive = await configService.listSlashCommands({ workspacePath: workspaceDir });
    expect(
      afterLive.some(
        (c) => c.name === "win-live-ext" && c.descriptionEn === "Live extension command",
      ),
    ).toBe(true);
  });

  it("matches PiWorkspaceHub buckets across Windows drive-letter casing, slash styles, and workspaceIdentity while preserving identity isolation", () => {
    const catalog = new PiModelCatalog();
    cleanups.push(() => catalog.dispose());
    const hub = new PiWorkspaceHub({ catalog, platform: "win32" });
    cleanups.push(() => hub.disposeAllAndWait());

    const bucket = hub.getOrCreateWorkspace({
      workspacePath: "C:\\Users\\Alice\\Repo",
      workspaceIdentity: "local:proj-a",
    });
    const fakeClient = { alive: true } as unknown as PiRpcClient;
    const ctrl = hub.createSessionController(bucket, { sessionId: "sess-win-1" });
    vi.spyOn(ctrl, "getLiveClient").mockReturnValue(fakeClient);

    // 精确 workspaceIdentity 命中
    expect(hub.findLiveClientForWorkspace("C:\\Users\\Alice\\Repo", "local:proj-a")).toBe(
      fakeClient,
    );
    // 仅传 workspacePath 且盘符小写、正斜杠、带尾部斜杠，也能回退命中同一工作区活体客户端
    expect(hub.findLiveClientForWorkspace("c:/users/alice/repo/")).toBe(fakeClient);
    // 不同 workspaceIdentity 保持隔离，绝不串桶
    expect(hub.findLiveClientForWorkspace("C:\\Users\\Alice\\Repo", "local:proj-b")).toBeNull();
  });

  it("resolves Windows agentDir using USERPROFILE over MSYS HOME and expands leading ~ in PI_CODING_AGENT_DIR", () => {
    expect(
      resolvePiAgentDir(
        {
          HOME: "/c/Users/Alice",
          USERPROFILE: "C:\\Users\\Alice",
        },
        "win32",
      ),
    ).toBe("C:\\Users\\Alice\\.pi\\agent");

    expect(
      resolvePiAgentDir(
        {
          PI_CODING_AGENT_DIR: "~/my-pi-agent",
          USERPROFILE: "C:\\Users\\Alice",
        },
        "win32",
      ),
    ).toBe("C:\\Users\\Alice\\my-pi-agent");

    expect(
      resolveDefaultManagedRuntimeDir(
        {
          LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
          USERPROFILE: "C:\\Users\\Alice",
        },
        "win32",
      ),
    ).toBe("C:\\Users\\Alice\\AppData\\Local\\zcode-pi-runtime");
  });

  it("statically extracts CRLF registerCommand declarations, package manifests, nested skills, symlinked prompts, and Windows skill disable patterns", async () => {
    const crlfSource = [
      "export default function ext(pi) {",
      '  pi.registerCommand("dsh-compact", {',
      '    description: "Compact with DSH rules",',
      "    handler: async () => {},",
      "  });",
      "  api.registerCommand('memory', {",
      "    description: 'Search supermemory',",
      "  });",
      "}",
    ].join("\r\n");

    expect(extractStaticRegisteredCommandsFromSource(crlfSource)).toEqual([
      { name: "dsh-compact", description: "Compact with DSH rules" },
      { name: "memory", description: "Search supermemory" },
    ]);

    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "pi-win-static-scan-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));
    const agentDir = path.join(tmpRoot, "agent");
    const workspaceDir = path.join(tmpRoot, "workspace");
    const localPluginDir = path.join(agentDir, "plugins", "my-plugin");

    await mkdir(path.join(localPluginDir, "prompts"), { recursive: true });
    await mkdir(path.join(localPluginDir, "skills", "nested-group", "pkg-skill"), {
      recursive: true,
    });
    await mkdir(path.join(agentDir, "skills", "disabled-win"), { recursive: true });
    await mkdir(path.join(agentDir, "skills", "enabled-win"), { recursive: true });
    await mkdir(path.join(agentDir, "prompts"), { recursive: true });
    await mkdir(path.join(workspaceDir, ".pi"), { recursive: true });

    await writeFile(
      path.join(localPluginDir, "package.json"),
      JSON.stringify({
        name: "my-plugin",
        pi: {
          extensions: ["./index.ts"],
          prompts: ["./prompts"],
          skills: ["./skills"],
        },
      }),
      "utf8",
    );
    await writeFile(path.join(localPluginDir, "index.ts"), crlfSource, "utf8");
    await writeFile(
      path.join(localPluginDir, "prompts", "ReleaseNote.MD"),
      "---\r\ndescription: Generate release note\r\n---\r\nWrite release notes.\r\n",
      "utf8",
    );
    await writeFile(
      path.join(localPluginDir, "skills", "nested-group", "pkg-skill", "SKILL.md"),
      "---\r\nname: pkg-skill\r\ndescription: Nested package skill\r\n---\r\nHelp.\r\n",
      "utf8",
    );
    await writeFile(
      path.join(agentDir, "skills", "disabled-win", "SKILL.md"),
      "---\nname: disabled-win\ndescription: Should be disabled\n---\nBody\n",
      "utf8",
    );
    await writeFile(
      path.join(agentDir, "skills", "enabled-win", "SKILL.md"),
      "---\nname: enabled-win\ndescription: Should be enabled\n---\nBody\n",
      "utf8",
    );
    const realPromptTarget = path.join(tmpRoot, "linked-prompt.md");
    await writeFile(realPromptTarget, "---\ndescription: Linked prompt\n---\nBody\n", "utf8");
    await symlink(realPromptTarget, path.join(agentDir, "prompts", "linked.md")).catch(() => {});

    await writeFile(
      path.join(agentDir, "settings.json"),
      JSON.stringify({
        packages: ["./plugins/my-plugin"],
        extensions: ["-builtin:mcp"],
        skills: ["-skills\\DISABLED-WIN"],
      }),
      "utf8",
    );

    const skills = await listPiSkills(agentDir, workspaceDir, tmpRoot, "win32");
    expect(skills.find((s) => s.name === "disabled-win")?.enabled).toBe(false);
    expect(skills.find((s) => s.name === "enabled-win")?.enabled).toBe(true);

    const disk = await readPiDiskSlashCommandEntries(agentDir, workspaceDir, { platform: "win32" });
    expect(disk.disabledBuiltins.has("mcp")).toBe(true);
    expect(disk.entries.some((e) => e.name === "dsh-compact" && e.source === "extension")).toBe(
      true,
    );
    expect(disk.entries.some((e) => e.name === "memory" && e.source === "extension")).toBe(true);
    expect(disk.entries.some((e) => e.name === "ReleaseNote" && e.source === "prompt")).toBe(true);
    expect(disk.entries.some((e) => e.name === "skill:pkg-skill" && e.source === "skill")).toBe(
      true,
    );
    expect(disk.entries.some((e) => e.name === "skill:disabled-win")).toBe(false);
    expect(disk.entries.some((e) => e.name === "skill:enabled-win")).toBe(true);
  });

  it("allows spaces in local Windows package paths while blocking remote spaces & option injection, and allows extension /mcp override", () => {
    expect(
      buildSafePiPackageArgs("install", "C:\\Users\\John Doe\\my-pi-plugin", "global"),
    ).toEqual(["install", "C:\\Users\\John Doe\\my-pi-plugin"]);

    expect(() => buildSafePiPackageArgs("install", "npm:bad pkg", "global")).toThrow();
    expect(() => buildSafePiPackageArgs("install", "--evil-flag", "global")).toThrow();

    const merged = mergePiSlashCommands(
      [{ name: "mcp", description: "Manage MCP adapter", source: "extension" }],
      { disabledBuiltins: new Set(["mcp"]) },
    );
    expect(merged.find((c) => c.name === "mcp")).toMatchObject({
      name: "mcp",
      source: "extension",
      descriptionEn: "Manage MCP adapter",
    });
  });

  it("resolves Windows npm launch safely (npm.exe, npm.cmd -> npm-cli.js, or ComSpec fallback) without bare npm", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "pi-win-npm-launch-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));

    // Case 1: bare npm.cmd (no npm-cli.js) -> ComSpec /d /s /c fallback
    const cmdOnlyDir = path.join(tmpRoot, "cmd-only");
    await mkdir(cmdOnlyDir, { recursive: true });
    await writeFile(path.join(cmdOnlyDir, "npm.cmd"), "@echo off\r\necho npm\r\n", "utf8");
    const comspecLaunch = resolveNpmCliLaunch(
      "win32",
      { PATH: cmdOnlyDir, ComSpec: "C:\\Windows\\System32\\cmd.exe", ProgramFiles: tmpRoot },
      ["install", "--prefix", "C:\\Users\\John Doe\\runtime"],
    );
    expect(comspecLaunch.command).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(comspecLaunch.verbatimArgs).toBe(true);
    expect(comspecLaunch.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);

    // Case 2: Volta-style npm.exe
    const exeDir = path.join(tmpRoot, "volta-bin");
    await mkdir(exeDir, { recursive: true });
    await writeFile(path.join(exeDir, "npm.exe"), "stub", "utf8");
    const exeLaunch = resolveNpmCliLaunch("win32", { PATH: exeDir, ProgramFiles: tmpRoot }, [
      "install",
    ]);
    expect(exeLaunch.command).toBe(path.join(exeDir, "npm.exe"));
    expect(exeLaunch.args).toEqual(["install"]);
  });

  it("handles first-input !!cmd inline bash on a newly created session without triggering an LLM prompt", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "pi-win-first-bash-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));
    const agentDir = path.join(tmpRoot, "agent");
    const workspaceDir = path.join(tmpRoot, "workspace");
    await mkdir(agentDir, { recursive: true });
    await mkdir(workspaceDir, { recursive: true });

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      ZCODE_TEST_PI: FAKE_PI_PATH,
    };
    const agentService = createPiAgentService({ env });
    cleanups.push(() => agentService.disposeAllAndWait());

    const bashSpy = vi.spyOn(PiRpcClient.prototype, "bash");
    const promptSpy = vi.spyOn(PiRpcClient.prototype, "prompt");

    const ack = await agentService.sendConversationCommandV4({
      workspacePath: workspaceDir,
      envelope: {
        type: "createSession",
        sessionId: null,
        commandId: "cmd-first-bash-1",
        clientId: "client-1",
        clientSeq: 1,
        issuedAt: Date.now(),
        payload: {
          workspaceId: workspaceDir,
          firstInput: {
            text: "!!echo first-bash-ok",
          },
        },
      },
    });

    expect(ack.status).toBe("accepted");
    expect(bashSpy).toHaveBeenCalledWith("echo first-bash-ok", true);
    expect(promptSpy).not.toHaveBeenCalled();
  });
});

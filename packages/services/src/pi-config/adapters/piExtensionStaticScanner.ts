/**
 * 零子进程静态扫描 Pi 扩展与插件包（adapters 层）：
 * - 在 Pi RPC 进程尚未拉起（草稿/空闲态）且 `PiModelCatalog` 尚未完成探测前，
 *   直接从磁盘读取 `<agentDir>/extensions`、`<ws>/.pi/extensions` 与 `settings.json` 中的 `extensions` / `packages`；
 * - 解析 `package.json` 的 `pi.{extensions,prompts,skills}`，静态提取 `registerCommand("name", { description })`
 *   以及包自带的 prompts 与 skills，兼容 Windows `\r\n` 与路径分隔符；
 * - 一旦活体 Pi RPC 客户端或目录探针就绪，实时 `get_commands` 结果会优先生效并覆盖静态兜底。
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { resolvePiHomeDir } from "#src/pi-runtime/index.js";
import { isPlainRecord, stripBom } from "../domain/piConfigHelpers.js";
import { readPiJsonObject } from "./piAtomicFile.js";
import { scanPromptsDir, scanSkillsDir } from "./piSkillsPromptsStore.js";

const MAX_EXTENSION_FILE_BYTES = 512 * 1024;
const EXTENSION_FILE_RE = /\.(?:[cm]?js|[cm]?ts)$/i;

export interface PiDiskSlashCommandEntry {
  readonly name: string;
  readonly description?: string | undefined;
  readonly source: "extension" | "prompt" | "skill";
}

function normalizePathKey(p: string, platform: NodeJS.Platform): string {
  const resolved = path.resolve(p);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

function expandTildeAndResolve(
  raw: string,
  baseDir: string,
  env: NodeJS.ProcessEnv | undefined,
  platform: NodeJS.Platform,
): string {
  const trimmed = raw.trim();
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  if (trimmed === "~") return resolvePiHomeDir(env, platform);
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return pathApi.join(resolvePiHomeDir(env, platform), trimmed.slice(2));
  }
  return pathApi.isAbsolute(trimmed) ? pathApi.normalize(trimmed) : path.resolve(baseDir, trimmed);
}

/**
 * 从 TS/JS 扩展源码中静态提取 `registerCommand("name", { description: "..." })` 声明。
 * 兼容 Windows CRLF (`\r\n`)、单引号/双引号/无插值反引号、多行选项对象与任意接收器名（`pi.`/`api.` 等）。
 */
export function extractStaticRegisteredCommandsFromSource(
  rawSource: string,
): Array<{ readonly name: string; readonly description?: string | undefined }> {
  const source = stripBom(rawSource);
  const results: Array<{ readonly name: string; readonly description?: string | undefined }> = [];
  const seen = new Set<string>();
  const callRe = /\bregisterCommand\s*\(\s*(['"`])([A-Za-z0-9][A-Za-z0-9._:-]{0,63})\1\s*,/g;

  for (const match of source.matchAll(callRe)) {
    const rawName = match[2]?.trim();
    if (!rawName) continue;
    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;

    // 向后截取有限窗口提取 `description: "..."`（跨多行且兼容 `\r\n`）。
    const startIdx = (match.index ?? 0) + match[0].length;
    const windowText = source.slice(startIdx, startIdx + 800);
    let description: string | undefined;
    const descMatch =
      /\bdescription\s*:\s*(?:"((?:[^"\\\r\n]|\\.)*)"|'((?:[^'\\\r\n]|\\.)*)'|`([^`$\\]*)`)/.exec(
        windowText,
      );
    const rawDesc = descMatch?.[1] ?? descMatch?.[2] ?? descMatch?.[3];
    if (rawDesc !== undefined) {
      const cleaned = rawDesc
        .replace(/\\(["'\\])/g, "$1")
        .replace(/\r?\n/g, " ")
        .trim();
      if (cleaned) description = cleaned;
    }

    seen.add(key);
    results.push({ name: rawName, ...(description ? { description } : {}) });
  }
  return results;
}

function parseNpmPackageName(spec: string): string | null {
  const body = spec.slice("npm:".length).trim();
  if (!body) return null;
  if (body.startsWith("@")) {
    const slashIdx = body.indexOf("/");
    if (slashIdx <= 1) return null;
    const atVersionIdx = body.indexOf("@", slashIdx + 1);
    return atVersionIdx > 0 ? body.slice(0, atVersionIdx) : body;
  }
  const atVersionIdx = body.indexOf("@");
  return atVersionIdx > 0 ? body.slice(0, atVersionIdx) : body;
}

function parseGitInstallRelParts(spec: string): { host: string; repoParts: string[] } | null {
  const stripped = spec.replace(/^git:/i, "").trim();
  const withoutRef = stripped.replace(/@[^/@]+$/, "");
  const sshMatch = /^git@([^:]+):(.+)$/.exec(withoutRef);
  if (sshMatch?.[1] && sshMatch[2]) {
    const repoPath = sshMatch[2].replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
    const parts = repoPath.split("/").filter(Boolean);
    return parts.length > 0 ? { host: sshMatch[1], repoParts: parts } : null;
  }
  const withProto = /^https?:\/\/|^ssh:\/\//i.test(withoutRef)
    ? withoutRef
    : `https://${withoutRef}`;
  try {
    const url = new URL(withProto);
    const repoPath = url.pathname.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
    const parts = repoPath.split("/").filter(Boolean);
    return url.hostname && parts.length > 0 ? { host: url.hostname, repoParts: parts } : null;
  } catch {
    return null;
  }
}

function resolvePackageRootDir(
  source: string,
  scope: "global" | "project",
  agentDir: string,
  workspacePath: string | undefined,
  env: NodeJS.ProcessEnv | undefined,
  platform: NodeJS.Platform,
): string | null {
  const trimmed = source.trim();
  if (!trimmed) return null;
  const scopeBaseDir =
    scope === "project" && workspacePath?.trim() ? path.join(workspacePath, ".pi") : agentDir;

  if (trimmed.startsWith("npm:")) {
    const pkgName = parseNpmPackageName(trimmed);
    if (!pkgName) return null;
    return path.join(scopeBaseDir, "npm", "node_modules", ...pkgName.split("/"));
  }
  if (/^(?:git:|https?:\/\/|ssh:\/\/|git@)/i.test(trimmed)) {
    const parsed = parseGitInstallRelParts(trimmed);
    if (!parsed) return null;
    return path.join(scopeBaseDir, "git", parsed.host, ...parsed.repoParts);
  }
  return expandTildeAndResolve(trimmed, scopeBaseDir, env, platform);
}

async function readPiManifestArrays(dir: string): Promise<{
  extensions: string[];
  prompts: string[];
  skills: string[];
} | null> {
  const pkgPath = path.join(dir, "package.json");
  const { exists, data } = await readPiJsonObject(pkgPath, false);
  if (!exists || !isPlainRecord(data["pi"])) return null;
  const pi = data["pi"];
  const strArr = (key: string): string[] =>
    Array.isArray(pi[key])
      ? (pi[key] as unknown[]).filter((v): v is string => typeof v === "string" && v.trim() !== "")
      : [];
  return {
    extensions: strArr("extensions"),
    prompts: strArr("prompts"),
    skills: strArr("skills"),
  };
}

async function collectExtensionFilesInDir(dir: string): Promise<string[]> {
  const manifest = await readPiManifestArrays(dir);
  if (manifest && manifest.extensions.length > 0) {
    return manifest.extensions.map((rel) => path.resolve(dir, rel));
  }
  const indexCandidates = [path.join(dir, "index.ts"), path.join(dir, "index.js")];
  for (const candidate of indexCandidates) {
    const info = await stat(candidate).catch(() => null);
    if (info?.isFile()) return [candidate];
  }
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    let isFile = entry.isFile();
    let isDir = entry.isDirectory();
    if (entry.isSymbolicLink()) {
      const target = await stat(full).catch(() => null);
      isFile = target?.isFile() ?? false;
      isDir = target?.isDirectory() ?? false;
    }
    if (isFile && EXTENSION_FILE_RE.test(entry.name)) {
      files.push(full);
    } else if (isDir) {
      const subManifest = await readPiManifestArrays(full);
      if (subManifest && subManifest.extensions.length > 0) {
        for (const rel of subManifest.extensions) files.push(path.resolve(full, rel));
      } else {
        for (const idxName of ["index.ts", "index.js"]) {
          const idxPath = path.join(full, idxName);
          const idxStat = await stat(idxPath).catch(() => null);
          if (idxStat?.isFile()) {
            files.push(idxPath);
            break;
          }
        }
      }
    }
  }
  return files;
}

async function resolveExtensionTargetFiles(targetPath: string): Promise<string[]> {
  const info = await stat(targetPath).catch(() => null);
  if (!info) return [];
  if (info.isFile()) return EXTENSION_FILE_RE.test(targetPath) ? [targetPath] : [];
  if (info.isDirectory()) return collectExtensionFilesInDir(targetPath);
  return [];
}

function extractPackageSources(obj: Record<string, unknown>): string[] {
  const raw = obj["packages"];
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry === "string" && entry.trim()) {
      out.push(entry.trim());
    } else if (
      isPlainRecord(entry) &&
      typeof entry["source"] === "string" &&
      entry["source"].trim()
    ) {
      out.push(entry["source"].trim());
    }
  }
  return out;
}

function extractCustomExtensionTokens(obj: Record<string, unknown>): string[] {
  const raw = obj["extensions"];
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[])
    .filter((v): v is string => typeof v === "string")
    .map((s) => s.trim())
    .filter((s) => {
      if (!s || s.startsWith("-") || s.startsWith("!")) return false;
      const bare = s.startsWith("+") ? s.slice(1).trim() : s;
      return bare !== "" && !bare.startsWith("builtin:");
    })
    .map((s) => (s.startsWith("+") ? s.slice(1).trim() : s));
}

/** 扫描磁盘上的 Pi 扩展与已安装包，产出静态兜底的扩展命令、包自带 prompts 与 skills。 */
export async function scanPiDiskExtensionsAndPackages(input: {
  readonly agentDir: string;
  readonly workspacePath?: string | null | undefined;
  readonly globalSettings: Record<string, unknown>;
  readonly projectSettings: Record<string, unknown> | null;
  readonly enableSkillCommands: boolean;
  readonly platform?: NodeJS.Platform | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
}): Promise<PiDiskSlashCommandEntry[]> {
  const platform = input.platform ?? process.platform;
  const workspacePath = input.workspacePath?.trim() || undefined;
  const extensionDirsOrFiles: string[] = [path.join(input.agentDir, "extensions")];
  if (workspacePath) {
    extensionDirsOrFiles.push(path.join(workspacePath, ".pi", "extensions"));
  }
  for (const token of extractCustomExtensionTokens(input.globalSettings)) {
    extensionDirsOrFiles.push(expandTildeAndResolve(token, input.agentDir, input.env, platform));
  }
  if (input.projectSettings && workspacePath) {
    const projectBase = path.join(workspacePath, ".pi");
    for (const token of extractCustomExtensionTokens(input.projectSettings)) {
      extensionDirsOrFiles.push(expandTildeAndResolve(token, projectBase, input.env, platform));
    }
  }

  const packageEntries: Array<{ source: string; scope: "global" | "project" }> = [
    ...extractPackageSources(input.globalSettings).map((source) => ({
      source,
      scope: "global" as const,
    })),
    ...(input.projectSettings
      ? extractPackageSources(input.projectSettings).map((source) => ({
          source,
          scope: "project" as const,
        }))
      : []),
  ];

  const promptDirs: Array<{ dir: string; scope: "global" | "project" }> = [];
  const skillDirs: Array<{ dir: string; scope: "global" | "project" }> = [];

  for (const pkg of packageEntries) {
    const pkgRoot = resolvePackageRootDir(
      pkg.source,
      pkg.scope,
      input.agentDir,
      workspacePath,
      input.env,
      platform,
    );
    if (!pkgRoot) continue;
    const pkgStat = await stat(pkgRoot).catch(() => null);
    if (!pkgStat?.isDirectory()) continue;

    const manifest = await readPiManifestArrays(pkgRoot);
    if (manifest) {
      for (const rel of manifest.extensions) {
        extensionDirsOrFiles.push(path.resolve(pkgRoot, rel));
      }
      for (const rel of manifest.prompts) {
        promptDirs.push({ dir: path.resolve(pkgRoot, rel), scope: pkg.scope });
      }
      for (const rel of manifest.skills) {
        skillDirs.push({ dir: path.resolve(pkgRoot, rel), scope: pkg.scope });
      }
    } else {
      extensionDirsOrFiles.push(path.join(pkgRoot, "extensions"));
      extensionDirsOrFiles.push(pkgRoot);
      promptDirs.push({ dir: path.join(pkgRoot, "prompts"), scope: pkg.scope });
      skillDirs.push({ dir: path.join(pkgRoot, "skills"), scope: pkg.scope });
    }
  }

  const resolvedFileGroups = await Promise.all(
    extensionDirsOrFiles.map((target) => resolveExtensionTargetFiles(target)),
  );
  const uniqueExtFiles: string[] = [];
  const seenFiles = new Set<string>();
  for (const group of resolvedFileGroups) {
    for (const file of group) {
      const key = normalizePathKey(file, platform);
      if (seenFiles.has(key)) continue;
      seenFiles.add(key);
      uniqueExtFiles.push(file);
    }
  }

  const [extCmdGroups, pkgPromptGroups, pkgSkillGroups] = await Promise.all([
    Promise.all(
      uniqueExtFiles.map(async (filePath) => {
        const info = await stat(filePath).catch(() => null);
        if (!info?.isFile() || info.size === 0 || info.size > MAX_EXTENSION_FILE_BYTES) return [];
        const raw = await readFile(filePath, "utf8").catch(() => null);
        if (raw === null) return [];
        return extractStaticRegisteredCommandsFromSource(raw).map((cmd) => ({
          name: cmd.name,
          description: cmd.description,
          source: "extension" as const,
        }));
      }),
    ),
    Promise.all(promptDirs.map(({ dir, scope }) => scanPromptsDir(dir, scope))),
    input.enableSkillCommands
      ? Promise.all(skillDirs.map(({ dir, scope }) => scanSkillsDir(dir, scope, "pi")))
      : Promise.resolve([]),
  ]);

  const out: PiDiskSlashCommandEntry[] = [];
  for (const group of extCmdGroups) out.push(...group);
  for (const group of pkgPromptGroups) {
    for (const prompt of group) {
      out.push({
        name: prompt.name,
        description: prompt.description || undefined,
        source: "prompt",
      });
    }
  }
  for (const group of pkgSkillGroups) {
    for (const skill of group) {
      out.push({
        name: `skill:${skill.name}`,
        description: skill.description || undefined,
        source: "skill",
      });
    }
  }
  return out;
}

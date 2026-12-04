/* eslint-disable max-lines -- 文件树模型集中维护路径、排序、图片和媒体预览 source 构造。 */
import type { FileEntry, GitFileChange, GitRepositorySummary } from "@zcode/shared";
import { getPathLeaf } from "@/lib/path.js";
import { inferImageMediaType, inferMediaPreview, type CodeViewerSource } from "@/lib/codeViewer.js";

export interface WorkspaceFileTreeNode {
  path: string;
  name: string;
  type: FileEntry["type"];
  depth: number;
  isSymbolicLink?: boolean;
}

export interface WorkspaceFileTreeRow extends WorkspaceFileTreeNode {
  expanded: boolean;
  loaded: boolean;
  loading: boolean;
  error: Error | null;
  compactedPaths?: string[];
}

export type WorkspaceFileGitStatus =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "untracked"
  | "ignored";

const WORKSPACE_FILE_GIT_STATUS_PRIORITY: Record<WorkspaceFileGitStatus, number> = {
  ignored: 0,
  modified: 1,
  renamed: 2,
  deleted: 3,
  added: 4,
  untracked: 5,
};

const WORKSPACE_FILE_GIT_DIRECTORY_STATUS_PRIORITY: Record<WorkspaceFileGitStatus, number> = {
  added: 1,
  deleted: 1,
  renamed: 1,
  untracked: 1,
  modified: 2,
  ignored: 3,
};

const WINDOWS_DRIVE_PATH_RE = /^[a-zA-Z]:(?:\/|$)/;

function isWindowsDriveOrUncPath(normalizedPath: string): boolean {
  return WINDOWS_DRIVE_PATH_RE.test(normalizedPath) || normalizedPath.startsWith("//");
}

function normalizeForRelativePath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  // 修复原因：Windows 上 Git 与 Electron 对话框可能返回不同大小写的盘符（c:/ vs C:/），
  // 统一将盘符字母规范为大写，同时保留后续目录/文件名原样大小写以不影响展示。
  return WINDOWS_DRIVE_PATH_RE.test(normalized)
    ? `${normalized[0]!.toUpperCase()}${normalized.slice(1)}`
    : normalized;
}

function normalizeForPathComparison(path: string): string {
  const normalized = normalizeForRelativePath(path);
  // Windows 盘符与 UNC 路径在文件系统上大小写不敏感；比较前缀/相等/目录归属时统一小写兜底。
  return isWindowsDriveOrUncPath(normalized) ? normalized.toLowerCase() : normalized;
}

function normalizeForGitStatusPath(path: string): string {
  return normalizeForRelativePath(path);
}

function resolveWorkspacePathSeparator(workspacePath: string, fallbackPath: string): "\\" | "/" {
  // 修复原因：statusByPath 等规范化键已把反斜杠转为正斜杠；若按子路径判断是否用反斜杠，
  // Windows 上会把父目录拼成 "C:\repo/src"，导致 childrenByDirectory.get 全部失配、已删文件消失。
  // 应优先以 workspacePath 自身的分隔符为准，再回退到 fallbackPath。
  if (workspacePath.includes("\\") && !workspacePath.includes("/")) {
    return "\\";
  }
  if (workspacePath.includes("/") && !workspacePath.includes("\\")) {
    return "/";
  }
  return fallbackPath.includes("\\") && !fallbackPath.includes("/") ? "\\" : "/";
}

function trimWorkspaceRootTrailingSeparators(workspacePath: string): string {
  const trimmed = workspacePath.replace(/[\\/]+$/, "");
  if (/^[a-zA-Z]:$/.test(trimmed)) {
    return `${trimmed}${workspacePath.includes("\\") ? "\\" : "/"}`;
  }
  return trimmed;
}

function stripWorkspacePrefixPreservingCase(
  workspacePath: string,
  targetPath: string,
): string | null {
  const normalizedWorkspacePath = normalizeForRelativePath(workspacePath);
  const normalizedTargetPath = normalizeForRelativePath(targetPath);
  const exactPrefix = `${normalizedWorkspacePath}/`;
  if (normalizedTargetPath.startsWith(exactPrefix)) {
    return normalizedTargetPath.slice(exactPrefix.length);
  }

  const comparedWorkspacePath = normalizeForPathComparison(workspacePath);
  const comparedTargetPath = normalizeForPathComparison(targetPath);
  const comparedPrefix = `${comparedWorkspacePath}/`;
  if (!comparedTargetPath.startsWith(comparedPrefix)) {
    return null;
  }

  // 当大小写转换未改变 UTF-16 长度时直接按原前缀长度切分，保留子路径真实大小写。
  if (
    comparedWorkspacePath.length === normalizedWorkspacePath.length &&
    comparedTargetPath.length === normalizedTargetPath.length
  ) {
    return normalizedTargetPath.slice(exactPrefix.length);
  }

  const workspaceSegments = normalizedWorkspacePath.split("/").filter(Boolean);
  const targetSegments = normalizedTargetPath.split("/").filter(Boolean);
  return targetSegments.slice(workspaceSegments.length).join("/");
}

function resolveWorkspaceFileGitStatus(
  change: Pick<GitFileChange, "isUntracked" | "kind" | "section">,
): WorkspaceFileGitStatus {
  if (change.isUntracked || change.section === "untracked") {
    return "untracked";
  }

  return change.kind;
}

export function buildWorkspaceFileGitStatusByPath(
  changes: readonly Pick<GitFileChange, "path" | "isUntracked" | "kind" | "section">[],
): Map<string, WorkspaceFileGitStatus> {
  const statusByPath = new Map<string, WorkspaceFileGitStatus>();

  for (const change of changes) {
    const pathKey = normalizeForGitStatusPath(change.path);
    const nextStatus = resolveWorkspaceFileGitStatus(change);
    const existingStatus = statusByPath.get(pathKey);
    // 修复：文件树之前把 Git 改动统一压成 M/U，导致 staged added/deleted/renamed
    // 在树里丢失真实状态。这里保留优先级更高的状态，兼容同一文件同时存在 staged/unstaged 记录。
    if (
      existingStatus &&
      WORKSPACE_FILE_GIT_STATUS_PRIORITY[existingStatus] >=
        WORKSPACE_FILE_GIT_STATUS_PRIORITY[nextStatus]
    ) {
      continue;
    }

    statusByPath.set(pathKey, nextStatus);
  }

  return statusByPath;
}

export function isWorkspaceFileTreeGitStatusAvailable(
  summary: Pick<GitRepositorySummary, "isGitAvailable" | "isRepository">,
): boolean {
  // 修复：`getChanges()` 在非 Git workspace 里也会返回空数组，不能把“读取成功”
  // 当成 Git 状态可用。文件树只在 Git 可执行且当前 workspace 属于仓库时展示变更过滤。
  return summary.isGitAvailable && summary.isRepository;
}

export function getWorkspaceFileGitStatus(
  statusByPath: ReadonlyMap<string, WorkspaceFileGitStatus>,
  filePath: string,
): WorkspaceFileGitStatus | null {
  const normalized = normalizeForGitStatusPath(filePath);
  const direct = statusByPath.get(normalized);
  if (direct !== undefined) {
    return direct;
  }

  if (isWindowsDriveOrUncPath(normalized)) {
    const comparedTarget = normalized.toLowerCase();
    for (const [candidatePath, status] of statusByPath) {
      if (normalizeForPathComparison(candidatePath) === comparedTarget) {
        return status;
      }
    }
  }

  return null;
}

export function buildWorkspaceFileIgnoredPathSet(paths: readonly string[]): Set<string> {
  return new Set(paths.map((path) => normalizeForGitStatusPath(path)));
}

export function isWorkspaceFileGitIgnored(
  ignoredPathSet: ReadonlySet<string>,
  filePath: string,
): boolean {
  const normalized = normalizeForGitStatusPath(filePath);
  if (ignoredPathSet.has(normalized)) {
    return true;
  }

  if (isWindowsDriveOrUncPath(normalized)) {
    const comparedTarget = normalized.toLowerCase();
    for (const candidatePath of ignoredPathSet) {
      if (normalizeForPathComparison(candidatePath) === comparedTarget) {
        return true;
      }
    }
  }

  return false;
}

export function isWorkspaceFileTreeDeletedFile(
  row: Pick<WorkspaceFileTreeRow, "type">,
  gitStatus: WorkspaceFileGitStatus | null | undefined,
): boolean {
  return row.type !== "directory" && gitStatus === "deleted";
}

export function isWorkspaceFileTreeAutoFlattenableDirectory(
  node: Pick<WorkspaceFileTreeNode, "type" | "isSymbolicLink"> | undefined,
): node is WorkspaceFileTreeNode {
  // 软链接目录可以展示并手动进入，但不能参与空目录链自动展开；
  // self/parent symlink 会让路径字符串去重失效，持续加载 linked-dir/linked-dir/...。
  return node?.type === "directory" && node.isSymbolicLink !== true;
}

export function getWorkspaceDirectoryGitStatuses(
  statusByPath: ReadonlyMap<string, WorkspaceFileGitStatus>,
  directoryPath: string,
): WorkspaceFileGitStatus[] {
  const comparedDirectoryPath = normalizeForPathComparison(directoryPath);
  const directoryPrefix = `${comparedDirectoryPath}/`;
  const statuses = new Set<WorkspaceFileGitStatus>();

  for (const [path, status] of statusByPath) {
    if (!normalizeForPathComparison(path).startsWith(directoryPrefix)) {
      continue;
    }

    statuses.add(status);
  }

  return [...statuses].sort(
    (left, right) =>
      // 修复：目录 descendant 之前沿用了文件状态合并优先级，导致 U/A/D 会盖过 M。
      // VS Code 的 Git resource priority 是 modified 高于新增/删除/重命名/未跟踪，
      // 目录聚合只决定文件夹圆点样式，因此单独使用这套 decoration 优先级。
      WORKSPACE_FILE_GIT_DIRECTORY_STATUS_PRIORITY[right] -
      WORKSPACE_FILE_GIT_DIRECTORY_STATUS_PRIORITY[left],
  );
}

export function addDeletedGitStatusRowsToWorkspaceFileTree(params: {
  rootPath: string;
  childrenByDirectory: Map<string, WorkspaceFileTreeNode[]>;
  statusByPath: ReadonlyMap<string, WorkspaceFileGitStatus>;
}): Map<string, WorkspaceFileTreeNode[]> {
  let nextChildrenByDirectory: Map<string, WorkspaceFileTreeNode[]> | null = null;

  for (const [path, status] of params.statusByPath) {
    if (status !== "deleted") {
      continue;
    }

    const parentDirectory = getWorkspaceFileParentDirectory(params.rootPath, path);
    if (!parentDirectory) {
      continue;
    }

    const activeMap = nextChildrenByDirectory ?? params.childrenByDirectory;
    let resolvedParentDirectory = parentDirectory;
    let currentChildren = activeMap.get(parentDirectory) ?? null;
    if (!currentChildren && isWindowsDriveOrUncPath(normalizeForRelativePath(parentDirectory))) {
      for (const [candidateDirectory, children] of activeMap) {
        if (areWorkspaceFilePathsEqual(candidateDirectory, parentDirectory)) {
          resolvedParentDirectory = candidateDirectory;
          currentChildren = children;
          break;
        }
      }
    }
    if (!currentChildren) {
      continue;
    }

    if (currentChildren.some((child) => areWorkspaceFilePathsEqual(child.path, path))) {
      continue;
    }

    const nextChildren = [
      ...currentChildren,
      {
        path,
        name: getPathLeaf(path),
        type: "file" as const,
        depth: getWorkspaceFileDirectoryChildDepth(params.rootPath, resolvedParentDirectory),
      },
    ].sort((left, right) => {
      if (left.type !== right.type) {
        return left.type === "directory" ? -1 : 1;
      }

      return left.name.localeCompare(right.name);
    });

    // 修复：deleted 文件已不在文件系统里，单靠 readdir 无法生成行，
    // 导致文件树只能在目录上显示聚合点，看不到具体文件的 D 状态。
    nextChildrenByDirectory ??= new Map(params.childrenByDirectory);
    nextChildrenByDirectory.set(resolvedParentDirectory, nextChildren);
  }

  return nextChildrenByDirectory ?? params.childrenByDirectory;
}

export function getWorkspaceFileRelativePath(workspacePath: string, filePath: string): string {
  if (areWorkspaceFilePathsEqual(workspacePath, filePath)) {
    return ".";
  }

  const relativePath = stripWorkspacePrefixPreservingCase(workspacePath, filePath);
  if (relativePath !== null) {
    return relativePath;
  }

  return getPathLeaf(filePath);
}

export function areWorkspaceFilePathsEqual(leftPath: string, rightPath: string): boolean {
  return normalizeForPathComparison(leftPath) === normalizeForPathComparison(rightPath);
}

export function isWorkspaceFilePathInside(workspacePath: string, filePath: string): boolean {
  const comparedWorkspacePath = normalizeForPathComparison(workspacePath);
  const comparedFilePath = normalizeForPathComparison(filePath);
  return (
    comparedFilePath === comparedWorkspacePath ||
    comparedFilePath.startsWith(`${comparedWorkspacePath}/`)
  );
}

export function getWorkspaceFileAncestorDirectories(
  workspacePath: string,
  filePath: string,
): string[] {
  const relativePath = stripWorkspacePrefixPreservingCase(workspacePath, filePath);
  if (relativePath === null) {
    return [];
  }

  const relativeSegments = relativePath.split("/").filter(Boolean);
  if (relativeSegments.length <= 1) {
    return [];
  }

  const separator = resolveWorkspacePathSeparator(workspacePath, filePath);
  const basePath = workspacePath.replace(/[\\/]+$/, "");
  const ancestorSegments = relativeSegments.slice(0, -1);
  const ancestors: string[] = [];
  let currentPath = basePath;

  for (const segment of ancestorSegments) {
    currentPath = `${currentPath}${separator}${segment}`;
    ancestors.push(currentPath);
  }

  return ancestors;
}

export function getWorkspaceFileDirectoryChildDepth(
  workspacePath: string,
  directoryPath: string,
): number {
  const relativePath = stripWorkspacePrefixPreservingCase(workspacePath, directoryPath);
  if (relativePath === null) {
    return 0;
  }

  return relativePath.split("/").filter(Boolean).length;
}

export function getWorkspaceFileParentDirectory(
  workspacePath: string,
  directoryPath: string,
): string | null {
  const relativePath = stripWorkspacePrefixPreservingCase(workspacePath, directoryPath);
  if (relativePath === null) {
    return null;
  }

  const relativeSegments = relativePath.split("/").filter(Boolean);
  const parentSegments = relativeSegments.slice(0, -1);
  if (parentSegments.length === 0) {
    return trimWorkspaceRootTrailingSeparators(workspacePath);
  }

  const separator = resolveWorkspacePathSeparator(workspacePath, directoryPath);
  return `${workspacePath.replace(/[\\/]+$/, "")}${separator}${parentSegments.join(separator)}`;
}

function normalizeWorkspaceFileTreeSearchQuery(query: string): string {
  return query.trim().toLocaleLowerCase();
}

function isWorkspaceFileTreeRowChanged(
  row: WorkspaceFileTreeRow,
  statusByPath: ReadonlyMap<string, WorkspaceFileGitStatus>,
): boolean {
  const gitStatus = getWorkspaceFileGitStatus(statusByPath, row.path);
  if (gitStatus && gitStatus !== "ignored") {
    return true;
  }

  return (
    row.type === "directory" && getWorkspaceDirectoryGitStatuses(statusByPath, row.path).length > 0
  );
}

export function filterWorkspaceFileTreeRows(params: {
  rows: WorkspaceFileTreeRow[];
  searchQuery: string;
  changedOnly: boolean;
  statusByPath: ReadonlyMap<string, WorkspaceFileGitStatus>;
}): WorkspaceFileTreeRow[] {
  const changedFilteredRows = params.changedOnly
    ? params.rows.filter((row) => isWorkspaceFileTreeRowChanged(row, params.statusByPath))
    : params.rows;
  const normalizedSearchQuery = normalizeWorkspaceFileTreeSearchQuery(params.searchQuery);

  if (!normalizedSearchQuery) {
    return changedFilteredRows;
  }

  const matchedRows = changedFilteredRows.filter((row) =>
    row.name.toLocaleLowerCase().includes(normalizedSearchQuery),
  );
  if (matchedRows.length === 0) {
    return [];
  }

  const matchedPathSet = new Set(matchedRows.map((row) => row.path));
  const matchedDirectoryPaths = matchedRows
    .filter((row) => row.type === "directory")
    .map((row) => row.path);

  return changedFilteredRows.filter((row) => {
    if (matchedPathSet.has(row.path)) {
      return true;
    }

    if (
      row.type === "directory" &&
      matchedRows.some((matchedRow) => isWorkspaceFilePathInside(row.path, matchedRow.path))
    ) {
      return true;
    }

    return matchedDirectoryPaths.some((directoryPath) =>
      isWorkspaceFilePathInside(directoryPath, row.path),
    );
  });
}

export function flattenWorkspaceFileTreeRows(params: {
  rootPath: string;
  childrenByDirectory: Map<string, WorkspaceFileTreeNode[]>;
  expandedPaths: Set<string>;
  loadedDirectoryPaths: Set<string>;
  loadingDirectoryPaths: Set<string>;
  errorByDirectory: Map<string, Error>;
  flattenEmptyDirectories?: boolean;
}): WorkspaceFileTreeRow[] {
  const rows: WorkspaceFileTreeRow[] = [];

  function compactDirectoryNode(node: WorkspaceFileTreeNode): {
    node: WorkspaceFileTreeNode;
    compactedPaths?: string[];
    childDepthOffset: number;
  } {
    if (!params.flattenEmptyDirectories || !isWorkspaceFileTreeAutoFlattenableDirectory(node)) {
      return { node, childDepthOffset: 0 };
    }

    const compactedNodes = [node];
    let currentNode = node;

    while (
      params.loadedDirectoryPaths.has(currentNode.path) &&
      !params.loadingDirectoryPaths.has(currentNode.path) &&
      !params.errorByDirectory.has(currentNode.path)
    ) {
      const children = params.childrenByDirectory.get(currentNode.path) ?? [];
      if (children.length !== 1 || !isWorkspaceFileTreeAutoFlattenableDirectory(children[0])) {
        break;
      }

      currentNode = children[0];
      compactedNodes.push(currentNode);
    }

    if (compactedNodes.length === 1) {
      return { node, childDepthOffset: 0 };
    }

    return {
      node: {
        ...currentNode,
        depth: node.depth,
        name: compactedNodes.map((compactedNode) => compactedNode.name).join("/"),
      },
      compactedPaths: compactedNodes.map((compactedNode) => compactedNode.path),
      // node.depth 已扣除祖先合并层级，不能与后代的物理 depth 相减，否则会重复扣除祖先缩进。
      // 每段链只累计自身省略的目录数，嵌套合并时后代仍比父行深一级。
      childDepthOffset: compactedNodes.length - 1,
    };
  }

  function visit(directoryPath: string, depthOffset = 0) {
    const children = params.childrenByDirectory.get(directoryPath) ?? [];
    for (const child of children) {
      const compacted = compactDirectoryNode({
        ...child,
        depth: child.depth - depthOffset,
      });
      const representedPaths = compacted.compactedPaths ?? [compacted.node.path];
      const expanded = representedPaths.some((path) => params.expandedPaths.has(path));
      rows.push({
        ...compacted.node,
        expanded,
        loaded: params.loadedDirectoryPaths.has(compacted.node.path),
        loading: params.loadingDirectoryPaths.has(compacted.node.path),
        error: params.errorByDirectory.get(compacted.node.path) ?? null,
        ...(compacted.compactedPaths ? { compactedPaths: compacted.compactedPaths } : {}),
      });

      if (compacted.node.type === "directory" && expanded) {
        visit(compacted.node.path, depthOffset + compacted.childDepthOffset);
      }
    }
  }

  visit(params.rootPath);
  return rows;
}

export function createCodeViewerSourceForWorkspaceFile(path: string): CodeViewerSource {
  const title = getPathLeaf(path);
  const mediaType = inferImageMediaType(path);
  if (mediaType && mediaType !== "image/svg+xml") {
    return {
      type: "image",
      title,
      path,
      mediaType,
    };
  }

  const mediaPreview = inferMediaPreview(path);
  if (mediaPreview) {
    return {
      type: "media",
      title,
      path,
      ...mediaPreview,
    };
  }

  return {
    type: "file",
    title,
    path,
  };
}

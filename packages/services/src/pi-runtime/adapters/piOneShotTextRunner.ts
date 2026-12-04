/**
 * Pi 一次性无会话文本生成执行器（`pi -p --no-session --no-tools`）。
 * 供 `IZCodeAgentService.generateWorkspaceText`（如 AI Git Commit Message 生成）复用，
 * 严禁 `shell: true`，所有进程登记至 `piProcessRegistry` 并在取消/超时后彻底回收进程树。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import { StringDecoder } from "node:string_decoder";
import type { ZCodeWorkspaceGenerateTextResult } from "@zcode/shared";
import { redactAgentDiagnosticSecrets } from "@zcode/shared/agent-crash-diagnostic";
import { createServiceLogger } from "#src/logger/serviceLogger.js";
import { terminateProcessTreeAndWait } from "#src/process/processTreeTerminator.js";
import type { ZCodeAgentGenerateWorkspaceTextParams } from "#src/zcode-agent/zcodeAgent.js";
import { discoverPi, formatRedactedPiError } from "#src/pi-runtime/adapters/piDiscover.js";
import {
  registerActivePiProcess,
  unregisterActivePiProcess,
  type DisposablePiProcess,
} from "#src/pi-runtime/adapters/piProcessRegistry.js";

const logger = createServiceLogger("pi-one-shot-text");
const DEFAULT_TIMEOUT_MS = 90_000;
const VALID_THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** 将 `generateWorkspaceText` 的 prompt / messages 规整为单段无会话输入文本。 */
export function buildPiOneShotPrompt(
  params: Pick<ZCodeAgentGenerateWorkspaceTextParams, "prompt" | "messages">,
): string {
  const explicitPrompt = params.prompt?.trim();
  if (explicitPrompt) return explicitPrompt;
  const messages = params.messages ?? [];
  const parts: string[] = [];
  for (const msg of messages) {
    const content = msg.content.trim();
    if (!content) continue;
    if (msg.role === "system") {
      parts.push(`[System]\n${content}`);
    } else if (msg.role === "assistant") {
      parts.push(`[Assistant]\n${content}`);
    } else if (msg.role === "tool") {
      parts.push(`[Tool ${msg.toolName}]\n${content}`);
    } else {
      parts.push(content);
    }
  }
  return parts.join("\n\n").trim();
}

export async function runPiWorkspaceGenerateText(
  params: ZCodeAgentGenerateWorkspaceTextParams,
  options: {
    readonly env?: NodeJS.ProcessEnv | undefined;
    readonly platform?: NodeJS.Platform | undefined;
    readonly managedRuntimeDir?: string | undefined;
  } = {},
): Promise<ZCodeWorkspaceGenerateTextResult> {
  const prompt = buildPiOneShotPrompt(params);
  if (!prompt) {
    throw new Error("generateWorkspaceText requires non-empty prompt or messages");
  }
  if (params.signal?.aborted) {
    throw new Error("generateWorkspaceText aborted");
  }

  const launch = await discoverPi({
    env: options.env,
    platform: options.platform,
    managedRuntimeDir: options.managedRuntimeDir,
  });
  if (!launch) {
    throw new Error("Pi CLI (pi) not found on PATH");
  }

  const args = [...launch.prefixArgs, "-p", "--no-session", "--no-tools"];
  const provider = params.selection.providerId?.trim();
  if (provider && !provider.startsWith("-") && !hasControlChars(provider)) {
    args.push("--provider", provider);
  }
  const model = params.selection.modelId?.trim();
  if (model && !model.startsWith("-") && !hasControlChars(model)) {
    args.push("--model", model);
  }
  const reasoningLevel = params.selection.options?.reasoningLevel?.trim();
  if (reasoningLevel && VALID_THINKING_LEVELS.has(reasoningLevel)) {
    args.push("--thinking", reasoningLevel);
  }
  const effectivePlatform = options.platform ?? process.platform;
  // Bugfix 原因：Windows `CreateProcessW` 命令行上限为 32,767 字符，大 diff / 长对话 prompt 直接放 argv 会触发 ENAMETOOLONG / 参数截断；
  // 上游 Pi CLI 在 `-p` 模式下原生支持从管道 stdin 读取提示词，超阈值时经 stdin 安全投递。
  const stdinThreshold = effectivePlatform === "win32" ? 4_000 : 16_000;
  const passPromptViaStdin = prompt.length > stdinThreshold;
  if (!passPromptViaStdin) {
    args.push("--", prompt);
  }

  const cwd =
    params.workspacePath && existsSync(params.workspacePath) ? params.workspacePath : os.tmpdir();
  const timeoutMs =
    typeof params.requestTimeoutMs === "number" && params.requestTimeoutMs > 0
      ? params.requestTimeoutMs
      : DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();

  const text = await new Promise<string>((resolve, reject) => {
    const child = spawn(launch.command, args, {
      cwd,
      env: { ...(options.env ?? process.env), ...launch.env },
      stdio: [passPromptViaStdin ? "pipe" : "ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    if (passPromptViaStdin && child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(prompt, "utf8");
    }
    const stdoutDecoder = new StringDecoder("utf8");
    const stderrDecoder = new StringDecoder("utf8");
    let stdout = "";
    let stderr = "";
    let settled = false;

    const procHandle: DisposablePiProcess = {
      closeAndWait: async () => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        await terminateProcessTreeAndWait(child, {
          ownedProcessStartedAtMs: startedAt,
          forceAfterMs: 250,
          waitAfterForceMs: 1_500,
          windowsCleanupDeadlineAtMs: Date.now() + 2_000,
          log: logger,
        });
      },
    };
    registerActivePiProcess(procHandle);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      void procHandle.closeAndWait();
      cleanup();
      reject(new Error("generateWorkspaceText aborted"));
    };

    const cleanup = () => {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onAbort);
      unregisterActivePiProcess(procHandle);
    };

    params.signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void procHandle.closeAndWait();
      cleanup();
      reject(new Error(`Pi generateWorkspaceText timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += stdoutDecoder.write(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += stderrDecoder.write(chunk);
      if (stderr.length > 4_096) stderr = stderr.slice(-4_096);
    });
    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(formatRedactedPiError(err)));
    });
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      stdout += stdoutDecoder.end();
      stderr += stderrDecoder.end();
      cleanup();
      if ((code ?? 1) === 0) {
        resolve(redactAgentDiagnosticSecrets(stdout.trim()));
      } else {
        const msg = stderr.trim() || stdout.trim() || `Pi exited with code ${String(code)}`;
        reject(new Error(formatRedactedPiError(msg)));
      }
    });
  });

  return {
    text,
    selection: params.selection,
    finishReason: "stop",
  };
}

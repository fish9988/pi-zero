/**
 * motion-ui 模块清单（architecture-governance managed 模块）。
 * 层：ui。修改 requires 时同步更新 architecture-policy.yaml（检查器会校验两者一致）。
 */
export const motionUiModule = {
  id: "motion-ui",
  requires: ["ui"],
  provides: ["motion-ui"],
  publicEntrypoints: [
    "index.ts",
    "contract.ts",
    "tokens.ts",
    "../components/ui/copy-state-icon.tsx",
  ],
} as const;

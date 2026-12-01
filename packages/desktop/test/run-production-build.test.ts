import { describe, expect, it } from "vitest";
import {
  createDesktopProductionBuildPlan,
  formatDesktopProductionBuildSummary,
  resolveDesktopBuildCwd,
  resolveDesktopProductionBuildEnv,
  resolveDesktopProductionCleanPaths,
} from "../scripts/run-production-build.mjs";

// Windows 上 normalize会把 /repo/ 前缀转成 E:\repo\，导致路径匹配失败
const isWindows = process.platform === "win32";

describe("createDesktopProductionBuildPlan", () => {
  it("应通过显式环境变量在各平台统一开启 production 构建并默认启用自动更新", () => {
    const plan = createDesktopProductionBuildPlan({
      cwd: "/repo/packages/desktop",
      baseEnv: { PATH: "/usr/bin" },
    });

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      label: "desktop production bundles",
      parallel: [
        {
          command: "pnpm",
          args: ["exec", "tsup"],
          env: {
            PATH: "/usr/bin",
            NODE_ENV: "production",
            ZCODE_ENV: "production",
            ZCODE_AUTO_UPDATE: "1",
          },
        },
        {
          command: "pnpm",
          args: ["exec", "vite", "build"],
          env: {
            PATH: "/usr/bin",
            NODE_ENV: "production",
            ZCODE_ENV: "production",
            ZCODE_AUTO_UPDATE: "1",
          },
        },
      ],
    });
  });

  it("显式传入 ZCODE_ENV=test 或 ZCODE_PREVIEW_IDENTITY=1 时不强行覆写为 production/autoUpdate", () => {
    const testEnv = resolveDesktopProductionBuildEnv({ PATH: "/usr/bin", ZCODE_ENV: "test" });
    expect(testEnv.ZCODE_ENV).toBe("test");
    expect(testEnv.ZCODE_AUTO_UPDATE).toBeUndefined();

    const previewEnv = resolveDesktopProductionBuildEnv({
      PATH: "/usr/bin",
      ZCODE_PREVIEW_IDENTITY: "1",
    });
    expect(previewEnv.ZCODE_ENV).toBeUndefined();
    expect(previewEnv.ZCODE_AUTO_UPDATE).toBeUndefined();

    const optOutAutoUpdate = resolveDesktopProductionBuildEnv({
      PATH: "/usr/bin",
      ZCODE_AUTO_UPDATE: "0",
    });
    expect(optOutAutoUpdate.ZCODE_ENV).toBe("production");
    expect(optOutAutoUpdate.ZCODE_AUTO_UPDATE).toBe("0");
  });

  it("打印明确的构建环境、产品身份与更新源摘要", async () => {
    const summary = await formatDesktopProductionBuildSummary(
      resolveDesktopProductionBuildEnv({ PATH: "/usr/bin" }),
    );
    expect(summary).toContain("[build] env=production flavor=production autoUpdate=1");
    expect(summary).toContain("updateProvider=github");
  });

  it("默认构建 cwd 应落在 desktop 包根目录，而不是 scripts 子目录", () => {
    expect(resolveDesktopBuildCwd()).toMatch(/packages[\\/]desktop$/);
  });

  (isWindows ? it.skip : it)("生产构建前应清理会进入 app.asar 的旧 out 产物但保留 metadata", () => {
    expect(resolveDesktopProductionCleanPaths("/repo/packages/desktop")).toEqual([
      "/repo/packages/desktop/out/main",
      "/repo/packages/desktop/out/host",
      "/repo/packages/desktop/out/preload",
      "/repo/packages/desktop/out/renderer",
      "/repo/packages/desktop/out/plugin-sandbox",
      "/repo/packages/desktop/out/scheduler",
      "/repo/packages/desktop/out/extension-host",
      "/repo/packages/desktop/out/.main-build-ready",
      "/repo/packages/desktop/out/.host-build-ready",
      "/repo/packages/desktop/out/.preload-build-ready",
      "/repo/packages/desktop/out/.scheduler-build-ready",
      "/repo/packages/desktop/out/.extension-host-build-ready",
    ]);
  });
});

/**
 * Pi Zero P1 商业/废止服务零开销空实现（adapters 层，0 IO / 0 SQLite / 0 定时器 / 0 网络）。
 *
 * 保留 RPC 频道签名以防旧 UI 偶发调用超时，同时彻底阻断后台轮询、数据库建表与飞书 SDK 打包。
 */
import type {
  IBotsService,
  ICloudContentService,
  IHighspeedCardService,
  IMarketingTouchService,
  IOffPeakTaskService,
} from "#src/index.js";

function disabledError(serviceName: string): Promise<never> {
  return Promise.reject(new Error(`${serviceName} is disabled in Pi Zero`));
}

export function createDisabledMarketingTouchService(): IMarketingTouchService {
  return {
    query: async (input) => ({
      serverTime: Date.now(),
      language: input.locale,
      deliveries: [],
      rejectedCount: 0,
      scope: "pi-zero-disabled",
    }),
    report: async () => {},
  };
}

export function createDisabledCloudContentService(): ICloudContentService {
  return {
    readPublishedMedia: () => disabledError("CloudContentService"),
    prepare: () => disabledError("CloudContentService"),
    release: async () => {},
  };
}

export function createDisabledBotsService(): IBotsService {
  return {
    syncAppRuntimePreferences: async () => {},
    getStatus: async () => ({
      botsCount: 0,
      enabledBotsCount: 0,
      contextsCount: 0,
      botRuntime: [],
    }),
    getConfig: async () => ({ version: 3, bots: [] }),
    listWorkspaceRefs: async () => [],
    getUserConfigOptions: async () => [],
    beginFeishuRegistration: () => disabledError("BotsService"),
    pollFeishuRegistration: async (params) => ({
      status: "error",
      domain: params.domain ?? "feishu",
      message: "BotsService is disabled in Pi Zero",
    }),
    beginWeixinRegistration: () => disabledError("BotsService"),
    pollWeixinRegistration: async () => ({
      status: "error",
      message: "BotsService is disabled in Pi Zero",
    }),
    saveConfig: async () => ({ version: 3, bots: [] }),
    listBots: async () => [],
    saveBot: () => disabledError("BotsService"),
    removeBotSecret: () => disabledError("BotsService"),
    deleteBot: async () => {},
    testBot: async () => ({ ok: false, message: "BotsService is disabled in Pi Zero" }),
    createBindCode: () => disabledError("BotsService"),
    getBotStates: async () => [],
    resetBotState: async () => {},
    watchAutomationRun: async () => {},
    handleInboundMessage: async () => [],
    handleProviderCallback: async () => [],
    handleProviderCallbackResponse: async () => ({ ok: false, replies: [] }),
  };
}

export function createDisabledOffPeakTaskService(): IOffPeakTaskService {
  return {
    getCodingPlanSupport: async () => ({
      supported: false,
      reason: "provider_family_unselected",
    }),
    getTakeNumberAvailability: async () => ({
      canTakeNumber: false,
    }),
    createTask: async () => ({
      ok: false,
      failureStage: "client_validation",
      errorCategory: "client_validation",
      errorCode: "pi_zero_disabled",
      providerName: "pi-zero",
    }),
    cancelTask: async () => null,
    pauseTask: async () => null,
    continueTask: async () => null,
    deleteTask: async () => {},
    deleteHistory: async () => null,
    updateTask: async () => null,
    list: async () => [],
    get: async () => null,
  };
}

export function createDisabledHighspeedCardService(): IHighspeedCardService {
  return {
    prepareTurn: async () => ({
      kind: "fallback",
      reason: "unavailable",
      nextDrawAt: null,
    }),
    getSnapshot: async () => ({
      card: null,
      nextDrawAt: null,
      drawing: false,
    }),
    invalidateCard: async () => false,
    getCurrentOwnerKey: async () => null,
    healthy: async () => null,
  };
}

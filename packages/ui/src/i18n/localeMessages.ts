import type { Locale } from "@zcode/shared";

/**
 * 极轻量启动/错误边界兜底文案。
 * 作用：完整 5 语翻译表（约 2.98 MB）已拆分为按语言动态 import chunk，避免冷启动首屏一次性解析 5 份大字典。
 * 保留最小 `appError.*` 与 `common.loading` 兜底，保证 ErrorBoundary 在语言包加载前崩溃时也能同步显示可读文案。
 */
const BOOTSTRAP_FALLBACK_MESSAGES: Record<Locale, Record<string, string>> = {
  "zh-CN": {
    "common.loading": "加载中...",
    "appError.title": "应用界面出了点问题",
    "appError.description":
      "刚才的页面错误已经被拦住了，所以不会直接白屏。你可以先重试；如果问题持续，再刷新应用恢复界面。",
    "appError.retry": "重试",
    "appError.reload": "刷新应用",
    "appError.hint": "错误详情已记录到诊断日志里，方便继续排查。",
    "appError.details": "查看组件堆栈",
    "appError.unknown": "未知错误",
    "appError.sectionTitle": "这块界面出了点问题",
    "appError.sectionDescription":
      "错误已经限制在当前区域，其它功能可以继续使用。你可以先重试这个区域；如果问题持续，再刷新应用。",
    "appError.sectionRetry": "重试此区域",
    "appError.sectionHint": "错误详情已记录到诊断日志里，方便继续排查。",
  },
  "en-US": {
    "common.loading": "Loading...",
    "appError.title": "The app ran into a problem",
    "appError.description":
      "The page error was caught, so the app does not need to fall back to a blank screen. Try again first, and refresh the app if the issue keeps happening.",
    "appError.retry": "Try again",
    "appError.reload": "Reload app",
    "appError.hint": "Diagnostic details have been recorded to help investigation.",
    "appError.details": "View component stack",
    "appError.unknown": "Unknown error",
    "appError.sectionTitle": "This section ran into a problem",
    "appError.sectionDescription":
      "The error is isolated to this section, so the rest of the app can keep running. Try this section again first, and refresh the app if the issue keeps happening.",
    "appError.sectionRetry": "Try this section again",
    "appError.sectionHint": "Diagnostic details have been recorded to help investigation.",
  },
  "ja-JP": {
    "common.loading": "読み込み中...",
    "appError.title": "アプリで問題が発生しました",
    "appError.description":
      "ページのエラーは捕捉されたため、アプリが空白画面になることはありません。まず再試行し、問題が続く場合はアプリを再読み込みしてください。",
    "appError.retry": "再試行",
    "appError.reload": "アプリを再読み込み",
    "appError.hint": "調査のため診断情報を記録しました。",
    "appError.details": "コンポーネントスタックを表示",
    "appError.unknown": "不明なエラー",
    "appError.sectionTitle": "このセクションで問題が発生しました",
    "appError.sectionDescription":
      "エラーはこのセクション内に限定されているため、アプリの他の部分は引き続き動作します。まずこのセクションを再試行し、問題が続く場合はアプリを再読み込みしてください。",
    "appError.sectionRetry": "このセクションを再試行",
    "appError.sectionHint": "調査のため診断情報を記録しました。",
  },
  "ru-RU": {
    "common.loading": "Загрузка...",
    "appError.title": "В приложении возникла проблема",
    "appError.description":
      "Ошибка страницы перехвачена, поэтому приложение не показывает пустой экран. Сначала попробуйте ещё раз, а если проблема повторяется, перезагрузите приложение.",
    "appError.retry": "Повторить",
    "appError.reload": "Перезагрузить приложение",
    "appError.hint": "Диагностические сведения записаны для расследования.",
    "appError.details": "Показать стек компонентов",
    "appError.unknown": "Неизвестная ошибка",
    "appError.sectionTitle": "В этом разделе возникла проблема",
    "appError.sectionDescription":
      "Ошибка ограничена этим разделом, остальное приложение продолжает работать. Сначала попробуйте открыть раздел снова, а если проблема повторяется, перезагрузите приложение.",
    "appError.sectionRetry": "Повторить для раздела",
    "appError.sectionHint": "Диагностические сведения записаны для расследования.",
  },
  "ko-KR": {
    "common.loading": "로딩 중...",
    "appError.title": "앱에 문제가 발생했습니다",
    "appError.description":
      "페이지 오류를 포착했으므로 앱이 빈 화면으로 전환될 필요는 없습니다. 먼저 다시 시도하고, 문제가 계속되면 앱을 새로고침하세요.",
    "appError.retry": "다시 시도",
    "appError.reload": "앱 다시 로드",
    "appError.hint": "조사에 도움이 되도록 진단 정보가 기록되었습니다.",
    "appError.details": "컴포넌트 스택 보기",
    "appError.unknown": "알 수 없는 오류",
    "appError.sectionTitle": "이 섹션에 문제가 발생했습니다",
    "appError.sectionDescription":
      "오류가 이 섹션에만 국한되어 있어 앱의 나머지 부분은 계속 실행됩니다. 먼저 이 섹션을 다시 시도하고, 문제가 계속되면 앱을 새로고침하세요.",
    "appError.sectionRetry": "이 섹션 다시 시도",
    "appError.sectionHint": "조사에 도움이 되도록 진단 정보가 기록되었습니다.",
  },
};

const LOCALE_LOADERS: Record<Locale, () => Promise<{ default: Record<string, string> }>> = {
  "zh-CN": () => import("./locales/zh-CN.js"),
  "en-US": () => import("./locales/en-US.js"),
  "ja-JP": () => import("./locales/ja-JP.js"),
  "ru-RU": () => import("./locales/ru-RU.js"),
  "ko-KR": () => import("./locales/ko-KR.js"),
};

/**
 * 语言 → 翻译消息映射（IntlProvider 与 ErrorBoundary 共用）。
 * 初始仅包含轻量错误边界兜底文案；对应语言 chunk 动态加载完成后会就地回填完整字典。
 */
export const LOCALE_MESSAGES: Record<Locale, Record<string, string>> = {
  "zh-CN": BOOTSTRAP_FALLBACK_MESSAGES["zh-CN"],
  "en-US": BOOTSTRAP_FALLBACK_MESSAGES["en-US"],
  "ja-JP": BOOTSTRAP_FALLBACK_MESSAGES["ja-JP"],
  "ru-RU": BOOTSTRAP_FALLBACK_MESSAGES["ru-RU"],
  "ko-KR": BOOTSTRAP_FALLBACK_MESSAGES["ko-KR"],
};

const loadedLocales = new Set<Locale>();
const inFlightLocaleLoads = new Map<Locale, Promise<Record<string, string>>>();

/** 同步读取已加载完成的完整语言字典；未加载时返回 null。 */
export function getLoadedLocaleMessages(locale: Locale): Record<string, string> | null {
  return loadedLocales.has(locale) ? LOCALE_MESSAGES[locale] : null;
}

/**
 * 按需动态加载指定语言的完整翻译表，并在并发调用间去重。
 * 日/俄/韩文案表可能缺 key，加载时并发合并 en-US 作为回退，避免界面直接露出 key。
 */
export function loadLocaleMessages(locale: Locale): Promise<Record<string, string>> {
  if (loadedLocales.has(locale)) {
    return Promise.resolve(LOCALE_MESSAGES[locale]);
  }

  const existing = inFlightLocaleLoads.get(locale);
  if (existing) {
    return existing;
  }

  const loadPromise = (async () => {
    const needsEnglishFallback = locale === "ja-JP" || locale === "ru-RU" || locale === "ko-KR";
    const [localeModule, enMessages] = await Promise.all([
      LOCALE_LOADERS[locale](),
      needsEnglishFallback ? loadLocaleMessages("en-US") : Promise.resolve(null),
    ]);
    const merged = enMessages ? { ...enMessages, ...localeModule.default } : localeModule.default;
    LOCALE_MESSAGES[locale] = merged;
    loadedLocales.add(locale);
    return merged;
  })().finally(() => {
    inFlightLocaleLoads.delete(locale);
  });

  inFlightLocaleLoads.set(locale, loadPromise);
  return loadPromise;
}

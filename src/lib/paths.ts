/**
 * 路径工具：统一处理 GitHub Pages 子路径部署（base）与语言前缀。
 * 所有站内链接都必须经过 p()，不能硬编码 "/xxx"。
 *
 * 语言规则（2026-12-11 起五语）：
 *   zh    → 无前缀              /solhub/xxx
 *   zh-tw → /zh-tw/ 前缀        /solhub/zh-tw/xxx
 *   en    → /en/ 前缀           /solhub/en/xxx
 *   ja    → /ja/ 前缀           /solhub/ja/xxx
 *   ko    → /ko/ 前缀           /solhub/ko/xxx
 *
 * 前缀表来自 i18n 的 LOCALES，这里不再硬编码任何语言码 ——
 * 以前 `usesEnglishCopy(locale) ? "en/" : ""` 写死在四个函数里，加语言必漏。
 */
import { LOCALES, localeMeta, type Locale, usesEnglishCopy } from "@/i18n";

export function baseUrl(): string {
  const base = import.meta.env.BASE_URL ?? "/";
  return base.endsWith("/") ? base : base + "/";
}

/** 所有非默认语言的 URL 前缀，长的排前面（避免 /zh 吃掉 /zh-tw） */
const PREFIXES: string[] = LOCALES.filter((l) => l.prefix)
  .map((l) => l.prefix)
  .sort((a, b) => b.length - a.length);

/** 生成站内链接（自动带上 base 与语言前缀） */
export function p(path: string, locale: Locale = "zh"): string {
  const cleanBase = baseUrl();
  const cleanPath = path.startsWith("/") ? path.slice(1) : path;
  const prefix = localeMeta(locale).prefix;
  const langPrefix = prefix ? `${prefix}/` : "";
  return cleanBase + langPrefix + cleanPath;
}

/** 把当前 pathname 还原为无 base、无语言前缀的路由（用于导航激活状态） */
export function stripBase(pathname: string): string {
  const base = baseUrl();
  let rest = pathname;
  if (base !== "/") {
    const cleanBase = base.replace(/\/$/, "");
    if (pathname === cleanBase || pathname === cleanBase + "/") rest = "/";
    else if (pathname.startsWith(cleanBase + "/")) rest = pathname.slice(cleanBase.length);
  }
  // 去掉任意语言前缀（长的优先，/zh-tw 不会被 /zh 截断）
  for (const prefix of PREFIXES) {
    if (rest === `/${prefix}` || rest === `/${prefix}/`) return "/";
    if (rest.startsWith(`/${prefix}/`)) return rest.slice(prefix.length + 1);
  }
  return rest;
}

/** 从 pathname 推断当前语言（带前缀 → 对应语言，否则 zh） */
export function localeFromPath(pathname: string): Locale {
  const base = baseUrl();
  let rest = pathname;
  if (base !== "/") {
    const cleanBase = base.replace(/\/$/, "");
    if (pathname.startsWith(cleanBase + "/")) rest = pathname.slice(cleanBase.length);
    else if (pathname === cleanBase) rest = "/";
  }
  for (const prefix of PREFIXES) {
    if (rest === `/${prefix}` || rest.startsWith(`/${prefix}/`)) {
      return LOCALES.find((l) => l.prefix === prefix)?.code ?? "zh";
    }
  }
  return "zh";
}

/** 把路由转为目标语言的路由（用于语言切换按钮）。route 为无 base 无语言前缀的路由。 */
export function langHref(route: string, target: Locale): string {
  return p(route, target);
}

/**
 * 校验登录后的 next 回跳地址，只允许同源站内路径。
 *
 * 直接判断 `startsWith("/") && !startsWith("//")` 不够：浏览器会把反斜杠、
 * 制表符/换行等当成 URL 分隔符，`/\evil.com`、`/\t/evil.com` 都会被解析成
 * 外站地址。这里先用 URL 解析校验 origin，再统一剥离 base 与语言前缀，
 * 最后只拼接重新生成的站内路径；非法输入一律回退到默认页面。
 */
export function safeNextPath(
  raw: string,
  locale: Locale = "zh",
  origin = "https://solhub.work",
  base = baseUrl(),
): string {
  const cleanBase = base.endsWith("/") ? base : `${base}/`;
  const prefix = localeMeta(locale).prefix;
  const langPrefix = prefix ? `${prefix}/` : "";
  const build = (path: string) => {
    const cleanPath = path.startsWith("/") ? path.slice(1) : path;
    return `${cleanBase}${langPrefix}${cleanPath}`;
  };
  const fallback = build("/my-submissions/");
  const value = String(raw || "").trim();
  if (!value || !value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) {
    return fallback;
  }

  let parsed: URL;
  try {
    const safeOrigin = new URL(origin).origin;
    parsed = new URL(value, safeOrigin);
    if (parsed.origin !== safeOrigin) return fallback;
  } catch {
    return fallback;
  }

  let pathname = parsed.pathname;
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return fallback;
  if (cleanBase !== "/" && pathname.startsWith(cleanBase)) {
    pathname = "/" + pathname.slice(cleanBase.length);
  }
  for (const localePrefix of PREFIXES) {
    if (pathname === `/${localePrefix}` || pathname === `/${localePrefix}/`) {
      pathname = "/";
      break;
    }
    if (pathname.startsWith(`/${localePrefix}/`)) {
      pathname = pathname.slice(localePrefix.length + 1) || "/";
      break;
    }
  }
  return build(pathname || "/") + parsed.search + parsed.hash;
}

/** 生成绝对 URL（用于 canonical / OG / sitemap，含语言前缀）
 *
 * 站点地址的取值顺序（**不要改动，猜错会把整站 canonical 指到别的域名**）：
 *   1. ASTRO_SITE 环境变量（临时切域名/预览部署时用）
 *   2. import.meta.env.SITE —— Astro 由 astro.config.mjs 的 `site` 自动注入
 *   3. 兜底常量，与 astro.config.mjs 里 SITE 的默认值保持一致
 *
 * 历史坑：早先这里只读 ASTRO_SITE，而 CI 没有设置该变量，于是所有页面
 * 的 canonical / og:url / hreflang 都退化成 https://solyoung.top/（另一个站点），
 * 等于把 SolHub 的每个页面都声明成别人的标准地址 —— 搜索引擎会拒绝收录。
 */
export function absoluteUrl(path: string, locale: Locale = "zh"): string {
  const site =
    (import.meta.env.ASTRO_SITE as string | undefined) ||
    (import.meta.env.SITE as string | undefined) ||
    "https://solhub.work";
  const base = baseUrl();
  const cleanPath = path.startsWith("/") ? path.slice(1) : path;
  const prefix = localeMeta(locale).prefix;
  const langPrefix = prefix ? `${prefix}/` : "";
  return `${site.replace(/\/$/, "")}${base}${langPrefix}${cleanPath}`;
}

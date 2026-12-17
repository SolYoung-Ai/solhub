import type { SearchIndexEntry } from "@/data/types";
import { baseUrl } from "@/lib/paths";
import { usesEnglishCopy, type Locale } from "@/i18n";

/**
 * 搜索索引的客户端加载器。
 *
 * 为什么不在组件里 `import { products }`：
 * 首页 Hero 搜索曾直接 import 整个产品目录来建索引，编译出 364KB 的
 * HeroSearch bundle；顶栏 HeaderApp 又把同一份索引塞进 **每一个页面** 的
 * island props（HTML 转义后 175KB，gzip 51KB）。两边加起来让首页背了
 * 85KB HTML + 138KB JS，而国内到 Cloudflare 边缘的 RTT 是 200ms 起。
 *
 * 现在索引在构建期导成 /search-index.<lang>.json（zh / en 两份），
 * 客户端按需加载并缓存：
 *   · 首屏关键路径不含索引 → HTML 与 JS 都瘦身；
 *   · 空闲时预取 → 用户点开搜索时通常已经就绪；
 *   · 文件走 CDN 长缓存，同一次会话只下 20KB 左右。
 */
const cache = new Map<string, Promise<SearchIndexEntry[]>>();

/** 索引文件的语言键：日/韩/英共用英文索引，繁体共用中文索引 */
function indexKey(locale: Locale): "zh" | "en" {
  return usesEnglishCopy(locale) ? "en" : "zh";
}

export function searchIndexUrl(locale: Locale): string {
  return `${baseUrl()}search-index.${indexKey(locale)}.json`;
}

export function loadSearchIndex(locale: Locale): Promise<SearchIndexEntry[]> {
  const key = indexKey(locale);
  let pending = cache.get(key);
  if (!pending) {
    pending = fetch(searchIndexUrl(locale), { credentials: "omit" })
      .then((res) => (res.ok ? (res.json() as Promise<SearchIndexEntry[]>) : []))
      .catch(() => []);
    cache.set(key, pending);
  }
  return pending;
}

/** 空闲时预取：不占首屏带宽，等用户真去搜索时基本已就绪 */
export function prefetchSearchIndex(locale: Locale): void {
  if (cache.has(indexKey(locale))) return;
  const run = () => void loadSearchIndex(locale);
  if (typeof window === "undefined") return;
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    setTimeout(run, 1200);
  }
}

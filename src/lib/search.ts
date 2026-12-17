import type { Product, SearchIndexEntry } from "@/data/types";
import { usesEnglishCopy } from "@/i18n";

export type { SearchIndexEntry };
import { productCategoryName } from "@/data/product-categories";
import type { Locale } from "@/i18n";
import {
  productShortDescription,
  productDescription,
  productCategoryNameLocalized,
} from "@/i18n/data";

/**
 * 全局搜索索引 —— 只索引产品（网站 / 在线工具）。
 * 首页 Hero、导航搜索、产品列表页共用同一份索引。
 * locale 决定展示文案语言，但索引里同时保留中英文，方便跨语言模糊搜索。
 *
 * ⚠️ 体积红线（2026-12-15）：这份索引会作为 props 序列化进**每一个页面**的
 * HeaderApp island（BaseLayout 全站共用）。此前 description 直接塞完整长描述
 * + keywords 再塞一遍英文全文，单页膨胀到 231KB —— 首页 HTML 490KB 里一半是它，
 * 国内网络（GitHub Pages 无边缘节点）要多传十几秒才出首屏。
 * 现在描述与关键词各自截断，只留「够匹配」的前缀；搜索仍是召回后跳详情页看全文。
 * 改动本文件后请核对首页构建产物体积，别回到 200KB 以上。
 */
const DESC_LIMIT = 80;
const KEYWORD_LIMIT = 100;

/** 建索引只读这些字段：调用方可以传裁剪过的列表（列表页的 island props）。 */
export type SearchableProduct = Pick<
  Product,
  | "slug"
  | "name"
  | "shortDescription"
  | "shortDescriptionEn"
  | "shortDescriptionZh"
  | "description"
  | "descriptionEn"
  | "descriptionZh"
  | "developerName"
  | "category"
  | "tags"
  | "isDemo"
>;

function clip(s: string | undefined | null, limit: number): string {
  if (!s) return "";
  const t = s.trim();
  return t.length > limit ? t.slice(0, limit) : t;
}

export function buildSearchIndex(
  products: SearchableProduct[],
  locale: Locale = "zh",
): SearchIndexEntry[] {
  const productEntries: SearchIndexEntry[] = products.map((p) => ({
    kind: "product",
    slug: p.slug,
    name: p.name,
    description: clip(
      `${productShortDescription(p.slug, p.shortDescription, locale, p.shortDescriptionZh, p.shortDescriptionEn)} ${productDescription(p.slug, p.description, locale, p.descriptionZh, p.descriptionEn)}`,
      DESC_LIMIT,
    ),
    category: p.category,
    categoryName: productCategoryNameLocalized(p.category, productCategoryName(p.category), locale),
    tags: p.tags,
    keywords: [
      p.developerName,
      clip(p.shortDescriptionEn, KEYWORD_LIMIT),
      clip(p.descriptionEn, KEYWORD_LIMIT),
      usesEnglishCopy(locale) ? clip(p.shortDescription, KEYWORD_LIMIT) : "",
      usesEnglishCopy(locale) ? clip(p.description, KEYWORD_LIMIT) : "",
    ].filter(Boolean),
    isDemo: p.isDemo,
    href: `/products/${p.slug}/`,
  }));

  return productEntries;
}

/**
 * 关键词评分匹配：名称命中 > 分类 / 标签 / 关键词命中 > 描述命中。
 * - 多个词之间是 AND（都要命中），所以「pdf 转换」只会返回同时相关的条目；
 * - 单个词支持模糊：连字符/空格不敏感（json-format ↔ json format）、
 *   以及 1~2 个字符的拼写误差（camsmi 也能找到 camsim）；
 * - 中文按子串匹配，不走编辑距离，避免误召回。
 */
export function searchIndex(
  query: string,
  index: SearchIndexEntry[],
  _locale?: Locale,
): SearchIndexEntry[] {
  const tokens = tokenize(query);
  if (!tokens.length) return [];
  return index
    .map((entry) => ({ entry, score: scoreEntry(entry, tokens) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .map((r) => r.entry);
}

/**
 * 给页面内的即时筛选复用：所有词都能在 haystack 里（精确 / 去分隔符 / 模糊）命中即为匹配。
 */
export function fuzzyMatch(query: string, ...fields: (string | string[] | undefined | null)[]): boolean {
  const tokens = tokenize(query);
  if (!tokens.length) return true;
  const text = normalize(
    fields
      .flatMap((f) => (Array.isArray(f) ? f : [f]))
      .filter((x): x is string => typeof x === "string")
      .join(" "),
  );
  const compactText = compact(text);
  const words = wordsOf(text);
  return tokens.every((t) => {
    if (text.includes(t)) return true;
    const ct = compact(t);
    if (ct && compactText.includes(ct)) return true;
    return fuzzyEligible(t) && words.some((w) => closeEnough(w, t));
  });
}

/* ---------------- 文本归一化与模糊工具 ---------------- */

/** 小写 + 把常见分隔符（连字符 / 下划线 / 斜杠 / 标点）折叠成空格 */
function normalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compact(s: string): string {
  return normalize(s).replace(/\s+/g, "");
}

function tokenize(query: string): string[] {
  return normalize(query).split(" ").filter(Boolean);
}

function wordsOf(text: string): string[] {
  return text.split(" ").filter((w) => w.length >= 3);
}

/** 只对 ≥4 位的拉丁词做模糊，中文 / 短词保持精确，避免「啥都能搜到」 */
function fuzzyEligible(t: string): boolean {
  return /^[a-z0-9]{4,}$/.test(t);
}

function maxEdits(len: number): number {
  return len >= 8 ? 2 : 1;
}

/** 有上限的编辑距离（Levenshtein）；长度差已超标直接剪枝 */
function closeEnough(a: string, b: string): boolean {
  if (a === b) return true;
  if (!/^[a-z0-9]+$/.test(a)) return false;
  const limit = maxEdits(b.length);
  if (Math.abs(a.length - b.length) > limit) return false;
  let prev = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let i = 1; i <= b.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= a.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (b[i - 1] === a[j - 1] ? 0 : 1),
      );
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > limit) return false;
    prev = cur;
  }
  return prev[a.length] <= limit;
}

function scoreEntry(entry: SearchIndexEntry, tokens: string[]): number {
  const name = normalize(entry.name);
  const nameCompact = compact(name);
  const desc = normalize(entry.description);
  const meta = normalize(
    [entry.categoryName, ...entry.tags, ...(entry.keywords ?? [])].join(" "),
  );
  const metaCompact = compact(meta);
  const full = `${name} ${desc} ${meta}`;
  const words = wordsOf(`${name} ${meta}`);

  let total = 0;
  for (const t of tokens) {
    let best = 0;
    if (name.includes(t)) best = 4 + (name === t ? 2 : name.startsWith(t) ? 1 : 0);
    else if (nameCompact && compact(t) && nameCompact.includes(compact(t))) best = 4;
    if (meta.includes(t)) best = Math.max(best, 3);
    else if (compact(t) && metaCompact.includes(compact(t))) best = Math.max(best, 3);
    if (desc.includes(t)) best = Math.max(best, 1);
    if (!best && fuzzyEligible(t) && words.some((w) => closeEnough(w, t))) best = 1;
    /* 有一个词完全没命中就淘汰整条，保证多词搜索是 AND 而不是 OR */
    if (!best) return 0;
    total += best;
  }
  if (tokens.length > 1 && full.includes(tokens.join(" "))) total += 2;
  return total;
}

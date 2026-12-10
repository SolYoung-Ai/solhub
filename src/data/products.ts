import type { Product, ProductKind } from "./types";
import communityProducts from "./community.json";

/**
 * SolHub 产品数据。
 *
 * 数据诚实性约定：
 * 1. isDemo=true 的产品是演示数据，仅用于展示产品形态，页面会显示「演示数据」标记，
 *    且不会被授予任何核验状态（verificationStatus 一律为 unverified）。
 * 2. verificationStatus="verified" 仅授予 SolHub 编辑已实际核验的产品：
 *    人工访问官网 → 核对产品名称、描述、站点可访问性 → 记录核验时间与方法。
 * 3. publishedAt 表示「SolHub 收录时间」（即加入本平台的时间），不是产品自身的发布日期，
 *    避免编造无法核实的发布时间；精选批次 launchBatch 表示人工精选批次。
 * 4. rankPosition 是人工精选顺序，规则见 src/lib/ranking.ts，与数据分离。
 */

export const products: Product[] = [
  ...(communityProducts as Product[]),
];

export function getProduct(slug: string): Product | undefined {
  return products.find((p) => p.slug === slug);
}

/**
 * 分类到形态的兜底映射：只有「工具类」分类默认算 tool，其余算 site。
 * 2026-12-10 分类改成两级后一并更新 —— 旧 slug 全失效，工具集中在
 * 在线工具 / 做图工具 / 创作 / 开发这几支，灵感画廊与个人主页都算 site。
 */
const TOOL_CATEGORIES = new Set([
  "ai-chat", "ai-agent", "ai-create",
  "design-tool", "design-assets",
  "create-video", "create-audio", "create-practice",
  "dev-code",
  "work-docs", "work-write",
  "util-net", "util-calc", "util-social",
  "fun-play", "fun-test",
]);

/** 产品形态（网站 / 在线工具）。数据里没写 kind 时按分类推断。 */
export function productKind(p: Product): ProductKind {
  if (p.kind === "site" || p.kind === "tool") return p.kind;
  return TOOL_CATEGORIES.has(p.category) ? "tool" : "site";
}

export function getRealProducts(): Product[] {
  return products.filter((p) => !p.isDemo);
}

export function getDemoProducts(): Product[] {
  return products.filter((p) => p.isDemo);
}

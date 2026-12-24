import type { Product, ProductKind } from "./types";
import communityProducts from "./community.json";
import iconMap from "./icon-map.json";
import { normalizeCategory } from "./product-categories";
import { catalogKind } from "@/lib/catalog";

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

/**
 * 图标换 WebP 缩略图。
 *
 * public/icons/ 里是平均 15.6KB 的 256×256 PNG，而卡片最大只显示 44×44 CSS px。
 * 首页一次铺 106 张，在国内网络（GitHub Pages 无边缘节点）这是几十秒的下载量。
 * scripts/make-icon-webp.mjs 生成同名 96×96 WebP 到 /icons/w/，这里统一换路径，
 * 原 PNG 保留作兜底（脚本会校验缺件）。
 *
 * 外链图标（社区投稿带的第三方域名、后端 /icon/<id>）由
 * scripts/localize-icons.mjs 抓成本地缩略图，映射写在 icon-map.json。
 * 抓不到就保持原样，列表行会退回首字母色块 —— 但绝不为了一个 44px 图
 * 去多握一次跨境 TLS：首屏 48 行里这类外链最多时有 9 个，各自独立 DNS+TCP+TLS。
 */
function withThumb(p: Product): Product {
  const category = normalizeCategory(p.category);
  const base = category === p.category ? p : { ...p, category };
  const local = (iconMap as Record<string, string>)[p.slug];
  if (local) return { ...base, icon: local };
  if (!base.icon || !base.icon.startsWith("/icons/") || !/\.png$/i.test(base.icon)) return base;
  return { ...base, icon: base.icon.replace("/icons/", "/icons/w/").replace(/\.png$/i, ".webp") };
}

/* 作者主动隐藏（hidden=true）与已下架的大厂/编辑部精选产品不进入静态构建的公开列表，与 /community 接口口径一致 */
export const products: Product[] = (communityProducts as Product[])
  .filter((p) => p && p.slug && !p.hidden && catalogKind(p) !== "company")
  .map(withThumb);

export function getProduct(slug: string): Product | undefined {
  return products.find((p) => p.slug === slug);
}

/**
 * 分类到形态的兜底映射：只有「工具类」分类默认算 tool，其余算 site。
 * 2026-12-10 分类改成两级后一并更新 —— 旧 slug 全失效，工具集中在
 * 在线工具 / 做图工具 / 创作 / 开发这几支，灵感画廊与个人主页都算 site。
 */
const TOOL_CATEGORIES = new Set([
  "ai-chat", "ai-agent", "ai-create", "ai-tools",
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

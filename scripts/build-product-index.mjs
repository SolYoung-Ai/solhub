/**
 * 从 src/data/community.json 生成 src/data/product-index.json。
 * Worker 需要读取「公开产品索引」来渲染用户主页的产品卡片（Worker 读不了 TS）。
 * 注意：src/data/products.ts 现在只是 community 的展开，所以索引直接从社区数据生成。
 * 用法: node scripts/build-product-index.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "src/data/community.json");
const out = path.join(root, "src/data/product-index.json");

const raw = JSON.parse(readFileSync(src, "utf8"));
const community = Array.isArray(raw) ? raw : raw.products || raw.items || [];

const products = community
  .filter((p) => p && p.slug)
  .map((p) => ({
    slug: p.slug,
    name: p.name || "",
    icon: p.icon || "",
    shortDescription: p.shortDescription || "",
    websiteUrl: p.websiteUrl || "",
    category: p.category || "",
    tags: Array.isArray(p.tags) ? p.tags.slice(0, 6) : [],
    verificationStatus: p.verificationStatus || "unverified",
    publishedAt: p.publishedAt || "",
    developerName: p.developerName || "",
    developerLogin: p.developerLogin || "",
    isDemo: p.isDemo === true,
    rankPosition: typeof p.rankPosition === "number" ? p.rankPosition : undefined,
  }));

writeFileSync(out, JSON.stringify(products, null, 2) + "\n");
console.log(`✓ ${products.length} 个产品 -> ${path.relative(root, out)}`);

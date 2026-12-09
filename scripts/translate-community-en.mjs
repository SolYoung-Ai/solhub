/**
 * 给社区产品补英文简介（shortDescriptionEn / descriptionEn）。
 *
 * 背景：英文站的产品卡片与详情页走 productShortDescription()，它只读
 * src/i18n/data.ts 里手写的 productShortEn / productDescEn —— 这两张表只有
 * 编辑手写的 8 条，用户自己提交的产品永远没有英文，于是出现「英文页但正文还是中文」。
 *
 * 这个脚本只做「生成 + 写回数据」这一半：
 *   node scripts/translate-community-en.mjs --dry          # 只统计，不调用模型
 *   node scripts/translate-community-en.mjs --limit=5      # 最多补 5 条（省钱）
 *
 * 为什么走 Cloudflare Worker：模型 Key 是 secret，只在 worker 里有；
 * 这个脚本用管理口令调 POST /admin/community/en，由 worker 调 DeepSeek，
 * 结果写回 KV 的 catalog:community:v1。
 *
 * 出结果后再跑：
 *   curl https://solhub-auth.solyoung.top/community > /tmp/c.json   （或直接用返回体）
 *   node scripts/sync-community-from-api.mjs                        （仓库对齐）
 *   npm run build                                                   （静态详情页重建）
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const API = process.env.SOLHUB_API || "https://solhub-auth.solyoung.top";
const KEY = process.env.SOLHUB_ADMIN_KEY || "";
const args = process.argv.slice(2);
const dry = args.includes("--dry");
const limitArg = args.find((a) => a.startsWith("--limit="));
const limit = limitArg ? Number(limitArg.split("=")[1]) : 20;

const community = JSON.parse(readFileSync(path.join(ROOT, "src/data/community.json"), "utf8"));
const hasZh = (s) => /[\u4e00-\u9fff]/.test(String(s || ""));
const missing = community.filter(
  (p) => p && p.slug && (hasZh(p.shortDescription) || hasZh(p.description)) && (!p.shortDescriptionEn || !p.descriptionEn),
);

console.log(`社区产品 ${community.length} 个，缺英文简介 ${missing.length} 个`);
for (const p of missing.slice(0, limit)) console.log(`  - ${p.slug}  ${p.name}`);

if (dry) process.exit(0);
if (!KEY) {
  console.error("✗ 需要 SOLHUB_ADMIN_KEY（管理口令，wrangler secret）");
  process.exit(1);
}

const res = await fetch(`${API}/admin/community/en`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-admin-key": KEY },
  body: JSON.stringify({ limit }),
});
const data = await res.json().catch(() => ({}));
console.log(`HTTP ${res.status}`, JSON.stringify(data).slice(0, 800));

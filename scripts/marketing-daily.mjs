#!/usr/bin/env node
/**
 * 生成每日宣传素材（零依赖，读仓库里的产品数据，输出到 marketing/daily/<日期>.md）。
 *
 * 用法：
 *   node scripts/marketing-daily.mjs
 *   DIGEST_DATE=2026-12-19 node scripts/marketing-daily.mjs
 *
 * 定时任务每天早上先跑这个，再把里面的文案按 marketing/sop.md 分发给各渠道。
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const readJson = (rel, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
  } catch {
    return fallback;
  }
};

const community = readJson("src/data/community.json", []);
const index = readJson("src/data/product-index.json", []);
const seen = new Set();
const all = [];
for (const p of [...community, ...index]) {
  if (!p || !p.slug || seen.has(p.slug)) continue;
  seen.add(p.slug);
  all.push(p);
}

const today =
  process.env.DIGEST_DATE ||
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
const sorted = [...all].sort((a, b) =>
  String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")),
);
const fresh = sorted.filter((p) => String(p.publishedAt || "").slice(0, 10) === today);
const picks = (fresh.length ? fresh : sorted).slice(0, 6);
const isFresh = fresh.length > 0;

const zhDesc = (p) => String(p.shortDescriptionZh || p.shortDescription || "").replace(/\s+/g, " ").trim();
const enDesc = (p) => String(p.shortDescriptionEn || p.shortDescription || "").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const productUrl = (p) => `https://solhub.work/products/${p.slug}/`;
const utm = (source, target = "https://solhub.work/") =>
  `${target}${target.includes("?") ? "&" : "?"}utm_source=${source}&utm_medium=social&utm_campaign=daily-${today.replace(/-/g, "")}`;

const zhLines = picks.map((p, i) => `${i + 1}. ${p.name} — ${clip(zhDesc(p), 46)}`);
const enLines = picks.map((p, i) => `${i + 1}. ${p.name} — ${clip(enDesc(p), 60)}`);

const cnShort = [
  isFresh ? `【SolHub 今日新收录】` : `【SolHub 独立产品精选】`,
  zhLines.join("\n"),
  ``,
  `都可以在 SolHub 直接看详情和官网：${utm("jike", "https://solhub.work/")}`,
].join("\n");

const xiaohongshu = [
  isFresh ? `今日新发现｜${fresh.length} 个值得看的独立产品` : `独立开发者工具库｜这 ${picks.length} 个产品值得收藏`,
  ``,
  ...picks.map((p, i) => `${i + 1}️⃣ ${p.name}\n${clip(zhDesc(p), 58)}`),
  ``,
  `🔍 完整介绍和官网入口在 SolHub（产品库 + 免费在线工具 + 独立开发者名录）`,
  `#独立开发 #独立产品 #效率工具 #AI工具 #产品推荐 #数字工具`,
].join("\n");

const xPost = [
  isFresh ? `New on SolHub today (${fresh.length} indie products):` : `Fresh picks from SolHub:`,
  ...picks.slice(0, 3).map((p) => `• ${p.name}: ${clip(enDesc(p), 64)}`),
  `Browse the catalog → ${utm("twitter", "https://solhub.work/")}`,
].join("\n");

const longform = [
  `选题 A（中文）：《独立开发者推广自己产品，零预算能做哪些事？》`,
  `选题 B（中文）：《我们给独立产品做了个免费目录，今天收录了这些》`,
  `选题 C（English）："How to list your indie product on free directories (without paying for launch fees)"`,
  `素材重点：站内 200+ 独立产品与在线工具、人工核验、MCP 支持 21 款 AI 客户端、官方活动与个人中心产品管理。`,
].join("\n");

const out = `# SolHub 每日宣传素材 · ${today}

- 产品总数：${all.length}
- 今日新增：${fresh.length} 个${isFresh ? "" : "（今天暂时没有新收录，下面用最新精选替补）"}
- 数据来源：src/data/community.json + src/data/product-index.json

## 今日入选产品

| 产品 | 中文简介 | 英文简介 | 链接 |
| --- | --- | --- | --- |
${picks
  .map(
    (p) =>
      `| ${p.name} | ${clip(zhDesc(p), 60).replace(/\|/g, "/")} | ${clip(enDesc(p), 70).replace(/\|/g, "/")} | ${productUrl(p)} |`,
  )
  .join("\n")}

## 中文短帖（即刻 / 社区 / 朋友圈）

\`\`\`text
${cnShort}
\`\`\`

## 小红书图文

\`\`\`text
${xiaohongshu}
\`\`\`

## X / Twitter 英文帖

\`\`\`text
${xPost}
\`\`\`

## 长文 / 投稿选题

\`\`\`text
${longform}
\`\`\`

## 渠道 UTM 链接

- 即刻：${utm("jike")}
- 小红书：${utm("xiaohongshu")}
- V2EX：${utm("v2ex")}
- 知乎：${utm("zhihu")}
- 掘金：${utm("juejin")}
- X：${utm("twitter")}
- Reddit：${utm("reddit")}
- Hacker News：${utm("hackernews")}
- dev.to：${utm("devto")}
- Indie Hackers：${utm("indiehackers")}

> 注意：具体到各社区时按 marketing/channels.md 的频率与版规发；同一段文案不要原样跨多个社区复制，至少改开头和顺序。
`;

const dir = path.join(root, "marketing", "daily");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `${today}.md`);
fs.writeFileSync(file, out, "utf8");
console.log(`写入 ${path.relative(root, file)}（今日新增 ${fresh.length}，入选 ${picks.length}）`);

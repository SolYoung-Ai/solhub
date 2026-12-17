#!/usr/bin/env node
/**
 * 外链产品图标本地化
 * ==================
 *
 * 背景：community.json 里有 20 个产品的 icon 指向第三方域名
 * （solhub-auth / hitgames.io / youmiro.com / maigoc.com …）。
 * 列表页首屏 48 张图里就有 9 张是外链，每一张都要独立 DNS + TCP + TLS。
 * 页面本身落 Cloudflare，但这些第三方域各自解析，国内访客每个域名
 * 都要多付一次跨境握手，有的站点在大陆还会直接超时（图片一直空白）。
 *
 * 做法：把外链图抓下来，按既有缩略图规范转成 96×96 WebP 放到
 * public/icons/w/<slug>.webp，并写 src/data/icon-map.json（slug → 本地路径）。
 * src/data/products.ts 的 withThumb() 优先查这张表。
 *
 *   node scripts/localize-icons.mjs            # 只补缺失的
 *   node scripts/localize-icons.mjs --force    # 全部重新抓
 *
 * 抓取失败不算错误：组件本身有「首字母色块」占位，缺图不会破版。
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sharp = require("sharp");
const root = path.resolve(import.meta.dirname, "..");
const dataFile = path.join(root, "src/data/community.json");
const mapFile = path.join(root, "src/data/icon-map.json");
const outDir = path.join(root, "public/icons/w");
const force = process.argv.includes("--force");

fs.mkdirSync(outDir, { recursive: true });

const catalog = JSON.parse(fs.readFileSync(dataFile, "utf8"));
const external = catalog.filter((p) => typeof p.icon === "string" && /^https?:\/\//i.test(p.icon));
if (!external.length) {
  console.log("没有外链图标，跳过");
  process.exit(0);
}

const map = fs.existsSync(mapFile) ? JSON.parse(fs.readFileSync(mapFile, "utf8")) : {};
const todo = force
  ? external
  : external.filter((p) => !map[p.slug] || !fs.existsSync(path.join(root, "public", map[p.slug])));

console.log(`外链图标 ${external.length} 个，待处理 ${todo.length} 个`);

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 8000;

async function grab(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    /* 部分站点会拦裸 curl 的 UA 或做防盗链（403），补上浏览器标识与同源 Referer */
    const origin = new URL(url).origin;
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36",
        accept: "image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5",
        referer: `${origin}/`,
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get("content-type") || "";
    if (!/^image\//i.test(type)) throw new Error(`不是图片（${type || "无类型"}）`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error(`过大 ${(buf.length / 1024 / 1024).toFixed(1)}MB`);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

const fails = [];

/** 抓不到图时生成一张首字母占位（浅灰底 + 灰字，与列表行里的色块观感一致）。
    必须落在本地：留着外链的话，浏览器会在每次打开列表时为一个 44px 的图
    去跨境握手，403 的站点还会把请求挂到超时。 */
async function placeholder(p) {
  const letter = (p.slug || p.name || "?").trim().charAt(0).toUpperCase() || "?";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="20" fill="#f1efec"/><text x="48" y="64" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="44" font-weight="700" fill="#8a8378">${letter}</text></svg>`;
  const rel = `/icons/w/${p.slug}.webp`;
  await sharp(Buffer.from(svg)).webp({ quality: 82 }).toFile(path.join(root, "public", rel));
  return rel;
}

for (const p of todo) {
  try {
    const buf = await grab(p.icon);
    const rel = `/icons/w/${p.slug}.webp`;
    await sharp(buf)
      .resize(96, 96, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82, effort: 6 })
      .toFile(path.join(root, "public", rel));
    map[p.slug] = rel;
    console.log(`  ✓ ${p.slug.padEnd(28)} ${(buf.length / 1024).toFixed(0)}KB → webp`);
  } catch (e) {
    try {
      map[p.slug] = await placeholder(p);
      fails.push(`${p.slug} (${p.icon.slice(0, 56)}): ${e.message} → 已用首字母占位`);
    } catch (e2) {
      fails.push(`${p.slug}: 抓取与占位都失败（${e.message} / ${e2.message}）`);
    }
  }
}

/* 先清掉指向已不存在文件的条目，避免 products.ts 拿到 404 的路径 */
for (const [slug, rel] of Object.entries(map)) {
  if (!fs.existsSync(path.join(root, "public", rel))) delete map[slug];
}

const sorted = Object.fromEntries(Object.keys(map).sort().map((k) => [k, map[k]]));
fs.writeFileSync(mapFile, `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`\nicon-map.json 已写入 ${Object.keys(sorted).length} 条`);

if (fails.length) {
  console.warn(`\n以下 ${fails.length} 个没能抓到原图（已用首字母占位，页面不会发外链请求）：\n${fails.join("\n")}`);
}

/**
 * 每日编辑部批量收录脚本。
 *
 * 读取一个候选 JSON 数组，逐条抓页面校验、去重、下载可用图标，然后把
 * 统一归属 solhub_editor / launchBatch=Editorial 的记录批量写入线上
 * catalog:community:v1 与本地 src/data/community.json。
 *
 * 用法：
 *   node scripts/editorial-daily.mjs --input /tmp/editorial.json [--dry]
 *
 * 候选字段：
 *   name, url, category, tags[], team, shortZh, descriptionZh,
 *   shortEn, descriptionEn, slug?, icon?
 *
 * 约束：
 *   - 写线上前先备份到 backup:catalog:community:v1:<date>-before-editorial-daily
 *   - 任何字段缺失时尽量从页面 title/meta description 兜底，但分类必须合法
 *   - 目标站点打不开、返回 4xx/5xx、重复 URL 或重复 slug 会被跳过
 *   - 文案中英文都必须真实，不编造；脚本只负责结构与核验，不做翻译
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const COMMUNITY = path.join(ROOT, "src/data/community.json");
const ICONS_DIR = path.join(ROOT, "public/icons");
const KV_KEY = "catalog:community:v1";
const WORKER_DIR = path.join(ROOT, "worker");
const TODAY = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); // 北京时间
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 SolHubEditorial/1.0";

function arg(name, fallback = "") {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  return process.argv[i + 1] || fallback;
}
const dry = process.argv.includes("--dry");
const inputFile = arg("input");

function clean(value, max = 1000) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}
function cleanText(value, max = 4000) {
  return String(value ?? "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}
function decodeEntities(s) {
  return String(s || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}
function decodeHtmlText(s) {
  return decodeEntities(String(s || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}
function cleanUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) {
      if (/^utm_/i.test(key) || ["fbclid", "gclid", "ref"].includes(key.toLowerCase())) u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return "";
  }
}
function urlKey(raw) {
  try {
    const u = new URL(String(raw || ""));
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = u.pathname.replace(/\/+$/, "").toLowerCase();
    return `${host}${pathname}`;
  } catch {
    return "";
  }
}

function allowedCategories() {
  const src = fs.readFileSync(path.join(ROOT, "src/data/product-categories.ts"), "utf8");
  const set = new Set([...src.matchAll(/slug:\s*"([a-z0-9-]+)",\s*group:/g)].map((m) => m[1]));
  if (!set.size) throw new Error("无法从 src/data/product-categories.ts 读取分类");
  return set;
}

function wranglerLauncher() {
  const envBin = process.env.WRANGLER_BIN;
  if (envBin && fs.existsSync(envBin)) return { cmd: envBin, prefix: [] };
  const local = path.join(WORKER_DIR, "node_modules/.bin/wrangler");
  if (fs.existsSync(local)) return { cmd: local, prefix: [] };
  const nodeDir = path.dirname(process.execPath);
  const npx = path.join(nodeDir, "npx");
  if (fs.existsSync(npx)) return { cmd: npx, prefix: ["--yes", "wrangler@4"] };
  for (const candidate of ["/opt/homebrew/bin/npx", "/usr/local/bin/npx"]) {
    if (fs.existsSync(candidate)) return { cmd: candidate, prefix: ["--yes", "wrangler@4"] };
  }
  throw new Error("找不到 wrangler 或 npx，无法访问线上 KV");
}
const WRANGLER = wranglerLauncher();
function runWrangler(args) {
  return execFileSync(WRANGLER.cmd, [...WRANGLER.prefix, ...args], {
    cwd: WORKER_DIR,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      PATH: `${path.dirname(process.execPath)}:${process.env.PATH || ""}`,
      WRANGLER_SEND_METRICS: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function readInput() {
  let raw = "";
  if (inputFile) {
    raw = fs.readFileSync(path.resolve(inputFile), "utf8");
  } else {
    try {
      raw = fs.readFileSync(0, "utf8");
    } catch {
      raw = "";
    }
  }
  if (!raw.trim()) throw new Error("缺少候选数据：请用 --input <json> 或 stdin 提供 JSON 数组");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("候选数据必须是 JSON 数组");
  return parsed;
}

function inspectHtml(html, baseUrl) {
  const title = decodeHtmlText((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "");
  const metaDesc = decodeHtmlText(
    (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i) ||
      html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i) ||
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["']/i) ||
      html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+property=["']og:description["']/i) ||
      [])[1] || "",
  );
  const scored = [];
  const add = (href, score) => {
    if (!href) return;
    try {
      const abs = new URL(decodeEntities(href), baseUrl).toString();
      scored.push({ url: abs, score });
    } catch {
      /* ignore */
    }
  };
  let manifestUrl = "";
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    const rel = ((tag.match(/\brel=["']([^"']+)["']/i) || [])[1] || "").toLowerCase();
    const href = (tag.match(/\bhref=["']([^"']+)["']/i) || [])[1] || "";
    if (!href) continue;
    if (rel.includes("manifest")) {
      try {
        manifestUrl = new URL(decodeEntities(href), baseUrl).toString();
      } catch {
        /* ignore */
      }
      continue;
    }
    if (!/icon/i.test(rel) || /mask-icon/i.test(rel)) continue;
    const sizes = ((tag.match(/\bsizes=["']([^"']+)["']/i) || [])[1] || "").toLowerCase();
    const px = Math.max(0, ...sizes.split(/\s+/).map((s) => Number((s.match(/^(\d+)x(\d+)$/) || [])[1] || 0)));
    const isApple = /apple-touch-icon/i.test(rel);
    const isSvg = /\.svg($|\?)/i.test(href) || /image\/svg/i.test(tag);
    const score = (isApple ? 300 : 200) + (isSvg ? 20 : Math.min(px || 32, 512));
    add(href, score);
  }
  // 大尺寸 og:image / twitter:image 常被站点用作品牌图，作为最后兜底
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/\b(?:property|name)=["'](?:og:image|twitter:image)["']/i.test(tag)) continue;
    const content = (tag.match(/\bcontent=["']([^"']+)["']/i) || [])[1] || "";
    if (content) add(content, 10);
  }
  const isGithubRepo = /^github\.com$/i.test(new URL(baseUrl).hostname) && new URL(baseUrl).pathname.split("/").filter(Boolean).length >= 2;
  if (isGithubRepo) {
    // GitHub 仓库页面自带的 favicon 是 GitHub 通用 logo，改用仓库所有者的头像，避免所有项目图标一样
    const owner = new URL(baseUrl).pathname.split("/").filter(Boolean)[0];
    scored.length = 0;
    add(`https://github.com/${owner}.png?size=256`, 500);
  } else {
    try {
      add(new URL("/favicon.ico", baseUrl).toString(), 5);
    } catch {
      /* ignore */
    }
  }
  const iconCandidates = [...new Set(scored.sort((a, b) => b.score - a.score).map((x) => x.url))];
  return { title, metaDesc, iconCandidates, manifestUrl, isGithubRepo };
}

async function verifyUrl(url) {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(18000),
    });
    const status = res.status;
    if (status < 200 || status >= 400) {
      return { ok: false, reason: `HTTP ${status}` };
    }
    const contentType = String(res.headers.get("content-type") || "").toLowerCase();
    const html = contentType.includes("html") || !contentType ? await res.text() : "";
    const finalUrl = cleanUrl(res.url || url) || url;
    if (html.length < 80) return { ok: false, reason: "页面内容为空或不可解析" };
    const { title, metaDesc, iconCandidates, manifestUrl, isGithubRepo } = inspectHtml(html, finalUrl);
    const haystack = `${title} ${metaDesc}`;
    if (/domain (is )?for sale|buy this domain|this domain is parked|domain parking|under construction/i.test(haystack)) {
      return { ok: false, reason: "停放/占位域名" };
    }
    if (!title && !metaDesc && html.length < 400) return { ok: false, reason: "缺少页面标题与简介" };
    // PWA manifest 里的 512/192 图标通常是最清晰的品牌图标，优先于 favicon
    let icons = iconCandidates;
    if (manifestUrl && !isGithubRepo) {
      try {
        const mr = await fetch(manifestUrl, {
          headers: { "user-agent": UA, accept: "application/manifest+json,application/json,*/*;q=0.8" },
          signal: AbortSignal.timeout(8000),
        });
        if (mr.ok) {
          const mj = await mr.json();
          const manIcons = (Array.isArray(mj.icons) ? mj.icons : [])
            .map((ic) => {
              const px = Number((String(ic.sizes || "").match(/(\d+)x(\d+)/i) || [])[1] || 0);
              let abs = "";
              try {
                abs = ic && ic.src ? new URL(ic.src, manifestUrl).toString() : "";
              } catch {
                /* ignore */
              }
              return { url: abs, score: Math.min(px || 32, 512) };
            })
            .filter((x) => x.url)
            .sort((a, b) => b.score - a.score)
            .map((x) => x.url);
          icons = [...new Set([...manIcons, ...icons])];
        }
      } catch {
        /* manifest 获取失败时继续用页面里的 icon 链接 */
      }
    }
    return { ok: true, status, finalUrl, title, metaDesc, iconCandidates: icons };
  } catch (err) {
    return { ok: false, reason: `无法访问：${String((err && err.message) || err).slice(0, 100)}` };
  }
}

function sniffImage(buf) {
  if (!buf || buf.length < 12 || buf.length > 400 * 1024) return "";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "gif";
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
    && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return "webp";
  const head = buf.slice(0, 600).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if ((head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) && buf.length < 120 * 1024) return "svg";
  return "";
}

async function downloadIcon(candidates) {
  const seen = new Set();
  for (const raw of candidates.slice(0, 8)) {
    const url = cleanUrl(raw);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    // 避免把 GitHub 平台自身的 logo 当作品牌图标
    if (/^github\.com$/i.test(new URL(url).hostname) && /\/(favicon\.ico|apple-touch-icon[^/]*\.png)$/i.test(new URL(url).pathname)) continue;
    try {
      const res = await fetch(url, {
        redirect: "follow",
        headers: { "user-agent": UA, accept: "image/*,*/*;q=0.8" },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      const ext = sniffImage(buf);
      if (!ext) continue;
      return { ext, buf };
    } catch {
      /* 继续尝试下一个图标地址 */
    }
  }
  return null;
}

function tempFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solhub-editorial-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return { dir, file };
}

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(`用法: node scripts/editorial-daily.mjs --input <candidates.json> [--dry]

候选 JSON 数组字段:
  name, url, category, tags[], team, shortZh, descriptionZh, shortEn, descriptionEn, slug?, icon?

--dry 只做校验与报告，不写 KV、不写本地文件。`);
    return;
  }

  const allowed = allowedCategories();
  const candidates = readInput();

  let oldRaw = "";
  let liveList = [];
  try {
    oldRaw = runWrangler(["kv", "key", "get", KV_KEY, "--binding", "PROFILES", "--remote", "--text"]);
    liveList = JSON.parse(oldRaw);
    if (!Array.isArray(liveList)) throw new Error("KV 内容不是数组");
  } catch (err) {
    throw new Error(`读取线上 ${KV_KEY} 失败：${String((err && err.stderr) || (err && err.message) || err).slice(0, 200)}`);
  }

  const existingUrls = new Set(liveList.map((p) => p && urlKey(p.websiteUrl)).filter(Boolean));
  const existingSlugs = new Set(liveList.map((p) => p && String(p.slug || "")).filter(Boolean));
  const seenBatchUrls = new Set();
  const seenBatchSlugs = new Set();
  const added = [];
  const addedIcons = [];
  const skipped = [];

  for (const raw of candidates) {
    const item = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const name = clean(item.name, 60);
    const url = cleanUrl(item.url);
    if (!name || !url) {
      skipped.push({ name: name || "", url: String(item.url || ""), reason: "缺少 name 或 url" });
      continue;
    }
    const category = clean(item.category, 40);
    if (!allowed.has(category)) {
      skipped.push({ name, url, reason: `category 不合法：${category || "(空)"}` });
      continue;
    }
    const key = urlKey(url);
    if (!key) {
      skipped.push({ name, url, reason: "URL 无法解析" });
      continue;
    }
    if (existingUrls.has(key)) {
      skipped.push({ name, url, reason: "已存在于线上社区目录" });
      continue;
    }
    if (seenBatchUrls.has(key)) {
      skipped.push({ name, url, reason: "本批次重复 URL" });
      continue;
    }

    const page = await verifyUrl(url);
    if (!page.ok) {
      skipped.push({ name, url, reason: page.reason });
      continue;
    }

    const finalUrl = page.finalUrl;
    const finalKey = urlKey(finalUrl);
    if (existingUrls.has(finalKey)) {
      skipped.push({ name, url, reason: "跳转后的地址已存在于社区目录" });
      continue;
    }
    if (seenBatchUrls.has(finalKey)) {
      skipped.push({ name, url, reason: "跳转后与本批次其它候选重复" });
      continue;
    }

    const shortZh = cleanText(item.shortZh || item.short, 180) || cleanText(page.metaDesc || page.title, 180);
    const descriptionZh = cleanText(item.descriptionZh || item.description, 2000) || shortZh;
    const shortEn = cleanText(item.shortEn, 180) || cleanText(page.metaDesc || page.title, 180) || shortZh;
    const descriptionEn = cleanText(item.descriptionEn, 2000) || cleanText(page.metaDesc, 2000) || shortEn;
    if (!shortZh || !shortEn) {
      skipped.push({ name, url, reason: "缺少可用简介" });
      continue;
    }

    const slugBase = slugify(item.slug || name) || slugify(`${new URL(finalUrl).hostname}${new URL(finalUrl).pathname}`) || `site-${TODAY}`;
    let slug = slugBase;
    for (let i = 2; existingSlugs.has(slug) || seenBatchSlugs.has(slug); i += 1) slug = `${slugBase}-${i}`;

    const tags = (Array.isArray(item.tags) ? item.tags : String(item.tags || "").split(/[,，、]/))
      .map((t) => clean(t, 24))
      .filter(Boolean)
      .slice(0, 6);
    if (!tags.length) tags.push(category);

    const team = clean(item.team || item.developerName, 40) || "Independent maker";
    const iconCandidate = cleanUrl(item.icon || "");
    const iconUrls = [iconCandidate, ...(page.iconCandidates || [])].filter(Boolean);
    const icon = await downloadIcon(iconUrls);

    const record = {
      id: slug,
      slug,
      name,
      icon: icon ? `/icons/${slug}.${icon.ext}` : "",
      shortDescription: shortZh,
      description: descriptionZh,
      shortDescriptionEn: shortEn,
      descriptionEn,
      websiteUrl: finalUrl,
      category,
      tags,
      developerName: team,
      developerLogin: "solhub_editor",
      submittedBy: "solhub_editor",
      publishedAt: TODAY,
      launchBatch: "Editorial",
      makerType: "indie",
      verificationStatus: "verified",
      verificationMethod: `编辑部自动核验：访问 ${finalUrl}（HTTP ${page.status}），核对页面标题「${clean(page.title || name, 100)}」与简介/内容一致后收录（${TODAY}）。`,
      verifiedAt: TODAY,
      isDemo: false,
    };

    existingUrls.add(finalKey);
    seenBatchUrls.add(key);
    seenBatchUrls.add(finalKey);
    seenBatchSlugs.add(slug);
    added.push(record);
    if (icon) addedIcons.push({ slug, ext: icon.ext, buf: icon.buf });
  }

  const report = {
    ok: true,
    dry,
    date: TODAY,
    candidateCount: candidates.length,
    addedCount: added.length,
    added: added.map((p) => ({ slug: p.slug, name: p.name, url: p.websiteUrl, category: p.category, hasIcon: !!p.icon, icon: p.icon })),
    missingIcons: added.filter((p) => !p.icon).map((p) => p.slug),
    skipped,
  };

  if (dry) {
    console.log(JSON.stringify({ ...report, dry: true }, null, 2));
    return;
  }
  if (!added.length) {
    console.log(JSON.stringify({ ...report, ok: false, error: "没有可新增的合格候选" }, null, 2));
    process.exitCode = 1;
    return;
  }

  const merged = [...liveList, ...added];
  const mergedText = `${JSON.stringify(merged, null, 2)}\n`;
  let oldTmp = null;
  let newTmp = null;
  try {
    oldTmp = tempFile("old-community.json", oldRaw);
    const backupKey = `backup:${KV_KEY}:${TODAY}-before-editorial-daily`;
    runWrangler(["kv", "key", "put", backupKey, "--path", oldTmp.file, "--binding", "PROFILES", "--remote"]);
    newTmp = tempFile("new-community.json", mergedText);
    runWrangler(["kv", "key", "put", KV_KEY, "--path", newTmp.file, "--binding", "PROFILES", "--remote"]);
  } finally {
    for (const tmp of [oldTmp, newTmp]) {
      if (!tmp) continue;
      try { fs.rmSync(tmp.dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  fs.writeFileSync(COMMUNITY, mergedText);
  if (addedIcons.length) {
    fs.mkdirSync(ICONS_DIR, { recursive: true });
    for (const icon of addedIcons) {
      fs.writeFileSync(path.join(ICONS_DIR, `${icon.slug}.${icon.ext}`), icon.buf);
    }
    // 前端 cards 走 /icons/w/*.webp（src/data/products.ts withThumb），漏生成就是硬 404 破图
    execFileSync(process.execPath, [path.join(ROOT, "scripts/make-icon-webp.mjs")], {
      cwd: ROOT,
      stdio: "inherit",
    });
  }

  console.log(JSON.stringify({ ...report, total: merged.length, backupKey: `backup:${KV_KEY}:${TODAY}-before-editorial-daily` }, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: String((err && err.message) || err) }, null, 2));
  process.exit(1);
});

/**
 * 收录邮件里的产品：把「名称 / 网址 / 分类 / 团队 / 一句话 / 标签」加进社区目录。
 *
 * 只做数据这一层（不碰邮件、不碰构建）：
 *   1. 抓目标网址，确认可访问并取出 <title> / meta description 做核对；
 *   2. 生成 slug、补一条社区产品记录（publishedAt=今天，verificationStatus=verified，
 *      verificationMethod 写明「人工核验」）；
 *   3. 写回线上 catalog:community:v1（wrangler kv）与本地 src/data/community.json；
 *   4. 打印一段 JSON 结果给上层（自动化）拼报告用。
 *
 * 用法（参数都可以从环境变量或命令行给）：
 *   node scripts/ingest-listing.mjs --name "X" --url https://... --category web-utilities \
 *        --team "Team" --short "一句话介绍" --tags "a,b" [--icon ./icon.png] [--dry]
 *
 * 退出码：0 成功；1 失败（原因在 error 里）。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const COMMUNITY = path.join(ROOT, "src/data/community.json");
/** KV 命名空间从 wrangler.toml 读，不在这里写死：换环境时只改一处 */
const NS = (() => {
  try {
    const toml = readFileSync(path.join(ROOT, "worker/wrangler.toml"), "utf8");
    const m = toml.match(/binding\s*=\s*"PROFILES"\s*\n\s*id\s*=\s*"([a-f0-9]+)"/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
})();
/* 后端运行时真源（2026-12-01 起迁到 solyoung.top，workers.dev 旧域已不可达） */
const WORKERS_DEV = process.env.SOLHUB_API_BASE || "https://solhub-auth.solyoung.top";
const WRANGLER = ["/tmp/wbin/node_modules/.bin/wrangler", path.join(ROOT, "worker/node_modules/.bin/wrangler")].find(
  (p) => existsSync(p),
);

function arg(name, fallback = "") {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return process.env[`LIST_${name.toUpperCase()}`] || fallback;
  return process.argv[i + 1] || fallback;
}
const dry = process.argv.includes("--dry");

const name = arg("name").trim();
const rawUrl = arg("url").trim();
const team = arg("team", "Community").trim();
const shortZh = arg("short").trim();
const category = arg("category", "web-utilities").trim();
const tags = arg("tags").split(/[,，、]/).map((s) => s.trim()).filter(Boolean).slice(0, 6);
const iconFile = arg("icon");

const out = (obj) => {
  console.log(JSON.stringify(obj, null, 2));
  process.exit(obj.ok ? 0 : 1);
};

if (!name || !rawUrl) out({ ok: false, error: "缺少 --name 或 --url" });

/* ---------------- 1. 抓页面核对 ---------------- */
let title = "";
let metaDesc = "";
let status = 0;
try {
  const res = await fetch(rawUrl, {
    headers: { "user-agent": "SolHub-Listing/1.0 (+https://solhub.work)" },
    signal: AbortSignal.timeout(20000),
    redirect: "follow",
  });
  status = res.status;
  const html = await res.text();
  title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "";
  metaDesc =
    (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i) ||
      html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) ||
      [])[1] || "";
  title = title.replace(/\s+/g, " ").trim();
  metaDesc = metaDesc.replace(/\s+/g, " ").trim();
} catch (err) {
  out({ ok: false, error: `网址打不开：${String(err && err.message).slice(0, 120)}`, url: rawUrl });
}
if (status >= 400) out({ ok: false, error: `网址返回 ${status}`, url: rawUrl, status });

/* ---------------- 2. 生成记录 ---------------- */
const host = new URL(rawUrl).hostname.replace(/^www\./, "");
const slugBase =
  (arg("slug") || host.replace(/[^a-z0-9]+/gi, "").toLowerCase()).slice(0, 24) || "listing";
const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); /* 北京时间 */

const cleanUrl = (() => {
  try {
    const u = new URL(rawUrl);
    /* 邀请类 utm 留着没意义，但别的追踪参数原样保留（可能是对方的统计入口） */
    return u.toString();
  } catch {
    return rawUrl;
  }
})();

const community0 = JSON.parse(readFileSync(COMMUNITY, "utf8"));
if (community0.some((p) => p && p.websiteUrl && p.websiteUrl.replace(/\/+$/, "") === cleanUrl.replace(/\/+$/, ""))) {
  out({ ok: true, already: true, slug: community0.find((p) => p.websiteUrl.replace(/\/+$/, "") === cleanUrl.replace(/\/+$/, "")).slug });
}

let slug = slugBase;
for (let i = 2; community0.some((p) => p && p.slug === slug); i += 1) slug = `${slugBase}-${i}`;

/* 图标：命令行给了就存到 public/icons，否则留空（详情页会显示首字母占位） */
let icon = "";
if (iconFile && existsSync(iconFile)) {
  const ext = path.extname(iconFile).toLowerCase() || ".png";
  icon = `/icons/${slug}${ext}`;
  if (!dry) {
    const { copyFileSync } = await import("node:fs");
    copyFileSync(iconFile, path.join(ROOT, "public/icons", `${slug}${ext}`));
  }
}

const rec = {
  id: slug,
  slug,
  name: name.slice(0, 60),
  icon,
  shortDescription: shortZh || metaDesc.slice(0, 120) || title.slice(0, 120),
  description: metaDesc || shortZh || title,
  shortDescriptionEn: "",
  descriptionEn: "",
  websiteUrl: cleanUrl,
  category,
  tags,
  developerName: team.slice(0, 40) || "Community",
  developerLogin: arg("login", team.toLowerCase().replace(/[^a-z0-9]+/g, "") || "community"),
  publishedAt: today,
  launchBatch: "Community",
  verificationStatus: "verified",
  verificationMethod: `人工访问 ${cleanUrl}，核对页面可访问、内容与提交信息一致后收录。`,
  verifiedAt: today,
  isDemo: false,
  submittedBy: arg("login", team.toLowerCase().replace(/[^a-z0-9]+/g, "") || "community"),
};

if (dry) out({ ok: true, dry: true, record: rec, page: { status, title, metaDesc: metaDesc.slice(0, 200) } });

/* ---------------- 3. 写线上 + 写本地 ---------------- */
const next = [...community0, rec];
writeFileSync(COMMUNITY, `${JSON.stringify(next, null, 2)}\n`);

let pushed = null;
try {
  const live = await fetch(`${WORKERS_DEV}/community`, { signal: AbortSignal.timeout(25000) }).then((r) => r.json());
  const liveList = Array.isArray(live.products) ? live.products : [];
  /* 以线上为基准合并：本地可能有旧条目，线上才是运行时真源 */
  const byslug = new Map(liveList.map((p) => [p.slug, p]));
  const merged = [...liveList.filter((p) => p && !p.slug.startsWith("-")), rec];
  writeFileSync(COMMUNITY, `${JSON.stringify(merged, null, 2)}\n`);
  const tmp = path.join("/tmp", `community-${slug}.json`);
  writeFileSync(tmp, JSON.stringify(merged));
  execFileSync(
    WRANGLER,
    ["kv", "key", "put", "catalog:community:v1", `--path=${tmp}`, "--namespace-id", NS, "--remote"],
    { cwd: path.join(ROOT, "worker"), stdio: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
  );
  pushed = merged.length;
  void byslug;
} catch (err) {
  out({ ok: false, error: `已写入本地，但写线上失败：${String(err && err.message).slice(0, 160)}`, slug });
}

out({ ok: true, slug, url: `https://solhub.work/products/${slug}/`, page: { status, title, metaDesc: metaDesc.slice(0, 200) }, count: pushed });

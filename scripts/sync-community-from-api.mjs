/**
 * 构建前把「社区产品」目录换成云端实时数据。
 *
 * 背景：产品列表与详情页是构建期烘进静态站的。过去社区目录的运行时真源在云端 KV，
 * 删除产品时只是「尽力」写回 GitHub 仓库；一旦 GITHUB_PAT 失效，仓库里就会残留
 * 已删除的产品，用户看到的就是「我在我的作品里删了，产品页还在」。
 *
 * 这里改成构建期直接读公开的 /community 接口（无需密钥），以云端为唯一真源。
 * 接口临时不可用时保留仓库数据，不阻塞构建。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "src/data/community.json");
const statsTarget = path.join(root, "src/data/public-stats.json");
const CUSTOM = (process.env.SOLHUB_API_BASE || "").replace(/\/$/, "");

/**
 * 候选入口，按顺序尝试。
 *
 * 2026-12-22 起 Worker 已关闭 workers.dev 旁路，只保留自定义域名；
 * 失败时脚本会保留仓库现有社区目录，不会把数据写坏。
 */
const ENDPOINTS = [
  ...(CUSTOM ? [CUSTOM] : []),
  "https://solhub-auth.solyoung.top",
  "https://solhub.work/api",
];

/** 仓库里 community.json 的字段白名单：丢掉接口带出的空串与前端专用字段。
 *  新增字段记得两边都加：worker 的 /community 白名单 + 这里，
 *  少一处就会被「同步」清掉（2026-12-09 shortDescriptionZh 就是这么丢的）。 */
const FIELDS = [
  "id", "slug", "name", "icon", "screenshots", "shortDescription", "description",
  "shortDescriptionEn", "descriptionEn",
  "shortDescriptionZh", "descriptionZh",
  "websiteUrl", "category", "tags",
  "developerName", "developerLogin", "submittedBy", "publishedAt", "launchBatch",
  "verificationStatus", "verificationMethod", "verifiedAt", "isDemo", "kind", "rankPosition",
  "makerType", "hidden",
];

function normalize(p) {
  const out = {};
  for (const k of FIELDS) {
    const v = p[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) continue;
    out[k] = v;
  }
  return out;
}

/** 单次抓取：成功返回产品数组，失败抛出带诊断信息的错误 */
async function fetchOnce(base) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`${base}/community`, {
      cache: "no-store",
      signal: ctrl.signal,
      /* Cloudflare 会按 UA 判定爬虫：明确声明自己是构建机器人 */
      headers: { "user-agent": "SolHub-Build/1.0 (+https://solhub.work/docs/)" },
    });
    if (!res.ok) {
      let body = "";
      try {
        body = (await res.text()).slice(0, 200);
      } catch {
        /* 忽略 */
      }
      const headers = ["server", "cf-mitigated", "cf-ray", "content-type"]
        .map((h) => `${h}=${res.headers.get(h) || "-"}`)
        .join(" ");
      throw new Error(`HTTP ${res.status} ${headers} body=${body.replace(/\s+/g, " ").slice(0, 120)}`);
    }
    const data = await res.json();
    if (!data || !Array.isArray(data.products)) throw new Error("返回体没有 products 数组");
    return data.products.map(normalize).filter((p) => p.slug && p.name);
  } finally {
    clearTimeout(timer);
  }
}

/** 逐个候选入口试，第一个成功的就用；全失败时把每次的错误一起报出来 */
async function fetchCommunity() {
  const errors = [];
  for (const base of ENDPOINTS) {
    try {
      const list = await fetchOnce(base);
      console.log(`社区目录来自 ${base}（${list.length} 条）`);
      return list;
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      errors.push(`${base} -> ${msg}`);
      console.warn(`同步入口失败：${base} -> ${msg}`);
    }
  }
  throw new Error(errors.join(" | "));
}

const before = readFileSync(target, "utf8");
try {
  const list = await fetchCommunity();
  /* 云端意外清空时不要把仓库目录一起抹掉，保留旧数据等人工确认 */
  if (list.length < 20) throw new Error(`云端目录只有 ${list.length} 条，疑似异常，保留仓库数据`);
  const next = JSON.stringify(list, null, 2) + "\n";
  if (next === before) {
    console.log(`community.json 已是最新（${list.length} 条）`);
  } else {
    writeFileSync(target, next, "utf8");
    console.log(`community.json 已按云端刷新：${JSON.parse(before).length} -> ${list.length} 条`);
  }
} catch (e) {
  console.warn(`同步社区目录失败，保留仓库数据：${e && e.message ? e.message : e}`);
}

/* ---------- 同步首页/名录共用的公开统计口径（/stats/public） ---------- */

async function fetchStatsOnce(base) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`${base}/stats/public`, {
      cache: "no-store",
      signal: ctrl.signal,
      headers: { "user-agent": "SolHub-Build/1.0 (+https://solhub.work/docs/)" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const s = data && data.stats;
    if (!s || typeof s.registeredUsers !== "number" || typeof s.developers !== "number" || !s.products) {
      throw new Error("返回体没有 stats");
    }
    return s;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchStats() {
  const errors = [];
  for (const base of ENDPOINTS) {
    try {
      const stats = await fetchStatsOnce(base);
      console.log(`公开统计来自 ${base}`);
      return stats;
    } catch (e) {
      errors.push(`${base} -> ${e && e.message ? e.message : e}`);
    }
  }
  throw new Error(errors.join(" | "));
}

let statsBefore = "";
try { statsBefore = readFileSync(statsTarget, "utf8"); } catch { /* 首次生成 */ }
try {
  const s = await fetchStats();
  const n = (v) => Math.max(0, Math.floor(Number(v) || 0));
  const p = s.products || {};
  const next = JSON.stringify({
    registeredUsers: n(s.registeredUsers),
    developers: n(s.developers),
    officialAccounts: n(s.officialAccounts),
    verifiedDevelopers: n(s.verifiedDevelopers),
    products: {
      total: n(p.total),
      indie: n(p.indie),
      company: n(p.company),
      userSubmitted: n(p.userSubmitted),
      editorial: n(p.editorial),
      indieUserSubmitted: n(p.indieUserSubmitted),
      indieEditorial: n(p.indieEditorial),
    },
  }, null, 2) + "\n";
  if (next === statsBefore) {
    console.log(`public-stats.json 已是最新（${s.registeredUsers} 注册用户 · ${s.developers} 开发者）`);
  } else {
    writeFileSync(statsTarget, next, "utf8");
    console.log(`public-stats.json 已按云端刷新：${s.registeredUsers} 注册用户 · ${s.developers} 开发者`);
  }
} catch (e) {
  console.warn(`同步公开统计失败，保留仓库数据：${e && e.message ? e.message : e}`);
}

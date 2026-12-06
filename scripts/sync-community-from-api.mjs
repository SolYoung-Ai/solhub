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
const api = (process.env.SOLHUB_API_BASE || "https://solhub-auth.solyoung.top").replace(/\/$/, "");

/** 仓库里 community.json 的字段白名单：丢掉接口带出的空串与前端专用字段。 */
const FIELDS = [
  "id", "slug", "name", "icon", "shortDescription", "description",
  "shortDescriptionEn", "descriptionEn", "websiteUrl", "category", "tags",
  "developerName", "developerLogin", "submittedBy", "publishedAt", "launchBatch",
  "verificationStatus", "verificationMethod", "verifiedAt", "isDemo", "kind", "rankPosition",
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

async function fetchCommunity() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`${api}/community`, {
      cache: "no-store",
      signal: ctrl.signal,
      /* Cloudflare 会按 UA 判定爬虫：明确声明自己是构建机器人，免得被 Bot 规则拦成 403 */
      headers: { "user-agent": "SolHub-Build/1.0 (+https://solhub.work/docs/)" },
    });
    if (!res.ok) {
      /* 出问题时把能定位的东西打出来：状态、Cloudflare 相关头、响应体前 300 字 */
      let body = "";
      try {
        body = (await res.text()).slice(0, 300);
      } catch {
        /* 忽略 */
      }
      const headers = ["server", "cf-mitigated", "cf-ray", "cf-chl-bypass", "content-type"]
        .map((h) => `${h}=${res.headers.get(h) || "-"}`)
        .join(" ");
      throw new Error(`HTTP ${res.status} ${headers} body=${body.replace(/\s+/g, " ")}`);
    }
    const data = await res.json();
    if (!data || !Array.isArray(data.products)) throw new Error("返回体没有 products 数组");
    return data.products.map(normalize).filter((p) => p.slug && p.name);
  } finally {
    clearTimeout(timer);
  }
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

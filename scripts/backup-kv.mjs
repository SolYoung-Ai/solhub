#!/usr/bin/env node
/**
 * KV 全量备份 —— 通过 Cloudflare REST API 把整个 namespace 导出成本地 JSON。
 *
 * 为什么不用 `wrangler kv:key list/get`：它逐条串行读、没有并发控制，
 * 上千个键要跑十几分钟，而且拿不到稳定的校验和。直接打 API 可以自己控并发，
 * 也方便放进 GitHub Actions 定时跑。
 *
 * 用法：
 *   CLOUDFLARE_API_TOKEN=xxx node scripts/backup-kv.mjs
 *
 * 环境变量：
 *   CLOUDFLARE_API_TOKEN   必需。权限：Account → Workers KV Storage → Read
 *   CLOUDFLARE_ACCOUNT_ID  可选，默认从 worker/wrangler.toml 读
 *   KV_NAMESPACE_ID        可选，默认从 worker/wrangler.toml 读
 *   KV_BACKUP_DIR          可选，默认 backup/kv
 *   KV_BACKUP_CONCURRENCY  可选，默认 8（CF 对单账号有速率限制，别调太高）
 *
 * 输出：
 *   <dir>/kv-YYYY-MM-DDTHH-mm-ss.json   全部键值
 *   <dir>/kv-....sha256                 对应校验和
 *
 * 注意：导出包里含用户邮箱、密码哈希、会话记录，属于全站最敏感的数据。
 * 仓库是 public 的，所以**不要**把它接进本仓库的 GitHub Actions ——
 * public 仓库的 artifact 与 Release 附件任何人都能下载。只能落在本机或私有存储里。
 * 定时与恢复见 docs/KV-BACKUP.md。
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.cloudflare.com/client/v4";

const token = process.env.CLOUDFLARE_API_TOKEN || "";
if (!token) {
  console.error("缺少 CLOUDFLARE_API_TOKEN。在 CF 后台 → My Profile → API Tokens 建一个，");
  console.error("权限至少给 Account → Workers KV Storage → Read。");
  process.exit(1);
}

/** 从 wrangler.toml 抠出 account_id 与 KV namespace id，避免两处手抄 */
async function readWrangler() {
  const toml = await readFile(join(ROOT, "worker/wrangler.toml"), "utf8");
  const account = (toml.match(/^account_id\s*=\s*"([^"]+)"/m) || [])[1] || "";
  const kv = (toml.match(/\[\[kv_namespaces\]\][\s\S]*?id\s*=\s*"([^"]+)"/) || [])[1] || "";
  return { account, kv };
}

const wrangler = await readWrangler();
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || wrangler.account;
const namespaceId = process.env.KV_NAMESPACE_ID || wrangler.kv;
if (!accountId || !namespaceId) {
  console.error("拿不到 account_id 或 KV namespace id，请用环境变量显式指定。");
  process.exit(1);
}

const outDir = process.env.KV_BACKUP_DIR ? resolve(process.env.KV_BACKUP_DIR) : join(ROOT, "backup/kv");
const concurrency = Math.max(1, Math.min(16, Number(process.env.KV_BACKUP_CONCURRENCY) || 8));
const base = `${API}/accounts/${accountId}/storage/kv/namespaces/${namespaceId}`;

const auth = { Authorization: `Bearer ${token}` };

/** 带退避的 fetch：CF 偶发 429，直接失败会让整次备份白跑 */
async function cf(path, init = {}, tries = 4) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    const res = await fetch(base + path, { ...init, headers: { ...auth, ...(init.headers || {}) } });
    if (res.ok) return res;
    if (res.status === 429 || res.status >= 500) {
      const wait = 500 * 2 ** (attempt - 1);
      console.warn(`  ${res.status}，${wait}ms 后重试（${attempt}/${tries}）`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    const body = await res.text().catch(() => "");
    throw new Error(`${path} → ${res.status} ${body.slice(0, 200)}`);
  }
  throw new Error(`${path} 重试 ${tries} 次仍失败`);
}

/** 列出全部键（分页游标） */
async function listAllKeys() {
  const names = [];
  let cursor = "";
  for (;;) {
    const q = new URLSearchParams({ limit: "1000" });
    if (cursor) q.set("cursor", cursor);
    const res = await cf(`/keys?${q}`);
    const json = await res.json();
    if (!json.success) throw new Error(`列键失败：${JSON.stringify(json.errors || json).slice(0, 200)}`);
    for (const k of json.result || []) names.push(k.name);
    if (!json.result_info || json.result_info.list_complete) break;
    cursor = json.result_info.cursor || "";
    if (!cursor) break;
  }
  return names;
}

/** 读单个值：文本原样存，非 UTF-8 的转 base64 并标记，避免二进制被替换字符污染 */
async function readValue(key) {
  const res = await cf(`/values/${encodeURIComponent(key)}`);
  const buf = Buffer.from(await res.arrayBuffer());
  try {
    return { v: new TextDecoder("utf-8", { fatal: true }).decode(buf), enc: "utf8" };
  } catch {
    return { v: buf.toString("base64"), enc: "base64" };
  }
}

/** 小并发池：保持顺序输出结果，同时限制同时打开的连接数 */
async function pool(items, limit, worker) {
  const out = new Array(items.length);
  let next = 0;
  async function run() {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

console.log(`备份 KV namespace ${namespaceId}（账号 ${accountId.slice(0, 8)}…）`);
const startedAt = Date.now();
const keys = await listAllKeys();
console.log(`共 ${keys.length} 个键，并发 ${concurrency} 读取值…`);

let done = 0;
const entries = await pool(keys, concurrency, async (key) => {
  const rec = await readValue(key);
  done += 1;
  if (done % 100 === 0 || done === keys.length) process.stdout.write(`  已读 ${done}/${keys.length}\r`);
  return [key, rec];
});
process.stdout.write("\n");

/* 按 key 排序，同样的数据每次导出得到同样的字节序，校验和才有可比性 */
const data = {};
for (const [k, rec] of [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
  data[k] = rec;
}

const payload = JSON.stringify(
  {
    format: "solhub-kv-backup/1",
    exportedAt: new Date().toISOString(),
    namespace: namespaceId,
    count: keys.length,
    entries: data,
  },
  null,
  1,
);

const sha = createHash("sha256").update(payload).digest("hex");
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const file = join(outDir, `kv-${stamp}.json`);

await mkdir(outDir, { recursive: true });
await writeFile(file, payload, "utf8");
await writeFile(`${file}.sha256`, `${sha}  ${`kv-${stamp}.json`}\n`, "utf8");

const mb = (Buffer.byteLength(payload) / 1024 / 1024).toFixed(2);
console.log(`完成：${file}`);
console.log(`  ${keys.length} 个键，${mb} MB，用时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
console.log(`  sha256 ${sha}`);

/* 给 CI 用的机器可读输出 */
if (process.env.GITHUB_OUTPUT) {
  const { appendFile } = await import("node:fs/promises");
  await appendFile(process.env.GITHUB_OUTPUT, `file=${file}\nsha256=${sha}\ncount=${keys.length}\n`);
}

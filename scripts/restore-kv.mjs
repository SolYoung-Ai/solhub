#!/usr/bin/env node
/**
 * KV 恢复 —— 把 backup-kv.mjs 导出的归档写回 Cloudflare KV。
 *
 * 这是破坏性操作：同名键会被覆盖。所以默认只做预演（dry-run），
 * 必须显式加 --write 才会真的写。先看一遍要动多少键、动哪些，再决定。
 *
 * 用法：
 *   node scripts/restore-kv.mjs backup/kv/kv-2026-12-15T03-17-00.json            # 预演
 *   node scripts/restore-kv.mjs backup/kv/kv-....json --write                    # 真写
 *   node scripts/restore-kv.mjs backup/kv/kv-....json --write --only user:        # 只恢复某个前缀
 *   node scripts/restore-kv.mjs backup/kv/kv-....json --write --verify-sha <sha>  # 先校验归档完整性
 *
 * 环境变量同 backup-kv.mjs（CLOUDFLARE_API_TOKEN 必需）。
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.cloudflare.com/client/v4";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const write = args.includes("--write");
const onlyIdx = args.indexOf("--only");
const only = onlyIdx >= 0 ? args[onlyIdx + 1] || "" : "";
const shaIdx = args.indexOf("--verify-sha");
const expectSha = shaIdx >= 0 ? args[shaIdx + 1] || "" : "";

if (!file) {
  console.error("用法：node scripts/restore-kv.mjs <备份文件> [--write] [--only 前缀] [--verify-sha <sha>]");
  process.exit(1);
}

const token = process.env.CLOUDFLARE_API_TOKEN || "";
if (!token) {
  console.error("缺少 CLOUDFLARE_API_TOKEN（权限需要 Workers KV Storage → Edit）。");
  process.exit(1);
}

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

const raw = await readFile(resolve(file), "utf8");
const backup = JSON.parse(raw);
if (backup.format !== "solhub-kv-backup/1" || !backup.entries) {
  console.error("这不是 backup-kv.mjs 生成的归档。");
  process.exit(1);
}

/* 有给期望校验和就先核对：归档被截断或改动过，恢复只会把坏数据写回去 */
if (expectSha) {
  const actual = createHash("sha256").update(raw).digest("hex");
  if (actual !== expectSha) {
    console.error(`校验和不符。\n  期望 ${expectSha}\n  实际 ${actual}`);
    console.error("归档可能损坏或被改动，已中止。");
    process.exit(1);
  }
  console.log("校验和一致。");
}

const allKeys = Object.keys(backup.entries);
const keys = only ? allKeys.filter((k) => k.startsWith(only)) : allKeys;
if (!keys.length) {
  console.error(`没有匹配的键${only ? `（前缀 ${only}）` : ""}。`);
  process.exit(1);
}

console.log(`归档：${backup.exportedAt}，共 ${allKeys.length} 个键`);
console.log(`本次将处理 ${keys.length} 个键${only ? `（前缀 ${only}）` : ""}`);

if (!write) {
  console.log("\n预演模式 —— 不会写入任何数据。要真的写，加 --write。");
  for (const k of keys.slice(0, 25)) {
    const rec = backup.entries[k];
    const size = rec.enc === "base64" ? Math.ceil(rec.v.length * 0.75) : Buffer.byteLength(rec.v);
    console.log(`  ${k}  (${size} B${rec.enc === "base64" ? "，base64" : ""})`);
  }
  if (keys.length > 25) console.log(`  …还有 ${keys.length - 25} 个`);
  process.exit(0);
}

const base = `${API}/accounts/${accountId}/storage/kv/namespaces/${namespaceId}`;
const concurrency = Math.max(1, Math.min(16, Number(process.env.KV_BACKUP_CONCURRENCY) || 8));

async function put(key, rec, tries = 4) {
  const body = rec.enc === "base64" ? Buffer.from(rec.v, "base64") : rec.v;
  for (let attempt = 1; attempt <= tries; attempt++) {
    const res = await fetch(`${base}/values/${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
      },
      body,
    });
    if (res.ok) return;
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
      continue;
    }
    const text = await res.text().catch(() => "");
    throw new Error(`${key} → ${res.status} ${text.slice(0, 160)}`);
  }
  throw new Error(`${key} 重试 ${tries} 次仍失败`);
}

let done = 0;
let failed = 0;
let next = 0;

async function worker() {
  for (;;) {
    const i = next++;
    if (i >= keys.length) return;
    const k = keys[i];
    try {
      await put(k, backup.entries[k]);
    } catch (err) {
      failed += 1;
      console.error(`\n失败：${err.message}`);
    }
    done += 1;
    if (done % 50 === 0 || done === keys.length) process.stdout.write(`  已写 ${done}/${keys.length}\r`);
  }
}

console.log(`并发 ${concurrency} 写入…`);
await Promise.all(Array.from({ length: Math.min(concurrency, keys.length) }, worker));
process.stdout.write("\n");

/* KV 写入后边缘缓存最多 60s 才刷新，别在这里立刻验证读 */
console.log(`完成：成功 ${keys.length - failed}，失败 ${failed}`);
console.log("注意：KV 是最终一致的，写入后其它机房最多 60 秒才能读到新值。");
if (failed) process.exit(1);

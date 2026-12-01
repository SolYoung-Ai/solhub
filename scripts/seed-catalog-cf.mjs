/**
 * 把「官方目录索引 + 社区提交目录」灌进 Cloudflare Worker 的 PROFILES KV。
 *
 * 2026-12-01 起后端全量在 Cloudflare Worker（https://solhub-auth.solyoung.top），
 * 旧的 seed-catalog-pg.mjs 连的是已停用的 CloudBase PG，不能再用。
 *
 * 运行时真源是 KV：
 *   catalog:index:v1      ← src/data/product-index.json（由 build-product-index.mjs 生成）
 *   catalog:community:v1  ← src/data/community.json（仅初始种子）
 * 所以改完 src/data/products.ts 或图标文件名，要依次跑：
 *   node scripts/build-product-index.mjs
 *   node scripts/seed-catalog-cf.mjs
 *
 * catalog:community:v1 会被 /publish、编辑、删除运行时改写。默认只在 KV 里
 * 没有该键、或内容与仓库种子一致时才写；已分叉则跳过，避免冲掉用户提交。
 * 确需强覆盖加 --force-community（会先把旧值备份成 backup:<key>:<日期>）。
 *
 * 用法：
 *   node scripts/seed-catalog-cf.mjs [--force-community] [--dry-run]
 *
 * 凭据走 wrangler 已有的 OAuth 登录（worker 目录），不写进仓库。
 */
import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const workerDir = path.join(root, "worker");
const wrangler = path.join(workerDir, "node_modules/.bin/wrangler");
if (!existsSync(wrangler)) {
  console.error(`✗ 找不到 wrangler：${wrangler}（先在 worker/ 跑 npm install）`);
  process.exit(1);
}

const jobs = [
  { key: "catalog:index:v1", file: "src/data/product-index.json" },
  { key: "catalog:community:v1", file: "src/data/community.json" },
];
for (const job of jobs) {
  if (!existsSync(path.join(root, job.file))) {
    console.error(`✗ 缺少文件 ${job.file}`);
    process.exit(1);
  }
}

const forceCommunity = process.argv.includes("--force-community");
const dryRun = process.argv.includes("--dry-run");

function wranglerKv(args) {
  return execFileSync(wrangler, args, {
    cwd: workerDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
}

function kvGet(key) {
  try {
    return wranglerKv(["kv", "key", "get", key, "--binding", "PROFILES", "--remote", "--text"]);
  } catch (err) {
    console.error(`✗ 读取 ${key} 失败：${String(err.stderr || err.message || err).trim()}`);
    process.exit(1);
  }
}

function kvPutFromFile(key, file) {
  return wranglerKv(["kv", "key", "put", key, "--path", file, "--binding", "PROFILES", "--remote"]);
}

/** JSON 语义相等即可，避免 KV 里格式化不同就被误判为「已有运行时数据」 */
function sameContent(a, b) {
  if (a === b) return true;
  try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); }
  catch { return false; }
}

for (const job of jobs) {
  const file = path.join(root, job.file);
  const value = readFileSync(file, "utf8");
  const old = kvGet(job.key);

  if (job.key === "catalog:community:v1" && !forceCommunity && old && !sameContent(old, value)) {
    console.log(`· 跳过 ${job.key}：KV 已有运行时数据且与仓库种子不同`);
    console.log("  这是防覆盖保护。确需覆盖请加 --force-community（会先备份旧值）。");
    continue;
  }
  if (sameContent(old, value)) {
    console.log(`· 跳过 ${job.key}：KV 内容已一致`);
    continue;
  }
  if (dryRun) {
    console.log(`· [dry-run] 将写入 ${job.key} ← ${job.file}（${value.length} 字节）`);
    continue;
  }
  if (old) {
    const tmp = path.join(os.tmpdir(), `solhub-backup-${Date.now()}.json`);
    const backupKey = `backup:${job.key}:${new Date().toISOString().slice(0, 10)}`;
    try {
      writeFileSync(tmp, old);
      kvPutFromFile(backupKey, tmp);
      console.log(`  ✓ 旧值已备份到 ${backupKey}`);
    } finally {
      unlinkSync(tmp);
    }
  }
  kvPutFromFile(job.key, file);
  console.log(`✓ ${job.key} ← ${job.file}（${value.length} 字节）`);
}

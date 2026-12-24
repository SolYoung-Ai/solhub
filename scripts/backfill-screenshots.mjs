/**
 * 存量产品封面截图补抓（分批运行，可重复执行）
 *
 * 流程：
 *   1. 从线上 KV 读取 catalog:community:v1
 *   2. 选出还没有 screenshots 的产品（跳过 hidden / demo / 非 http 官网）
 *   3. 用免费截图服务（image.thum.io，无需密钥）抓官网首页截图
 *   4. 图片写入 picon:<id>（wrangler kv bulk put），产品记录写入 screenshots 短链
 *   5. 重新读取 KV 再合并写回，避免覆盖抓取期间出现的新提交
 *
 * 用法（需要 Cloudflare 登录态；跨境网络可带代理）：
 *   HTTPS_PROXY=http://127.0.0.1:12450 HTTP_PROXY=http://127.0.0.1:12450 \
 *     node scripts/backfill-screenshots.mjs --limit 30
 *
 * 参数：
 *   --limit N         本批最多处理多少条（默认 20）
 *   --slug a,b        只处理指定 slug
 *   --concurrency N   并发抓取数（默认 4）
 *   --force           已带截图的产品也重新抓
 *   --dry             只抓取与校验，不写 KV
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workerDir = path.join(root, "worker");
const NAMESPACE_ID = process.env.KV_NAMESPACE_ID || "bad8c625ab4846eb97b71b7166a3fab0";
const KV_KEY = "catalog:community:v1";
const PUBLIC_BASE = (process.env.SOLHUB_PUBLIC_BASE || "https://solhub.work").replace(/\/+$/, "");
const MAX_BYTES = 500 * 1024;

function parseArgs(argv) {
  const out = { limit: 20, concurrency: 4, slugs: [], force: false, dry: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--limit") out.limit = Math.max(1, Number(argv[++i]) || 20);
    else if (a === "--concurrency") out.concurrency = Math.max(1, Number(argv[++i]) || 4);
    else if (a === "--slug") out.slugs = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--force") out.force = true;
    else if (a === "--dry") out.dry = true;
  }
  return out;
}

function execFileP(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 256 * 1024 * 1024, ...options }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = String(stderr || "");
        reject(err);
        return;
      }
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

async function wrangler(args) {
  const full = ["--yes", "wrangler@4", ...args];
  const { stdout } = await execFileP("npx", full, { cwd: workerDir, env: process.env });
  return stdout;
}

async function readCatalog() {
  const stdout = await wrangler([
    "kv", "key", "get", KV_KEY,
    "--namespace-id", NAMESPACE_ID,
    "--remote", "--text",
  ]);
  const list = JSON.parse(stdout);
  if (!Array.isArray(list)) throw new Error("KV 里的社区目录不是数组");
  return list;
}

async function writeCatalog(list) {
  const dir = await mkdtemp(path.join(tmpdir(), "solhub-catalog-"));
  const file = path.join(dir, "catalog.json");
  try {
    await writeFile(file, JSON.stringify(list), "utf8");
    await wrangler([
      "kv", "key", "put", KV_KEY,
      "--path", file,
      "--namespace-id", NAMESPACE_ID,
      "--remote",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function bulkPutShots(items) {
  const dir = await mkdtemp(path.join(tmpdir(), "solhub-picon-"));
  const file = path.join(dir, "picon.json");
  try {
    await writeFile(file, JSON.stringify(items), "utf8");
    await wrangler([
      "kv", "bulk", "put", file,
      "--namespace-id", NAMESPACE_ID,
      "--remote",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function sniffImageMime(b) {
  if (!b || b.length < 12) return "";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return "";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 与 Worker captureSiteScreenshot 同一口径：失败截图（盾/验证页/错误页/纯白图）不落库 */
const BAD_PAGE_RE =
  /just a moment|checking your browser|cf-browser-verification|cf_chl_opt|challenge-platform|enable javascript and cookies to continue|attention required.{0,3}cloudflare|ddos protection by cloudflare|verify you are human|please stand by, while we are checking your browser|performing security verification|this site can.?t be reached|access denied/i;

async function pageLooksCaptureSafe(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        accept: "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) return false;
    if (String(res.headers.get("cf-mitigated") || "").toLowerCase().includes("challenge")) return false;
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (ct && !ct.includes("text/html") && !ct.includes("application/xhtml")) return false;
    let text = "";
    if (res.body) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      while (text.length < 24000) {
        const { value, done } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
      }
      try { await reader.cancel(); } catch {}
    }
    return !BAD_PAGE_RE.test(text);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** 纯白/近乎空白的 PNG（缩略失败图）判定：非白像素 < 0.5% 视为失败 */
async function pngLooksBlank(bytes) {
  if (!bytes || bytes.length < 33) return false;
  if (!(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) return false;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idats = [];
  while (pos + 8 <= bytes.length) {
    const len = dv.getUint32(pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const start = pos + 8;
    if (start + len + 4 > bytes.length) break;
    if (type === "IHDR") {
      width = dv.getUint32(start);
      height = dv.getUint32(start + 4);
      bitDepth = bytes[start + 8];
      colorType = bytes[start + 9];
      interlace = bytes[start + 12];
    } else if (type === "IDAT") {
      idats.push(bytes.subarray(start, start + len));
    } else if (type === "IEND") {
      break;
    }
    pos = start + len + 4;
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) return false;
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const rawLen = (stride + 1) * height;
  let total = 0;
  for (const c of idats) total += c.length;
  const compressed = new Uint8Array(total);
  let off = 0;
  for (const c of idats) {
    compressed.set(c, off);
    off += c.length;
  }
  let inflated;
  try {
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate"));
    inflated = new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return false;
  }
  if (inflated.length < rawLen) return false;
  const out = new Uint8Array(stride * height);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const ft = inflated[p++];
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const raw = inflated[p++];
      const a = x >= bpp ? out[row + x - bpp] : 0;
      const b = y > 0 ? out[row - stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[row - stride + x - bpp] : 0;
      let val = raw;
      if (ft === 1) val = raw + a;
      else if (ft === 2) val = raw + b;
      else if (ft === 3) val = raw + ((a + b) >> 1);
      else if (ft === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        val = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[row + x] = val & 255;
    }
  }
  let sampled = 0, nonWhite = 0;
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    for (let x = 0; x < width; x++) {
      const i = row + x * bpp;
      const luma = 0.299 * out[i] + 0.587 * out[i + 1] + 0.114 * out[i + 2];
      sampled += 1;
      if (luma < 230) nonWhite += 1;
    }
  }
  return sampled > 0 && nonWhite / sampled < 0.005;
}

/** curl 抓一张截图；返回 { buf, mime } 或 { tooBig: true } 或 null */
async function curlShot(target, spec) {
  const dir = await mkdtemp(path.join(tmpdir(), "solhub-shot-"));
  const out = path.join(dir, "shot.bin");
  const src = `https://image.thum.io/get/${spec}/noanimate/${target}`;
  try {
    const { stdout } = await execFileP("curl", [
      "-sS", "-L", "-m", "35",
      "-o", out,
      "-w", "%{http_code} %{content_type}",
      src,
    ]);
    const [code, ct] = String(stdout || "").trim().split(/\s+/, 2);
    if (code !== "200" || !/^image\//i.test(ct || "")) return null;
    const buf = await readFile(out);
    if (!buf.length) return null;
    const mime = sniffImageMime(buf);
    if (!mime) return null;
    if (buf.length > MAX_BYTES) return { tooBig: true, size: buf.length };
    return { mime, buf };
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function capture(target) {
  if (!(await pageLooksCaptureSafe(target))) return null;
  const specs = ["width/1000/crop/625", "width/800/crop/500"];
  for (let i = 0; i < specs.length; i += 1) {
    const res = await curlShot(target, specs[i]);
    if (res && !res.tooBig) {
      if (await pngLooksBlank(res.buf)) return null;
      return res;
    }
    if (res && res.tooBig) continue;
    /* 失败可能是 thum.io 首次抓取较慢：稍等重试一次同一档 */
    if (i === 0) {
      await sleep(1500);
      const retry = await curlShot(target, specs[0]);
      if (retry && !retry.tooBig) {
        if (await pngLooksBlank(retry.buf)) return null;
        return retry;
      }
    }
  }
  return null;
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (true) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

const args = parseArgs(process.argv.slice(2));
console.log(`读取线上目录…`);
const catalog = await readCatalog();
console.log(`目录共 ${catalog.length} 条`);

const slugSet = new Set(args.slugs);
const candidates = catalog.filter((p) => {
  if (!p || !p.slug || !p.name) return false;
  if (!args.force && Array.isArray(p.screenshots) && p.screenshots.filter(Boolean).length) return false;
  if (!/^https?:\/\//i.test(String(p.websiteUrl || ""))) return false;
  if (slugSet.size) return slugSet.has(p.slug);
  return !p.hidden && !p.isDemo;
});

const picked = candidates.slice(0, args.limit);
if (!picked.length) {
  console.log("没有需要补抓的产品（可能已全部有截图，或 --slug 不匹配）");
  process.exit(0);
}
console.log(`本批处理 ${picked.length} 条（待补总共 ${candidates.length} 条），并发 ${args.concurrency}${args.dry ? "，dry-run" : ""}`);

let ok = 0;
let fail = 0;
const shots = [];
const urlBySlug = new Map();

await pool(picked, args.concurrency, async (p) => {
  const res = await capture(String(p.websiteUrl).trim());
  if (!res) {
    fail += 1;
    console.log(`✗ ${p.slug} 抓取失败`);
    return;
  }
  ok += 1;
  const b64 = res.buf.toString("base64");
  const id = randomBytes(8).toString("hex");
  const dataUrl = `data:${res.mime};base64,${b64}`;
  shots.push({ key: `picon:${id}`, value: dataUrl });
  urlBySlug.set(p.slug, `${PUBLIC_BASE}/icon/${id}`);
  console.log(`✓ ${p.slug} ${Math.round(res.buf.length / 1024)}KB -> picon:${id}`);
});

console.log(`抓取完成：成功 ${ok}，失败 ${fail}`);

if (args.dry) {
  console.log("dry-run：未写入 KV");
  process.exit(0);
}
if (!shots.length) process.exit(0);

/* 图片先写 KV（bulk put，分块避免单次请求过大） */
const CHUNK = 12;
for (let i = 0; i < shots.length; i += CHUNK) {
  await bulkPutShots(shots.slice(i, i + CHUNK));
  console.log(`已写入截图 ${Math.min(i + CHUNK, shots.length)}/${shots.length}`);
}

/* 重新读一次目录再合并写回，保留抓取期间新增/修改的产品 */
const fresh = await readCatalog();
let merged = 0;
for (const p of fresh) {
  if (!p || !p.slug) continue;
  const url = urlBySlug.get(p.slug);
  if (!url) continue;
  const prev = Array.isArray(p.screenshots) ? p.screenshots.filter(Boolean) : [];
  p.screenshots = prev.length && !args.force ? prev : [url];
  merged += 1;
}
await writeCatalog(fresh);
console.log(`目录已更新 ${merged} 条 -> ${KV_KEY}`);

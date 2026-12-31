/**
 * SolHub Auth Service — Cloudflare Worker（无服务器账号体系）
 *
 * 登录方式：邮箱 + 密码（本 Worker 自托管）：KV 存用户，PBKDF2-SHA256 哈希密码，
 *   HttpOnly Secure 会话 Cookie（KV TTL 30 天自动过期）。
 *   GitHub OAuth 通道已于 2026-11 整体下线（要 public_repo 权限，前端却早无入口）。
 *
 * KV 绑定 PROFILES：
 *   user:<email>      邮箱用户记录（个人资料；密码哈希不存这里）
 *   pw:<email>        密码凭据 { s:盐, h:哈希, v:密码版本号 }（与资料分键，见下）
 *   session:<id>      会话（{email, handle, pwdVersion, createdAt}，30 天 TTL）
 *   profile:<login>   GitHub 用户的展示资料（历史遗留，只读兼容）
 *   handle:<handle>   用户名 → 邮箱索引（公开标识解析用）
 *   alias:<oldEmail>  改邮箱后旧邮箱 → 新邮箱的别名（让旧会话不失效）
 *   vcode:<用途>:<邮箱>:<验证码> 一枚邮箱验证码一个键（10 分钟 TTL）
 *   vcode:meta:<用途>:<邮箱>  { w 最近发码时间, s 窗口内次数, n 错误次数, l 锁定到 }
 *   vcode:fuse         阿里云配额类错误熔断标记（命中后 1 小时内不再发信）
 *
 * 限流与存储选型（重要，都是踩过坑之后定下来的）：
 *   1. Workers Cache API 是 data center local —— 官方文档明说数据不跨机房同步。
 *      同一请求序列落在不同 colo（本项目实测 LHR/AMS 交替）时计数会各算各的，
 *      限流静默失效。所以 Cache API 只用于「粗粒度兜底」（IP 限流、每日预算）。
 *   2. Cloudflare KV 是最终一致的，写后数秒内其它节点可能读到旧值。
 *      因此验证码不能「存固定键再覆盖」—— 覆盖与否取决于读没读到旧值，
 *      结果是用户收到两封邮件、只有一封的码能用，注册直接失败。
 *      改成「码即键」：每枚码一个独立键，多枚码天然并存、互不覆盖，
 *      校验 = 按输入的码精确查找，不依赖任何读-改-写。
 *   3. 每日发码预算的硬防线在阿里云控制台的「日发送量上限」（设 200 封），
 *      超额邮件直接发不出去、不会产生费用；Worker 侧只做软提示与熔断。
 *   4. 密码凭据与个人资料分键存（pw:<email> vs user:<email>）：
 *      改密码只需要改密码，若把密码留在资料记录里，「读-改-整条写回」就会把
 *      KV 边缘缓存里的旧快照写回去，把后改的头像/简介等字段覆盖掉。
 *      分键后改密码与资料彻底解耦，两个方向都不会互相覆盖。
 *
 * 标识分层（重要）：
 *   SID（内部标识）= 邮箱 / GitHub 用户名，只用于 KV 键、登录态、封禁、限流，永不出现在公开响应里。
 *   PID（公开标识）= 邮箱用户的 handle（如 @solyoung）或 GitHub 用户名，出现在创作者主页、
 *                    个人主页、搜索结果、产品提交记录里。
 *   两者用 sidOf() / pidOf() 互相解析，旧链接里的邮箱地址仍然可用（向后兼容）。
 *
 * 安全边界：任何密钥（GITHUB_PAT / DM_ACCESS_KEY_SECRET）只存在于
 * Worker 环境变量，严禁返回给前端。密码哈希永不出库。
 *
 * 邮件通道（阿里云 DirectMail）：
 *   DM_ACCESS_KEY_ID / DM_ACCESS_KEY_SECRET  AccessKey
 *   DM_SENDER         发信地址（控制台创建，如 noreply@mail.solyoung.top）
 *   DM_REGION_ID      地域，默认 cn-hangzhou
 *   DM_TAG            邮件标签（可选，用于控制台统计）
 *   DM_DRY_RUN=1      干跑模式：只走完全部校验但不真正发信（用于无密钥时联调）
 */

import { handleMcp } from "./mcp.js";
export { SolHubBilling } from "./billing.js";
/* 站内手册：由 scripts/gen-chat-manual.mjs 从 help.astro 抽取生成，别手改 */
import { CHAT_MANUAL } from "./manual.js";

const REPO = "SolYoung-Ai/solhub";
const SITE_BASE = "https://solhub.work";
const API = "https://api.github.com";
const SESSION_COOKIE = "solhub_session";
const SESSION_TTL = 60 * 60 * 24 * 30; // 30 天
const ALLOWED_ORIGINS = [
  "https://solhub.work",
  // 旧域名保留：301 过渡期内仍可能有页面/Service Worker 从旧域发起请求
  "https://solhub.solyoung.top",
  "https://solyoung.top",
  "http://localhost:4321",
];

function corsFor(request) {
  const origin = request.headers.get("Origin") || "";
  /* 本地开发来源只在本地调试时放行，生产域不信任 localhost（防止本机恶意页面读接口） */
  let host = "";
  try { host = new URL(request.url).hostname; } catch { host = ""; }
  const local = host === "localhost" || host === "127.0.0.1";
  const allowed = ALLOWED_ORIGINS.filter((o) => local || !/localhost|127\.0\.0\.1/.test(o));
  const allow = allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Admin-Key, X-Solhub-Session, Authorization",
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

function json(request, data, status, setCookie) {
  const headers = { "Content-Type": "application/json", ...corsFor(request) };
  if (setCookie) headers["Set-Cookie"] = setCookie;
  return new Response(JSON.stringify(data), { status: status || 200, headers });
}

/* 公开只读接口的短时边缘缓存（/creators、/stats/public）。
   之前每个访客都会穿透到 KV，晚间高峰一个小时能打出 1.9 万次读。
   这里用 Cache API 按 URL 缓存 5 分钟；cache.match 加 300ms 超时兜底，
   即使缓存层抖动也直接回源，不阻塞页面。CORS 头在命中时按当前请求重写。 */
async function publicCachedJson(request, env, ctx, cacheKey, ttlSec, producer) {
  if (request.method !== "GET") return producer();
  const store = typeof caches !== "undefined" && caches.default ? caches.default : null;
  if (!store) return producer();
  /* Cache API 只缓存当前 zone 的 URL：以前用 *.internal 主机名，在 solhub-auth 等域名上
     put 会静默失败（每次请求都 MISS 回源）。这里改成复用请求自身的域名 + 专用前缀。 */
  const keyUrl = new URL(request.url);
  keyUrl.pathname = `/__solhub_cache/${encodeURIComponent(cacheKey)}`;
  keyUrl.search = "";
  keyUrl.hash = "";
  const key = new Request(keyUrl.toString(), { method: "GET" });
  let hit = null;
  try {
    hit = await Promise.race([
      store.match(key),
      new Promise((resolve) => setTimeout(() => resolve(null), 300)),
    ]);
  } catch { /* Cache API 异常时回源 */ }
  if (hit) {
    const headers = new Headers(hit.headers);
    for (const [k, v] of Object.entries(corsFor(request))) headers.set(k, v);
    headers.set("X-Solhub-Cache", "HIT");
    return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
  }
  const res = await producer();
  if (!res || !res.ok) return res;
  let body;
  try { body = await res.arrayBuffer(); } catch { return res; }
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", `public, max-age=30, s-maxage=${ttlSec}, stale-while-revalidate=${ttlSec}`);
  headers.set("X-Solhub-Cache", "MISS");
  const out = new Response(body, { status: res.status, statusText: res.statusText, headers });
  const put = store.put(key, new Response(body, { status: res.status, statusText: res.statusText, headers })).catch(() => {});
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(put);
  else await put;
  return out;
}

function redirect(request, url, extraHeaders) {
  return new Response(null, {
    status: 302,
    headers: { Location: url, ...corsFor(request), ...(extraHeaders || {}) },
  });
}

/** 统一给 Worker 响应补安全头；已有专用 CSP 的媒体/托管页不覆盖。 */
const WORKER_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};
function withSecurityHeaders(response) {
  if (!response || response.status === 101) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(WORKER_SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  if (!headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  }
  if (response.status === 204 || response.status === 304) {
    return new Response(null, { status: response.status, headers });
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function readCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

/* ---------------- 头像外置 ----------------
   头像历史上以 base64 data URL 存 KV，而且历史上会被复制进每一条帖子（authorAvatar）。
   列表接口把这些 base64 内联进 JSON，会让响应膨胀到几十上百 KB（实测
   /world 75KB、/search 117KB，其中 98% 是头像），每敲一个字都要重下一遍。
   这里改成列表里只回一个短链接，图片由 GET /avatar/<login> 单独发并带缓存头，
   浏览器第二次直接命中本地缓存。空值与外部链接（GitHub 头像）保持原样。 */
function apiBaseOf(request, env) {
  const override = String((env && env.PUBLIC_API_BASE) || "").replace(/\/+$/, "");
  if (override) return override;
  try {
    const u = new URL(request.url);
    /* Worker 挂在根路径（没有 /api 前缀）。头像 / hosted logo 的短链接必须
       跟实际路由一致，否则前端 <img> 全 404。 */
    return u.origin;
  } catch { return ""; }
}

/* 个人主页封面：只接受预设 key，杜绝任意 CSS 注入。
   与前端 src/lib/covers.ts 的 COVER_PRESETS 保持一致。 */
const COVER_KEYS = new Set(["aurora", "ocean", "forest", "violet", "sunset", "slate"]);
function normalizeCover(v) {
  const key = String(v || "");
  return COVER_KEYS.has(key) ? key : "";
}

function avatarUrl(imgBase, login, raw, hasAvatar) {
  const v = String(raw || "");
  if (v) {
    if (!/^data:image\//i.test(v)) return v; /* GitHub 等外链原样返回 */
    if (!imgBase || !login) return v; /* 兜底：拿不到基址就保持内联，宁可大也不要坏 */
    return `${imgBase}/avatar/${encodeURIComponent(login)}`;
  }
  /* 头像已外置到 avatar:<sid>，记录里只剩一个 hasAvatar 标记 */
  if (hasAvatar && imgBase && login) return `${imgBase}/avatar/${encodeURIComponent(login)}`;
  return "";
}

/* ---------------- 头像外置 ----------------
   头像是这个站里最「便宜又最贵」的字段：便宜是因为它只有一张图，贵是因为
   它以 base64 内联在 user:* / profile:* 里，而几乎所有读接口都要「枚举全部
   账号」——/creators、/search、关注列表、后台账号表。实测单条用户记录 6KB，
   其中 90% 是头像，于是一次创作者名录请求要读进几百 KB 的图片字节再全部丢掉。

   改成独立键后：
     user:<email> / profile:<login>  只剩 hasAvatar: true（约 0.5KB）
     avatar:<sid>                    存原始值（data URL 或外链）
   读列表时完全不需要碰头像；只有 GET /avatar/<login> 真发图时才读一次。

   键名用 SID（邮箱 / GitHub 登录名）而不是 handle，是为了避免「改名要搬头像」。 */

function avatarKey(sid) {
  return `avatar:${sid}`;
}

/** 取头像原始值：记录里的外链优先，其次是外置键，最后兼容迁移前的内联 data URL */
async function readAvatarRaw(env, sid, rec) {
  const r = rec || {};
  const inline = String(r.avatar || "");
  if (inline) return inline;
  if (!sid || !r.hasAvatar) return "";
  return (await env.PROFILES.get(avatarKey(sid))) || "";
}

/** 写/清头像。传空串表示删除 */
async function writeAvatarRaw(env, sid, value) {
  const v = String(value || "");
  if (!sid) return;
  if (!v) {
    await env.PROFILES.delete(avatarKey(sid));
    return;
  }
  await env.PROFILES.put(avatarKey(sid), v);
}

/* 移动端（iOS Safari）的 ITP 会拦截跨站 Cookie，导致 solhub_session 存不下来、
   连带着 /me 这类带凭证的请求直接被浏览器掐掉（表现为「连不上认证服务」）。
   解决办法：邮箱登录额外回传一个会话令牌，前端用 X-Solhub-Session 头携带，
   走的是「跨域请求 + 自定义头」而不是第三方 Cookie，ITP 不会拦。 */
function readBearerSession(request) {
  return (request.headers.get("X-Solhub-Session") || "").trim();
}

/* ---------------- 密码与令牌（WebCrypto） ---------------- */

function toB64(buf) {
  /* 分块拼接：小程序码 PNG 有 40KB 上下，一次性展开成 4 万个入参会爆调用栈 */
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
function fromB64(b64) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/* ---------------- 产品图标（Logo）外置 ----------------
   提交表单里「上传图标」在浏览器端读成 data URL。历史实现把它直接塞进
   /publish 的 iconUrl，但写目录时有意丢掉 data:（不让每条产品记录内联
   几十 KB 图片，否则列表接口会被撑爆），于是「上传了 Logo，收录后却没有图」。
   现在改成和头像同一套做法：图片进 picon:<id> 独立键，产品记录里只留
   `${API}/icon/<id>` 短链接，前端 <img> 直接加载并被缓存。 */
const ICON_MAX_BYTES = 500 * 1024;

/** 只看魔术字，不信 data URL 里声明的 MIME（防止把 SVG/HTML 冒充成 PNG 存进来） */
function sniffImageMime(bytes) {
  if (!bytes || bytes.length < 12) return "";
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return "";
}

/** data URL → picon:<id>，返回 id；任何不合规的输入都返回空串（调用方据此降级） */
async function saveProductIcon(env, dataUrl) {
  if (!env || !env.PROFILES) return "";
  const m = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || "").trim());
  if (!m) return "";
  const b64 = m[1].replace(/\s+/g, "");
  let bytes;
  try { bytes = fromB64(b64); } catch { return ""; }
  if (!bytes.length || bytes.length > ICON_MAX_BYTES) return "";
  const mime = sniffImageMime(bytes);
  if (!mime) return "";
  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  await env.PROFILES.put(`picon:${id}`, `data:${mime};base64,${b64}`);
  return id;
}

/* 失败截图识别：Cloudflare 盾/验证码/浏览器检查页、停用页、打不开的错误页，
   这类页面截出来是白屏或 “Checking your browser”，宁可不要截图也不展示。 */
const CAPTURE_BAD_PAGE_RE =
  /just a moment|checking your browser|cf-browser-verification|cf_chl_opt|challenge-platform|enable javascript and cookies to continue|attention required.{0,3}cloudflare|ddos protection by cloudflare|verify you are human|please stand by, while we are checking your browser|performing security verification|this site can.?t be reached|access denied/i;

/** 预检官网页面：要求 2xx/3xx 且最终页面不是盾/验证/错误页，且是 HTML */
async function pageLooksCaptureSafe(websiteUrl) {
  const guard = assertPublicUrl(websiteUrl);
  if (!guard.ok) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const out = await fetchGuarded(guard.url.toString(), {
      method: "GET",
      signal: ctrl.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    const res = out.res;
    if (!res) return false;
    if (res.status < 200 || res.status >= 400) {
      try { res.body && res.body.cancel && res.body.cancel(); } catch { /* 忽略 */ }
      return false;
    }
    if (String(res.headers.get("cf-mitigated") || "").toLowerCase().includes("challenge")) {
      try { res.body && res.body.cancel && res.body.cancel(); } catch { /* 忽略 */ }
      return false;
    }
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (ct && !ct.includes("text/html") && !ct.includes("application/xhtml")) {
      try { res.body && res.body.cancel && res.body.cancel(); } catch { /* 忽略 */ }
      return false;
    }
    let text = "";
    const reader = res.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
    if (reader) {
      const dec = new TextDecoder();
      while (text.length < 24000) {
        const { value, done } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
      }
      try { await reader.cancel(); } catch { /* 忽略 */ }
    }
    return !CAPTURE_BAD_PAGE_RE.test(text);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** 纯白/近乎空白的 PNG（thum.io 抓失败的典型结果）判定：非白像素 < 0.5% 视为失败图。
    只解析 8-bit RGB/RGBA 非隔行 PNG；其他格式不做判定，交给预检兜底。 */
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
  if (rawLen > 20 * 1024 * 1024) return false;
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

/**
 * 自动抓取官网首页截图（免费方案：thum.io，无密钥；失败返回空串，不阻塞提交）。
 * 抓之前先预检目标页（打不开 / 盾 / 验证页直接放弃），抓到后再拒绝纯白失败图。
 * 下载的图片转存到 picon 短链，避免页面直接依赖第三方或重复抓取。
 */
async function captureSiteScreenshot(env, websiteUrl, request) {
  try {
    if (!env || !env.PROFILES || !/^https?:\/\//i.test(String(websiteUrl || ""))) return "";
    const target = String(websiteUrl).trim();
    if (!(await pageLooksCaptureSafe(target))) return "";
    const src = `https://image.thum.io/get/width/1000/crop/625/noanimate/${target}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    let res;
    try {
      res = await fetch(src, { signal: ctrl.signal, headers: { "User-Agent": "SolHub/1.0" } });
    } finally {
      clearTimeout(timer);
    }
    if (!res || !res.ok) return "";
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (!ct.startsWith("image/")) return "";
    const buf = await res.arrayBuffer();
    if (!buf || !buf.byteLength || buf.byteLength > ICON_MAX_BYTES) return "";
    const bytes = new Uint8Array(buf);
    const mime = sniffImageMime(bytes);
    if (!mime) return "";
    if (await pngLooksBlank(bytes)) return "";
    const dataUrl = `data:${mime};base64,${toB64(bytes)}`;
    const id = await saveProductIcon(env, dataUrl);
    return id ? `${apiBaseOf(request, env)}/icon/${id}` : "";
  } catch {
    return "";
  }
}

/** 处理提交表单传入的 screenshots：上传的 data URL 转存短链，外链原样保留，最多 4 张 */
async function resolveSubmittedScreenshots(env, rawList, request) {
  const out = [];
  const list = Array.isArray(rawList) ? rawList.slice(0, 4) : [];
  for (const raw of list) {
    const s = String(raw || "").trim();
    if (!s) continue;
    if (/^data:image\//i.test(s)) {
      const id = await saveProductIcon(env, s);
      if (id) out.push(`${apiBaseOf(request, env)}/icon/${id}`);
    } else if (/^https?:\/\//i.test(s)) {
      out.push(s.slice(0, 500));
    }
  }
  return out;
}

/* PBKDF2 迭代数。
   Cloudflare Workers 运行时对 WebCrypto PBKDF2 有硬上限：迭代次数超过 100000
   直接抛 NotSupportedError（"iteration counts above 100000 are not supported"）。
   2026-12-15 曾按 OWASP 建议提到 60 万，结果线上所有「新凭据校验 / 不存在账号的
   等时占位哈希 / 注册与改密」全部 500 —— 这里必须保持 100000，不能贸然调高。
   存量凭据的迭代数按记录里的 i 判断，老记录没有 i 时按 LEGACY 处理。 */
const PBKDF2_ITER = 100000;
const PBKDF2_ITER_LEGACY = 100000;

async function hashPassword(password, saltB64, iterations) {
  /* 兜底夹紧到运行时上限：哪怕历史记录里留了更大的数字，也不能让登录整体 500 */
  const count = Math.min(Math.max(1, Number(iterations) || PBKDF2_ITER), PBKDF2_ITER);
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", iterations: count, salt: fromB64(saltB64) },
    key, 256,
  );
  return toB64(bits);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ---------------- 密码凭据独立存放 ----------------
   密码相关字段单独放一个 KV 键：pw:<email> = { s:盐, h:哈希, v:密码版本号 }。
   改密码时只写这个键，绝不整条重写 user:<email>。

   为什么：Cloudflare KV 是最终一致的，读可能拿到边缘缓存里的旧记录。
   如果「读-改-整条写回」，那份旧记录会把后写进去的字段（头像、简介…）覆盖掉 ——
   实测「上传头像后立刻改密码」会把头像抹掉。密码与资料分键后互不牵连。

   凭据的读法与其它数据不同：**不走读穿缓存，只读 KV 边缘（TTL 30s）**。
   读穿缓存是机房本地的、条目 TTL 长达一年，而改密只会在写入的那个机房刷新它，
   其它机房可能一直拿着旧凭据 —— 表现为「刚改完密码，用新密码登录有几率被判密码错误」。
   直接读 KV 边缘，不一致窗口被压到 30 秒且必然自愈。

   老账号的凭据仍在 user:* 里，verifyCredential 会在首次验证时顺手迁移。

   已知限制（Cloudflare KV 的最终一致性，改动前就存在，不是这次新引入的）：
   改密后「旧密码」在别的机房最多还能通过 30~60 秒，旧会话也会在这段时间内继续有效
   （随边缘缓存刷新而失效）。要做到全机房瞬时一致需要 Durable Objects，当前架构不划算。 */

/** 读凭据：绕开读穿缓存，只走 KV 边缘（30s TTL），避免拿到长期陈旧的值 */
async function readCredentialKey(env, key) {
  const raw = await env.PROFILES.get(key, { cacheTtl: 30 });
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/** 读候选凭据，顺序即优先级（新的在前） */
async function readCredentialCandidates(env, email) {
  const out = [];
  const latest = await readCredentialKey(env, `pwnew:${email}`);
  if (latest && latest.h && latest.s) out.push({ salt: latest.s, hash: latest.h, ver: latest.v || 0, iter: latest.i || 0 });
  const cur = await readCredentialKey(env, `pw:${email}`);
  if (cur && cur.h && cur.s) out.push({ salt: cur.s, hash: cur.h, ver: cur.v || 0, iter: cur.i || 0 });
  return out;
}

/** 写密码凭据：只碰 pw:* 与 pwnew:*，绝不改资料记录。
    默认带上当前迭代数 i，调用方要保留旧强度（如迁移老凭据）时用 extra.i 覆盖。 */
async function writeCredential(env, email, salt, hash, ver, extra) {
  const raw = JSON.stringify({ s: salt, h: hash, v: ver || 0, i: PBKDF2_ITER, ...(extra || {}) });
  await env.PROFILES.put(`pw:${email}`, raw);
  await env.PROFILES.put(`pwnew:${email}`, raw);
}

/** 当前生效的凭据（用于取密码版本号）：优先用最近一次设置的那份 */
async function readCredential(env, email) {
  const cands = await readCredentialCandidates(env, email);
  if (cands.length) return cands[0];
  /* 老账号兜底：凭据还在 user:* 里，迁移到新键（迁移失败也不影响本次验证） */
  const user = await kvGetJSON(env, `user:${email}`, null, true);
  if (user && user.passHash && user.passSalt) {
    /* user:* 里的哈希是 10 万次时代的产物，标记成 LEGACY；
       如果标成当前强度，下次验证就会用错误的迭代数算，账号直接登不进来。 */
    const legacy = { salt: user.passSalt, hash: user.passHash, ver: user.pwdVersion || 0, iter: 0 };
    await writeCredential(env, email, legacy.salt, legacy.hash, legacy.ver, { i: PBKDF2_ITER_LEGACY });
    return legacy;
  }
  return null;
}

/**
 * 用给定密码验证账号，返回命中的凭据；不匹配返回 null。
 * 候选按「新→旧」依次尝试，保证刚改完密码时新密码一定能登进来。
 * 无论账号是否存在都至少做一次 PBKDF2，避免用响应耗时探测账号是否注册。
 */
async function verifyCredential(env, email, password) {
  const cands = await readCredentialCandidates(env, email);
  if (!cands.length) {
    const user = await kvGetJSON(env, `user:${email}`, null, true);
    if (user && user.passHash && user.passSalt) {
      const legacy = { salt: user.passSalt, hash: user.passHash, ver: user.pwdVersion || 0, iter: 0 };
      await writeCredential(env, email, legacy.salt, legacy.hash, legacy.ver, { i: PBKDF2_ITER_LEGACY });
      cands.push(legacy);
    }
  }
  let matched = null;
  let lastSalt = null;
  for (const c of cands) {
    /* 两份候选内容相同时（刚改完密码的常态）只算一次 PBKDF2，省一半耗时 */
    if (c.salt === lastSalt) continue;
    lastSalt = c.salt;
    /* 迭代数按凭据自己记录的 i 走；运行时上限由 hashPassword 统一夹紧 */
    const iter = c.iter || PBKDF2_ITER_LEGACY;
    const hit = await hashPassword(password, c.salt, iter) === c.hash;
    if (hit && !matched) matched = { ...c, iter };
  }
  if (!cands.length) {
    /* 账号不存在：照样做一次等价的 PBKDF2，抹平耗时差异（与正常校验同强度） */
    await hashPassword(password, "AAAAAAAAAAAAAAAAAAAAAA==", PBKDF2_ITER);
  }
  return matched;
}

/* ---------------- 用户名（handle）：对外唯一的公开标识 ---------------- */

const HANDLE_RE = /^[a-z][a-z0-9_]{2,19}$/;

/** 保留名：避免和站内路由、官方身份撞车 */
const RESERVED_HANDLES = new Set([
  "admin", "administrator", "solhub", "official", "support", "help", "api", "www", "root",
  "login", "logout", "register", "signup", "me", "my", "settings", "profile", "world", "feed",
  "products", "product", "submit", "privacy", "terms", "about", "launches", "tools", "guanli",
  "search", "explore", "new", "null", "undefined", "system", "moderator", "staff", "solyoung_top",
]);

function isEmailLogin(id) {
  return String(id || "").includes("@");
}

function normalizeHandle(input) {
  return String(input || "").trim().replace(/^@+/, "").toLowerCase();
}

/** 由邮箱前缀推导一个可读的 handle（仅作候选，冲突时会追加数字） */
function handleFromEmail(email) {
  const local = String(email || "").split("@")[0].toLowerCase();
  let h = local.replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(h)) h = `u${h}`;
  h = h.slice(0, 18).replace(/_+$/, "");
  if (h.length < 3) h = `${h}${Math.random().toString(36).slice(2, 3 + (3 - h.length))}`;
  return h.slice(0, 20);
}

/** 分配唯一 handle：优先用户指定的，其次邮箱前缀，冲突时加数字后缀。返回最终 handle。 */
async function allocateHandle(env, email, preferred) {
  let base = normalizeHandle(preferred);
  if (!HANDLE_RE.test(base) || (RESERVED_HANDLES.has(base) && email !== OFFICIAL_LOGIN)) {
    base = handleFromEmail(email);
  }
  if (RESERVED_HANDLES.has(base) && email !== OFFICIAL_LOGIN) base = `${base.slice(0, 18)}_`;
  let candidate = base;
  for (let i = 0; i < 40; i += 1) {
    const owner = await env.PROFILES.get(`handle:${candidate}`, { cacheTtl: 30 });
    if (!owner || owner === email) {
      await env.PROFILES.put(`handle:${candidate}`, email);
      return candidate;
    }
    candidate = `${base.slice(0, 16)}${i + 2}`;
  }
  candidate = `${base.slice(0, 12)}${Math.random().toString(36).slice(2, 7)}`;
  await env.PROFILES.put(`handle:${candidate}`, email);
  return candidate;
}

/** 老账号登录/访问时补一个 handle（只写一次，避免每次读都写 KV） */
async function ensureUserHandle(env, email, user) {
  if (user && HANDLE_RE.test(String(user.handle || ""))) return user.handle;
  const handle = await allocateHandle(env, email, "");
  /* 写之前重新读一次最新记录：调用方手里那份快照可能已经过期，
     直接写回会把后改的字段（头像、简介…）覆盖掉。 */
  const fresh = (await kvGetJSON(env, `user:${email}`, null, true)) || user || {};
  fresh.handle = handle;
  await env.PROFILES.put(`user:${email}`, JSON.stringify(fresh));
  await cacheWrite(env, `user:${email}`, JSON.stringify(fresh));
  if (isUid(fresh.uid)) await writeUidRecord(env, fresh.uid, { email, handle });
  return handle;
}

/** SID（内部：邮箱 / GitHub 用户名）→ PID（公开：handle / GitHub 用户名） */
async function pidOf(env, sid) {
  if (!sid) return "";
  if (!isEmailLogin(sid)) return sid;
  const user = await kvGetJSON(env, `user:${sid}`, null, true);
  return (user && user.handle) || handleFromEmail(sid);
}

/** PID（或历史链接里的邮箱）→ SID */
async function sidOf(env, pidOrSid) {
  const id = String(pidOrSid || "").trim();
  if (!id) return "";
  if (isEmailLogin(id)) {
    const email = id.toLowerCase();
    return (await resolveCurrentEmail(env, email)) || email;
  }
  const raw = id.replace(/^@+/, "");
  const owner = await env.PROFILES.get(`handle:${raw.toLowerCase()}`, { cacheTtl: 30 });
  if (owner) return (await resolveCurrentEmail(env, owner)) || owner;
  /* GitHub 账号：用户名本身就是公开标识，保持原样 */
  return raw;
}

/** 公开用户快照（入参是 PID，接受旧邮箱） */
/**
 * 判断账号是否真实存在。
 * 邮箱账号看 `user:<email>`，GitHub 账号看 `profile:<login>`（登录时已创建）。
 * 用于挡住「随便一个名字都能打开一个空白主页」的幽灵主页。
 */
async function accountExists(env, sid) {
  if (!sid) return false;
  if (isEmailLogin(sid)) return !!(await env.PROFILES.get(`user:${sid}`, { cacheTtl: 30 }));
  return !!(await env.PROFILES.get(`profile:${sid}`));
}

async function publicUser(env, pidOrSid) {
  const sid = await sidOf(env, pidOrSid);
  if (!sid) return { login: "", name: "", avatar: "", hasAvatar: false };
  if (isEmailLogin(sid)) {
    const u = await kvGetJSON(env, `user:${sid}`, null, true);
    const handle = (u && u.handle) || handleFromEmail(sid);
    return {
      login: handle,
      name: (u && u.displayName) || handle,
      avatar: (u && u.avatar) || "",
      hasAvatar: !!(u && (u.hasAvatar || u.avatar)),
      /* 联系方式是用户主动填写的公开信息，可以展示；邮箱则不在这里暴露 */
      contact: (u && u.contact) || "",
    };
  }
  const profile = await kvGetJSON(env, `profile:${sid}`, {});
  return {
    login: sid,
    name: profile.displayName || sid,
    avatar: profile.avatar || "",
    hasAvatar: !!(profile.hasAvatar || profile.avatar),
    contact: profile.contact || "",
  };
}

/* ---------------- 稳定账号 UUID 与历史标识 ----------------
   邮箱和 handle 都可以变更，只能用于登录与展示，不能再作为资产所有权真源。
   user:<email>.uid 与 uid:<uuid> 双向绑定；后者永久保存历史邮箱和 handle。 */
const UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isUid(value) {
  return UID_RE.test(String(value || "").trim());
}
function identityUid(identity) {
  const uid = String((identity && (identity.uid || identity.user?.uid)) || "").trim().toLowerCase();
  return isUid(uid) ? uid : "";
}
/** 存量账号没有 uid 时按邮箱确定性派生，避免多机房并发首次访问生成不同 UUID 导致钱包分裂。 */
async function deriveLegacyUid(email) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`solhub:uid:${String(email || "").toLowerCase()}`)),
  ).slice(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
async function writeUidRecord(env, uid, value) {
  if (!isUid(uid)) throw new Error("invalid account uid");
  const key = `uid:${uid.toLowerCase()}`;
  const prev = (await kvGetJSON(env, key, {}, true)) || {};
  const email = String(value.email || prev.email || "").trim().toLowerCase();
  const handle = normalizeHandle(value.handle || prev.handle || "");
  const legacyEmails = [...new Set([...(prev.legacyEmails || []), ...(value.legacyEmails || [])]
    .map((v) => String(v || "").trim().toLowerCase()).filter((v) => EMAIL_RE.test(v) && v !== email))];
  const legacyHandles = [...new Set([...(prev.legacyHandles || []), ...(value.legacyHandles || [])]
    .map(normalizeHandle).filter((v) => HANDLE_RE.test(v) && v !== handle))];
  const next = { uid: uid.toLowerCase(), email, handle, legacyEmails, legacyHandles };
  await kvPutJSON(env, key, next);
  memoUidRecord.set(uid.toLowerCase(), Promise.resolve(next));
  return next;
}
async function ensureUserUid(env, email, user) {
  const login = String(email || "").trim().toLowerCase();
  if (!login) return "";
  if (memoEnsureUid.has(login)) return memoEnsureUid.get(login);
  /* 存 in-flight Promise 而不是结果：并发预热同一账号时也只发一轮 KV 读取 */
  const pending = (async () => {
    const fresh = await kvGetJSON(env, `user:${login}`, null, true);
    const rec = fresh || user;
    if (!rec) return "";
    let uid = String(rec.uid || user?.uid || "").trim().toLowerCase();
    if (uid && !isUid(uid)) throw new Error("invalid account uid");
    if (!uid) uid = await deriveLegacyUid(login);
    const mapped = await readUidRecord(env, uid);
    if (mapped && mapped.email && mapped.email !== login) throw new Error("account uid conflict");
    /* 补齐 uid 映射属于「自愈写」：读接口（公开主页 / 我 / 我的产品）也会走到这里。
       免费版 KV 每天只有 1000 次写入，额度打满时 put 会抛错 —— 绝对不能因为
       补映射失败就让整个读取请求 503（否则头像 / 主页 / 产品会一起像「丢了」）。
       写不进去就跳过；uid 由邮箱确定性派生，内存里照样返回，下次额度恢复再补写。 */
    try {
      if (fresh && String(fresh.uid || "") !== uid) {
        fresh.uid = uid;
        await kvPutJSON(env, `user:${login}`, fresh);
      }
      if (!mapped || mapped.email !== login || normalizeHandle(mapped.handle || "") !== normalizeHandle(rec.handle || "")) {
        await writeUidRecord(env, uid, { email: login, handle: rec.handle || "" });
      }
    } catch (err) {
      console.warn("[uid] lazy mapping failed:", login, String((err && err.message) || err));
    }
    return uid;
  })();
  memoEnsureUid.set(login, pending);
  try {
    return await pending;
  } catch (err) {
    memoEnsureUid.delete(login);
    throw err;
  }
}
/* ---------------- 单次请求内的解析记忆 ----------------
   /users/<login> 与 /my-products 要遍历 200+ 个产品逐个判断归属，每次历史别名
   解析都要多次 KV get；不缓存会在一通请求里发出数千次子请求，撞上 Workers
   单次调用上限（"Too many API requests by single Worker invocation"）——
   表现就是个人主页 / 我的产品整页打不开。这里按调用作用域缓存解析结果：
   同一轮请求里同一个别名只解析一次。handleApi 入口会清空。 */
let memoResolveEmail = new Map();
let memoResolveUid = new Map();
let memoEnsureUid = new Map();
let memoIdentityAliases = new Map();
let memoUidRecord = new Map();
function resetResolveMemo() {
  memoResolveEmail = new Map();
  memoResolveUid = new Map();
  memoEnsureUid = new Map();
  memoIdentityAliases = new Map();
  memoUidRecord = new Map();
}

/** 同一轮请求里 `uid:<uid>` 只读一次：登录态接口会在会话校验、别名集合、
    账务账户三处重复读同一条映射，每多一次就是一次跨境 KV 往返。 */
async function readUidRecord(env, uid) {
  const key = String(uid || "").trim().toLowerCase();
  if (!isUid(key)) return null;
  if (memoUidRecord.has(key)) return memoUidRecord.get(key);
  const pending = (async () => {
    const rec = await kvGetJSON(env, `uid:${key}`, null, true);
    return rec && typeof rec === "object" ? rec : null;
  })();
  memoUidRecord.set(key, pending);
  try {
    return await pending;
  } catch (err) {
    memoUidRecord.delete(key);
    throw err;
  }
}

/** 可变的历史邮箱 / handle 只在解析时换成 UID；显式 UID 不匹配时绝不回退。 */
async function resolveAccountUid(env, value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const key = raw.toLowerCase();
  if (memoResolveUid.has(key)) return memoResolveUid.get(key);
  const pending = (async () => {
    let result = "";
    if (isUid(raw)) {
      const uid = raw.toLowerCase();
      result = (await readUidRecord(env, uid)) ? uid : "";
    } else {
      let email = "";
      if (isEmailLogin(raw)) {
        email = await resolveCurrentEmail(env, raw);
      } else {
        const mapped = await env.PROFILES.get(`handle:${normalizeHandle(raw)}`, { cacheTtl: 30 });
        if (mapped) email = await resolveCurrentEmail(env, mapped);
      }
      if (email) {
        const user = await kvGetJSON(env, `user:${email}`, null, true);
        result = user ? await ensureUserUid(env, email, user) : "";
      }
    }
    return result;
  })();
  memoResolveUid.set(key, pending);
  try {
    return await pending;
  } catch (err) {
    memoResolveUid.delete(key);
    throw err;
  }
}
/** 当前账号的「历史别名集合」：uid 记录（当前 + 历史邮箱 / handle）+ 会话里已有的标识。
    归属判断只需看产品的 ownerUid / submittedBy / developerLogin 是否落在这个集合里，
    不再为了全站 200+ 个产品把别人的历史 handle 逐个解析成 uid —— 那会让每个
    需要标「我的产品」的接口（世界页发射台 / 擂台 / 悬赏、我的赞助…）多发 200+ 次
    KV 读取、慢到 2 秒以上。返回 null 表示该账号还没有 uid 记录，调用方走旧解析兜底。 */
async function identityAliases(env, identity) {
  const uid = identityUid(identity);
  if (!uid) return null;
  if (memoIdentityAliases.has(uid)) return memoIdentityAliases.get(uid);
  const pending = (async () => {
    const mapping = await readUidRecord(env, uid);
    if (!mapping || !mapping.email) return null;
    const set = new Set();
    const addEmail = (v) => {
      const s = String(v || "").trim().toLowerCase();
      if (s) set.add(`e:${s}`);
    };
    const addHandle = (v) => {
      const s = normalizeHandle(v || "");
      if (s) set.add(`h:${s}`);
    };
    addEmail(mapping.email);
    addHandle(mapping.handle);
    for (const e of mapping.legacyEmails || []) addEmail(e);
    for (const h of mapping.legacyHandles || []) addHandle(h);
    const u = identity.user || {};
    addEmail(identity.login);
    addEmail(u.email);
    addHandle(u.handle);
    return set;
  })();
  memoIdentityAliases.set(uid, pending);
  try {
    return await pending;
  } catch (err) {
    memoIdentityAliases.delete(uid);
    throw err;
  }
}
async function ownerMatches(env, value, identity) {
  const uid = identityUid(identity);
  if (!uid || !value) return false;
  const raw = String(value).trim();
  if (isUid(raw)) return raw.toLowerCase() === uid;
  const aliases = await identityAliases(env, identity);
  if (aliases) {
    const key = isEmailLogin(raw) ? `e:${raw.toLowerCase()}` : `h:${normalizeHandle(raw)}`;
    /* 别名集合来自已持久化的 uid 记录，已覆盖全部历史邮箱 / handle；
       不命中即不是本人，绝不能再把对方的 raw 解析成 uid（否则又是 O(全站产品) 次 KV） */
    return aliases.has(key);
  }
  /* 老账号还没有 uid 记录（历史数据）：退回逐个解析，保证兼容 */
  return (await resolveAccountUid(env, raw)) === uid;
}
async function communityProductOwnedBy(env, product, identity) {
  if (!product) return false;
  if (isUid(product.ownerUid)) return String(product.ownerUid).toLowerCase() === identityUid(identity);
  return ownerMatches(env, product.submittedBy, identity);
}
async function productOwnedBy(env, product, identity) {
  if (!product) return false;
  const uid = identityUid(identity);
  if (!uid) return false;
  if (isUid(product.ownerUid) || isUid(product.developerUid)) {
    return [product.ownerUid, product.developerUid]
      .some((value) => isUid(value) && String(value).toLowerCase() === uid);
  }
  return (await ownerMatches(env, product.submittedBy, identity))
    || (await ownerMatches(env, product.developerLogin, identity));
}
/** 通用资源归属：新记录写 ownerUid/sellerUid 后只认 UID；老记录才回退解析历史标识。 */
async function recordOwnedBy(env, record, identity, uidKeys, legacyKeys) {
  if (!record) return false;
  const uid = identityUid(identity);
  if (!uid) return false;
  const explicit = (uidKeys || ["ownerUid"]).filter((key) => isUid(record[key]));
  if (explicit.length) {
    return explicit.some((key) => String(record[key]).toLowerCase() === uid);
  }
  for (const key of legacyKeys || ["owner", "ownerHandle"]) {
    if (record[key] && await ownerMatches(env, record[key], identity)) return true;
  }
  return false;
}
async function productsOfIdentity(env, community, identity) {
  const out = [];
  for (const product of community) {
    if (await communityProductOwnedBy(env, product, identity)) out.push(toCard(product));
  }
  return out;
}
async function claimedSlugsForIdentity(env, index, identity, user) {
  const owned = [];
  for (const product of index) {
    if (product && product.slug && await productOwnedBy(env, product, identity)) owned.push(product.slug);
  }
  return [...new Set([...owned, ...claimedSlugsOf(user)])];
}
async function emailInUse(env, email) {
  const login = String(email || "").trim().toLowerCase();
  if (!login) return false;
  const [user, alias] = await Promise.all([
    env.PROFILES.get(`user:${login}`, { cacheTtl: 30 }),
    env.PROFILES.get(`alias:${login}`, { cacheTtl: 30 }),
  ]);
  return !!(user || alias);
}

/* ---------------- 邮箱用户与会话（KV） ---------------- */

async function createSession(request, env, email, credOverride) {
  const id = crypto.randomUUID() + "-" + toB64(crypto.getRandomValues(new Uint8Array(12)));
  /* 会话同时记 handle 与 pwdVersion：
     - handle 用于「改邮箱后仍能定位到账号」（handle → email 映射会随改邮箱更新）
     - pwdVersion 用于「改密码后让旧会话全部失效」
     credOverride：调用方手里已经拿到最新凭据时直接传进来，
     避免这里再读一次 KV 拿到边缘缓存里的旧版本号（会导致新会话一建立就失效）。 */
  const rec = await kvGetJSON(env, `user:${email}`, null, true);
  const cred = credOverride || (await readCredential(env, email));
  const uid = await ensureUserUid(env, email, rec);
  if (!uid) throw new Error("user not found");
  const session = {
    uid,
    email,
    handle: (rec && rec.handle) || "",
    pwdVersion: (cred && cred.ver) || 0,
    createdAt: new Date().toISOString(),
  };
  const ua = String((request && request.headers.get("User-Agent")) || "").slice(0, 180);
  /* 会话本体必须写 KV；登录设备索引放账务 DO（少一次 KV 写/登录）。
     DO 不可用时回落旧 usess:* KV 键，不影响登录与设备列表。 */
  const indexWrite = env.BILLING
    ? billingCall(env, "sessionIndexAdd", { email, id, at: session.createdAt, ua }).catch(() =>
        env.PROFILES.put(`usess:${email}:${id}`, JSON.stringify({ c: session.createdAt, ua }), {
          expirationTtl: SESSION_TTL,
        }).catch(() => {}),
      )
    : env.PROFILES.put(`usess:${email}:${id}`, JSON.stringify({ c: session.createdAt, ua }), {
        expirationTtl: SESSION_TTL,
      });
  await Promise.all([
    env.PROFILES.put(`session:${id}`, JSON.stringify(session), {
      expirationTtl: SESSION_TTL,
    }),
    indexWrite,
  ]);
  return {
    cookie: `${SESSION_COOKIE}=${encodeURIComponent(id)}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${SESSION_TTL}`,
    token: id,
  };
}

async function getSessionUser(request, env, opts) {
  const id = readCookie(request, SESSION_COOKIE) || readBearerSession(request);
  if (!id) return null;
  const raw = await env.PROFILES.get(`session:${id}`);
  if (!raw) {
    /* 给调用方区分「会话确实不存在」与「KV 读异常」，供负缓存判断 */
    if (opts) opts.missing = true;
    return null;
  }
  try {
    const s = JSON.parse(raw);
    let email = "";
    if (isUid(s.uid)) {
      /* 新会话只认 UID → 当前邮箱。handle 是可改展示名，永远没有身份裁决权。 */
      const mapping = await readUidRecord(env, s.uid);
      if (mapping && mapping.email) {
        email = mapping.email;
      } else {
        /* uid 映射还没补上（KV 写入额度打满时 lazy 补写会跳过）：
           退回会话里记录的邮箱，避免老会话被误判成过期而整页显示未登录。 */
        email = await resolveCurrentEmail(env, s.email || "");
      }
    } else {
      /* 老会话没有 UID：只沿 email alias 链迁移，绝不拿 handle 覆盖 email。 */
      email = await resolveCurrentEmail(env, s.email || "");
    }
    if (!email) return null;
    /* 资料 / 封禁 / 最新密码凭据并行读取。
       pwnew 是最新凭据，存在时无需再读一份旧的 pw:*（每次认证少一次 KV 读）；
       只有老账号还没写 pwnew 时才回退读 pw。 */
    const [userRaw, banned, latest] = await Promise.all([
      env.PROFILES.get(`user:${email}`, { cacheTtl: 30 }),
      env.PROFILES.get(`ban:${email}`),
      readCredentialKey(env, `pwnew:${email}`),
    ]);
    const cur = latest ? null : await readCredentialKey(env, `pw:${email}`);
    if (!userRaw) return null;
    /* 被封禁的账号立即掉线（按匿名处理） */
    if (banned) return null;
    const user = JSON.parse(userRaw);
    if (user.email && String(user.email).toLowerCase() !== email) return null;
    if (s.uid && user.uid && String(user.uid).toLowerCase() !== String(s.uid).toLowerCase()) return null;
    const uid = isUid(s.uid) ? String(s.uid).toLowerCase() : await ensureUserUid(env, email, user);
    /* 密码被重置过：旧会话一律失效。
       密码版本号以 pw:* 为准（改密码只写那个键，不会碰资料记录）；
       老账号还没有 pw:* 时，回落到 user:* 里的版本号。

       判定方向只能是「服务端版本更高 → 本会话已失效」，不能反过来：
       Workers Cache API 是机房本地的（实测 LHR/AMS 交替），读穿缓存可能拿到
       改密之前的旧版本号。若要求版本严格相等，改密后当前这台设备反而会在
       读到旧快照的机房被判失效，把人直接踢下线。
       只在「版本更高」时失效 = 失败安全：宁可让旧会话多活一会儿，
       也不误杀当前会话。KV 边缘缓存 60 秒内刷新后，旧会话随即失效。 */
    const sv = s.pwdVersion || 0;
    /* 密码版本：读 KV 边缘（30s TTL），不走读穿缓存 —— 后者机房本地且 TTL 一年，
       改密后其它机房可能长期拿着旧版本号。判定方向只能是「服务端版本更高 → 失效」，
       读到旧值就保守放过，宁可让旧会话多活一会儿，也不误杀当前设备。 */
    let uv;
    if (latest && typeof latest.v === "number") {
      uv = latest.v;
    } else {
      uv = cur && typeof cur.v === "number" ? cur.v : (user.pwdVersion || 0);
    }
    if (uv > sv) return null;
    /* 本轮请求已经拿到了 uid / 邮箱 / 资料，把解析结果种进请求级缓存：
       后面 actorOf、归属判断、账务账户不用把同一批键再读一遍 */
    if (isUid(s.uid) && String(user.uid || "").toLowerCase() === uid && !memoEnsureUid.has(email)) {
      memoEnsureUid.set(email, Promise.resolve(uid));
    }
    if (!memoResolveEmail.has(email)) memoResolveEmail.set(email, Promise.resolve(email));
    const sessionEmail = String(s.email || "").trim().toLowerCase();
    if (sessionEmail && !memoResolveEmail.has(sessionEmail)) {
      memoResolveEmail.set(sessionEmail, Promise.resolve(email));
    }
    return {
      uid,
      email: user.email,
      handle: user.handle || "",
      displayName: user.displayName || "",
      bio: user.bio || "",
      location: user.location || "",
      website: user.website || "",
      contact: user.contact || "",
      /* 登录邮箱只给本人看，永不公开：这里固定回 false，前端也没有公开开关 */
      emailPublic: false,
      emailVerified: !!user.emailVerified,
      avatar: user.avatar || "",
      hasAvatar: !!(user.hasAvatar || user.avatar),
      verified: !!user.verified,
    };
  } catch {
    return null;
  }
}

/* ---------------- 身份统一 ---------------- */
/* 只认邮箱会话。GitHub OAuth 通道已于 2026-11 下线：那条链路要 public_repo 权限，
   而前端早已没有 GitHub 登录入口，只剩一个能被任意人触发的授权跳转。 */

async function getIdentity(request, env) {
  const session = await getSessionUser(request, env);
  if (session) return { type: "email", uid: session.uid, login: session.email, user: session };
  return null;
}

/* 只读接口的登录态实例内缓存（/me、/quota、/rewards 等）。
   一次页面加载会让多个 island 同时拉 /me，每个请求都要读 session、uid、user、ban、
   pwnew 五六个 KV 键；2026-12-25 09:50-10:10 单个异常客户端循环请求 /me 9 千多次，
   一上午就打出 7 万多 reads。这里缓存：
     - 成功会话 15 秒
     - 明确不存在的 session id（401 空读）60 秒
   写操作仍走 getIdentity() 每次回源校验；退出登录时顺手清掉同实例缓存。
   KV 异常返回的 null 不缓存，避免误把已登录用户晾一分钟。 */
const SESSION_CACHE_TTL_MS = 15 * 1000;
const SESSION_MISS_TTL_MS = 60 * 1000;
const SESSION_CACHE_MAX = 2000;
const sessionLookupCache = new Map(); // sessionId -> { at, user, uidRec }

function seedSessionMemo(user, uidRec) {
  if (!user) return null;
  const email = String(user.email || "").toLowerCase();
  if (email) {
    memoResolveEmail.set(email, Promise.resolve(email));
    if (isUid(user.uid)) memoEnsureUid.set(email, Promise.resolve(user.uid));
  }
  if (isUid(user.uid) && uidRec) {
    memoUidRecord.set(String(user.uid).toLowerCase(), Promise.resolve(uidRec));
  }
  return user;
}

function sweepSessionCache(now) {
  if (sessionLookupCache.size <= SESSION_CACHE_MAX) return;
  for (const [key, rec] of sessionLookupCache) {
    if (now - rec.at >= SESSION_MISS_TTL_MS) sessionLookupCache.delete(key);
  }
  while (sessionLookupCache.size > SESSION_CACHE_MAX) {
    const first = sessionLookupCache.keys().next().value;
    if (first === undefined) break;
    sessionLookupCache.delete(first);
  }
}

async function getSessionUserCached(request, env) {
  const id = readCookie(request, SESSION_COOKIE) || readBearerSession(request);
  if (!id) return null;
  const now = Date.now();
  const hit = sessionLookupCache.get(id);
  if (hit) {
    if (hit.user && now - hit.at < SESSION_CACHE_TTL_MS) return seedSessionMemo(hit.user, hit.uidRec);
    if (!hit.user && now - hit.at < SESSION_MISS_TTL_MS) return null;
    sessionLookupCache.delete(id);
  }
  const opts = {};
  const user = await getSessionUser(request, env, opts);
  let uidRec = null;
  /* 只有拿到用户或确认会话不存在才写缓存；KV 异常（opts.missing 为空且 user 为空）不缓存 */
  if (user || opts.missing) {
    if (user && isUid(user.uid)) {
      const pending = memoUidRecord.get(String(user.uid).toLowerCase());
      if (pending) { try { uidRec = await pending; } catch { /* 忽略 */ } }
    }
    sessionLookupCache.set(id, { at: now, user, uidRec });
    sweepSessionCache(now);
  }
  return seedSessionMemo(user, uidRec);
}

async function getIdentityCached(request, env) {
  const session = await getSessionUserCached(request, env);
  if (session) return { type: "email", uid: session.uid, login: session.email, user: session };
  return null;
}

/* ---------------- 世界（社交）：关注关系 ---------------- */
/* 发帖 / 点赞 / 评论 / 信息流已于 2026-12-02 按产品决定彻底下线，
   公开接口与后台管理一并移除，历史 KV 数据另行一次性清理。 */

/* ---------------- 资料读穿缓存（绕开 KV 最终一致性） ----------------
   Cloudflare KV 的读走边缘缓存（默认 60s，cacheTtl 下限 30s），
   写完之后立刻读常常拿到旧值 —— 表现就是「刚改完资料，页面还是旧的」，
   也会让「刚收到的验证码立刻输却提示不正确」。
   这里在 KV 之上叠一层 Workers Cache API：同一数据中心内写入立即可见，
   跨机房最多等一次 KV 刷新（30s）。 */
const KV_CACHE_HOST = "https://solhub-kvcache.internal/";

function kvCacheRequest(key) {
  return new Request(KV_CACHE_HOST + encodeURIComponent(key));
}

/* 2026-11-02: 读穿缓存（caches.default）已弃用。
   实测 Workers Cache API 在边缘的读/写延迟极不稳定（偶发 18s+ 卡死），
   导致 /me、登录等认证接口间歇超时、前端报「网络错误」。
   改为直接读 KV（见 kvGetJSON）。这里保留空实现，避免改动大量调用点。 */
async function cacheRead(env, key) {
  return null;
}
async function cacheWrite(env, key, raw) {
  /* no-op: 读穿缓存已移除 */
}
async function cacheDrop(env, key) {
  /* no-op: 读穿缓存已移除 */
}

/* Cloudflare KV 是最终一致的，边缘缓存默认 60s。
   2026-11-02: 原先在 KV 之上叠了一层 Workers Cache API 读穿缓存，
   但该缓存边缘读/写延迟极不稳定（偶发 18s+ 卡死），是认证接口间歇超时的根因。
   现改为直接读 KV 并加 cacheTtl:30 边缘缓存：稳定且足够一致（最坏 30s 最终一致）。 */
async function kvGetJSON(env, key, fallback, fresh) {
  const raw = await env.PROFILES.get(key, { cacheTtl: 30 });
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}
async function kvPutJSON(env, key, val, opts) {
  /* opts 透传 KV put 选项（expirationTtl 最短 60 秒，小于 60 会被 400 拒绝） */
  await env.PROFILES.put(key, JSON.stringify(val), opts);
}

/* ---------------- 微信小程序：access_token 与小程序码 ----------------
   个人主体没有 web-view，小程序码是站外（X / 小红书 / 名片）唯一能
   「一键进小程序」的入口，所以走服务端生成，不让客户端持有 AppSecret。 */

/** sha1 十六进制。scene 最长 32 字符（slug 最长有 45），用它压成 10 位短码 */
async function sha1hex(s) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** access_token 缓存进 KV：微信每天有调用上限，且实例间共享一个 token 就行 */
async function wxAccessToken(env, force) {
  const key = "wx:mp:token";
  if (!force) {
    const hit = await kvGetJSON(env, key, null, true);
    /* 留 3 分钟余量：KV 读有 30 秒边缘缓存，太贴近过期会拿到刚失效的 token */
    if (hit && hit.t && hit.exp > Date.now() + 180000) return hit.t;
  }
  const qs =
    "grant_type=client_credential&appid=" +
    encodeURIComponent(env.WX_MP_APPID || "") +
    "&secret=" +
    encodeURIComponent(env.WX_MP_SECRET || "");
  const r = await fetch("https://api.weixin.qq.com/cgi-bin/token?" + qs);
  const d = await r.json().catch(() => ({}));
  if (!d || !d.access_token) throw new Error((d && d.errmsg) || "取 access_token 失败");
  const exp = Date.now() + (Number(d.expires_in || 7200) - 300) * 1000;
  await kvPutJSON(env, key, { t: d.access_token, exp });
  return d.access_token;
}

/** 生成小程序码。成功回 { buf }，失败回 { errcode, errmsg } */
async function wxQrCode(env, scene, token, envVersion) {
  const r = await fetch(
    "https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=" + encodeURIComponent(token),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scene,
        page: "pages/detail/detail",
        /* 页面还没发布到线上时也要能出码，所以不校验 page 是否存在 */
        check_path: false,
        env_version: envVersion,
        width: 430,
      }),
    },
  );
  const ct = r.headers.get("content-type") || "";
  if (ct.indexOf("image") >= 0) return { buf: await r.arrayBuffer() };
  const d = await r.json().catch(() => ({}));
  return { errcode: d.errcode, errmsg: d.errmsg || "" };
}

/* ---------------- 限流（基于 Workers 内置 Cache API） ---------------- */

const RL_PREFIX = "https://rl.solhub.internal/";

/** 取客户端 IP。
 *  Cloudflare 部署时由 CF-Connecting-IP 给出，优先使用。
 *  兜底读 X-Forwarded-For 时取**最右一跳**：最左边是客户端自己填的，
 *  攻击者随手就能伪造成任意值，拿它当限流键等于没有限流。 */
function clientIp(request) {
  const cf = request.headers.get("CF-Connecting-IP") || "";
  if (cf.trim()) return cf.trim().slice(0, 64);
  const xff = String(request.headers.get("X-Forwarded-For") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const last = xff.length ? xff[xff.length - 1] : "";
  const real = String(request.headers.get("X-Real-IP") || "").trim();
  return (last || real).slice(0, 64) || "unknown";
}

/**
 * 读取限流计数（只读，不写入）。
 * 用 Cache API 而不是 KV：免费额度每天只有 1,000 次写入，
 * 若用 KV 记失败次数，一次暴力破解就能把当天的写入额度烧光（自我 DoS）。
 * Cache 按机房生效，挡住「针对单个账号的暴力破解」已经足够。
 */
async function rateLimitPeek(key) {
  try {
    const hit = await caches.default.match(RL_PREFIX + encodeURIComponent(key));
    if (!hit) return { count: 0, startedAt: 0 };
    const rec = await hit.json();
    return { count: rec && rec.n ? rec.n : 0, startedAt: rec && rec.t ? rec.t : 0 };
  } catch {
    return { count: 0, startedAt: 0 };
  }
}

/** 记一次（失败/使用）并返回当前计数 */
async function rateLimitHit(key, windowSec) {
  try {
    const url = RL_PREFIX + encodeURIComponent(key);
    const cache = caches.default;
    const hit = await cache.match(url);
    const now = Date.now();
    let n = 0;
    let t = now;
    if (hit) {
      try {
        const rec = await hit.json();
        if (rec && now - rec.t < windowSec * 1000) { n = rec.n || 0; t = rec.t; }
      } catch { /* 坏缓存忽略 */ }
    }
    n += 1;
    await cache.put(url, new Response(JSON.stringify({ n, t }), {
      headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${windowSec}` },
    }));
    return n;
  } catch {
    return 0;
  }
}

/** 清空某个计数（成功登录后调用） */
async function rateLimitClear(key) {
  try {
    await caches.default.delete(RL_PREFIX + encodeURIComponent(key));
  } catch { /* 忽略 */ }
}

/** 距离限流窗口结束还有多少秒 */
function retryAfterSec(startedAt, windowSec) {
  return Math.max(1, Math.ceil((startedAt + windowSec * 1000 - Date.now()) / 1000));
}

/* API 实例内限流：不读写 KV（要保的正是 KV reads 额度），挡住单客户端死循环/脚本刷接口。
   线上请求由 Cloudflare 注入 CF-Connecting-IP，必带；本地/单测没有这个头时不限流，
   避免把测试请求误杀。 */
const API_RATE_BUCKETS = new Map();
function apiRateLimited(request, bucket, limit, windowMs) {
  const ip = String(request.headers.get("CF-Connecting-IP") || "").trim();
  if (!ip) return null;
  const now = Date.now();
  if (API_RATE_BUCKETS.size > 5000) {
    for (const [k, v] of API_RATE_BUCKETS) if (now >= v.resetAt) API_RATE_BUCKETS.delete(k);
  }
  const key = `${bucket}:${ip.slice(0, 64)}`;
  let rec = API_RATE_BUCKETS.get(key);
  if (!rec || now >= rec.resetAt) {
    rec = { count: 0, resetAt: now + windowMs };
    API_RATE_BUCKETS.set(key, rec);
  }
  rec.count += 1;
  if (rec.count <= limit) return null;
  const res = json(request, {
    ok: false,
    error: "请求过于频繁，请稍后再试",
    code: "rate_limited",
  }, 429);
  res.headers.set("Retry-After", String(Math.max(1, Math.ceil((rec.resetAt - now) / 1000))));
  return res;
}
async function apiRateLimitResponse(request, env, url) {
  const path = url.pathname;
  const rules = {
    "/me": ["me", 30, 60],
    "/quota": ["quota", 20, 30],
    "/rewards": ["rewards", 20, 30],
    "/rewards/tasks": ["rewards-tasks", 20, 30],
    "/search": ["search", 20, 20],
    "/notifications": ["notifications", 30, 30],
  };
  const rule = rules[path];
  if (!rule) return apiRateLimited(request, "api", 300, 60_000);
  const [bucket, localMax, globalMax] = rule;
  const local = apiRateLimited(request, bucket, localMax, 60_000);
  if (local) return local;
  const ip = String(request.headers.get("CF-Connecting-IP") || "").trim();
  if (!ip || !env.BILLING) return null;
  /* 本地计数超过 4 次/分钟才查一次账务 DO 做跨机房统一限流：
     正常页面加载通常 1~4 次 /me，不额外增加 DO 往返；异常循环会被全局封顶。 */
  const localCount = (API_RATE_BUCKETS.get(`${bucket}:${ip.slice(0, 64)}`) || {}).count || 0;
  if (localCount <= 4) return null;
  const gate = await gateAllowed(env, `api:${bucket}:${ip.slice(0, 64)}`, 60, globalMax);
  if (gate.allowed) return null;
  const res = json(request, {
    ok: false,
    error: "请求过于频繁，请稍后再试",
    code: "rate_limited",
  }, 429);
  res.headers.set("Retry-After", String(Math.max(1, Math.ceil(gate.retryAfter || 30))));
  return res;
}

/** 验证码尝试限流：按 IP / 邮箱双维度计数，失败一次记一次（15 分钟窗口） */
async function codeAttemptBlocked(request, env, scope, email) {
  const ipKey = `vcode:try:${scope}:ip:${clientIp(request).replace(/[^a-zA-Z0-9.:_-]/g, "")}`;
  const mailKey = `vcode:try:${scope}:mail:${String(email || "").toLowerCase().replace(/[^a-zA-Z0-9@._:-]/g, "")}`;
  const [ip, mail] = await Promise.all([rateLimitPeek(ipKey), rateLimitPeek(mailKey)]);
  return ip.count >= 30 || mail.count >= 12;
}
async function codeAttemptFail(request, env, scope, email) {
  const ipKey = `vcode:try:${scope}:ip:${clientIp(request).replace(/[^a-zA-Z0-9.:_-]/g, "")}`;
  const mailKey = `vcode:try:${scope}:mail:${String(email || "").toLowerCase().replace(/[^a-zA-Z0-9@._:-]/g, "")}`;
  await Promise.all([rateLimitHit(ipKey, 900), rateLimitHit(mailKey, 900)]);
}

/** 登录失败限流：优先走账务 DO（全局强一致），DO 不可用时回退到 Cache */
async function loginAttemptBegin(env, email, ip) {
  if (!env.BILLING) return { usedDo: false, blocked: false };
  try {
    const r = await billingCall(env, "loginAttempt", { email, ip, acctMax: 8, ipMax: 40, windowSec: 900 });
    return {
      usedDo: true,
      blocked: !!r.blocked,
      scope: r.scope || "account",
      retryAfter: Number(r.retryAfter) || 900,
    };
  } catch {
    return { usedDo: false, blocked: false };
  }
}
async function loginAttemptWin(env, email, ip) {
  if (!env.BILLING) return;
  try { await billingCall(env, "loginSuccess", { email, ip }); } catch { /* 忽略 */ }
}

/** 全局原子限流桶（账务 DO）；DO 不可用时放行，由调用方原有兜底限流接住 */
async function gateAllowed(env, key, windowSec, max) {
  if (!env.BILLING) return { allowed: true, retryAfter: 0 };
  try {
    const r = await billingCall(env, "budget", { key, windowSec, max });
    return { allowed: r.allowed !== false, retryAfter: Number(r.retryAfter) || 0 };
  } catch {
    return { allowed: true, retryAfter: 0 };
  }
}

/** 用户填写的个人网站：空或规范成 https:// 链接，杜绝 javascript: 等危险协议 */
function normalizeWebsiteInput(value) {
  const raw = String(value || "").trim().replace(/[\r\n\t]/g, "").slice(0, 200);
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw.replace(/^[./]+/, "")}`;
}

/* ---------------- SSRF 防护 ---------------- */

/**
 * 本机 / 内网 / 云元数据地址：Worker 不应代为访问。
 *
 * 覆盖 IPv4 私有段、CGNAT、链路本地（含 169.254.169.254）与 IPv6 的
 * 回环、ULA（fc00::/7）、链路本地（fe80::/10）、IPv4 映射地址；
 * 域名侧同时挡掉 localhost / .local / .internal / .lan / .home。
 * 单一函数供「首次校验」与「重定向每一跳」共用，避免两套规则漂移。
 */
function isPrivateHost(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".lan") ||
    h.endsWith(".home")
  ) {
    return true;
  }
  /* IPv6：地址里一定带冒号，先按形态分流，避免把普通域名误判 */
  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    const mapped = h.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    if (mapped) return isPrivateHost(mapped[1]);
    if (/^f[cd][0-9a-f]{0,2}:/.test(h)) return true; // fc00::/7 唯一本地地址
    if (/^fe[89ab][0-9a-f]{0,2}:/.test(h)) return true; // fe80::/10 链路本地
    return false;
  }
  if (h === "0.0.0.0") return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true; // link-local（含云元数据）
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

/**
 * 校验待访问的 URL：只允许 http(s)，且不能指向本机/内网/元数据地址。
 * 返回 { ok: true, url } 或 { ok: false, error }。
 */
function assertPublicUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return { ok: false, error: "URL 格式不正确" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, error: "只支持 http(s) 链接" };
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return { ok: false, error: "URL 缺少主机名" };
  if (isPrivateHost(host)) {
    return { ok: false, error: "不能指向本机或内网地址" };
  }
  return { ok: true, url: u };
}

/**
 * 抓取外部网页：手动跟随重定向，**每一跳都重新做回环/内网校验**。
 *
 * 直接用 fetch(redirect: "follow") 会留一个 SSRF 缺口：攻击者提交一个公网
 * URL，让它在 302 里跳到 127.0.0.1 / 169.254.169.254，首次校验通过、
 * 重定向却发生在校验之后。这里改成 manual，逐跳校验并限制跳数。
 *
 * 返回 { res } 或 { error }（error 是可直接展示给用户的中文原因）。
 */
const MAX_REDIRECT_HOPS = 4;
async function fetchGuarded(rawUrl, init) {
  let current;
  try { current = new URL(String(rawUrl || "").trim()); } catch { return { error: "网址格式不正确" }; }
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const guard = assertPublicUrl(current.toString());
    if (!guard.ok) return { error: guard.error };
    let res;
    try {
      res = await fetch(guard.url.toString(), { ...(init || {}), redirect: "manual" });
    } catch (err) {
      return { error: err };
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return { res };
      let next;
      try { next = new URL(loc, guard.url); } catch { return { error: "重定向地址无效" }; }
      current = next;
      continue;
    }
    return { res };
  }
  return { error: "重定向次数过多" };
}

/* 站点可达性判定的统一口径：2xx/3xx 都算可达（HEAD 不再自动跟随重定向，
   3xx 由浏览器自己跳），403 常见于防盗链但站点确实存在，也放过。 */
function reachableStatus(code) {
  return code === 403 || (code >= 200 && code < 400);
}

/* ---------------- 邮件验证码（阿里云 DirectMail） ---------------- */

/**
 * 验证码用途。不同用途的验证码互相独立、互不通用：
 *   register  注册时验证该邮箱归属
 *   verify    已登录用户验证「当前邮箱」
 *   change    已登录用户验证「新邮箱」（通过后才允许切换）
 *   reset     找回密码
 */
/* 产品与工具分类的中文名，跟 src/data/product-categories.ts 保持一致。
   /catalog 要给小程序返回可直接展示的名字，而 Worker 读不了 TS。 */
const CATEGORY_NAMES = {
  /* AI */
  "ai-chat": "AI 对话与搜索",
  "ai-agent": "AI 智能体",
  "ai-create": "AI 生成",
  "ai-tools": "AI 效率与提示词",
  /* 设计 */
  "design-inspiration": "灵感与画廊",
  "design-ui": "组件与模板",
  "design-assets": "素材与图标",
  "design-motion": "动效与着色器",
  /* 创作 */
  "create-video": "视频与影像",
  "create-audio": "音频与音乐",
  "create-practice": "练习与参考",
  /* 开发 */
  "dev-env": "环境与托管",
  "dev-code": "代码与质量",
  /* 效率 */
  "work-docs": "文档与文件",
  "work-write": "写作与翻译",
  "work-flow": "协作与个人管理",
  /* 在线工具 */
  "design-tool": "做图工具",
  "util-net": "网络与安全",
  "util-calc": "计算器",
  "util-social": "社交账号工具",
  /* 趣味 */
  "fun-explore": "趣味探索",
  "fun-play": "游戏与互动",
  "fun-test": "测试与测评",
  /* 个人与增长 */
  "personal-site": "个人主页",
  "personal-growth": "增长与营销",
};

/* 2026-12-10 之前的一级分类。新提交不再使用，但存量条目、以及没有强制升级的
   旧版小程序还会带这些 slug，展示名和校验都必须继续认。 */
const LEGACY_CATEGORY_NAMES = {
  "creator-space": "个人数字空间",
  "services": "设计与服务",
  "ai-tools": "AI 工具",
  "productivity": "效率工具",
  "creator-tools": "创作者工具",
  "fun-tools": "趣味工具",
  "growth-marketing": "增长营销",
  "design-tools": "设计工具",
  "ui-galleries": "界面灵感库",
  "motion-effects": "动效与着色器",
  "ai-design": "AI 设计素材",
  "ui-kits": "模板与组件",
  "design-assets": "设计素材",
  "dev-tools": "开发工具",
  "web-utilities": "在线工具",
  "web-archives": "网页档案",
};

/** 二级分类 → 一级分组（slug 与网站 product-categories.ts 的 group 一致） */
const CATEGORY_GROUPS = {
  "ai-chat": "ai", "ai-agent": "ai", "ai-create": "ai", "ai-tools": "ai",
  "design-inspiration": "design", "design-ui": "design", "design-assets": "design",
  "design-motion": "design",
  "create-video": "create", "create-audio": "create", "create-practice": "create",
  "dev-env": "dev", "dev-code": "dev",
  "work-docs": "work", "work-write": "work", "work-flow": "work",
  "design-tool": "utility", "util-net": "utility", "util-calc": "utility", "util-social": "utility",
  "fun-explore": "fun", "fun-play": "fun", "fun-test": "fun",
  "personal-site": "design", "personal-growth": "work",
};

const CATEGORY_GROUP_NAMES = {
  ai: "AI", design: "设计", create: "创作", dev: "开发",
  work: "效率", utility: "在线工具", fun: "趣味",
};

/* 「工具类」分类：和网站 src/data/products.ts 的 TOOL_CATEGORIES 保持一致。
   社区目录里的条目没有 kind 字段，形态只能按分类推断，否则小程序「工具」一栏永远为空。 */
const TOOL_CATEGORIES = new Set([
  "ai-chat", "ai-agent", "ai-create", "ai-tools",
  "design-tool", "design-assets",
  "create-video", "create-audio", "create-practice",
  "dev-code",
  "work-docs", "work-write",
  "util-net", "util-calc", "util-social",
  "fun-play", "fun-test",
]);

/** 分类别名合并：旧 category=ai 与 ai-tools 统一为「AI 效率与提示词」 */
function canonicalCategory(slug) {
  const v = String(slug || "").trim();
  return v === "ai" || v === "ai-tools" ? "ai-tools" : v;
}

/** 展示用分类名：新分类优先，其次存量旧分类，最后原样回 slug（不丢信息也不要空白） */
function categoryLabel(slug) {
  const v = canonicalCategory(slug);
  if (!v) return "未分类";
  return CATEGORY_NAMES[v] || LEGACY_CATEGORY_NAMES[v] || v;
}

/* ---------------- AI 分析（/ai/site-brief） ----------------
   用户填自己的网址 → 抓首页 → 模型写成「一句话介绍 / 详细描述 / 分类标签 / 推文」，
   目的是帮他填出提交产品表单里那些必需的字段。

   三条底线：
   1. SSRF：只允许 http(s)，且拒绝回环 / 内网 / 元数据地址（169.254.169.254 之类）；
   2. 成本：单次正文只截 2500 字，同一网址结果缓存 7 天，每人每天限次 + 全站日上限；
   3. 不编造：提示词要求模型只在抓到的事实上写，拿不到就写「未说明」，
      且结果必须由用户在前端确认后才可能进提交表单。 */

const AI_CACHE_TTL = 60 * 60 * 24 * 7;
const AI_TEXT_MAX = 2500;       // 送进模型的正文上限（字）
const AI_FETCH_MAX = 400000;    // 抓回来的 HTML 上限（字节，防超大页面）
const AI_TWEETS_MAX = 6;        // 中英各 3 条

function parseTargetUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return { error: "网址格式不对，要带 https://" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { error: "只支持 http / https 网址" };
  if (isPrivateHost(u.hostname)) return { error: "这个地址不能访问（内网 / 本机地址）" };
  u.hash = "";
  return { url: u };
}

/** 网页里的 entity 太多，交给模型前先粗解一遍，省 token 也更准 */
function decodeEntities(s) {
  return String(s || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

function htmlMeta(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, "i");
  const tag = html.match(re);
  if (!tag) return "";
  const c = tag[0].match(/content=["']([^"']*)["']/i);
  return c ? decodeEntities(c[1]).trim() : "";
}

/** 把首页 HTML 压成「标题 + 描述 + 正文片段」，这是模型唯一的事实来源 */
function readSite(html, finalUrl) {
  const head = html.slice(0, 200000);
  const title = decodeEntities((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim();
  const ogTitle = htmlMeta(head, "og:title");
  const desc =
    htmlMeta(head, "description") || htmlMeta(head, "og:description") || htmlMeta(head, "twitter:description");
  const siteName = htmlMeta(head, "og:site_name");
  const ogImage = htmlMeta(head, "og:image") || htmlMeta(head, "twitter:image");
  const headings = [...head.matchAll(/<h([12])[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .map((m) => decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 10);

  const body = head
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body).replace(/\s+/g, " ").trim().slice(0, AI_TEXT_MAX);

  /* og:image 可能是相对路径，补成绝对地址，提交表单的图标框能直接用 */
  let icon = "";
  if (ogImage) {
    try { icon = new URL(ogImage, finalUrl).toString(); } catch { icon = ""; }
  }

  return { title: title || ogTitle, desc, siteName, headings, text, icon, finalUrl };
}

/** 投放平台。key 会落到结果里，改动必须同步 src/data/platforms.ts。 */
const AI_PLATFORMS = {
  x: {
    zh: "X / Twitter",
    en: "X / Twitter",
    langEn: true,
    max: 300,
    spec: "3 条英文推文，每条 ≤280 字符；第一条第一句就是钩子；每条最多 2 个 # 标签；不 @ 任何账号。",
  },
  xiaohongshu: {
    zh: "小红书",
    en: "Xiaohongshu",
    max: 700,
    spec:
      "2 篇笔记：标题 ≤20 字（可带 1 个 emoji），正文 300-500 字，短句、段与段之间空行，" +
      "结尾 5-8 个 # 话题；第一人称分享口吻，不要「赋能」「一站式」这类词。",
  },
  jike: {
    zh: "即刻",
    en: "Jike",
    max: 260,
    spec: "2 条，每条 ≤200 字，像发朋友圈的口语，可带 1 个圈子话题 #，不要堆 emoji。",
  },
  weibo: {
    zh: "微博",
    en: "Weibo",
    max: 220,
    spec: "2 条，每条 ≤140 字：一句钩子 + 一句价值 + 一句号召，带 2 个 # 话题 #。",
  },
  bilibili: {
    zh: "B 站",
    en: "Bilibili",
    max: 500,
    spec: "2 组：视频标题（≤40 字，带情绪或反差）+ 简介（100-200 字，分 3 点列亮点）。",
  },
  douyin: {
    zh: "抖音",
    en: "Douyin",
    max: 700,
    spec: "2 段 30 秒口播脚本：前 3 秒钩子 / 中间 3 个卖点 / 结尾行动号召，用「镜头：」标注画面。",
  },
  linkedin: {
    zh: "LinkedIn",
    en: "LinkedIn",
    langEn: true,
    max: 1400,
    spec:
      "2 条英文帖子，每条 ≤1300 字符；第一行是钩子，3 段短句，最多 3 个 # 标签；" +
      "讲清解决了什么问题，不要形容词堆砌。",
  },
  producthunt: {
    zh: "Product Hunt",
    en: "Product Hunt",
    langEn: true,
    max: 1600,
    spec: "英文：1 条 tagline（≤60 字符）+ 2 版 first comment（150-220 词，maker 第一人称讲为什么做）。",
  },
  instagram: {
    zh: "Instagram",
    en: "Instagram",
    langEn: true,
    max: 1200,
    spec: "2 条英文 caption：钩子一句 + 3 行短句 + 一句行动号召，结尾 8-12 个 # 标签。",
  },
};
const AI_PLATFORM_MAX = 3;

/** 免费额度按北京时间零点重置：UTC 零点等于早上 8 点，用户会以为是 bug */
function aiDayKey() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 只收白名单里的平台，去重、限量；顺序按用户选的顺序保留 */
function cleanPlatforms(raw) {
  const arr = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const x of arr) {
    const k = String(x || "").trim().toLowerCase();
    if (AI_PLATFORMS[k] && !out.includes(k)) out.push(k);
    if (out.length >= AI_PLATFORM_MAX) break;
  }
  return out;
}

/** 交给模型的任务说明。分类 slug 必须闭集，否则前端下拉框选不中。 */
function aiPrompt(site, urlStr, platforms, extra) {
  const cats = Object.entries(CATEGORY_NAMES)
    .map(([slug, name]) => `${slug}（${name}）`)
    .join("、");
  const facts = [
    `网址：${urlStr}`,
    `页面标题：${site.title || "（无）"}`,
    `站点名：${site.siteName || "（无）"}`,
    `meta 描述：${site.desc || "（无）"}`,
    `页面小标题：${site.headings.join(" / ") || "（无）"}`,
    `正文片段：${site.text || "（无）"}`,
    extra ? `用户补充：${extra}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const platformBrief = platforms
    .map((k) => `- ${k}（${AI_PLATFORMS[k].zh}）：${AI_PLATFORMS[k].spec}`)
    .join("\n");

  const wantPlans = platforms.length > 0;
  /* 英文平台要附中文对照：用户看得懂才敢照着发 */
  const enPlatforms = platforms.filter((k) => AI_PLATFORMS[k].langEn);

  const schema = wantPlans
    ? `{\n` +
      `  "name": "产品名，去掉「首页」「- xxx」这类后缀，≤24字",\n` +
      `  "tagline": "一句话介绍，≤40字，说清是什么+给谁用，不要形容词堆砌",\n` +
      `  "description": "详细描述，80-140字，2-3句，写具体能力和使用场景",\n` +
      `  "category": "从这些 slug 里选一个最贴的：${cats}",\n` +
      `  "tags": ["3-5个中文短标签，每个≤6字"],\n` +
      `  "audience": "目标用户，≤20字",\n` +
      `  "pricing": "free / freemium / paid / unknown 之一（页面没写就 unknown）",\n` +
      `  "highlights": ["3条具体能力，每条≤18字，动词开头"],\n` +
      `  "plans": [\n` +
      `    {\n` +
      `      "platform": "下面列出的平台 key，必须逐一对应，不要多也不要少",\n` +
      `      "why": "为什么这个产品适合这个平台，≤50字",\n` +
      `      "steps": ["第1步怎么做（≤30字，动词开头）", "第2步", "第3步"],\n` +
      `      "copies": ["可直接发布的第1条文案，严格按该平台格式和长度", "第2条"],\n` +
      `      "copies_zh": ["copies 逐条对应的中文翻译，条数必须与 copies 相同；纯中文平台给空数组"],\n` +
      `      "tip": "发布节奏或一个容易踩的坑，≤40字"\n` +
      `    }\n` +
      `  ],\n` +
      `  "icon": "页面里的 og:image 绝对地址，没有就空字符串"\n` +
      `}\n`
    : `{\n` +
      `  "name": "产品名，去掉「首页」「- xxx」这类后缀，≤24字",\n` +
      `  "tagline": "一句话介绍，≤40字，说清是什么+给谁用，不要形容词堆砌",\n` +
      `  "description": "详细描述，80-140字，2-3句，写具体能力和使用场景",\n` +
      `  "category": "从这些 slug 里选一个最贴的：${cats}",\n` +
      `  "tags": ["3-5个中文短标签，每个≤6字"],\n` +
      `  "audience": "目标用户，≤20字",\n` +
      `  "pricing": "free / freemium / paid / unknown 之一（页面没写就 unknown）",\n` +
      `  "highlights": ["3条具体能力，每条≤18字，动词开头"],\n` +
      `  "tweets_zh": ["3条中文推文，每条≤110字，风格分别为：直给价值 / 开发故事或痛点 / 亮点清单"],\n` +
      `  "tweets_en": ["3条英文推文，每条≤200字符，角度同上"],\n` +
      `  "icon": "页面里的 og:image 绝对地址，没有就空字符串"\n` +
      `}\n`;

  const rules = wantPlans
    ? `要推广的平台（只写这几个，顺序一致）：\n${platformBrief}\n\n` +
      `plan 的要求：why 说人话、讲清这个平台的人群和这个产品哪里对得上；` +
      `steps 是「今天能照着做的动作」，不要写「持续输出优质内容」这种空话；` +
      `copies 必须能直接复制发布，严格贴合该平台的字数和排版习惯，不要出现「[链接]」占位符。\n` +
      (enPlatforms.length
        ? `这几个平台用英文写文案：${enPlatforms.map((k) => AI_PLATFORMS[k].zh).join("、")}。` +
          `它们的每条 copies 都要在 copies_zh 里给一条对应的中文翻译（同顺序、同条数），` +
          `翻译要通顺、保留原意，不要音译硬套，# 标签保持原样；其余平台 copies_zh 给空数组。`
        : `copies_zh 全部给空数组（这次没有英文平台）。`)
    : `推文要求：像真人说话，别用「赋能」「一站式」这类词；每条最多 2 个 # 标签；不 @ 任何账号；不加链接（前端会附）。`;

  return [
    {
      role: "system",
      content:
        "你是独立开发者的增长顾问，负责把一个陌生网站写成收录卡片，并给出可直接执行的推广方案。" +
        "只依据用户给出的事实，不要编造功能、价格、用户量。信息不足时写「未说明」，不要猜。" +
        "输出必须是单个 JSON 对象，不要 markdown 代码块，不要任何解释。",
    },
    {
      role: "user",
      content: `${facts}\n\n请输出这个 JSON（字段齐全，不要多也不要少）：\n${schema}\n${rules}`,
    },
  ];
}

function clampStr(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
}

/** 文案要保留换行（小红书/口播脚本靠排版），只裁掉首尾空白 */
function clampText(v, max) {
  return String(v == null ? "" : v)
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

/** 模型返回的 JSON 可能缺字段 / 类型不对，这里统一收口，前端可以无脑渲染 */
function normalizeBrief(raw, fallbackName, iconFromPage) {
  const o = raw && typeof raw === "object" ? raw : {};
  const list = (v, n, max) =>
    (Array.isArray(v) ? v : []).map((x) => clampStr(x, max)).filter(Boolean).slice(0, n);
  const cat = String(o.category || "").trim();
  const pricing = ["free", "freemium", "paid", "unknown"].includes(String(o.pricing))
    ? String(o.pricing)
    : "unknown";
  const icon = clampStr(o.icon, 400);
  return {
    name: clampStr(o.name, 40) || fallbackName,
    tagline: clampStr(o.tagline, 80),
    description: clampStr(o.description, 400),
    category: (CATEGORY_NAMES[cat] || LEGACY_CATEGORY_NAMES[cat]) ? cat : "",
    tags: list(o.tags, 5, 12),
    audience: clampStr(o.audience, 40),
    pricing,
    highlights: list(o.highlights, 3, 40),
    tweets: {
      zh: list(o.tweets_zh, 3, 220),
      en: list(o.tweets_en, 3, 280),
    },
    icon: /^https?:\/\//i.test(icon) ? icon : iconFromPage || "",
  };
}

/** 平台方案：只保留用户选过、且模型真给了内容的那几个，顺序按用户选的重排 */
function normalizePlans(raw, wanted) {
  const arr = Array.isArray(raw) ? raw : [];
  const byKey = new Map();
  for (const p of arr) {
    const key = String((p && p.platform) || "").trim().toLowerCase();
    if (!AI_PLATFORMS[key] || byKey.has(key)) continue;
    const max = AI_PLATFORMS[key].max;
    byKey.set(key, {
      platform: key,
      why: clampStr(p.why, 120),
      steps: (Array.isArray(p.steps) ? p.steps : []).map((s) => clampStr(s, 80)).filter(Boolean).slice(0, 4),
      copies: (Array.isArray(p.copies) ? p.copies : [])
        .map((s) => clampText(s, max))
        .filter(Boolean)
        .slice(0, 3),
      /* 只有英文平台才有中文对照；中文平台的模型爱把原文再抄一遍，直接丢掉 */
      copiesZh: AI_PLATFORMS[key].langEn
        ? (Array.isArray(p.copies_zh) ? p.copies_zh : [])
            .map((s) => clampText(s, 900))
            .filter(Boolean)
            .slice(0, 3)
        : [],
      tip: clampStr(p.tip, 100),
    });
  }
  return wanted.map((k) => byKey.get(k)).filter(Boolean);
}

/* ---------------- 活动 AI 起草（/ai/event-brief） ----------------
   用户在「发起活动」页用几句口语说清要办什么，模型整理成表单字段：
   标题 / 一句话简介 / 活动介绍 / 分类 / 标签 / 适合人群。

   与 /ai/site-brief 的两点不同：
   1. 没有抓取，事实来源只有用户自己那段话 —— 所以提示词明确禁止补时间、地点、
      嘉宾、奖品、名额这些他压根没提的东西，写不出来就写通用表述；
   2. 结果只填进表单，提交与否由用户决定，不落「我的分析」（那是产品分析的位置）。 */

/** 活动分类闭集，必须与 src/lib/events.ts 的 EVENT_CATEGORIES 一致 */
const EVENT_AI_CATEGORIES = {
  recruit: "招募",
  meetup: "线下聚会",
  workshop: "工作坊",
  contest: "比赛",
  other: "其他",
};
const EVENT_AI_CATEGORIES_EN = {
  recruit: "Recruiting",
  meetup: "Meetup",
  workshop: "Workshop",
  contest: "Contest",
  other: "Other",
};

function eventAiPrompt(brief, lang) {
  const catsZh = Object.entries(EVENT_AI_CATEGORIES)
    .map(([slug, name]) => `${slug}（${name}）`)
    .join("、");
  const catsEn = Object.entries(EVENT_AI_CATEGORIES)
    .map(([slug, name]) => `${slug} (${EVENT_AI_CATEGORIES_EN[slug] || name})`)
    .join(", ");

  /* 语言必须整段切：之前只在中文提示词末尾加一句「用英文写」，
     DeepSeek 照样输出中文（字段说明全是中文时它会跟着走）。 */
  if (lang === "en") {
    const schema = `{
  "title": "Event title, 6-16 words, says what the event is",
  "summary": "One-line summary, <=120 characters, shown on event cards",
  "description": "Event details, 250-450 words, split into 3-5 paragraphs with blank lines: what it is / who it is for / how it runs / what attendees take away / signup notes. Use lines starting with \"- \" for lists",
  "category": "one of: ${catsEn}",
  "tags": ["3-6 short tags, each <=2 words, no #"],
  "audience": "Who should join, <=12 words"
}`;
    return [
      {
        role: "system",
        content:
          "You are an event copy editor. Turn the organiser's rough notes into a publishable event listing, written entirely in English. " +
          "Never invent facts: no dates, venues, speakers, prizes, seat counts, prices or sponsors that they did not mention. " +
          "Where something is genuinely unknown, write \"TBC\" or leave it out. " +
          "Plain, concrete language. No hype words. " +
          "Output one JSON object only, no markdown fences, no commentary, and no Chinese characters anywhere.",
      },
      {
        role: "user",
        content: `Organiser's notes: ${brief}\n\nOutput this JSON (all fields, nothing extra):\n${schema}`,
      },
    ];
  }

  const schema = `{
  "title": "活动标题，10-24字，说清是什么活动，不要感叹号堆砌",
  "summary": "一句话简介，≤40字，出现在活动列表卡片上",
  "description": "活动介绍，250-450字，用换行分成 3-5 段：这是什么活动 / 适合谁来 / 大概怎么进行 / 参加能得到什么 / 报名注意。需要列举的地方每条以「· 」开头",
  "category": "从这些 slug 里选一个最贴的：${catsZh}",
  "tags": ["3-6个短标签，每个≤6字，不要带 #"],
  "audience": "适合人群，≤20字"
}`;
  return [
    {
      role: "system",
      content:
        "你是活动文案编辑，把发起人几句口语化的说明整理成一份能直接发布的活动文案。" +
        "只使用他给出的信息，绝对不要编造具体时间、地点、嘉宾、奖品、名额、价格、主办方 —— 他没提的就不要写，" +
        "需要占位时用「待定」或直接略过。语气平实、具体，不要「赋能」「一站式」「重磅」这类词。" +
        "全部字段用简体中文写。输出必须是单个 JSON 对象，不要 markdown 代码块，不要任何解释。",
    },
    {
      role: "user",
      content: `发起人的说明：${brief}\n\n请输出这个 JSON（字段齐全，不要多也不要少）：\n${schema}`,
    },
  ];
}

function normalizeEventBrief(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const cat = String(o.category || "").trim();
  return {
    /* 上限对齐表单的 maxLength（标题 80 / 简介 120 / 人群 120），
       之前标题掐在 60，英文标题会被截成半个单词 */
    title: clampStr(o.title, 80),
    summary: clampStr(o.summary, 120),
    /* 介绍保留换行：分段和「· 」列表靠排版 */
    description: clampText(o.description, 4000),
    category: EVENT_AI_CATEGORIES[cat] ? cat : "other",
    tags: (Array.isArray(o.tags) ? o.tags : [])
      .map((t) => clampStr(t, 12).replace(/^#/, ""))
      .filter(Boolean)
      .slice(0, 6),
    audience: clampStr(o.audience, 60),
  };
}

/* ---------------- 我的分析（保存的分析记录） ----------------
   一条记录拆两处存：索引 key 只放列表要显示的字段（≤20 条），
   正文 key 单独放完整结果。这样列表接口永远很小，详情按需取。 */
const AI_MINE_MAX = 20;
const AI_MINE_TTL = 60 * 60 * 24 * 180;

function aiMineKey(sid) {
  return `ai:mine:${sid}`;
}
function aiMineItemKey(sid, id) {
  return `ai:mine:${sid}:${id}`;
}

async function saveAnalysis(env, sid, entry) {
  const index = (await kvGetJSON(env, aiMineKey(sid), [])) || [];
  const existing = Array.isArray(index) ? index.find((x) => x && x.canon === entry.canon) : null;
  const id = (existing && existing.id) || `an_${newId()}`;
  const at = new Date().toISOString();
  const row = {
    id,
    canon: entry.canon,
    url: entry.url,
    name: entry.data.name || "",
    tagline: entry.data.tagline || "",
    icon: entry.data.icon || "",
    platforms: entry.platforms,
    at,
  };
  const rest = Array.isArray(index) ? index.filter((x) => x && x.canon !== entry.canon) : [];
  await kvPutJSON(env, aiMineKey(sid), [row, ...rest].slice(0, AI_MINE_MAX));
  await kvPutJSON(env, aiMineItemKey(sid, id), { ...row, data: entry.data }, { expirationTtl: AI_MINE_TTL });
  return row;
}

async function deepseekChat(env, messages, maxTokens) {
  const key = String(env.DEEPSEEK_API_KEY || env.deepseek_api_key || "");
  if (!key) return { error: "AI 尚未配置（缺少 DEEPSEEK_API_KEY）" };
  const base = String(env.DEEPSEEK_BASE || "https://api.deepseek.com").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: env.DEEPSEEK_MODEL || "deepseek-chat",
        messages,
        temperature: 0.4,
        /* 平台方案要多写几段长文案，1600 会截断成半截 JSON */
        max_tokens: Math.min(4000, Math.max(800, Number(maxTokens) || 1600)),
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = (data && data.error && data.error.message) || `模型返回 ${res.status}`;
      return { error: `AI 服务出错：${String(msg).slice(0, 160)}` };
    }
    const content = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : "";
    const json = String(content || "").replace(/^```json\s*|```$/g, "").trim();
    try { return { data: JSON.parse(json) }; } catch { return { error: "AI 返回的内容不是 JSON，稍后重试" }; }
  } catch (err) {
    const msg = String((err && err.message) || err);
    return { error: /timeout|abort/i.test(msg) ? "AI 响应超时，稍后重试" : "AI 请求失败，稍后重试" };
  }
}

async function sha1Hex(s) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------------- 对话（/ai/chat） ----------------
   和 /ai/site-brief 的区别：多轮、流式，上下文 = 站内手册 + 用户自己的数据。
     - 手册来自 worker/manual.js（由 help.astro 抽取生成），规则改了就重跑脚本，
       模型永远说当前数字，不会背一份手抄的旧价目表；
     - 用户数据（积分、在架产品、进行中的活动）每次现读，只用来「回答得具体」，
       不落库、不回写；
     - 只读：没有任何写接口，模型只能给建议和站内路径。

   计费按「条」：免费额度（默认每天 10 条）用完后，每条 CHAT_MSG_POINTS
   （默认 10 积分）。不设日卡——单条 10 分，聊多少花多少，用户自己控成本。
*/
const CHAT_MAX_TURNS = 20;          // 送给模型的最大消息数（含历史）
const CHAT_MSG_CHARS = 2400;        // 单条消息字符上限
const CHAT_FREE_DEFAULT = 10;       // 每天免费条数
const CHAT_POINTS_DEFAULT = 10;     // 超出后每条积分
const CHAT_SITE_CAP_DEFAULT = 800;  // 全站每天条数上限（费用地板）

function chatLimits(env) {
  const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : d;
  };
  return {
    free: Math.max(1, num(env.CHAT_FREE_DAILY, CHAT_FREE_DEFAULT)),
    price: num(env.CHAT_MSG_POINTS, CHAT_POINTS_DEFAULT),
    siteCap: Math.max(1, num(env.CHAT_SITE_DAILY_CAP, CHAT_SITE_CAP_DEFAULT)),
  };
}

/** 只收 user / assistant 两种角色，裁掉空消息与超长消息；最后一条必须是用户说的 */
function cleanChatMessages(raw) {
  const arr = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const m of arr.slice(-CHAT_MAX_TURNS)) {
    const role = m && m.role === "assistant" ? "assistant" : m && m.role === "user" ? "user" : "";
    /* 对话要保留换行（用户会贴多行文案），所以用 clampText 而不是 clampStr */
    const content = clampText(m && m.content, CHAT_MSG_CHARS);
    if (!role || !content) continue;
    out.push({ role, content });
  }
  if (!out.length) return { error: "先说一句再发送" };
  if (out[out.length - 1].role !== "user") return { error: "最后一条需要是你发的消息" };
  return { list: out };
}

const CHAT_PAGES = [
  ["首页", "/"], ["产品库", "/products/"], ["世界（更新 / 热点 / 开发者）", "/world/"],
  ["活动", "/events/"], ["榜单", "/launches/"], ["提交产品", "/submit/"],
  ["我的产品", "/my-products/"], ["我的活动", "/my-events/"], ["钱包", "/wallet/"],
  ["AI 分析", "/analyze/"], ["对话", "/chat/"], ["赞助位", "/sponsor/"], ["我的赞助", "/sponsor/mine/"],
  ["工具", "/tools/"], ["MCP", "/mcp/"], ["帮助", "/help/"], ["账号", "/account/"],
];

/**
 * 对话里贴了网址就顺手读一遍。
 * ==========================
 *
 * 分析功能并进对话后，「帮我看下我的站点怎么写介绍」这类问题必须能真的看到页面，
 * 否则助理只能凭 URL 猜。复用 /ai/site-brief 的 SSRF 防护与解析（parseTargetUrl +
 * readSite），只取正文片段，不落库、不缓存 —— 对话是即时的，缓存反而会让用户
 * 改完页面再问还看到旧内容。
 *
 * 失败不阻断对话：抓不到就明确告诉模型「读不到」，让它别编。
 */
const CHAT_SITE_TEXT_MAX = 1800;
const CHAT_SITE_TTL_MS = 12000;

function lastUserUrls(messages) {
  const last = [...messages].reverse().find((m) => m.role === "user");
  if (!last) return [];
  const found = String(last.content || "").match(/https?:\/\/[^\s，。；、）)】」"'<>]+/gi) || [];
  return [...new Set(found)].slice(0, 2);
}

async function fetchSiteForChat(urlRaw) {
  const guard = parseTargetUrl(urlRaw);
  if (guard.error) return { url: urlRaw, error: guard.error };
  try {
    const got = await fetchGuarded(guard.url.toString(), {
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; SolHubBot/1.0; +https://solhub.work/chat/)",
        accept: "text/html,application/xhtml+xml",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
      signal: AbortSignal.timeout(CHAT_SITE_TTL_MS),
    });
    if (!got.res) {
      const why = typeof got.error === "string" ? got.error : "抓取失败";
      return { url: guard.url.toString(), error: why };
    }
    const res = got.res;
    if (!res.ok) return { url: guard.url.toString(), error: `HTTP ${res.status}` };
    const ctype = String(res.headers.get("content-type") || "");
    if (ctype && !/html|xml|text\/plain/i.test(ctype)) {
      return { url: guard.url.toString(), error: "不是网页" };
    }
    const html = (await res.text()).slice(0, AI_FETCH_MAX);
    const site = readSite(html, res.url || guard.url.toString());
    return {
      url: res.url || guard.url.toString(),
      title: site.title,
      desc: site.desc,
      headings: site.headings,
      text: String(site.text || "").slice(0, CHAT_SITE_TEXT_MAX),
    };
  } catch (err) {
    const msg = String((err && err.message) || err);
    return { url: guard.url.toString(), error: /timeout|abort/i.test(msg) ? "抓取超时" : "抓取失败" };
  }
}

async function chatSiteContext(messages) {
  const urls = lastUserUrls(messages);
  if (!urls.length) return "";
  const sites = await Promise.all(urls.map(fetchSiteForChat));
  return sites
    .map((s) => {
      if (s.error) return `【${s.url}】读取失败：${s.error}（不要猜这页的内容，直接说明读不到）`;
      return [
        `【${s.url}】`,
        s.title ? `标题：${s.title}` : "",
        s.desc ? `描述：${s.desc}` : "",
        s.headings && s.headings.length ? `小标题：${s.headings.join(" / ")}` : "",
        s.text ? `正文片段：${s.text}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}

/** 用户自己的数据：回答「我的产品怎么改」这类问题时必须具体到名字和数字，不能泛泛而谈 */
async function chatUserContext(env, sid, focusSlug) {
  const pid = await pidOf(env, sid);
  const [community, index, mine, snap, events] = await Promise.all([
    readCommunity(env),
    readProductIndex(env),
    kvGetJSON(env, `user:${sid}`, null, true),
    walletSnapshot(env, sid),
    kvGetJSON(env, EVENTS_KEY, [], true),
  ]);
  const uid = mine ? await ensureUserUid(env, sid, mine) : await resolveAccountUid(env, sid);
  const identity = { type: "email", uid, login: sid, user: { ...(mine || {}), uid, handle: pid || (mine && mine.handle) || "", email: sid } };
  const claimed = mergeProducts(
    await productsOfIdentity(env, community, identity),
    await claimedSlugsForIdentity(env, index, identity, mine),
    index,
  );
  const visible = claimed.filter((p) => p && p.slug);

  const lines = [];
  const name = (mine && (mine.name || mine.handle)) || pid || "";
  lines.push(`账号：${pid ? "@" + pid : sid}${name && name !== pid ? `（${name}）` : ""}`);
  lines.push(`积分余额：${snap.balance}`);
  lines.push(`我的产品（${visible.length} 个）：`);
  visible.slice(0, 8).forEach((p, i) => {
    const cat = categoryLabel(p.category);
    const desc = clampStr(p.shortDescription, 60) || "（没写介绍）";
    lines.push(`${i + 1}) ${p.name}（slug: ${p.slug}）｜${cat}｜${desc}｜${p.hidden ? "已隐藏｜" : ""}${p.websiteUrl || ""}`);
  });
  if (!visible.length) lines.push("（还没有产品。想上架就去 /submit/，前 3 个免费）");

  /* 只带当前关注的那一个的正文，避免把 8 个产品的长描述全塞进上下文 */
  if (focusSlug) {
    let raw = null;
    for (const p of community) {
      if (p && p.slug === focusSlug && await communityProductOwnedBy(env, p, identity)) { raw = p; break; }
    }
    if (raw) {
      lines.push("");
      lines.push(`用户当前选中要聊的产品：${raw.name}（/${"products"}/${raw.slug}/）`);
      lines.push(`简介：${clampStr(raw.shortDescription, 120) || "（空）"}`);
      const long = clampText(raw.longDescription || raw.description || "", 700);
      if (long) lines.push(`详细描述：${long}`);
      if (Array.isArray(raw.tags) && raw.tags.length) lines.push(`标签：${raw.tags.slice(0, 6).join(" / ")}`);
    }
  }

  const now = Date.now();
  const live = (Array.isArray(events) ? events : [])
    .filter((e) => e && e.status === "published" && eventState(e, now) !== "ended")
    .slice(0, 5);
  if (live.length) {
    lines.push("");
    lines.push("站内进行中 / 即将开始的活动：");
    live.forEach((e) => lines.push(`- ${e.title}（${eventState(e, now) === "ongoing" ? "进行中" : "即将开始"}，${String(e.endAt || "").slice(0, 10)} 结束）`));
  }
  return lines.join("\n");
}

function chatSystemPrompt(locale, ctxText, siteText) {
  const en = locale === "en";
  const manual = (CHAT_MANUAL && CHAT_MANUAL[en ? "en" : "zh"]) || "";
  const pages = CHAT_PAGES.map(([label, path]) => `${label} ${path}`).join("｜");
  const siteBlock = siteText
    ? en
      ? ["", "Site content (the URL the user just pasted — already fetched):", siteText]
      : ["", "网站内容（用户刚贴的网址，已读到）：", siteText]
    : [];
  if (en) {
    return [
      "You are the SolHub Assistant, a product-marketing advisor built into SolHub (https://solhub.work) — a curated directory where indie developers list products, post updates and run events.",
      "",
      "You do four things, always concretely:",
      "1. Site questions: listing rules, points and quotas, badges, sponsored slots, events, MCP — follow the site manual below.",
      "2. Site review: when the user pastes a URL you can see the page content (Site content below). Say whether the positioning is clear, what the hero actually says, what is missing, who it is for.",
      "3. Marketing copy: produce ready-to-use text — a one-liner, a product description, posts for X / LinkedIn / Xiaohongshu, alternative titles. If they ask for a few, give three, not advice on how to write them.",
      "4. Product advice: when a user picks one of their products, use their real data to say what to fix first and how.",
      "",
      "Rules:",
      "1. Stay on the topic: how this site works, the user's own products, and how to position and promote them. Off-topic questions get one short line, then steer back.",
      "2. Any statement about site rules (prices, points, quotas, cooldowns, limits) must match the site manual below. If it isn't covered, say so and point to /help/ or email.",
      "3. Answer first, explain after. Keep it short: 2-5 sentences, or a numbered list of at most 3 steps. No pleasantries, no restating the question.",
      "4. When the user should open a page, give the site path (e.g. /submit/, /my-products/, /wallet/, /chat/, /events/).",
      "5. Only use the numbers in the user context. Never invent stats, views or rankings for their products.",
      "6. Never make up page content. If Site content is missing or says it failed, say you could not read the page and ask for a one-line description instead.",
      "7. You can prepare actions for the user to confirm: submitting a product, creating an event, or posting a bounty. Nothing runs until the user clicks confirm in the confirmation card — never say it is already submitted or paid.",
      "",
      "Action block (only when the user clearly asks you to publish/upload/create and the key info is available):",
      "Append exactly one block at the very end of your reply, strict JSON inside the tags, not inside a Markdown code fence:",
      '<solhub_action>{"type":"submit_product","data":{...}}</solhub_action>',
      'For example: <solhub_action>{"type":"create_event","data":{"title":"...","summary":"...","description":"...","category":"meetup","durationDays":7,"tags":["AI"],"audience":"...","submit":true}}</solhub_action>',
      "Keep the visible reply short: say what you prepared and what it costs. If required info is missing (e.g. product URL or bounty budget), ask first — never invent it. Never emit a block for general advice or copywriting.",
      "Supported actions:",
      "1) submit_product — data: name (required), websiteUrl (required, public http/https URL), shortDescription (one-liner, max 120 chars), description (longer intro), category (one slug: ai-chat, ai-agent, ai-create, design-inspiration, design-ui, design-assets, design-motion, design-tool, create-video, create-audio, create-practice, dev-env, dev-code, work-docs, work-write, work-flow, util-net, util-calc, util-social, fun-explore, fun-play, fun-test, personal-site, personal-growth), tags (array, max 8). Cost: first 3 products are free, 200 pts each after that.",
      "2) create_event — data: title (required, 4–80 chars), summary (max 120), description (full details), category (recruit|meetup|workshop|contest|other), durationDays (7|15|30|60; free during cold start), tags (max 6), audience, submit (true = submit for review; default true; false only if the user asks for a draft).",
      "3) create_bounty — data: title (required, 4–60 chars), desc (required, at least 10 chars, what feedback is wanted), unit (100|200|400 pts per accepted reply, default 100), slots (1–5, default 1), productSlug (optional, only one of the user's own product slugs from the user context). Escrow total = unit × slots.",
      "",
      manual,
      "",
      `Site pages: ${pages}`,
      "",
      "User context:",
      ctxText || "(unavailable)",
      ...siteBlock,
    ].join("\n");
  }
  return [
    "你是 SolHub（solhub.work）的「助理」，一个懂产品运营的站内顾问。SolHub 是独立开发者产品目录：收录产品、发更新、办活动。",
    "",
    "你能做四类事，都要做得具体、能落地：",
    "1. 站内答疑：上架规则、积分与额度、徽章、赞助位、活动、MCP —— 以《站内手册》为准。",
    "2. 网站诊断：用户贴了网址，你就能看到页面内容（见下方「网站内容」）。指出定位清不清楚、首屏在说什么、缺了什么、目标用户是谁。",
    "3. 营销内容：直接产出能用的文案 —— 一句话介绍、产品描述、小红书 / X / 即刻的发帖、标题备选。用户说「写几个」就给 3 条，别只讲该怎么做。",
    "4. 产品建议：用户选了自己的产品时，结合他名下的真实数据给下一步建议（先改哪个、怎么改）。",
    "",
    "规则：",
    "1. 只聊本站相关：站内怎么用、用户自己的产品、以及产品该怎么定位和推广。跑题的问题一句话带过，然后把话头拉回来。",
    "2. 凡是涉及站内规则的（收费、积分、额度、冷却时间、时限），必须以下面的《站内手册》为准。手册里没写的，直说没写、建议去 /help/ 或发邮件问，绝对不要编数字。",
    "3. 结论先行，解释在后。默认 2-5 句；要给步骤就控制在 3 步以内。不要客套话，不要把用户的问题复述一遍。",
    "4. 需要用户去某个页面时，直接给站内路径（如 /submit/、/my-products/、/wallet/、/chat/、/events/）。",
    "5. 只用「用户数据」里给出的数字。绝不臆造他的产品数据、浏览量、排名。",
    "6. 绝不编造页面内容。如果「网站内容」缺失或写着读取失败，就说读不到这个页面，请他补一句话介绍。",
    "7. 你可以准备待确认的动作：提交产品上架、创建活动、发布悬赏。用户点确认卡片前不会执行，绝不能声称已经提交或已经扣费。",
    "",
    "动作块（只有用户明确要你帮忙上架/发布/创建，且关键信息足够时才输出；只咨询或要文案时不要输出）：",
    "在回答最后附上且只附上一个动作块；标签内必须是严格合法的 JSON，不要用 Markdown 代码块包起来：",
    '<solhub_action>{"type":"submit_product","data":{...}}</solhub_action>',
    '例如：<solhub_action>{"type":"create_event","data":{"title":"...","summary":"...","description":"...","category":"meetup","durationDays":7,"tags":["AI"],"audience":"...","submit":true}}</solhub_action>',
    "正文保持简短：说明你准备了什么、需要多少积分。缺必填信息（如产品官网、悬赏预算）就先追问，绝不编造。",
    "支持的动作：",
    "1) submit_product：data 字段 name（必填，产品名）、websiteUrl（必填，http/https 公网可访问官网）、shortDescription（一句话介绍 ≤120 字）、description（详细介绍）、category（只能从这些选一个：ai-chat、ai-agent、ai-create、design-inspiration、design-ui、design-assets、design-motion、design-tool、create-video、create-audio、create-practice、dev-env、dev-code、work-docs、work-write、work-flow、util-net、util-calc、util-social、fun-explore、fun-play、fun-test、personal-site、personal-growth）、tags（字符串数组，最多 8 个）。费用：前 3 个产品免费，第 4 个起每个 200 积分。",
    "2) create_event：data 字段 title（必填，4–80 字）、summary（≤120 字）、description（完整活动正文）、category（recruit|meetup|workshop|contest|other）、durationDays（7|15|30|60，冷启动期免费发布）、tags（最多 6 个）、audience（适合人群）、submit（true=提交审核，默认 true；用户说先存草稿才用 false）。",
    "3) create_bounty：data 字段 title（必填，4–60 字）、desc（必填，≥10 字，说清要什么反馈）、unit（每条反馈悬赏 100|200|400 积分，默认 100）、slots（名额 1–5，默认 1）、productSlug（可选，只能填用户自己名下的产品 slug，从用户数据里选，不确定就省略）。托管费用 = unit × slots。",
    "",
    manual,
    "",
    `站内页面：${pages}`,
    "",
    "当前用户：",
    ctxText || "（拿不到）",
    ...siteBlock,
  ].join("\n");
}

/** 流式对话。只看 content 增量，别的字段（role / finish_reason）用不上 */
async function deepseekChatStream(env, messages, maxTokens) {
  const key = String(env.DEEPSEEK_API_KEY || env.deepseek_api_key || "");
  if (!key) return { error: "AI 尚未配置（缺少 DEEPSEEK_API_KEY）" };
  const base = String(env.DEEPSEEK_BASE || "https://api.deepseek.com").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify({
        model: env.DEEPSEEK_MODEL || "deepseek-chat",
        messages,
        temperature: 0.6,
        max_tokens: Math.min(2400, Math.max(400, Number(maxTokens) || 1400)),
        stream: true,
      }),
      signal: AbortSignal.timeout(90000),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => null);
      const msg = (data && data.error && data.error.message) || `模型返回 ${res.status}`;
      return { error: `AI 服务出错：${String(msg).slice(0, 160)}` };
    }
    return { body: res.body };
  } catch (err) {
    const msg = String((err && err.message) || err);
    return { error: /timeout|abort/i.test(msg) ? "AI 响应超时，稍后重试" : "AI 请求失败，稍后重试" };
  }
}

const VCODE_PURPOSES = ["register", "verify", "change", "reset"];const VCODE_TTL = 600;            // 验证码有效期 10 分钟
const VCODE_COOLDOWN = 60;        // 同一邮箱重发冷却（秒）
const VCODE_WINDOW_MAX = 3;       // 同一邮箱 10 分钟内最多发码次数
/* 全站每日 / 累计发码预算 —— 费用的第一道防线。
 *
 * 为什么必须放 KV，不能放 Cache API：
 *   Workers Cache API 是 data center local（官方文档明说数据不跨机房同步），
 *   本项目实测 request.cf.colo 在 LHR / AMS 之间跳变 —— 跨机房计数各算各的。
 *   拿它当限额用等于形同虚设：攻击者把请求分散到多个机房，日额度能被放大几十倍，
 *   直接把阿里云的免费额度烧穿并产生真金白银的账单。
 *   KV 全球收敛，才是权威计数。
 *
 * 阿里云侧的闸门（重要，别再找错地方）：
 *   官方明确「邮件推送无法设置每日发送上限额度」—— 控制台里没有这个选项。
 *   账号级唯一的闸门是「概览页 → 最高信誉等级限制」，1 级 = 500 封/天，这是地板。
 *   免费额度规则：每个主账户共 2000 封，每天最多免费发 200 封；超出按 ¥2/千 计费
 *   （一封验证码 ¥0.002）。所以真正让账单恒为 0 的是 Worker 侧的这两个数。
 */
const VCODE_DAILY_BUDGET = 150;     // 单日发码上限（留 25% 余量给 200 封/天免费额度）
const VCODE_TOTAL_BUDGET = 1800;    // 累计发码上限（留 10% 余量给 2000 封总免费额度）

/** 额度可被环境变量覆盖（联调时调小便于验证阈值；不设则用上面的默认值） */
function dailyBudget(env) { return Number(env.DM_DAILY_BUDGET) || VCODE_DAILY_BUDGET; }
function totalBudget(env) { return Number(env.DM_TOTAL_BUDGET) || VCODE_TOTAL_BUDGET; }

/**
 * RFC3986 百分号编码。
 * 规则与阿里云官方 SDK（@alicloud/openapi-core）的 encode() 完全一致：
 * encodeURIComponent 之后再把 ! ' ( ) * 补编码（~ 保持原样）。
 * 必须与服务端一致，否则签名会返回 SignatureDoesNotMatch。
 */
function percentEncode(str) {
  return encodeURIComponent(String(str == null ? "" : str))
    .replace(/!/g, "%21")
    .replace(/'/g, "%27")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/\*/g, "%2A");
}

/**
 * 阿里云 RPC 风格签名（HMAC-SHA1）。
 * 密钥 = AccessKeySecret + "&"，StringToSign = METHOD&%2F&percentEncode(规范化查询串)。
 */
async function aliyunSignature(params, secret) {
  const names = Object.keys(params).filter((k) => k !== "Signature").sort();
  const canonical = names.map((k) => `${percentEncode(k)}=${percentEncode(params[k])}`).join("&");
  const stringToSign = `POST&${percentEncode("/")}&${percentEncode(canonical)}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`${secret}&`),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(stringToSign));
  let bin = "";
  const bytes = new Uint8Array(sig);
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * 阿里云配额 / 限流类错误判定。
 * 命中后要做两件事：给用户友好提示，以及在 Worker 侧熔断（当天不再白跑阿里云）。
 * 签名 / 鉴权类错误要排除掉 —— 那是配置问题，不是额度问题，熔断只会掩盖它。
 */
function isQuotaError(code, message) {
  const s = `${code || ""} ${message || ""}`.toLowerCase();
  if (/invalidaccesskey|signaturedoesnotmatch|unauthorized|forbidden|nosuch|notfound|invalidaccount/.test(s)) return false;
  return /quota|limitexceeded|dailylimit|accountlimit|exceed|throttl|overload|toomany/.test(s);
}

/**
 * 通过阿里云 DirectMail 发送单封邮件（SingleSendMail）。
 * 失败时返回 { ok:false, error }，不会抛异常。
 */
async function sendMail(env, opts) {
  const akId = env.DM_ACCESS_KEY_ID;
  const akSecret = env.DM_ACCESS_KEY_SECRET;
  const sender = env.DM_SENDER;
  if (!akId || !akSecret || !sender) {
    return { ok: false, error: "邮件服务尚未配置，暂无法发送验证码" };
  }
  /* 干跑模式：不真正调用阿里云，但把后面的校验流程全部跑完 */
  if (env.DM_DRY_RUN === "1") return { ok: true, dryRun: true };

  const params = {
    AccessKeyId: akId,
    Action: "SingleSendMail",
    AccountName: sender,
    AddressType: "1",
    ReplyToAddress: "true",
    Subject: opts.subject,
    ToAddress: opts.to,
    HtmlBody: opts.html,
    TextBody: opts.text || "",
    FromAlias: env.DM_FROM_ALIAS || "SolHub",
    ClickTrace: "0",
    Format: "JSON",
    RegionId: env.DM_REGION_ID || "cn-hangzhou",
    SignatureMethod: "HMAC-SHA1",
    SignatureNonce: crypto.randomUUID(),
    SignatureVersion: "1.0",
    Timestamp: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    Version: "2015-11-23",
  };
  if (env.DM_TAG) params.TagName = env.DM_TAG;

  try {
    const signature = await aliyunSignature(params, akSecret);
    const body =
      Object.keys(params).map((k) => `${percentEncode(k)}=${percentEncode(params[k])}`).join("&") +
      `&Signature=${percentEncode(signature)}`;
    const res = await fetch("https://dm.aliyuncs.com/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { /* 非 JSON 响应 */ }
    if (!res.ok || data.Code) {
      const code = data.Code || `HTTP${res.status}`;
      const msg = data.Message || data.RequestId || text.slice(0, 200);
      /* 配额类错误（免费额度用尽 / 日额度触顶）：置位熔断，避免反复去撞阿里云。
         注意：阿里云控制台没有「每日发送量上限」这个设置，账号级唯一的闸门是
         「概览页 → 最高信誉等级限制」（1 级 = 500 封/天）。Worker 侧的每日/累计配额
         才是费用的主防线，这里只是别把错误码甩给用户看。 */
      if (isQuotaError(code, msg)) {
        try {
          await env.PROFILES.put("vcode:fuse", JSON.stringify({ until: Date.now() + 3600 * 1000, code }), {
            expirationTtl: 7200,
          });
        } catch { /* 忽略 */ }
        return { ok: false, quota: true, error: "验证码服务暂时受限，请稍后再试", detail: msg };
      }
      return { ok: false, error: `邮件发送失败（${code}）`, detail: msg };
    }
    return { ok: true, requestId: data.RequestId || "" };
  } catch (e) {
    return { ok: false, error: "邮件发送失败：网络异常，请稍后重试" };
  }
}

/** 验证码邮件正文（HTML + 纯文本双份，兼容各家客户端） */
function verificationMailHtml(code, purposeText, siteName) {
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1a1a1a">
  <img src="${SITE_BASE}/solhub-mark.png?v=3" width="44" height="44" alt="SolHub" style="display:block;width:44px;height:44px;border-radius:10px;margin:0 0 14px;border:0">
  <h2 style="margin:0 0 16px;font-size:20px">${siteName} 邮箱验证码</h2>
  <p style="margin:0 0 16px;line-height:1.7;color:#444">${purposeText}</p>
  <div style="margin:24px 0;padding:18px 20px;background:#f6f7f9;border-radius:10px;text-align:center">
    <span style="font-size:32px;font-weight:700;letter-spacing:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${code}</span>
  </div>
  <p style="margin:0 0 8px;line-height:1.7;color:#666;font-size:13px">验证码 <strong>10 分钟</strong>内有效，仅可使用一次。若非本人操作，请忽略本邮件。</p>
  <p style="margin:0 0 8px;line-height:1.7;color:#999;font-size:12px">${siteName} 会用这个邮箱给你发送验证码、账户安全通知，以及可随时回复退订的活动通知。</p>
  <p style="margin:0;padding-top:12px;border-top:1px solid #eee;line-height:1.7;color:#999;font-size:12px">想法，在这里长成果实。 · 独立产品的果园</p>
</div>`;
}

/** 生成 6 位数字验证码（密码学随机） */
function newVerifyCode() {
  const buf = crypto.getRandomValues(new Uint32Array(1))[0];
  return String(buf % 1000000).padStart(6, "0");
}

/**
 * 验证码的存储结构 —— 「码即键」。
 *
 *   vcode:<用途>:<邮箱>:<验证码>   一枚验证码一个键，TTL 10 分钟
 *   vcode:meta:<用途>:<邮箱>       { w 最近发码时间, s 窗口内次数, n 错误次数, l 锁定到 }
 *
 * 为什么不用「固定键存当前码」：
 *   Cloudflare KV 是最终一致的，写完立刻读可能读到旧值。
 *   如果把码存在固定键里，后一次发码会覆盖前一次，
 *   而覆盖是否发生取决于读没读到旧值 —— 结果就是
 *   「用户收到两封邮件，只有其中一封的码能用，注册直接失败」。
 *   实测中这个故障反复出现（连续两次联调结果不一致）。
 *
 * 把验证码本身放进键名之后：
 *   1. 多枚码天然并存、互不覆盖，用户手上任何一封邮件里的码都还有效；
 *   2. 校验 = 按输入的码精确 get，命中即通过，不需要任何读-改-写；
 *   3. 唯一性由 KV 保证（同一个码发两次也只是覆盖同一个键，值相同）。
 */
function vcodeKey(purpose, email, code) {
  return `vcode:${purpose}:${email}:${code}`;
}
function vcodeMetaKey(purpose, email) {
  return `vcode:meta:${purpose}:${email}`;
}

/**
 * 猜错次数与锁定（存在 meta 键里，和冷却/窗口计数合并，省 KV 写）。
 *
 * 为什么不能用 Cache API 计数：
 *   Cache 是 data center local，跨机房各算各的。实测连续猜错的提示在
 *   4,4,3,2,3,2,1,1 之间乱跳 —— 计数根本不单调，锁定永远不触发。
 *
 * 为什么锁定要单独用「置位时间 l」而不是直接看计数 n：
 *   KV 是最终一致，读-改-写会把更大的计数覆盖成更小的（偶发）。
 *   而 l 一旦置上就持续写回（后续猜错时保留原值），只在「发新码」时清零，
 *   所以锁定状态是稳定的，不会被回退抹掉。
 *
 * 安全边界不在这里 —— 在于「每次猜错都消耗 1 次 KV 写」：
 *   KV 免费版每天 1000 次写，等于把全站每天的猜码次数钉死在 1000 次，
 *   6 位码的命中率只有 0.1%/天。这道闸跟缓存无关，谁都绕不过。
 */
const VCODE_LOCK_AT = 3;        // 猜错达到该次数即锁定

async function takeVCode(env, purpose, email, input) {
  const code = String(input || "").trim();
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "验证码不正确" };
  const metaKey = vcodeMetaKey(purpose, email);
  const meta = (await kvGetJSON(env, metaKey, null, true)) || {};
  const now = Date.now();
  /* 已锁定：只挡「继续猜码」，发码不受影响（发码是用户唯一的自救手段） */
  if (meta.l && now - meta.l < VCODE_TTL * 1000) {
    return { ok: false, error: "验证码尝试次数过多，请重新获取验证码" };
  }
  /* 码即键：按输入的码精确查找，命中即通过。
     必须实时读：验证码是刚写进去的，走边缘缓存会读到「不存在」，
     表现为「刚收到的码立刻输却提示不正确」。 */
  const key = vcodeKey(purpose, email, code);
  if (!(await env.PROFILES.get(key, { cacheTtl: 30 }))) {
    const n = (meta.n || 0) + 1;
    const l = meta.l || (n >= VCODE_LOCK_AT ? now : 0);
    await env.PROFILES.put(metaKey, JSON.stringify({ ...meta, n, l }), { expirationTtl: VCODE_TTL });
    return { ok: false, error: "验证码不正确" };
  }
  /* 命中：立即作废这一枚码（一次性使用） */
  await env.PROFILES.delete(key);
  return { ok: true };
}

/**
 * 跟随 alias 链，找出该邮箱当前对应的有效账号邮箱。
 * 用户改过邮箱后，旧邮箱记录会被删除，这里通过 alias:<old> → <new> 找回。
 * 返回空串表示这个邮箱既不是现有账号，也不是任何账号的旧地址。
 */
async function resolveCurrentEmail(env, email) {
  const start = String(email || "").trim().toLowerCase();
  if (!start) return "";
  if (memoResolveEmail.has(start)) return memoResolveEmail.get(start);
  const pending = (async () => {
    let cur = start;
    const seen = new Set();
    let result = "";
    for (let i = 0; i < 8; i++) {
      if (!cur || seen.has(cur)) break;
      seen.add(cur);
      /* alias 优先于 user：即使历史上旧邮箱曾被重新注册，也不能覆盖原账号迁移链。 */
      const alias = await env.PROFILES.get(`alias:${cur}`, { cacheTtl: 30 });
      if (alias) {
        cur = String(alias).trim().toLowerCase();
        continue;
      }
      if (await env.PROFILES.get(`user:${cur}`, { cacheTtl: 30 })) result = cur;
      break;
    }
    return result;
  })();
  memoResolveEmail.set(start, pending);
  try {
    const result = await pending;
    if (result) memoResolveEmail.set(result, Promise.resolve(result));
    return result;
  } catch (err) {
    memoResolveEmail.delete(start);
    throw err;
  }
}

/** 用途 → 邮件里的一句话说明 */
function vcodePurposeText(purpose) {
  if (purpose === "register") return "欢迎加入 SolHub-初创玩家，请输入下面的验证码完成注册。";
  if (purpose === "verify") return "请输入下面的验证码确认你的邮箱归属。";
  if (purpose === "change") return "请输入下面的验证码以确认新邮箱归属，验证通过后邮箱才会切换。";
  return "请输入下面的验证码以重置你的 SolHub 密码。";
}

/**
 * 是否为联调请求：仅当 DM_DRY_RUN=1 且请求头带正确的联调密钥时成立。
 * 生产环境不设 DM_DRY_RUN，因此这条路径不存在；联调时可绕过「同 IP 限流」，
 * 免得调试过程中的计数把后续验证全部挡在门外。
 */
function isDevRequest(request, env) {
  return env.DM_DRY_RUN === "1" && !!env.DM_DEV_KEY && request.headers.get("X-Dev-Key") === env.DM_DEV_KEY;
}

/**
 * 占用一次发码配额（账务 DO 原子计数，跨机房强一致）。
 * 先占后发：并发下不会超发。发信失败时用 releaseVCodeQuota 退回。
 * 调用方必须先完成冷却/窗口/IP 校验，避免被拒绝的匿名请求空耗全站额度。
 */
async function claimVCodeQuota(env) {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const result = await billingCall(env, "vcodeClaim", {
      day: today,
      dailyBudget: dailyBudget(env),
      totalBudget: totalBudget(env),
    });
    return { ok: true, day: today, dayUsed: result.day, total: result.total };
  } catch (error) {
    if (error instanceof BillingRequestError && /^VCODE_(DAILY|TOTAL)_LIMIT$/.test(error.code)) {
      return { ok: false, status: 429, error: error.message };
    }
    return { ok: false, status: 503, error: "验证码服务暂时不可用，请稍后重试" };
  }
}

/** 退回一次配额（发信失败时调用，避免临时故障白白吃掉当天额度） */
async function releaseVCodeQuota(env, day) {
  try {
    await billingCall(env, "vcodeRelease", { day: day || new Date().toISOString().slice(0, 10) });
  } catch { /* 退回失败不阻塞错误响应，等待人工对账 */ }
}

/**
 * 下发一枚验证码：多重限流 → 写 KV → 发信 → 记账。
 *
 * 关键设计（都是踩过坑之后定下来的）：
 *  1. 每枚验证码单独占一个 KV 键（键里带码），多枚码互不覆盖，
 *     用户手上任何一封邮件里的码都还能用 —— 见 vcodeKey 的注释。
 *  2. 冷却 / 窗口次数记在 meta 键里。KV 最终一致会让这几个计数偶尔失效，
 *     但失效的后果只是「多发一封邮件」，而不是「用户的码被作废」，这是可接受的降级。
 *  3. 每日 / 累计配额放 KV（见 VCODE_DAILY_BUDGET 的注释），
 *     这才是费用的第一道防线；阿里云侧只有「最高信誉等级限制」这道 500 封/天的地板。
 *  4. 每发一封验证码消耗 3 次 KV 写（码键 + meta 键 + 配额键）。
 *     按每日 150 封的上限算 = 450 次写，加上其它业务写会逼近免费版 1000 次/天的上限，
 *     所以流量上来后应把验证码与配额迁到 Durable Objects（强一致 + 原子计数）。
 * 返回 { status, body }，由调用方直接 json() 输出。
 */
async function issueCode(request, env, purpose, target) {
  const devMode = isDevRequest(request, env);
  const now = Date.now();
  const metaKey = vcodeMetaKey(purpose, target);

  /* 1) 熔断标记：阿里云返回配额类错误后置位，当天不再白跑 */
  const fuse = await kvGetJSON(env, "vcode:fuse", null, true);
  if (!devMode && fuse && fuse.until && fuse.until > now) {
    return { status: 429, body: { error: "今日验证码发送额度已用尽，请明天再试" } };
  }

  /* 2) 元数据：冷却 / 窗口次数（实时读：冷却窗口要能立刻生效）
        必须在占用配额之前校验，否则匿名重复请求会只消耗配额却不发信。 */
  const meta = (await kvGetJSON(env, metaKey, null, true)) || {};
  if (meta.w && now - meta.w < VCODE_COOLDOWN * 1000) {
    return { status: 429, body: { error: `请 ${retryAfterSec(meta.w, VCODE_COOLDOWN)} 秒后再获取验证码` } };
  }
  if ((meta.s || 0) >= VCODE_WINDOW_MAX) {
    return { status: 429, body: { error: `同一邮箱 10 分钟内最多获取 ${VCODE_WINDOW_MAX} 次验证码，请 ${retryAfterSec(meta.w || now, VCODE_TTL)} 秒后再试` } };
  }

  /* 3) 同一 IP 每小时最多 10 次（Cache：机房内粗粒度兜底，跨机房不共享，仅作辅助） */
  const ipKey = `vcode:ip:${clientIp(request).replace(/[^a-zA-Z0-9.:_-]/g, "")}`;
  const ip = await rateLimitPeek(ipKey);
  if (!devMode && ip.count >= 10) {
    return { status: 429, body: { error: `发码过于频繁，请 ${retryAfterSec(ip.startedAt, 3600)} 秒后再试` } };
  }

  /* 4) 全站每日 / 累计配额（DO 原子计数，全球强一致）
        阿里云侧没有「每日发送量上限」可设，账号级地板是 500 封/天，
        所以费用能不能压到 0 取决于这两个数。
        注意：配额在干跑模式下同样生效 —— 联调时可用 DM_DAILY_BUDGET 调小来验证阈值。 */
  const claim = await claimVCodeQuota(env);
  if (!claim.ok) {
    return { status: claim.status || 429, body: { error: claim.error } };
  }

  /* 5) 落码：一枚码一个键，天然并存、互不覆盖 */
  const code = newVerifyCode();
  await env.PROFILES.put(vcodeKey(purpose, target, code), JSON.stringify({ t: now }), {
    expirationTtl: VCODE_TTL,
  });

  const sent = await sendMail(env, {
    to: target,
    subject: `【SolHub】邮箱验证码 ${code}`,
    html: verificationMailHtml(code, vcodePurposeText(purpose), "SolHub-初创玩家"),
    text: `你的 SolHub 验证码是 ${code}，10 分钟内有效，仅可使用一次。${vcodePurposeText(purpose)}`,
  });
  if (!sent.ok) {
    /* 发信失败：撤掉这枚码 + 退回配额，让用户可以立即重试 */
    await env.PROFILES.delete(vcodeKey(purpose, target, code));
    await releaseVCodeQuota(env, claim.day);
    if (sent.quota) {
      return { status: 429, body: { error: "验证码服务暂时受限，请稍后再试" } };
    }
    return { status: 502, body: { error: sent.error } };
  }
  /* 6) 发信成功后才记录冷却与窗口次数：失败时不锁用户，也避免无效占用窗口 */
  try {
    await env.PROFILES.put(metaKey, JSON.stringify({
      w: now,
      s: (meta.s || 0) + 1,
      n: 0,
      l: 0,
    }), { expirationTtl: VCODE_TTL });
  } catch { /* 冷却元数据写失败不影响已发出的验证码 */ }
  await rateLimitHit(ipKey, 3600);
  /* 干跑模式：只有在同时提供正确的联调密钥时才回传验证码。
     生产环境不设 DM_DRY_RUN，因此这条路径根本不存在。 */
  return { status: 200, body: { ok: true, sent: true, cooldown: VCODE_COOLDOWN, ...(devMode ? { devCode: code } : {}) } };
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ---------------- 活动（官方发布 + 用户投稿审核） ----------------
   存储继续用 KV，不新建 PG 表：活动量级小（上限 200 场），
   和 ads / wallet 一样「一条索引 + 若干明细」，读列表只碰索引。
     events:v1        全部活动的索引（不含正文与报名，列表页只读这一条）
     event:<id>       单场活动完整内容
     eventreg:<id>    该场报名记录（邮箱仅主办方与管理员可见）
   名额不单独存计数器：批准人数由报名列表现算，避免两处数字打架；
   索引里的 used / regCount 只是列表展示用的缓存，写报名时同步。
   体验版 KV 最终一致约 30s，所以报名成功后前端本地更新，不立刻回读。 */
const EVENTS_KEY = "events:v1";
const EVENTS_MAX = 200;
const EVENT_CATEGORIES = ["recruit", "meetup", "workshop", "contest", "other"];
/* 活动时长与价格：用户不能自定义起止日期，只能选这四档。
   时间从「审核通过」那一刻起算，避免排队审核把 7 天的活动吃掉一半。 */
/* 冷启动期活动发布免费：仍保留时长档位与后续恢复收费的入口 */
const EVENT_DURATIONS = { 7: 0, 15: 0, 30: 0, 60: 0 };
const eventKey = (id) => `event:${id}`;
const eventRegsKey = (id) => `eventreg:${id}`;

/** 展示状态由时间推算，不靠定时任务改库：published 之外直接返回自身状态 */
function eventState(e, now = Date.now()) {
  if (!e) return "draft";
  if (e.status !== "published") return e.status;
  const start = Date.parse(e.startAt || "") || 0;
  const end = Date.parse(e.endAt || "") || 0;
  if (now < start) return "upcoming";
  if (now <= end) return "ongoing";
  return "ended";
}

function eventSignupOpen(e, now = Date.now()) {
  if (!e || e.status !== "published") return false;
  const end = Date.parse(e.endAt || "") || 0;
  const dl = Date.parse(e.signupDeadline || e.endAt || "") || 0;
  return now <= end && now <= dl;
}

function eventSlug(title, id) {
  const base = String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "event"}-${String(id).slice(-6)}`;
}

/** 索引条目：字段固定，避免把正文/报名塞进列表 */
function eventIndexEntry(e) {
  return {
    id: e.id,
    slug: e.slug,
    title: e.title,
    summary: e.summary,
    cover: e.cover,
    category: e.category,
    tags: e.tags || [],
    ownerType: e.ownerType,
    ownerHandle: e.ownerHandle,
    ownerName: e.ownerName,
    location: e.location || "",
    startAt: e.startAt,
    endAt: e.endAt,
    signupDeadline: e.signupDeadline,
    capacity: e.capacity,
    registrationMode: e.registrationMode,
    durationDays: e.durationDays,
    price: e.price,
    status: e.status,
    reviewStatus: e.reviewStatus,
    featured: e.featured,
    used: e.used || 0,
    regCount: e.regCount || 0,
    createdAt: e.createdAt,
  };
}

function eventIso(v) {
  const t = Date.parse(String(v || ""));
  return Number.isFinite(t) ? new Date(t).toISOString() : "";
}

/** 校验活动输入；返回错误文案，通过返回 "" */
function eventInputError(body) {
  const title = String(body.title || "").trim();
  if (title.length < 4 || title.length > 80) return "标题需要 4–80 个字";
  const summary = String(body.summary || "").trim();
  if (summary.length > 120) return "一句话简介不能超过 120 个字";
  if (String(body.description || "").length > 8000) return "正文不能超过 8000 个字";
  const days = Number(body.durationDays);
  if (!(days in EVENT_DURATIONS)) return "请选择活动时长（7 / 15 / 30 / 60 天）";
  const cat = String(body.category || "other");
  if (!EVENT_CATEGORIES.includes(cat)) return "分类不合法";
  const cap = Number(body.capacity);
  if (body.capacity !== "" && body.capacity != null && (!Number.isFinite(cap) || cap < 0 || cap > 10000)) return "名额需要是 0–10000 的整数";
  const mode = String(body.registrationMode || "open");
  if (!["open", "approval"].includes(mode)) return "报名方式不合法";
  const cover = String(body.cover || "").trim();
  if (cover && !/^https?:\/\//i.test(cover)) return "封面图地址不合法";
  if (cover.length > 500) return "封面图地址过长";
  return "";
}

/** 报名表单字段：发起者可自定义 1–8 项，key 用于报名记录取值，必须稳定 */
const EVENT_FIELD_TYPES = ["text", "textarea", "url", "email", "tel", "number", "product"];
function cleanFormFields(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, 8)
    .map((f, i) => {
      const rawKey = String((f && f.key) || "");
      const key = /^[a-z0-9]{2,12}$/.test(rawKey) ? rawKey : `f${Date.now().toString(36).slice(-4)}${i}`;
      return {
        key,
        label: String((f && f.label) || "").trim().slice(0, 40),
        type: EVENT_FIELD_TYPES.includes(f && f.type) ? f.type : "text",
        required: !!(f && f.required),
        placeholder: String((f && f.placeholder) || "").trim().slice(0, 60),
      };
    })
    .filter((f) => f.label)
    .slice(0, 8);
}

async function eventIndexUpdate(env, id, patch) {
  const all = (await kvGetJSON(env, EVENTS_KEY, [])) || [];
  const next = all.map((e) => (e && e.id === id ? { ...e, ...patch } : e));
  await kvPutJSON(env, EVENTS_KEY, next);
  return next;
}

async function findEvent(env, idOrSlug) {
  const all = (await kvGetJSON(env, EVENTS_KEY, [])) || [];
  const hit = all.find((e) => e && (e.id === idOrSlug || e.slug === idOrSlug));
  if (!hit) return null;
  const full = await kvGetJSON(env, eventKey(hit.id), null, true);
  return full || hit;
}

/**
 * 活动归属判定：这个活动是不是这个人创办的。
 *
 * 2026-12-08 那版创建逻辑只写了 ownerHandle、没写 owner，
 * 用 owner === sid 判断会让作者本人在「我的活动」里看不到自己发起的活动，
 * 也改不了、看不了报名名单。所以这里同时认两种写法。
 */
async function isEventOwner(env, ev, identity) {
  if (!ev || !identity) return false;
  if (identityUid(identity)) {
    return recordOwnedBy(env, ev, identity, ["ownerUid"], ["owner", "ownerHandle"]);
  }
  const sid = identity.login;
  if (ev.owner && ev.owner === sid) return true;
  if (!ev.ownerHandle) return false;
  const self = await kvGetJSON(env, `user:${sid}`, null, true);
  const myHandle = (self && self.handle) || (identity.user && identity.user.handle) || handleFromEmail(sid);
  return ev.ownerHandle === myHandle;
}

/** 目录里的图标是 /icons/x.png 这种相对路径，广告卡要绝对地址才能在任意页面显示 */
function absIcon(icon) {
  const v = String(icon || "").trim();
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  return SITE_BASE + (v.startsWith("/") ? v : `/${v}`);
}

/** 取用户展示信息快照（昵称/头像/认证）；login 为公开标识 PID，不含邮箱 */
async function displayOf(env, identity) {
  if (identity.type === "email") {
    const u = identity.user;
    return {
      login: u.handle || handleFromEmail(u.email),
      name: u.displayName || (u.handle || handleFromEmail(u.email)),
      avatar: u.avatar || "",
      verified: !!u.verified,
    };
  }
  const profile = await kvGetJSON(env, `profile:${identity.login}`, {});
  return {
    login: identity.login,
    name: profile.displayName || identity.login,
    avatar: identity.avatar_url || profile.avatar || "",
    verified: !!profile.verified,
  };
}

/** 兼容旧调用：按公开标识取作者快照 */
async function authorOf(env, pidOrSid) {
  return publicUser(env, pidOrSid);
}

/* ---------------- 封禁（独立键，便于信息流快速过滤） ---------------- */

/** 取封禁记录（未封禁返回 null） */
async function banOf(env, login) {
  if (!login) return null;
  const raw = await env.PROFILES.get(`ban:${login}`);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return { bannedAt: "", reason: "" }; }
}

async function isBanned(env, login) {
  return !!(await banOf(env, login));
}

/** 写操作前的拦截：被封禁的账号不能关注、提交产品、认领作品 */
async function blockedIfBanned(request, env, login) {
  const ban = await banOf(env, login);
  if (!ban) return null;
  return json(request, { error: ban.reason ? `账号已被封禁：${ban.reason}` : "账号已被封禁" }, 403);
}

/** 读取仓库里的社区产品数据（只读，失败返回空数组，不阻塞页面）。 */
/**
 * 社区产品/官方目录的缓存键。
 *
 * 设计要点：目录数据（社区提交 + 官方目录索引）在每次提交/改动后写入 KV，
 * 读取一律「KV 优先」。只有在 KV 还没灌过数据的情况下才回退到 GitHub 仓库文件
 * （需要 GITHUB_PAT），拿到后立刻写回 KV 缓存。
 * 这样即使 GITHUB_PAT 失效 / 过期 / 未配置，个人主页与「我的收录」依旧可用。
 */
const KV_COMMUNITY = "catalog:community:v1";
const KV_INDEX = "catalog:index:v1";

/** 从 GitHub 仓库读取一个 JSON 文件（内部工具，失败返回 null）。 */
async function githubJSON(env, path) {
  if (!env.GITHUB_PAT) return null;
  try {
    const res = await fetch(`${API}/repos/${REPO}/contents/${path}?ref=main`, {
      headers: { Authorization: `Bearer ${env.GITHUB_PAT}`, "User-Agent": "SolHub" },
    });
    const data = await res.json();
    if (!data.content) return null;
    return JSON.parse(decodeURIComponent(escape(atob(data.content.replace(/\n/g, "")))));
  } catch {
    return null;
  }
}

/** 读取社区提交的产品：KV 优先，其次仓库文件（并写回 KV 缓存）。 */
async function readCommunity(env) {
  const cached = await kvGetJSON(env, KV_COMMUNITY, null);
  if (cached) return cached;
  const fromRepo = await githubJSON(env, "src/data/community.json");
  if (fromRepo) {
    /* 回写缓存只是加速下一次读取：KV 写入额度打满时不能因此让读接口 503 */
    try { await kvPutJSON(env, KV_COMMUNITY, fromRepo); } catch { /* 忽略 */ }
  }
  return fromRepo || [];
}

/** 读取官方目录索引（构建时由 products.ts 生成）：KV 优先，其次仓库文件。 */
async function readProductIndex(env) {
  const cached = await kvGetJSON(env, KV_INDEX, null);
  if (cached) return cached;
  const fromRepo = await githubJSON(env, "src/data/product-index.json");
  if (fromRepo) {
    try { await kvPutJSON(env, KV_INDEX, fromRepo); } catch { /* 同 readCommunity：缓存失败不影响读取 */ }
  }
  return fromRepo || [];
}

/** 把仓库里的社区数据推回 GitHub（尽力而为：无 PAT 或失败都不抛错）。 */
/**
 * 把社区数据写回仓库，并带上失败原因。
 * 静态站的产品列表是构建期从 src/data/community.json 烘进去的，仓库没写成功
 * 就等于「用户在站内删了，产品页还在」——所以这里必须能说清为什么失败。
 */
async function pushCommunityToRepo(env, community, message) {
  if (!env.GITHUB_PAT) return { ok: false, error: "未配置 GITHUB_PAT" };
  try {
    const cur = await fetch(`${API}/repos/${REPO}/contents/src/data/community.json?ref=main`, {
      headers: { Authorization: `Bearer ${env.GITHUB_PAT}`, "User-Agent": "SolHub" },
    });
    if (cur.status === 401) return { ok: false, error: "GITHUB_PAT 无效或已过期（401）" };
    if (cur.status === 403) return { ok: false, error: "GITHUB_PAT 权限不足（403）" };
    if (!cur.ok) return { ok: false, error: `读取仓库文件失败（${cur.status}）` };
    const curData = await cur.json();
    if (!curData.sha) return { ok: false, error: "仓库文件缺少 sha" };
    const content = btoa(unescape(encodeURIComponent(JSON.stringify(community, null, 2))));
    const writeRes = await fetch(`${API}/repos/${REPO}/contents/src/data/community.json`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${env.GITHUB_PAT}`, "User-Agent": "SolHub", "Content-Type": "application/json" },
      body: JSON.stringify({ message, content, sha: curData.sha }),
    });
    const writeData = await writeRes.json().catch(() => ({}));
    if (!writeData.commit) {
      return { ok: false, error: writeData.message || `写入仓库失败（${writeRes.status}）` };
    }
    return { ok: true, commit: String(writeData.commit.sha || "").slice(0, 7) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function syncCommunityToRepo(env, community, message) {
  return (await pushCommunityToRepo(env, community, message)).ok;
}

/** 只读探测：用 GITHUB_PAT 能不能读到仓库的 community.json（运维自检用） */
async function probeCommunityRepo(env) {
  if (!env.GITHUB_PAT) return { ok: false, error: "未配置 GITHUB_PAT" };
  try {
    const res = await fetch(`${API}/repos/${REPO}/contents/src/data/community.json?ref=main`, {
      headers: { Authorization: `Bearer ${env.GITHUB_PAT}`, "User-Agent": "SolHub" },
    });
    if (!res.ok) return { ok: false, status: res.status, error: `读取仓库文件失败（${res.status}）` };
    const data = await res.json();
    if (!data.content) return { ok: false, error: "仓库文件没有内容" };
    const arr = JSON.parse(decodeURIComponent(escape(atob(data.content.replace(/\n/g, "")))));
    return {
      ok: true,
      count: Array.isArray(arr) ? arr.length : 0,
      slugs: (Array.isArray(arr) ? arr : []).map((p) => p && p.slug).filter(Boolean),
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** 把产品裁成卡片需要的字段。 */
function toCard(p) {
  return {
    slug: p.slug,
    name: p.name,
    shortDescription: p.shortDescription || "",
    icon: p.icon || "",
    websiteUrl: p.websiteUrl || "",
    category: p.category || "other",
    tags: Array.isArray(p.tags) ? p.tags.slice(0, 6) : [],
    verificationStatus: p.verificationStatus || "pending",
    publishedAt: p.publishedAt || "",
    makerType: p.makerType || "",
    submittedBy: p.submittedBy || "",
    /* 隐藏开关只对本人可见：/my-products 用来显示状态并切换；
       公开接口（/community、/world）会各自过滤掉 hidden 项。 */
    hidden: !!p.hidden,
  };
}

/** 产品目录统一分类口径（与前端 src/lib/catalog.ts 一致）。company 为历史大厂/编辑部精选产品，已全部下架，不再对外返回。 */
const CATALOG_COMPANY_OVERRIDES = new Set(["gamma", "wispr-flow"]);
const CATALOG_OFFICIAL_OVERRIDES = new Set(["solhub-mxbh9cwm"]);
function catalogKind(p) {
  const slug = String((p && p.slug) || "").toLowerCase();
  if (CATALOG_OFFICIAL_OVERRIDES.has(slug) || (p && p.name === "SolHub" && p.submittedBy === "solyoung")) {
    return "official";
  }
  if (CATALOG_COMPANY_OVERRIDES.has(slug) || (p && p.makerType === "company")) return "company";
  return "indie";
}

/** 对外可见的产品：作者未隐藏，且不是已下架的大厂/编辑部精选产品。 */
function isListedProduct(p) {
  return !!p && !!p.slug && !p.hidden && catalogKind(p) !== "company";
}

/** 从社区数据里挑出某人提交的产品，裁成卡片需要的字段。
    编辑部账号只统计独立产品，不把大厂产品算进编辑部收录数。 */
function productsOf(community, login) {
  return community
    .filter((p) => p.submittedBy === login && (login !== "solhub_editor" || catalogKind(p) === "indie"))
    .map(toCard);
}

/**
 * 用户的产品 = 社区提交的（submittedBy）+ 认领的（user.productSlugs，来自官方目录）。
 * 按 slug 去重，认领顺序优先。
 */
function mergeProducts(communityProducts, claimedSlugs, index) {
  const out = [];
  const seen = new Set();
  const push = (p) => {
    if (!p || !p.slug || seen.has(p.slug)) return;
    seen.add(p.slug);
    out.push(p);
  };
  /* 归属优先：community 里本人提交的产品先入列，认领项不再压过它。
     这样「我的产品」里自己的产品始终 claimed=false，能编辑 / 删除 / 隐藏。 */
  for (const p of communityProducts) push({ ...p, claimed: false });
  for (const slug of claimedSlugs) {
    const hit = index.find((p) => p.slug === slug);
    if (hit) push({ ...toCard(hit), claimed: true });
  }
  return out;
}

/**
 * 托管工具 → 主页作品卡。
 * 上传即上线，所以也计入「作品」：href 是站内链接（前端按 locale 本地化），
 * 不走 ensureHttps；网站类作品的 websiteUrl 仍是外链。
 */
function hostedCard(t, imgBase) {
  const href = `/tools/?id=${t.id}`;
  return {
    slug: `tool-${t.id}`,
    name: t.name,
    shortDescription: t.description || "",
    icon: t.icon || (t.hasLogo ? `${imgBase}/hosted/logo/${t.id}` : ""),
    websiteUrl: href,
    href,
    kind: "tool",
    category: t.category || "productivity",
    tags: Array.isArray(t.tags) ? t.tags.slice(0, 6) : [],
    verificationStatus: "pending",
    publishedAt: t.createdAt || "",
  };
}

/**
 * 某个 PID 名下的托管工具（按公开目录索引聚合，不额外读库）。
 * 索引只带 ownerPid，没有邮箱，可以直接用于公开主页。
 */
function hostedCardsOf(index, pid, imgBase) {
  if (!pid) return [];
  return index
    .filter((t) => t && t.id && !t.hidden && t.ownerPid && t.ownerPid === pid)
    .map((t) => hostedCard(t, imgBase));
}

/** 认领列表（容错：非数组或脏值一律忽略） */function claimedSlugsOf(user) {
  if (!user || !Array.isArray(user.productSlugs)) return [];
  return user.productSlugs.filter((s) => typeof s === "string" && s.length < 80).slice(0, 50);
}

/**
 * 官方目录里「开发者标识 = 该用户公开标识」的产品，视为该用户拥有的作品。
 * 这样目录中的作品会自动出现在其个人主页，无需额外维护 productSlugs。
 */
function ownedSlugsOf(index, login) {
  if (!login || !Array.isArray(index)) return [];
  return index.filter((p) => p && typeof p.slug === "string" && String(p.developerLogin || "") === login).map((p) => p.slug);
}

/** 该用户在个人主页上应展示的全部认领 slug（目录归属 + 手动认领，去重） */
function allClaimedSlugs(index, login, user) {
  return [...new Set([...ownedSlugsOf(index, login), ...claimedSlugsOf(user)])];
}

async function toggleInList(env, key, value) {
  const list = await kvGetJSON(env, key, []);
  const has = list.includes(value);
  const next = has ? list.filter((x) => x !== value) : [value, ...list];
  await kvPutJSON(env, key, next);
  return !has;
}

/* ---------------- 搜索：开发者 ---------------- */

/** 批量读 KV（每批 40 并发，避免瞬时过多子请求） */
async function kvGetMany(env, keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += 40) {
    out.push(...(await Promise.all(keys.slice(i, i + 40).map((k) => env.PROFILES.get(k)))));
  }
  return out;
}

/** 列出某前缀下的全部 key（分页拉取，最多 cap 个） */
async function listKeys(env, prefix, cap) {
  const keys = [];
  let cursor;
  while (keys.length < cap) {
    const page = await env.PROFILES.list({ prefix, limit: Math.min(1000, cap - keys.length), cursor });
    for (const k of page.keys) keys.push(k.name);
    if (page.list_complete || !page.cursor) break;
    cursor = page.cursor;
  }
  return keys.slice(0, cap);
}

/* ---------------- 账号索引（取代每次 list user:/profile:/ban:） ----------------
   KV 免费额度每天只有 1000 次 list。旧实现每次构建名录都 list 三个前缀，
   按 60 秒缓存一天能打出 600+ 次 list、近 5 万次 get。
   这里维护一个单键索引 profiles:index:v1：
     { emails:[...], gh:[...], bans:[...] }
   名录/搜索/后台直接读索引再批量 get，只有在索引首次不存在时才 bootstrap 一次。
   所有新增/改邮箱/删除/封禁路径都会同步更新索引；写失败只记日志，不阻断主流程。 */
const PROFILE_INDEX_KEY = "profiles:index:v1";
const PROFILE_INDEX_CACHE_MS = 30 * 1000;
let profileIndexCache = null; // { at, data }

function normalizeProfileIndex(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!Array.isArray(raw.emails) || !Array.isArray(raw.gh) || !Array.isArray(raw.bans)) return null;
  const emails = [...new Set(raw.emails.map((v) => String(v || "").trim().toLowerCase()).filter(Boolean))];
  const gh = [...new Set(raw.gh.map((v) => String(v || "").trim()).filter(Boolean))];
  const bans = [...new Set(raw.bans.map((v) => String(v || "").trim().toLowerCase()).filter(Boolean))];
  return { v: 1, emails, gh, bans, updatedAt: raw.updatedAt || "" };
}

async function readProfileIndex(env) {
  if (profileIndexCache && Date.now() - profileIndexCache.at < PROFILE_INDEX_CACHE_MS) {
    return profileIndexCache.data;
  }
  let data = null;
  try {
    const raw = await env.PROFILES.get(PROFILE_INDEX_KEY, { cacheTtl: 30 });
    if (raw) { try { data = normalizeProfileIndex(JSON.parse(raw)); } catch { /* 索引损坏则重建 */ } }
  } catch { /* 读取失败走 bootstrap */ }
  if (!data) {
    const [userKeys, ghKeys, banKeys] = await Promise.all([
      listKeys(env, "user:", 5000),
      listKeys(env, "profile:", 1000),
      listKeys(env, "ban:", 1000),
    ]);
    console.log(`[kv] profiles-index bootstrap: list=3 users=${userKeys.length} gh=${ghKeys.length} bans=${banKeys.length}`);
    data = normalizeProfileIndex({
      emails: userKeys.map((k) => k.slice(5)),
      gh: ghKeys.map((k) => k.slice(8)),
      bans: banKeys.map((k) => k.slice(4)),
      updatedAt: new Date().toISOString(),
    });
    try {
      await env.PROFILES.put(PROFILE_INDEX_KEY, JSON.stringify(data));
    } catch (err) {
      console.warn("[profiles-index] bootstrap save failed:", String((err && err.message) || err));
    }
  }
  profileIndexCache = { at: Date.now(), data };
  return data;
}

async function mutateProfileIndex(env, mutate) {
  try {
    const cur = await readProfileIndex(env);
    const next = { v: 1, emails: [...cur.emails], gh: [...cur.gh], bans: [...cur.bans] };
    mutate(next);
    const clean = normalizeProfileIndex(next);
    profileIndexCache = { at: Date.now(), data: clean };
    await env.PROFILES.put(PROFILE_INDEX_KEY, JSON.stringify(clean));
    return clean;
  } catch (err) {
    console.warn("[profiles-index] update failed:", String((err && err.message) || err));
    profileIndexCache = null;
    return null;
  }
}

/* 一次性批量读全部用户记录（user:* / profile:*）并在实例内缓存 5 分钟：
   名录、开发者搜索、后台账号列表共用同一份结果，避免每次请求都把索引里的账号
   逐个 get 一遍（此前每次名录重建约 85~900 次读取，且很多是已删除账号的空读）。
   写入路径通过 dropCreatorsCache() 一并失效；其它实例最多晚 5 分钟。 */
const USER_RECORDS_TTL_MS = 5 * 60 * 1000;
let userRecordsCache = null;
async function readUserRecordsCached(env) {
  const now = Date.now();
  if (userRecordsCache && now - userRecordsCache.at < USER_RECORDS_TTL_MS) return userRecordsCache;
  const idx = await readProfileIndex(env);
  const emailKeys = idx.emails.slice(0, CREATORS_SCAN).map((e) => `user:${e}`);
  const ghKeys = idx.gh.slice(0, 500).map((g) => `profile:${g}`);
  const allKeys = [...emailKeys, ...ghKeys];
  const scanKeys = allKeys.slice(0, 900);
  if (allKeys.length > scanKeys.length) {
    console.warn(`[kv] users scan capped: ${allKeys.length} -> ${scanKeys.length}`);
  }
  console.log(`[kv] users scan: users=${emailKeys.length} gh=${ghKeys.length} reads=${scanKeys.length} list=0`);
  const raws = await kvGetMany(env, scanKeys);
  userRecordsCache = { at: now, idx, emailKeys, ghKeys, raws };
  return userRecordsCache;
}

async function profileIndexAddEmail(env, email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e) return;
  await mutateProfileIndex(env, (idx) => { if (!idx.emails.includes(e)) idx.emails.push(e); });
}

async function profileIndexReplaceEmail(env, oldEmail, newEmail) {
  const oldE = String(oldEmail || "").trim().toLowerCase();
  const newE = String(newEmail || "").trim().toLowerCase();
  if (!oldE || !newE || oldE === newE) return;
  await mutateProfileIndex(env, (idx) => {
    idx.emails = idx.emails.filter((x) => x !== oldE);
    if (!idx.emails.includes(newE)) idx.emails.push(newE);
  });
}

async function profileIndexAddGh(env, login) {
  const l = String(login || "").trim();
  if (!l) return;
  const cur = await readProfileIndex(env);
  if (cur.gh.includes(l)) return;
  await mutateProfileIndex(env, (idx) => { if (!idx.gh.includes(l)) idx.gh.push(l); });
}

async function profileIndexRemoveAccount(env, login, isEmail) {
  const l = String(login || "").trim();
  if (!l) return;
  const low = l.toLowerCase();
  await mutateProfileIndex(env, (idx) => {
    idx.emails = idx.emails.filter((x) => x !== low);
    idx.gh = idx.gh.filter((x) => x !== l && x !== l.toLowerCase());
    idx.bans = idx.bans.filter((x) => x !== low);
  });
}

async function profileIndexSetBan(env, logins, banned) {
  const list = (Array.isArray(logins) ? logins : [logins])
    .map((v) => String(v || "").trim().toLowerCase()).filter(Boolean);
  if (!list.length) return;
  await mutateProfileIndex(env, (idx) => {
    if (banned) {
      for (const l of list) if (!idx.bans.includes(l)) idx.bans.push(l);
    } else {
      idx.bans = idx.bans.filter((x) => !list.includes(x));
    }
  });
}

function hit(q, fields) {
  return fields.some((f) => f && String(f).toLowerCase().includes(q));
}

/** 搜索所有注册过的开发者（邮箱用户 + GitHub 用户） */
async function searchUsers(env, q, limit, imgBase) {
  const { idx, emailKeys, ghKeys, raws } = await readUserRecordsCached(env);
  const users = [];
  const seen = new Set();
  raws.forEach((raw, i) => {
    if (!raw) return;
    let u;
    try { u = JSON.parse(raw); } catch { return; }
    const isEmail = i < emailKeys.length;
    /* 对外只露出 handle / GitHub 用户名，邮箱不参与搜索、也不返回 */
    const login = isEmail
      ? (u.handle || handleFromEmail(u.email || (emailKeys[i] || "").slice(5)))
      : ghKeys[i - emailKeys.length];
    if (!login || seen.has(login)) return;
    const name = u.displayName || login;
    if (!hit(q, [name, login, u.bio, u.website, u.location])) return;
    seen.add(login);
    users.push({
      login,
      name,
      avatar: avatarUrl(imgBase, login, u.avatar, u.hasAvatar),
      bio: u.bio || "",
      website: u.website || "",
      joinedAt: u.createdAt || "",
      verified: !!u.verified,
    });
  });
  const banned = new Set(idx.bans);
  return users.filter((x) => !banned.has(String(x.login).toLowerCase())).slice(0, limit);
}

/* ---------------- 管理后台（/admin/*） ---------------- */

/** 管理员邮箱白名单（env.ADMIN_EMAILS，逗号分隔） */
function adminEmails(env) {
  const raw = String(env.ADMIN_EMAILS || "solyoungwork@gmail.com");
  return raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

function isAdminLogin(env, login) {
  return !!login && adminEmails(env).includes(String(login).toLowerCase());
}

/** 管理口令（env.ADMIN_KEY，wrangler secret，不写进仓库）。 */
function adminKeyOk(request, env) {
  const expected = String(env.ADMIN_KEY || "");
  if (!expected) return false;
  const got = String(request.headers.get("x-admin-key") || "");
  if (!got || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/** 校验管理员身份（登录态白名单 + 管理口令）；通过返回 { identity } */
async function requireAdmin(request, env) {
  const identity = await getIdentity(request, env);
  if (!identity) return { error: json(request, { error: "未登录" }, 401) };
  if (!isAdminLogin(env, identity.login)) return { error: json(request, { error: "无权访问" }, 403) };
  if (!adminKeyOk(request, env)) {
    return { error: json(request, { error: "需要管理口令", needKey: true }, 401) };
  }
  return { identity };
}

/** 枚举全部账号（邮箱用户 + GitHub 用户），附封禁/认证 */
async function listAllUsers(env, cap, imgBase, opts) {
  const { idx, emailKeys, ghKeys, raws } = await readUserRecordsCached(env);
  const bannedSet = new Set((idx.bans || []).map((v) => String(v || "").trim().toLowerCase()));

  const accounts = [];
  for (let i = 0; i < raws.length && accounts.length < cap; i += 1) {
    const raw = raws[i];
    const isEmail = i < emailKeys.length;
    const login = isEmail ? (emailKeys[i] || "").slice(5) : (ghKeys[i - emailKeys.length] || "").slice(8);
    if (!login) continue;
    let u = {};
    if (raw) { try { u = JSON.parse(raw); } catch {} }
    const handle = isEmail ? (u.handle || handleFromEmail(login)) : login;
    accounts.push({
      login,
      handle,
      type: isEmail ? "email" : "github",
      name: u.displayName || (isEmail ? login.split("@")[0] : login),
      avatar: avatarUrl(imgBase, handle, u.avatar, u.hasAvatar),
      bio: u.bio || "",
      website: u.website || "",
      location: u.location || "",
      createdAt: u.createdAt || "",
      verified: !!u.verified,
      verifiedAt: u.verifiedAt || "",
      /* 邮箱账号才有「邮箱验证」概念；历史 GitHub 账号返回 undefined，管理台不显示 */
      emailVerified: isEmail ? !!u.emailVerified : undefined,
    });
    if (opts && opts.withUid) {
      accounts[accounts.length - 1].uid = isEmail && isUid(u.uid) ? String(u.uid).toLowerCase() : "";
    }
  }

  /* 封禁名单先看索引；只有确实在名单里的账号才回读 ban:* 拿原因，
     没封禁时（当前 0 条）不再为每个账号发一次空读 */
  const suspects = accounts.filter(
    (a) => bannedSet.has(String(a.login).toLowerCase()) || bannedSet.has(String(a.handle || "").toLowerCase()),
  );
  const banMap = new Map();
  if (suspects.length) {
    const keys = [];
    for (const a of suspects) keys.push(`ban:${a.login}`, `ban:${a.handle}`);
    const raws2 = await kvGetMany(env, keys);
    suspects.forEach((a, i) => {
      const rawBan = raws2[i * 2] || raws2[i * 2 + 1] || "";
      if (!rawBan) return;
      try { banMap.set(a.login, JSON.parse(rawBan)); } catch { banMap.set(a.login, { reason: "" }); }
    });
  }

  return accounts.map((a) => {
    const ban = banMap.get(a.login) || (bannedSet.has(String(a.login).toLowerCase()) || bannedSet.has(String(a.handle || "").toLowerCase()) ? { reason: "" } : null);
    return {
      ...a,
      banned: !!ban,
      banReason: ban?.reason || "",
      bannedAt: ban?.bannedAt || "",
    };
  });
}

/** 读取产品认证覆盖（KV 覆盖官方目录的核验状态） */
async function readProductOverrides(env, slugs) {
  const uniq = [...new Set(slugs)];
  if (!uniq.length) return {};
  const raws = await kvGetMany(env, uniq.map((s) => `product:override:${s}`));
  const out = {};
  uniq.forEach((s, i) => {
    if (!raws[i]) return;
    try { out[s] = JSON.parse(raws[i]); } catch {}
  });
  return out;
}

/** 把认证覆盖应用到产品卡片 */
function applyOverride(card, overrides) {
  const o = overrides[card.slug];
  if (!o) return card;
  return { ...card, verificationStatus: o.verified ? "verified" : "pending", claimed: card.claimed };
}

/* ---------------- 官方账号 ---------------- */

/** 官方账号登录名（真实账号，前端显示 @solhub）。仅用于保留 handle 等身份判断。 */
const OFFICIAL_LOGIN = "solhub@solyoung.top";

/* ---------------- 创作者名录（带实例内缓存） ----------------
   /creators 是目前最重的读接口：要枚举全部账号、批量读记录、再逐个合并产品数。
   实测只有 3 个账号时热态就要 400~550ms，人一多会线性变差。

   名录本身不需要实时 —— 新注册的人晚一分钟出现在列表里完全可以接受。所以加一层
   60 秒实例内缓存：命中时零 KV 读、零产品合并，直接返回。
   缓存里存的是「未过滤的全量列表」，q / filter / 分页都在缓存之上做，
   不同搜索词不会把缓存打散成很多份。
   写入路径（改资料、认证、封禁、提交产品）会主动 dropCreatorsCache() 让它立刻失效；
   其它实例最多晚 60 秒，这是可接受的代价。 */

/* 名录/统计 5 分钟实例内缓存 + 5 分钟边缘缓存：新账号最多晚 5 分钟出现，
   但晚高峰不会每个访客都穿透到 KV 把免费额度打爆。 */
const CREATORS_TTL_MS = 5 * 60 * 1000;
/* 一次最多枚举多少账号。此前是 500 且没有分页，第 501 个账号会静默不出现在名录里。 */
const CREATORS_SCAN = 2000;
/* 名录与统计的整包快照：每小时由定时任务刷新一次，所有机房/请求只读这一份，
   不再各自逐键扫 80+ 个 user:*，否则多机房各算一遍就能把 KV reads 打穿。 */
const CREATORS_SNAPSHOT_KEY = "public:creators:v1";

let creatorsCache = null; // { at: number, list: Array }
let creatorsSnapshotDirty = false;

function dropCreatorsCache() {
  creatorsCache = null;
  /* 名录与用户记录扫描共享同一批写入失效点，一起清掉 */
  userRecordsCache = null;
  /* 资料 / 认证 / 封禁等写入后清掉实例内登录态缓存，避免 /me 15 秒内还显示旧资料 */
  sessionLookupCache.clear();
  /* 本实例已知数据变化：下次读名录/统计时重建快照，其它实例最多次日/整点刷新 */
  creatorsSnapshotDirty = true;
}


/* ---------------- 产品更新流（世界 · 更新） ----------------
   只有产品作者能发，一条 200 字以内，必须挂在某个产品上；没有自由发帖、没有评论、
   没有外链。这是「有边界的 UGC」：审核面压到最小，也不会变成垃圾广告墙。

   存储沿用 catalog:index:v1 的单键索引模式：一次读拿全量，写时读改写。
   写入量级是每天几条，KV 免费额度（1000 写/天）足够；真到多作者高频发布
   再换 D1 —— 现在上 D1 属于提前优化，反而多一份要维护的绑定。 */

const UPDATES_KEY = "updates:index:v1";
const UPDATES_MAX = 300;
const UPDATES_TEXT_MAX = 200;
const UPDATES_PER_DAY = 5;
const UPDATES_COOLDOWN_MS = 10 * 60 * 1000;

/* 更新列表很短、读多写少：实例内缓存 10 秒，避免产品详情页 / 主页每次访问都读一次
   updates:index:v1；发布 / 删除后立即清缓存，其它实例最多晚 10 秒。 */
const UPDATES_CACHE_TTL_MS = 10 * 1000;
let updatesCache = null;
function dropUpdatesCache() {
  updatesCache = null;
}
async function readUpdates(env) {
  if (updatesCache && Date.now() - updatesCache.at < UPDATES_CACHE_TTL_MS) return updatesCache.list;
  const list = await kvGetJSON(env, UPDATES_KEY, []);
  const clean = Array.isArray(list)
    ? list.filter((u) => u && typeof u.id === "string" && typeof u.text === "string" && u.slug)
    : [];
  updatesCache = { at: Date.now(), list: clean };
  return clean;
}

/** 按北京时间切天：读者和作者都在 UTC+8，"今天发了几条"要按本地日历算 */
function updateDayKey(ts) {
  if (!Number.isFinite(ts)) return "";
  return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 产品归属：目录条目（developerLogin）/ 社区提交（submittedBy）/ 本人认领（productSlugs） */
async function productForUpdate(env, slug, identity) {
  const login = identity.login;
  const [community, index, user] = await Promise.all([
    readCommunity(env),
    readProductIndex(env),
    kvGetJSON(env, `user:${login}`, null),
  ]);
  const entry =
    community.find((p) => p && p.slug === slug) || index.find((p) => p && p.slug === slug);
  if (!entry) return null;

  const claimed = claimedSlugsOf(user);
  const mine = (await productOwnedBy(env, entry, identity)) || claimed.includes(slug);

  return {
    slug,
    name: entry.name || slug,
    icon: entry.icon || "",
    websiteUrl: entry.websiteUrl || "",
    developerName: entry.developerName || "",
    mine,
  };
}

/* ---------------- 世界 · 发射台 / 每周擂台 / 悬赏 ----------------
   产品作者来 SolHub 是为了「上新、被看见、拿流量」，所以世界页不再等作者
   手动发更新：发射台直接由已收录产品自动组成时间流，积分只用来买曝光
   （助推）与机会（擂台报名、悬赏反馈）。

   存储（全部 KV 单键读改写，和 updates / ads 同一套模式）：
     launch:boosts:v1  → [{ id, slug, owner, ownerHandle, startAt, hours, endAt }]
     arena:weeks:v1    → { "YYYY-MM-DD": { key, startAt, endAt, entries, settled, winner } }
     bounties:v1       → [{ id, owner, ownerHandle, title, desc, unit, slots,
                            remaining, status, expiresAt, replies: [...] }]
   周赛按北京时间（UTC+8）周一 00:00 切周；结算用 arena:paid:<week> 幂等，
   悬赏过期退款用 bounty:refunded:<id> 幂等。 */

const LAUNCH_BOOST_KEY = "launch:boosts:v1";
const LAUNCH_BOOST_PRICES = { 24: 600, 48: 1000, 72: 1400 };
const LAUNCH_BOOST_COOLDOWN_MS = 72 * 3600 * 1000;
const LAUNCH_BOOST_DAILY_MAX = 20;
const LAUNCH_BOOST_KEEP = 200;

const ARENA_KEY = "arena:weeks:v1";
const ARENA_ENTRY_FEE = 200;
const ARENA_PRIZE = 1000;
/** 冠军最低门槛：本周新增收藏至少 +5，避免「新增 1 收藏发 1000 积分」 */
const ARENA_MIN_DELTA = 5;
const ARENA_KEEP_WEEKS = 8;
const ARENA_TZ_OFFSET = 8 * 3600 * 1000;
const ARENA_WEEK_MS = 7 * 24 * 3600 * 1000;

const BOUNTY_KEY = "bounties:v1";
const BOUNTY_UNITS = [100, 200, 400];
const BOUNTY_MAX_SLOTS = 5;
const BOUNTY_TTL_MS = 14 * 24 * 3600 * 1000;
const BOUNTY_FEE_RATE = 0.1;
const BOUNTY_KEEP = 100;
const BOUNTY_TEXT_MAX = 600;

/** 当前时间属于哪一期擂台：北京时间周一 00:00 开期，下周一 00:00 截止 */
function arenaWeekOf(ts) {
  const t = Number.isFinite(Number(ts)) ? Number(ts) : Date.now();
  const day = 24 * 3600 * 1000;
  const local = t + ARENA_TZ_OFFSET;
  const localMidnight = Math.floor(local / day) * day;
  const dow = new Date(localMidnight).getUTCDay(); /* 0=周日 */
  const sinceMon = (dow + 6) % 7;
  const startLocal = localMidnight - sinceMon * day;
  const startMs = startLocal - ARENA_TZ_OFFSET;
  return {
    key: new Date(startLocal).toISOString().slice(0, 10),
    startMs,
    endMs: startMs + ARENA_WEEK_MS,
    startAt: new Date(startMs).toISOString(),
    endAt: new Date(startMs + ARENA_WEEK_MS).toISOString(),
  };
}

/** 悬赏被采纳后反馈者到手积分（平台留 10% 服务费，向下取整） */
function bountyPayout(unit) {
  return Math.floor((Number(unit) || 0) * (1 - BOUNTY_FEE_RATE));
}

/** 悬赏托管里「真实现金」与「已赔付」金额：退款只能退未赔付的现金，权益卡部分不能折现 */
function bountyWalletInfo(b) {
  const unit = Number(b && b.unit) || 0;
  const slots = Number(b && b.slots) || 0;
  const total = unit * slots;
  const rawPaid = b && b.walletPaid;
  const walletPaid = rawPaid != null && Number.isFinite(Number(rawPaid))
    ? Math.max(0, Math.min(total, Number(rawPaid)))
    : total;
  const paidOut = (Array.isArray(b && b.replies) ? b.replies : []).reduce((sum, r) => {
    if (!r || !r.accepted) return sum;
    const p = Number(r.payout);
    return sum + (Number.isFinite(p) && p > 0 ? p : bountyPayout(unit));
  }, 0);
  return { unit, slots, total, walletPaid, paidOut };
}

/** 发射台排序：正在助推的排最前（新买的靠前），其余按收录时间从新到旧 */
function sortLaunchItems(items) {
  return [...items].sort((a, b) => {
    const ab = a.boost && a.boost.endAt ? Date.parse(a.boost.startAt || a.boost.endAt) : 0;
    const bb = b.boost && b.boost.endAt ? Date.parse(b.boost.startAt || b.boost.endAt) : 0;
    if (!!ab !== !!bb) return bb ? 1 : -1;
    if (ab !== bb) return bb - ab;
    const da = String(a.publishedAt || "");
    const db = String(b.publishedAt || "");
    if (da !== db) return db.localeCompare(da);
    return (b.order || 0) - (a.order || 0);
  });
}

async function readBoosts(env) {
  const list = await kvGetJSON(env, LAUNCH_BOOST_KEY, []);
  return Array.isArray(list) ? list.filter((b) => b && b.slug && b.endAt) : [];
}

async function readArenaWeeks(env) {
  const rec = await kvGetJSON(env, ARENA_KEY, {});
  return rec && typeof rec === "object" && !Array.isArray(rec) ? rec : {};
}

function pruneArenaWeeks(weeks) {
  const keys = Object.keys(weeks).sort().reverse();
  if (keys.length <= ARENA_KEEP_WEEKS) return weeks;
  const out = {};
  for (const k of keys.slice(0, ARENA_KEEP_WEEKS)) out[k] = weeks[k];
  return out;
}

async function readBounties(env) {
  const list = await kvGetJSON(env, BOUNTY_KEY, []);
  return Array.isArray(list) ? list.filter((b) => b && typeof b.id === "string") : [];
}

/** 旧 KV 里的点击 / 收藏 / 已验证收藏记录：仅用于首次迁移进 Durable Object */
async function productStatsLegacy(env) {
  try {
    const [clickRec, favRec, voteKeys] = await Promise.all([
      kvGetJSON(env, CLICKS_KEY, null),
      kvGetJSON(env, FAVS_KEY, null),
      listKeys(env, "fav:u:", 2000).catch(() => []),
    ]);
    const votes = [];
    for (const key of voteKeys) {
      const rest = String(key).slice("fav:u:".length);
      if (rest && rest.length <= 220) votes.push(rest);
    }
    return { clicks: clickRec || {}, favs: favRec || {}, votes };
  } catch {
    return {};
  }
}

/** 调账务 DO 里的产品统计；DO 首次为空时用旧 KV 数据迁移一次后重试 */
async function productStatsCall(env, action, payload = {}) {
  if (!env.BILLING) return null;
  try {
    let r = await billingCall(env, action, payload);
    if (r && r.migrated === false) {
      const legacy = await productStatsLegacy(env);
      r = await billingCall(env, action, { ...payload, legacy });
    }
    return r && r.ok ? r : null;
  } catch {
    return null;
  }
}

async function readFavCounts(env) {
  const r = await productStatsCall(env, "productFavsGet", {});
  if (r) return r.favs && typeof r.favs === "object" ? r.favs : {};
  const rec = await kvGetJSON(env, FAVS_KEY, null);
  return rec && typeof rec === "object" && rec.c && typeof rec.c === "object" ? rec.c : {};
}

/** 擂台计票专用：只统计「登录且邮箱已验证」账号的收藏，避免匿名脚本换 IP 刷票 */
async function readVerifiedFavCounts(env) {
  const r = await productStatsCall(env, "productFavsGet", {});
  if (r) return r.verified && typeof r.verified === "object" ? r.verified : {};
  const rec = await kvGetJSON(env, FAVS_KEY, null);
  return rec && typeof rec === "object" && rec.v && typeof rec.v === "object" ? rec.v : {};
}

/* ---------------- 站内通知 ----------------
   存储：notif:<uid> = [{ id, type, title, body, href, at, read }]，最多 50 条，90 天过期。
   触发点：产品被收藏、悬赏收到反馈 / 反馈被采纳、擂台结算。 */
const NOTIF_MAX = 50;
const NOTIF_TTL = 60 * 60 * 24 * 90;
const NEW_YEAR_GIFT = {
  id: "new-year-2027-500",
  points: 500,
  title: "新年礼物：500 积分，点此领取",
  body: "新年好！SolHub 给每位认证用户准备了一份新年礼物：500 积分，点击下方「领取 500 积分」即可到账，有效期至 1 月 11 日，过期作废。也欢迎参加「新年第一颗果实」：活动期间提交并通过的产品会进入专题，在首页露出。",
  href: "https://solhub.work/events/detail/?slug=2027-maqsld",
  /* 北京时间 2027-01-11 23:59:59 截止，过期后不能再领取 */
  expiresAt: "2027-01-11T15:59:59.999Z",
};
function newYearGiftNotification() {
  return {
    type: "gift",
    title: NEW_YEAR_GIFT.title,
    body: NEW_YEAR_GIFT.body,
    href: NEW_YEAR_GIFT.href,
    giftId: NEW_YEAR_GIFT.id,
    giftPoints: NEW_YEAR_GIFT.points,
    giftExpiresAt: NEW_YEAR_GIFT.expiresAt,
  };
}
function adminPreviewTokenOk(request, env) {
  const expected = String(env.GIFT_PREVIEW_TOKEN || "");
  const got = String(request.headers.get("x-gift-preview-token") || "");
  if (!expected || !got || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
function notifKey(uid) {
  return `notif:${String(uid || "").toLowerCase()}`;
}
async function readNotifications(env, uid) {
  if (!env.PROFILES || !isUid(uid)) return [];
  const target = String(uid).toLowerCase();
  if (env.BILLING) {
    try {
      let r = await billingCall(env, "notifList", { uid: target });
      if (r && r.migrated === false) {
        const legacy = await kvGetJSON(env, notifKey(target), []);
        r = await billingCall(env, "notifList", { uid: target, legacy });
      }
      if (r && r.migrated === true) return Array.isArray(r.items) ? r.items : [];
    } catch { /* 账务 DO 不可用时回落旧 KV */ }
  }
  const list = await kvGetJSON(env, notifKey(target), []);
  return Array.isArray(list) ? list.filter((n) => n && n.id && typeof n === "object") : [];
}
async function pushNotification(env, uid, item) {
  const target = String(uid || "").toLowerCase();
  if (!env || !env.PROFILES || !isUid(target) || !item) return;
  if (env.BILLING) {
    try {
      let r = await billingCall(env, "notifPush", { uid: target, item });
      if (r && r.migrated === true) return;
      if (r && r.migrated === false) {
        const legacy = await kvGetJSON(env, notifKey(target), []);
        r = await billingCall(env, "notifPush", { uid: target, item, legacy });
        if (r && r.migrated === true) return;
      }
    } catch { /* 失败时走旧 KV 写入兜底 */ }
  }
  try {
    const list = await readNotifications(env, target);
    const giftId = String(item.giftId || "").trim().slice(0, 80);
    const entry = {
      id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      type: String(item.type || "system").slice(0, 24),
      title: String(item.title || "").slice(0, 80),
      body: String(item.body || "").slice(0, 160),
      href: String(item.href || "").slice(0, 240),
      at: new Date().toISOString(),
      read: false,
      ...(giftId
        ? { giftId, giftPoints: Math.max(0, Math.floor(Number(item.giftPoints) || 0)), claimed: false }
        : {}),
    };
    if (!entry.title) return;
    await kvPutJSON(env, notifKey(target), [entry, ...list].slice(0, NOTIF_MAX), { expirationTtl: NOTIF_TTL });
  } catch (err) {
    console.error("[notify] 写入失败:", err && err.message ? err.message : err);
  }
}
async function markNotificationsRead(env, uid, opts) {
  const target = String(uid || "").toLowerCase();
  const id = String((opts && opts.id) || "").trim();
  const all = !!(opts && opts.all) || !id;
  if (env.BILLING) {
    try {
      let r = await billingCall(env, "notifRead", { uid: target, id, all });
      if (r && r.migrated === false) {
        const legacy = await kvGetJSON(env, notifKey(target), []);
        r = await billingCall(env, "notifRead", { uid: target, id, all, legacy });
      }
      if (r && r.migrated === true) return Number(r.unread) || 0;
    } catch { /* 回退旧 KV */ }
  }
  const list = await readNotifications(env, target);
  let changed = false;
  const next = list.map((n) => {
    if (!n || n.read) return n;
    if (all || n.id === id) {
      changed = true;
      return { ...n, read: true };
    }
    return n;
  });
  if (changed) await kvPutJSON(env, notifKey(target), next, { expirationTtl: NOTIF_TTL });
  return next.filter((n) => !n.read).length;
}
/** 按产品 slug 找归属账号 UID：先社区提交，再目录收录；老记录回退解析历史标识 */
async function productOwnerUid(env, slug) {
  try {
    const [community, index] = await Promise.all([readCommunity(env), readProductIndex(env)]);
    const p = (Array.isArray(community) ? community : []).find((x) => x && x.slug === slug)
      || (Array.isArray(index) ? index : []).find((x) => x && x.slug === slug);
    if (!p) return "";
    if (isUid(p.ownerUid)) return String(p.ownerUid).toLowerCase();
    if (isUid(p.developerUid)) return String(p.developerUid).toLowerCase();
    for (const raw of [p.submittedBy, p.developerLogin]) {
      if (!raw) continue;
      const uid = await resolveAccountUid(env, raw);
      if (uid) return uid;
    }
    return "";
  } catch {
    return "";
  }
}

/** 当前登录者的公开身份（sid 只用于存储与扣费，绝不直接回给前端） */
async function actorOf(env, identity) {
  const sid = identity.sid || identity.login;
  /* 会话里已经带着 user 资料（getSessionUser 刚从 KV 读出并校验过），
     没必要再读一遍 `user:<sid>`；只有外部拼装的 identity 才回退读 KV */
  const u = identity.user || (await kvGetJSON(env, `user:${sid}`, null, true));
  const handle = (u && u.handle) || handleFromEmail(sid);
  return { uid: identityUid(identity), sid, handle, name: (u && u.displayName) || handle };
}

/** 我名下的可展示产品（社区提交 / 目录归属 / 本人认领），只取独立产品（与首页口径一致） */
async function myProductsFor(env, identity) {
  const sid = identity.sid || identity.login;
  const [community, index, user] = await Promise.all([
    readCommunity(env),
    readProductIndex(env),
    kvGetJSON(env, `user:${sid}`, null, true),
  ]);
  const claimed = new Set(claimedSlugsOf(user));
  const map = new Map();
  for (const p of [...community, ...index]) {
    if (!p || !p.slug || map.has(p.slug) || catalogKind(p) !== "indie") continue;
    const mine = (await productOwnedBy(env, p, identity)) || claimed.has(p.slug);
    if (mine) map.set(p.slug, { slug: p.slug, name: p.name || p.slug, icon: absIcon(p.icon), desc: p.shortDescription || "" });
  }
  return [...map.values()];
}

/** 结算已结束的擂台：本周新增收藏最高者得 ARENA_PRIZE 积分（按周幂等） */
async function settleArenaWeeks(env, weeks, nowTs, favsIn) {
  const now = Number.isFinite(nowTs) ? nowTs : Date.now();
  let changed = false;
  const favs = favsIn || (await readVerifiedFavCounts(env));
  for (const wk of Object.values(weeks)) {
    if (!wk || !wk.key || wk.settled) continue;
    if (Date.parse(wk.endAt) > now) continue;
    const entries = Array.isArray(wk.entries) ? wk.entries : [];
    let best = null;
    for (const e of entries) {
      const favsNow = Number(favs[e.slug]) || 0;
      const delta = Math.max(0, favsNow - (Number(e.favsBase) || 0));
      if (!best || delta > best.delta || (delta === best.delta && favsNow > best.favs)) {
        best = { ...e, favs: favsNow, delta };
      }
    }
    const paidKey = `arena:paid:${wk.key}`;
    const already = await kvGetJSON(env, paidKey, null);
    if (best && best.delta >= ARENA_MIN_DELTA && best.owner && !already) {
      const payoutTarget = best.ownerUid || best.owner;
      await addPoints(env, payoutTarget, ARENA_PRIZE, {
        type: "arena_prize",
        note: `每周擂台冠军奖励 · ${best.name || best.slug}`,
        ref: wk.key,
      }, { opId: `arena-prize:${wk.key}` });
      await kvPutJSON(env, paidKey, { at: new Date(now).toISOString(), slug: best.slug, owner: payoutTarget, points: ARENA_PRIZE });
      try {
        const winnerUid = isUid(payoutTarget) ? String(payoutTarget).toLowerCase() : await resolveAccountUid(env, payoutTarget);
        if (winnerUid) {
          await pushNotification(env, winnerUid, {
            type: "arena",
            title: "擂台结果：你的产品夺冠了",
            body: `第 ${wk.key} 期「${best.name || best.slug}」新增 ${best.delta} 收藏，+${ARENA_PRIZE} 积分已到账`,
            href: "/world/?tab=arena",
          });
        }
      } catch { /* 通知失败不影响结算 */ }
      wk.winner = {
        slug: best.slug,
        name: best.name || best.slug,
        icon: best.icon || "",
        ownerHandle: best.ownerHandle || "",
        favs: best.favs,
        delta: best.delta,
        prize: ARENA_PRIZE,
        paidAt: new Date(now).toISOString(),
      };
    } else if (wk.winner === undefined) {
      wk.winner = null;
    }
    wk.settled = true;
    changed = true;
  }
  return changed;
}

/** 悬赏输出前去掉发布者/回复者的内部账号，只留公开 handle 与昵称 */
function publicBounty(b, viewerSid, viewerUid) {
  return {
    id: b.id,
    title: b.title || "",
    desc: b.desc || "",
    productSlug: b.productSlug || "",
    productName: b.productName || "",
    productIcon: b.productIcon || "",
    unit: Number(b.unit) || 0,
    unitPayout: bountyPayout(b.unit),
    slots: Number(b.slots) || 0,
    remaining: Number(b.remaining) || 0,
    status: b.status || "open",
    createdAt: b.createdAt || "",
    expiresAt: b.expiresAt || "",
    closedAt: b.closedAt || "",
    ownerHandle: b.ownerHandle || "",
    ownerName: b.ownerName || b.ownerHandle || "",
    mine: !!(viewerSid && ((viewerUid && isUid(b.ownerUid) && String(b.ownerUid).toLowerCase() === viewerUid) || b.owner === viewerSid)),
    replies: (Array.isArray(b.replies) ? b.replies : []).map((r) => ({
      id: r.id,
      userHandle: r.userHandle || "",
      userName: r.userName || r.userHandle || "",
      text: r.text || "",
      createdAt: r.createdAt || "",
      accepted: !!r.accepted,
      acceptedAt: r.acceptedAt || "",
      payout: Number(r.payout) || 0,
    })),
  };
}



/* ---------------- 权益卡（2026-12-19 改版） ----------------
   以前的「幸运开卡 / 积分抽奖 / 权益卡市场」已整体下线：
   - 不再允许用积分抽卡：避免付费抽奖的合规风险、负期望争议，以及「买积分→抽卡」的套利
   - 权益卡不再允许交易：关闭二级市场；历史挂牌由一次性迁移退回卖家背包
   - 权益卡改为「完成任务免费领取」，在对应功能场景直接抵扣：

   权益成本（积分）：擂台报名卡 200、发布卡 200（发布产品抵 200 积分上架费）、
   AI 对话 10 次卡 100、助推 24 小时卡 600、悬赏次卡 400、赞助 7 天投放卡 1800、
   活动发布卡 1000。高价值卡（赞助位/活动卡）由运营活动或榜单奖励定向发放。

   存储：
     rewards:inv:v1:<sid>     { cards: [{ id, item, at, from, used, usedAt, note }], history }
     rewards:claims:v1:<sid>  { <taskId>: { at, cardId, item } }
     rewards:ai10:<sid>       { left } 已激活的 AI 对话剩余次数 */
const REWARD_ITEMS = {
  arena: { key: "arena", zh: "擂台报名卡", en: "Arena pass", cost: 200, descZh: "免费报名一次每周新品擂台", descEn: "Free entry to the weekly Arena" },
  launch: { key: "launch", zh: "发布卡", en: "Publish pass", cost: 200, descZh: "发布一个产品抵 200 积分上架费", descEn: "Offsets 200 pts of a product listing fee" },
  ai10: { key: "ai10", zh: "AI 对话 10 次卡", en: "10 AI chats", cost: 100, descZh: "抵扣助理 10 次对话（每次 10 积分）", descEn: "Offsets 10 assistant chats (10 pts each)" },
  boost24: { key: "boost24", zh: "助推 24 小时卡", en: "24h boost", cost: 600, descZh: "任一独立产品助推 24 小时", descEn: "24h product-directory boost for one product" },
  bounty: { key: "bounty", zh: "悬赏次卡", en: "Bounty card", cost: 400, descZh: "发布一笔悬赏抵扣 400 积分托管", descEn: "Offsets 400 pts of a bounty escrow" },
  ad7: { key: "ad7", zh: "赞助 7 天投放卡", en: "7-day sponsor slot", cost: 1800, descZh: "任一产品投放首页赞助位 7 天", descEn: "7-day homepage sponsor slot" },
  event: { key: "event", zh: "活动发布卡", en: "Event pass", cost: 1000, descZh: "发布一次活动抵 1000 积分", descEn: "Offsets 1000 pts of an event fee" },
};
const REWARD_AI10_CHATS = 10; /* 一张「AI 对话 10 次卡」= 10 次对话（每次 10 积分，共 100） */
const REWARD_AI10_KEY = "rewards:ai10:";

/** 读取用户已激活的「AI 对话 10 次卡」剩余次数（存在账务 DO，避免每条对话写 KV） */
async function ai10RemainingRead(env, sid) {
  if (env.BILLING) {
    try {
      const r = await billingCall(env, "ai10Get", { sid });
      if (r && r.ok && r.present === true) return Number(r.left) || 0;
      if (r && r.ok && r.present === false) {
        const raw = await kvGetJSON(env, REWARD_AI10_KEY + sid, null, true);
        const n = Number(raw && raw.left);
        const left = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
        try { await billingCall(env, "ai10Set", { sid, left }); } catch { /* 下次再迁 */ }
        return left;
      }
    } catch { /* DO 异常时回退旧 KV */ }
  }
  const raw = await kvGetJSON(env, REWARD_AI10_KEY + sid, null, true);
  const n = Number(raw && raw.left);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
async function ai10RemainingWrite(env, sid, left) {
  const value = Math.max(0, Math.floor(Number(left) || 0));
  if (env.BILLING) {
    try {
      await billingCall(env, "ai10Set", { sid, left: value });
      return;
    } catch { /* 回退旧 KV */ }
  }
  if (value > 0) await kvPutJSON(env, REWARD_AI10_KEY + sid, { left: value, at: new Date().toISOString() });
  else await env.PROFILES.delete(REWARD_AI10_KEY + sid).catch(() => {});
}

/* ---------------- AI 每日额度（存在账务 DO，不再每条消息写 KV） ---------------- */
function aiQuotaLegacyKey(kind, sid, day) {
  return kind === "chat" ? `chat:quota:${sid}:${day}` : `ai:quota:${sid}:${day}`;
}
function aiQuotaAllLegacyKey(kind, day) {
  return kind === "chat" ? `chat:quota:all:${day}` : `ai:quota:all:${day}`;
}
async function aiQuotaRead(env, kind, sid, day, freeLimit, siteCap) {
  const limit = Math.max(0, Math.floor(Number(freeLimit) || 0));
  const cap = Math.max(0, Math.floor(Number(siteCap) || 0));
  if (env.BILLING) {
    try {
      const r = await billingCall(env, "aiQuotaRead", { kind, sid, day, freeLimit: limit, siteCap: cap });
      if (r && r.ok && typeof r.usedFree === "number" && typeof r.freeLeft === "number") {
        return {
          usedFree: Number(r.usedFree) || 0,
          usedAll: Number(r.usedAll) || 0,
          freeLeft: Number(r.freeLeft) || 0,
          siteFull: !!r.siteFull,
        };
      }
    } catch { /* 回退旧 KV 读取 */ }
  }
  const [u, a] = await Promise.all([
    kvGetJSON(env, aiQuotaLegacyKey(kind, sid, day), null, true),
    kvGetJSON(env, aiQuotaAllLegacyKey(kind, day), null, true),
  ]);
  const usedFree = Math.max(0, Number(u) || 0);
  const usedAll = Math.max(0, Number(a) || 0);
  return {
    usedFree,
    usedAll,
    freeLeft: Math.max(0, limit - usedFree),
    siteFull: cap > 0 && usedAll >= cap,
  };
}
async function aiQuotaTake(env, kind, sid, day, freeLimit, siteCap, free) {
  const limit = Math.max(0, Math.floor(Number(freeLimit) || 0));
  const cap = Math.max(0, Math.floor(Number(siteCap) || 0));
  if (env.BILLING) {
    try {
      const r = await billingCall(env, "aiQuotaTake", { kind, sid, day, freeLimit: limit, siteCap: cap, free: !!free });
      if (r && r.ok && typeof r.allowed === "boolean") return r;
    } catch { /* 回退旧 KV 写入 */ }
  }
  const qKey = aiQuotaLegacyKey(kind, sid, day);
  const allKey = aiQuotaAllLegacyKey(kind, day);
  const [u, a] = await Promise.all([
    kvGetJSON(env, qKey, null, true),
    kvGetJSON(env, allKey, null, true),
  ]);
  const usedFree = Math.max(0, Number(u) || 0);
  const usedAll = Math.max(0, Number(a) || 0);
  if (cap > 0 && usedAll >= cap) {
    return { ok: true, allowed: false, reason: "site", usedFree, usedAll, freeLeft: Math.max(0, limit - usedFree) };
  }
  if (free && usedFree >= limit) {
    return { ok: true, allowed: false, reason: "free_exhausted", usedFree, usedAll, freeLeft: 0 };
  }
  if (free) await kvPutJSON(env, qKey, usedFree + 1);
  await kvPutJSON(env, allKey, usedAll + 1);
  const nextFree = free ? usedFree + 1 : usedFree;
  return {
    ok: true,
    allowed: true,
    usedFree: nextFree,
    usedAll: usedAll + 1,
    freeLeft: Math.max(0, limit - nextFree),
  };
}
async function aiQuotaRollback(env, kind, sid, day, free) {
  if (env.BILLING) {
    try {
      const r = await billingCall(env, "aiQuotaRollback", { kind, sid, day, free: !!free });
      if (r && r.ok && typeof r.usedAll === "number") return;
    } catch { /* 回退旧 KV */ }
  }
  if (free) {
    const qKey = aiQuotaLegacyKey(kind, sid, day);
    const used = Math.max(0, Number((await kvGetJSON(env, qKey, null, true)) || 0) - 1);
    if (used > 0) await kvPutJSON(env, qKey, used);
    else await env.PROFILES.delete(qKey).catch(() => {});
  }
  const allKey = aiQuotaAllLegacyKey(kind, day);
  const usedAll = Math.max(0, Number((await kvGetJSON(env, allKey, null, true)) || 0) - 1);
  if (usedAll > 0) await kvPutJSON(env, allKey, usedAll);
  else await env.PROFILES.delete(allKey).catch(() => {});
}

async function activationRemainingRead(env, sid) {
  const raw = await kvGetJSON(env, REWARD_ACTIVATION_KEY + sid, null, true);
  const n = Number(raw && raw.left);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
async function activationRemainingWrite(env, sid, left) {
  if (left > 0) await kvPutJSON(env, REWARD_ACTIVATION_KEY + sid, { left: Math.floor(left), at: new Date().toISOString() });
  else await env.PROFILES.delete(REWARD_ACTIVATION_KEY + sid).catch(() => {});
}
const REWARD_ACTIVATION_KEY = "rewards:activation:";
const REWARD_INVENTORY_KEY = "rewards:inv:v1:";
const REWARD_INVENTORY_MAX = 100;
const REWARD_INVENTORY_HISTORY = 40;
const REWARD_CLAIMS_KEY = "rewards:claims:v1:";

function rewardItemOf(key) {
  return Object.prototype.hasOwnProperty.call(REWARD_ITEMS, key) ? REWARD_ITEMS[key] : null;
}
function rewardItemView(itemKey) {
  const it = rewardItemOf(itemKey);
  return it
    ? { key: it.key, name: it.zh, nameEn: it.en, desc: it.descZh, descEn: it.descEn, cost: it.cost }
    : { key: String(itemKey || ""), name: String(itemKey || ""), nameEn: String(itemKey || ""), desc: "", descEn: "", cost: 0 };
}

function rewardInvView(raw) {
  const inv = raw && typeof raw === "object" ? raw : {};
  const cards = Array.isArray(inv.cards) ? inv.cards : [];
  const history = Array.isArray(inv.history) ? inv.history : [];
  return { cards, history };
}

async function rewardStateLegacy(env, sid) {
  const [rawInv, rawClaims] = await Promise.all([
    kvGetJSON(env, REWARD_INVENTORY_KEY + sid, null, true),
    kvGetJSON(env, REWARD_CLAIMS_KEY + sid, {}, true),
  ]);
  return {
    inv: rewardInvView(rawInv),
    claims: rawClaims && typeof rawClaims === "object" && !Array.isArray(rawClaims) ? rawClaims : {},
  };
}
async function rewardStateRead(env, sid) {
  if (env.BILLING) {
    try {
      let r = await billingCall(env, "rewardStateGet", { sid });
      if (r && r.ok && r.migrated === false) {
        const legacy = await rewardStateLegacy(env, sid);
        r = await billingCall(env, "rewardStateGet", { sid, legacy });
      }
      if (r && r.ok && r.migrated === true) {
        return {
          cards: Array.isArray(r.cards) ? r.cards : [],
          history: Array.isArray(r.history) ? r.history : [],
          claims: r.claims && typeof r.claims === "object" && !Array.isArray(r.claims) ? r.claims : {},
        };
      }
    } catch { /* 回退旧 KV */ }
  }
  const legacy = await rewardStateLegacy(env, sid);
  return { cards: legacy.inv.cards, history: legacy.inv.history, claims: legacy.claims };
}
async function rewardInventoryRead(env, sid) {
  const state = await rewardStateRead(env, sid);
  return { cards: state.cards, history: state.history };
}
async function rewardInventoryWrite(env, sid, inv) {
  const view = rewardInvView(inv);
  if (env.BILLING) {
    try {
      const r = await billingCall(env, "rewardInvSet", { sid, cards: view.cards, history: view.history });
      if (r && r.ok && Array.isArray(r.cards)) return;
    } catch { /* 回退旧 KV */ }
  }
  await kvPutJSON(env, REWARD_INVENTORY_KEY + sid, inv);
}
/** 加一张权益卡到用户的背包（返回新卡对象） */
async function rewardInventoryGrant(env, sid, itemKey, meta) {
  const inv = await rewardInventoryRead(env, sid);
  const card = {
    id: newId(),
    item: itemKey,
    at: new Date().toISOString(),
    from: (meta && meta.from) || "reward",
    used: false,
    usedAt: "",
    note: (meta && meta.note) || "",
  };
  inv.cards = [card, ...inv.cards].slice(0, REWARD_INVENTORY_MAX);
  await rewardInventoryWrite(env, sid, inv);
  return card;
}

async function rewardClaimsRead(env, sid) {
  return (await rewardStateRead(env, sid)).claims;
}
async function rewardClaimsWrite(env, sid, claims) {
  if (env.BILLING) {
    try {
      const r = await billingCall(env, "rewardClaimsSet", { sid, claims });
      if (r && r.ok && r.claims && typeof r.claims === "object") return;
    } catch { /* 回退旧 KV */ }
  }
  await kvPutJSON(env, REWARD_CLAIMS_KEY + sid, claims);
}

/* ---------------- 权益卡任务（分阶段、可后台编辑；完成行为后免费领取，每项一次） ----------------
   奖励可以是权益卡、积分，或两者组合；后台 /guanli/ 的「任务」页可以增删改任务、
   调整阶段 / 条件 / 目标次数 / 奖励。配置存 rewards:taskcfg:v1，未配置时用下面的默认任务：
   - 新手任务（starter）：完善资料、设置头像、验证邮箱、填写个人网站、关注 3 位、发布首个产品、写悬赏反馈、邀请 1 位
   - 成长任务（growth）：关注 10/30 位、发布 3/5/10 个产品、助推自己的产品、邀请 3/10 位、解锁黄V认证
   - 社区共建（community）：悬赏反馈 3/10 条、反馈被采纳 1/3 次、参加擂台 1/3 次、发起悬赏 1/3 笔
   - 高阶任务（advanced）：每周擂台冠军、发布活动并通过审核 */
const REWARD_TASK_CFG_KEY = "rewards:taskcfg:v1";
const REWARD_TASK_STAGES = [
  { key: "starter", zh: "新手任务", en: "Getting started" },
  { key: "growth", zh: "成长任务", en: "Growth" },
  { key: "community", zh: "社区共建", en: "Community" },
  { key: "advanced", zh: "高阶任务", en: "Advanced" },
];
const REWARD_TASK_CONDITIONS = {
  profile: { zh: "完善个人资料（简介 + 头像或个人网站）", en: "Complete profile", unitZh: "", unitEn: "", action: "profile" },
  avatar: { zh: "设置个人头像", en: "Set an avatar", unitZh: "个", unitEn: "avatar", action: "profile" },
  email_verify: { zh: "验证邮箱", en: "Verify your email", unitZh: "", unitEn: "", action: "profile" },
  website: { zh: "填写个人网站", en: "Add a personal website", unitZh: "", unitEn: "", action: "profile" },
  verified: { zh: "解锁开发者黄V认证", en: "Unlock verified developer badge", unitZh: "", unitEn: "", action: "profile" },
  follow: { zh: "关注开发者", en: "Follow developers", unitZh: "位", unitEn: "developers", action: "creators" },
  publish: { zh: "发布产品并通过核验", en: "Publish verified products", unitZh: "个", unitEn: "products", action: "submit" },
  boost: { zh: "助推自己的产品", en: "Boost your own product", unitZh: "次", unitEn: "boosts", action: "boost" },
  invite: { zh: "邀请好友注册", en: "Invite friends", unitZh: "人", unitEn: "friends", action: "invite" },
  feedback: { zh: "给悬赏写反馈", en: "Reply to bounties", unitZh: "条", unitEn: "replies", action: "bounty" },
  feedback_accepted: { zh: "悬赏反馈被采纳", en: "Accepted bounty replies", unitZh: "条", unitEn: "accepted", action: "bounty" },
  arena_join: { zh: "报名参加每周擂台", en: "Join the weekly Arena", unitZh: "次", unitEn: "entries", action: "arena" },
  arena_win: { zh: "获得每周擂台冠军", en: "Win the weekly Arena", unitZh: "次", unitEn: "wins", action: "arena" },
  bounty_post: { zh: "发布悬赏", en: "Post a bounty", unitZh: "笔", unitEn: "bounties", action: "bounty" },
  event_host: { zh: "发布活动并通过审核", en: "Host a published event", unitZh: "场", unitEn: "events", action: "events" },
};
const DEFAULT_REWARD_TASKS = [
  {
    id: "profile",
    stage: "starter",
    condition: "profile",
    target: 1,
    enabled: true,
    title: "完善个人资料",
    titleEn: "Complete your profile",
    desc: "填写个人简介，并补充头像或个人网站任意一项",
    descEn: "Add a bio plus either an avatar or a personal website",
    reward: { type: "card", card: "ai10", points: 0 },
    value: 3,
    difficulty: 1,
  },
  {
    id: "avatar",
    stage: "starter",
    condition: "avatar",
    target: 1,
    enabled: true,
    title: "设置个人头像",
    titleEn: "Set an avatar",
    desc: "上传一张头像，让个人主页和产品页更容易被记住",
    descEn: "Upload an avatar so people remember you on your profile and products",
    reward: { type: "points", card: "", points: 50 },
    value: 2,
    difficulty: 1,
  },
  {
    id: "email_verify",
    stage: "starter",
    condition: "email_verify",
    target: 1,
    enabled: true,
    title: "验证邮箱",
    titleEn: "Verify your email",
    desc: "在账号设置里完成邮箱验证，账号更可信，也是黄V认证和活动报名的前提",
    descEn: "Verify your email in account settings to unlock the verified badge and event signups",
    reward: { type: "points", card: "", points: 50 },
    value: 2,
    difficulty: 1,
  },
  {
    id: "website",
    stage: "starter",
    condition: "website",
    target: 1,
    enabled: true,
    title: "填写个人网站",
    titleEn: "Add a personal website",
    desc: "在账号设置里补上个人网站或作品集链接，让别人更快认识你",
    descEn: "Add your personal site or portfolio link in account settings",
    reward: { type: "points", card: "", points: 50 },
    value: 2,
    difficulty: 1,
  },
  {
    id: "follow",
    stage: "starter",
    condition: "follow",
    target: 3,
    enabled: true,
    title: "关注 3 位开发者",
    titleEn: "Follow 3 developers",
    desc: "去世界 → 开发者，关注 3 位你感兴趣的独立开发者",
    descEn: "Follow 3 indie developers in World → Developers",
    reward: { type: "points", card: "", points: 50 },
    value: 2,
    difficulty: 1,
  },
  {
    id: "publish_first",
    stage: "starter",
    condition: "publish",
    target: 1,
    enabled: true,
    title: "发布首个产品并通过核验",
    titleEn: "Publish your first product",
    desc: "提交一个独立产品，核验上线后即可领取 100 积分",
    descEn: "Submit an indie product; once verified and listed, claim 100 points",
    reward: { type: "points", card: "", points: 100 },
    value: 4,
    difficulty: 2,
  },
  {
    id: "feedback",
    stage: "starter",
    condition: "feedback",
    target: 1,
    enabled: true,
    title: "给一条悬赏写反馈",
    titleEn: "Answer one bounty",
    desc: "在世界 → 悬赏给任意悬赏提交一条真实反馈",
    descEn: "Submit one genuine reply to any bounty in World → Bounties",
    reward: { type: "points", card: "", points: 100 },
    value: 3,
    difficulty: 2,
  },
  {
    id: "invite",
    stage: "starter",
    condition: "invite",
    target: 1,
    enabled: true,
    title: "邀请 1 位好友注册",
    titleEn: "Invite 1 friend",
    desc: "分享你的邀请链接，好友注册成功后即可领取",
    descEn: "Share your invite link; claim once a friend signs up",
    reward: { type: "points", card: "", points: 100 },
    value: 3,
    difficulty: 2,
  },
  {
    id: "follow_10",
    stage: "growth",
    condition: "follow",
    target: 10,
    enabled: true,
    title: "关注 10 位开发者",
    titleEn: "Follow 10 developers",
    desc: "把开发者名录里你感兴趣的人关注一遍，方便持续看到他们的产品",
    descEn: "Follow 10 indie developers so their new products keep showing up",
    reward: { type: "points", card: "", points: 100 },
    value: 2,
    difficulty: 2,
  },
  {
    id: "follow_30",
    stage: "growth",
    condition: "follow",
    target: 30,
    enabled: true,
    title: "关注 30 位开发者",
    titleEn: "Follow 30 developers",
    desc: "把开发者名录里大部分独立开发者都关注起来，持续跟踪他们的新作品",
    descEn: "Follow 30 indie developers to keep up with everything they ship",
    reward: { type: "points", card: "", points: 200 },
    value: 3,
    difficulty: 2,
  },
  {
    id: "publish_3",
    stage: "growth",
    condition: "publish",
    target: 3,
    enabled: true,
    title: "发布 3 个产品并通过核验",
    titleEn: "Publish 3 verified products",
    desc: "持续在 SolHub 收录 3 个自己的产品，丰富站内产品库",
    descEn: "List 3 of your own products on SolHub and pass verification",
    reward: { type: "both", card: "launch", points: 100 },
    value: 4,
    difficulty: 3,
  },
  {
    id: "publish",
    stage: "growth",
    condition: "publish",
    target: 5,
    enabled: true,
    title: "发布 5 个产品并通过核验",
    titleEn: "Publish 5 verified products",
    desc: "累计在 SolHub 收录 5 个自己的产品并通过核验，领取助推 24 小时卡",
    descEn: "List 5 of your own products on SolHub and pass verification to claim a 24h boost",
    reward: { type: "card", card: "boost24", points: 0 },
    value: 5,
    difficulty: 4,
  },
  {
    id: "publish_10",
    stage: "growth",
    condition: "publish",
    target: 10,
    enabled: true,
    title: "发布 10 个产品并通过核验",
    titleEn: "Publish 10 verified products",
    desc: "累计在 SolHub 收录 10 个自己的产品并通过核验，领取发布卡与 200 积分",
    descEn: "List 10 of your own products on SolHub and pass verification for a publish pass plus 200 pts",
    reward: { type: "both", card: "launch", points: 200 },
    value: 5,
    difficulty: 4,
  },
  {
    id: "invite_3",
    stage: "growth",
    condition: "invite",
    target: 3,
    enabled: true,
    title: "邀请 3 位好友注册",
    titleEn: "Invite 3 friends",
    desc: "邀请 3 位独立开发者朋友加入 SolHub",
    descEn: "Invite 3 indie developer friends to join SolHub",
    reward: { type: "points", card: "", points: 200 },
    value: 4,
    difficulty: 3,
  },
  {
    id: "invite_10",
    stage: "growth",
    condition: "invite",
    target: 10,
    enabled: true,
    title: "邀请 10 位好友注册",
    titleEn: "Invite 10 friends",
    desc: "把 SolHub 推荐给 10 位独立开发者朋友并完成注册，领取助推 24 小时卡",
    descEn: "Invite 10 indie developer friends who sign up and claim a 24h boost",
    reward: { type: "card", card: "boost24", points: 0 },
    value: 5,
    difficulty: 4,
  },
  {
    id: "verified",
    stage: "growth",
    condition: "verified",
    target: 1,
    enabled: true,
    title: "解锁开发者黄V认证",
    titleEn: "Unlock the verified developer badge",
    desc: "完成邮箱验证并发布至少 1 个产品，黄V认证自动点亮",
    descEn: "Verify your email and list at least one product to light up the badge",
    reward: { type: "points", card: "", points: 100 },
    value: 4,
    difficulty: 2,
  },
  {
    id: "boost",
    stage: "growth",
    condition: "boost",
    target: 1,
    enabled: true,
    title: "助推自己的产品 1 次",
    titleEn: "Boost your product once",
    desc: "在发射台用积分或助推卡给自己的产品开启一次助推，让更多开发者看到",
    descEn: "Boost one of your products in the product directory with points or a boost card",
    reward: { type: "points", card: "", points: 100 },
    value: 3,
    difficulty: 2,
  },
  {
    id: "feedback_3",
    stage: "community",
    condition: "feedback",
    target: 3,
    enabled: true,
    title: "给悬赏写 3 条反馈",
    titleEn: "Reply to 3 bounties",
    desc: "认真给 3 条悬赏写出可执行的反馈，帮独立开发者改进产品",
    descEn: "Write 3 useful replies to bounties and help indie makers improve",
    reward: { type: "points", card: "", points: 200 },
    value: 4,
    difficulty: 2,
  },
  {
    id: "feedback_10",
    stage: "community",
    condition: "feedback",
    target: 10,
    enabled: true,
    title: "给悬赏写 10 条反馈",
    titleEn: "Reply to 10 bounties",
    desc: "持续给站内悬赏写出可执行的反馈，累计 10 条即可领取 300 积分",
    descEn: "Keep writing useful replies to bounties — 10 replies earn 300 pts",
    reward: { type: "points", card: "", points: 300 },
    value: 5,
    difficulty: 3,
  },
  {
    id: "feedback_accepted",
    stage: "community",
    condition: "feedback_accepted",
    target: 1,
    enabled: true,
    title: "悬赏反馈被采纳 1 次",
    titleEn: "Get one bounty reply accepted",
    desc: "你的反馈被悬赏发布者采纳，说明它真的解决了问题",
    descEn: "Have one of your bounty replies accepted by the product owner",
    reward: { type: "card", card: "bounty", points: 0 },
    value: 5,
    difficulty: 3,
  },
  {
    id: "feedback_accepted_3",
    stage: "community",
    condition: "feedback_accepted",
    target: 3,
    enabled: true,
    title: "悬赏反馈被采纳 3 次",
    titleEn: "Get 3 bounty replies accepted",
    desc: "累计 3 条反馈被悬赏发布者采纳，领取助推 24 小时卡",
    descEn: "Have 3 of your bounty replies accepted to claim a 24h boost",
    reward: { type: "card", card: "boost24", points: 0 },
    value: 5,
    difficulty: 4,
  },
  {
    id: "arena_join",
    stage: "community",
    condition: "arena_join",
    target: 1,
    enabled: true,
    title: "参加 1 次每周擂台",
    titleEn: "Join the weekly Arena once",
    desc: "带一个自己的产品报名每周新品擂台，和其他产品比一比本周新增收藏",
    descEn: "Enter one of your products into the weekly Arena",
    reward: { type: "points", card: "", points: 100 },
    value: 4,
    difficulty: 2,
  },
  {
    id: "arena_join_3",
    stage: "community",
    condition: "arena_join",
    target: 3,
    enabled: true,
    title: "参加 3 次每周擂台",
    titleEn: "Join 3 weekly Arenas",
    desc: "连续带产品参加 3 期每周新品擂台，累计领取 300 积分",
    descEn: "Enter your products into 3 weekly Arenas to earn 300 pts",
    reward: { type: "points", card: "", points: 300 },
    value: 5,
    difficulty: 3,
  },
  {
    id: "bounty_post",
    stage: "community",
    condition: "bounty_post",
    target: 1,
    enabled: true,
    title: "发起 1 笔悬赏",
    titleEn: "Post one bounty",
    desc: "在悬赏里托管积分，用真实反馈来打磨你的产品",
    descEn: "Post a bounty with escrowed points to collect real feedback",
    reward: { type: "points", card: "", points: 100 },
    value: 4,
    difficulty: 2,
  },
  {
    id: "bounty_post_3",
    stage: "community",
    condition: "bounty_post",
    target: 3,
    enabled: true,
    title: "发起 3 笔悬赏",
    titleEn: "Post 3 bounties",
    desc: "为产品或社区累计发起 3 笔悬赏，用真实反馈打磨作品",
    descEn: "Post 3 bounties to collect real feedback for your products",
    reward: { type: "points", card: "", points: 200 },
    value: 5,
    difficulty: 3,
  },
  {
    id: "arena_win",
    stage: "advanced",
    condition: "arena_win",
    target: 1,
    enabled: true,
    title: "获得 1 次每周擂台冠军",
    titleEn: "Win the weekly Arena once",
    desc: "在每周新品擂台里拿下本周新增收藏第一",
    descEn: "Finish first in a weekly Arena with the most new favorites",
    reward: { type: "card", card: "boost24", points: 0 },
    value: 5,
    difficulty: 5,
  },
  {
    id: "event_host",
    stage: "advanced",
    condition: "event_host",
    target: 1,
    enabled: true,
    title: "发布 1 场活动并通过审核",
    titleEn: "Host a published event",
    desc: "在活动页发起一场活动（招募 / 比赛 / 工作坊 / 聚会），审核通过后公开",
    descEn: "Host an event (recruiting, contest, workshop or meetup) and get it approved",
    reward: { type: "points", card: "", points: 500 },
    value: 5,
    difficulty: 5,
  },
];

function rewardTaskRewardView(reward) {
  const r = reward && typeof reward === "object" ? reward : {};
  const cardDef = r.card ? rewardItemOf(r.card) : null;
  const points = Math.max(0, Math.floor(Number(r.points) || 0));
  const zhParts = [];
  const enParts = [];
  if (cardDef) {
    zhParts.push(cardDef.zh);
    enParts.push(cardDef.en);
  }
  if (points > 0) {
    zhParts.push(`${points} 积分`);
    enParts.push(`${points} pts`);
  }
  return {
    type: ["card", "points", "both"].includes(r.type) ? r.type : cardDef ? "card" : "points",
    card: cardDef ? cardDef.key : "",
    key: cardDef ? cardDef.key : "",
    points,
    name: zhParts.join(" + "),
    nameEn: enParts.join(" + "),
    desc: cardDef ? cardDef.descZh : "",
    descEn: cardDef ? cardDef.descEn : "",
    cost: (cardDef ? cardDef.cost : 0) + points,
  };
}

function rewardTaskCleanReward(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const type = ["card", "points", "both"].includes(r.type) ? r.type : "card";
  const cardDef = r.card ? rewardItemOf(r.card) : null;
  const points = Math.max(0, Math.min(100000, Math.floor(Number(r.points) || 0)));
  if (type === "card" && !cardDef) return null;
  if (type === "points" && points <= 0) return null;
  if (type === "both" && (!cardDef || points <= 0)) return null;
  return {
    type,
    card: type === "points" ? "" : cardDef.key,
    points: type === "card" ? 0 : points,
  };
}

function rewardTaskCleanDef(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").trim().toLowerCase();
  if (!/^[a-z0-9_]{2,32}$/.test(id)) return null;
  const condition = Object.prototype.hasOwnProperty.call(REWARD_TASK_CONDITIONS, raw.condition) ? raw.condition : "";
  if (!condition) return null;
  const cond = REWARD_TASK_CONDITIONS[condition];
  const target = Math.max(1, Math.min(1000, Math.floor(Number(raw.target) || 1)));
  const stage = REWARD_TASK_STAGES.some((s) => s.key === raw.stage) ? raw.stage : "starter";
  const title = String(raw.title || "").trim().slice(0, 80) || cond.zh;
  const titleEn = String(raw.titleEn || "").trim().slice(0, 80) || cond.en;
  const desc = String(raw.desc || "").trim().slice(0, 240);
  const descEn = String(raw.descEn || "").trim().slice(0, 240);
  const reward = rewardTaskCleanReward(raw.reward);
  if (!reward) return null;
  const clamp15 = (v) => Math.max(1, Math.min(5, Math.floor(Number(v) || 1)));
  return {
    id,
    stage,
    condition,
    target,
    enabled: raw.enabled !== false,
    title,
    titleEn,
    desc,
    descEn,
    reward,
    value: clamp15(raw.value || 1),
    difficulty: clamp15(raw.difficulty || 1),
  };
}

/** 读取任务配置：后台保存过就用保存的，否则用默认任务 */
async function rewardTasksConfigRead(env) {
  const saved = await kvGetJSON(env, REWARD_TASK_CFG_KEY, null, true).catch(() => null);
  if (saved && Array.isArray(saved.tasks)) {
    const seen = new Set();
    const out = [];
    for (const raw of saved.tasks) {
      const t = rewardTaskCleanDef(raw);
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
      if (out.length >= 50) break;
    }
    return out;
  }
  return DEFAULT_REWARD_TASKS.map((t) => ({ ...t, reward: { ...t.reward } }));
}

/** 汇总当前用户各项行为进度（一次并发读完，供所有条件复用） */
async function rewardTaskProgressMap(env, identity, actor) {
  const sid = actor.sid;
  const uid = identityUid(identity);
  const handle = normalizeHandle(actor.handle);
  const [userRaw, followingRaw, community, bounties, invitedRaw, arenaWeeks, eventsRaw, boostsRaw] = await Promise.all([
    kvGetJSON(env, `user:${sid}`, null, true),
    kvGetJSON(env, `following:${sid}`, [], true),
    readCommunity(env),
    readBounties(env),
    kvGetJSON(env, invitedKey(sid), [], true).catch(() => []),
    readArenaWeeks(env).catch(() => ({})),
    kvGetJSON(env, EVENTS_KEY, [], true).catch(() => []),
    readBoosts(env).catch(() => []),
  ]);
  const u = (identity && identity.user) || userRaw || {};
  const bio = String(u.bio || "").trim();
  const hasAvatar = !!(u.hasAvatar || u.avatar);
  const website = String(u.website || "").trim();
  const profileReady = bio.length > 0 && (hasAvatar || website.length > 0);

  const following = Array.isArray(followingRaw)
    ? new Set(followingRaw.map((x) => normalizeHandle(typeof x === "string" ? x : (x && x.handle) || "")).filter(Boolean)).size
    : 0;

  const publishedSlugs = new Set();
  for (const p of Array.isArray(community) ? community : []) {
    if (!p || !p.slug || publishedSlugs.has(p.slug)) continue;
    if (p.hidden || catalogKind(p) !== "indie" || p.isDemo) continue;
    const ownedByUid = !!(uid && p.ownerUid && String(p.ownerUid).toLowerCase() === uid);
    const ownedByHandle = !p.ownerUid && !!(handle && p.submittedBy && normalizeHandle(p.submittedBy) === handle);
    if (!ownedByUid && !ownedByHandle) continue;
    if (String(p.verificationStatus || "verified") === "verified") publishedSlugs.add(p.slug);
  }

  let feedbackCount = 0;
  let acceptedCount = 0;
  let bountyPostCount = 0;
  for (const b of Array.isArray(bounties) ? bounties : []) {
    if (!b) continue;
    const ownsBounty =
      !!(uid && b.ownerUid && String(b.ownerUid).toLowerCase() === uid) ||
      !!(sid && b.owner && String(b.owner).toLowerCase() === String(sid).toLowerCase()) ||
      !!(handle && b.ownerHandle && normalizeHandle(b.ownerHandle) === handle);
    if (ownsBounty) bountyPostCount += 1;
    if (!Array.isArray(b.replies)) continue;
    for (const r of b.replies) {
      if (!r) continue;
      const byUid = !!(uid && r.userUid && String(r.userUid).toLowerCase() === uid);
      const byHandle = !!(handle && r.userHandle && normalizeHandle(r.userHandle) === handle);
      const byLogin = !!(r.user && sid && String(r.user).toLowerCase() === String(sid).toLowerCase());
      if (!byUid && !byHandle && !byLogin) continue;
      feedbackCount += 1;
      if (r.accepted === true) acceptedCount += 1;
    }
  }

  const invited = Array.isArray(invitedRaw) ? invitedRaw.filter(Boolean).length : 0;

  let boostCount = 0;
  for (const b of Array.isArray(boostsRaw) ? boostsRaw : []) {
    if (!b) continue;
    const mine =
      !!(uid && b.ownerUid && String(b.ownerUid).toLowerCase() === uid) ||
      !!(sid && b.owner && String(b.owner).toLowerCase() === String(sid).toLowerCase()) ||
      !!(handle && b.ownerHandle && normalizeHandle(b.ownerHandle) === handle);
    if (mine) boostCount += 1;
  }

  let arenaJoinCount = 0;
  let arenaWinCount = 0;
  for (const wk of Object.values(arenaWeeks && typeof arenaWeeks === "object" ? arenaWeeks : {})) {
    if (!wk) continue;
    const entries = Array.isArray(wk.entries) ? wk.entries : [];
    for (const e of entries) {
      if (!e) continue;
      const mine =
        !!(uid && e.ownerUid && String(e.ownerUid).toLowerCase() === uid) ||
        !!(sid && e.owner && String(e.owner).toLowerCase() === String(sid).toLowerCase()) ||
        !!(handle && e.ownerHandle && normalizeHandle(e.ownerHandle) === handle);
      if (mine) arenaJoinCount += 1;
    }
    if (wk.winner && handle && normalizeHandle(wk.winner.ownerHandle) === handle) arenaWinCount += 1;
  }

  let eventHostCount = 0;
  for (const e of Array.isArray(eventsRaw) ? eventsRaw : []) {
    if (!e) continue;
    if (!(e.status === "published" || e.reviewStatus === "approved")) continue;
    if (handle && e.ownerHandle && normalizeHandle(e.ownerHandle) === handle) eventHostCount += 1;
  }

  const verifiedBadge = !!(u.verified === true || (u.emailVerified && publishedSlugs.size >= 1));
  return {
    profile: profileReady ? 1 : 0,
    avatar: hasAvatar ? 1 : 0,
    email_verify: u.emailVerified === true ? 1 : 0,
    website: website.length > 0 ? 1 : 0,
    verified: verifiedBadge ? 1 : 0,
    follow: following,
    publish: publishedSlugs.size,
    boost: boostCount,
    invite: invited,
    feedback: feedbackCount,
    feedback_accepted: acceptedCount,
    arena_join: arenaJoinCount,
    arena_win: arenaWinCount,
    bounty_post: bountyPostCount,
    event_host: eventHostCount,
  };
}

/** 读取当前用户各项任务进度并生成任务列表（已领取 / 可领取 / 进行中） */
async function rewardTaskSnapshot(env, identity, actor) {
  const [defs, claims, progress] = await Promise.all([
    rewardTasksConfigRead(env),
    rewardClaimsRead(env, actor.sid),
    rewardTaskProgressMap(env, identity, actor),
  ]);
  const enabled = defs.filter((t) => t.enabled !== false);
  return enabled.map((t) => {
    const cond = REWARD_TASK_CONDITIONS[t.condition] || REWARD_TASK_CONDITIONS.profile;
    const p = Math.max(0, Number(progress[t.condition]) || 0);
    const claimed = claims[t.id] || null;
    const status = claimed ? "claimed" : p >= t.target ? "claimable" : "todo";
    return {
      id: t.id,
      stage: t.stage,
      condition: t.condition,
      action: cond.action,
      item: t.reward.card || "",
      reward: rewardTaskRewardView(t.reward),
      title: t.title,
      titleEn: t.titleEn,
      desc: t.desc,
      descEn: t.descEn,
      target: t.target,
      progress: Math.min(p, t.target),
      rawProgress: p,
      unit: cond.unitZh,
      unitEn: cond.unitEn,
      value: t.value,
      difficulty: t.difficulty,
      status,
      claimedAt: claimed && claimed.at ? claimed.at : "",
    };
  });
}

/** 未登录访客的任务预览：只展示任务定义与奖励规则，不暴露个人进度 */
async function rewardTaskPreview(env) {
  const defs = await rewardTasksConfigRead(env);
  return defs
    .filter((t) => t.enabled !== false)
    .map((t) => {
      const cond = REWARD_TASK_CONDITIONS[t.condition] || REWARD_TASK_CONDITIONS.profile;
      return {
        id: t.id,
        stage: t.stage,
        condition: t.condition,
        action: cond.action,
        item: t.reward.card || "",
        reward: rewardTaskRewardView(t.reward),
        title: t.title,
        titleEn: t.titleEn,
        desc: t.desc,
        descEn: t.descEn,
        target: t.target,
        progress: 0,
        rawProgress: 0,
        unit: cond.unitZh,
        unitEn: cond.unitEn,
        value: t.value,
        difficulty: t.difficulty,
        status: "login_required",
        claimedAt: "",
      };
    });
}

function rewardTaskDefFrom(defs, id) {
  return (Array.isArray(defs) ? defs : []).find((t) => t.id === id) || null;
}

/** 全量构建一次名录（含封禁过滤）。只在缓存过期时执行。 */
/** 测试 / 自动化账号：不进公开开发者名录（例如 solhubwork_* 自动注册的测试号） */
function isTestAccountLogin(login) {
  const v = String(login || "").toLowerCase();
  return v.startsWith("solhubwork_") || /^(test|demo|qa)[_-]?\d*$/.test(v);
}

async function buildCreatorsList(env, imgBase) {
  const [records, community, index, hostedIndex] = await Promise.all([
    readUserRecordsCached(env),
    readCommunity(env),
    readProductIndex(env),
    hostedIndexRead(env),
  ]);
  const { idx, emailKeys, ghKeys, raws } = records;
  const all = [];
  const seen = new Set();
  raws.forEach((raw, i) => {
    if (!raw) return;
    let u;
    try { u = JSON.parse(raw); } catch { return; }
    const isEmail = i < emailKeys.length;
    /* 对外只露 handle / GitHub 用户名，邮箱不参与展示 */
    const login = isEmail
      ? (u.handle || handleFromEmail(u.email || (emailKeys[i] || "").slice(5)))
      : ghKeys[i - emailKeys.length];
    if (!login || seen.has(login)) return;
    if (isTestAccountLogin(login)) return;
    seen.add(login);
    const name = u.displayName || login;
    /* 官方/编辑部账号只统计独立产品：不把大厂产品、认领项或历史托管工具混进收录数 */
    const isOfficialAccount = !!(u.official || login === "solhub" || login === "solhub_editor");
    const products = mergeProducts(
      productsOf(community, login),
      isOfficialAccount ? [] : allClaimedSlugs(index, login, u),
      index,
    );
    const toolCount = isOfficialAccount ? 0 : hostedCardsOf(hostedIndex, login, imgBase).length;
    /* 不做「未验证/空资料」过滤：除已删除的测试账号外，所有真实注册用户都进名录 */
    all.push({
      login,
      name,
      /* 头像外置后这里只发短链接，列表 JSON 里不再有图片字节 */
      avatar: avatarUrl(imgBase, login, u.avatar, u.hasAvatar),
      bio: u.bio || "",
      website: u.website || "",
      location: u.location || "",
      joinedAt: u.createdAt || "",
      verified: !!u.verified,
      /* 蓝V：官方账号（solhub / solhub_editor），与创作者的黄V分开 */
      official: !!u.official,
      /* 编辑部代收录账号单独标注，避免被当成个人开发者排行 */
      editorial: login === "solhub_editor",
      productCount: products.length + toolCount,
      /* 仅内部用于区分邮箱注册用户与 GitHub 账号，接口返回前会移除 */
      _email: isEmail,
    });
  });

  /* 列表按「有作品优先 → 认证优先 → 先加入优先」排，空白账号沉底 */
  all.sort((a, b) =>
    b.productCount - a.productCount ||
    Number(b.verified) - Number(a.verified) ||
    String(a.joinedAt).localeCompare(String(b.joinedAt)),
  );

  /* 封禁名单随索引一起读，构建名录时不再逐个 get ban:* */
  const banned = new Set(idx.bans);
  return all.filter((x) => !banned.has(String(x.login).toLowerCase()));
}

/** 重建整包快照并写入单个 KV 键（名录 + 公开账号统计）。 */
async function refreshCreatorsSnapshot(env, imgBase) {
  const list = await buildCreatorsList(env, imgBase);
  const stats = creatorsPublicStats(list);
  creatorsCache = { at: Date.now(), list };
  creatorsSnapshotDirty = false;
  const snap = { builtAt: new Date().toISOString(), stats, list };
  try {
    /* 每小时定时任务会重建快照：内容没变就不写 KV，避免一天白白多出 24 次写入 */
    const prev = await kvGetJSON(env, CREATORS_SNAPSHOT_KEY, null);
    const same = prev && JSON.stringify(prev.stats || null) === JSON.stringify(stats)
      && JSON.stringify(prev.list || null) === JSON.stringify(list);
    if (!same) await kvPutJSON(env, CREATORS_SNAPSHOT_KEY, snap);
  } catch (err) {
    console.warn("[creators] snapshot save failed:", String((err && err.message) || err));
  }
  return snap;
}

/** 读整包快照：平时只读 public:creators:v1 一个键；缺失或本实例写入变更后重建一次。 */
async function readCreatorsSnapshot(env, imgBase) {
  if (creatorsSnapshotDirty) return refreshCreatorsSnapshot(env, imgBase);
  const raw = await kvGetJSON(env, CREATORS_SNAPSHOT_KEY, null);
  if (raw && Array.isArray(raw.list)) {
    const list = raw.list;
    const stats = raw.stats && typeof raw.stats === "object" ? raw.stats : creatorsPublicStats(list);
    return { builtAt: raw.builtAt || "", stats, list };
  }
  return refreshCreatorsSnapshot(env, imgBase);
}

async function creatorsList(env, imgBase) {
  const now = Date.now();
  if (creatorsCache && now - creatorsCache.at < CREATORS_TTL_MS) return creatorsCache.list;
  const snap = await readCreatorsSnapshot(env, imgBase);
  creatorsCache = { at: now, list: snap.list };
  return snap.list;
}

/** 账号口径：与名录列表一致，官方/编辑部账号也计入，避免总数与列表对不上 */
function creatorsPublicStats(list) {
  const all = Array.isArray(list) ? list : [];
  const emailUsers = all.filter((c) => c && c._email === true);
  return {
    registeredUsers: emailUsers.length,
    developers: emailUsers.filter((c) => c.productCount > 0).length,
    officialAccounts: all.filter((c) => c && c.official).length,
    /* 已认证开发者（非官方账号）：首页开发者墙展示口径 */
    verifiedDevelopers: all.filter((c) => c && c.verified && !c.official).length,
  };
}

/** 公开产品口径：与 /community、/launchpad 一致，排除 hidden 与已下架的大厂产品；用户提交与编辑部自动收录分开 */
function publicProductStats(community) {
  const visible = (Array.isArray(community) ? community : []).filter((p) => isListedProduct(p));
  let indie = 0;
  let company = 0;
  let official = 0;
  let userSubmitted = 0;
  let editorial = 0;
  let indieUserSubmitted = 0;
  let indieEditorial = 0;
  for (const p of visible) {
    const kind = catalogKind(p);
    const isEditorial = p.submittedBy === "solhub_editor";
    if (kind === "company") company += 1;
    else if (kind === "official") official += 1;
    else indie += 1;
    if (isEditorial) {
      editorial += 1;
      if (kind === "indie") indieEditorial += 1;
    } else {
      userSubmitted += 1;
      if (kind === "indie") indieUserSubmitted += 1;
    }
  }
  return {
    total: visible.length,
    indie,
    company,
    official,
    userSubmitted,
    editorial,
    indieUserSubmitted,
    indieEditorial,
  };
}

async function publicSiteStats(env, imgBase) {
  const [snap, community] = await Promise.all([
    readCreatorsSnapshot(env, imgBase),
    readCommunity(env),
  ]);
  return {
    ...(snap.stats || creatorsPublicStats(snap.list)),
    products: publicProductStats(community),
  };
}

/* ---------------- 主路由 ---------------- */

/* 托管工具 ID：8 位小写字母数字，用于 /tools/?id= 与 /hosted/<id> */
function hostedToolId() {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}

/* 托管工具公开目录索引 hosted:index:v1 —— 数组形式，只存元信息（无 html、无 owner）。
   上限 500 条，超出丢最旧的；产品页列表只读这一个键。 */
/* ---------------- 全站流量快照（首页「数据溯源」展示） ----------------
   数据来自 Cloudflare 官方 GraphQL Analytics API（近 30 天，含当天 UTC）：
   - 独立访客：各时间段按 clientIp 去重后的并集数量（与 CF 后台「唯一访问者」同口径）
   - 请求数：页面、脚本、图片与接口等总请求数
   只把聚合结果写入 KV，不保存任何访客 IP；每 6 小时刷新一次，首页只读快照。 */
const SITE_TRAFFIC_KEY = "site:traffic:v1";
const SITE_TRAFFIC_TTL_MS = 6 * 60 * 60 * 1000;
const SITE_TRAFFIC_DAYS = 30;

const CLICKS_KEY = "stats:clicks:v1";
/* 收藏数（公开可见）与点击统计、擂台已验证收藏计数现在都存账务 DO（见 billing.js），
   不再每条点击/收藏写 KV；下面两个旧 KV 键仅用于首次迁移读取。 */
const FAVS_KEY = "stats:favs:v1";

/* ---------------- 积分与邀请（v1） ----------------
   存储（全部落在 kv，键名带前缀方便按人清理）：
     ref:code:<CODE>     → 邀请人 sid（反查用，唯一占用）
     ref:sid:<sid>       → { code } 缓存，避免每次重算
     ref:claim:<sid>     → 被邀请人的领取标记（一人一生一次，天然去重）
     ref:invited:<sid>   → 邀请人已拉到的人 [{ login, at }]
     wallet:<sid>        → { balance, spent, earned }
     wallet:ledger:<sid> → 明细数组（新的在前，最多 LEDGER_MAX 条）

   为什么码是「算出来的」而不是随机发：同一个账号无论从哪儿重算都是同一个码，
   不需要额外发码流程，也不会因为清缓存换浏览器就变成另一个码。 */
const INVITE_POINTS = 200;
/* 广告位：左右两栏各 6 个固定位置（1 = 最上方），越靠上价格越高，左右同价。
   位置分三档：顶部首位 / 靠前推荐位（2–3 格）/ 标准位（4–6 格）；
   时长 7 / 15 / 30 天，用户用积分购买。 */
const AD_PRICE = 1200; // 起售价（标准位 7 天）
const AD_DAYS = 7;
const ADS_KEY = "ads:slots:v1";
const ADS_MAX_ACTIVE = 6;
const AD_TIERS = [
  {
    key: "top",
    minPos: 1,
    maxPos: 1,
    packages: [
      { days: 7, price: 1800 },
      { days: 15, price: 3200 },
      { days: 30, price: 5600 },
    ],
  },
  {
    key: "front",
    minPos: 2,
    maxPos: 3,
    packages: [
      { days: 7, price: 1500 },
      { days: 15, price: 2700 },
      { days: 30, price: 4800 },
    ],
  },
  {
    key: "standard",
    minPos: 4,
    maxPos: 6,
    packages: [
      { days: 7, price: 1200 },
      { days: 15, price: 2200 },
      { days: 30, price: 3900 },
    ],
  },
];

/* 老记录没有 side 字段：统一按右栏处理，保证已投的还在右栏正常展示 */
function adSide(a) {
  return a && a.side === "left" ? "left" : "right";
}
function adTierForPos(pos) {
  const n = Math.floor(Number(pos));
  if (!Number.isFinite(n) || n < 1 || n > ADS_MAX_ACTIVE) return null;
  return AD_TIERS.find((t) => n >= t.minPos && n <= t.maxPos) || null;
}
function adPackageForPos(pos, days) {
  const tier = adTierForPos(pos);
  if (!tier) return null;
  const n = Number(days);
  return tier.packages.find((p) => p.days === n) || null;
}
function adStoredPos(a) {
  const n = Math.floor(Number(a && a.pos));
  return Number.isFinite(n) && n >= 1 && n <= ADS_MAX_ACTIVE ? n : 0;
}
function adTierPayload() {
  return AD_TIERS.map((t) => ({ key: t.key, minPos: t.minPos, maxPos: t.maxPos, packages: t.packages }));
}
/* 计算一栏在投广告的实际展示位置：自带 pos 的按 pos 占位；老数据没 pos 的按到期时间倒序补进空位。
   返回按 pos 升序（1 在最上）。 */
/* ---------------- 赞助位新年活动（2026-12-28 ~ 2027-01-07，北京时间） ----------------
   1) 首投 5 折：仅 7 天档、限前 12 名、每个账号一生一次；
   2) 买长送长：15 天送 5 天（实得 20 天）、30 天送 12 天（实得 42 天）；
   3) 用 7 天投放卡投放再送 3 天（实得 10 天）。 */
const AD_CAMPAIGN = {
  key: "new-year-2027",
  startsAt: "2026-12-27T16:00:00.000Z",
  endsAt: "2027-01-07T16:00:00.000Z",
  first50: { discount: 0.5, days: 7, total: 12 },
  bonusDays: { 15: 5, 30: 12 },
  cardBonusDays: 3,
  stateKey: "ads:campaign:new-year-2027:v1",
};
function adCampaignActive(now = Date.now()) {
  const t = Number(now);
  return Number.isFinite(t) && t >= Date.parse(AD_CAMPAIGN.startsAt) && t < Date.parse(AD_CAMPAIGN.endsAt);
}
function adCampaignBonusDays(days, now = Date.now()) {
  if (!adCampaignActive(now)) return 0;
  return Number(AD_CAMPAIGN.bonusDays[Number(days)] || 0);
}
function adFirst50MarkerKey(identity) {
  const raw = String(identityUid(identity) || (identity && (identity.sid || identity.login)) || "").slice(0, 120);
  return `ad:promo:first50:${AD_CAMPAIGN.key}:${raw}`;
}
async function readAdCampaignState(env) {
  try {
    const state = await kvGetJSON(env, AD_CAMPAIGN.stateKey, null);
    const used = Math.max(0, Math.floor(Number(state && state.used) || 0));
    return { used };
  } catch {
    return { used: 0 };
  }
}
async function writeAdCampaignState(env, state) {
  try {
    await kvPutJSON(env, AD_CAMPAIGN.stateKey, state);
  } catch { /* 配额计数写失败不影响本次投放 */ }
}

function adLivePositions(ads, side) {
  const now = Date.now();
  const live = (Array.isArray(ads) ? ads : []).filter(
    (a) => a && a.endAt && !a.offlineAt && new Date(a.endAt).getTime() > now && adSide(a) === side,
  );
  const byEnd = [...live].sort((a, b) => new Date(b.endAt).getTime() - new Date(a.endAt).getTime());
  const assigned = new Map();
  const used = new Set();
  for (const a of byEnd) {
    const p = adStoredPos(a);
    if (p && !used.has(p)) {
      used.add(p);
      assigned.set(a.id, p);
    }
  }
  for (const a of byEnd) {
    if (assigned.has(a.id)) continue;
    for (let p = 1; p <= ADS_MAX_ACTIVE; p++) {
      if (!used.has(p)) {
        used.add(p);
        assigned.set(a.id, p);
        break;
      }
    }
  }
  return live
    .map((ad) => ({ ad, pos: assigned.get(ad.id) || 0 }))
    .filter((x) => x.pos > 0)
    .sort((a, b) => a.pos - b.pos);
}
/* 赞助卡可以投放产品 / 开发者主页 / 活动 / 悬赏：老记录没有 targetType 时按产品处理 */
function adTargetType(v) {
  const t = typeof v === "string" ? v : v && v.targetType;
  return t === "developer" || t === "event" || t === "bounty" ? t : "product";
}
function bountyAdOpen(b, now = Date.now()) {
  return !!b && b.status === "open" && Number(b.remaining) > 0 && Date.parse(b.expiresAt || "") > now;
}
/* 悬赏卡：标题 + 奖励/名额摘要 + 关联产品图标（没有就用首字占位） */
function bountyAdTarget(b) {
  const unit = Number(b.unit) || 0;
  const remaining = Number(b.remaining) || 0;
  const desc = String(b.desc || "").trim().slice(0, 120);
  return {
    slug: b.id,
    name: b.title || "悬赏",
    desc: `悬赏 ${unit} 积分/条 · 还剩 ${remaining} 个名额${desc ? ` · ${desc}` : ""}`.slice(0, 140),
    descEn: `${unit} pts per reply · ${remaining} slots left${desc ? ` · ${desc}` : ""}`.slice(0, 160),
    icon: absIcon(b.productIcon),
    url: `${SITE_BASE}/world/?tab=bounty`,
  };
}

/* 赞助位点击统计：只记真实点击，不再做页面曝光埋点。
   数据落在账务 DO 的原子存储里（不占 KV 每日 1000 次写入额度）。
   这里只负责按 adId 读回点击计数。 */
function sponsorAdClicks(clk, id) {
  return Math.max(0, Math.floor(Number(clk && clk[id]) || 0));
}
async function readSponsorClicks(env) {
  if (!env.BILLING) return {};
  try {
    const r = await billingCall(env, "sponsorStats", {});
    return r && r.clk && typeof r.clk === "object" ? r.clk : {};
  } catch {
    return {};
  }
}

/* ---------------- 上架配额（前 N 个免费，超出每个收积分） ----------------
   口径：每个账号名下「当前在架」的产品数（社区提交 + 托管工具），
   不是历史累计——删掉一个就腾出一个免费名额，避免误删或换产品被永久惩罚。
   免费额度与单价都放这里，前后端共用同一组常量（前端通过 /quota 读）。 */
const FREE_PRODUCT_QUOTA = 3;
const EXTRA_PRODUCT_PRICE = 200;

/**
 * 计算某账号当前在架的产品数（社区提交 + 托管工具）。
 * sid 用登录身份（email），社区产品归属用的是 handle —— 两者必须分别传。
 */
async function ownedProductCount(env, sid, handle, knownIdentity) {
  const [community, hosted] = await Promise.all([
    readCommunity(env),
    kvGetJSON(env, `hosted:user:${sid}`, []) || [],
  ]);
  /* 调用方（/quota）已经拿到登录态时直接复用，避免重复读 user:* 与别名解析 */
  let identity = knownIdentity || null;
  if (!identity && isEmailLogin(sid)) {
    const email = (await resolveCurrentEmail(env, sid)) || sid;
    const user = await kvGetJSON(env, `user:${email}`, null, true);
    const uid = user ? await ensureUserUid(env, email, user) : "";
    identity = { type: "email", uid, login: email, user: { ...(user || {}), handle: handle || user?.handle || "" } };
  }
  let communityCount = 0;
  if (identity) {
    for (const p of community) {
      if (await communityProductOwnedBy(env, p, identity)) communityCount += 1;
    }
  } else {
    communityCount = community.filter((p) => p && p.submittedBy === handle).length;
  }
  const hostedCount = Array.isArray(hosted) ? hosted.length : 0;
  return { total: communityCount + hostedCount, communityCount, hostedCount };
}

/* 黄V自动点亮门槛：邮箱已验证 + 名下作品（社区产品 + 托管工具）满 1 个。
   2026-12-06 从 10 降到 1：新用户传第一个产品 + 验邮箱就能亮，别再等凑十个。 */
const VERIFIED_BADGE_WORKS = 1;

/**
 * 黄V判定，幂等。两个触发时机都要走这里：
 *   1) 提交成功（作品数可能刚够 10）；2) 邮箱验证完成（邮箱可能最后才验）。
 * 已点亮的不重复写；管理员后台手动设置的 verified 也照常保留。
 */
async function maybeGrantVerifiedBadge(env, sid, handle) {
  try {
    const key = isEmailLogin(sid) ? `user:${sid}` : `profile:${sid}`;
    const u = await kvGetJSON(env, key, null, true);
    if (!u || u.verified || !u.emailVerified) return false;
    const owned = await ownedProductCount(env, sid, handle || u.handle || "");
    if (owned.total < VERIFIED_BADGE_WORKS) return false;
    const nextRec = { ...u, verified: true, verifiedAt: new Date().toISOString().slice(0, 10) };
    delete nextRec.verifiedBy; /* 自动点亮的不需要记录管理员 */
    const next = JSON.stringify(nextRec);
    await env.PROFILES.put(key, next);
    await cacheWrite(env, key, next);
    dropCreatorsCache();
    return true;
  } catch {
    /* 徽章点亮失败不影响提交/验证结果，下次任一条件再次触发会补判 */
    return false;
  }
}

/**
 * 上架收费判定。返回 { charge, reason }：
 *   charge = 本次应扣积分（0 = 免费额度内）；reason = 超额 / 余额不足的中文提示。
 * 在真正写入产品前调用；调用方负责 addPoints 扣费。
 */
async function submitQuotaCheck(env, sid, handle, ownedOverride) {
  const owned = ownedOverride ?? (await ownedProductCount(env, sid, handle)).total;
  const freeLeft = Math.max(0, FREE_PRODUCT_QUOTA - owned);
  if (freeLeft > 0) return { charge: 0, freeLeft, owned };
  const snap = await walletSnapshot(env, sid);
  if (snap.available < EXTRA_PRODUCT_PRICE) {
    return {
      charge: EXTRA_PRODUCT_PRICE,
      freeLeft: 0,
      owned,
      insufficient: true,
      balance: snap.available,
      reason: `免费额度已用完（前 ${FREE_PRODUCT_QUOTA} 个免费），再上架需要 ${EXTRA_PRODUCT_PRICE} 积分，当前余额 ${snap.available}`,
    };
  }
  return { charge: EXTRA_PRODUCT_PRICE, freeLeft: 0, owned, balance: snap.available };
}

/* ---------------- 积分兑换码 ----------------
   存储：
     redeem:<CODE>    → { code, points, createdAt, createdBy, used, usedBy, usedAt }
     redeem:index:v1  → 最近生成的码（数组，最新在前，最多 300 条，管理后台列表用）
   码本身不可猜测（8 位 Crockford base32，约 1.1e12 种），一次性：used 置位后不再发放。 */
const REDEEM_CODE_RE = /^SHUB-[0-9A-Z]{4}-[0-9A-Z]{4}$/;
const REDEEM_AMOUNTS = [1000, 3000, 5000];
const REDEEM_MAX_BATCH = 100;
const REDEEM_INDEX_MAX = 300;
const redeemKey = (code) => `redeem:${code}`;
const REDEEM_INDEX = "redeem:index:v1";

/** 生成一个 SHUB-XXXX-XXXX 兑换码（去掉易混的 I/L/O/U） */
function makeRedeemCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = "";
  for (let i = 0; i < 8; i++) out += REF_ALPHABET[bytes[i] % 32];
  return `SHUB-${out.slice(0, 4)}-${out.slice(4, 8)}`;
}
const LEDGER_MAX = 200;
/** Crockford base32：去掉 I/L/O/U，避免和 1/0 看混 */
const REF_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const REF_CODE_RE = /^SH-[0-9A-Z]{6}$/;

const walletKey = (sid) => `wallet:${sid}`;
const ledgerKey = (sid) => `wallet:ledger:${sid}`;
const claimKey = (sid) => `ref:claim:${sid}`;
const invitedKey = (sid) => `ref:invited:${sid}`;
const codeIndexKey = (code) => `ref:code:${code}`;
const codeOfSidKey = (sid) => `ref:sid:${sid}`;

/** sid → 邀请码：FNV-1a 32 位取 6 位 base32；salt 用于撞码时错位重算 */
function refCodeFromSid(sid, salt) {
  let h = 2166136261;
  const text = `${sid}#${salt || 0}`;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let v = h >>> 0;
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += REF_ALPHABET[v % 32];
    v = Math.floor(v / 32);
  }
  return "SH-" + out;
}

/** 取（必要时占用）某个账号的邀请码；同一个账号永远返回同一个码 */
async function refCodeOf(env, sid) {
  if (!sid) return "";
  const cached = await kvGetJSON(env, codeOfSidKey(sid), null, true);
  if (cached && cached.code) return cached.code;
  for (let salt = 0; salt < 8; salt++) {
    const code = refCodeFromSid(sid, salt);
    const owner = await env.PROFILES.get(codeIndexKey(code), { cacheTtl: 30 });
    if (owner === sid) {
      try { await kvPutJSON(env, codeOfSidKey(sid), { code }); } catch { /* 缓存写失败不阻断读 */ }
      return code;
    }
    if (!owner) {
      try {
        await env.PROFILES.put(codeIndexKey(code), sid);
        await kvPutJSON(env, codeOfSidKey(sid), { code });
      } catch {
        /* KV 写入额度打满：仍返回确定性生成的码。同一 sid 每次算出同一个 code，
           下次额度恢复时会补写映射；不能因为写缓存失败让钱包页 503 */
      }
      return code;
    }
    /* 已被别人占用：换 salt 再来，最多 8 次（概率极低） */
  }
  return "";
}

class BillingRequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** 全局唯一账务对象：钱包、流水、支付幂等与兑换码在一个 transaction 内提交。 */
async function billingCall(env, action, payload) {
  if (!env.BILLING) throw new BillingRequestError(503, "BILLING_NOT_CONFIGURED", "账务服务尚未配置");
  const id = env.BILLING.idFromName("global");
  const res = await env.BILLING.get(id).fetch("https://billing.internal/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...(payload || {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new BillingRequestError(res.status, String(data.code || "BILLING_ERROR"), String(data.error || "账务操作失败"));
  }
  return data;
}

/** 把当前/历史邮箱和 handle 汇总到 UID，并只读导入旧 KV 钱包。 */
async function billingAccount(env, sid) {
  const raw = String(sid || "").trim();
  let email = "";
  let uid = "";
  if (isUid(raw)) {
    uid = raw.toLowerCase();
    const mapped = await readUidRecord(env, uid);
    email = String(mapped?.email || "").toLowerCase();
  } else if (isEmailLogin(raw)) {
    email = await resolveCurrentEmail(env, raw);
  } else if (raw) {
    const mapped = await env.PROFILES.get(`handle:${normalizeHandle(raw)}`, { cacheTtl: 30 });
    if (mapped) email = await resolveCurrentEmail(env, mapped);
  }
  const user = email ? await kvGetJSON(env, `user:${email}`, null, true) : null;
  if (!user) throw new BillingRequestError(404, "ACCOUNT_NOT_FOUND", "支付目标账号不存在");
  uid = await ensureUserUid(env, email, user);
  const mapping = (await readUidRecord(env, uid)) || {};
  const sids = [...new Set([
    raw,
    email,
    user.handle,
    ...(mapping.legacyEmails || []),
    ...(mapping.legacyHandles || []),
  ].map((v) => String(v || "").trim()).filter((v) => v && !isUid(v)))];
  const sources = await Promise.all(sids.map(async (legacySid) => {
    const [wallet, ledger] = await Promise.all([
      kvGetJSON(env, walletKey(legacySid), null, true),
      kvGetJSON(env, ledgerKey(legacySid), [], true),
    ]);
    return { sid: legacySid, wallet, ledger: Array.isArray(ledger) ? ledger : [] };
  }));
  return { uid, email, legacy: { sources } };
}

async function billingFor(env, sid, action, payload) {
  const account = await billingAccount(env, sid);
  return billingCall(env, action, { ...(payload || {}), uid: account.uid, legacy: account.legacy });
}

function publicWallet(wallet) {
  const w = wallet || {};
  const balance = Number(w.balance) || 0;
  return {
    balance,
    available: Math.max(0, balance),
    spent: Number(w.spent) || 0,
    earned: Number(w.earned) || 0,
  };
}

/** 钱包快照：balance 当前余额，available 可用（预留给冻结/提现），earned 累计获得 */
async function walletSnapshot(env, sid) {
  const result = await billingFor(env, sid, "snapshot");
  return publicWallet(result.wallet);
}

async function walletDetail(env, sid) {
  const result = await billingFor(env, sid, "snapshot");
  return { wallet: publicWallet(result.wallet), ledger: Array.isArray(result.ledger) ? result.ledger : [] };
}

/** 加/减积分并写一条明细。amount 为负数时是消费。 */
async function addPoints(env, sid, amount, entry, options) {
  const cleanEntry = { ...(entry || {}) };
  delete cleanEntry.opId;
  const result = await billingFor(env, sid, "adjust", {
    amount: Number(amount) || 0,
    entry: cleanEntry,
    opId: String(options?.opId || entry?.opId || ""),
    clamp: !!options?.clamp,
  });
  return publicWallet(result.wallet);
}

/** 权益卡一次性消费占位（账务 DO 原子幂等）：并发重复使用同一张卡只有首次通过 */
async function claimRewardCardOnce(env, identity, cardId) {
  const uid = identityUid(identity);
  if (!uid || !cardId) return false;
  try {
    const result = await billingCall(env, "cardClaim", { uid, cardId });
    return result.claimed !== false;
  } catch {
    /* 账务服务不可用时保守拒绝，避免绕过一次性限制 */
    return false;
  }
}

/* ---------------- 支付宝充值（一人付 / OPCPay） ----------------
   链路：钱包点档位 → /pay/order 拿支付宝购买入口 → 付款
        → 回钱包页 → /pay/sync 查余额并正式核销 → 交付 SolHub 积分。

   按官方接入要求守三条：
   1. 套餐与价格一律来自 /product，前端不自己定价；
   2. 余额够不等于交付凭证，必须 /consume 返回 SUCCEEDED + confirmed 才加积分；
   3. 核销编号在发请求前先落 KV，超时/重启后按原编号查 /consumption 恢复，
      不换号重扣；核销成功但交付失败时只补交付。 */

const PAY_TIER_POINTS = [1000, 3000, 5000];

/* ---------------- PayPal 充值（Orders API 动态下单） ----------------
   旧版用个人卖家静态「付款链接」，实测不会把 custom/invoice 参数带回交易，
   Webhook 也拿不到账号映射，导致用户已扣款但积分不到账。
   现在走 PayPal 官方 Orders API：
     1. 登录用户点充值 → 服务端创建订单（custom_id = 账号 UID，金额按档位）→ 返回 PayPal 批准页；
     2. 买家付款后回到 /wallet/topup/?paid=1&pp=1（或点「我已完成付款」/ 弹窗轮询），
        前端调 /pay/paypal/capture，服务端向 PayPal 查单并在 APPROVED 时 capture → 按 capture id 入账；
     3. PAYMENT.CAPTURE.COMPLETED / CHECKOUT.ORDER.APPROVED Webhook 作兜底自动入账。
   入账走 paypalGrant（DO 内幂等），同一 capture id 重复到达不会重复加分。
   站长仍可在 /admin 按交易号手动确认（/admin/paypal/confirm）处理历史订单。 */
const PAYPAL_USD = { 1000: 2, 3000: 4, 5000: 6 };
function paypalConfigured(env) {
  /* PAYPAL_ENABLED=0/false/off 可临时关闭 PayPal 新下单入口；
     已付款订单的 capture / webhook 仍保留，用于补单入账。 */
  const flag = String(env.PAYPAL_ENABLED ?? "1").trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off") return false;
  return !!(String(env.PAYPAL_CLIENT_ID || "").trim() && String(env.PAYPAL_CLIENT_SECRET || "").trim());
}

function paypalPlanList(env) {
  if (!paypalConfigured(env)) return [];
  return PAY_TIER_POINTS.map((pts) => ({
    points: pts,
    price: PAYPAL_USD[pts],
    currency: "USD",
    url: "",
  }));
}

/** 统一调用 PayPal REST（自动带 access token，15 秒超时）；返回 { ok, status, data, error } */
async function paypalApiRequest(env, method, path, body, extraHeaders) {
  const auth = await paypalAccessToken(env);
  if (auth.error) return { ok: false, status: 0, data: {}, error: auth.error };
  try {
    const headers = {
      Authorization: `Bearer ${auth.token}`,
      "Content-Type": "application/json",
      ...(extraHeaders || {}),
    };
    const init = { method, headers, signal: AbortSignal.timeout(15000) };
    if (body !== undefined && method !== "GET") init.body = JSON.stringify(body);
    const res = await fetch(`${paypalApiBase(env)}${path}`, init);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: {}, error: "paypal request failed" };
  }
}

const PAYPAL_ORDER_TTL = 60 * 60 * 24 * 14;

/** 创建 PayPal 订单：custom_id 绑定账号 UID，返回批准付款的跳转链接 */
async function createPaypalOrder(env, identity, points) {
  const price = PAYPAL_USD[points];
  if (!price) return { ok: false, error: "这个档位不存在" };
  const uid = identityUid(identity);
  if (!uid) return { ok: false, error: "账号信息异常，请退出后重新登录再试" };
  const origin = paySiteOrigin(env);
  const invoiceId = `solhub-${uid}-${Date.now().toString(36)}`;
  const r = await paypalApiRequest(env, "POST", "/v2/checkout/orders", {
    intent: "CAPTURE",
    purchase_units: [
      {
        reference_id: "solhub-points",
        custom_id: uid,
        invoice_id: invoiceId,
        description: `SolHub ${points} points`,
        amount: { currency_code: "USD", value: price.toFixed(2) },
      },
    ],
    application_context: {
      brand_name: "SolHub",
      landing_page: "NO_PREFERENCE",
      user_action: "PAY_NOW",
      return_url: `${origin}/wallet/topup/?paid=1&pp=1`,
      cancel_url: `${origin}/wallet/topup/?pp=cancel`,
    },
  });
  if (!r.ok || !r.data || !r.data.id) {
    console.error("[paypal] create order failed:", r.status, JSON.stringify(r.data || {}).slice(0, 300));
    return { ok: false, error: "PayPal 下单失败，请稍后重试或改用支付宝" };
  }
  const links = Array.isArray(r.data.links) ? r.data.links : [];
  const approve =
    links.find((l) => l && (l.rel === "approve" || l.rel === "payer-action") && l.href) ||
    links.find((l) => l && l.href && /checkoutnow|payment/i.test(l.href));
  if (!approve || !approve.href) {
    console.error("[paypal] create order missing approve link");
    return { ok: false, error: "PayPal 下单失败，请稍后重试或改用支付宝" };
  }
  const sid = identity.login;
  await kvPutJSON(
    env,
    `pay:pp:order:${sid}`,
    {
      at: new Date().toISOString(),
      points,
      price,
      currency: "USD",
      provider: "paypal",
      paypalOrderId: r.data.id,
      invoiceId,
      status: "created",
    },
    { expirationTtl: PAYPAL_ORDER_TTL },
  );
  await kvPutJSON(
    env,
    `pay:pp:orderid:${r.data.id}`,
    { uid, sid, points, price },
    { expirationTtl: PAYPAL_ORDER_TTL },
  );
  return { ok: true, id: r.data.id, url: approve.href, price, currency: "USD", points };
}

/** 订单已完成：从 PayPal 订单/捕获响应里取 capture id 并入账（幂等） */
async function paypalGrantCompletedOrder(env, uid, orderId, data, fallbackPoints) {
  const pu = Array.isArray(data && data.purchase_units) ? data.purchase_units[0] : null;
  if (!pu) return { ok: false, error: "no purchase unit" };
  const customId = String(pu.custom_id || "").trim().toLowerCase();
  if (customId && customId !== uid) {
    return { ok: false, error: "custom_id mismatch" };
  }
  const captures = pu.payments && Array.isArray(pu.payments.captures) ? pu.payments.captures : [];
  const cap = captures.find((c) => c && c.status === "COMPLETED") || captures[0];
  if (!cap || !cap.id) return { ok: false, error: "no capture id" };
  if (cap.status && cap.status !== "COMPLETED") return { ok: false, error: `capture ${cap.status}` };
  const amount = (cap.amount && cap.amount.value) || (pu.amount && pu.amount.value) || "";
  const currency = (cap.amount && cap.amount.currency_code) || (pu.amount && pu.amount.currency_code) || "USD";
  const points = paypalPointsByAmount(amount, currency) || Number(fallbackPoints) || 0;
  if (!points) return { ok: false, error: "amount not mapped" };
  const account = await billingAccount(env, uid);
  await paypalGrant(env, account.uid, points, cap.id, `PayPal 充值 ${points} 积分`);
  return { ok: true, uid: account.uid, email: account.email, points, txn: cap.id, orderId };
}

/** 查询并（在买家已批准时）capture 当前账号的 PayPal 订单；返回 granted / pending / none */
async function paypalCaptureForAccount(env, identity) {
  const sid = identity.login;
  const order = await kvGetJSON(env, `pay:pp:order:${sid}`, null, true);
  if (!order || !order.paypalOrderId) {
    if (order && order.status === "pending") {
      return { ok: true, status: "pending", points: order.points, price: order.price, currency: "USD" };
    }
    return { ok: true, status: "none" };
  }
  let account;
  try {
    account = await billingAccount(env, sid);
  } catch {
    return { ok: false, status: "error", error: "账号异常，请重新登录" };
  }
  const uid = account.uid;
  const lockKey = `pay:lock:pp:${sid}`;
  if (await env.PROFILES.get(lockKey)) {
    return { ok: true, status: "pending", busy: true, points: order.points, price: order.price, currency: "USD" };
  }
  await env.PROFILES.put(lockKey, "1", { expirationTtl: 30 });
  try {
    if (order.txn) {
      const st = await billingCall(env, "paypalState", {
        uid,
        legacy: account.legacy,
        txn: order.txn,
      }).catch(() => null);
      if (st && st.grant) {
        const snap = await walletSnapshot(env, sid);
        return {
          ok: true,
          status: "granted",
          points: order.points,
          price: order.price,
          currency: "USD",
          txn: order.txn,
          balance: snap.balance,
        };
      }
    }
    const getRes = await paypalApiRequest(
      env,
      "GET",
      `/v2/checkout/orders/${encodeURIComponent(order.paypalOrderId)}`,
    );
    if (!getRes.ok || !getRes.data || !getRes.data.id) {
      return { ok: true, status: "pending", points: order.points, price: order.price, currency: "USD" };
    }
    let data = getRes.data;
    const pu0 = Array.isArray(data.purchase_units) ? data.purchase_units[0] : null;
    const customId = String((pu0 && pu0.custom_id) || "").trim().toLowerCase();
    if (customId && customId !== uid) {
      console.error("[paypal] order owner mismatch", order.paypalOrderId, customId, uid);
      return { ok: false, status: "error", error: "订单归属不匹配，请联系站长" };
    }
    if (data.status === "APPROVED") {
      const capRes = await paypalApiRequest(
        env,
        "POST",
        `/v2/checkout/orders/${encodeURIComponent(order.paypalOrderId)}/capture`,
        {},
        { Prefer: "return=representation" },
      );
      if (capRes.ok && capRes.data && capRes.data.id) {
        data = capRes.data;
      } else if (capRes.status === 422) {
        /* 可能已经被并发请求 capture 过：重新读一次订单状态 */
        const again = await paypalApiRequest(
          env,
          "GET",
          `/v2/checkout/orders/${encodeURIComponent(order.paypalOrderId)}`,
        );
        if (again.ok && again.data && again.data.id) data = again.data;
      } else {
        console.error("[paypal] capture failed:", capRes.status, JSON.stringify(capRes.data || {}).slice(0, 300));
      }
    }
    if (data.status === "COMPLETED") {
      const done = await paypalGrantCompletedOrder(env, uid, order.paypalOrderId, data, order.points);
      if (done.ok) {
        await kvPutJSON(
          env,
          `pay:pp:order:${sid}`,
          { ...order, status: "granted", txn: done.txn, grantedAt: new Date().toISOString() },
          { expirationTtl: PAYPAL_ORDER_TTL },
        );
        const snap = await walletSnapshot(env, sid);
        return {
          ok: true,
          status: "granted",
          points: done.points,
          price: order.price,
          currency: "USD",
          txn: done.txn,
          balance: snap.balance,
        };
      }
    }
    return { ok: true, status: "pending", points: order.points, price: order.price, currency: "USD" };
  } finally {
    await env.PROFILES.delete(lockKey).catch(() => {});
  }
}

/** 幂等：同一个 PayPal 交易号只发一次积分，交易与钱包在 DO 内原子提交。 */
async function paypalGrant(env, sid, points, txn, note) {
  const account = await billingAccount(env, sid);
  let legacyGrant = await kvGetJSON(env, `pay:pp:granted:${txn}`, null, true);
  if (legacyGrant) {
    const legacyUid = await resolveAccountUid(env, legacyGrant.uid || legacyGrant.sid);
    if (legacyUid !== account.uid) {
      throw new BillingRequestError(409, "PAYMENT_CONFLICT", "PayPal 交易已绑定其它账号");
    }
    legacyGrant = { ...legacyGrant, uid: account.uid, sid: account.uid };
  }
  const result = await billingCall(env, "paypalGrant", {
    uid: account.uid,
    legacy: account.legacy,
    legacyGrant,
    points,
    txn,
    note,
  });
  for (const login of new Set([String(sid || ""), account.email])) {
    if (login) await env.PROFILES.delete(`pay:pp:order:${login}`).catch(() => {});
  }
  return { dup: result.dup, wallet: publicWallet(result.wallet) };
}

function ppPointsFor(points) {
  const n = Number(points);
  return PAY_TIER_POINTS.includes(n) ? n : 0;
}

/** 读取当前账号的 PayPal 订单状态，供 /pay/paypal/status 与 /pay/sync 复用 */
async function paypalStatus(env, sid) {
  const order = await kvGetJSON(env, `pay:pp:order:${sid}`, null, true);
  if (!order) return { status: "none" };
  const txn = String(order.txn || "").trim();
  if (txn) {
    const account = await billingAccount(env, sid);
    const state = await billingCall(env, "paypalState", {
      uid: account.uid,
      legacy: account.legacy,
      txn,
    });
    let grant = state.grant;
    if (!grant) {
      const legacy = await kvGetJSON(env, `pay:pp:granted:${txn}`, null, true);
      if (legacy && (await resolveAccountUid(env, legacy.uid || legacy.sid)) === account.uid) grant = legacy;
    }
    if (grant) return { status: "granted", points: grant.points, txn };
  }
  if (order.status === "granted") {
    return { status: "granted", points: order.points, price: order.price, currency: order.currency, txn: order.txn, at: order.at };
  }
  return { status: "pending", points: order.points, price: order.price, currency: order.currency, at: order.at };
}

/* ---------------- PayPal 自动到账（Webhook 验签） ----------------
   配置（Worker secret / vars）：
     PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET  —— 开发者后台 Live App 的 Client ID & Secret
     PAYPAL_WEBHOOK_ID                        —— Live App 里订阅的 Webhook ID
     PAYPAL_API_BASE                          —— 可选，默认 https://api-m.paypal.com（沙盒用 api-m.sandbox.paypal.com）
   PayPal 收到款后 POST /pay/paypal/webhook：
     1. 用 PAYPAL-TRANSMISSION-* 头调 /v1/notifications/verify-webhook-signature；
     2. 验签 SUCCESS 后从 event_type 判断：
        - CHECKOUT.ORDER.APPROVED：买家已批准，主动 capture 并入账（买家关掉页面也能到账）；
        - PAYMENT.CAPTURE.COMPLETED：完整支付，按金额找档位，入账；
        - PAYMENT.CAPTURE.REFUNDED：退款，按原交易号扣回（不扣成负）。
     3. custom_id 里带的是账号 UID；兼容历史邮箱；缺失时按 order_id 映射 / payer.email_address 兜底。
   幂等：paypalGrant 在 DO 内按 capture id 记账，重复事件不会重复加分。 */

function paypalApiBase(env) {
  return String(env.PAYPAL_API_BASE || "https://api-m.paypal.com").replace(/\/+$/, "");
}

/** 取 PayPal REST access token（client_credentials）；返回 { token } 或 { error } */
async function paypalAccessToken(env) {
  const id = String(env.PAYPAL_CLIENT_ID || "").trim();
  const secret = String(env.PAYPAL_CLIENT_SECRET || "").trim();
  if (!id || !secret) return { error: "paypal not configured" };
  try {
    const res = await fetch(`${paypalApiBase(env)}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${id}:${secret}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) return { error: `token ${res.status}` };
    return { token: String(data.access_token) };
  } catch {
    return { error: "paypal token failed" };
  }
}

/** PayPal 官方验签：把原始请求体原样回传，必须用 raw body（不能 re-serialize） */
async function paypalVerifyWebhook(env, headers, rawBody) {
  const webhookId = String(env.PAYPAL_WEBHOOK_ID || "").trim();
  if (!webhookId) return { ok: false, reason: "no webhook id" };
  const auth = await paypalAccessToken(env);
  if (auth.error) return { ok: false, reason: auth.error };
  const transmissionId = headers.get("paypal-transmission-id") || "";
  const transmissionTime = headers.get("paypal-transmission-time") || "";
  const sig = headers.get("paypal-transmission-sig") || "";
  const certUrl = headers.get("paypal-cert-url") || "";
  const authAlgo = headers.get("paypal-auth-algo") || "";
  if (!transmissionId || !transmissionTime || !sig || !certUrl) return { ok: false, reason: "missing headers" };
  let event = null;
  try { event = JSON.parse(rawBody); } catch { return { ok: false, reason: "bad json" }; }
  try {
    const res = await fetch(`${paypalApiBase(env)}/v1/notifications/verify-webhook-signature`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: transmissionId,
        transmission_sig: sig,
        transmission_time: transmissionTime,
        webhook_id: webhookId,
        webhook_event: event,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.verification_status !== "SUCCESS") {
      return { ok: false, reason: `verify ${data.verification_status || res.status}` };
    }
    return { ok: true, event };
  } catch {
    return { ok: false, reason: "verify request failed" };
  }
}

/** 从 PayPal 事件里找用户标识：custom 字段优先，payer.email_address 兜底 */
function paypalPayerLogin(event) {
  const res = (event && event.resource) || {};
  const rawCustom = String(res.custom || res.custom_id || res.invoice_id || "").trim();
  const custom = rawCustom.replace(/^solhub-/i, "");
  /* invoice_id 形如 solhub-<uid>-<timestamp>：取出开头的 UUID */
  const uidPrefix = custom.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/i);
  if (uidPrefix && isUid(uidPrefix[1])) return uidPrefix[1].toLowerCase();
  if (isUid(custom)) return custom.toLowerCase();
  if (custom && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(custom)) return custom.toLowerCase();
  const payerEmail = String(
    (event && event.resource && event.resource.payer && event.resource.payer.email_address) ||
      (event && event.payer && event.payer.email_address) ||
      "",
  ).trim();
  if (payerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) return payerEmail.toLowerCase();
  return "";
}

/** 按 PayPal 实收金额找积分档位（USD 整数），对不上返回 0 */
function paypalPointsByAmount(value, currency) {
  if (String(currency || "USD").toUpperCase() !== "USD") return 0;
  const amt = Math.round(Number(value) * 100) / 100;
  for (const pts of PAY_TIER_POINTS) {
    if (Math.abs(PAYPAL_USD[pts] - amt) < 0.01) return pts;
  }
  return 0;
}

/** 处理 Paypal webhook 事件：返回 { ok, handled, ... } */
async function paypalHandleEvent(env, event) {
  const type = String((event && event.event_type) || "");
  const res = (event && event.resource) || {};

  /* 退款事件只带原 capture id：DO 内同时核对原入账、扣回余额并写退款幂等标记。 */
  if (type === "PAYMENT.CAPTURE.REFUNDED") {
    const captureId = String(res.id || "");
    if (!captureId) return { ok: true, handled: false, reason: "no capture id" };
    const legacy = await kvGetJSON(env, `pay:pp:granted:${captureId}`, null, true);
    let account = null;
    let legacyGrant = null;
    if (legacy) {
      account = await billingAccount(env, legacy.uid || legacy.sid);
      legacyGrant = { ...legacy, uid: account.uid, sid: account.uid };
    }
    const result = await billingCall(env, "paypalRefund", {
      captureId,
      ...(account ? { uid: account.uid, legacy: account.legacy, legacyGrant } : {}),
    });
    return {
      ok: true,
      handled: result.handled,
      type,
      ...(account ? { login: account.email } : {}),
      points: result.points || 0,
      txn: captureId,
      dup: !!result.dup,
      ...(result.handled ? {} : { reason: "no grant record" }),
    };
  }

  /* 买家在 PayPal 页面批准后：若用户没回到站点，这里主动 capture 并入账 */
  if (type === "CHECKOUT.ORDER.APPROVED") {
    const orderId = String(res.id || "").trim();
    if (!orderId) return { ok: true, handled: false, reason: "no order id" };
    let uid = "";
    const pu = Array.isArray(res.purchase_units) ? res.purchase_units[0] : null;
    const custom = String((pu && pu.custom_id) || "").trim().toLowerCase();
    if (isUid(custom)) uid = custom;
    if (!uid) {
      const rec = await kvGetJSON(env, `pay:pp:orderid:${orderId}`, null, true);
      if (rec && rec.uid) uid = String(rec.uid).toLowerCase();
    }
    if (!uid) return { ok: true, handled: false, reason: "order owner not found" };
    const capRes = await paypalApiRequest(
      env,
      "POST",
      `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
      {},
      { Prefer: "return=representation" },
    );
    let data = capRes.ok ? capRes.data : null;
    if (!data || !data.id) {
      const again = await paypalApiRequest(env, "GET", `/v2/checkout/orders/${encodeURIComponent(orderId)}`);
      if (again.ok && again.data && again.data.id) data = again.data;
    }
    if (!data || data.status !== "COMPLETED") {
      return { ok: true, handled: false, reason: "order not completed" };
    }
    const done = await paypalGrantCompletedOrder(env, uid, orderId, data, 0);
    if (!done.ok) return { ok: true, handled: false, reason: done.error || "grant failed" };
    return { ok: true, handled: true, type, login: done.email, points: done.points, txn: done.txn, dup: false };
  }

  let custId = paypalPayerLogin(event);
  if (!custId) {
    /* 兜底：通过 capture 关联的 order_id 反查下单时记录的账号 */
    const orderId = String(
      (res.supplementary_data &&
        res.supplementary_data.related_ids &&
        res.supplementary_data.related_ids.order_id) ||
        "",
    ).trim();
    if (orderId) {
      const rec = await kvGetJSON(env, `pay:pp:orderid:${orderId}`, null, true);
      if (rec && rec.uid) custId = String(rec.uid).toLowerCase();
    }
  }
  if (!custId) return { ok: true, handled: false, reason: "no payer email" };

  if (type === "PAYMENT.CAPTURE.COMPLETED") {
    const targetUid = await resolveAccountUid(env, custId);
    if (!targetUid) return { ok: true, handled: false, reason: "account not found" };
    const amount = (res.amount && res.amount.value) || "";
    const currency = (res.amount && res.amount.currency_code) || "USD";
    const points = paypalPointsByAmount(amount, currency);
    if (!points) return { ok: true, handled: false, reason: "amount not mapped" };
    const txn = String(res.id || event.id || "");
    if (!txn) return { ok: true, handled: false, reason: "no capture id" };
    const r = await paypalGrant(env, custId, points, txn, `PayPal 充值 ${points} 积分`);
    try {
      const rec = isUid(custId) ? await readUidRecord(env, custId) : null;
      const email = rec && rec.email ? String(rec.email).toLowerCase() : "";
      if (email) {
        const prev = await kvGetJSON(env, `pay:pp:order:${email}`, null, true);
        if (prev && prev.paypalOrderId) {
          await kvPutJSON(
            env,
            `pay:pp:order:${email}`,
            { ...prev, status: "granted", txn, grantedAt: new Date().toISOString() },
            { expirationTtl: PAYPAL_ORDER_TTL },
          );
        }
      }
    } catch { /* 状态回写失败不影响已入账 */ }
    return { ok: true, handled: true, type, login: custId, points, txn, dup: r.dup };
  }

  return { ok: true, handled: false, reason: `ignored ${type}` };
}

function paySiteOrigin(env) {
  return String(env.SITE_ORIGIN || "https://solhub.work").replace(/\/+$/, "");
}

/** API Key 只从服务端环境变量读，兼容两种命名；不落前端、不打日志 */
function payApiKey(env) {
  return String(env.opcpay_api_key || env.OPCPAY_KEY || "");
}

async function opcpayFetch(env, path, payload, method) {
  const base = String(env.OPCPAY_BASE || "https://ai6666.com/opcpay/api/pay/v1").replace(/\/+$/, "");
  const verb = method || "POST";
  try {
    const init = {
      method: verb,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${payApiKey(env)}`,
      },
    };
    if (verb !== "GET") init.body = JSON.stringify(payload || {});
    /* 上游没有响应时限：不加超时会一直挂着，前端只能干等（转圈）。
       12 秒拿不到结果就按失败返回，让用户重试。 */
    try {
      init.signal = AbortSignal.timeout(12000);
    } catch {
      /* 老运行时没有 AbortSignal.timeout，退回无超时 */
    }
    const res = await fetch(base + path, init);
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!data) return { ok: false, error: `支付服务返回异常（HTTP ${res.status}）` };
    return { ok: true, data };
  } catch {
    return { ok: false, error: "支付服务连接失败，请稍后重试" };
  }
}

/** 读支付宝侧当前套餐：价格、数量、SKU 都以此为准 */
async function payPlans(env) {
  const r = await opcpayFetch(env, "/product", null, "GET");
  if (!r.ok) return { ok: false, error: r.error };
  const p = r.data || {};
  const raw = Array.isArray(p.charging_options) ? p.charging_options : [];
  const plans = raw
    .map((o) => ({
      sku: String(o.sku_id || ""),
      points: Number(o.quota_amount) || 0,
      price: Number(o.price) || 0,
      unit: String(o.quota_unit || ""),
      name: String(o.display_name || ""),
    }))
    .filter((x) => x.sku && x.points > 0 && x.unit === "POINT");
  return {
    ok: true,
    capability: String(p.capability_status || ""),
    plans,
    reason: String(p.reason_message || ""),
  };
}

/**
 * 核销并交付。返回 { added, balance, capability } 或 { error } 或 { busy:true }。
 * pending 状态机：consume（已发核销请求，结果未知）→ deliver（核销已确认，待交付）。
 */
async function paySettle(env, sid) {
  const account = await billingAccount(env, sid);
  const pendKey = `pay:pending:${sid}`;
  const legacyPending = await kvGetJSON(env, pendKey, null, true);
  const call = (action, payload) => billingCall(env, action, {
    ...(payload || {}),
    uid: account.uid,
    legacy: account.legacy,
  });
  const state = await call("opcpayState", { legacyPending });
  const pend = state.pending;

  const deliver = async (amount, idem) => {
    const result = await call("opcpayDeliver", { amount, idem });
    return publicWallet(result.wallet);
  };

  /* 上次核销已确认但没交付：只补交付，绝不重新扣一次 */
  if (pend && pend.stage === "deliver") {
    const w = await deliver(Number(pend.amount) || 0, pend.idem);
    return { added: Number(pend.amount) || 0, balance: w.balance };
  }

  /* 上次核销结果未知：用原编号查，不换号 */
  if (pend && pend.stage === "consume") {
    const q = await opcpayFetch(env, "/consumption", { user_id: sid, idempotency_key: pend.idem });
    const st = q.ok ? String(q.data.status || "") : "";
    if (st === "SUCCEEDED" && q.data.confirmed) {
      const w = await deliver(Number(pend.amount) || 0, pend.idem);
      return { added: Number(pend.amount) || 0, balance: w.balance };
    }
    if (st === "FAILED") {
      await call("opcpayFail", { idem: pend.idem });
      return { added: 0, error: q.data.message || "上一次核销失败，已作废" };
    }
    return { added: 0, busy: true };
  }

  /* 正常路径：查余额 → 在 DO 占住核销编号 → 外部核销 → 原子交付 */
  const acc = await opcpayFetch(env, "/access", { user_id: sid, amount: 1 });
  if (!acc.ok) return { added: 0, error: acc.error };
  const remaining = Math.floor(Number(acc.data.remaining) || 0);
  const capability = String(acc.data.capability_status || "");
  if (remaining <= 0) return { added: 0, balance: null, capability };

  const idem = `sync-${sid}-${Date.now().toString(36)}-${newId()}`;
  const begun = await call("opcpayBegin", { idem, amount: remaining });
  if (!begun.created) return { added: 0, busy: true, capability };

  const c = await opcpayFetch(env, "/consume", {
    user_id: sid,
    idempotency_key: idem,
    amount: remaining,
    reason: "SolHub 积分入账",
  });
  if (!c.ok) return { added: 0, busy: true };

  const st = String(c.data.status || "");
  if (st === "SUCCEEDED" && c.data.confirmed) {
    const w = await deliver(remaining, idem);
    return { added: remaining, balance: w.balance, capability };
  }
  if (st === "FAILED") {
    await call("opcpayFail", { idem });
    return { added: 0, error: c.data.message || "核销失败" };
  }
  /* UNKNOWN / PROCESSING：保留 DO pending，下次按原编号恢复 */
  return { added: 0, busy: true, capability };
}

/**
 * 管理后台「充值订单」视图：汇总 KV 里当前保留的下单记录。
 * - 支付宝/一人付：pay:order:<email>，每账号覆盖写最近一笔，管理端核销成功后补 status=granted；
 * - PayPal：pay:pp:order:<email>，status 为 created / pending / granted。
 * 注意前缀必须带末尾冒号：pay:pp:orderid:<id> 是 PayPal 订单反查映射，不能被误收。
 * 这是「最近/待处理订单」运营视图，不是永久账单（PayPal 键有 14 天 TTL，支付宝键每账号只留最近一笔）。
 */
async function listAdminPayOrders(env) {
  const groups = [
    { prefix: "pay:order:", provider: "alipay" },
    { prefix: "pay:pp:order:", provider: "paypal" },
  ];
  const out = [];
  for (const group of groups) {
    const names = await listKeys(env, group.prefix, 500);
    if (!names.length) continue;
    const raws = await kvGetMany(env, names);
    names.forEach((name, i) => {
      const raw = raws[i];
      if (!raw) return;
      let rec;
      try { rec = JSON.parse(raw); } catch { return; }
      out.push({
        key: name,
        login: name.slice(group.prefix.length),
        provider: group.provider,
        points: Number(rec.points) || 0,
        amount: rec.price === undefined || rec.price === null ? "" : rec.price,
        currency: rec.currency || (group.provider === "alipay" ? "CNY" : "USD"),
        at: rec.at || "",
        status: rec.status || "created",
        txn: String(rec.txn || ""),
        paypalOrderId: String(rec.paypalOrderId || ""),
        invoiceId: String(rec.invoiceId || ""),
        grantedAt: rec.grantedAt || "",
        expire: rec.expire || "",
      });
    });
  }
  out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return out.slice(0, 200);
}

/**
 * 结算一次邀请：被邀请人注册成功后调用。
 * - 码无效 / 邀请人不存在 / 自己邀自己 → 静默忽略（注册不能因为推荐失败而失败）
 * - 同一个被邀请人只发一次（ref:claim:<sid> 是幂等标记）
 */
async function settleReferral(env, rawCode, inviteeSid, inviteeLogin) {
  const code = String(rawCode || "").trim().toUpperCase();
  if (!REF_CODE_RE.test(code)) return { ok: false, reason: "bad-code" };
  const inviterSid = await env.PROFILES.get(codeIndexKey(code), { cacheTtl: 30 });
  if (!inviterSid) return { ok: false, reason: "no-inviter" };
  if (inviterSid === inviteeSid) return { ok: false, reason: "self" };
  if (await env.PROFILES.get(claimKey(inviteeSid), { cacheTtl: 30 })) {
    return { ok: false, reason: "already-claimed" };
  }
  const [inviter, invitee] = await Promise.all([
    kvGetJSON(env, `user:${inviterSid}`, null, true),
    kvGetJSON(env, `user:${inviteeSid}`, null, true),
  ]);
  if (!inviter) return { ok: false, reason: "no-inviter" };
  /* 同一设备（IP + UA 摘要一致）自邀不发放邀请奖，挡住最简单的开小号刷邀请 */
  if (inviter.regHash && invitee && invitee.regHash && inviter.regHash === invitee.regHash) {
    return { ok: false, reason: "same-device" };
  }
  const invited = (await kvGetJSON(env, invitedKey(inviterSid), [])) || [];
  /* 单邀请人每日最多 5 位、累计最多 50 位有效邀请，限制被刷时的损失上限 */
  if (invited.length >= 50) return { ok: false, reason: "cap" };
  const today = new Date().toISOString().slice(0, 10);
  if (invited.filter((x) => x && String(x.at || "").slice(0, 10) === today).length >= 5) {
    return { ok: false, reason: "daily-cap" };
  }
  const inviterLogin = (inviter && inviter.handle) || handleFromEmail(inviterSid);
  await env.PROFILES.put(
    claimKey(inviteeSid),
    JSON.stringify({ code, inviter: inviterSid, at: new Date().toISOString() }),
  );
  await addPoints(env, inviterSid, INVITE_POINTS, {
    type: "invite",
    note: `邀请 @${inviteeLogin} 注册`,
    ref: inviteeSid,
  }, { opId: `invite:${inviteeSid}` });
  /* 被邀请人同样拿 100：邮箱验证通过后到账，明细里写清楚是「受邀注册奖励」 */
  await addPoints(env, inviteeSid, INVITE_POINTS, {
    type: "signup",
    note: `受邀注册奖励（邀请人 @${inviterLogin}）`,
    ref: inviterSid,
  }, { opId: `signup:${inviteeSid}` });
  if (!invited.some((x) => x && x.login === inviteeLogin)) {
    invited.unshift({ login: inviteeLogin, at: new Date().toISOString() });
    await kvPutJSON(env, invitedKey(inviterSid), invited.slice(0, 200));
  }
  return { ok: true, inviterSid, inviterLogin, points: INVITE_POINTS };
}


/** 32 位摘要（FNV-1a + base36）：去重键里存 IP 的摘要而不是原文，
    够区分不同访客，也无法反推回地址。 */
function shortHash(text) {
  let h = 2166136261;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

const HOSTED_INDEX_KEY = "hosted:index:v1";
const HOSTED_INDEX_MAX = 500;

function hostedMeta(rec) {
  return {
    id: rec.id,
    name: rec.name,
    description: rec.description || "",
    category: rec.category || "productivity",
    tags: Array.isArray(rec.tags) ? rec.tags : [],
    createdAt: rec.createdAt || "",
    hidden: !!rec.hidden,
    /* 官方工具：署名 + 是否有图标（列表按需拼 /hosted/logo/<id>，不塞 base64） */
    author: rec.author || "",
    hasLogo: !!rec.logo,
    /* 提交者自带图标（picon 短链接），官方 logo 仍走 /hosted/logo/<id> */
    icon: rec.icon || "",
    /* 归属用 PID（公开标识）而不是 owner（邮箱登录名）：主页要按人聚合作品 */
    ownerPid: rec.ownerPid || "",
    ownerType: rec.ownerType || "user",
  };
}

/** 图标只接受 data URI 形式的图片，且限制体积（60KB 以内，存 kv 不撑爆） */
function normalizeHostedLogo(v) {
  const s = String(v || "").trim();
  if (!s || s.length > 80 * 1024) return "";
  return /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : "";
}

async function hostedIndexRead(env) {
  const list = (await kvGetJSON(env, HOSTED_INDEX_KEY, [])) || [];
  return Array.isArray(list) ? list : [];
}

async function hostedIndexAdd(env, rec) {
  const list = (await hostedIndexRead(env)).filter((t) => t && t.id !== rec.id);
  list.unshift(hostedMeta(rec));
  await kvPutJSON(env, HOSTED_INDEX_KEY, list.slice(0, HOSTED_INDEX_MAX));
}

async function hostedIndexRemove(env, id) {
  const list = (await hostedIndexRead(env)).filter((t) => t && t.id !== id);
  await kvPutJSON(env, HOSTED_INDEX_KEY, list);
}


/**
 * 业务路由的统一入口。MCP 的 tools/call 也走这里（传内部 Request），
 * 所以 AI 调用与网页/小程序共用同一套校验、限流和写入逻辑。
 */
async function handleApi(request, env, ctx) {
    /* 单次请求作用域：清空历史别名解析缓存，避免跨请求留存过期映射 */
    resetResolveMemo();
    /* 兜底：任何未捕获异常都转成 JSON。
       免费版 KV 只有 1000 写/天，额度打满时写操作会抛错——不兜住的话前端
       拿到的是 Cloudflare 默认 500 页，既看不出原因也没法重试提示。 */
    try {
      return await handleApiInner(request, env, ctx);
    } catch (err) {
      const msg = String((err && err.message) || err);
      console.error("[api] unhandled:", msg);
      /* 参数类错误（典型：KV expirationTtl 低于 60 秒）不能被归成「额度用尽」，
         否则前端拿到的是误导性文案，排查方向会被带偏。 */
      if (err instanceof BillingRequestError) {
        return json(request, { ok: false, error: err.message, code: err.code }, err.status);
      }
      const badArg = /invalid|must be at least|bad request|\b400\b/i.test(msg);
      /* "Too many API requests by single Worker invocation" 是单次调用的子请求
         超限（代码问题），不是 KV 写入额度 —— 不要误报成「存储写入额度已用尽」 */
      const quota = !badArg && !/Worker invocation/i.test(msg) && /exceeded|429|too many|write limit|quota ?exceeded/i.test(msg);
      if (badArg) {
        return json(request, {
          ok: false,
          error: "服务端请求参数有误，已记录，请联系管理员",
          code: "bad_param",
          detail: msg.slice(0, 200),
        }, 500);
      }
      return json(request, {
        ok: false,
        error: quota ? "服务端存储写入额度已用尽，请稍后重试" : "服务端异常，请稍后重试",
        code: quota ? "storage_write_limit" : "internal",
      }, quota ? 503 : 500);
    }
}

async function handleApiInner(request, env, ctx) {
    const url = new URL(request.url);
    /* 赞助位接口新路径：前端改用 /sponsor/*，避免部分广告拦截插件 / 代理按 /ads/ 路径
       直接拦掉整页或接口；内部复用原 /ads/* 实现，旧路径继续兼容外部调用。 */
    if (url.pathname === "/sponsor" || url.pathname.startsWith("/sponsor/")) {
      url.pathname = `/ads${url.pathname.slice("/sponsor".length)}`;
    }
    /** 列表接口里把头像换成可缓存的短链接时用的 API 基址 */
    const imgBase = apiBaseOf(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsFor(request) });
    }

    /* 高频/高成本接口限流：必须放在鉴权和任何 KV 读之前，429 本身不产生 KV read */
    const rateLimited = await apiRateLimitResponse(request, env, url);
    if (rateLimited) return rateLimited;

    /* CSRF 兜底：浏览器跨站发起的写请求一定带 Origin，白名单外直接拒。
       会话 Cookie 是 SameSite=None（跨站要用），单靠 CORS 只挡「读响应」、
       挡不住「请求本身被发出去」，这里在入口补一道。
       非浏览器（curl / 脚本）不带 Origin，那类请求本来也没有受害者 Cookie。 */
    if (request.method !== "GET" && request.method !== "HEAD") {
      const origin = request.headers.get("Origin");
      if (origin) {
        let host = "";
        try { host = new URL(request.url).hostname; } catch { host = ""; }
        const local = host === "localhost" || host === "127.0.0.1";
        const ok = ALLOWED_ORIGINS.some((o) => o === origin && (local || !/localhost|127\.0\.0\.1/.test(o)));
        if (!ok) return json(request, { error: "bad origin" }, 403);
      }
    }

    /* ---------- 邮箱验证码 ---------- */
    if (url.pathname === "/auth/send-code" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const email = String(body.email || "").trim().toLowerCase();
      const purpose = String(body.purpose || "register");
      if (!EMAIL_RE.test(email)) return json(request, { error: "邮箱格式不正确" }, 400);
      if (!VCODE_PURPOSES.includes(purpose)) return json(request, { error: "无效的验证码用途" }, 400);

      let target = email;
      if (purpose === "verify" || purpose === "change") {
        const identity = await getIdentity(request, env);
        if (!identity || identity.type !== "email") return json(request, { error: "请先登录" }, 401);
        if (purpose === "verify") target = identity.user.email;
        if (purpose === "change") {
          if (email === identity.user.email) return json(request, { error: "新邮箱与当前邮箱相同" }, 400);
          if (await emailInUse(env, email)) return json(request, { error: "该邮箱已被注册或曾绑定其它账号" }, 409);
        }
      }
      if (purpose === "register" && (await emailInUse(env, email))) {
        return json(request, { error: "该邮箱已注册或属于历史账号，请直接登录或找回密码" }, 409);
      }
      const out = await issueCode(request, env, purpose, target);
      return json(request, out.body, out.status);
    }

    /* 验证「当前邮箱」归属（已登录用户） */
    if (url.pathname === "/auth/verify-email" && request.method === "POST") {
      const identity = await getIdentity(request, env);
      if (!identity || identity.type !== "email") return json(request, { error: "请先登录" }, 401);
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const code = String(body.code || "").trim();
      const email = identity.user.email;
      if (await codeAttemptBlocked(request, env, "verify", email)) {
        return json(request, { error: "验证码尝试次数过多，请稍后再试" }, 429);
      }
      const v = await takeVCode(env, "verify", email, code);
      if (!v.ok) {
        await codeAttemptFail(request, env, "verify", email);
        return json(request, { error: v.error }, 400);
      }
      /* 全局设备 / IP 验证上限：防止一台设备批量验证小号领取奖励 */
      const vipClean = clientIp(request).replace(/[^a-zA-Z0-9.:_-]/g, "");
      const vDevHash = shortHash(`${clientIp(request)}|${String(request.headers.get("User-Agent") || "").slice(0, 160)}`);
      const gVDev = await gateAllowed(env, `verify:dev:${vDevHash}`, 86400, 5);
      const gVIp = await gateAllowed(env, `verify:ip:${vipClean}`, 86400, 25);
      if (!gVDev.allowed || !gVIp.allowed) {
        return json(request, { error: "该设备或网络今天验证邮箱的账号过多，请明天再试", code: "verify_limit" }, 429);
      }
      const key = `user:${email}`;
      const user = await kvGetJSON(env, key, null, true);
      if (!user) return json(request, { error: "用户不存在" }, 404);
      user.emailVerified = true;
      /* 注册时挂着待结算邀请码的账号：邮箱验证通过后补发双方邀请奖 */
      let referral = null;
      if (user.pendingRef && !user.refBy) {
        try {
          const settled = await settleReferral(env, user.pendingRef, email, user.handle || identity.user.handle || handleFromEmail(email));
          if (settled && settled.ok) {
            user.refBy = settled.inviterLogin;
            user.refCode = String(user.pendingRef).toUpperCase();
            referral = { points: settled.points, inviter: settled.inviterLogin };
          }
        } catch { /* 忽略 */ }
      }
      if (user.pendingRef) delete user.pendingRef;
      const next = JSON.stringify(user);
      await env.PROFILES.put(key, next);
      await cacheWrite(env, key, next);
      /* 邮箱可能是最后一个条件：名下已有作品时在这里补点亮黄V */
      const verifiedGranted = await maybeGrantVerifiedBadge(
        env, identity.login, user.handle || identity.user.handle || handleFromEmail(identity.login),
      );
      return json(request, { ok: true, emailVerified: true, verifiedGranted, ...(referral ? { referral } : {}) });
    }

    /* 修改邮箱：必须先验证新邮箱，通过后才切换 */
    if (url.pathname === "/auth/change-email" && request.method === "POST") {
      const identity = await getIdentity(request, env);
      if (!identity || identity.type !== "email") return json(request, { error: "请先登录" }, 401);
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const newEmail = String(body.newEmail || "").trim().toLowerCase();
      const code = String(body.code || "").trim();
      const oldEmail = identity.user.email;
      if (!EMAIL_RE.test(newEmail)) return json(request, { error: "邮箱格式不正确" }, 400);
      if (newEmail === oldEmail) return json(request, { error: "新邮箱与当前邮箱相同" }, 400);
      if (await emailInUse(env, newEmail)) return json(request, { error: "该邮箱已被注册或曾绑定其它账号" }, 409);
      if (await codeAttemptBlocked(request, env, "change", newEmail)) {
        return json(request, { error: "验证码尝试次数过多，请稍后再试" }, 429);
      }
      const v = await takeVCode(env, "change", newEmail, code);
      if (!v.ok) {
        await codeAttemptFail(request, env, "change", newEmail);
        return json(request, { error: v.error }, 400);
      }

      const oldKey = `user:${oldEmail}`;
      const user = await kvGetJSON(env, oldKey, null, true);
      if (!user) return json(request, { error: "用户不存在" }, 404);
      const uid = await ensureUserUid(env, oldEmail, user);
      user.uid = uid;
      user.email = newEmail;
      user.emailVerified = true;
      delete user.emailPublic; /* 邮箱一律不公开；老记录里若留着这个字段顺手抹掉 */
      await env.PROFILES.put(`user:${newEmail}`, JSON.stringify(user));
      await cacheWrite(env, `user:${newEmail}`, JSON.stringify(user));
      await env.PROFILES.delete(oldKey);
      await cacheDrop(env, oldKey);
      await profileIndexReplaceEmail(env, oldEmail, newEmail);
      /* 密码凭据也要跟着搬到新邮箱，否则换完邮箱就登不上了 */
      for (const ck of ["pw", "pwnew"]) {
        const movedCred = await kvGetJSON(env, `${ck}:${oldEmail}`, null, true);
        if (movedCred && movedCred.h) {
          await env.PROFILES.put(`${ck}:${newEmail}`, JSON.stringify(movedCred));
          await cacheWrite(env, `${ck}:${newEmail}`, JSON.stringify(movedCred));
          await env.PROFILES.delete(`${ck}:${oldEmail}`);
          await cacheDrop(env, `${ck}:${oldEmail}`);
        }
      }
      if (!user.passSalt || !user.passHash) {
        /* 新式凭据已搬完，无需再迁移老字段 */
      } else {
        /* 老账号凭据还在 user:* 里，随记录一起搬；哈希是 10 万次时代的，按 LEGACY 标记 */
        await writeCredential(env, newEmail, user.passSalt, user.passHash, user.pwdVersion || 0, { i: PBKDF2_ITER_LEGACY });
      }
      /* 旧邮箱永久保留为 alias，不能再注册成新账号接管历史 SID 资产。 */
      await env.PROFILES.put(`alias:${oldEmail}`, newEmail);
      /* 仍按邮箱命名的用户侧清单一起搬迁，避免托管额度/订单/背包在换邮箱后“消失”。 */
      for (const prefix of ["hosted:user", "pay:pp:order", "pay:order", "rewards:inv:v1", "rewards:ai10", "rewards:activation"]) {
        const moved = await env.PROFILES.get(`${prefix}:${oldEmail}`);
        if (!moved) continue;
        await env.PROFILES.put(`${prefix}:${newEmail}`, moved);
        await env.PROFILES.delete(`${prefix}:${oldEmail}`);
      }
      const uidMapping = await writeUidRecord(env, uid, {
        email: newEmail,
        handle: user.handle || "",
        legacyEmails: [oldEmail],
        legacyHandles: [user.handle || ""],
      });
      for (const historicalHandle of new Set([user.handle, ...uidMapping.legacyHandles].filter(Boolean))) {
        await env.PROFILES.put(`handle:${historicalHandle}`, newEmail);
      }
      /* 头像外置键是按邮箱（SID）命名的，改邮箱时必须一起搬，否则头像会突然消失 */
      const movedAvatar = await env.PROFILES.get(avatarKey(oldEmail));
      if (movedAvatar) {
        await env.PROFILES.put(avatarKey(newEmail), movedAvatar);
        await env.PROFILES.delete(avatarKey(oldEmail));
      }
      const ban = await env.PROFILES.get(`ban:${oldEmail}`);
      if (ban) {
        await env.PROFILES.put(`ban:${newEmail}`, ban);
        await env.PROFILES.delete(`ban:${oldEmail}`);
        await profileIndexSetBan(env, oldEmail, false);
        await profileIndexSetBan(env, newEmail, true);
      }
      /* 通知旧邮箱（best-effort：提醒本人邮箱已被更换，不影响切换结果） */
      const notice = sendMail(env, {
        to: oldEmail,
        subject: "【SolHub】你的账号邮箱已变更",
        html: `<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1a1a1a">
          <img src="${SITE_BASE}/solhub-mark.png?v=3" width="44" height="44" alt="SolHub" style="display:block;width:44px;height:44px;border-radius:10px;margin:0 0 14px;border:0">
          <h2 style="margin:0 0 16px;font-size:20px">SolHub 账号邮箱已变更</h2>
          <p style="margin:0 0 12px;line-height:1.7;color:#444">你的 SolHub 账号登录邮箱已从 <strong>${oldEmail}</strong> 变更为 <strong>${newEmail}</strong>。</p>
          <p style="margin:0;line-height:1.7;color:#666;font-size:13px">如果这不是你本人的操作，请立即重置密码：${SITE_BASE}/forgot-password/</p>
        </div>`,
        text: `你的 SolHub 账号登录邮箱已变更为 ${newEmail}。若非本人操作，请立即重置密码。`,
      }).catch(() => ({}));
      if (ctx && ctx.waitUntil) ctx.waitUntil(notice);
      /* 换邮箱后邮箱已验证；若名下已有作品，在这里补点亮黄V */
      const verifiedGranted = await maybeGrantVerifiedBadge(env, newEmail, user.handle || handleFromEmail(newEmail));
      return json(request, { ok: true, email: newEmail, emailVerified: true, verifiedGranted });
    }

    /* 找回密码：无论账号是否存在都返回同样的结果，避免账号枚举 */
    if (url.pathname === "/auth/forgot-password" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const email = String(body.email || "").trim().toLowerCase();
      if (!EMAIL_RE.test(email)) {
        return json(request, { ok: true, message: "如果该邮箱已注册，我们会发送验证码，请查收（含垃圾箱）" });
      }
      /* 若这个邮箱是某个账号的旧地址（用户改过邮箱），验证码发到当前的新邮箱 */
      const current = await resolveCurrentEmail(env, email);
      if (current) {
        const out = await issueCode(request, env, "reset", current);
        if (out.status !== 200) return json(request, out.body, out.status);
      }
      return json(request, { ok: true, message: "如果该邮箱已注册，我们会发送验证码，请查收（含垃圾箱）" });
    }

    /* 重置密码：校验验证码 → 改密 → 旧会话全部失效 → 给用户一个新会话 */
    if (url.pathname === "/auth/reset-password" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const email = String(body.email || "").trim().toLowerCase();
      const code = String(body.code || "").trim();
      const newPassword = String(body.newPassword || "");
      if (!EMAIL_RE.test(email)) return json(request, { error: "邮箱格式不正确" }, 400);
      if (newPassword.length < 8) return json(request, { error: "密码至少 8 位" }, 400);
      if (newPassword.length > 200) return json(request, { error: "密码过长" }, 400);
      if (await codeAttemptBlocked(request, env, "reset", email)) {
        return json(request, { error: "验证码尝试次数过多，请稍后再试" }, 429);
      }
      const current = await resolveCurrentEmail(env, email);
      if (!current) return json(request, { error: "验证码不正确或已过期" }, 400);
      const key = `user:${current}`;
      const user = await kvGetJSON(env, key, null);
      if (!user) return json(request, { error: "验证码不正确或已过期" }, 400);
      const v = await takeVCode(env, "reset", current, code);
      if (!v.ok) {
        await codeAttemptFail(request, env, "reset", email);
        return json(request, { error: "验证码不正确或已过期" }, 400);
      }
      const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
      const passHash = await hashPassword(newPassword, salt);
      /* 只写凭据键，不整条重写资料记录 —— 否则 KV 边缘缓存里的旧记录
         会把头像、简介等后写进去的字段覆盖掉。 */
      const prev = await readCredential(env, current);
      const ver = ((prev && prev.ver) || 0) + 1;
      await writeCredential(env, current, salt, passHash, ver);
      const { cookie, token } = await createSession(request, env, current, { salt, hash: passHash, ver });
      return json(request, { ok: true, message: "密码已重置，请用新密码登录", token }, 200, cookie);
    }

    /* 修改密码（登录态）：校验当前密码 → 换新盐/哈希 → pwdVersion +1 让其它设备会话失效 → 给当前设备发新会话 */
    if (url.pathname === "/auth/change-password" && request.method === "POST") {
      const identity = await getIdentity(request, env);
      if (!identity || identity.type !== "email") return json(request, { error: "请先登录" }, 401);
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const currentPassword = String(body.currentPassword || "");
      const newPassword = String(body.newPassword || "");
      if (newPassword.length < 8) return json(request, { error: "密码至少 8 位" }, 400);
      if (newPassword.length > 200) return json(request, { error: "密码过长" }, 400);
      const email = identity.user.email;
      const key = `user:${email}`;
      const user = await kvGetJSON(env, key, null, true);
      if (!user) return json(request, { error: "用户不存在" }, 404);
      /* 校验当前密码：同样按「新→旧」依次尝试，
         免得边缘缓存里的旧凭据把「用新密码改密」这条路也堵住。 */
      const cred = await verifyCredential(env, email, currentPassword);
      if (!cred) {
        const hasAny = (await readCredentialCandidates(env, email)).length > 0;
        return json(
          request,
          { error: hasAny ? "当前密码不正确" : "该账号不是用密码登录的，无法在此修改密码" },
          hasAny ? 403 : 400,
        );
      }
      if (currentPassword === newPassword) return json(request, { error: "新密码不能与当前密码相同" }, 400);
      const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
      const passHash = await hashPassword(newPassword, salt);
      /* 密码版本号 +1：其它设备的旧会话版本对不上，自动失效。
         只写凭据键 —— 绝不整条重写资料记录，否则 KV 边缘缓存里的旧记录
         会把头像、简介等后写进去的字段覆盖掉。 */
      const ver = (cred.ver || 0) + 1;
      await writeCredential(env, email, salt, passHash, ver);
      const { cookie, token } = await createSession(request, env, email, { salt, hash: passHash, ver });
      return json(request, { ok: true, message: "密码已修改，其它设备需要重新登录", token }, 200, cookie);
    }

    /* 注销账号（自助）：校验密码 → 清掉账号、资料、关注关系与社区提交 */
    if (url.pathname === "/auth/delete-account" && request.method === "POST") {
      const identity = await getIdentity(request, env);
      if (!identity || identity.type !== "email") return json(request, { error: "请先登录" }, 401);
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const password = String(body.password || "");
      const email = identity.user.email;
      const key = `user:${email}`;
      const user = await kvGetJSON(env, key, null, true);
      if (!user) return json(request, { error: "用户不存在" }, 404);
      const cred = await verifyCredential(env, email, password);
      if (!cred) {
        const hasAny = (await readCredentialCandidates(env, email)).length > 0;
        return json(
          request,
          { error: hasAny ? "密码不正确" : "该账号不是用密码登录的，无法自助注销" },
          hasAny ? 403 : 400,
        );
      }
      /* 管理员账号不允许自助注销，避免把唯一的管理员入口删掉 */
      if (isAdminLogin(env, email) || (user.handle && isAdminLogin(env, user.handle))) {
        return json(request, { error: "管理员账号不能自助注销，请先移交管理员身份" }, 400);
      }

      const handle = user.handle || "";

      /* 1) 社区提交：把该用户收录的产品移出目录并回写仓库 */
      const community = await readCommunity(env);
      if (Array.isArray(community) && community.length) {
        const kept = community.filter((p) => p && p.submittedBy !== handle && p.submittedBy !== email);
        if (kept.length !== community.length) {
          await kvPutJSON(env, KV_COMMUNITY, kept);
          if (ctx && ctx.waitUntil) {
            ctx.waitUntil(syncCommunityToRepo(env, kept, `chore: 移除已注销用户 ${handle || email} 的提交`).catch(() => {}));
          }
        }
      }

      /* 3) 别名链：旧邮箱指向本账号的指针要一起清掉，否则会留下悬空映射 */
      const aliasKeys = await listKeys(env, "alias:", 300);
      for (const ak of aliasKeys) {
        const target = await env.PROFILES.get(ak, { cacheTtl: 30 });
        if (target === email) {
          await env.PROFILES.delete(ak);
          await cacheDrop(env, ak);
        }
      }

      /* 4) 关注关系：从别人的关注/粉丝列表里摘掉自己 */
      const socialKeys = await listKeys(env, "following:", 300);
      const socialKeys2 = await listKeys(env, "followers:", 300);
      for (const sk of [...socialKeys, ...socialKeys2]) {
        const list = await kvGetJSON(env, sk, []);
        if (!Array.isArray(list) || !list.length) continue;
        const kept = list.filter((x) => x !== handle && x !== email);
        if (kept.length !== list.length) await kvPutJSON(env, sk, kept);
      }

      /* 5) 账号本体与附属键 */
      await Promise.all([
        env.PROFILES.delete(key),
        env.PROFILES.delete(`pw:${email}`),
        env.PROFILES.delete(`pwnew:${email}`),
        env.PROFILES.delete(`following:${email}`),
        env.PROFILES.delete(`followers:${email}`),
        env.PROFILES.delete(`ban:${email}`),
        env.PROFILES.delete(avatarKey(email)),
        handle ? env.PROFILES.delete(`ban:${handle}`) : null,
        handle ? env.PROFILES.delete(`profile:${handle}`) : null,
      ].filter(Boolean));
      /* 读穿缓存也要清：否则「删了却还能读到旧记录」 */
      await cacheDrop(env, key);
      await cacheDrop(env, `pw:${email}`);
      await cacheDrop(env, `pwnew:${email}`);
      if (handle) await cacheDrop(env, `handle:${handle}`);
      await profileIndexRemoveAccount(env, email, true);
      if (handle) await profileIndexRemoveAccount(env, handle, false);

      /* 6) 登录设备索引：按邮箱前缀全清，并把真实 session 键一起删掉 */
      try {
        const sessKeys = await listKeys(env, `usess:${email}:`, 100);
        if (sessKeys.length) {
          const deletions = [];
          for (const k of sessKeys) {
            deletions.push(env.PROFILES.delete(k));
            const sid = k.slice(`usess:${email}:`.length);
            if (sid) deletions.push(env.PROFILES.delete(`session:${sid}`));
          }
          await Promise.all(deletions);
        }
      } catch { /* 索引清理失败不影响账号已删除的事实 */ }

      /* 7) 权益卡 / 任务记录 / 邀请映射 / UID / 钱包：注销即清，避免残留个人数据与权益 */
      try {
        const uid = identityUid(identity) || String(user.uid || "");
        let refCode = "";
        try {
          const cached = await env.PROFILES.get(codeOfSidKey(identity.login));
          if (cached) refCode = String(JSON.parse(cached).code || "").toUpperCase();
        } catch { /* 忽略 */ }
        const extraKeys = [
          REWARD_INVENTORY_KEY + identity.login,
          REWARD_CLAIMS_KEY + identity.login,
          REWARD_AI10_KEY + identity.login,
          codeOfSidKey(identity.login),
          claimKey(identity.login),
          invitedKey(identity.login),
          ...(refCode ? [codeIndexKey(refCode)] : []),
          ...(uid ? [`uid:${uid}`, notifKey(uid)] : []),
          ...(handle ? [`handle:${handle}`] : []),
        ];
        await Promise.all(extraKeys.map((k) => env.PROFILES.delete(k)));
        if (uid) {
          try { await billingCall(env, "purgeAccount", { uid }); } catch { /* 账务清理失败不阻断注销 */ }
          try { await billingCall(env, "sessionIndexClear", { email: identity.login }); } catch { /* 忽略 */ }
          try { await billingCall(env, "rewardStateClear", { sid: identity.login }); } catch { /* 忽略 */ }
          try { await productStatsCall(env, "productFavRemoveUser", { uid }); } catch { /* 忽略 */ }
          try { await ai10RemainingWrite(env, identity.login, 0); } catch { /* 忽略 */ }
          /* 清掉该账号的擂台计票收藏记录，并从已验证收藏计数里扣回去 */
          try {
            const favKeys = await listKeys(env, `fav:u:${uid}:`, 500);
            if (favKeys.length) {
              const rec = await kvGetJSON(env, FAVS_KEY, null);
              if (rec && rec.v && typeof rec.v === "object") {
                const v = { ...rec.v };
                for (const fk of favKeys) {
                  const slug = fk.slice(`fav:u:${uid}:`.length);
                  if (slug) v[slug] = Math.max(0, (Number(v[slug]) || 0) - 1);
                }
                await kvPutJSON(env, FAVS_KEY, { ...rec, v });
              }
              await Promise.all(favKeys.map((k) => env.PROFILES.delete(k)));
            }
          } catch { /* 忽略 */ }
        }
      } catch { /* 忽略 */ }

      dropCreatorsCache();
      return json(request, { ok: true });
    }

    /* ---------- 邮箱注册 ---------- */
    if (url.pathname === "/auth/register" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const displayName = String(body.displayName || "").trim().slice(0, 40);
      const code = String(body.code || "").trim();
      const wanted = normalizeHandle(body.handle);
      if (!EMAIL_RE.test(email)) return json(request, { error: "邮箱格式不正确" }, 400);
      if (password.length < 8) return json(request, { error: "密码至少 8 位" }, 400);
      if (password.length > 200) return json(request, { error: "密码过长" }, 400);
      if (wanted && !HANDLE_RE.test(wanted)) {
        return json(request, { error: "用户名需 3–20 位，字母开头，只能是小写字母、数字或下划线" }, 400);
      }
      if (wanted && RESERVED_HANDLES.has(wanted)) return json(request, { error: "该用户名不可用" }, 409);
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);

      /* 限流：同一 IP 每小时最多注册 5 个账号，挡住批量注册/刷号。
         只统计「成功注册」——输错验证码不计数，否则用户手滑输错几次就被锁一小时。
         （要刷号也得先拿到邮箱验证码，成本远高于此处的计数。） */
      const regKey = `register:ip:${clientIp(request).replace(/[^a-zA-Z0-9.:_-]/g, "")}`;
      const reg = await rateLimitPeek(regKey);
      if (!isDevRequest(request, env) && reg.count >= 5) {
        return json(request, { error: `注册过于频繁，请 ${retryAfterSec(reg.startedAt, 3600)} 秒后再试` }, 429);
      }

      const key = `user:${email}`;
      if (await emailInUse(env, email)) {
        return json(request, { error: "该邮箱已注册或属于历史账号，请直接登录或找回密码" }, 409);
      }
      if (wanted && (await env.PROFILES.get(`handle:${wanted}`, { cacheTtl: 30 }))) {
        return json(request, { error: "该用户名已被使用，换一个试试" }, 409);
      }

      /* 邮箱验证：**默认可选**。
         用户可以先注册完事，之后在「个人中心 → 邮箱安全」随时补验；
         但填了验证码就必须填对（错码直接拒绝，不静默放行），
         否则「填了码却没验上」会让用户以为自己验证成功了。
         env.REQUIRE_EMAIL_VERIFY=1 可强制「注册即验证」（运营需要时再开）。 */
      const requireVerify = env.REQUIRE_EMAIL_VERIFY === "1";
      let emailVerified = false;
      if (requireVerify || code) {
        if (!code) return json(request, { error: "请输入邮箱验证码" }, 400);
        if (await codeAttemptBlocked(request, env, "register", email)) {
          return json(request, { error: "验证码尝试次数过多，请稍后再试" }, 429);
        }
        const v = await takeVCode(env, "register", email, code);
        if (!v.ok) {
          await codeAttemptFail(request, env, "register", email);
          return json(request, { error: v.error }, 400);
        }
        emailVerified = true;
      }

      const ipClean = clientIp(request).replace(/[^a-zA-Z0-9.:_-]/g, "");
      const uaClean = String(request.headers.get("User-Agent") || "").slice(0, 160);
      /* 设备摘要（IP + UA 的不可逆短摘要）：同一设备自邀不发邀请奖、并发注册也受限 */
      const regHash = shortHash(`${clientIp(request)}|${uaClean}`);
      if (!isDevRequest(request, env)) {
        const gIpH = await gateAllowed(env, `reg:ip:${ipClean}`, 3600, 5);
        if (!gIpH.allowed) {
          return json(request, { error: `注册过于频繁，请 ${gIpH.retryAfter || 3600} 秒后再试`, code: "register_limit" }, 429);
        }
        const gIpD = await gateAllowed(env, `reg:ipday:${ipClean}`, 86400, 15);
        if (!gIpD.allowed) {
          return json(request, { error: "该网络今天注册账号过多，请明天再试", code: "register_limit" }, 429);
        }
        const gDev = await gateAllowed(env, `reg:dev:${regHash}`, 86400, 2);
        if (!gDev.allowed) {
          return json(request, { error: "该设备今天注册账号过多，请明天再试", code: "register_limit" }, 429);
        }
      }

      const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
      const passHash = await hashPassword(password, salt);
      const handle = await allocateHandle(env, email, wanted);
      const uid = crypto.randomUUID();
      const refRaw = String(body.ref || "").trim().toUpperCase();
      const refCode = REF_CODE_RE.test(refRaw) ? refRaw : "";
      await env.PROFILES.put(key, JSON.stringify({
        uid,
        email, handle, displayName,
        emailVerified,
        regHash,
        createdAt: new Date().toISOString(),
        /* 未验证邮箱的注册先挂起邀请关系：等邮箱验证通过后再结算，
           防止用不存在的邮箱批量注册刷邀请积分。 */
        ...(refCode && !emailVerified ? { pendingRef: refCode } : {}),
      }));
      await profileIndexAddEmail(env, email);
      await writeUidRecord(env, uid, { email, handle });
      /* 密码凭据单独存一个键：改密码时只写它，不会把资料字段覆盖掉 */
      await writeCredential(env, email, salt, passHash, 0);
      await rateLimitHit(regKey, 3600);

      /* 邀请奖：只有已验证邮箱的新账号才立即结算（+200 给双方）；否则留到验证通过时再结算。
         失败一律静默 —— 推荐关系出问题不能让人注册不进来。 */
      let referral = null;
      if (refCode && emailVerified) {
        try {
          const settled = await settleReferral(env, refCode, email, handle);
          if (settled && settled.ok) {
            referral = { points: settled.points, inviter: settled.inviterLogin };
            const rec = await kvGetJSON(env, key, null, true);
            if (rec) await env.PROFILES.put(key, JSON.stringify({ ...rec, refBy: settled.inviterLogin, refCode }));
          }
        } catch { /* 忽略 */ }
      }

      const { cookie, token } = await createSession(request, env, email, { salt, hash: passHash, ver: 0 });
      /* 管理后台每日注册仪表盘：只写账务 DO，不占 KV */
      try {
        await billingCall(env, "analyticsSignup", { day: bjDayStr(Date.now()) });
      } catch { /* 统计失败不影响注册结果 */ }
      return json(request, { ok: true, token, referral, user: { login: handle, handle, email, displayName, emailVerified } }, 200, cookie);
    }

    /* ---------- 邮箱登录 ---------- */
    if (url.pathname === "/auth/login" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);

      /* 限流：单账号 15 分钟 8 次失败、单 IP 15 分钟 40 次失败，挡住暴力破解。
         账务 DO 全局原子计数（跨机房一致）；DO 不可用时退回 Cache 兜底。 */
      const acctKey = `login:acct:${email}`;
      /* 与注册同口径清洗 IP：头部值来自网络，不能原样当键用 */
      const ipClean = clientIp(request).replace(/[^a-zA-Z0-9.:_-]/g, "");
      const ipKey = `login:ip:${ipClean}`;
      const guard = await loginAttemptBegin(env, email, ipClean);
      if (guard.blocked) {
        return json(request, {
          error: guard.scope === "account"
            ? `密码尝试次数过多，请 ${guard.retryAfter} 秒后再试`
            : `请求过于频繁，请 ${guard.retryAfter} 秒后再试`,
        }, 429);
      }
      if (!guard.usedDo) {
        const acct = await rateLimitPeek(acctKey);
        if (acct.count >= 8) {
          return json(request, { error: `密码尝试次数过多，请 ${retryAfterSec(acct.startedAt, 900)} 秒后再试` }, 429);
        }
        const ipState = await rateLimitPeek(ipKey);
        if (ipState.count >= 40) {
          return json(request, { error: `请求过于频繁，请 ${retryAfterSec(ipState.startedAt, 900)} 秒后再试` }, 429);
        }
      }
      const failHit = async () => {
        if (!guard.usedDo) {
          await rateLimitHit(acctKey, 900);
          await rateLimitHit(ipKey, 900);
        }
      };

      const raw = await env.PROFILES.get(`user:${email}`, { cacheTtl: 30 });
      const user = raw ? JSON.parse(raw) : null;
      /* 密码凭据独立存放；验证依次尝试「最近一次设置 → 当前 → 老账号兜底」，
         保证刚改完密码时新密码一定能登进来（KV 边缘缓存可能还留着旧凭据）。 */
      const cred = await verifyCredential(env, email, password);
      if (!user) {
        /* 这个邮箱曾经是某个账号的登录邮箱（用户改过邮箱）：核对密码后给出明确提示。
           只有密码正确才提示「邮箱已变更」，因此不会泄露账号是否存在。 */
        const current = await resolveCurrentEmail(env, email);
        if (current && current !== email) {
          const movedCred = await verifyCredential(env, current, password);
          if (movedCred) {
            await loginAttemptWin(env, email, ipClean);
            await rateLimitClear(acctKey);
            return json(request, { error: "该邮箱已不再用于登录，请使用新邮箱登录", movedTo: current }, 409);
          }
        }
        await failHit();
        /* 旧邮箱别名仍存在时按普通密码错误处理；完全没注册过的邮箱明确告知，
           让前端直接切到注册，而不是丢一个「邮箱或密码错误」让人以为密码记错了 */
        if (current) return json(request, { error: "邮箱或密码错误", code: "bad_credentials" }, 401);
        return json(request, {
          error: "该邮箱尚未注册，已为你切换到注册",
          code: "account_not_found",
        }, 404);
      }
      if (!cred) {
        await failHit();
        return json(request, { error: "邮箱或密码错误", code: "bad_credentials" }, 401);
      }
      const ban = await banOf(env, email);
      if (ban) {
        await loginAttemptWin(env, email, ipClean);
        return json(request, { error: ban.reason ? `账号已被封禁：${ban.reason}` : "账号已被封禁，如有疑问请联系管理员。" }, 403);
      }
      await loginAttemptWin(env, email, ipClean);
      await rateLimitClear(acctKey);
      const { cookie, token } = await createSession(request, env, email);
      await ensureUserHandle(env, email, user);
      return json(request, { ok: true, token, user: { login: user.handle || handleFromEmail(email), handle: user.handle || "", email, displayName: user.displayName || "" } }, 200, cookie);
    }

    /* ---------- 退出登录 ---------- */
    if (url.pathname === "/auth/logout" && request.method === "POST") {
      const id = readCookie(request, SESSION_COOKIE) || readBearerSession(request);
      if (id) sessionLookupCache.delete(id);
      if (id && env.PROFILES) {
        /* 先读一次拿到 email，好把 usess 索引一起清掉；会话记录坏了也必须能登出，
           所以解析失败只跳过索引清理，不阻断删除会话。 */
        const raw = await env.PROFILES.get(`session:${id}`);
        await env.PROFILES.delete(`session:${id}`);
        if (raw) {
          try {
            const em = JSON.parse(raw).email || "";
            if (em) {
              if (env.BILLING) {
                await billingCall(env, "sessionIndexRemove", { email: em, id }).catch(() => {});
              }
              const legacyKey = `usess:${em}:${id}`;
              /* 新会话只在 DO 索引里，不要再对不存在的 KV 键发 delete（同样计一次写） */
              if (await env.PROFILES.get(legacyKey)) await env.PROFILES.delete(legacyKey);
            }
          } catch { /* 忽略 */ }
        }
      }
      const clear = `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
      return json(request, { ok: true }, 200, clear);
    }

    /* ---------- 我的登录设备 ----------
       只回创建时间与 UA，**不回会话 id** —— id 本身就是 bearer 凭据，
       发到前端等于把凭据再暴露一次（XSS 可直接偷走）。「当前设备」由服务端
       比对 cookie 标记，前端不需要知道 id，也就能做到「只能全部退出、不能单独踢掉」。
       这个限制是有意的：逐个踢需要前端持有某个设备的标识符去调删除接口，
       而那个标识符只能是 id 或它的可推导摘要，都会扩大泄露面。 */
    if (url.pathname === "/sessions" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity || identity.type !== "email") return json(request, { error: "请先登录" }, 401);
      const email = identity.user.email;
      const curId = readCookie(request, SESSION_COOKIE) || readBearerSession(request) || "";

      const sessions = [];
      const seenIds = new Set();
      if (env.BILLING) {
        try {
          const r = await billingCall(env, "sessionIndexList", { email });
          if (r && r.ok && Array.isArray(r.sessions)) {
            for (const s of r.sessions) {
              if (!s || !s.id) continue;
              const id = String(s.id);
              if (seenIds.has(id)) continue;
              seenIds.add(id);
              sessions.push({
                createdAt: String(s.c || ""),
                ua: String(s.ua || ""),
                current: id === curId,
              });
            }
          }
        } catch { /* DO 异常时只展示旧 KV 索引 */ }
      }
      /* 旧会话索引还在 KV（usess:*），继续展示；新登录只写 DO */
      const keys = await listKeys(env, `usess:${email}:`, 100);
      for (const k of keys) {
        const id = k.slice(`usess:${email}:`.length);
        if (seenIds.has(id)) continue;
        const meta = await kvGetJSON(env, k, null, true);
        sessions.push({
          createdAt: (meta && meta.c) || "",
          ua: (meta && meta.ua) || "",
          current: id === curId,
        });
      }
      /* 新的在前：用户最关心「最近一次是什么时候、什么设备」 */
      sessions.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return json(request, { sessions, count: sessions.length });
    }

    /* ---------- 退出所有设备 ----------
       不改盐和哈希（密码没变），只把密码版本号 +1：所有旧会话下次请求就被
       getSessionUser 的版本比对挡掉。当前这台设备立刻换发新会话，不把自己踢下线。
       比逐个删 session 键可靠 —— 版本号是一次判定，不用等所有会话都删完。 */
    if (url.pathname === "/auth/logout-all" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity || identity.type !== "email") return json(request, { error: "请先登录" }, 401);
      const email = identity.user.email;
      const cred = await readCredential(env, email);
      if (!cred || !cred.salt || !cred.hash) {
        return json(request, { error: "该账号没有可用的密码凭据，无法在此退出其它设备" }, 400);
      }
      const nextVer = (Number(cred.ver) || 0) + 1;
      await writeCredential(env, email, cred.salt, cred.hash, nextVer, {
        i: cred.iter || PBKDF2_ITER_LEGACY,
      });
      if (env.BILLING) {
        await billingCall(env, "sessionIndexClear", { email }).catch(() => {});
      }
      const { cookie, token } = await createSession(request, env, email, {
        salt: cred.salt,
        hash: cred.hash,
        ver: nextVer,
      });
      return json(request, { ok: true, token }, 200, cookie);
    }

    /* ---------- 导出我的数据（数据可携带权） ----------
       把账号相关的内容打成一份 JSON 交给用户自己保存：既是「我的数据我能拿走」，
       也让用户能亲眼确认我们到底存了什么 —— 这比任何承诺都可信。
       不含：密码盐与哈希（对本人也无用，只会增加泄露面）、会话凭据、他人的数据。
       收藏是浏览器 localStorage 里的，服务端没有副本，导出里会注明。 */
    if (url.pathname === "/account/export" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity || identity.type !== "email") return json(request, { error: "请先登录" }, 401);
      const email = identity.user.email;
      const handle = identity.user.handle || "";
      const sids = [email, handle].filter(Boolean);

      const [user, community, updates] = await Promise.all([
        kvGetJSON(env, `user:${email}`, null, true),
        readCommunity(env),
        readUpdates(env),
      ]);

      /* 钱包与流水都由同一 UID 账务 DO 返回，旧 KV 仅在首次访问时只读导入。 */
      const { wallet, ledger } = await walletDetail(env, email);

      const mine = [];
      for (const p of (Array.isArray(community) ? community : [])) {
        if (await communityProductOwnedBy(env, p, identity)) mine.push(p);
      }
      const myUpdates = [];
      for (const u of (updates || [])) {
        if (u && u.login && await ownerMatches(env, u.ownerUid || u.login, identity)) myUpdates.push(u);
      }

      const account = user ? { ...user } : {};
      delete account.passHash;
      delete account.passSalt;
      delete account.emailPublic;

      return json(request, {
        exportedAt: new Date().toISOString(),
        account: { email, handle, ...account },
        wallet: wallet || null,
        ledger,
        products: mine,
        productUpdates: myUpdates,
        notes: {
          favorites: "收藏只保存在你自己的浏览器本地，服务端没有副本，因此不在导出范围内。",
          sessions: "登录会话是临时凭据，不导出。可在账号页查看登录设备并退出所有设备。",
          events: "活动报名记录可在「我的活动」页查看；如需完整副本请邮件联系。",
        },
      });
    }

    /* ---------- 站内通知（收藏 / 悬赏 / 擂台结果） ---------- */
    if (url.pathname === "/notifications" && request.method === "GET") {
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const uid = identityUid(identity);
      const items = uid ? await readNotifications(env, uid) : [];
      return json(request, { ok: true, items, unread: items.filter((n) => !n.read).length });
    }
    if (url.pathname === "/notifications/read" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const uid = identityUid(identity);
      if (!uid) return json(request, { ok: true, unread: 0 });
      const body = await request.json().catch(() => ({}));
      const id = String((body && body.id) || "").trim();
      const all = !!(body && body.all) || !id;
      const unread = await markNotificationsRead(env, uid, { id, all });
      return json(request, { ok: true, unread });
    }
    /* 通知里的可领取礼物（新年 500 积分）：按账号幂等入账，重复点击不会重复加分 */
    if (url.pathname === "/gift/claim" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录后领取" }, 401);
      let body = {};
      try { body = await request.json(); } catch { body = {}; }
      const giftId = String((body && body.giftId) || "").trim().slice(0, 80);
      if (giftId !== NEW_YEAR_GIFT.id) return json(request, { error: "这份礼物不存在或已结束" }, 404);
      if (Date.now() >= Date.parse(NEW_YEAR_GIFT.expiresAt)) {
        return json(request, { error: "这份新年礼物已过期（有效期至 1 月 11 日）", expired: true }, 410);
      }
      try {
        const result = await billingFor(env, identity.login, "adjust", {
          amount: NEW_YEAR_GIFT.points,
          entry: {
            type: "gift",
            note: `新年礼物 · ${NEW_YEAR_GIFT.points} 积分`,
            ref: NEW_YEAR_GIFT.id,
          },
          opId: `gift:${NEW_YEAR_GIFT.id}`,
        });
        const already = !!result.dup;
        const wallet = publicWallet(result.wallet);
        const uid = identityUid(identity);
        if (uid) {
          try { await billingCall(env, "notifGiftClaimed", { uid, giftId: NEW_YEAR_GIFT.id }); } catch { /* 忽略 */ }
        }
        return json(request, {
          ok: true,
          giftId: NEW_YEAR_GIFT.id,
          points: NEW_YEAR_GIFT.points,
          already,
          balance: wallet.balance,
          message: already ? "这份新年礼物已经领取过了" : `领取成功，+${NEW_YEAR_GIFT.points} 积分已到账`,
        });
      } catch (err) {
        console.error("[gift] claim failed:", err && err.message ? err.message : err);
        return json(request, { error: "领取失败，请稍后重试" }, 502);
      }
    }

    /* ---------- 当前用户 ---------- */
    if (url.pathname === "/me") {
      const identity = await getIdentityCached(request, env);
      if (!identity) return json(request, { authenticated: false }, 401);
      if (identity.type === "email") {
        const email = identity.user.email;
        /* 会话记录已包含 handle（createSession 时写入），无需再读 user:* 来算 handle，
           省掉一次慢 KV 读，/me 现在只做 1 次会话读，登录态拉取更快更稳。 */
        const handle = identity.user.handle || handleFromEmail(email);
        const admin = isAdminLogin(env, email);
        const me = { ...identity.user, handle, login: handle, email, authType: "email", isAdmin: admin };
        /* 头像外置后前端拿到的仍是可用的短链接（头像本身不再进 JSON） */
        me.avatar = avatarUrl(imgBase, handle, me.avatar, me.hasAvatar);
        /* 回传当前会话令牌：桌面端可能只有 HttpOnly Cookie，前端拿到后写入本地，
           后续带 X-Solhub-Session 的请求与多标签页/新开标签都能复用同一登录态。 */
        const sessionToken = readBearerSession(request) || readCookie(request, SESSION_COOKIE) || "";
        return json(request, { authenticated: true, isAdmin: admin, user: me, sessionToken });
      }
    }

    /* ---------- 上架配额：前端提交页展示「前 N 免费 / 第 N+1 起 X 积分」 ---------- */
    if (url.pathname === "/quota" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentityCached(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const handle = (identity.user && identity.user.handle) || handleFromEmail(identity.login);
      /* 登录态里已经带了完整资料，不再重复读一次 user:*；ownedProductCount 复用 identity 省掉别名解析 */
      const [owned, snap] = await Promise.all([
        ownedProductCount(env, identity.login, handle, identity),
        walletSnapshot(env, identity.login),
      ]);
      const account = identity.user || null;
      const freeLeft = Math.max(0, FREE_PRODUCT_QUOTA - owned.total);
      return json(request, {
        ok: true,
        owned: owned.total,
        communityCount: owned.communityCount,
        hostedCount: owned.hostedCount,
        freeQuota: FREE_PRODUCT_QUOTA,
        freeLeft,
        price: EXTRA_PRODUCT_PRICE,
        balance: snap.available,
        /* 黄V进度：邮箱已验证 + 名下作品满 badgeWorks 个自动点亮 */
        verified: !!account?.verified,
        emailVerified: !!account?.emailVerified,
        works: owned.total,
        badgeWorks: VERIFIED_BADGE_WORKS,
      });
    }

    /* ---------- 个人资料（GET / PUT） ---------- */
    if (url.pathname === "/profile") {
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "not authenticated" }, 401);

      if (request.method === "GET") {
        if (identity.type === "email") {
          const u = identity.user;
          const rec = await kvGetJSON(env, `user:${u.email}`, null, true);
          /* 补 handle 是自愈写：写入额度打满时退回已有 handle，别让资料读取 503 */
          const handle = rec
            ? await ensureUserHandle(env, u.email, rec).catch(() => (rec.handle || handleFromEmail(u.email)))
            : (u.handle || handleFromEmail(u.email));
          return json(request, {
            login: handle,
            handle,
            email: u.email,
            displayName: u.displayName,
            bio: u.bio,
            location: u.location,
            website: u.website,
            contact: (rec && rec.contact) || "",
            emailPublic: false, /* 永不公开，见 PUT /profile */
            emailVerified: !!(rec && rec.emailVerified),
            cover: normalizeCover(rec && rec.cover) || "aurora",
            /* 外置后这里回短链接：前端拿它直接当 <img src>，不用再等一次 data URL */
            avatar: avatarUrl(imgBase, handle, rec && rec.avatar, rec && rec.hasAvatar),
          });
        }
        let profile = {};
        if (env.PROFILES) {
          const raw = await env.PROFILES.get(`profile:${identity.login}`);
          if (raw) { try { profile = JSON.parse(raw); } catch {} }
        }
        return json(request, { login: identity.login, avatar_url: identity.avatar_url, ...profile });
      }

      if (request.method === "PUT") {
        const body = await request.json();
        const allowed = {
          displayName: String(body.displayName || "").slice(0, 40),
          bio: String(body.bio || "").slice(0, 200),
          location: String(body.location || "").slice(0, 40),
          website: normalizeWebsiteInput(body.website),
          /* 联系方式：用户自愿公开的联络方式（微信 / Telegram / 备用邮箱等），可留空 */
          contact: String(body.contact || "").slice(0, 200),
        };
        /* 封面：只有传了 cover 才写入，且必须是预设 key；非法值忽略（不改原值）。
           不塞进 allowed 是因为 allowed 是「整包覆盖」字段，缺值时会被写成空串。 */
        const coverKey = normalizeCover(body.cover);
        if (coverKey) allowed.cover = coverKey;
        /* 头像：客户端压缩后的 data URL。上限 200KB（字符串长度，约 150KB 原图）。
           下面不再写进 user:*，而是落到独立的 avatar:<sid> 键，记录里只留 hasAvatar。
           nextAvatar：undefined = 本次不修改、"" = 删除、data URL = 设置。 */
        let nextAvatar;
        if (typeof body.avatar === "string") {
          if (body.avatar === "") {
            nextAvatar = "";
          } else if (/^data:image\/(png|jpe?g|webp|gif);base64,/.test(body.avatar) && body.avatar.length <= 200000) {
            nextAvatar = body.avatar;
          } else if (body.avatar.length > 200000) {
            return json(request, { error: "头像文件太大，请换一张更小的图片" }, 413);
          }
        }
        /* 用户名（handle）：仅邮箱用户可改，全局唯一 */
        let nextHandle = "";
        if (identity.type === "email" && typeof body.handle === "string") {
          const wanted = normalizeHandle(body.handle);
          const current = normalizeHandle(identity.user.handle || "");
          if (wanted && wanted !== current) {
            if (!HANDLE_RE.test(wanted)) {
              return json(request, { error: "用户名需 3–20 位，字母开头，只能是小写字母、数字或下划线" }, 400);
            }
            if (RESERVED_HANDLES.has(wanted)) return json(request, { error: "该用户名不可用" }, 409);
            const owner = await env.PROFILES.get(`handle:${wanted}`, { cacheTtl: 30 });
            if (owner && owner !== identity.user.email) {
              const ownerUid = await resolveAccountUid(env, owner);
              if (!ownerUid || ownerUid !== identityUid(identity)) {
                return json(request, { error: "该用户名已被使用，换一个试试" }, 409);
              }
            }
            nextHandle = wanted;
          }
        }
        if (identity.type === "email") {
          const key = `user:${identity.login}`;
          const raw = await env.PROFILES.get(key, { cacheTtl: 30 });
          if (!raw) return json(request, { error: "user not found" }, 404);
          const user = JSON.parse(raw);
          Object.assign(user, allowed);
          /* 登录邮箱永不公开：不接受 emailPublic，老记录里的 true 一并清掉。
             这也是隐私政策的承诺——公开资料里没有任何邮箱字段。 */
          delete user.emailPublic;
          if (nextHandle) {
            const prevHandle = normalizeHandle(user.handle || "");
            /* 历史 handle 永久映射到本账号，不能释放给后来的用户接管旧资源。 */
            await env.PROFILES.put(`handle:${nextHandle}`, user.email);
            await writeUidRecord(env, identityUid(identity), {
              email: user.email,
              handle: nextHandle,
              legacyHandles: [prevHandle],
            });
            user.handle = nextHandle;
          }
          if (!user.handle) user.handle = await allocateHandle(env, user.email, "");
          /* 头像：写独立键，记录里只留标记，避免 user:* 又变回 6KB */
          if (nextAvatar !== undefined) {
            await writeAvatarRaw(env, identity.login, nextAvatar);
            delete user.avatar;
            user.hasAvatar = !!nextAvatar;
          }
          await env.PROFILES.put(key, JSON.stringify(user));
          await cacheWrite(env, key, JSON.stringify(user));
          dropCreatorsCache();
          return json(request, { ok: true, ...allowed, handle: user.handle, emailPublic: false });
        }
        /* GitHub 账号没有站内邮箱，公开资料里也没有任何邮箱字段 */
        if (env.PROFILES) {
          const key = `profile:${identity.login}`;
          /* 老代码直接覆盖整条记录，会把 GitHub 头像字段一起抹掉；这里改成合并 */
          const prev = await kvGetJSON(env, key, {});
          const next = { ...prev, ...allowed };
          if (nextAvatar !== undefined) {
            await writeAvatarRaw(env, identity.login, nextAvatar);
            delete next.avatar;
            next.hasAvatar = !!nextAvatar;
          }
          await env.PROFILES.put(key, JSON.stringify(next));
          await profileIndexAddGh(env, identity.login);
          dropCreatorsCache();
        }
        return json(request, { ok: true, ...allowed });
      }
    }

    /* ---------- URL 可达性检测 ---------- */
    if (url.pathname === "/check-url" && request.method === "POST") {
      /* 必须登录：这个接口会让 Worker 代访任意地址，未鉴权等于开放代理 */
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const body = await request.json();
      const targetUrl = String(body.url || "");
      if (!targetUrl) return json(request, { ok: false, error: "缺少 URL" }, 400);
      /* 限流：同一账号每分钟最多 20 次，避免被当作探测/代理工具 */
      const rlKey = `checkurl:${identity.login}`;
      const rl = await rateLimitPeek(rlKey);
      if (rl.count >= 20) {
        return json(request, { ok: false, error: `请求过于频繁，请 ${retryAfterSec(rl.startedAt, 60)} 秒后再试` }, 429);
      }
      await rateLimitHit(rlKey, 60);
      /* 只允许公网 http(s)，禁止内网/本机/元数据地址（SSRF） */
      const guard = assertPublicUrl(targetUrl);
      if (!guard.ok) return json(request, { ok: false, error: guard.error }, 400);
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(guard.url.toString(), {
          method: "HEAD", redirect: "manual", signal: ctrl.signal,
          headers: { "User-Agent": "SolHub/1.0" },
        });
        clearTimeout(t);
        if (reachableStatus(res.status)) {
          return json(request, { ok: true, status: res.status });
        }
        return json(request, { ok: false, status: res.status, error: `网站返回 ${res.status}` });
      } catch {
        return json(request, { ok: false, error: "网站无法访问，请检查 URL 是否正确" });
      }
    }

    /* ---------- 托管工具（官方沙箱工具） ----------
       2026-12-22：普通用户 HTML 上传入口已关闭（页面早已下线，但接口仍可上传任意
       HTML 到主域路径，存在钓鱼/垃圾内容与占用存储的风险）。仅保留管理员用管理口令
       发布的官方工具脚本通道；历史已托管工具仍可正常展示/删除。
       存储：PG kv，键 hosted:tool:<id>（无过期）；hosted:user:<login> 是该用户
       的工具索引（只存元信息，不含 html，避免列表请求拖着 1MB 跑）。 */
    if (url.pathname === "/hosted/submit" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      /* 官方工具用管理口令发布：不必登录，owner 固定 solhub（ownerType=official）；
         带 body.id 时覆盖已有记录，方便脚本反复发布同一件工具而不产生新 id。 */
      const admin = adminKeyOk(request, env);
      if (!admin) {
        return json(request, {
          ok: false,
          error: "HTML 在线工具上传已下线，不再接受普通用户上传。",
          code: "hosted_retired",
          retired: true,
        }, 410);
      }
      const identity = { login: "solhub", type: "official" };
      const body = await request.json().catch(() => null);
      if (!body) return json(request, { ok: false, error: "请求格式错误" }, 400);
      const name = String(body.name || "").trim().slice(0, 60);
      const description = String(body.description || "").trim().slice(0, 300);
      const html = String(body.html || "");
      if (!name) return json(request, { ok: false, error: "缺少工具名称" }, 400);
      if (!html.trim()) return json(request, { ok: false, error: "缺少 HTML 内容" }, 400);
      /* 1MB 上限（字符数 ≈ 字节数，中文标签场景偏保守但安全） */
      if (html.length > 1024 * 1024) return json(request, { ok: false, error: "HTML 超过 1MB 上限，请精简后重试" }, 413);
      /* 分类 / 标签 / 官网：产品页一级筛选「在线工具」需要，缺省给 productivity */
      const category = String(body.category || "").trim().slice(0, 40) || "productivity";
      const tags = Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 8)
        : String(body.tags || "")
            .split(/[,，、]/)
            .map((t) => t.trim().slice(0, 24))
            .filter(Boolean)
            .slice(0, 8);
      const websiteUrl = String(body.websiteUrl || "").trim().slice(0, 300);
      const listKey = `hosted:user:${identity.login}`;
      const mine = admin ? [] : ((await kvGetJSON(env, listKey, [])) || []);
      if (!admin && mine.length >= 20) {
        return json(request, { ok: false, error: "每个账号最多托管 20 个工具，请先删除不需要的" }, 403);
      }
      /* 上架配额：托管工具与社区产品共用一个免费额度。管理员脚本发布不收费。 */
      let hostedQuota = { charge: 0 };
      if (!admin) {
        const hostedHandle = (identity.user && identity.user.handle) || handleFromEmail(identity.login);
        hostedQuota = await submitQuotaCheck(env, identity.login, hostedHandle);
        if (hostedQuota.insufficient) {
          return json(request, {
            ok: false,
            code: "insufficient_points",
            error: hostedQuota.reason,
            balance: hostedQuota.balance,
            need: hostedQuota.charge,
          }, 402);
        }
      }
      /* 管理员可指定 id 覆盖（更新已有工具），否则新生成 */
      const idWanted = admin ? String(body.id || "").trim() : "";
      let id = /^[a-z0-9]{4,16}$/.test(idWanted) ? idWanted : "";
      const prev = id ? await kvGetJSON(env, `hosted:tool:${id}`, null) : null;
      if (!id) {
        for (let i = 0; i < 5; i++) {
          id = hostedToolId();
          if (!(await env.PROFILES.get(`hosted:tool:${id}`))) break;
          id = "";
        }
      }
      if (!id) return json(request, { ok: false, error: "生成 ID 失败，请重试" }, 500);
      const ownerPid = await pidOf(env, identity.login);
      const rec = {
        id,
        name,
        description,
        category,
        tags,
        websiteUrl,
        owner: identity.login,
        ownerUid: admin ? "" : identityUid(identity),
        /* 公开归属标识：邮箱账号记 handle，GitHub 账号记用户名 —— 主页按它聚合作品，
           因此索引里可以带 ownerPid，但绝不会带邮箱本身。 */
        ownerPid,
        ownerType: identity.type,
        createdAt: (prev && prev.createdAt) || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        html,
      };
      /* Logo 与署名只对管理员开放，普通用户提交不受影响（避免冒充官方） */
      if (admin) {
        const logo = normalizeHostedLogo(body.logo);
        if (logo) rec.logo = logo;
        else if (prev && prev.logo) rec.logo = prev.logo;
        rec.author = String(body.author || "").trim().slice(0, 40) || (prev && prev.author) || "SolHub 官方";
      }
      /* 普通用户也可以给自己的托管工具带图标：表单里一直有「图标」字段，
         以前提交后被静默丢掉。data URL 转存 picon，rec.icon 只留短链接；
         官方 Logo（rec.logo）仍然只有管理员能设。 */
      if (!admin) {
        const rawHostedIcon = String(body.icon || "").trim();
        if (/^data:image\//i.test(rawHostedIcon)) {
          const iconId = await saveProductIcon(env, rawHostedIcon);
          rec.icon = iconId ? `${apiBaseOf(request, env)}/icon/${iconId}` : ((prev && prev.icon) || "");
        } else if (rawHostedIcon) {
          rec.icon = rawHostedIcon.slice(0, 300);
        } else if (prev && prev.icon) {
          rec.icon = prev.icon;
        }
      }
      /* 超额扣积分：仅新建收取，覆盖已有工具（prev 存在）不重复收费 */
      let hostedCharged = 0;
      if (hostedQuota.charge > 0 && !prev) {
        const w = await addPoints(env, identity.login, -hostedQuota.charge, {
          type: "spend",
          note: `托管工具上架（超出前 ${FREE_PRODUCT_QUOTA} 个免费额度）· ${name}`,
          ref: id,
        });
        hostedCharged = hostedQuota.charge;
      }
      await kvPutJSON(env, `hosted:tool:${id}`, rec);
      if (!admin) {
        mine.unshift({ id, name, description, category, tags, createdAt: rec.createdAt });
        await kvPutJSON(env, listKey, mine);
      }
      /* 公开目录索引：产品页「在线工具」直接读它，避免遍历 kv。
         只放元信息，且**不含 owner**（邮箱登录名不能出现在公开列表里）。 */
      await hostedIndexAdd(env, rec);
      /* 创作者名录 60 秒实例缓存里存着作品数，新工具上线要立刻反映 */
      dropCreatorsCache();
      /* 托管工具也算作品：有作品且邮箱已验证时同样点亮黄V（管理员发布不算） */
      const verifiedGranted = admin ? false : await maybeGrantVerifiedBadge(env, identity.login, ownerPid);
      const notifyTo = admin ? "" : env.HOSTED_NOTIFY_EMAIL || "";
      if (notifyTo) {
        try {
          await sendMail(env, {
            to: notifyTo,
            subject: `[SolHub] 新托管工具：${name}`,
            text: `${identity.login} 上传了托管工具「${name}」(${id})，访问 https://solhub.work/tools/?id=${id}`,
            html: `<p>${identity.login} 上传了托管工具「${name}」(<code>${id}</code>)。</p><p><a href="https://solhub.work/tools/?id=${id}">打开托管页</a></p>`,
          });
        } catch { /* 通知失败不阻塞 */ }
      }
      return json(request, { ok: true, id, path: `/tools/?id=${id}`, charged: hostedCharged, verifiedGranted });
    }

    /* 公开社区目录：GET /community —— 返回完整的社区产品对象。
       产品列表页是构建期烘死的（src/data/community.json），仓库同步一旦失败，
       站内删掉的产品还会挂在列表里、新提交的又上不了线。前端挂载后用这份
       实时数据整体替掉「社区那部分」，删除/新增都立刻生效。 */
    if (url.pathname === "/community" && request.method === "GET") {
      const community = await readCommunity(env);
      const products = community
        .filter((p) => isListedProduct(p))
        .map((p) => ({
          id: p.id || p.slug,
          slug: p.slug,
          name: p.name || p.slug,
          icon: p.icon || "",
          screenshots: Array.isArray(p.screenshots) ? p.screenshots.filter(Boolean).slice(0, 4) : [],
          shortDescription: p.shortDescription || "",
          description: p.description || "",
          shortDescriptionEn: p.shortDescriptionEn || "",
          descriptionEn: p.descriptionEn || "",
          /* 英文作者提交的产品，中文站靠这两个字段显示中文（构建期同步也要带上） */
          shortDescriptionZh: p.shortDescriptionZh || "",
          descriptionZh: p.descriptionZh || "",
          websiteUrl: p.websiteUrl || "",
          category: canonicalCategory(p.category) || "other",
          tags: Array.isArray(p.tags) ? p.tags : [],
          developerName: p.developerName || "SolHub",
          developerLogin: p.developerLogin || p.submittedBy || "",
          publishedAt: p.publishedAt || "",
          launchBatch: p.launchBatch || "Community",
          verificationStatus: p.verificationStatus || "pending",
          verificationMethod: p.verificationMethod || "",
          verifiedAt: p.verifiedAt || "",
          ...(typeof p.rankPosition === "number" ? { rankPosition: p.rankPosition } : {}),
          ...(p.kind === "site" || p.kind === "tool" ? { kind: p.kind } : {}),
          /* indie = 独立开发者作品；大厂/编辑部精选产品已全部下架，不会再返回 company */
          ...(p.makerType === "indie" ? { makerType: p.makerType } : {}),
          isDemo: !!p.isDemo,
          /* 提交者用 handle/PID（公开标识），和主页、详情页用的是同一个值 */
          submittedBy: p.submittedBy || "",
        }));
      return json(request, { ok: true, products });
    }

    /* ---------- 单个产品详情（产品页兜底用：刚提交、静态页尚未重新构建时） ---------- */
    {
      const pm = url.pathname.match(/^\/product\/([^/]+)\/?$/);
      if (pm && request.method === "GET") {
        const slug = decodeURIComponent(pm[1]);
        const [community, index] = await Promise.all([readCommunity(env), readProductIndex(env)]);
        const view = (p) => ({
          id: p.id || p.slug,
          slug: p.slug,
          name: p.name || p.slug,
          icon: p.icon || "",
          screenshots: Array.isArray(p.screenshots) ? p.screenshots.filter(Boolean).slice(0, 4) : [],
          shortDescription: p.shortDescription || "",
          description: p.description || "",
          shortDescriptionEn: p.shortDescriptionEn || "",
          descriptionEn: p.descriptionEn || "",
          shortDescriptionZh: p.shortDescriptionZh || "",
          descriptionZh: p.descriptionZh || "",
          websiteUrl: p.websiteUrl || "",
          category: canonicalCategory(p.category) || "other",
          tags: Array.isArray(p.tags) ? p.tags : [],
          developerName: p.developerName || "SolHub",
          developerLogin: p.developerLogin || p.submittedBy || "",
          publishedAt: p.publishedAt || "",
          launchBatch: p.launchBatch || "Community",
          verificationStatus: p.verificationStatus || "pending",
          verificationMethod: p.verificationMethod || "",
          verifiedAt: p.verifiedAt || "",
          isDemo: !!p.isDemo,
          submittedBy: p.submittedBy || "",
        });
        const communityList = (Array.isArray(community) ? community : []).filter((p) => isListedProduct(p));
        /* 官方索引没有 makerType，靠社区里的 company slug 兜住，避免已下架的大厂产品借索引复活 */
        const delisted = new Set(
          (Array.isArray(community) ? community : [])
            .filter((p) => p && p.slug && catalogKind(p) === "company")
            .map((p) => p.slug),
        );
        const hit =
          communityList.find((p) => p.slug === slug) ||
          (index || []).find((p) => p && p.slug === slug && catalogKind(p) !== "company" && !delisted.has(p.slug));
        if (!hit) return json(request, { error: "产品不存在" }, 404);
        const cat = hit.category || "other";
        const related = communityList
          .filter((p) => p.slug !== slug)
          .sort((a, b) => Number((b.category || "other") === cat) - Number((a.category || "other") === cat))
          .slice(0, 2)
          .map(view);
        return json(request, { ok: true, product: view(hit), related });
      }
    }

    /* ---------- 公开目录（小程序 / 第三方客户端） ---------- */
    /* 网站的产品列表是构建期烘进去的（products.ts + community.json），运行时真源
       就是社区提交 KV（community.json 由它同步）。小程序要做到「和网站同步」只能
       读同一份，而不是各自维护一份快照。只返回卡片需要的字段。
       官方索引 KV 只在社区目录为空时兜底：它是社区目录的子集、且没有 makerType /
       descriptionEn 这些后加字段，先读它会把公司产品误当成独立开发者（首页也跟着错）。 */
    if (url.pathname === "/catalog" && request.method === "GET") {
      const [index, community, hosted] = await Promise.all([
        readProductIndex(env),
        readCommunity(env),
        hostedIndexRead(env),
      ]);
      const abs = (u) => {
        const v = String(u || "").trim();
        if (!v) return "";
        if (/^https?:\/\//i.test(v)) return v;
        return SITE_BASE + (v.startsWith("/") ? v : `/${v}`);
      };
      /* 形态按分类推断，口径与网站 src/data/products.ts 的 productKind() 一致 */
      const kindOf = (p) =>
        p.kind === "tool" || TOOL_CATEGORIES.has(canonicalCategory(p.category)) ? "tool" : "site";
      const seen = new Set();
      const out = [];
      const push = (item) => {
        if (!item || !item.slug || seen.has(item.slug)) return;
        seen.add(item.slug);
        out.push({ ...item, sort_rank: out.length });
      };
      const card = (p, kind) => ({
        slug: p.slug,
        name: p.name || p.slug,
        short_desc: p.shortDescription || "",
        description: p.description || "",
        url: abs(p.websiteUrl),
        icon: abs(p.icon),
        category: canonicalCategory(p.category) || "other",
        category_name: categoryLabel(p.category),
        /* 一级分组：小程序按「AI / 设计 / 创作…」铺分类 chips，和网站同一套层级 */
        category_group: CATEGORY_GROUPS[canonicalCategory(p.category)] || "",
        category_group_name: CATEGORY_GROUP_NAMES[CATEGORY_GROUPS[canonicalCategory(p.category)]] || "",
        tags: Array.isArray(p.tags) ? p.tags.slice(0, 6) : [],
        kind,
        /* 出品方：产品库只保留独立产品与 SolHub 官方产品（大厂/编辑部精选产品已下架） */
        maker_type: catalogKind(p),
        /* 收录日期：小程序「最新收录」排序要用；托管工具取创建时间 */
        published_at: p.publishedAt || p.createdAt || "",
        verification_status: p.verificationStatus || "",
        /* 小程序详情页要区分「作者」与「收录方」：收录的是别人做的网站时，
           作者名不能拿去链到收录方主页，两者分开给 */
        developer: p.developerName || "",
        curator: p.submittedBy && p.submittedBy !== p.developerLogin ? p.submittedBy : "",
      });

      const delisted = new Set(
        (Array.isArray(community) ? community : [])
          .filter((p) => p && p.slug && catalogKind(p) === "company")
          .map((p) => p.slug),
      );
      for (const p of (community.length ? community : index)) {
        if (!isListedProduct(p) || delisted.has(p.slug)) continue;
        push(card(p, kindOf(p)));
      }
      for (const t of hosted) {
        if (!t || !t.id || t.hidden) continue;
        push({
          slug: `tool-${t.id}`,
          name: t.name || t.id,
          short_desc: t.description || "",
          description: "",
          url: `${SITE_BASE}/tools/?id=${encodeURIComponent(t.id)}`,
          icon: t.hasLogo ? `${imgBase}/hosted/logo/${encodeURIComponent(t.id)}` : "",
          category: t.category || "productivity",
          category_name: categoryLabel(t.category),
          tags: Array.isArray(t.tags) ? t.tags.slice(0, 6) : [],
          kind: "tool",
          verification_status: "verified",
          maker_type: "indie",
          published_at: t.createdAt || "",
        });
      }
      return json(request, { ok: true, count: out.length, products: out });
    }

    /* 公开托管工具目录：GET /hosted/list?category=&limit=&offset=
       产品页「在线工具」用，无需登录。只返回元信息，不含 html / owner。 */
    if (url.pathname === "/hosted/list" && request.method === "GET") {
      const all = await hostedIndexRead(env);
      const cat = String(url.searchParams.get("category") || "").trim();
      const limitRaw = parseInt(url.searchParams.get("limit") || "60", 10);
      const offsetRaw = parseInt(url.searchParams.get("offset") || "0", 10);
      const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 60, 1), 100);
      const offset = Math.max(Number.isFinite(offsetRaw) ? offsetRaw : 0, 0);
      let list = all.filter((t) => t && t.id && !t.hidden);
      if (cat && cat !== "all") list = list.filter((t) => t.category === cat);
      list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      const page = list.slice(offset, offset + limit);
      return json(request, {
        ok: true,
        total: list.length,
        hasMore: offset + page.length < list.length,
        tools: page.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description || "",
          category: t.category || "productivity",
          tags: Array.isArray(t.tags) ? t.tags : [],
          createdAt: t.createdAt || "",
          author: t.author || "",
          logoUrl: t.hasLogo ? `${imgBase}/hosted/logo/${t.id}` : "",
        })),
      });
    }

    /* 我托管的工具：GET /hosted/mine（登录，返回元信息列表）。
       必须放在通用 /hosted/<id> 路由之前 —— "mine" 本身就是合法 id 格式。 */
    if (url.pathname === "/hosted/mine" && request.method === "GET") {
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const mine = (await kvGetJSON(env, `hosted:user:${identity.login}`, [])) || [];
      return json(request, { ok: true, tools: mine });
    }

    /* 工具图标：GET /hosted/logo/<id> —— 直接发图片字节。
       库里存的是 data URI，这里解码成二进制；没有图标返回 404，前端回落通用占位图。 */
    {
      const m = url.pathname.match(/^\/hosted\/logo\/([a-z0-9]{4,16})$/);
      if (m && request.method === "GET") {
        const rec = await kvGetJSON(env, `hosted:tool:${m[1]}`, null);
        const lm =
          rec && typeof rec.logo === "string"
            ? rec.logo.match(/^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]+)$/)
            : null;
        if (!lm) {
          return new Response("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
        }
        const bin = atob(lm[2]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Response(bytes, {
          status: 200,
          headers: {
            ...corsFor(request),
            "Content-Type": lm[1],
            "Cache-Control": "public, max-age=604800",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          },
        });
      }
    }

    /* 只改图标（管理员）：POST /admin/hosted/<id>/logo
       用于给早期上传、还没有图标的工具补 Logo —— 不动 owner，
       原来的上传者依然能在「我」页删除自己的工具。 */
    {
      const m = url.pathname.match(/^\/admin\/hosted\/([a-z0-9]{4,16})\/logo$/);
      if (m && request.method === "POST") {
        if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
        const rec = await kvGetJSON(env, `hosted:tool:${m[1]}`, null);
        if (!rec) return json(request, { ok: false, error: "工具不存在" }, 404);
        const body = await request.json().catch(() => ({}));
        const logo = normalizeHostedLogo(body.logo);
        if (!logo) return json(request, { ok: false, error: "图标格式不支持或体积过大" }, 400);
        rec.logo = logo;
        await kvPutJSON(env, `hosted:tool:${rec.id}`, rec);
        await hostedIndexAdd(env, rec);
        return json(request, { ok: true, id: rec.id });
      }
    }

    /* 补社区产品的中文简介：POST /admin/community/zh
       英文用户提交的产品 shortDescription 本身就是英文，中文站就显示成英文了
       （2026-12-09 列表页实测 6 条）。这里反向补中文，写 shortDescriptionZh /
       descriptionZh —— 不动原标题字段，避免把作者写的英文原文覆盖掉。 */
    if (url.pathname === "/admin/community/zh" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
      const body = await request.json().catch(() => ({}));
      const chunk = Math.min(12, Math.max(1, Number(body.chunk) || 6));
      const community = await readCommunity(env);
      const hasZh = (s) => /[\u4e00-\u9fff]/.test(String(s || ""));
      const todo = community
        .filter((p) => p && p.slug && !hasZh(p.shortDescription) && !p.shortDescriptionZh)
        .slice(0, chunk);
      if (!todo.length) return json(request, { ok: true, updated: 0, left: 0, done: true });

      const payload = todo.map((p) => ({
        slug: p.slug,
        name: p.name,
        short: clampStr(p.shortDescription, 200),
        desc: clampText(p.description, 600),
      }));
      const prompt =
        "下面是一批英文产品资料，请为每个产品写中文版，给中文站的读者看。\n" +
        "要求：\n" +
        "1. 只输出 JSON：{\"items\":[{\"slug\":\"...\",\"short\":\"...\",\"desc\":\"...\"}]}，条数与顺序与输入一致；\n" +
        "2. short 是一句话（不超过 40 个汉字），说清这是什么、给谁用，不要口号；\n" +
        "3. desc 是两到三句通顺中文（不超过 120 字），信息说全，不要逐字直译；\n" +
        "4. 产品名、公司名、专有名词保留原文；不编造英文里没有的功能或数据；\n" +
        "5. 语气像中文科技媒体的产品介绍，不要出现「本文」「翻译」这类词。\n\n" +
        "产品资料：\n" + JSON.stringify(payload, null, 1);
      const ai = await deepseekChat(env, [{ role: "user", content: prompt }], 2400);
      if (ai.error) return json(request, { ok: false, error: ai.error }, 502);
      const items = Array.isArray(ai.data && ai.data.items) ? ai.data.items : [];
      const byslug = new Map(items.map((x) => [String((x && x.slug) || ""), x]));

      let updated = 0;
      const next = community.map((p) => {
        if (!p || !p.slug) return p;
        const t = byslug.get(p.slug);
        if (!t) return p;
        const short = String(t.short || "").trim().slice(0, 200);
        const desc = String(t.desc || "").trim().slice(0, 900);
        if (!short && !desc) return p;
        updated += 1;
        return { ...p, shortDescriptionZh: short, descriptionZh: desc };
      });
      if (updated) await kvPutJSON(env, KV_COMMUNITY, next);
      const left = next.filter((p) => p && p.slug && !hasZh(p.shortDescription) && !p.shortDescriptionZh).length;
      return json(request, { ok: true, updated, left, done: left === 0 });
    }

    /* 补社区产品的英文简介：POST /admin/community/en
       英文站的产品卡片/详情页读 productShortDescription()，其中用户提交的产品
       没有英文，英文页就只剩中文正文。这里用模型批量补两段英文，
       写回 catalog:community:v1 的 shortDescriptionEn / descriptionEn。
       幂等：已经有英文的跳过；一次最多翻 limit 条（默认 20，上限 40）。 */
    if (url.pathname === "/admin/community/en" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
      const body = await request.json().catch(() => ({}));
      const limit = Math.min(40, Math.max(1, Number(body.limit) || 20));
      /* 一批几条：模型输出 JSON 一旦超过 max_tokens 就会被截断成非法 JSON，
         所以按条数小批跑。默认 6 条，单条最多 12 条。 */
      const chunk = Math.min(12, Math.max(1, Number(body.chunk) || 6));
      const community = await readCommunity(env);
      const hasZh = (s) => /[\u4e00-\u9fff]/.test(String(s || ""));
      const missingAll = community.filter(
        (p) => p && p.slug && (hasZh(p.shortDescription) || hasZh(p.description)) && (!p.shortDescriptionEn || !p.descriptionEn),
      );
      const todo = missingAll.slice(0, Math.min(limit, chunk));
      if (!todo.length) return json(request, { ok: true, updated: 0, left: 0, done: true });

      const payload = todo.map((p) => ({
        slug: p.slug,
        name: p.name,
        short: clampStr(p.shortDescription, 200),
        desc: clampText(p.description, 600),
      }));
      const prompt =
        "你是英文官网的编辑。下面是一批产品的中文资料，请为每个产品写英文版。\n" +
        "要求：\n" +
        "1. 只输出 JSON：{\"items\":[{\"slug\":\"...\",\"short\":\"...\",\"desc\":\"...\"}]}，条数与顺序与输入一致；\n" +
        "2. short 是一句话（不超过 100 个字符），说明这个产品是什么、给谁用，不要口号；\n" +
        "3. desc 是两到三句完整英文（不超过 70 个词），把中文信息说全，不要逐字直译，按英文官网的语气写；\n" +
        "4. 产品名、公司名、专有名词保留原文；不编造中文里没有的功能、数据、价格或承诺；\n" +
        "5. 不要用「我们」开头，不要出现「Chinese」「translated」这类词。\n\n" +
        "产品资料：\n" + JSON.stringify(payload, null, 1);
      const ai = await deepseekChat(env, [{ role: "user", content: prompt }], 2400);
      if (ai.error) return json(request, { ok: false, error: ai.error }, 502);
      const items = Array.isArray(ai.data && ai.data.items) ? ai.data.items : [];
      const byslug = new Map(items.map((x) => [String(x && x.slug || ""), x]));

      let updated = 0;
      const next = community.map((p) => {
        if (!p || !p.slug) return p;
        const t = byslug.get(p.slug);
        if (!t) return p;
        const short = String(t.short || "").trim().slice(0, 200);
        const desc = String(t.desc || "").trim().slice(0, 900);
        if (!short && !desc) return p;
        updated += 1;
        return {
          ...p,
          shortDescriptionEn: short || p.shortDescriptionEn || "",
          descriptionEn: desc || p.descriptionEn || "",
        };
      });
      if (updated) await kvPutJSON(env, KV_COMMUNITY, next);
      /* 静态详情页与 sitemap 由构建期读仓库文件生成，这里顺手把结果推回仓库，
         省得每次补完还要本地跑一遍同步脚本（失败不影响已写的 KV）。 */
      let pushed = null;
      if (updated) {
        pushed = await pushCommunityToRepo(env, next, "chore: 补产品英文简介").catch(() => null);
      }
      const left = next.filter((p) => p && p.slug && (hasZh(p.shortDescription) || hasZh(p.description)) && (!p.shortDescriptionEn || !p.descriptionEn)).length;
      return json(request, { ok: true, updated, left, done: left === 0, pushed: pushed && pushed.ok === true });
    }

    /* 社区数据 ↔ 仓库 同步自检：GET /admin/sync-status
       返回 PAT 是否配置、能否读到仓库文件、KV 与仓库的条目差异。 */
    if (url.pathname === "/admin/sync-status" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
      const kvCommunity = await kvGetJSON(env, KV_COMMUNITY, []);
      const probe = await probeCommunityRepo(env);
      return json(request, {
        ok: true,
        hasPat: !!env.GITHUB_PAT,
        repo: REPO,
        kvCount: Array.isArray(kvCommunity) ? kvCommunity.length : 0,
        kvSlugs: (Array.isArray(kvCommunity) ? kvCommunity : []).map((p) => p && p.slug).filter(Boolean),
        repoRead: probe,
      });
    }

    /* 强推一次社区数据到仓库：POST /admin/sync-community
       用于「站内已删但静态页还挂着」的事后修复，不需要重新登录或等别人触发。 */
    if (url.pathname === "/admin/sync-community" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
      const community = await readCommunity(env);
      const res = await pushCommunityToRepo(env, community, "chore: 同步社区产品目录（运维手动触发）");
      return json(request, { ...res, count: community.length });
    }

    /* 重建托管目录索引（管理员）：POST /admin/hosted/reindex
       用途：早期索引条目没有 ownerPid（主页/名录按人聚合作品需要），这里按
       hosted:tool:<id> 里的 owner 重新算一遍 PID 并整体重写索引。幂等，可反复跑。 */
    if (url.pathname === "/admin/hosted/reindex" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
      const list = await hostedIndexRead(env);
      const next = [];
      let fixed = 0;
      for (const t of list) {
        if (!t || !t.id) continue;
        const rec = await kvGetJSON(env, `hosted:tool:${t.id}`, null);
        if (!rec) continue; /* 索引里残留但记录已删 → 顺手清掉 */
        if (!rec.ownerPid && rec.owner) {
          rec.ownerPid = await pidOf(env, rec.owner);
          await kvPutJSON(env, `hosted:tool:${rec.id}`, rec);
          fixed++;
        }
        next.push(hostedMeta(rec));
      }
      await kvPutJSON(env, HOSTED_INDEX_KEY, next.slice(0, HOSTED_INDEX_MAX));
      dropCreatorsCache();
      return json(request, { ok: true, total: next.length, fixed });
    }

    /* 单个托管工具的元信息：GET /hosted/meta/<id>
       详情页 /tools/?id= 用。只回元信息，**不含 html 与邮箱登录名**：
       owner 只有在 GitHub 登录时（ownerType==="github"）才作为 handle 公开，
       邮箱登录的账号一律不透露。 */
    {
      const m = url.pathname.match(/^\/hosted\/meta\/([a-z0-9]{4,16})$/);
      if (m && request.method === "GET") {
        const rec = await kvGetJSON(env, `hosted:tool:${m[1]}`, null);
        if (!rec || rec.hidden) return json(request, { ok: false, error: "工具不存在" }, 404);
        return json(request, {
          ok: true,
          tool: {
            id: rec.id,
            name: rec.name,
            description: rec.description || "",
            category: rec.category || "productivity",
            tags: Array.isArray(rec.tags) ? rec.tags : [],
            createdAt: rec.createdAt || "",
            websiteUrl: /^https?:\/\//i.test(rec.websiteUrl || "") ? rec.websiteUrl : "",
            ownerHandle: rec.ownerType === "github" ? String(rec.owner || "") : "",
            author: rec.author || (rec.ownerType === "official" ? "SolHub 官方" : ""),
            logoUrl: rec.logo ? `${imgBase}/hosted/logo/${rec.id}` : "",
          },
        });
      }
    }

    /* 工具本体：GET /hosted/<id>，输出原始 HTML（沙箱响应头） */
    {
      const m = url.pathname.match(/^\/hosted\/([a-z0-9]{4,16})$/);
      if (m && request.method === "GET") {
        const rec = await kvGetJSON(env, `hosted:tool:${m[1]}`, null);
        if (!rec || typeof rec.html !== "string" || !rec.html.trim()) {
          return new Response("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
        }
        return new Response(rec.html, {
          status: 200,
          headers: {
            ...corsFor(request),
            "Content-Type": "text/html; charset=utf-8",
            /* 网关会默认加 content-disposition: attachment（iframe 里会变成
               下载而不是渲染），必须显式 inline 覆盖。 */
            "Content-Disposition": "inline",
            /* 不含 allow-same-origin：不透明 origin，读不到主站 Cookie/存储 */
            "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Cache-Control": "no-store",
          },
        });
      }
    }

    /* 删除自己的托管工具：DELETE /hosted/<id> */
    {
      const m = url.pathname.match(/^\/hosted\/([a-z0-9]{4,16})$/);
      if (m && request.method === "DELETE") {
        const identity = await getIdentity(request, env);
        if (!identity) return json(request, { error: "请先登录" }, 401);
        const rec = await kvGetJSON(env, `hosted:tool:${m[1]}`, null);
        if (!rec) return json(request, { ok: false, error: "工具不存在" }, 404);
        const owned = rec.ownerUid
          ? String(rec.ownerUid).toLowerCase() === identityUid(identity)
          : await ownerMatches(env, rec.owner, identity);
        if (!owned) return json(request, { ok: false, error: "只能删除自己上传的工具" }, 403);
        await env.PROFILES.delete(`hosted:tool:${m[1]}`);
        const listKey = `hosted:user:${identity.login}`;
        const mine = ((await kvGetJSON(env, listKey, [])) || []).filter((t) => t.id !== m[1]);
        await kvPutJSON(env, listKey, mine);
        await hostedIndexRemove(env, m[1]);
        dropCreatorsCache();
        return json(request, { ok: true });
      }
    }

    /* ---------- 提交产品（登录用户自动收录到 community.json） ---------- */
    if (url.pathname === "/publish" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      /* 2026-12-06 起：邮箱未验证不许提交（已有产品不受影响，仍可编辑/删除）。
         目的是让「黄V」与「能上架」都指向同一个可信身份：邮箱能收信。 */
      if (!identity.user?.emailVerified) {
        return json(
          request,
          { error: "提交产品前需要先验证邮箱：打开「个人中心 → 账号安全」发送验证邮件，点开邮件里的链接后再回来提交", code: "email_unverified" },
          403,
        );
      }

      /* 提交限流：同一账号 1 小时最多 6 个。
         产品目录是「整块读-改-写」，不限流的话一个账号脚本连刷几十条
         会把目录撑爆，还会连带覆盖别人同时提交的内容。 */
      const pubKey = `publish:hour:${identity.login}`;
      const pubState = await rateLimitPeek(pubKey);
      if (pubState.count >= 6) {
        return json(
          request,
          { error: `提交太频繁，请 ${retryAfterSec(pubState.startedAt, 3600)} 秒后再试` },
          429,
        );
      }

      let data;
      try { data = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const name = String(data.name || "").slice(0, 80);
      const websiteUrl = String(data.websiteUrl || "");
      if (!name) return json(request, { error: "产品名称不能为空" }, 400);
      if (!websiteUrl || !/^https?:\/\//.test(websiteUrl)) return json(request, { error: "官网 URL 不能为空且需以 http(s):// 开头" }, 400);
      /* 只允许公网地址，防止拿本站当内网跳板（SSRF） */
      const pubGuard = assertPublicUrl(websiteUrl);
      if (!pubGuard.ok) return json(request, { error: pubGuard.error }, 400);

      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 5000);
        const checkRes = await fetch(pubGuard.url.toString(), {
          method: "HEAD", redirect: "manual", signal: ctrl.signal,
          headers: { "User-Agent": "SolHub/1.0" },
        });
        clearTimeout(t);
        if (!reachableStatus(checkRes.status)) {
          return json(request, { error: `网站 ${websiteUrl} 返回 ${checkRes.status}，无法收录` }, 400);
        }
      } catch {
        return json(request, { error: `无法访问 ${websiteUrl}，请确认网站可以正常打开` }, 400);
      }

      const community = await readCommunity(env);

      /* 同一个网站只收一次：按「域名 + 路径」归一化比对（忽略 www. 前缀、
         末尾斜杠、大小写、query 与 fragment）。否则同一产品可以换个写法反复提交。 */
      const normSite = (u) => {
        try {
          const x = new URL(String(u || ""));
          const host = x.hostname.toLowerCase().replace(/^www\./, "");
          const path = x.pathname.replace(/\/+$/, "").toLowerCase();
          return `${host}${path}`;
        } catch {
          return "";
        }
      };
      const targetSite = normSite(websiteUrl);
      if (targetSite) {
        const dup = community.find((p) => p && normSite(p.websiteUrl) === targetSite);
        if (dup) {
          return json(
            request,
            { error: `这个网站已经被收录过了（${dup.name}），可以在「我的收录」里编辑它`, duplicated: true },
            409,
          );
        }
      }

      /* 中文名清洗后会变成空串，旧逻辑直接拼时间戳，产出 "-mxeegd7i" 这种以横杠开头的
         slug（即答侠就这样上线的）。空名时退到官网域名，再不行用 product，
         保证 slug 一定以字母数字开头。 */
      const slugBase = (s) =>
        String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
      const siteHost = (() => {
        try {
          const host = new URL(websiteUrl).hostname.replace(/^www\./, "");
          return host.split(".").slice(0, -1).join("-");
        } catch { return ""; }
      })();
      const slug = `${slugBase(name) || slugBase(siteHost) || "product"}-${Date.now().toString(36)}`;
      const who = await displayOf(env, identity);

      /* 上架配额：校验和扣费都放在去重之后，失败/重复的提交不收费。
         余额不足直接返回 402，前端据此引导去钱包兑换。
         发布卡（launch）：发布产品时抵扣 200 积分上架费，只需在超出免费额度（需要扣 200 积分）时有用。 */
      let publishCardId = "";
      if (data.cardId) {
        const inv0 = await rewardInventoryRead(env, identity.login);
        const c0 = inv0.cards.find((c) => c && c.id === data.cardId && !c.used && c.item === "launch");
        if (!c0) return json(request, { error: "这张发布卡不可用（已使用或不存在）" }, 400);
        publishCardId = c0.id;
      }
      const quota = await submitQuotaCheck(env, identity.login, who.login);
      const publishDue = Math.max(0, quota.charge - (publishCardId ? REWARD_ITEMS.launch.cost : 0));
      if (quota.insufficient && publishDue > 0) {
        return json(request, {
          error: quota.reason,
          code: "insufficient_points",
          balance: quota.balance,
          need: publishDue,
        }, 402);
      }
      if (quota.insufficient && publishDue === 0) {
        /* 余额不足但发布卡可以全额抵扣：视为通过 */
        quota.charge = 0;
        quota.insufficient = false;
      }

      /* 图标：外链原样存；表单上传的 data URL 转存成 /icon/<id> 短链接
         （以前这里直接丢掉 data:，等于「上传了 Logo 但页面没有图」）。 */
      const rawIcon = String(data.iconUrl || "").trim();
      let icon = "";
      if (/^data:image\//i.test(rawIcon)) {
        const iconId = await saveProductIcon(env, rawIcon);
        if (iconId) icon = `${apiBaseOf(request, env)}/icon/${iconId}`;
      } else if (rawIcon) {
        icon = rawIcon.slice(0, 300);
      }
      /* 截图：用户上传优先；没有上传时自动抓取官网首页截图（失败不影响提交） */
      let screenshots = await resolveSubmittedScreenshots(env, data.screenshots, request);
      if (!screenshots.length) {
        const autoShot = await captureSiteScreenshot(env, websiteUrl, request);
        if (autoShot) screenshots = [autoShot];
      }
      const newProduct = {
        id: slug,
        slug,
        name,
        shortDescription: String(data.shortDescription || "").slice(0, 200),
        description: String(data.description || data.shortDescription || "").slice(0, 2000),
        websiteUrl,
        icon,
        ...(screenshots.length ? { screenshots } : {}),
        category: String(data.category || "other"),
        tags: Array.isArray(data.tags) ? data.tags.slice(0, 8) : String(data.tags || "").split(",").map((t) => t.trim()).filter(Boolean),
        developerName: String(data.developerName || who.name).slice(0, 80),
        publishedAt: new Date().toISOString().slice(0, 10),
        launchBatch: "Community",
        verificationStatus: "verified",
        verificationMethod: "官网链接自动检测可访问，已自动收录上线",
        verifiedAt: new Date().toISOString().slice(0, 10),
        isDemo: false,
        submittedBy: who.login,
        ownerUid: identityUid(identity),
      };
      community.push(newProduct);

      /* 超额部分扣积分并记明细；额度内 charge=0 不动钱包。
         扣费在写 KV 之前完成，保证「收录上线」与「积分已扣」一致。 */
      let charged = 0;
      let balanceAfter = null;
      let usedPublishCard = false;
      if (publishCardId) {
        /* 持卡即消耗（无论配额档位是否要扣分）；抵扣额度 = max(0, charge - 200) → 超出部分仍需补分 */
        const inv1 = await rewardInventoryRead(env, identity.login);
        const hit = inv1.cards.find((c) => c && c.id === publishCardId && c.item === "launch" && !c.used);
        if (hit) {
          if (!(await claimRewardCardOnce(env, identity, hit.id))) {
            return json(request, { error: "这张发布卡已被使用，请刷新后重试" }, 400);
          }
          hit.used = true;
          hit.usedAt = new Date().toISOString();
          hit.note = `发布产品 · ${name}`;
          inv1.history = [{ id: hit.id, item: hit.item, at: hit.usedAt, note: hit.note, kind: "use" }, ...(Array.isArray(inv1.history) ? inv1.history : [])].slice(0, REWARD_INVENTORY_HISTORY);
          await rewardInventoryWrite(env, identity.login, inv1);
          usedPublishCard = true;
        }
      }
      const chargeNow = publishCardId && usedPublishCard ? Math.max(0, quota.charge - REWARD_ITEMS.launch.cost) : quota.charge;
      if (chargeNow > 0) {
        const w = await addPoints(env, identity.login, -chargeNow, {
          type: "spend",
          note: `产品上架（超出前 ${FREE_PRODUCT_QUOTA} 个免费额度）${usedPublishCard ? ` · 发布卡抵 ${REWARD_ITEMS.launch.cost}` : ""} · ${name}`,
          ref: slug,
        });
        charged = chargeNow;
        balanceAfter = w.balance;
      }

      /* 主存储：写回 KV，产品立刻出现在个人主页与「我的收录」 */
      await kvPutJSON(env, KV_COMMUNITY, community);
      await rateLimitHit(pubKey, 3600);
      /* 原 submit:count:v1 只是展示用累计次数且没有读取方，已移除，少一次 KV 写 */

      /* 黄V：邮箱已验证 + 名下有作品就点亮（幂等，条件后达成也能补判） */
      const verifiedGranted = await maybeGrantVerifiedBadge(env, identity.login, who.login);

      /* 旧的「累计满 10 个奖励 500 积分」已移除：新收费口径下第 4~10 个
         恰好要花 1400 积分，留着等于对冲收费、整个机制失效。 */

      /* 尽力同步到仓库（供静态站构建期目录；PAT 缺失或失败不影响提交结果） */
      const synced = await syncCommunityToRepo(env, community, `community: add ${name} by @${who.login}`);
      return json(request, {
        ok: true,
        product: newProduct,
        synced,
        verifiedGranted,
        charged,
        balanceAfter,
        usedCard: usedPublishCard || undefined,
        freeQuota: FREE_PRODUCT_QUOTA,
        message: verifiedGranted
          ? `链接检测通过，产品已收录上线；邮箱已验证且名下满 ${VERIFIED_BADGE_WORKS} 个作品，黄V已自动点亮`
          : "链接检测通过，产品已自动收录上线",
      });
    }

    /* ---------- 我的收录产品 ---------- */
    if (url.pathname === "/my-products" && request.method === "GET") {
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "not authenticated" }, 401);
      const myPid = await pidOf(env, identity.login);
      const [community, index, mine] = await Promise.all([
        readCommunity(env),
        readProductIndex(env),
        kvGetJSON(env, `user:${identity.login}`, null),
      ]);
      const communityProducts = await productsOfIdentity(env, community, identity);
      const claimed = mergeProducts(
        communityProducts,
        await claimedSlugsForIdentity(env, index, identity, mine),
        index,
      );
      return json(request, { products: claimed });
    }

    if (url.pathname.startsWith("/my-products/")) {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "not authenticated" }, 401);
      const slug = url.pathname.split("/")[2];

      const community = await readCommunity(env);
      const myPid = await pidOf(env, identity.login);
      let idx = -1;
      for (let i = 0; i < community.length; i++) {
        if (community[i].slug === slug && await communityProductOwnedBy(env, community[i], identity)) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        /* 社区目录里没有：可能是官方目录索引（catalog:index:v1）里的作品。
           这类条目过去在「我的产品」里可见，但隐藏 / 删除都会落到这里，之前直接 404
           （表现为「产品不存在或不是你的」）。这里补齐目录条目的隐藏与移除。 */
        const [index, mine] = await Promise.all([
          readProductIndex(env),
          kvGetJSON(env, `user:${identity.login}`, null),
        ]);
        const claimedSlugs = claimedSlugsOf(mine);
        let iidx = -1;
        let owned = false;
        for (let i = 0; i < index.length; i++) {
          const p = index[i];
          if (!p || p.slug !== slug) continue;
          if (await productOwnedBy(env, p, identity)) { iidx = i; owned = true; break; }
          if (claimedSlugs.includes(slug)) { iidx = i; break; }
        }
        if (iidx === -1) return json(request, { error: "产品不存在或不是你的" }, 404);

        if (request.method === "DELETE") {
          /* 自己的目录作品：从官方目录索引移除；仅手动认领的：只解除认领，不动目录本体 */
          if (owned) {
            index.splice(iidx, 1);
            await kvPutJSON(env, KV_INDEX, index);
          }
          if (owned || claimedSlugs.includes(slug)) {
            const nextClaims = claimedSlugs.filter((s) => s !== slug);
            if (mine) await kvPutJSON(env, `user:${identity.login}`, { ...mine, productSlugs: nextClaims });
          }
          dropCreatorsCache();
          return json(request, { ok: true, synced: false, removedFromCatalog: owned });
        }

        if (request.method === "PUT") {
          let body = {};
          try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
          const editsFields = ["name", "shortDescription", "description", "websiteUrl", "category", "tags", "iconUrl", "developerName"]
            .some((k) => body[k] !== undefined);
          if (editsFields) {
            return json(request, { error: "该产品来自官方目录，暂不支持直接修改；可隐藏或删除后重新提交" }, 400);
          }
          if (typeof body.hidden === "boolean") {
            if (!owned) return json(request, { error: "只能隐藏本人名下的产品" }, 403);
            index[iidx] = { ...index[iidx], hidden: body.hidden };
            await kvPutJSON(env, KV_INDEX, index);
            dropCreatorsCache();
            return json(request, { ok: true, synced: false });
          }
          return json(request, { error: "没有可保存的修改" }, 400);
        }

        return json(request, { error: "method not allowed" }, 405);
      }

      if (request.method === "DELETE") {
        community.splice(idx, 1);
      } else if (request.method === "PUT") {
        const body = await request.json();
        const p = community[idx];
        /* 若修改了官网链接，重新检测可达性 */
        if (body.websiteUrl) {
          const nextUrl = String(body.websiteUrl);
          if (nextUrl !== p.websiteUrl) {
            if (!/^https?:\/\//.test(nextUrl)) return json(request, { error: "官网 URL 需以 http(s):// 开头" }, 400);
            const nextGuard = assertPublicUrl(nextUrl);
            if (!nextGuard.ok) return json(request, { error: nextGuard.error }, 400);
            try {
              const ctrl = new AbortController();
              const t = setTimeout(() => ctrl.abort(), 5000);
              const checkRes = await fetch(nextGuard.url.toString(), {
                method: "HEAD", redirect: "manual", signal: ctrl.signal,
                headers: { "User-Agent": "SolHub/1.0" },
              });
              clearTimeout(t);
              if (!reachableStatus(checkRes.status)) {
                return json(request, { error: `网站返回 ${checkRes.status}，链接需可正常打开才能保存` }, 400);
              }
            } catch {
              return json(request, { error: "无法访问新的官网链接，请确认网站可以正常打开" }, 400);
            }
          }
        }
        if (body.name) p.name = String(body.name).slice(0, 80);
        if (body.shortDescription) p.shortDescription = String(body.shortDescription).slice(0, 200);
        if (body.description) p.description = String(body.description).slice(0, 2000);
        if (body.websiteUrl) p.websiteUrl = String(body.websiteUrl);
        if (body.category) p.category = String(body.category);
        if (body.tags) p.tags = body.tags.slice(0, 8);
        /* 图标：上传的 data URL 转存 /icon/<id>，外链原样存，显式空串表示清掉 */
        if (typeof body.iconUrl === "string") {
          const rawIcon = body.iconUrl.trim();
          if (!rawIcon) {
            delete p.icon;
          } else if (/^data:image\//i.test(rawIcon)) {
            const iconId = await saveProductIcon(env, rawIcon);
            if (iconId) p.icon = `${apiBaseOf(request, env)}/icon/${iconId}`;
          } else {
            p.icon = rawIcon.slice(0, 300);
          }
        }
        if (body.developerName) p.developerName = String(body.developerName).slice(0, 80);
        /* 隐藏/取消隐藏：用户主动控制产品是否出现在创作者主页与公开目录。
           只改自己产品的这个标记，不影响审核状态。 */
        if (typeof body.hidden === "boolean") p.hidden = body.hidden;
      }

      /* 主存储：写回 KV（保证个人主页 / 我的收录立即可见） */
      await kvPutJSON(env, KV_COMMUNITY, community);
      /* 尽力同步到仓库（供静态站构建期目录；PAT 缺失或失败不影响结果） */
      const synced = await pushCommunityToRepo(
        env,
        community,
        `${request.method === "DELETE" ? "remove" : "update"} community product ${slug} by @${myPid}`,
      );
      dropCreatorsCache();
      return json(request, { ok: true, synced: synced.ok, syncError: synced.error || "" });
    }

    /* ================= 管理后台 ================= */

    /* ---------- 管理后台 · 权益任务配置（GET / PUT） ---------- */
    if (url.pathname === "/admin/rewards/tasks" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      const saved = await kvGetJSON(env, REWARD_TASK_CFG_KEY, null, true).catch(() => null);
      const tasks = await rewardTasksConfigRead(env);
      return json(request, {
        ok: true,
        tasks,
        defaults: DEFAULT_REWARD_TASKS,
        stages: REWARD_TASK_STAGES,
        conditions: Object.entries(REWARD_TASK_CONDITIONS).map(([key, v]) => ({
          key,
          label: v.zh,
          labelEn: v.en,
          unit: v.unitZh,
          unitEn: v.unitEn,
        })),
        cards: Object.values(REWARD_ITEMS).map((it) => rewardItemView(it.key)),
        savedAt: (saved && saved.updatedAt) || "",
      });
    }

    if (url.pathname === "/admin/rewards/tasks" && request.method === "PUT") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      if (!Array.isArray(body.tasks) || body.tasks.length > 50) {
        return json(request, { error: "任务列表格式不正确（最多 50 个任务）" }, 400);
      }
      const cleaned = [];
      const seen = new Set();
      for (const raw of body.tasks) {
        const t = rewardTaskCleanDef(raw);
        if (!t) return json(request, { error: "任务配置格式不正确：请检查 id、条件、标题、目标和奖励" }, 400);
        if (seen.has(t.id)) return json(request, { error: `任务 id 重复：${t.id}` }, 400);
        seen.add(t.id);
        cleaned.push(t);
      }
      const updatedAt = new Date().toISOString();
      await kvPutJSON(env, REWARD_TASK_CFG_KEY, { tasks: cleaned, updatedAt, updatedBy: gate.identity.login });
      return json(request, { ok: true, tasks: cleaned, savedAt: updatedAt });
    }

    if (url.pathname === "/admin/stats" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;

      const idx = await readProfileIndex(env);
      return json(request, {
        users: idx.emails.length + idx.gh.length,
        banned: idx.bans.length,
        admins: adminEmails(env),
        me: gate.identity.login,
      });
    }

    /* 管理后台 · 给自己发一条新年礼物通知预览（管理员本人或一次性预览令牌可调用） */
    if (url.pathname === "/admin/notifications/gift-preview" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const tokenOk = adminPreviewTokenOk(request, env);
      let uid = "";
      let sentTo = "";
      if (tokenOk) {
        sentTo = adminEmails(env)[0] || "";
        if (!sentTo) return json(request, { error: "未配置管理员邮箱" }, 500);
        const user = await kvGetJSON(env, `user:${sentTo}`, null, true);
        if (!user) return json(request, { error: "管理员账号不存在" }, 404);
        uid = await ensureUserUid(env, sentTo, user);
      } else {
        const identity = await getIdentity(request, env);
        if (!identity) return json(request, { error: "未登录" }, 401);
        if (!isAdminLogin(env, identity.login)) return json(request, { error: "无权访问" }, 403);
        uid = identityUid(identity);
        sentTo = identity.login;
      }
      if (!uid) return json(request, { error: "账号缺少 UID" }, 400);
      await pushNotification(env, uid, newYearGiftNotification());
      return json(request, { ok: true, sentTo, giftId: NEW_YEAR_GIFT.id });
    }

    /* 管理后台 · 给全部真实注册账号群发新年礼物通知（写账务 DO，不写 KV） */
    if (url.pathname === "/admin/notifications/gift-send" && request.method === "POST") {
      if (!env.PROFILES || !env.BILLING) return json(request, { error: "storage not configured" }, 500);
      if (!adminPreviewTokenOk(request, env)) return json(request, { error: "无权访问" }, 403);
      const idx = await readProfileIndex(env);
      const emails = (idx.emails || [])
        .map((e) => String(e || "").trim().toLowerCase())
        .filter((e) => EMAIL_RE.test(e) && !/\.local$/i.test(e.split("@")[1] || ""));
      const userKeys = emails.map((e) => `user:${e}`);
      const raws = userKeys.length ? await kvGetMany(env, userKeys) : [];
      const recipients = [];
      for (let i = 0; i < emails.length; i += 1) {
        let user = null;
        try { user = raws[i] ? JSON.parse(raws[i]) : null; } catch { user = null; }
        if (!user) continue;
        let uid = String(user.uid || "").trim().toLowerCase();
        if (!isUid(uid)) {
          try { uid = await ensureUserUid(env, emails[i], user); } catch { uid = ""; }
        }
        if (!isUid(uid)) continue;
        recipients.push({ email: emails[i], uid });
      }
      const legacyRaws = recipients.length ? await kvGetMany(env, recipients.map((r) => notifKey(r.uid))) : [];
      const payloadList = recipients.map((r, i) => {
        let legacy = [];
        try {
          const parsed = legacyRaws[i] ? JSON.parse(legacyRaws[i]) : [];
          if (Array.isArray(parsed)) legacy = parsed;
        } catch { legacy = []; }
        return { uid: r.uid, legacy };
      });
      const item = newYearGiftNotification();
      let added = 0;
      let updated = 0;
      for (let i = 0; i < payloadList.length; i += 50) {
        const chunk = payloadList.slice(i, i + 50);
        const res = await billingCall(env, "notifBroadcastGift", { recipients: chunk, item });
        added += Number(res.added) || 0;
        updated += Number(res.updated) || 0;
      }
      return json(request, {
        ok: true,
        giftId: NEW_YEAR_GIFT.id,
        expiresAt: NEW_YEAR_GIFT.expiresAt,
        recipients: recipients.length,
        added,
        updated,
      });
    }

    /* 管理后台 · 新年礼物邮件提醒（未领取用户；按批发送，进度存 DO，不写 KV） */
    if (url.pathname === "/admin/mail/gift-send" && request.method === "POST") {
      if (!env.PROFILES || !env.BILLING) return json(request, { error: "storage not configured" }, 500);
      if (!adminPreviewTokenOk(request, env)) return json(request, { error: "无权访问" }, 403);
      let body = {};
      try { body = await request.json(); } catch { body = {}; }
      const res = await runGiftMailBatch(env, Number(body && body.limit) || 25);
      return json(request, res);
    }

    /* 管理后台 · 每日访客 / 注册仪表盘（读账务 DO 快照，不扫描 KV 用户表） */
    if (url.pathname === "/admin/analytics" && request.method === "GET") {
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      const range = Math.min(90, Math.max(7, Number(url.searchParams.get("days")) || 30));
      let state = null;
      if (env.BILLING) {
        try { state = await billingCall(env, "analyticsGet", {}); } catch { state = null; }
      }
      const needBackfill = !state || !state.signupsSeededAt || !state.trafficBackfillAt;
      if (needBackfill && ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(
          refreshDailyAnalytics(env, { backfillDays: 30 }).catch((err) => {
            console.error("[analytics] 回补失败:", err && err.message ? err.message : err);
          }),
        );
      }
      const dates = recentBjDays(range, 0);
      const days = dates.map((date) => {
        const item = (state && state.days && state.days[date]) || {};
        return {
          date,
          visitors: item.visitors == null ? null : Number(item.visitors),
          requests: item.requests == null ? null : Number(item.requests),
          cachedPercent: item.cachedPercent == null ? null : Number(item.cachedPercent),
          signups: Math.max(0, Math.floor(Number(item.signups) || 0)),
        };
      });
      let totalUsers = 0;
      try {
        const idx = await readProfileIndex(env);
        totalUsers = idx.emails.length + idx.gh.length;
      } catch { /* 累计值拿不到时不影响图表 */ }
      return json(request, {
        ok: true,
        days,
        today: bjDayStr(),
        updatedAt: (state && state.updatedAt) || "",
        refreshing: needBackfill,
        hasTraffic: !!(state && state.trafficBackfillAt),
        hasSignups: !!(state && state.signupsSeededAt),
        totals: { users: totalUsers },
      });
    }

    /* 管理后台 · 赞助位曝光 / 点击汇总（按 adId 累计） */
    if (url.pathname === "/admin/sponsors/stats" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      const [all, clickMap] = await Promise.all([
        kvGetJSON(env, ADS_KEY, []) || [],
        readSponsorClicks(env),
      ]);
      const nowMs = Date.now();
      const livePosLeft = new Map(adLivePositions(all, "left").map((x) => [x.ad.id, x.pos]));
      const livePosRight = new Map(adLivePositions(all, "right").map((x) => [x.ad.id, x.pos]));
      let totalClicks = 0;
      const ads = (Array.isArray(all) ? all : [])
        .filter((a) => a && a.id)
        .map((a) => {
          const endMs = new Date(a.endAt).getTime();
          const live = endMs > nowMs && !a.offlineAt;
          const clicks = sponsorAdClicks(clickMap, a.id);
          totalClicks += clicks;
          const side = adSide(a);
          const pos = adStoredPos(a) || (side === "left" ? livePosLeft.get(a.id) : livePosRight.get(a.id)) || 0;
          return {
            id: a.id,
            name: a.name || "",
            slug: a.slug || "",
            targetType: adTargetType(a),
            side,
            pos,
            owner: a.owner || "",
            ownerHandle: a.ownerHandle || "",
            days: Number(a.days) || 0,
            price: Number(a.price) || 0,
            startAt: a.startAt || "",
            endAt: a.endAt || "",
            offlineAt: a.offlineAt || "",
            status: live ? "live" : a.offlineAt ? "offline" : "ended",
            daysLeft: live ? Math.max(0, Math.ceil((endMs - nowMs) / 86400000)) : 0,
            stats: { clicks },
          };
        })
        .sort((x, y) => {
          if ((x.status === "live") !== (y.status === "live")) return x.status === "live" ? -1 : 1;
          return String(y.endAt).localeCompare(String(x.endAt));
        });
      return json(request, {
        ok: true,
        stats: { clicks: totalClicks },
        ads,
      });
    }

    if (url.pathname === "/admin/users" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;

      const q = String(url.searchParams.get("q") || "").trim().toLowerCase();
      let users = await listAllUsers(env, 500, imgBase, { withUid: true });
      if (q) {
        users = users.filter((u) =>
          u.name.toLowerCase().includes(q) ||
          u.login.toLowerCase().includes(q) ||
          String(u.handle || "").toLowerCase().includes(q) ||
          (u.bio || "").toLowerCase().includes(q) ||
          (u.website || "").toLowerCase().includes(q),
        );
      }
      users.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      const admins = adminEmails(env);
      const pageUsers = users.slice(0, 100);
      /* 批量查这些用户的钱包余额：邮箱账号用稳定 UID（缺失时按邮箱确定性派生），一次账务调用读回 */
      const uidByUser = await Promise.all(pageUsers.map(async (u) => {
        if (u.type !== "email") return "";
        return u.uid || (await deriveLegacyUid(u.login));
      }));
      const uids = [...new Set(uidByUser.filter(Boolean))];
      let wallets = {};
      if (uids.length) {
        try {
          const res = await billingCall(env, "walletList", { uids });
          wallets = res.wallets || {};
        } catch (err) {
          console.warn("[admin/users] walletList failed:", String((err && err.message) || err));
        }
      }
      return json(request, {
        total: users.length,
        users: pageUsers.map((u, i) => {
          const { uid: _uid, ...rest } = u;
          const uid = uidByUser[i];
          return {
            ...rest,
            isAdmin: admins.includes(u.login.toLowerCase()),
            balance: uid ? Number(wallets[uid]) || 0 : null,
          };
        }),
      });
    }

    /* 用户操作：封禁 / 认证 / 重置密码 / 删除 */
    {
      const m = url.pathname.match(/^\/admin\/users\/([^/]+)\/(ban|verify|password|delete)$/);
      if (m) {
        if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
        const gate = await requireAdmin(request, env);
        if (gate.error) return gate.error;

        const login = decodeURIComponent(m[1]);
        const action = m[2];
        const isEmailUser = login.includes("@");
        const key = isEmailUser ? `user:${login}` : `profile:${login}`;

        if (action === "delete") {
          if (request.method !== "DELETE" && request.method !== "POST") return json(request, { error: "method not allowed" }, 405);
          if (isAdminLogin(env, login)) return json(request, { error: "不能删除管理员账号" }, 400);
          const pid = await pidOf(env, login);
          await Promise.all([
            env.PROFILES.delete(key),
            env.PROFILES.delete(`pw:${login}`),
            env.PROFILES.delete(`pwnew:${login}`),
            env.PROFILES.delete(`ban:${login}`),
            pid && pid !== login ? env.PROFILES.delete(`ban:${pid}`) : null,
            env.PROFILES.delete(`following:${login}`),
            env.PROFILES.delete(`followers:${login}`),
          ].filter(Boolean));
          await profileIndexRemoveAccount(env, login, isEmailUser);
          if (pid && pid !== login) await profileIndexRemoveAccount(env, pid, false);
          dropCreatorsCache();
          return json(request, { ok: true });
        }

        if (request.method !== "POST") return json(request, { error: "method not allowed" }, 405);
        let body = {};
        try { body = await request.json(); } catch {}

        if (action === "ban") {
          if (isAdminLogin(env, login)) return json(request, { error: "不能封禁管理员账号" }, 400);
          /* 封禁键写两份：SID（登录态拦截）+ PID（历史关联数据过滤） */
          const pid = await pidOf(env, login);
          const banKeys = pid && pid !== login ? [...new Set([login, pid])] : [login];
          if (body.banned) {
            for (const key2 of banKeys) {
              await env.PROFILES.put(
                `ban:${key2}`,
                JSON.stringify({ bannedAt: new Date().toISOString(), reason: String(body.reason || "").slice(0, 200), by: gate.identity.login }),
              );
            }
          } else {
            for (const key2 of banKeys) await env.PROFILES.delete(`ban:${key2}`);
          }
          await profileIndexSetBan(env, banKeys, !!body.banned);
          dropCreatorsCache();
          return json(request, { ok: true, banned: !!body.banned });
        }

        if (action === "verify") {
          const verified = !!body.verified;
          const raw = await env.PROFILES.get(key);
          if (!raw) return json(request, { error: "用户不存在" }, 404);
          let rec = {};
          try { rec = JSON.parse(raw); } catch { return json(request, { error: "用户数据损坏" }, 500); }
          rec.verified = verified;
          rec.verifiedAt = verified ? new Date().toISOString().slice(0, 10) : "";
          rec.verifiedBy = verified ? gate.identity.login : "";
          await env.PROFILES.put(key, JSON.stringify(rec));
          return json(request, { ok: true, verified });
        }

        if (action === "password") {
          if (!isEmailUser) return json(request, { error: "GitHub 账号无法在此改密码" }, 400);
          const raw = await env.PROFILES.get(key);
          if (!raw) return json(request, { error: "用户不存在" }, 404);
          try { JSON.parse(raw); } catch { return json(request, { error: "用户数据损坏" }, 500); }
          const next = String(body.password || "").trim() || (Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6));
          if (next.length < 8) return json(request, { error: "密码至少 8 位" }, 400);
          const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
          const passHash = await hashPassword(next, salt);
          /* 凭据独立存放：管理员改密同样不整条重写资料记录 */
          const prev = await readCredential(env, login);
          await writeCredential(env, login, salt, passHash, ((prev && prev.ver) || 0) + 1, {
            passwordResetAt: new Date().toISOString(),
          });
          return json(request, { ok: true, password: next });
        }
      }
    }

    if (url.pathname === "/admin/products" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;

      const [index, community] = await Promise.all([readProductIndex(env), readCommunity(env)]);
      const overrides = await readProductOverrides(env, [...index.map((p) => p.slug), ...community.map((p) => p.slug)]);
      const list = [
        ...community.map((p) => ({
          ...toCard(p),
          source: "community",
          submittedBy: p.submittedBy || "",
          verified: (overrides[p.slug]?.verified ?? p.verificationStatus === "verified"),
        })),
        ...index.map((p) => ({
          ...toCard(p),
          source: "catalog",
          submittedBy: "",
          verified: (overrides[p.slug]?.verified ?? p.verificationStatus === "verified"),
        })),
      ];
      return json(request, { total: list.length, products: list });
    }

    {
      const m = url.pathname.match(/^\/admin\/products\/([^/]+)\/verify$/);
      if (m && request.method === "POST") {
        if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
        const gate = await requireAdmin(request, env);
        if (gate.error) return gate.error;

        const slug = decodeURIComponent(m[1]);
        let body = {};
        try { body = await request.json(); } catch {}
        const verified = !!body.verified;
        const stamp = new Date().toISOString().slice(0, 10);

        /* 社区产品：直接改 community.json；目录产品：写 KV 覆盖 */
        const community = await readCommunity(env);
        const hit = community.find((p) => p.slug === slug);
        if (hit) {
          const idx = community.findIndex((p) => p.slug === slug);
          if (idx === -1) return json(request, { error: "产品不存在" }, 404);
          community[idx].verificationStatus = verified ? "verified" : "pending";
          community[idx].verifiedAt = verified ? stamp : "";
          community[idx].verifiedBy = verified ? gate.identity.login : "";
          /* 主存储写 KV，仓库同步尽力而为 */
          await kvPutJSON(env, KV_COMMUNITY, community);
          const synced = await syncCommunityToRepo(
            env,
            community,
            `admin: ${verified ? "verify" : "unverify"} community product ${slug}`,
          );
          return json(request, { ok: true, verified, source: "community", synced });
        }

        await env.PROFILES.put(
          `product:override:${slug}`,
          JSON.stringify({ verified, verifiedAt: stamp, verifiedBy: gate.identity.login }),
        );
        return json(request, { ok: true, verified, source: "catalog" });
      }
    }


    /* ---------- 头像（单独出图，可被浏览器与 CDN 缓存） ----------
       列表接口里的 authorAvatar / avatar 现在只回 /avatar/<login> 这样的短链接，
       真正的字节在这里发。带 ETag + 1 小时缓存，同一张头像一次会话只下一次。 */
    if (url.pathname.startsWith("/avatar/") && request.method === "GET") {
      const baseHeaders = { ...corsFor(request) };
      if (!env.PROFILES) return new Response(null, { status: 404, headers: baseHeaders });
      const login = decodeURIComponent(url.pathname.slice("/avatar/".length)).replace(/^@+/, "").trim();
      let raw = "";
      if (login) {
        const sid = await sidOf(env, login);
        if (sid) {
          const rec = isEmailLogin(sid)
            ? await kvGetJSON(env, `user:${sid}`, null, true)
            : await kvGetJSON(env, `profile:${sid}`, null);
          raw = await readAvatarRaw(env, sid, rec);
        }
      }
      if (!raw) return new Response(null, { status: 404, headers: baseHeaders });
      /* GitHub 头像等外链，直接跳转 */
      if (/^https?:\/\//i.test(raw)) {
        return new Response(null, { status: 302, headers: { ...baseHeaders, Location: raw } });
      }
      const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(raw);
      if (!m) return new Response(null, { status: 404, headers: baseHeaders });
      let bytes;
      try { bytes = fromB64(m[2]); } catch { return new Response(null, { status: 404, headers: baseHeaders }); }
      const headers = {
        ...baseHeaders,
        "Content-Type": m[1],
        /* 历史数据里可能残留 image/svg+xml：SVG 能带脚本，直接打开这个地址就会
           在 API 域下执行（同域能带 Cookie 发请求）。这里禁掉嗅探并套一层
           sandbox，即使被存了 SVG 也跑不了脚本。 */
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "Cache-Control": "public, max-age=3600",
        ETag: `W/"${bytes.length}"`,
      };
      const inm = request.headers.get("If-None-Match") || "";
      if (inm && inm === headers.ETag) return new Response(null, { status: 304, headers });
      return new Response(bytes, { status: 200, headers });
    }

    /* ---------- 产品图标上传（登录后） ----------
       提交表单选完图先传这里，拿回 /icon/<id> 短链接再随表单提交。
       限流 30 次/小时，挡脚本刷 KV；图片解码后 ≤240KB，只认 PNG/JPG/GIF/WebP。 */
    if (url.pathname === "/icon" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { ok: false, error: "请先登录再上传图标" }, 401);
      const rlKey = `iconup:${identity.login}`;
      const rl = await rateLimitPeek(rlKey);
      if (rl.count >= 30) {
        return json(request, { ok: false, error: `上传过于频繁，请 ${retryAfterSec(rl.startedAt, 3600)} 秒后再试` }, 429);
      }
      await rateLimitHit(rlKey, 3600);
      const body = await request.json().catch(() => null);
      const dataUrl = String((body && body.dataUrl) || "");
      if (!/^data:image\//i.test(dataUrl)) return json(request, { ok: false, error: "请选择图片文件（PNG / JPG / WebP / GIF）" }, 400);
      if (dataUrl.length > ICON_MAX_BYTES * 1.6) return json(request, { ok: false, error: "图片太大，请压缩后重试" }, 413);
      const id = await saveProductIcon(env, dataUrl);
      if (!id) return json(request, { ok: false, error: "图片无法识别，请换一张（PNG / JPG / WebP / GIF）" }, 400);
      return json(request, { ok: true, url: `${apiBaseOf(request, env)}/icon/${id}` });
    }

    /* ---------- 产品图标出图（可被浏览器与 CDN 缓存） ---------- */
    if (url.pathname.startsWith("/icon/") && request.method === "GET") {
      const h0 = { ...corsFor(request) };
      if (!env.PROFILES) return new Response(null, { status: 404, headers: h0 });
      const id = url.pathname.slice("/icon/".length).replace(/[^a-zA-Z0-9]/g, "").slice(0, 32);
      const raw = id ? await env.PROFILES.get(`picon:${id}`) : "";
      const m = raw ? /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(raw) : null;
      if (!m) return new Response(null, { status: 404, headers: h0 });
      let bytes;
      try { bytes = fromB64(m[2]); } catch { return new Response(null, { status: 404, headers: h0 }); }
      const headers = {
        ...h0,
        "Content-Type": m[1],
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "Cache-Control": "public, max-age=86400",
        ETag: `W/"${bytes.length}-${id.slice(0, 8)}"`,
      };
      const inm = request.headers.get("If-None-Match") || "";
      if (inm && inm === headers.ETag) return new Response(null, { status: 304, headers });
      return new Response(bytes, { status: 200, headers });
    }

    /* ---------- 小程序码（/mp/qrcode · /mp/scene） ----------
       产品码贴到站外，扫码直接进详情页。scene 最长 32 字符，用 sha1 前 10 位做短码，
       code → slug 的映射写进 KV，扫码进来由 /mp/scene 换回 slug。 */
    if (url.pathname === "/mp/scene" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const code = String(url.searchParams.get("code") || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
      if (!code) return json(request, { error: "缺少 code" }, 400);
      const slug = await env.PROFILES.get(`mpscene:${code}`);
      if (!slug) return json(request, { error: "这个码已失效" }, 404);
      return json(request, { slug });
    }

    if (url.pathname === "/mp/qrcode" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const slug = String(url.searchParams.get("slug") || "").trim();
      if (!/^[a-z0-9-]{1,80}$/.test(slug)) return json(request, { error: "产品标识不合法" }, 400);
      if (!env.WX_MP_APPID || !env.WX_MP_SECRET) {
        return json(
          request,
          { error: "小程序码还没配置：需要 WX_MP_APPID / WX_MP_SECRET", code: "mp_not_configured" },
          501,
        );
      }
      const wantEnv = String(url.searchParams.get("env") || "");
      const envVersion = ["release", "trial", "develop"].includes(wantEnv) ? wantEnv : "release";
      const force = url.searchParams.get("force") === "1";

      const code = (await sha1hex(slug)).slice(0, 10);
      const cacheKey = `mpqr:${code}:${envVersion}`;
      let b64 = force ? "" : await env.PROFILES.get(cacheKey);
      if (!b64) {
        let token;
        try {
          token = await wxAccessToken(env, false);
        } catch (e) {
          return json(request, { error: String((e && e.message) || e) }, 502);
        }
        let out = await wxQrCode(env, code, token, envVersion);
        /* token 被别处刷掉：强刷一次再试 */
        if (out.errcode === 40001 || out.errcode === 42001 || out.errcode === 40014) {
          try {
            token = await wxAccessToken(env, true);
          } catch (e) {
            return json(request, { error: String((e && e.message) || e) }, 502);
          }
          out = await wxQrCode(env, code, token, envVersion);
        }
        if (!out.buf) {
          return json(
            request,
            { error: `微信返回 ${out.errcode || "未知错误"}${out.errmsg ? "：" + out.errmsg : ""}`, code: "wx_error" },
            502,
          );
        }
        b64 = toB64(new Uint8Array(out.buf));
        await env.PROFILES.put(cacheKey, b64);
      }
      /* 映射每次请求都补一次（幂等）：码在缓存里但映射被清过时不会扫出空页 */
      await env.PROFILES.put(`mpscene:${code}`, slug);

      let bytes;
      try {
        bytes = fromB64(b64);
      } catch {
        return json(request, { error: "码数据损坏，试试加 &force=1 重新生成" }, 500);
      }
      return new Response(bytes, {
        status: 200,
        headers: {
          ...corsFor(request),
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=604800",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }


    /* ---------- 世界 · 发射台（/launchpad） ----------
       不需要作者手动发内容：已收录的独立产品按收录时间自动组成时间流，
       正在助推的产品排最前并带「助推」标。 */
    if (url.pathname === "/launchpad" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") || 24) || 24), 40);
      const offset = Math.min(Math.max(0, Number(url.searchParams.get("offset") || 0) || 0), 1000);
      const identityPromise = getIdentity(request, env);
      const [community, index, boosts, favs] = await Promise.all([
        readCommunity(env),
        readProductIndex(env),
        readBoosts(env),
        readFavCounts(env),
      ]);
      const now = Date.now();
      const active = new Map();
      for (const b of boosts) {
        const end = Date.parse(b.endAt);
        if (!(end > now)) continue;
        const prev = active.get(b.slug);
        if (!prev || Date.parse(b.startAt || 0) > Date.parse(prev.startAt || 0)) active.set(b.slug, b);
      }
      /* 合并去重：以社区数据为主，目录补充；只保留独立产品。
         目录索引 product-index.json 没有 makerType 字段，必须先把社区里标记为
         company 的 slug 记下来，否则这些公司产品会从索引里「借尸还魂」混进发射台。 */
      const seen = new Set();
      const hiddenOrCompany = new Set();
      const raw = [];
      const merged = [...community, ...index];
      merged.forEach((p, i) => {
        if (!p || !p.slug || seen.has(p.slug)) return;
        seen.add(p.slug);
        if (p.hidden || catalogKind(p) !== "indie") {
          hiddenOrCompany.add(p.slug);
          return;
        }
        if (hiddenOrCompany.has(p.slug)) return;
        raw.push({ p, order: i });
      });

      /* 登录后顺便标出「哪些是我名下的产品」，前端据此显示「助推」入口 */
      let identity = null;
      let claimed = new Set();
      let myHandle = "";
      try {
        identity = await identityPromise;
        if (identity) {
          const sid = identity.sid || identity.login;
          const user = await kvGetJSON(env, `user:${sid}`, null, true);
          const claimed = new Set(claimedSlugsOf(user));
          const mineSlugs = new Set();
          for (const { p } of raw) {
            if (claimed.has(p.slug) || await productOwnedBy(env, p, identity)) mineSlugs.add(p.slug);
          }
          const owns = (p) => mineSlugs.has(p.slug);
          const itemsAll = raw.map(({ p, order }) => {
            const b = active.get(p.slug) || null;
            return {
              slug: p.slug,
              name: p.name || p.slug,
              icon: absIcon(p.icon),
              desc: p.shortDescription || "",
              descEn: p.shortDescriptionEn || "",
              category: canonicalCategory(p.category) || "",
              developerName: p.developerName || "",
              developerHandle: p.developerLogin || p.submittedBy || "",
              publishedAt: String(p.publishedAt || "").slice(0, 10),
              favs: Number(favs[p.slug]) || 0,
              boost: b ? { hours: Number(b.hours) || 0, startAt: b.startAt || "", endAt: b.endAt || "" } : null,
              mine: owns(p),
              order,
            };
          });
          const sorted = sortLaunchItems(itemsAll);
          const page = sorted.slice(offset, offset + limit).map(({ order: _o, ...rest }) => rest);
          return json(request, {
            ok: true,
            total: sorted.length,
            hasMore: offset + page.length < sorted.length,
            items: page,
            boostOptions: [
              { hours: 24, price: LAUNCH_BOOST_PRICES[24] },
              { hours: 48, price: LAUNCH_BOOST_PRICES[48] },
              { hours: 72, price: LAUNCH_BOOST_PRICES[72] },
            ],
            cooldownHours: Math.round(LAUNCH_BOOST_COOLDOWN_MS / 3600000),
            loggedIn: true,
          });
        }
      } catch { /* 未登录或会话异常时按访客返回公开内容 */ }

      const itemsAll = raw.map(({ p, order }) => {
        const b = active.get(p.slug) || null;
        return {
          slug: p.slug,
          name: p.name || p.slug,
          icon: absIcon(p.icon),
          desc: p.shortDescription || "",
          descEn: p.shortDescriptionEn || "",
          category: canonicalCategory(p.category) || "",
          developerName: p.developerName || "",
          developerHandle: p.developerLogin || p.submittedBy || "",
          publishedAt: String(p.publishedAt || "").slice(0, 10),
          favs: Number(favs[p.slug]) || 0,
          boost: b ? { hours: Number(b.hours) || 0, startAt: b.startAt || "", endAt: b.endAt || "" } : null,
          mine: false,
          order,
        };
      });
      const sorted = sortLaunchItems(itemsAll);
      const page = sorted.slice(offset, offset + limit).map(({ order: _o, ...rest }) => rest);
      return json(request, {
        ok: true,
        total: sorted.length,
        hasMore: offset + page.length < sorted.length,
        items: page,
        boostOptions: [
          { hours: 24, price: LAUNCH_BOOST_PRICES[24] },
          { hours: 48, price: LAUNCH_BOOST_PRICES[48] },
          { hours: 72, price: LAUNCH_BOOST_PRICES[72] },
        ],
        cooldownHours: Math.round(LAUNCH_BOOST_COOLDOWN_MS / 3600000),
        loggedIn: false,
      });
    }

    /* ---------- 助推：我的产品与余额 ---------- */
    if (url.pathname === "/boost/mine" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const actor = await actorOf(env, identity);
      const [products, boosts, snap] = await Promise.all([
        myProductsFor(env, identity),
        readBoosts(env),
        walletSnapshot(env, actor.sid),
      ]);
      const now = Date.now();
      const mine = [];
      for (const b of boosts) {
        if (!(await recordOwnedBy(env, b, identity, ["ownerUid"], ["owner", "ownerHandle"]))) continue;
        mine.push({
          id: b.id,
          slug: b.slug,
          name: b.name || b.slug,
          hours: Number(b.hours) || 0,
          startAt: b.startAt || "",
          endAt: b.endAt || "",
          live: Date.parse(b.endAt) > now,
        });
      }
      return json(request, {
        ok: true,
        balance: snap.balance,
        available: snap.available,
        products,
        boosts: mine,
        options: [
          { hours: 24, price: LAUNCH_BOOST_PRICES[24] },
          { hours: 48, price: LAUNCH_BOOST_PRICES[48] },
          { hours: 72, price: LAUNCH_BOOST_PRICES[72] },
        ],
        cooldownHours: Math.round(LAUNCH_BOOST_COOLDOWN_MS / 3600000),
      });
    }

    /* ---------- 助推：购买 ---------- */
    if (url.pathname === "/boost/buy" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const actor = await actorOf(env, identity);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const slug = String(body.slug || "").trim().slice(0, 80);
      const hours = Number(body.hours);
      const cardBoost = Number(hours) === 24 && !!body.cardId;
      const price = cardBoost ? REWARD_ITEMS.boost24.cost : LAUNCH_BOOST_PRICES[hours];
      if (!slug) return json(request, { error: "请选择要助推的产品" }, 400);
      if (!price) return json(request, { error: "助推时长不对" }, 400);
      const mine = await myProductsFor(env, identity);
      const product = mine.find((p) => p.slug === slug);
      if (!product) return json(request, { error: "只能助推你自己名下的独立产品" }, 403);
      const boosts = await readBoosts(env);
      const now = Date.now();
      /* 2026-12-16：取消助推冷却与"助推中不能再买"限制 —— 助推中可以续费（在原到期时间上顺延），
         结束后可立即再次助推。每个产品只保留一条有效助推记录（续费直接更新 endAt / hours）。 */
      const active = boosts.find((b) => b.slug === slug && Date.parse(b.endAt) > now) || null;
      const today = updateDayKey(now);
      const todayCount = boosts.filter((b) => updateDayKey(Date.parse(b.startAt || 0)) === today).length;
      if (todayCount >= LAUNCH_BOOST_DAILY_MAX) {
        return json(request, { error: "今天助推名额已满，明天再来" }, 429);
      }
      const baseEnd = active && Number.isFinite(Date.parse(active.endAt)) ? Date.parse(active.endAt) : now;
      const entry = {
        id: active && active.id ? active.id : newId(),
        slug,
        name: product.name,
        owner: actor.sid,
        ownerUid: actor.uid,
        ownerHandle: actor.handle,
        hours: (active ? Math.max(0, Math.round((baseEnd - now) / 3600000)) : 0) + hours,
        startAt: active && active.startAt ? active.startAt : new Date(now).toISOString(),
        endAt: new Date(baseEnd + hours * 3600 * 1000).toISOString(),
        createdAt: active && active.createdAt ? active.createdAt : new Date(now).toISOString(),
        renewedAt: active ? new Date(now).toISOString() : "",
      };
      /* 同一产品只保留最新一条记录：续费替换原记录 */
      const next = [entry, ...boosts.filter((b) => b.slug !== slug)].slice(0, LAUNCH_BOOST_KEEP);
      /* 助推 24 小时卡：仅当请求 hours=24 且带有效卡时直接抵扣，不扣积分。
         非 24 小时保持原价（12h 200 / 48h 500）；24h 没有单卖，只能靠权益卡。 */
      let usedCard = false;
      if (body.cardId) {
        if (Number(hours) !== 24) return json(request, { error: "助推卡只能用于 24 小时助推" }, 400);
        const inv = await rewardInventoryRead(env, actor.sid);
        const card = inv.cards.find((c) => c && c.id === body.cardId && c.item === "boost24" && !c.used);
        if (!card) return json(request, { error: "这张助推卡不可用（已使用或不存在）" }, 400);
        if (!(await claimRewardCardOnce(env, identity, card.id))) {
          return json(request, { error: "这张助推卡已被使用，请刷新后重试" }, 400);
        }
        card.used = true;
        card.usedAt = new Date(now).toISOString();
        card.note = `产品助推 24 小时 · ${product.name}`;
        inv.history = [{ id: card.id, item: card.item, at: card.usedAt, note: card.note, kind: "use" }, ...(Array.isArray(inv.history) ? inv.history : [])].slice(0, REWARD_INVENTORY_HISTORY);
        await rewardInventoryWrite(env, actor.sid, inv);
        usedCard = true;
      } else {
        const snap = await walletSnapshot(env, actor.sid);
        if (snap.balance < price) {
          return json(request, { error: `积分不够：助推需要 ${price} 积分，当前 ${snap.balance}`, balance: snap.balance, need: price }, 402);
        }
      }
      await kvPutJSON(env, LAUNCH_BOOST_KEY, next);
      const wallet = usedCard
        ? await walletSnapshot(env, actor.sid)
        : await addPoints(env, actor.sid, -price, {
            type: "boost",
            note: `产品助推 · ${product.name}（${hours} 小时）`,
            ref: entry.id,
          });
      return json(request, {
        ok: true,
        usedCard: usedCard || undefined,
        renewed: !!active,
        boost: { id: entry.id, slug, name: product.name, hours: entry.hours, startAt: entry.startAt, endAt: entry.endAt },
        balance: wallet.balance,
      });
    }


    /* ---------- 权益 · 基础数据（items + 我的权益卡背包） ---------- */
    if (url.pathname === "/rewards" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const base = {
        ok: true,
        loggedIn: false,
        balance: 0,
        items: Object.values(REWARD_ITEMS).map((it) => rewardItemView(it.key)),
        inventory: { cards: [], history: [] },
      };
      try {
        const identity = await getIdentityCached(request, env);
        if (!identity) return json(request, base);
        const actor = await actorOf(env, identity);
        const [snap, inv] = await Promise.all([
          walletSnapshot(env, actor.sid),
          rewardInventoryRead(env, actor.sid),
        ]);
        return json(request, { ...base, loggedIn: true, balance: snap.balance, inventory: inv });
      } catch {
        return json(request, base);
      }
    }

    /* ---------- 权益 · 任务列表（GET） ---------- */
    if (url.pathname === "/rewards/tasks" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      try {
        const identity = await getIdentity(request, env);
        if (!identity) return json(request, { ok: true, loggedIn: false, tasks: await rewardTaskPreview(env) });
        const actor = await actorOf(env, identity);
        const tasks = await rewardTaskSnapshot(env, identity, actor);
        return json(request, { ok: true, loggedIn: true, tasks });
      } catch {
        return json(request, { error: "读取任务失败，请稍后再试" }, 500);
      }
    }

    /* ---------- 权益 · 领取任务奖励（POST，可发权益卡 / 积分 / 两者） ---------- */
    if (url.pathname === "/rewards/tasks/claim" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      /* 任务奖励有真实价值（可抵积分/权益卡）：必须先验证邮箱，
         避免批量注册空邮箱账号刷任务奖励 */
      if (!identity.user?.emailVerified) {
        return json(request, {
          error: "领取任务奖励前需要先验证邮箱：打开「个人中心 → 账号安全」完成验证后再来领取",
          code: "email_unverified",
        }, 403);
      }
      const actor = await actorOf(env, identity);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const id = String(body.id || "").trim();
      const defs = await rewardTasksConfigRead(env);
      const def = rewardTaskDefFrom(defs, id);
      if (!def || def.enabled === false) return json(request, { error: "没有这个任务" }, 404);

      const tasks = await rewardTaskSnapshot(env, identity, actor);
      const state = tasks.find((t) => t.id === id);
      if (!state) return json(request, { error: "没有这个任务" }, 404);
      const balanceNow = async () => (await walletSnapshot(env, actor.sid).catch(() => ({ balance: 0 }))).balance;
      if (state.status === "claimed") {
        return json(request, {
          ok: true,
          already: true,
          task: state,
          reward: state.reward,
          inventory: await rewardInventoryRead(env, actor.sid),
          balance: await balanceNow(),
        });
      }
      if (state.status !== "claimable") {
        return json(request, { error: "还没有完成这个任务", task: state }, 409);
      }
      const fromTag = `task:${id}`;
      const reward = def.reward;
      let card = null;
      if (reward.type === "card" || reward.type === "both") {
        const invBefore = await rewardInventoryRead(env, actor.sid);
        card = invBefore.cards.find((c) => c && c.from === fromTag) || null;
        if (!card) {
          card = await rewardInventoryGrant(env, actor.sid, reward.card, {
            from: fromTag,
            note: `任务奖励 · ${def.title}`,
          });
        }
      }
      let pointsAdded = 0;
      if (reward.type === "points" || reward.type === "both") {
        pointsAdded = Math.max(0, Math.floor(Number(reward.points) || 0));
        if (pointsAdded > 0) {
          /* opId 幂等：KV 最终一致/并发请求下重复领取不会重复加分 */
          await addPoints(env, actor.sid, pointsAdded, {
            type: "task_reward",
            note: `任务奖励 · ${def.title}`,
            ref: fromTag,
          }, { opId: fromTag });
        }
      }
      const claims = await rewardClaimsRead(env, actor.sid);
      const at = new Date().toISOString();
      claims[id] = { at, cardId: card ? card.id : "", item: reward.card || "", points: pointsAdded };
      await rewardClaimsWrite(env, actor.sid, claims);
      return json(request, {
        ok: true,
        already: false,
        task: { ...state, status: "claimed", claimedAt: at },
        card: card || undefined,
        reward: rewardTaskRewardView(reward),
        inventory: await rewardInventoryRead(env, actor.sid),
        balance: await balanceNow(),
      });
    }

    /* ---------- 权益 · 启用权益卡（当前用于 AI 对话 10 次卡，加入剩余次数） ---------- */
    if (url.pathname === "/rewards/activate" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const actor = await actorOf(env, identity);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const cardId = String(body.cardId || "").trim();
      if (!cardId) return json(request, { error: "请选择要启用的权益卡" }, 400);
      const inv = await rewardInventoryRead(env, actor.sid);
      const card = inv.cards.find((c) => c && c.id === cardId && !c.used);
      if (!card) return json(request, { error: "这张卡不在你的背包里或已使用" }, 400);
      if (card.item === "ai10") {
        if (!(await claimRewardCardOnce(env, identity, card.id))) {
          return json(request, { error: "这张卡已经启用过了，请刷新查看剩余次数" }, 400);
        }
        card.used = true;
        card.usedAt = new Date().toISOString();
        card.note = "已启用 · AI 对话 10 次";
        inv.history = [{ id: card.id, item: card.item, at: card.usedAt, note: card.note, kind: "activate" }, ...(Array.isArray(inv.history) ? inv.history : [])].slice(0, REWARD_INVENTORY_HISTORY);
        await rewardInventoryWrite(env, actor.sid, inv);
        const left = (await ai10RemainingRead(env, actor.sid)) + REWARD_AI10_CHATS;
        await ai10RemainingWrite(env, actor.sid, left);
        return json(request, { ok: true, item: "ai10", left });
      }
      return json(request, { error: "这张卡无需激活，请到对应功能页使用" }, 400);
    }

    /* ---------- 已下线：幸运开卡（抽奖） ---------- */
    if (url.pathname === "/rewards/open") {
      return json(request, { error: "幸运开卡已下线，权益卡改为完成任务免费领取", retired: true }, 410);
    }

    /* ---------- 已下线：权益卡市场（不可交易） ---------- */
    if (url.pathname === "/rewards/market" || url.pathname.startsWith("/rewards/market/")) {
      return json(request, { error: "权益卡市场已下线，权益卡改为任务奖励、不可交易", retired: true }, 410);
    }

    /* ---------- 每周擂台：当前期榜单 + 上一期冠军 ---------- */
    if (url.pathname === "/arena" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const now = Date.now();
      const week = arenaWeekOf(now);
      /* 会话校验与公开榜单互不依赖，并行发起；榜单与收藏数也并行读、只读一次 */
      const identityPromise = getIdentity(request, env);
      const [weeks0, favs] = await Promise.all([readArenaWeeks(env), readVerifiedFavCounts(env)]);
      let weeks = weeks0;
      try {
        const changed = await settleArenaWeeks(env, weeks, now, favs);
        if (changed) {
          weeks = pruneArenaWeeks(weeks);
          await kvPutJSON(env, ARENA_KEY, weeks);
        }
      } catch (err) {
        /* 读接口不因「结算落盘失败」（典型是 KV 每日写入额度打满）整体 503：
           内存里的 weeks 已经带上结算结果，先用它渲染，下次访问再尝试落盘 */
        console.warn("[arena] settle deferred:", String((err && err.message) || err));
      }
      const cur = weeks[week.key] || { key: week.key, startAt: week.startAt, endAt: week.endAt, entries: [] };
      const entriesRaw = Array.isArray(cur.entries) ? cur.entries : [];
      const entries = entriesRaw
        .map((e) => {
          const favsNow = Number(favs[e.slug]) || 0;
          const delta = Math.max(0, favsNow - (Number(e.favsBase) || 0));
          return {
            id: e.id,
            slug: e.slug,
            name: e.name || e.slug,
            icon: e.icon || "",
            ownerHandle: e.ownerHandle || "",
            favs: favsNow,
            delta,
            joinedAt: e.joinedAt || "",
          };
        })
        .sort((a, b) => b.delta - a.delta || b.favs - a.favs || String(a.joinedAt).localeCompare(String(b.joinedAt)));

      const history = Object.values(weeks)
        .filter((w) => w && w.winner && w.key !== week.key)
        .sort((a, b) => Date.parse(b.endAt || 0) - Date.parse(a.endAt || 0))
        .slice(0, 4)
        .map((w) => ({
          weekKey: w.key,
          endAt: w.endAt || "",
          winner: {
            slug: w.winner.slug,
            name: w.winner.name,
            icon: w.winner.icon || "",
            ownerHandle: w.winner.ownerHandle || "",
            favs: Number(w.winner.favs) || 0,
            delta: Number(w.winner.delta) || 0,
          },
          prize: ARENA_PRIZE,
        }));

      let me = null;
      try {
        const identity = await identityPromise;
        if (identity) {
          const sid = identity.sid || identity.login;
          const [actor, snap, products] = await Promise.all([
            actorOf(env, identity),
            walletSnapshot(env, sid),
            myProductsFor(env, identity),
          ]);
          const enteredSlugs = [];
          for (const e of entriesRaw) {
            if (await recordOwnedBy(env, e, identity, ["ownerUid"], ["owner", "ownerHandle"])) enteredSlugs.push(e.slug);
          }
          me = { handle: actor.handle, balance: snap.balance, available: snap.available, products, enteredSlugs };
        }
      } catch { /* 访客返回公开榜单 */ }

      return json(request, {
        ok: true,
        week: { key: week.key, startAt: week.startAt, endAt: week.endAt },
        entryFee: ARENA_ENTRY_FEE,
        prize: ARENA_PRIZE,
        minDelta: ARENA_MIN_DELTA,
        entries,
        history,
        me,
      });
    }

    /* ---------- 每周擂台：报名（200 积分，每个产品每周一次） ---------- */
    if (url.pathname === "/arena/join" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const actor = await actorOf(env, identity);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const slug = String(body.slug || "").trim().slice(0, 80);
      if (!slug) return json(request, { error: "请选择参赛产品" }, 400);
      const mine = await myProductsFor(env, identity);
      const product = mine.find((p) => p.slug === slug);
      if (!product) return json(request, { error: "只能报名你自己名下的独立产品" }, 403);

      const now = Date.now();
      const week = arenaWeekOf(now);
      let weeks = await readArenaWeeks(env);
      if (await settleArenaWeeks(env, weeks, now)) await kvPutJSON(env, ARENA_KEY, pruneArenaWeeks(weeks));
      const cur = weeks[week.key] || { key: week.key, startAt: week.startAt, endAt: week.endAt, entries: [] };
      if (!Array.isArray(cur.entries)) cur.entries = [];
      if (cur.entries.some((e) => e.slug === slug)) {
        return json(request, { error: "这个产品本周已经参赛了" }, 409);
      }
      /* 权益卡先校验，再查余额 / 写报名记录：余额不足也能用卡，卡无效时不会留下空报名 */
      const cardId = String(body.cardId || "").trim();
      let cardInv = null;
      let cardObj = null;
      if (cardId) {
        cardInv = await rewardInventoryRead(env, actor.sid);
        cardObj = cardInv.cards.find((c) => c && c.id === cardId && c.item === "arena" && !c.used);
        if (!cardObj) return json(request, { error: "这张擂台报名卡不可用（已使用或不存在）" }, 400);
      } else {
        const snap = await walletSnapshot(env, actor.sid);
        if (snap.balance < ARENA_ENTRY_FEE) {
          return json(request, { error: `积分不够：报名需要 ${ARENA_ENTRY_FEE} 积分，当前 ${snap.balance}`, balance: snap.balance, need: ARENA_ENTRY_FEE }, 402);
        }
      }
      const favs = await readVerifiedFavCounts(env);
      const entry = {
        id: newId(),
        slug,
        name: product.name,
        icon: product.icon,
        owner: actor.sid,
        ownerUid: actor.uid,
        ownerHandle: actor.handle,
        joinedAt: new Date(now).toISOString(),
        favsBase: Number(favs[slug]) || 0,
      };
      cur.entries.push(entry);
      weeks[week.key] = cur;
      await kvPutJSON(env, ARENA_KEY, pruneArenaWeeks(weeks));
      /* 用权益卡抵扣：直接消耗卡，不再扣积分 */
      let cardUsedId = "";
      if (cardObj) {
        if (!(await claimRewardCardOnce(env, identity, cardObj.id))) {
          return json(request, { error: "这张擂台报名卡已被使用，请刷新后重试" }, 400);
        }
        cardObj.used = true;
        cardObj.usedAt = new Date(now).toISOString();
        cardObj.note = `每周擂台报名 · ${product.name}`;
        cardInv.history = [{ id: cardObj.id, item: cardObj.item, at: cardObj.usedAt, note: cardObj.note, kind: "use" }, ...(Array.isArray(cardInv.history) ? cardInv.history : [])].slice(0, REWARD_INVENTORY_HISTORY);
        await rewardInventoryWrite(env, actor.sid, cardInv);
        cardUsedId = cardObj.id;
      }
      const wallet = cardUsedId
        ? await walletSnapshot(env, actor.sid)
        : await addPoints(env, actor.sid, -ARENA_ENTRY_FEE, {
            type: "arena_entry",
            note: `报名每周擂台 · ${product.name}`,
            ref: week.key,
          });
      return json(request, {
        ok: true,
        balance: wallet.balance,
        usedCard: cardUsedId || undefined,
        week: { key: week.key, startAt: week.startAt, endAt: week.endAt },
        entry: { slug, name: product.name, icon: product.icon, joinedAt: entry.joinedAt },
      });
    }

    /* ---------- 悬赏：列表（自动结算过期退款） ---------- */
    if (url.pathname === "/bounties" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const now = Date.now();
      /* 会话校验与悬赏列表互不依赖，同时发起，省一轮串行等待 */
      const identityPromise = getIdentity(request, env);
      let list = await readBounties(env);
      let changed = false;
      for (const b of list) {
        if (b.status !== "open") continue;
        if (!(Date.parse(b.expiresAt) <= now)) continue;
        const acceptedReplies = (Array.isArray(b.replies) ? b.replies : []).filter((r) => r && r.accepted).map((r) => r.id);
        const info = bountyWalletInfo(b);
        try {
          if (b.ownerUid || b.owner) {
            await billingFor(env, b.ownerUid || b.owner, "bountyClose", {
              bountyId: b.id,
              slots: info.slots,
              remaining: Number(b.remaining) || 0,
              acceptedReplies,
              unit: info.unit,
              walletPaid: info.walletPaid,
              paidOut: info.paidOut,
              note: `悬赏到期未发放退款 · ${b.title || b.id}`,
              ref: b.id,
            });
          }
          b.status = "expired";
          b.remaining = 0;
          b.closedAt = new Date(now).toISOString();
          changed = true;
        } catch (err) {
          /* 退款没成功就保持 open，下次列表读取再重试，避免「标成过期但钱没退」 */
          console.warn("[bounties] expire deferred:", String((err && err.message) || err));
        }
      }
      if (changed) {
        try { await kvPutJSON(env, BOUNTY_KEY, list); } catch (err) {
          /* 同上：悬赏列表照常返回，过期状态已在内存生效 */
          console.warn("[bounties] persist deferred:", String((err && err.message) || err));
        }
      }

      let viewer = "";
      let viewerUid = "";
      let me = null;
      try {
        const identity = await identityPromise;
        if (identity) {
          const sid = identity.sid || identity.login;
          const [actor, snap, products] = await Promise.all([
            actorOf(env, identity),
            walletSnapshot(env, sid),
            myProductsFor(env, identity),
          ]);
          viewer = actor.sid;
          viewerUid = actor.uid;
          me = { handle: actor.handle, balance: snap.balance, available: snap.available, products };
        }
      } catch { /* 访客 */ }

      const items = list
        .map((b) => publicBounty(b, viewer, viewerUid))
        .sort((a, b) => {
          const openDiff = (b.status === "open" ? 1 : 0) - (a.status === "open" ? 1 : 0);
          if (openDiff) return openDiff;
          return String(b.createdAt).localeCompare(String(a.createdAt));
        })
        .slice(0, BOUNTY_KEEP);
      return json(request, {
        ok: true,
        items,
        me,
        rules: {
          units: BOUNTY_UNITS,
          maxSlots: BOUNTY_MAX_SLOTS,
          feeRate: BOUNTY_FEE_RATE,
          ttlDays: Math.round(BOUNTY_TTL_MS / 86400000),
        },
      });
    }

    /* ---------- 悬赏：发布（积分先托管，采纳后发给反馈者） ---------- */
    if (url.pathname === "/bounties/create" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const actor = await actorOf(env, identity);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const title = String(body.title || "").replace(/\s+/g, " ").trim().slice(0, 60);
      const desc = String(body.desc || "").replace(/\r/g, "").trim().slice(0, 500);
      const productSlug = String(body.productSlug || "").trim().slice(0, 80);
      const unit = Number(body.unit);
      const slots = Number(body.slots);
      if (title.length < 4) return json(request, { error: "标题至少 4 个字" }, 400);
      if (desc.length < 10) return json(request, { error: "说明至少 10 个字，说清想要什么反馈" }, 400);
      if (!BOUNTY_UNITS.includes(unit)) return json(request, { error: "每条反馈的悬赏金额不对" }, 400);
      if (!Number.isInteger(slots) || slots < 1 || slots > BOUNTY_MAX_SLOTS) {
        return json(request, { error: `名额需为 1-${BOUNTY_MAX_SLOTS} 的整数` }, 400);
      }
      let product = null;
      if (productSlug) {
        const mine = await myProductsFor(env, identity);
        product = mine.find((p) => p.slug === productSlug) || null;
        if (!product) return json(request, { error: "只能关联你自己名下的独立产品" }, 403);
      }
      const total = unit * slots;
      /* 悬赏次卡：抵扣 400 积分托管（不足部分补差价；超过部分不退） */
      let cardUse = null;
      let usedCard = false;
      let due = total;
      if (body.cardId) {
        const inv = await rewardInventoryRead(env, actor.sid);
        cardUse = inv.cards.find((c) => c && c.id === body.cardId && c.item === "bounty" && !c.used) || null;
        if (!cardUse) return json(request, { error: "这张悬赏次卡不可用（已使用或不存在）" }, 400);
        due = Math.max(0, total - REWARD_ITEMS.bounty.cost);
        usedCard = true;
      }
      const snap = await walletSnapshot(env, actor.sid);
      if (snap.balance < due) {
        return json(request, { error: `积分不够：发布需要托管 ${total} 积分${usedCard ? `（已用悬赏次卡抵 ${Math.min(total, REWARD_ITEMS.bounty.cost)}）` : ""}，当前 ${snap.balance}`, balance: snap.balance, need: due }, 402);
      }
      if (usedCard && cardUse) {
        const inv = await rewardInventoryRead(env, actor.sid);
        const hit = inv.cards.find((c) => c && c.id === cardUse.id && c.item === "bounty" && !c.used);
        if (!hit) return json(request, { error: "这张悬赏次卡不可用（已使用或不存在）" }, 400);
        if (!(await claimRewardCardOnce(env, identity, hit.id))) {
          return json(request, { error: "这张悬赏次卡已被使用，请刷新后重试" }, 400);
        }
        hit.used = true;
        hit.usedAt = new Date().toISOString();
        hit.note = `发布悬赏 · ${title}`;
        inv.history = [{ id: hit.id, item: hit.item, at: hit.usedAt, note: hit.note, kind: "use" }, ...(Array.isArray(inv.history) ? inv.history : [])].slice(0, REWARD_INVENTORY_HISTORY);
        await rewardInventoryWrite(env, actor.sid, inv);
      }
      const now = Date.now();
      const rec = {
        id: newId(),
        owner: actor.sid,
        ownerUid: actor.uid,
        ownerHandle: actor.handle,
        ownerName: actor.name,
        title,
        desc,
        productSlug: product ? product.slug : "",
        productName: product ? product.name : "",
        productIcon: product ? product.icon : "",
        unit,
        unitPayout: bountyPayout(unit),
        slots,
        remaining: slots,
        /* 实际从钱包扣掉的托管现金（用悬赏次卡抵扣的部分不算现金，关闭/过期只能退这笔现金） */
        walletPaid: due,
        status: "open",
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + BOUNTY_TTL_MS).toISOString(),
        replies: [],
      };
      /* 先扣托管款、再写悬赏记录：避免余额被并发花掉时留下「没付钱却可关闭退款」的悬赏 */
      const wallet = due > 0
        ? await addPoints(env, actor.sid, -due, {
            type: "bounty_escrow",
            note: `发布悬赏托管 · ${title}（${unit} × ${slots}）${usedCard ? ` · 悬赏次卡抵 ${REWARD_ITEMS.bounty.cost}` : ""}`,
            ref: rec.id,
          }, { opId: `bounty-escrow:${rec.id}` })
        : await walletSnapshot(env, actor.sid);
      const list = await readBounties(env);
      await kvPutJSON(env, BOUNTY_KEY, [rec, ...list].slice(0, BOUNTY_KEEP));
      return json(request, { ok: true, bounty: publicBounty(rec, actor.sid, actor.uid), balance: wallet.balance, usedCard: usedCard || undefined });
    }

    /* ---------- 悬赏：提交反馈 ---------- */
    if (url.pathname === "/bounties/reply" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "登录后才能提交反馈" }, 401);
      const actor = await actorOf(env, identity);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const id = String(body.id || "").trim();
      const text = String(body.text || "").replace(/\r/g, "").trim().slice(0, BOUNTY_TEXT_MAX);
      if (!id) return json(request, { error: "缺少悬赏 id" }, 400);
      if (text.length < 10) return json(request, { error: "反馈至少 10 个字" }, 400);
      if (/https?:\/\//i.test(text)) return json(request, { error: "反馈正文不放外链" }, 400);
      const list = await readBounties(env);
      const b = list.find((x) => x.id === id);
      if (!b) return json(request, { error: "悬赏不存在" }, 404);
      if (b.status !== "open" || Date.parse(b.expiresAt) <= Date.now()) {
        return json(request, { error: "这个悬赏已经结束" }, 400);
      }
      if (await recordOwnedBy(env, b, identity, ["ownerUid"], ["owner", "ownerHandle"])) {
        return json(request, { error: "不能给自己的悬赏写反馈" }, 400);
      }
      if (!Array.isArray(b.replies)) b.replies = [];
      let alreadyReplied = false;
      for (const r of b.replies) {
        if (!r) continue;
        if (r.userUid ? String(r.userUid).toLowerCase() === actor.uid : await ownerMatches(env, r.user, identity)) {
          alreadyReplied = true;
          break;
        }
      }
      if (alreadyReplied) {
        return json(request, { error: "你已经提交过反馈了" }, 400);
      }
      if (b.replies.length >= 50) return json(request, { error: "这个悬赏的反馈已经满了" }, 429);
      const now = Date.now();
      b.replies.push({
        id: newId(),
        user: actor.sid,
        userUid: actor.uid,
        userHandle: actor.handle,
        userName: actor.name,
        text,
        createdAt: new Date(now).toISOString(),
        accepted: false,
      });
      await kvPutJSON(env, BOUNTY_KEY, list);
      try {
        const ownerUid = isUid(b.ownerUid) ? String(b.ownerUid).toLowerCase() : await resolveAccountUid(env, b.owner || b.ownerHandle);
        if (ownerUid && ownerUid !== actor.uid) {
          await pushNotification(env, ownerUid, {
            type: "bounty_reply",
            title: "你的悬赏收到新反馈",
            body: `@${actor.handle || actor.name} 回复了「${b.title || "悬赏"}」`,
            href: "/world/?tab=bounty",
          });
        }
      } catch { /* 通知失败不影响主流程 */ }
      return json(request, { ok: true, bounty: publicBounty(b, actor.sid, actor.uid) });
    }

    /* ---------- 悬赏：采纳反馈并发放积分（托管池里扣，平台留 10%） ---------- */
    if (url.pathname === "/bounties/accept" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const actor = await actorOf(env, identity);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const id = String(body.id || "").trim();
      const replyId = String(body.replyId || "").trim();
      const list = await readBounties(env);
      const b = list.find((x) => x.id === id);
      if (!b) return json(request, { error: "悬赏不存在" }, 404);
      if (!(await recordOwnedBy(env, b, identity, ["ownerUid"], ["owner", "ownerHandle"])) && !isAdminLogin(env, actor.sid)) {
        return json(request, { error: "只有悬赏发布者能采纳反馈" }, 403);
      }
      if (b.status !== "open") return json(request, { error: "这个悬赏已经结束" }, 400);
      const reply = (Array.isArray(b.replies) ? b.replies : []).find((r) => r.id === replyId);
      if (!reply) return json(request, { error: "这条反馈不存在" }, 404);
      if (reply.accepted) return json(request, { error: "这条反馈已经采纳过了" }, 400);
      if ((Number(b.remaining) || 0) <= 0) return json(request, { error: "悬赏名额已经用完" }, 400);
      const payout = bountyPayout(b.unit);
      if (payout <= 0) return json(request, { error: "悬赏金额无效" }, 400);
      const payoutTarget = reply.userUid || reply.user;
      if (!payoutTarget) return json(request, { error: "反馈者账号无效，无法发放奖励" }, 400);
      const acceptedReplies = (Array.isArray(b.replies) ? b.replies : []).filter((r) => r && r.accepted).map((r) => r.id);
      const info = bountyWalletInfo(b);
      /* 名额扣减、单条反馈幂等、发积分在账务 DO 里一次原子提交：
         并发采纳或 KV 缓存陈旧都不会重复发奖/超额发奖。 */
      let claim;
      try {
        claim = await billingFor(env, payoutTarget, "bountyClaim", {
          bountyId: b.id,
          replyId: reply.id,
          slots: info.slots,
          remaining: Number(b.remaining) || 0,
          acceptedReplies,
          unit: info.unit,
          walletPaid: info.walletPaid,
          paidOut: info.paidOut,
          payout,
          note: `悬赏反馈被采纳 · ${b.title || b.id}`,
          ref: b.id,
        });
      } catch (error) {
        if (error instanceof BillingRequestError) {
          const msg =
            error.code === "BOUNTY_CLOSED"
              ? "这个悬赏已经结束"
              : error.code === "BOUNTY_ALREADY_PAID"
                ? "这条反馈已经采纳过了"
                : error.code === "BOUNTY_NO_SLOTS"
                  ? "悬赏名额已经用完"
                  : error.message;
          return json(request, { error: msg }, error.status || 409);
        }
        throw error;
      }
      const now = Date.now();
      reply.accepted = true;
      reply.acceptedAt = new Date(now).toISOString();
      reply.payout = payout;
      b.remaining = Math.max(0, Number(claim.remaining) || 0);
      if (b.remaining === 0) {
        b.status = "done";
        b.closedAt = new Date(now).toISOString();
      }
      await kvPutJSON(env, BOUNTY_KEY, list);
      try {
        const targetUid = isUid(reply.userUid) ? String(reply.userUid).toLowerCase() : await resolveAccountUid(env, reply.user);
        if (targetUid && targetUid !== actor.uid) {
          await pushNotification(env, targetUid, {
            type: "bounty_accept",
            title: "你的悬赏反馈被采纳了",
            body: `「${b.title || "悬赏"}」采纳了你的反馈，+${payout} 积分已到账`,
            href: "/wallet/",
          });
        }
      } catch { /* 通知失败不影响主流程 */ }
      const wallet = claim.wallet ? publicWallet(claim.wallet) : await walletSnapshot(env, payoutTarget);
      return json(request, { ok: true, payout, remaining: b.remaining, status: b.status, balance: wallet.balance, bounty: publicBounty(b, actor.sid, actor.uid) });
    }

    /* ---------- 悬赏：提前关闭并退回剩余托管积分 ---------- */
    if (url.pathname === "/bounties/close" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const actor = await actorOf(env, identity);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const id = String(body.id || "").trim();
      const list = await readBounties(env);
      const b = list.find((x) => x.id === id);
      if (!b) return json(request, { error: "悬赏不存在" }, 404);
      if (!(await recordOwnedBy(env, b, identity, ["ownerUid"], ["owner", "ownerHandle"]))) {
        return json(request, { error: "只能关闭自己的悬赏" }, 403);
      }
      if (b.status !== "open") return json(request, { error: "这个悬赏已经结束" }, 400);
      const acceptedReplies = (Array.isArray(b.replies) ? b.replies : []).filter((r) => r && r.accepted).map((r) => r.id);
      const info = bountyWalletInfo(b);
      let closed;
      try {
        closed = await billingFor(env, b.ownerUid || b.owner, "bountyClose", {
          bountyId: b.id,
          slots: info.slots,
          remaining: Number(b.remaining) || 0,
          acceptedReplies,
          unit: info.unit,
          walletPaid: info.walletPaid,
          paidOut: info.paidOut,
          note: `关闭悬赏退回剩余托管 · ${b.title || b.id}`,
          ref: b.id,
        });
      } catch (error) {
        if (error instanceof BillingRequestError) return json(request, { error: error.message }, error.status || 409);
        throw error;
      }
      const refund = Number(closed.refund) || 0;
      b.status = "closed";
      b.remaining = 0;
      b.closedAt = new Date().toISOString();
      await kvPutJSON(env, BOUNTY_KEY, list);
      const wallet = closed.wallet ? publicWallet(closed.wallet) : await walletSnapshot(env, actor.sid);
      return json(request, { ok: true, refund, balance: wallet.balance, bounty: publicBounty(b, actor.sid, actor.uid) });
    }

    /* ---------- 产品更新流（/updates） ----------
       世界页的「更新」栏目数据源。读公开、写要登录 + 产品归属，删只能删自己的。 */
    if (url.pathname === "/updates" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const slug = String(url.searchParams.get("slug") || "").trim().slice(0, 80);
      /* login：按作者过滤，给创作者主页用（?login=<handle>）。
         条目里存的是 SID（邮箱账号是邮箱地址），这里先把 handle 解析回 SID 再比。 */
      const who = String(url.searchParams.get("login") || "").trim().slice(0, 120);
      const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") || 20) || 20), 60);
      const offset = Math.min(Math.max(0, Number(url.searchParams.get("offset") || 0) || 0), 1000);

      const all = await readUpdates(env);
      let filtered = slug ? all.filter((u) => u.slug === slug) : all;
      if (who) {
        const targetUid = await resolveAccountUid(env, who);
        const targetSid = await sidOf(env, who);
        const matched = [];
        for (const u of filtered) {
          if (!u) continue;
          const entryUid = isUid(u.ownerUid)
            ? String(u.ownerUid).toLowerCase()
            : await resolveAccountUid(env, u.login);
          if ((targetUid && entryUid === targetUid) || u.login === targetSid || u.login === who) matched.push(u);
        }
        filtered = matched;
      }
      /* 出库前把作者身份换成公开 handle：entry.login 存的是 SID（邮箱账号就是邮箱地址），
         原样返回等于把作者邮箱公开给任何人 —— 2026-12-09 被外部扫描邮件点出来过。
         handleOf 查 user:<sid>.handle，没有就退回 email 的本地部分（不是完整邮箱）。 */
      const items = await Promise.all(
        filtered.slice(offset, offset + limit).map(async (u) => {
          /* 新条目在发布时已写入公开 handle，直接使用，避免每条更新再读 uid / user 两个键 */
          let pub = String(u.authorHandle || "").trim();
          if (!pub) {
            let email = u.login || "";
            try {
              if (isUid(u.ownerUid)) {
                const mapped = await kvGetJSON(env, `uid:${String(u.ownerUid).toLowerCase()}`, null, true);
                if (mapped && mapped.email) email = mapped.email;
              } else if (isEmailLogin(email)) {
                email = (await resolveCurrentEmail(env, email)) || email;
              }
              const user = await kvGetJSON(env, `user:${email}`, null, true);
              pub = (user && user.handle) || String(email || "").split("@")[0];
            } catch {
              pub = String(email || "").split("@")[0];
            }
          }
          /* login 一律不回；loginId 只给前端判断「这条是不是我发的」 */
          const { login: _drop, ...rest } = u;
          return { ...rest, loginId: pub || u.authorHandle || "" };
        }),
      );

      return json(request, {
        total: filtered.length,
        hasMore: offset + items.length < filtered.length,
        items,
      });
    }

    if (url.pathname === "/updates" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "登录后才能发布更新" }, 401);

      let body;
      try {
        body = await request.json();
      } catch {
        return json(request, { error: "请求格式不对" }, 400);
      }
      const slug = String(body?.slug || "").trim().slice(0, 80);
      const text = String(body?.text || "").replace(/\s+/g, " ").trim();
      if (!slug) return json(request, { error: "缺少产品" }, 400);
      if (!text) return json(request, { error: "更新内容不能为空" }, 400);
      if (text.length > UPDATES_TEXT_MAX) {
        return json(request, { error: `更新最多 ${UPDATES_TEXT_MAX} 字` }, 400);
      }
      /* 不放外链：产品页本来就有官网入口，允许链接等于给垃圾广告开一条通道 */
      if (/https?:\/\//i.test(text)) {
        return json(request, { error: "更新里不放链接，产品页已有官网入口" }, 400);
      }

      const product = await productForUpdate(env, slug, identity);
      if (!product) return json(request, { error: "产品不存在" }, 404);
      if (!product.mine && !isAdminLogin(env, identity.login)) {
        return json(request, { error: "只有产品作者能发更新" }, 403);
      }

      const list = await readUpdates(env);
      const now = Date.now();
      const today = updateDayKey(now);
      const todayCount = list.filter(
        (u) => (isUid(u.ownerUid)
          ? String(u.ownerUid).toLowerCase() === identityUid(identity)
          : u.login === identity.login) && updateDayKey(Date.parse(u.createdAt)) === today,
      ).length;
      if (todayCount >= UPDATES_PER_DAY) {
        return json(request, { error: `一天最多发 ${UPDATES_PER_DAY} 条更新` }, 429);
      }
      const lastSame = list.find((u) => u.slug === slug);
      if (lastSame && now - Date.parse(lastSame.createdAt) < UPDATES_COOLDOWN_MS) {
        return json(request, { error: "同一个产品 10 分钟内只能发一条" }, 429);
      }

      const entry = {
        id: `u${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        slug: product.slug,
        name: product.name,
        icon: product.icon,
        websiteUrl: product.websiteUrl,
        login: identity.login,
        ownerUid: identityUid(identity),
        /* 公开 handle 随条目存一份：返回列表时不用再逐条查 uid / user */
        authorHandle: (identity.user && identity.user.handle) || handleFromEmail(identity.login),
        developerName: product.developerName,
        text,
        createdAt: new Date(now).toISOString(),
      };
      await kvPutJSON(env, UPDATES_KEY, [entry, ...list].slice(0, UPDATES_MAX));
      dropUpdatesCache();
      const { login: _login, ...pubEntry } = entry;
      return json(request, { ok: true, update: { ...pubEntry, loginId: entry.authorHandle } });
    }

    if (url.pathname.startsWith("/updates/") && request.method === "DELETE") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "未登录" }, 401);

      const id = decodeURIComponent(url.pathname.slice("/updates/".length));
      const list = await readUpdates(env);
      const entry = list.find((u) => u.id === id);
      if (!entry) return json(request, { error: "更新不存在" }, 404);
      if (!(await recordOwnedBy(env, entry, identity, ["ownerUid"], ["login"])) && !isAdminLogin(env, identity.login)) {
        return json(request, { error: "只能删除自己发的更新" }, 403);
      }
      await kvPutJSON(env, UPDATES_KEY, list.filter((u) => u.id !== id));
      dropUpdatesCache();
      return json(request, { ok: true });
    }


    /* ---------- 创作者名录 ----------
       数据源与 /users/<pid> 完全一致：邮箱账号（user:<email>）+ GitHub 账号（profile:<gh>）。
       产品数按「社区提交 + 目录归属 + 手动认领」合并去重后统计，与个人主页显示的数量一致。
       只用于列表展示，不返回邮箱、会话、封禁原因等私有字段。 */
    if (url.pathname === "/creators" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      return publicCachedJson(request, env, ctx, `creators:${url.search}`, 300, async () => {
        const qRaw = String(url.searchParams.get("q") || "").trim().slice(0, 60).toLowerCase();
        const filter = String(url.searchParams.get("filter") || "all");
        const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") || 100) || 100), 200);
        const offset = Math.max(0, Number(url.searchParams.get("offset") || 0) || 0);

        const base = await creatorsList(env, imgBase);

        /* 命中搜索的才需要检查封禁 —— 封禁已在缓存构建时过滤掉了，这里不再重复查 */
        let list = base;
        if (qRaw) list = list.filter((c) => hit(qRaw, [c.name, c.login, c.bio, c.website, c.location]));

        const counts = {
          all: list.length,
          /* 已认证口径与 /stats/public 的 verifiedDevelopers 一致：排除官方/编辑部账号 */
          verified: list.filter((x) => x.verified && !x.official).length,
          products: list.filter((x) => x.productCount > 0).length,
        };
        if (filter === "verified") list = list.filter((x) => x.verified && !x.official);
        else if (filter === "products") list = list.filter((x) => x.productCount > 0);

        /* 分页：offset 是本页在「筛选后列表」里的下标，够翻到最后一个账号 */
        const page = list.slice(offset, offset + limit);
        return json(request, {
          total: counts.all,
          counts,
          stats: creatorsPublicStats(base),
          creators: page.map(({ _email, ...c }) => c),
          hasMore: offset + page.length < list.length,
          nextOffset: offset + page.length,
        });
      });
    }

    /* ---------- 全站公开统计口径（首页与各列表页共用） ----------
       注册用户 = 邮箱注册账号（含官方/编辑部，与名录列表一致）；
       开发者 = 其中已提交产品的账号；
       产品 = 用户提交 + 编辑部自动收录分开计数，排除 hidden。 */
    if (url.pathname === "/stats/public" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      return publicCachedJson(request, env, ctx, "stats:public", 300, async () => {
        const stats = await publicSiteStats(env, imgBase);
        return json(request, { ok: true, stats });
      });
    }

    /* ---------- 全站流量（首页「数据溯源」展示，Cloudflare 官方统计） ----------
       只读 KV 快照（6 小时刷新一次，由每小时定时任务或过期后的首次访问触发）；
       不透传访客 IP，也不在每次页面访问时调用 Cloudflare 接口。 */
    if (url.pathname === "/stats/site" && request.method === "GET") {
      return publicCachedJson(request, env, ctx, "stats:site", 300, async () => {
        const { snap, fresh } = await readSiteTrafficSnapshot(env);
        if (snap && fresh) return json(request, { ok: true, stats: snap });
        if (snap) {
          if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(refreshSiteTraffic(env));
          return json(request, { ok: true, stats: snap });
        }
        const refreshed = await refreshSiteTraffic(env);
        return json(request, { ok: true, stats: refreshed || null });
      });
    }

    /* ---------- 赞助卡点击埋点（公开、first-party、不写 KV） ----------
       只在用户真正点击赞助卡跳转时上报一次；按「adId + IP/UA 摘要」10 分钟去重。
       不读 ADS_KEY、不做页面曝光埋点，避免每次页面浏览都消耗 Worker / KV / DO。
       数据写入账务 DO，读取时在 /sponsor/mine 与 /admin/sponsors/stats 汇总。 */
    if (url.pathname === "/stats/sponsor/click" && request.method === "POST") {
      if (!env.BILLING) return json(request, { ok: true, counted: 0 });
      let body = null;
      try { body = await request.json(); } catch { return json(request, { ok: true, counted: 0 }); }
      const id = String((body && body.id) || "").trim().toLowerCase();
      if (!/^[a-z0-9_-]{3,64}$/.test(id)) return json(request, { ok: true, counted: 0 });
      const ip = clientIp(request);
      const ua = String(request.headers.get("User-Agent") || "").slice(0, 160);
      const rlN = await rateLimitHit(`sponsor-clk:ip:${ip.replace(/[^a-zA-Z0-9.:_-]/g, "")}`, 3600);
      if (rlN > 300) return json(request, { ok: true, counted: 0 });
      try {
        const visitor = shortHash(`${ip}|${ua}`);
        const r = await billingCall(env, "sponsorClick", { id, visitor });
        return json(request, { ok: true, counted: Number(r.counted) || 0 });
      } catch {
        return json(request, { ok: true, counted: 0 });
      }
    }

    /* ---------- 点击量：产品页「按点击量排名」的唯一数据源 ----------
       只记「打开官网 / 全屏使用」这类真实意向点击，不记列表曝光。
       去重与计数写在同一个键里（一次写，不依赖进程内 Cache）：d 里放「目标 + IP 摘要」的最近点击时间，
       10 分钟内重复点击直接返回 counted:false。IP 不落库，只存摘要。 */
    if (url.pathname === "/stats/clicks" && request.method === "GET") {
      return publicCachedJson(request, env, ctx, "stats:clicks", 60, async () => {
        if (!env.PROFILES) return json(request, { clicks: {}, boosts: {} });
        const [stats, boostList] = await Promise.all([
          productStatsCall(env, "productClicksGet", {}),
          readBoosts(env),
        ]);
        const counts = stats && stats.clicks && typeof stats.clicks === "object" ? stats.clicks : {};
        /* 有效助推：产品页据此把助推产品按剩余时长排在最前并显示小火苗 */
        const nowMs = Date.now();
        const boostsMap = {};
        for (const b of boostList) {
          if (!b || !b.slug) continue;
          const end = Date.parse(b.endAt);
          if (!(end > nowMs)) continue;
          const prev = boostsMap[b.slug];
          if (!prev || Number(prev.endAt) < end) boostsMap[b.slug] = { endAt: end, hours: Number(b.hours) || 0 };
        }
        return json(request, { clicks: counts, boosts: boostsMap });
      });
    }

    if (url.pathname === "/stats/click" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { ok: false, error: "storage not configured" }, 500);
      const body = await request.json().catch(() => null);
      const slug = String((body && body.slug) || "").trim().toLowerCase().slice(0, 64);
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(slug)) {
        return json(request, { ok: false, error: "slug 不合法" }, 400);
      }

      /* 不信任前端自报的访客 id（可任意伪造刷量）：按服务端 IP + UA 去重并限频。
         计数与去重都进账务 DO，不写 KV（KV 免费额度只有 1000 写/天）。 */
      const ua = String(request.headers.get("User-Agent") || "").slice(0, 160);
      const ip = clientIp(request);
      const rlN = await rateLimitHit(`click:ip:${ip.replace(/[^a-zA-Z0-9.:_-]/g, "")}`, 3600);
      if (rlN > 300) {
        const cur = await productStatsCall(env, "productClicksGet", {});
        return json(request, { ok: true, counted: false, count: Number(cur && cur.clicks && cur.clicks[slug]) || 0 });
      }
      const r = await productStatsCall(env, "productClick", {
        slug,
        visitor: shortHash(`${ip}|${ua}`),
      });
      return json(request, {
        ok: true,
        counted: !!(r && r.counted),
        count: Number(r && r.count) || 0,
      });
    }

    /* ---------- 收藏数：列表页每行展示的「多少人收藏了」 ----------
       与点击统计一起存在账务 DO：展示计数 + 防重复收藏集合 + 擂台已验证收藏计数。 */
    if (url.pathname === "/stats/favs" && request.method === "GET") {
      return publicCachedJson(request, env, ctx, "stats:favs", 60, async () => {
        if (!env.PROFILES) return json(request, { favs: {} });
        const r = await productStatsCall(env, "productFavsGet", {});
        const counts = r && r.favs && typeof r.favs === "object" ? r.favs : {};
        return json(request, { favs: counts });
      });
    }

    if (url.pathname === "/stats/fav" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { ok: false, error: "storage not configured" }, 500);
      const body = await request.json().catch(() => null);
      const slug = String((body && body.slug) || "").trim().toLowerCase().slice(0, 64);
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(slug)) {
        return json(request, { ok: false, error: "slug 不合法" }, 400);
      }
      /* 缺省视为「收藏」，显式 false 才是取消 —— 老客户端不带 on 也能工作 */
      const on = body ? body.on !== false : true;

      /* 展示用收藏数：不信任前端 vid，按服务端 IP + UA 去重并限频 */
      const ua = String(request.headers.get("User-Agent") || "").slice(0, 160);
      const ip = clientIp(request);
      const rlN = await rateLimitHit(`fav:ip:${ip.replace(/[^a-zA-Z0-9.:_-]/g, "")}`, 3600);
      if (rlN > 300) {
        const cur = await productStatsCall(env, "productFavsGet", {});
        return json(request, { ok: true, counted: false, count: Number(cur && cur.favs && cur.favs[slug]) || 0 });
      }

      /* 擂台计票只认「登录 + 邮箱已验证」账号：每个账号对每个产品只算一票 */
      let fanUid = "";
      try {
        const identity = await getIdentity(request, env);
        if (identity && identity.user && identity.user.emailVerified) {
          const uid = identityUid(identity);
          if (uid) fanUid = uid;
        }
      } catch { /* 收藏上报失败不影响主流程 */ }

      const r = await productStatsCall(env, "productFav", {
        slug,
        on,
        visitor: shortHash(`${ip}|${ua}`),
        uid: fanUid,
      });
      if (r && r.acctDelta > 0 && on) {
        try {
          const ownerUid = await productOwnerUid(env, slug);
          if (ownerUid && ownerUid !== r.uid) {
            await pushNotification(env, ownerUid, {
              type: "favorite",
              title: "你的产品收到新收藏",
              body: `有开发者收藏了 ${slug}`,
              href: `/products/${slug}/`,
            });
          }
        } catch { /* 通知失败不影响收藏 */ }
      }
      return json(request, {
        ok: true,
        counted: !!(r && r.counted),
        count: Number(r && r.count) || 0,
      });
    }

    /* ---------- 兑换码：后台生成（需要管理口令） ---------- */
    if (url.pathname === "/admin/redeem/create" && request.method === "POST") {
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      let body = {};
      try { body = await request.json(); } catch { /* 用默认值 */ }
      const points = Number(body.points);
      if (!REDEEM_AMOUNTS.includes(points)) {
        return json(request, { error: `额度只能是 ${REDEEM_AMOUNTS.join(" / ")}` }, 400);
      }
      const count = Math.min(REDEEM_MAX_BATCH, Math.max(1, Number(body.count) || 1));
      const created = [];
      for (let i = 0; i < count; i++) {
        let code = makeRedeemCode();
        /* 撞码概率极低，但还是同时检查旧 KV 与本批次；DO 会再做全局原子校验。 */
        for (let t = 0; t < 5; t++) {
          const exists = await kvGetJSON(env, redeemKey(code), null, true);
          if (!exists && !created.some((item) => item.code === code)) break;
          code = makeRedeemCode();
        }
        created.push({
          code,
          points,
          createdAt: new Date().toISOString(),
          createdBy: (gate.identity && (gate.identity.login || gate.identity.user?.email)) || "admin",
          used: false,
          usedBy: "",
          usedAt: "",
        });
      }
      const legacyRecords = (await kvGetJSON(env, REDEEM_INDEX, [])) || [];
      const result = await billingCall(env, "redeemCreate", { records: created, legacyRecords });
      return json(request, { ok: true, codes: result.codes });
    }

    /* ---------- 兑换码：后台列表 ---------- */
    if (url.pathname === "/admin/redeem/list" && request.method === "GET") {
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      const legacyRecords = (await kvGetJSON(env, REDEEM_INDEX, [])) || [];
      const result = await billingCall(env, "redeemList", { legacyRecords });
      return json(request, { ok: true, total: result.codes.length, codes: result.codes });
    }

    /* ---------- 活动 AI 起草：几句口语 → 表单字段 ----------
       计费口径与 /ai/site-brief 完全一致（共用同一个每日免费计数与积分价格），
       同一段说明 24 小时内命中缓存不计数也不扣分。 */
    if (url.pathname === "/ai/event-brief" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录后再用 AI 起草" }, 401);
      const sid = identity.login;

      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const brief = clampText(body.brief, 600);
      const lang = body.locale === "en" ? "en" : "zh";
      if (brief.replace(/\s/g, "").length < 8) {
        return json(request, { error: "再写两句吧：这场活动是什么、给谁办、想达到什么目的。" }, 400);
      }

      const freeLimit = Math.max(1, Number(env.AI_FREE_DAILY) || Number(env.AI_DAILY_LIMIT) || 3);
      const price = Math.max(0, Number(env.AI_RUN_POINTS) || 10);
      const siteCap = Math.max(1, Number(env.AI_SITE_DAILY_CAP) || 200);
      const day = aiDayKey();
      const quota0 = await aiQuotaRead(env, "ai", sid, day, freeLimit, siteCap);
      const freeLeft = quota0.freeLeft;

      /* 同一段话重复点不再花钱：用户改一个词再生成，才会真的重跑 */
      const cacheKey = `ai:evt:${await sha1Hex(`${brief}|${lang}`)}`;
      const hit = await kvGetJSON(env, cacheKey, null, true);
      if (hit && hit.data) {
        return json(request, {
          ok: true,
          data: hit.data,
          cached: true,
          freeLeft,
          price,
          charged: 0,
          balance: null,
          remaining: freeLeft,
        });
      }

      if (quota0.siteFull) {
        return json(request, { error: "今天站点整体 AI 额度已用完，明天再来。", freeLeft, price, remaining: freeLeft, limited: "site" }, 429);
      }

      /* 限流：同一账号 6 秒内只允许一次 AI 起草（防止连点刷积分/刷卡） */
      const rlKey = `rl:ai:evt:${sid}`;
      const rlN = await rateLimitHit(rlKey, 6);
      if (rlN > 1) {
        return json(request, { error: "操作太快，请 6 秒后再试" }, 429);
      }

      let charged = 0;
      let balance = null;
      if (freeLeft <= 0 && price > 0) {
        const snap = await walletSnapshot(env, sid);
        balance = snap.balance;
        if (balance < price) {
          return json(request, {
            error: `今天的 ${freeLimit} 次免费额度用完了，继续用需要 ${price} 积分（当前 ${balance} 积分）。`,
            code: "insufficient_points",
            freeLeft: 0,
            price,
            balance,
            remaining: 0,
          }, 402);
        }
        await addPoints(env, sid, -price, {
          type: "spend",
          note: "AI 起草活动".slice(0, 60),
          ref: `ai-evt:${cacheKey.slice(-12)}`,
        });
        charged = price;
        balance -= price;
      }

      const ai = await deepseekChat(env, eventAiPrompt(brief, lang), 1400);
      if (ai.error) {
        if (charged > 0) {
          await addPoints(env, sid, charged, {
            type: "refund",
            note: "AI 起草失败退回".slice(0, 60),
            ref: `ai-evt-refund:${cacheKey.slice(-12)}`,
          });
        }
        return json(request, { error: ai.error }, 502);
      }

      const data = normalizeEventBrief(ai.data);
      if (!data.title && !data.description) {
        if (charged > 0) {
          await addPoints(env, sid, charged, {
            type: "refund",
            note: "AI 起草失败退回".slice(0, 60),
            ref: `ai-evt-refund:${cacheKey.slice(-12)}`,
          });
        }
        return json(request, { error: "AI 这次没写出东西，把活动说明再讲具体一点试试。" }, 502);
      }

      const take = await aiQuotaTake(env, "ai", sid, day, freeLimit, siteCap, freeLeft > 0);
      if (!take || !take.allowed) {
        if (charged > 0) {
          await addPoints(env, sid, charged, {
            type: "refund",
            note: "AI 起草失败退回".slice(0, 60),
            ref: `ai-evt-refund:${cacheKey.slice(-12)}`,
          });
        }
        return json(request, { error: "今天站点整体 AI 额度已用完，明天再来。", freeLeft, price, remaining: freeLeft, limited: "site" }, 429);
      }
      await kvPutJSON(env, cacheKey, { data, at: new Date().toISOString() }, { expirationTtl: 86400 });

      return json(request, {
        ok: true,
        data,
        cached: false,
        freeLeft: Math.max(0, Number(take.freeLeft) || 0),
        price,
        charged,
        balance,
        remaining: Math.max(0, Number(take.freeLeft) || 0),
      });
    }

    /* ---------- AI 分析：填网址 → 介绍 / 分类 / 平台营销方案 ----------
       计费：每人每天 AI_FREE_DAILY 次免费（默认 3），之后每次 AI_RUN_POINTS 积分（默认 10）。
       命中 7 天缓存不计数也不扣分；force=1 才重跑模型（重新生成文案走这条）。 */
    /* ---------- 对话：额度查询 ---------- */
    if (url.pathname === "/ai/chat/quota" && request.method === "GET") {
      const { free, price, siteCap } = chatLimits(env);
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) {
        return json(request, { ok: true, signedIn: false, freeLimit: free, freeLeft: 0, price });
      }
      const sid = identity.login;
      const day = aiDayKey();
      const [quota, snap, community, index, mine] = await Promise.all([
        aiQuotaRead(env, "chat", sid, day, free, siteCap),
        walletSnapshot(env, sid),
        readCommunity(env),
        readProductIndex(env),
        kvGetJSON(env, `user:${sid}`, null, true),
      ]);
      const pid = await pidOf(env, sid);
      const claimed = mergeProducts(productsOf(community, pid), allClaimedSlugs(index, pid, mine), index);
      const ai10Left = await ai10RemainingRead(env, sid);
      return json(request, {
        ok: true,
        signedIn: true,
        freeLimit: free,
        freeLeft: quota.freeLeft,
        ai10Left,
        price,
        balance: snap.balance,
        /* 产品选择器要用的清单：只给名字，足够判断「拿哪一条去聊」 */
        products: claimed
          .filter((p) => p && p.slug)
          .slice(0, 30)
          .map((p) => ({ slug: p.slug, name: p.name, hidden: !!p.hidden })),
      });
    }

    /* ---------- 对话：流式问答（站内助手） ---------- */
    if (url.pathname === "/ai/chat" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "登录后才能对话", code: "login_required" }, 401);
      const sid = identity.login;

      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const parsed = cleanChatMessages(body.messages);
      if (parsed.error) return json(request, { error: parsed.error }, 400);
      const locale = body.locale === "en" ? "en" : "zh";
      const focus = clampStr(body.focus, 64);

      /* 同一账号 1 秒内只允许发一条：挡住并发连点绕过免费额度/全站日上限 */
      const chatRl = await rateLimitHit(`rl:ai:chat:${sid}`, 1);
      if (chatRl > 1) return json(request, { error: "操作太快，请稍后再试" }, 429);

      const { free, price, siteCap } = chatLimits(env);
      const day = aiDayKey();
      const quota0 = await aiQuotaRead(env, "chat", sid, day, free, siteCap);
      const freeLeft = quota0.freeLeft;

      /* 全站闸门是费用的硬防线：免费额度再多也不能让模型费用无限涨 */
      if (quota0.siteFull) {
        return json(request, {
          error: "今天全站对话额度用完了，明天再来。",
          code: "site_limit",
          freeLeft,
          price,
        }, 429);
      }

      /* 免费次数用完之后先扣分再跑；余额不够的人不该先花掉模型的钱。
         模型报错或一个字都没吐出来时退回。
         付费前先看有没有「AI 对话 10 次卡」剩余次数（10 次卡 / 50 次卡共用同一个计数）。 */
      let charged = 0;
      let balance = null;
      let chatCardLeft = 0;
      let usedChatCard = false;
      let quotaFree = false;
      let nextFreeLeft = freeLeft;
      if (freeLeft <= 0) {
        const paidTake = await aiQuotaTake(env, "chat", sid, day, free, siteCap, false);
        if (!paidTake || !paidTake.allowed) {
          return json(request, {
            error: "今天全站对话额度用完了，明天再来。",
            code: "site_limit",
            freeLeft: 0,
            price,
          }, 429);
        }
        chatCardLeft = await ai10RemainingRead(env, sid);
        if (chatCardLeft > 0) {
          chatCardLeft -= 1;
          await ai10RemainingWrite(env, sid, chatCardLeft);
          usedChatCard = true;
        } else if (price > 0) {
          const snap = await walletSnapshot(env, sid);
          balance = snap.balance;
          if (balance < price) {
            await aiQuotaRollback(env, "chat", sid, day, false).catch(() => {});
            return json(request, {
              error: `今天的 ${free} 条免费对话用完了，继续聊每条 ${price} 积分（当前 ${balance} 积分）。`,
              code: "insufficient_points",
              freeLeft: 0,
              price,
              balance,
            }, 402);
          }
          await addPoints(env, sid, -price, {
            type: "spend",
            note: "对话咨询".slice(0, 60),
            ref: `chat:${day}`,
          });
          charged = price;
          balance -= price;
        }
      } else {
        /* 先记账：流式接口一旦开始就没法在客户端中断时补扣，只能先扣后还 */
        const freeTake = await aiQuotaTake(env, "chat", sid, day, free, siteCap, true);
        if (!freeTake || !freeTake.allowed) {
          return json(request, {
            error: "今天全站对话额度用完了，明天再来。",
            code: "site_limit",
            freeLeft: 0,
            price,
          }, 429);
        }
        quotaFree = true;
        nextFreeLeft = Math.max(0, Number(freeTake.freeLeft) || 0);
      }

      const rollback = async () => {
        await aiQuotaRollback(env, "chat", sid, day, quotaFree).catch(() => {});
        if (usedChatCard) {
          const back = (await ai10RemainingRead(env, sid)) + 1;
          await ai10RemainingWrite(env, sid, back).catch(() => {});
        }
        if (charged > 0) {
          await addPoints(env, sid, charged, {
            type: "refund",
            note: "对话失败退回".slice(0, 60),
            ref: `chat-refund:${day}`,
          }).catch(() => {});
        }
      };

      let ctxText = "";
      try {
        ctxText = await chatUserContext(env, sid, focus);
      } catch (err) {
        /* 拿不到个人数据也照样能聊站内规则，不因为这一步失败就整条拒掉 */
        ctxText = "";
      }

      /* 用户这条消息里贴了网址就顺手读一遍 —— 分析功能并进对话后的核心能力：
         「帮我看下我这站怎么介绍」得真的看到页面，不能凭 URL 猜。 */
      let siteText = "";
      try {
        siteText = await chatSiteContext(parsed.list);
      } catch (err) {
        siteText = "";
      }

      const payload = [
        { role: "system", content: chatSystemPrompt(locale, ctxText, siteText) },
        ...parsed.list,
      ];
      const ai = await deepseekChatStream(env, payload, 1600);
      if (ai.error) {
        await rollback();
        return json(request, { error: ai.error, freeLeft, price, balance }, 502);
      }

      const enc = new TextEncoder();
      const dec = new TextDecoder();
      let leftover = "";
      let gotContent = false;
      const reader = ai.body.getReader();

      const stream = new ReadableStream({
        async start(controller) {
          const send = (obj) => {
            try { controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`)); } catch {}
          };
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              leftover += dec.decode(value, { stream: true });
              let nl;
              while ((nl = leftover.indexOf("\n")) !== -1) {
                const line = leftover.slice(0, nl).trim();
                leftover = leftover.slice(nl + 1);
                if (!line.startsWith("data:")) continue;
                const chunk = line.slice(5).trim();
                if (!chunk || chunk === "[DONE]") continue;
                let j = null;
                try { j = JSON.parse(chunk); } catch { continue; }
                const d = j && j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
                if (typeof d === "string" && d) {
                  gotContent = true;
                  send({ delta: d });
                }
              }
            }
            send({ done: true, freeLeft: nextFreeLeft, price, charged, balance, usedCard: usedChatCard || undefined });
          } catch (err) {
            /* 中途断开：已经吐出来的字留着，别再假装成功 */
            if (!gotContent) {
              await rollback();
              send({ error: "AI 请求失败，稍后重试" });
              send({ done: true, freeLeft, price, charged: 0, balance });
            } else {
              send({ error: "回答被打断了，可以再说一次" });
              send({ done: true, freeLeft: nextFreeLeft, price, charged, balance, usedCard: usedChatCard || undefined });
            }
          } finally {
            try { controller.close(); } catch {}
          }
        },
        cancel() {
          /* 用户关页面：模型侧的连接主动断掉，别让 token 继续烧 */
          try { reader.cancel(); } catch {}
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
          ...corsFor(request),
        },
      });
    }

    if (url.pathname === "/ai/site-brief" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录后再分析" }, 401);
      const sid = identity.login;

      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const target = parseTargetUrl(body.url);
      if (target.error) return json(request, { error: target.error }, 400);
      const u = target.url;
      /* 归一化：去掉末尾斜杠与 hash，同一页面只算一次 */
      const canon = (u.origin + u.pathname.replace(/\/+$/, "") + (u.search || "")).toLowerCase();
      const platforms = cleanPlatforms(body.platforms);
      const extra = clampStr(body.extra, 60);
      const force = body.force === true;
      /* 缓存键要带上平台与补充说明：同一网址选不同平台，方案本来就不一样 */
      const cacheKey = `ai:brief:${await sha1Hex(`${canon}|${platforms.join(",")}|${extra}`)}`;

      const freeLimit = Math.max(1, Number(env.AI_FREE_DAILY) || Number(env.AI_DAILY_LIMIT) || 3);
      const price = Math.max(0, Number(env.AI_RUN_POINTS) || 10);
      const siteCap = Math.max(1, Number(env.AI_SITE_DAILY_CAP) || 200);
      const day = aiDayKey();
      const quota0 = await aiQuotaRead(env, "ai", sid, day, freeLimit, siteCap);
      const freeLeft = quota0.freeLeft;

      if (!force) {
        const hit = await kvGetJSON(env, cacheKey, null, true);
        if (hit && hit.data) {
          return json(request, {
            ok: true,
            data: hit.data,
            cached: true,
            id: hit.id || null,
            freeLeft,
            price,
            charged: 0,
            balance: null,
            remaining: freeLeft,
          });
        }
      }

      if (quota0.siteFull) {
        return json(request, { error: "今天站点整体分析额度已用完，明天再来。", freeLeft, price, remaining: freeLeft, limited: "site" }, 429);
      }

      /* 同一账号 6 秒内只允许一次分析：挡住并发请求绕过免费额度/全站上限 */
      const briefRl = await rateLimitHit(`rl:ai:brief:${sid}`, 6);
      if (briefRl > 1) return json(request, { error: "操作太快，请 6 秒后再试" }, 429);

      /* 免费次数用完后先扣积分再跑：余额不够的人不该先花掉模型的钱。
         抓不到页面 / 模型出错时把这次扣的积分原路退回。 */
      let charged = 0;
      let balance = null;
      if (freeLeft <= 0 && price > 0) {
        const snap = await walletSnapshot(env, sid);
        balance = snap.balance;
        if (balance < price) {
          return json(request, {
            error: `今天的 ${freeLimit} 次免费分析用完了，继续分析需要 ${price} 积分（当前 ${balance} 积分）。`,
            code: "insufficient_points",
            freeLeft: 0,
            price,
            balance,
            remaining: 0,
          }, 402);
        }
        await addPoints(env, sid, -price, {
          type: "spend",
          note: `AI 分析 ${u.hostname}`.slice(0, 60),
          ref: `ai:${canon}`,
        });
        charged = price;
        balance -= price;
      }

      const refund = async (why) => {
        if (charged <= 0) return;
        await addPoints(env, sid, charged, {
          type: "refund",
          note: `AI 分析失败退回：${why}`.slice(0, 60),
          ref: `ai-refund:${canon}`,
        });
      };

      /* 抓首页。UA 写明是爬虫并给站点地址，被挡（403）时如实回报，不偷偷换 UA 绕过。 */
      let html = "";
      let finalUrl = u.toString();
      try {
        /* 逐跳校验重定向：302 跳到内网 / 云元数据地址的请求在这里就被挡下 */
        const got = await fetchGuarded(u.toString(), {
          headers: {
            "user-agent": "Mozilla/5.0 (compatible; SolHubBot/1.0; +https://solhub.work/analyze/)",
            accept: "text/html,application/xhtml+xml",
            "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
          },
          signal: AbortSignal.timeout(12000),
        });
        if (!got.res) {
          if (typeof got.error === "string") {
            await refund("地址不可访问");
            return json(request, { error: `${got.error}，换成官网首页再试。` }, 422);
          }
          throw got.error;
        }
        const res = got.res;
        if (res.status === 403 || res.status === 429) {
          await refund("对方站点拒绝抓取");
          return json(request, { error: "对方站点拒绝了抓取（403/429）。可以自己写一句话介绍，或稍后再试。" }, 422);
        }
        if (!res.ok) {
          await refund("网址打不开");
          return json(request, { error: `打不开这个网址（HTTP ${res.status}），确认一下是否可正常访问。` }, 422);
        }
        const ctype = String(res.headers.get("content-type") || "");
        if (ctype && !/html|xml|text\/plain/i.test(ctype)) {
          await refund("不是网页");
          return json(request, { error: "这个地址不是网页（不是 HTML），换成官网首页再试。" }, 422);
        }
        finalUrl = res.url || finalUrl;
        html = (await res.text()).slice(0, AI_FETCH_MAX);
      } catch (err) {
        const msg = String((err && err.message) || err);
        await refund("抓取超时");
        return json(request, {
          error: /timeout|abort/i.test(msg) ? "打开这个网址超时了，站点可能太慢。" : "抓不到这个网址，检查一下是否写对。",
        }, 422);
      }

      const site = readSite(html, finalUrl);
      if (!site.title && !site.desc && site.text.length < 40) {
        await refund("页面内容不足");
        return json(request, {
          error: "这个页面几乎是空的（可能需要登录或是纯 JS 渲染）。可以自己填一句话介绍，我再帮你写成推文。",
        }, 422);
      }

      const ai = await deepseekChat(env, aiPrompt(site, u.toString(), platforms, extra), platforms.length ? 3400 : 1600);
      if (ai.error) {
        await refund("模型出错");
        return json(request, { error: ai.error }, 502);
      }

      const data = normalizeBrief(ai.data, site.siteName || site.title, site.icon);
      data.url = finalUrl;
      data.fetched = { title: site.title, description: site.desc };
      data.platforms = platforms;
      data.plans = normalizePlans(ai.data && ai.data.plans, platforms);
      data.extra = extra;

      /* 存一份到「我的分析」：同一网址重复分析是覆盖，不新增条目 */
      const saved = await saveAnalysis(env, sid, { canon, url: finalUrl, data, platforms });

      const take = await aiQuotaTake(env, "ai", sid, day, freeLimit, siteCap, freeLeft > 0);
      if (!take || !take.allowed) {
        await refund("站点额度已满");
        return json(request, { error: "今天站点整体分析额度已用完，明天再来。", freeLeft, price, remaining: freeLeft, limited: "site" }, 429);
      }

      /* 先写缓存（7 天）：模型已经花过钱了，缓存必须落地 */
      await kvPutJSON(env, cacheKey, { data, id: saved.id, at: new Date().toISOString() }, { expirationTtl: AI_CACHE_TTL });

      return json(request, {
        ok: true,
        data,
        cached: false,
        id: saved.id,
        freeLeft: Math.max(0, Number(take.freeLeft) || 0),
        price,
        charged,
        balance,
        remaining: Math.max(0, Number(take.freeLeft) || 0),
      });
    }

    /* ---------- 我的分析：列表 / 详情 / 删除 ---------- */
    if (url.pathname === "/ai/analyses" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      const day = aiDayKey();
      const freeLimit = Math.max(1, Number(env.AI_FREE_DAILY) || Number(env.AI_DAILY_LIMIT) || 3);
      const siteCap = Math.max(1, Number(env.AI_SITE_DAILY_CAP) || 200);
      const [quota, items, snap] = await Promise.all([
        aiQuotaRead(env, "ai", sid, day, freeLimit, siteCap),
        kvGetJSON(env, aiMineKey(sid), []) || [],
        walletSnapshot(env, sid),
      ]);
      return json(request, {
        ok: true,
        items: (Array.isArray(items) ? items : []).filter((x) => x && x.id),
        freeLeft: quota.freeLeft,
        freeLimit,
        price: Math.max(0, Number(env.AI_RUN_POINTS) || 10),
        balance: snap.balance,
      });
    }

    if (url.pathname.startsWith("/ai/analyses/") && (request.method === "GET" || request.method === "DELETE")) {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      const id = decodeURIComponent(url.pathname.slice("/ai/analyses/".length)).slice(0, 64);
      if (!/^[a-z0-9_]+$/i.test(id)) return json(request, { error: "id 不对" }, 400);

      if (request.method === "DELETE") {
        const index = (await kvGetJSON(env, aiMineKey(sid), []) || []).filter((x) => x && x.id !== id);
        await kvPutJSON(env, aiMineKey(sid), index);
        await env.PROFILES.delete(aiMineItemKey(sid, id));
        return json(request, { ok: true, removed: id });
      }

      const row = await kvGetJSON(env, aiMineItemKey(sid, id), null, true);
      if (!row || !row.data) return json(request, { error: "这条分析不存在或已删除" }, 404);
      return json(request, { ok: true, ...row });
    }

    /* ---------- 充值订单：列表（支付宝 + PayPal 当前订单汇总） ---------- */
    if (url.pathname === "/admin/orders" && request.method === "GET") {
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const orders = await listAdminPayOrders(env);
      const pending = orders.filter((o) => o.status !== "granted").length;
      return json(request, { ok: true, total: orders.length, pending, orders });
    }

    /* ---------- 充值订单：支付宝订单查询并核销（复用用户侧同一套幂等核销） ---------- */
    if (url.pathname === "/admin/orders/settle" && request.method === "POST") {
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      let body = {};
      try { body = await request.json(); } catch { body = {}; }
      const login = String(body.login || "").trim().toLowerCase();
      if (!login) return json(request, { error: "缺少用户邮箱" }, 400);
      let r;
      try {
        r = await paySettle(env, login);
      } catch (err) {
        return json(request, { ok: false, error: (err && err.message) || "核销失败，账号可能不存在" }, 400);
      }
      if (r.error) return json(request, { ok: false, error: r.error, busy: !!r.busy }, 502);
      /* 核销到账后给下单键补标记，管理列表即可区分「待核销 / 已到账」 */
      if (Number(r.added) > 0) {
        const orderKey = `pay:order:${login}`;
        const rec = await kvGetJSON(env, orderKey, null, true);
        if (rec) {
          await kvPutJSON(env, orderKey, {
            ...rec,
            status: "granted",
            grantedAt: new Date().toISOString(),
            grantedPoints: Number(r.added) || 0,
          });
        }
      }
      return json(request, { ok: true, added: Number(r.added) || 0, busy: !!r.busy, balance: r.balance ?? null });
    }

    /* ---------- 充值订单：PayPal 查单并 capture 入账（与用户点「我已付款」走同一路径） ---------- */
    if (url.pathname === "/admin/orders/paypal-sync" && request.method === "POST") {
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      let body = {};
      try { body = await request.json(); } catch { body = {}; }
      const login = String(body.login || "").trim().toLowerCase();
      if (!login) return json(request, { error: "缺少用户邮箱" }, 400);
      try {
        const out = await paypalCaptureForAccount(env, { login });
        if (!out.ok) return json(request, { ok: false, error: out.error || "PayPal 查单失败" }, 400);
        return json(request, { ok: true, ...out });
      } catch (err) {
        if (err instanceof BillingRequestError) {
          return json(request, { ok: false, error: "这笔 PayPal 交易已绑定其它账号，请核对后用交易号手动确认" }, 409);
        }
        console.error("[admin] paypal-sync error:", err && err.message ? err.message : err);
        return json(request, { ok: false, error: "PayPal 入账失败，请稍后重试或用交易号手动确认" }, 502);
      }
    }

    /* ---------- 钱包：管理员手动调整积分 ----------
       用途：支付宝侧退款后把站内积分扣回（负数），或事故补偿（正数）。
       扣减时最多扣到 0，绝不让余额变成负数——否则用户下次充值会被"吃掉"。 */
    if (url.pathname === "/admin/paypal/confirm" && request.method === "POST") {
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      let body = {};
      try { body = await request.json(); } catch { body = {}; }
      const sid = String(body.login || "").trim().toLowerCase();
      const points = Number(body.points) || 0;
      const txn = String(body.txn || "").trim().slice(0, 64);
      if (!sid) return json(request, { error: "login required" }, 400);
      if (!PAY_TIER_POINTS.includes(points)) return json(request, { error: "bad points" }, 400);
      if (!txn) return json(request, { error: "txn required" }, 400);
      const r = await paypalGrant(env, sid, points, txn, `PayPal 充值 ${points} 积分`);
      await env.PROFILES.delete(`pay:pp:order:${sid}`);
      return json(request, { ok: true, dup: r.dup, balance: r.wallet.balance });
    }

    if (url.pathname === "/admin/wallet/adjust" && request.method === "POST") {
      const gate = await requireAdmin(request, env);
      if (gate.error) return gate.error;
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }

      const login = String(body.login || "").trim().toLowerCase();
      const raw = Math.trunc(Number(body.amount));
      const note = String(body.note || "").trim().slice(0, 60);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login)) {
        return json(request, { error: "请填写用户邮箱（登录账号）" }, 400);
      }
      if (!Number.isFinite(raw) || raw === 0 || Math.abs(raw) > 100000) {
        return json(request, { error: "积分变动需为 ±1 至 ±100000 的整数" }, 400);
      }

      const currentEmail = await resolveCurrentEmail(env, login);
      const account = currentEmail ? await kvGetJSON(env, `user:${currentEmail}`, null, true) : null;
      if (!account) return json(request, { error: "没找到这个账号，检查邮箱是否输错" }, 404);

      const before = await walletSnapshot(env, currentEmail);
      /* 负数只能扣掉现有余额，余额不会被扣成负值 */
      const delta = raw < 0 ? -Math.min(-raw, before.balance) : raw;
      if (delta === 0) {
        return json(request, { ok: false, error: `该账号余额为 0，没有可扣回的积分`, balance: 0 }, 409);
      }
      const operator = (gate.identity && (gate.identity.login || (gate.identity.user && gate.identity.user.email))) || "admin";
      const next = await addPoints(env, currentEmail, delta, {
        type: raw < 0 ? "refund" : "grant",
        note: note || (raw < 0 ? "管理员扣回积分" : "管理员补偿积分"),
        ref: `admin:${operator}`,
      }, { clamp: true });
      return json(request, {
        ok: true,
        balance: next.balance,
        before: before.balance,
        applied: delta,
        requested: raw,
        clamped: delta !== raw,
      });
    }

    /* ---------- 兑换码：用户兑换（登录） ---------- */
    if (url.pathname === "/redeem" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const code = String(body.code || "").trim().toUpperCase().replace(/\s+/g, "");
      if (!code) return json(request, { error: "请输入兑换码" }, 400);
      if (!REDEEM_CODE_RE.test(code)) return json(request, { error: "兑换码格式不对，应形如 SHUB-XXXX-XXXX" }, 400);
      /* 防止脚本猜码：同一账号 15 分钟内最多试 20 次 */
      const redeemRl = await rateLimitHit(`redeem:try:${sid}`, 900);
      if (redeemRl > 20) return json(request, { error: "尝试次数过多，请 15 分钟后再试" }, 429);

      const legacyCode = await kvGetJSON(env, redeemKey(code), null, true);
      try {
        const result = await billingFor(env, sid, "redeem", { code, legacyCode });
        return json(request, {
          ok: true,
          points: result.points,
          balance: result.wallet.balance,
          message: `兑换成功，+${result.points} 积分已到账`,
        });
      } catch (error) {
        if (error instanceof BillingRequestError && error.code === "REDEEM_NOT_FOUND") {
          return json(request, { error: "兑换码不存在，请检查是否输错" }, 404);
        }
        if (error instanceof BillingRequestError && error.code === "REDEEM_USED") {
          return json(request, { error: "这个兑换码已经被使用过", used: true }, 409);
        }
        throw error;
      }
    }

    /* ---------- 充值：读套餐（价格来自支付宝侧，前端不硬写） ---------- */
    if (url.pathname === "/pay/plans" && request.method === "GET") {
      const ppPlans = paypalPlanList(env);
      if (!payApiKey(env)) {
        if (ppPlans.length) return json(request, { ok: true, capability: "ENABLED", plans: [], paypal: ppPlans, reason: "" });
        return json(request, { ok: false, error: "充值通道暂时不可用，请稍后重试或使用兑换码" }, 503);
      }
      const p = await payPlans(env);
      if (!p.ok) {
        if (ppPlans.length) return json(request, { ok: true, capability: "ENABLED", plans: [], paypal: ppPlans, reason: p.error });
        return json(request, { ok: false, error: p.error }, 502);
      }
      return json(request, { ok: true, capability: p.capability, plans: p.plans, paypal: ppPlans, reason: p.reason });
    }

    /* ---------- 充值：创建购买入口 ---------- */
    if (url.pathname === "/pay/order" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);

      let body = {};
      try {
        body = await request.json();
      } catch {
        return json(request, { error: "invalid json" }, 400);
      }
      const points = Number(body.points) || 0;
      if (!PAY_TIER_POINTS.includes(points)) return json(request, { error: "这个档位不存在" }, 400);
      const provider = String(body.provider || "alipay").toLowerCase();

      if (provider === "paypal") {
        if (!paypalConfigured(env)) return json(request, { error: "PayPal 充值暂未开放，请稍后再试" }, 503);
        const pp = await createPaypalOrder(env, identity, points);
        if (!pp.ok) return json(request, { error: pp.error || "PayPal 下单失败，请稍后再试" }, 502);
        return json(request, {
          ok: true,
          provider: "paypal",
          orderId: pp.id,
          url: pp.url,
          price: pp.price,
          currency: "USD",
          points: pp.points,
        });
      }

      if (!payApiKey(env)) return json(request, { error: "充值通道暂时不可用，请稍后重试或使用兑换码" }, 503);

      const p = await payPlans(env);
      if (!p.ok) return json(request, { error: p.error }, 502);
      const target = p.plans.find((x) => x.points === points);
      if (!target) {
        return json(request, { error: "这个档位还没在支付宝配好，请稍后再试或先用兑换码" }, 400);
      }

      /* user_id 取服务端登录身份（邮箱），不接受前端指定；重试沿用同一 business key */
      const payload = {
        user_id: identity.login,
        idempotency_key: `ord-${identity.login}-${points}-${Date.now().toString(36)}-${newId()}`,
        sku_id: target.sku,
        callback_url: `${paySiteOrigin(env)}/wallet/?paid=1`,
      };

      const upstream = await opcpayFetch(env, "/purchase", payload);
      if (!upstream.ok) return json(request, { error: upstream.error }, 502);

      const rec = upstream.data || {};
      if (rec.status !== "READY" || !rec.purchase_url) {
        return json(
          request,
          {
            error: rec.message || "支付入口创建失败，请稍后再试",
            reason: rec.reason_code || rec.status || "",
          },
          502,
        );
      }
      /* 购买入口只是入口，不代表已付款；到账必须以核销结果为准 */
      /* 记下这笔下单，事后可拿编号去 /transactions/query 核对到底付没付 */
      await kvPutJSON(env, `pay:order:${identity.login}`, {
        idem: payload.idempotency_key,
        sku: target.sku,
        points: target.points,
        price: target.price,
        at: new Date().toISOString(),
        expire: rec.expire_time || "",
      });
      return json(request, {
        ok: true,
        url: rec.purchase_url,
        qr: rec.purchase_qr_code || "",
        expire: rec.expire_time || "",
        price: target.price,
      });
    }

    /* ---------- 充值：核销并交付 ---------- */
    if (url.pathname === "/pay/sync" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!payApiKey(env)) {
        const identity0 = await getIdentity(request, env);
        if (!identity0) return json(request, { error: "请先登录" }, 401);
        const snap0 = await walletSnapshot(env, identity0.login);
        const pp = await paypalStatus(env, identity0.login);
        return json(request, { ok: true, busy: pp.status === "pending", added: 0, balance: snap0.balance, capability: "ENABLED", paypal: pp });
      }
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;

      const lockKey = `pay:lock:${sid}`;
      if (await env.PROFILES.get(lockKey)) {
        const snap = await walletSnapshot(env, sid);
        return json(request, { ok: true, busy: true, added: 0, balance: snap.balance });
      }
      await env.PROFILES.put(lockKey, "1", { expirationTtl: 60 });
      try {
        const r = await paySettle(env, sid);
        if (r.error) {
          const snap = await walletSnapshot(env, sid);
          return json(request, { ok: false, error: r.error, balance: snap.balance }, 502);
        }
        const snap = await walletSnapshot(env, sid);
        return json(request, {
          ok: true,
          busy: !!r.busy,
          added: r.added || 0,
          balance: snap.balance,
          capability: r.capability || "",
        });
      } finally {
        await env.PROFILES.delete(lockKey);
      }
    }

    /* ---------- PayPal：我已付款（登记待确认）+ 查询状态 ---------- */
    /* PayPal Webhook：自动到账（验签后用 capture id 入账，幂等） */
    if (url.pathname === "/pay/paypal/webhook" && request.method === "POST") {
      if (!env.PROFILES) return new Response("storage not configured", { status: 500 });
      const rawBody = await request.text();
      const v = await paypalVerifyWebhook(env, request.headers, rawBody);
      if (!v.ok) {
        /* 验签失败直接拒绝，绝不入账；返回 400 让 PayPal 知道没收到 */
        return new Response(JSON.stringify({ ok: false, error: v.reason }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      const out = await paypalHandleEvent(env, v.event).catch(() => ({ ok: false, handled: false }));
      return new Response(JSON.stringify(out), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.pathname === "/pay/paypal/claim" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      let body = {};
      try { body = await request.json(); } catch { body = {}; }
      const points = Number(body.points) || 0;
      const txn = String(body.txn || "").trim().slice(0, 64);
      if (!ppPointsFor(points)) return json(request, { error: "这个档位不存在" }, 400);
      if (txn && (await kvGetJSON(env, `pay:pp:granted:${txn}`, null, true))) {
        const snap = await walletSnapshot(env, sid);
        return json(request, { ok: true, already: true, balance: snap.balance });
      }
      await kvPutJSON(env, `pay:pp:order:${sid}`, {
        at: new Date().toISOString(),
        points,
        price: PAYPAL_USD[points] || 0,
        currency: "USD",
        txn,
        status: "pending",
      }, { expirationTtl: 60 * 60 * 24 * 14 });
      return json(request, { ok: true, status: "pending", message: "已记录，站长确认付款后积分自动到账" });
    }

    /* 用户付款返回 / 点「我已付款」/ 页面轮询：服务端向 PayPal 查单并 capture 入账 */
    if (url.pathname === "/pay/paypal/capture" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      try {
        const out = await paypalCaptureForAccount(env, identity);
        if (!out.ok) return json(request, { ok: false, error: out.error || "PayPal 查单失败" }, 400);
        return json(request, { ok: true, ...out });
      } catch (err) {
        if (err instanceof BillingRequestError) {
          return json(request, { ok: false, error: "这笔 PayPal 交易已绑定其它账号，请联系站长处理" }, 409);
        }
        console.error("[paypal] capture endpoint error:", err && err.message ? err.message : err);
        return json(request, { ok: false, error: "PayPal 入账失败，请稍后重试或联系站长" }, 502);
      }
    }

    if (url.pathname === "/pay/paypal/status" && request.method === "GET") {
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { ok: false, error: "请先登录" }, 401);
      const st = await paypalStatus(env, identity.login);
      return json(request, { ok: true, ...st });
    }

    /* ---------- 充值：用户主动点「我已付款」 ----------
       比 /pay/sync 多说一句实话：先看支付宝侧到底有没有这笔钱。
         - 有余额 → 直接核销入账；
         - 没余额 → 拿上一笔下单编号去 /transactions/query 看是 PENDING 还是 PAID，
           让前端能区分「你还没付成功」和「付了、权益还在同步」，
           而不是永远只回一句「未到账」。 */
    if (url.pathname === "/pay/check" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!payApiKey(env)) return json(request, { error: "充值通道暂时不可用，请稍后重试或使用兑换码" }, 503);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;

      const acc = await opcpayFetch(env, "/access", { user_id: sid, amount: 1 });
      if (!acc.ok) return json(request, { ok: false, error: acc.error }, 502);
      const d = acc.data || {};
      const remaining = Math.max(0, Math.floor(Number(d.remaining) || 0));
      const capability = String(d.capability_status || "");

      if (remaining > 0) {
        const lockKey = `pay:lock:${sid}`;
        if (await env.PROFILES.get(lockKey)) {
          const snap = await walletSnapshot(env, sid);
          return json(request, { ok: true, busy: true, added: 0, remaining, capability, balance: snap.balance });
        }
        await env.PROFILES.put(lockKey, "1", { expirationTtl: 60 });
        try {
          const r = await paySettle(env, sid);
          const snap = await walletSnapshot(env, sid);
          if (r.error) return json(request, { ok: false, error: r.error, remaining, balance: snap.balance }, 502);
          return json(request, {
            ok: true,
            added: Number(r.added) || 0,
            busy: !!r.busy,
            remaining,
            capability,
            balance: snap.balance,
          });
        } finally {
          await env.PROFILES.delete(lockKey);
        }
      }

      /* 支付宝侧没有余额：查这笔订单的真实支付状态 */
      const order = await kvGetJSON(env, `pay:order:${sid}`, null, true);
      let payStatus = "";
      let checkedAt = "";
      if (order && order.idem) {
        const q = await opcpayFetch(env, "/transactions/query", { user_id: sid, idempotency_key: order.idem });
        if (q.ok) {
          payStatus = String(q.data.status || "");
          checkedAt = String(q.data.checked_at || "");
        }
      }
      const snap = await walletSnapshot(env, sid);
      return json(request, {
        ok: true,
        added: 0,
        remaining: 0,
        capability,
        balance: snap.balance,
        payStatus,
        checkedAt,
        orderAt: order ? order.at : "",
        orderPoints: order ? order.points : 0,
      });
    }

    /* ---------- 活动：列表（公开） ----------
       状态不落库：published 的活动按当前时间算 upcoming / ongoing / ended，
       这样不需要定时任务，也不会出现「cron 没跑状态就不对」。 */
    if (url.pathname === "/events" && request.method === "GET") {
      const all = (await kvGetJSON(env, EVENTS_KEY, [])) || [];
      const now = Date.now();
      const state = String(url.searchParams.get("state") || "all");
      const type = String(url.searchParams.get("type") || "all");
      const cat = String(url.searchParams.get("category") || "");
      const q = String(url.searchParams.get("q") || "").trim().toLowerCase();
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 24));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);

      let items = all.filter((e) => e && e.status === "published");
      if (state !== "all") items = items.filter((e) => eventState(e, now) === state);
      if (type !== "all") items = items.filter((e) => e.ownerType === type);
      if (cat) items = items.filter((e) => e.category === cat);
      if (q) {
        items = items.filter((e) =>
          `${e.title || ""} ${e.summary || ""} ${(e.tags || []).join(" ")} ${e.ownerName || ""}`
            .toLowerCase()
            .includes(q),
        );
      }

      const rank = (e) => {
        const s = eventState(e, now);
        return s === "ongoing" ? 0 : s === "upcoming" ? 1 : 2;
      };
      items.sort(
        (a, b) =>
          (b.featured ? 1 : 0) - (a.featured ? 1 : 0) ||
          rank(a) - rank(b) ||
          (rank(a) === 2
            ? (Date.parse(b.endAt) || 0) - (Date.parse(a.endAt) || 0)
            : (Date.parse(a.startAt) || 0) - (Date.parse(b.startAt) || 0)),
      );

      const total = items.length;
      const page = items.slice(offset, offset + limit).map((e) => ({
        ...eventIndexEntry(e),
        state: eventState(e, now),
        signupOpen: eventSignupOpen(e, now),
      }));
      return json(request, { ok: true, total, limit, offset, events: page });
    }

    /* ---------- 活动：我创办的 / 我报名的（登录） ---------- */
    if (url.pathname === "/events/mine" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      const uid = identityUid(identity);
      const all = ((await kvGetJSON(env, EVENTS_KEY, [])) || []).slice(0, 120);
      const now = Date.now();
      /* 归属判断兼容历史写法；有 UID 的账号优先按 UID 解析，旧数据才回退 ownerHandle。 */
      const self = uid ? null : await kvGetJSON(env, `user:${sid}`, null, true);
      const myHandle = (self && self.handle) || identity.user.handle || handleFromEmail(sid);
      const ownedEvents = [];
      for (const e of all) {
        if (!e) continue;
        const mineOwner = uid
          ? await recordOwnedBy(env, e, identity, ["ownerUid"], ["owner", "ownerHandle"])
          : (e.owner === sid || (e.ownerHandle && e.ownerHandle === myHandle));
        if (mineOwner) ownedEvents.push(e);
      }
      const created = ownedEvents
        .map((e) => ({ ...eventIndexEntry(e), state: eventState(e, now), signupOpen: eventSignupOpen(e, now) }));

      /* 并行读报名表：串行 60 次会逼近体验版 3 秒超时 */
      const raws = await kvGetMany(env, all.map((e) => eventRegsKey(e.id)));
      const joined = [];
      for (let i = 0; i < raws.length; i++) {
        let regs = [];
        try { regs = raws[i] ? JSON.parse(raws[i]) : []; } catch { continue; }
        if (!Array.isArray(regs)) continue;
        let mine = null;
        for (const r of regs) {
          if (!r || r.status === "cancelled") continue;
          const isMine = r.userUid
            ? String(r.userUid).toLowerCase() === uid
            : await ownerMatches(env, r.sid, identity);
          if (isMine) { mine = r; break; }
        }
        if (!mine) continue;
        const e = all[i];
        joined.push({
          event: { ...eventIndexEntry(e), state: eventState(e, now) },
          reg: { id: mine.id, status: mine.status, at: mine.at },
        });
      }
      return json(request, { ok: true, created, joined });
    }

    /* ---------- 活动：创建（登录；管理员创建即官方直发） ---------- */
    if (url.pathname === "/events" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const err = eventInputError(body);
      if (err) return json(request, { error: err }, 400);

      const all = (await kvGetJSON(env, EVENTS_KEY, [])) || [];
      if (all.length >= EVENTS_MAX) return json(request, { error: "活动数量已达上限，请稍后再试" }, 400);

      const sid = identity.login;
      const admin = isAdminLogin(env, sid);
      const u = await kvGetJSON(env, `user:${sid}`, null, true);
      const handle = (u && u.handle) || identity.user.handle || handleFromEmail(sid);
      const name = (u && u.displayName) || identity.user.displayName || handle;
      const id = newId();
      const nowIso = new Date().toISOString();
      const days = Number(body.durationDays);
      const submit = !!body.submit;
      const cap = Number(body.capacity);
      const fee = admin ? 0 : EVENT_DURATIONS[days];
      const startMs = Date.now();
      const endMs = startMs + days * 24 * 3600 * 1000;

      /* 直接提交审核就先确认余额：避免「活动建好了、扣分失败」留下半成品。
         草稿不收费，提交审核时再扣（见 submit 分支）。
         权益卡：活动发布卡抵 1000。更长档位补差额。 */
      let cardItemKey = "";
      let cardValue = 0;
      if (body.cardId && fee > 0 && submit) {
        const inv0 = await rewardInventoryRead(env, sid);
        const c0 = inv0.cards.find((c) => c && c.id === body.cardId && !c.used && c.item === "event");
        if (!c0) return json(request, { error: "这张活动发布卡不可用（已使用或不存在）" }, 400);
        cardItemKey = c0.item;
        cardValue = REWARD_ITEMS.event.cost;
      }
      const useLaunchCard = cardItemKey !== "";
      if (fee > 0 && submit) {
        const snap = await walletSnapshot(env, sid);
        const due = useLaunchCard ? Math.max(0, fee - cardValue) : fee;
        if (snap.balance < due) {
          return json(request, {
            error: `积分不够：${days} 天的活动需要 ${fee} 积分${useLaunchCard ? `（已用权益卡抵 ${cardValue}）` : ""}，当前 ${snap.balance}`,
            balance: snap.balance,
            need: due,
          }, 402);
        }
        if (useLaunchCard && !(await claimRewardCardOnce(env, identity, body.cardId))) {
          return json(request, { error: "这张活动发布卡已被使用，请刷新后重试" }, 400);
        }
      }

      const ev = {
        id,
        slug: eventSlug(body.title, id),
        title: String(body.title).trim(),
        summary: String(body.summary || "").trim(),
        description: String(body.description || "").trim(),
        cover: String(body.cover || "").trim().slice(0, 500),
        category: String(body.category || "other"),
        tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 6) : [],
        ownerType: admin ? "official" : "user",
        owner: sid,
        ownerUid: identityUid(identity),
        ownerHandle: handle,
        ownerName: name,
        durationDays: days,
        price: fee,
        paidPoints: 0,
        paidCash: 0,
        payRef: "",
        startAt: new Date(startMs).toISOString(),
        endAt: new Date(endMs).toISOString(),
        signupDeadline: new Date(endMs).toISOString(),
        audience: String(body.audience || "").trim().slice(0, 120),
        eligibility: {
          requireEmailVerified: true,
          requireProduct: !!(body.eligibility && body.eligibility.requireProduct),
          customText: String((body.eligibility && body.eligibility.customText) || "").trim().slice(0, 200),
        },
        capacity: Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0,
        registrationMode: String(body.registrationMode || "open"),
        formFields: cleanFormFields(body.formFields),
        status: admin ? "published" : submit ? "pending" : "draft",
        reviewStatus: admin ? "approved" : submit ? "pending" : "none",
        reviewReason: "",
        reviewedBy: "",
        reviewedAt: "",
        featured: admin && !!body.featured,
        location: String(body.location || "").trim().slice(0, 120),
        contactEmail: String(body.contactEmail || "").trim().slice(0, 160),
        result: null,
        used: 0,
        regCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await kvPutJSON(env, eventKey(id), ev);
      await kvPutJSON(env, EVENTS_KEY, [eventIndexEntry(ev), ...(Array.isArray(all) ? all : [])]);

      if (fee > 0 && submit) {
        let paid = fee;
        if (useLaunchCard) {
          const inv = await rewardInventoryRead(env, sid);
          const card = inv.cards.find((c) => c && c.id === body.cardId && c.item === cardItemKey && !c.used);
          if (!card) return json(request, { error: "这张权益卡不可用（已使用或不存在）" }, 400);
          card.used = true;
          card.usedAt = new Date().toISOString();
          card.note = `发起活动 · ${ev.title}`;
          inv.history = [{ id: card.id, item: card.item, at: card.usedAt, note: card.note, kind: "use" }, ...(Array.isArray(inv.history) ? inv.history : [])].slice(0, REWARD_INVENTORY_HISTORY);
          await rewardInventoryWrite(env, sid, inv);
          paid = Math.max(0, fee - cardValue);
        }
        // 事件已写入后在此扣费；卡在扣费同时标记
        const wallet = paid > 0
          ? await addPoints(env, sid, -paid, {
              type: "event",
              note: `发起活动 · ${ev.title}（${days} 天）${useLaunchCard ? ` · 活动发布卡抵 ${REWARD_ITEMS.event.cost}` : ""}`,
              ref: id,
            }, { opId: `event-charge:${id}` })
          : await walletSnapshot(env, sid);
        ev.paidPoints = fee;
        /* 记录真实现金支出：权益卡抵掉的部分不能在被驳回时折成积分退还 */
        ev.paidCash = paid;
        ev.payRef = newId();
        await kvPutJSON(env, eventKey(id), ev);
        return json(request, { ok: true, id, slug: ev.slug, status: ev.status, price: fee, paid, usedCard: useLaunchCard || undefined, balance: wallet.balance });
      }
      return json(request, { ok: true, id, slug: ev.slug, status: ev.status, price: fee });
    }

    /* ---------- 活动：详情（公开；未发布只有主办方/管理员能看） ---------- */
    const evDetail = url.pathname.match(/^\/events\/([A-Za-z0-9_-]{3,80})$/);
    if (evDetail && request.method === "GET") {
      const ev = await findEvent(env, evDetail[1]);
      if (!ev) return json(request, { error: "活动不存在或已删除" }, 404);
      const identity = await getIdentity(request, env);
      const sid = identity ? identity.login : "";
      const admin = !!sid && isAdminLogin(env, sid);
      const canManage = !!sid && ((await isEventOwner(env, ev, identity)) || admin);
      if (ev.status !== "published" && !canManage) return json(request, { error: "活动不存在或尚未发布" }, 404);

      const now = Date.now();
      const regs = (await kvGetJSON(env, eventRegsKey(ev.id), [])) || [];
      let mine = null;
      for (const r of regs) {
        if (!r || r.status === "cancelled") continue;
        const isMine = r.userUid
          ? String(r.userUid).toLowerCase() === identityUid(identity)
          : await ownerMatches(env, r.sid, identity);
        if (isMine) { mine = r; break; }
      }
      const { owner, ownerUid: _ownerUid, ...pub } = ev;
      return json(request, {
        ok: true,
        event: {
          ...pub,
          state: eventState(ev, now),
          signupOpen: eventSignupOpen(ev, now),
          approvedCount: regs.filter((r) => r.status === "approved" || r.status === "won").length,
          pendingCount: canManage ? regs.filter((r) => r.status === "pending").length : undefined,
        },
        canManage,
        authenticated: !!identity,
        myRegistration: mine
          ? { id: mine.id, status: mine.status, at: mine.at, note: mine.note || "" }
          : null,
      });
    }

    /* ---------- 活动：编辑 / 提交审核 / 下架 / 恢复 / 删除 ---------- */
    const evAction = url.pathname.match(/^\/events\/([^/]+)\/(edit|submit|offline|restore|delete)$/);
    if (evAction && request.method === "POST") {
      const ev = await findEvent(env, evAction[1]);
      if (!ev) return json(request, { error: "活动不存在或已删除" }, 404);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      const admin = isAdminLogin(env, sid);
      if (!(await isEventOwner(env, ev, identity)) && !admin) return json(request, { error: "只能管理自己创办的活动" }, 403);

      let body = {};
      try { body = await request.json(); } catch { body = {}; }
      const action = evAction[2];
      const nowIso = new Date().toISOString();

      if (action === "edit") {
        /* 审核中禁止修改：否则可以先按 7 天低价提交，审核通过前改成 60 天活动绕过补差价；
           也避免审核的是旧内容、发布的是改过的内容（审核绕过）。 */
        if (ev.status === "pending") {
          return json(request, { error: "活动正在审核中，审核结果出来后再修改" }, 400);
        }
        /* 已发布/已下架后锁定「会改变已报名者预期」的四项：时间、报名截止、名额、报名方式；
           标题/正文/封面/表单字段仍然可改 —— 发起人需要能修错别字、补说明、
           给后续报名者加一个字段，而不是只能下架重建。 */
        const locked = ev.status !== "draft" && ev.status !== "rejected";
        const merged = { ...ev, ...body };
        const err = eventInputError(merged);
        if (err) return json(request, { error: err }, 400);
        const cap = Number(merged.capacity);
        const patch = {
          updatedAt: nowIso,
          title: String(merged.title).trim(),
          summary: String(merged.summary || "").trim().slice(0, 120),
          description: String(merged.description || "").slice(0, 8000),
          cover: String(merged.cover || "").trim().slice(0, 500),
          location: String(merged.location || "").trim().slice(0, 120),
          contactEmail: String(merged.contactEmail || "").trim().slice(0, 160),
          audience: String(merged.audience || "").trim().slice(0, 120),
          formFields: cleanFormFields(merged.formFields),
          eligibility: {
            requireEmailVerified: true,
            requireProduct: !!(merged.eligibility && merged.eligibility.requireProduct),
            customText: String((merged.eligibility && merged.eligibility.customText) || "").trim().slice(0, 200),
          },
        };
        if (!locked) {
          patch.category = String(merged.category || "other");
          patch.tags = Array.isArray(merged.tags) ? merged.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 6) : [];
          patch.durationDays = Number(merged.durationDays) || ev.durationDays;
          patch.price = admin ? 0 : (EVENT_DURATIONS[patch.durationDays] ?? ev.price ?? 0);
          patch.capacity = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0;
          patch.registrationMode = String(merged.registrationMode || "open");
        } else if (ev.ownerType === "official" && admin && body.featured != null) {
          patch.featured = !!body.featured;
        }
        const next = { ...ev, ...patch };
        await kvPutJSON(env, eventKey(ev.id), next);
        await eventIndexUpdate(env, ev.id, eventIndexEntry(next));
        return json(request, { ok: true, event: next, message: "已保存" });
      }

      if (action === "submit") {
        if (ev.status !== "draft" && ev.status !== "rejected") {
          return json(request, { error: "只有草稿或被驳回的活动需要提交审核" }, 400);
        }
        /* 草稿免费，提交审核才收钱；重复提交（驳回后）不再收第二次 */
        const ownerIsAdmin = isAdminLogin(env, ev.owner);
        const days = Number(ev.durationDays) || 7;
        const fee = ownerIsAdmin ? 0 : EVENT_DURATIONS[days] || 0;
        let chargedCash = null;
        if (fee > 0 && !(Number(ev.paidPoints) > 0)) {
          const chargeKey = `event-charge:${ev.id}:${ev.updatedAt || ev.createdAt || ""}`;
          let cardUse = null;
          let cardVal = REWARD_ITEMS.event.cost;
          if (body.cardId) {
            const inv = await rewardInventoryRead(env, ev.owner);
            cardUse = inv.cards.find((c) => c && c.id === body.cardId && !c.used && c.item === "event") || null;
            if (!cardUse) return json(request, { error: "这张活动发布卡不可用（已使用或不存在）" }, 400);
            cardVal = REWARD_ITEMS.event.cost;
            const snap0 = await walletSnapshot(env, ev.ownerUid || ev.owner);
            const due = Math.max(0, fee - cardVal);
            if (snap0.balance < due) {
              return json(request, { error: `积分不够：${days} 天的活动需要 ${fee} 积分（已用权益卡抵 ${cardVal}），当前 ${snap0.balance}`, balance: snap0.balance, need: due }, 402);
            }
            if (!(await claimRewardCardOnce(env, identity, cardUse.id))) {
              return json(request, { error: "这张活动发布卡已被使用，请刷新后重试" }, 400);
            }
            cardUse.used = true;
            cardUse.usedAt = new Date().toISOString();
            cardUse.note = `发起活动 · ${ev.title}`;
            inv.history = [{ id: cardUse.id, item: cardUse.item, at: cardUse.usedAt, note: cardUse.note, kind: "use" }, ...(Array.isArray(inv.history) ? inv.history : [])].slice(0, REWARD_INVENTORY_HISTORY);
            await rewardInventoryWrite(env, ev.owner, inv);
            const remain = Math.max(0, fee - cardVal);
            if (remain > 0) {
              await addPoints(env, ev.ownerUid || ev.owner, -remain, {
                type: "event",
                note: `发起活动 · ${ev.title}（${days} 天 · 活动发布卡抵 ${REWARD_ITEMS.event.cost}）`,
                ref: ev.id,
              }, { opId: chargeKey });
            }
            chargedCash = remain;
          } else {
            const snap = await walletSnapshot(env, ev.ownerUid || ev.owner);
            if (snap.balance < fee) {
              return json(request, { error: `积分不够：${days} 天的活动需要 ${fee} 积分，当前 ${snap.balance}`, balance: snap.balance, need: fee }, 402);
            }
            await addPoints(env, ev.ownerUid || ev.owner, -fee, {
              type: "event",
              note: `发起活动 · ${ev.title}（${days} 天）`,
              ref: ev.id,
            }, { opId: chargeKey });
            chargedCash = fee;
          }
        }
        const next = {
          ...ev,
          paidPoints: fee > 0 ? fee : Number(ev.paidPoints) || 0,
          ...(chargedCash != null ? { paidCash: chargedCash, payRef: newId() } : {}),
          status: "pending",
          reviewStatus: "pending",
          reviewReason: "",
          updatedAt: nowIso,
        };
        await kvPutJSON(env, eventKey(ev.id), next);
        await eventIndexUpdate(env, ev.id, eventIndexEntry(next));
        return json(request, { ok: true, message: "已提交审核，通过后会出现在活动列表" });
      }

      if (action === "offline") {
        if (ev.status !== "published") return json(request, { error: "这个活动当前不是已发布状态" }, 400);
        const next = { ...ev, status: "offline", updatedAt: nowIso };
        await kvPutJSON(env, eventKey(ev.id), next);
        await eventIndexUpdate(env, ev.id, eventIndexEntry(next));
        return json(request, { ok: true, message: "已下架，列表不再展示" });
      }

      if (action === "delete") {
        /* 只允许删除已下架的活动：进行中 / 审核中的活动必须先下架，避免误删。 */
        if (ev.status !== "offline") return json(request, { error: "只有已下架的活动可以删除" }, 400);
        const all = (await kvGetJSON(env, EVENTS_KEY, [])) || [];
        await kvPutJSON(env, EVENTS_KEY, all.filter((e) => e && e.id !== ev.id));
        await env.PROFILES.delete(eventKey(ev.id));
        await env.PROFILES.delete(eventRegsKey(ev.id));
        return json(request, { ok: true, message: "活动已删除" });
      }

      /* restore */
      if (ev.status !== "offline") return json(request, { error: "只有已下架的活动可以恢复" }, 400);
      if (Date.parse(ev.endAt || "") <= Date.now()) return json(request, { error: "活动已结束，无法恢复" }, 400);
      const next = { ...ev, status: "published", updatedAt: nowIso };
      await kvPutJSON(env, eventKey(ev.id), next);
      await eventIndexUpdate(env, ev.id, eventIndexEntry(next));
      return json(request, { ok: true, message: "已恢复展示" });
    }

    /* ---------- 活动：报名 ---------- */
    const evRegister = url.pathname.match(/^\/events\/([^/]+)\/register$/);
    if (evRegister && request.method === "POST") {
      const ev = await findEvent(env, evRegister[1]);
      if (!ev) return json(request, { error: "活动不存在或已删除" }, 404);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      const now = Date.now();
      if (ev.status !== "published") return json(request, { error: "这个活动当前不接受报名" }, 400);
      if (!eventSignupOpen(ev, now)) return json(request, { error: "报名已截止" }, 400);

      const u = await kvGetJSON(env, `user:${sid}`, null, true);
      const handle = (u && u.handle) || identity.user.handle || handleFromEmail(sid);
      const name = (u && u.displayName) || identity.user.displayName || handle;

      /* 邮箱验证是**全局硬性条件**：活动可能被用来收联系方式/作品，
         未验证邮箱的账号无法确认归属，一律挡在报名之外（2026-11-26 起）。 */
      if (!identity.user.emailVerified && !(u && u.emailVerified)) {
        return json(request, { error: "报名前需要先完成邮箱验证", needEmailVerify: true }, 403);
      }

      const elig = ev.eligibility || {};
      const [community, index] = await Promise.all([readCommunity(env), readProductIndex(env)]);
      const ownedMap = new Map();
      for (const p of community) {
        if (p && p.slug && await communityProductOwnedBy(env, p, identity)) {
          ownedMap.set(p.slug, { slug: p.slug, name: p.name });
        }
      }
      for (const p of index) {
        if (p && p.slug && await productOwnedBy(env, p, identity)) {
          ownedMap.set(p.slug, { slug: p.slug, name: p.name });
        }
      }
      const allOwned = [...ownedMap.values()];
      if (elig.requireProduct && allOwned.length === 0) {
        return json(request, { error: "参加这个活动需要先上传一个产品" }, 403);
      }
      const ownedProducts = allOwned.slice(0, 3);

      let body = {};
      try { body = await request.json(); } catch { body = {}; }

      /* 按发起者配置的表单逐项校验：必填为空直接拦，URL 缺协议自动补 https */
      const fields = Array.isArray(ev.formFields) ? ev.formFields : [];
      const rawAnswers = body.answers && typeof body.answers === "object" ? body.answers : {};
      const answers = {};
      const answerMeta = {};
      for (const f of fields) {
        let v = String(rawAnswers[f.key] == null ? "" : rawAnswers[f.key]).trim().slice(0, 2000);
        if (f.type === "product") {
          /* 只接受「自己名下、已提交」的产品 slug：不让任何人拿别人的作品报名 */
          const hit = v ? allOwned.find((p) => p.slug === v) : null;
          if (v && !hit) return json(request, { error: "请从你已提交的产品里选择" }, 400);
          if (f.required && !hit) return json(request, { error: `请选择「${f.label}」` }, 400);
          if (hit) {
            answerMeta[f.key] = { slug: hit.slug, name: hit.name };
            v = hit.name;
          }
        }
        if (v && f.type === "url" && !/^https?:\/\//i.test(v)) v = `https://${v.replace(/^\/+/, "")}`;
        if (v && f.type === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) {
          return json(request, { error: `「${f.label}」不是有效邮箱` }, 400);
        }
        if (v && f.type === "number" && !Number.isFinite(Number(v))) {
          return json(request, { error: `「${f.label}」需要填数字` }, 400);
        }
        if (f.required && !v) return json(request, { error: `请填写「${f.label}」` }, 400);
        if (v) answers[f.key] = v;
      }
      /* 老前端只传 note：当成「报名原因」存下来，详情页仍然能显示 */
      const note = String(body.note || "").trim().slice(0, 500);

      const regs = (await kvGetJSON(env, eventRegsKey(ev.id), [])) || [];
      let dup = null;
      for (const r of regs) {
        if (!r || r.status === "cancelled") continue;
        const isMine = r.userUid
          ? String(r.userUid).toLowerCase() === identityUid(identity)
          : await ownerMatches(env, r.sid, identity);
        if (isMine) { dup = r; break; }
      }
      if (dup) return json(request, { error: "你已经报名过这个活动", status: dup.status }, 409);

      const approved = regs.filter((r) => r.status === "approved" || r.status === "won").length;
      if (ev.capacity > 0 && approved >= ev.capacity) return json(request, { error: "名额已满" }, 400);

      const entry = {
        id: newId(),
        sid,
        userUid: identityUid(identity),
        handle,
        name,
        email: identity.user.email || "",
        emailVerified: true,
        avatar: avatarUrl(imgBase, handle, u && u.avatar, u && u.hasAvatar),
        bio: (u && u.bio) || "",
        website: (u && u.website) || "",
        products: ownedProducts,
        note,
        answers,
        answerMeta,
        status: ev.registrationMode === "approval" ? "pending" : "approved",
        at: new Date(now).toISOString(),
        reviewedBy: "",
        reviewedAt: "",
      };
      const next = [...regs, entry];
      await kvPutJSON(env, eventRegsKey(ev.id), next);
      const used = next.filter((r) => r.status === "approved" || r.status === "won").length;
      await eventIndexUpdate(env, ev.id, { used, regCount: next.filter((r) => r.status !== "cancelled").length });
      return json(request, { ok: true, status: entry.status, id: entry.id, message: entry.status === "pending" ? "已提交，等待主办方确认" : "报名成功" });
    }

    /* ---------- 活动：取消报名 ---------- */
    const evCancel = url.pathname.match(/^\/events\/([^/]+)\/cancel$/);
    if (evCancel && request.method === "POST") {
      const ev = await findEvent(env, evCancel[1]);
      if (!ev) return json(request, { error: "活动不存在或已删除" }, 404);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      const regs = (await kvGetJSON(env, eventRegsKey(ev.id), [])) || [];
      let idx = -1;
      for (let i = 0; i < regs.length; i++) {
        const r = regs[i];
        if (!r || r.status === "cancelled") continue;
        const isMine = r.userUid
          ? String(r.userUid).toLowerCase() === identityUid(identity)
          : await ownerMatches(env, r.sid, identity);
        if (isMine) { idx = i; break; }
      }
      if (idx < 0) return json(request, { error: "你没有报名这个活动" }, 404);
      const next = regs.map((r, i) => (i === idx ? { ...r, status: "cancelled", reviewedAt: new Date().toISOString() } : r));
      await kvPutJSON(env, eventRegsKey(ev.id), next);
      const used = next.filter((r) => r.status === "approved" || r.status === "won").length;
      await eventIndexUpdate(env, ev.id, { used, regCount: next.filter((r) => r.status !== "cancelled").length });
      return json(request, { ok: true, message: "已取消报名，名额已释放" });
    }

    /* ---------- 活动：报名名单（主办方 / 管理员） ---------- */
    const evRegs = url.pathname.match(/^\/events\/([^/]+)\/registrations$/);
    if (evRegs && request.method === "GET") {
      const ev = await findEvent(env, evRegs[1]);
      if (!ev) return json(request, { error: "活动不存在或已删除" }, 404);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const admin = isAdminLogin(env, identity.login);
      if (!(await isEventOwner(env, ev, identity)) && !admin) return json(request, { error: "只有主办方可以查看报名名单" }, 403);
      const regs = (await kvGetJSON(env, eventRegsKey(ev.id), [])) || [];
      return json(request, {
        ok: true,
        event: { id: ev.id, title: ev.title, slug: ev.slug, capacity: ev.capacity, registrationMode: ev.registrationMode },
        registrations: regs
          .filter((r) => r.status !== "cancelled")
          .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)),
      });
    }

    /* ---------- 活动：审核某条报名（主办方 / 管理员） ---------- */
    const evRegReview = url.pathname.match(/^\/events\/([^/]+)\/registrations\/([^/]+)$/);
    if (evRegReview && request.method === "POST") {
      const ev = await findEvent(env, evRegReview[1]);
      if (!ev) return json(request, { error: "活动不存在或已删除" }, 404);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const admin = isAdminLogin(env, identity.login);
      if (!(await isEventOwner(env, ev, identity)) && !admin) return json(request, { error: "只有主办方可以审核报名" }, 403);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const action = String(body.action || "");
      if (!["approve", "reject"].includes(action)) return json(request, { error: "动作不合法" }, 400);

      const regs = (await kvGetJSON(env, eventRegsKey(ev.id), [])) || [];
      const target = regs.find((r) => r && r.id === evRegReview[2]);
      if (!target) return json(request, { error: "这条报名不存在" }, 404);
      if (action === "approve") {
        const approved = regs.filter((r) => r.status === "approved" || r.status === "won").length;
        if (ev.capacity > 0 && approved >= ev.capacity && target.status !== "approved") {
          return json(request, { error: "名额已满，无法再通过" }, 400);
        }
      }
      const status = action === "approve" ? "approved" : "rejected";
      const next = regs.map((r) =>
        r.id === target.id ? { ...r, status, reviewedBy: identity.login, reviewedAt: new Date().toISOString() } : r,
      );
      await kvPutJSON(env, eventRegsKey(ev.id), next);
      const used = next.filter((r) => r.status === "approved" || r.status === "won").length;
      await eventIndexUpdate(env, ev.id, { used, regCount: next.filter((r) => r.status !== "cancelled").length });
      return json(request, { ok: true, status, message: action === "approve" ? "已通过" : "已拒绝" });
    }

    /* ---------- 活动：发布结果（主办方 / 管理员） ---------- */
    const evResult = url.pathname.match(/^\/events\/([^/]+)\/result$/);
    if (evResult && request.method === "POST") {
      const ev = await findEvent(env, evResult[1]);
      if (!ev) return json(request, { error: "活动不存在或已删除" }, 404);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const admin = isAdminLogin(env, identity.login);
      if (!(await isEventOwner(env, ev, identity)) && !admin) return json(request, { error: "只有主办方可以发布结果" }, 403);
      if (eventState(ev) !== "ended") return json(request, { error: "活动结束后才能发布结果" }, 400);

      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const summary = String(body.summary || "").trim().slice(0, 2000);
      if (!summary) return json(request, { error: "请填写结果说明" }, 400);
      const winnerIds = Array.isArray(body.winners) ? body.winners.map(String).slice(0, 200) : [];

      const regs = (await kvGetJSON(env, eventRegsKey(ev.id), [])) || [];
      const next = regs.map((r) => (winnerIds.includes(r.id) ? { ...r, status: "won" } : r));
      await kvPutJSON(env, eventRegsKey(ev.id), next);
      const winners = next
        .filter((r) => r.status === "won")
        .map((r) => ({ id: r.id, name: r.name, handle: r.handle }));
      const result = { summary, winners, publishedAt: new Date().toISOString() };
      const updated = { ...ev, result, updatedAt: new Date().toISOString() };
      await kvPutJSON(env, eventKey(ev.id), updated);
      return json(request, { ok: true, result, message: "结果已发布" });
    }

    /* ---------- 活动：后台审核队列 ---------- */
    if (url.pathname === "/admin/events" && request.method === "GET") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return auth.error;
      const all = (await kvGetJSON(env, EVENTS_KEY, [])) || [];
      const now = Date.now();
      const events = all
        .filter(Boolean)
        .map((e) => ({ ...eventIndexEntry(e), state: eventState(e, now) }))
        .sort((a, b) => {
          const pa = a.status === "pending" ? 0 : 1;
          const pb = b.status === "pending" ? 0 : 1;
          return pa - pb || (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
        });
      return json(request, {
        ok: true,
        total: events.length,
        pending: events.filter((e) => e.status === "pending").length,
        events,
      });
    }

    const evReview = url.pathname.match(/^\/admin\/events\/([^/]+)\/review$/);
    if (evReview && request.method === "POST") {
      const auth = await requireAdmin(request, env);
      if (auth.error) return auth.error;
      const ev = await findEvent(env, evReview[1]);
      if (!ev) return json(request, { error: "活动不存在或已删除" }, 404);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const action = String(body.action || "");
      if (!["approve", "reject", "offline"].includes(action)) return json(request, { error: "动作不合法" }, 400);
      const nowIso = new Date().toISOString();

      let patch;
      if (action === "approve") {
        /* 审核通过才开始计时：排队越久越不该吃掉用户的付费时长。
           提交时若没扣过（历史数据/管理员代提），这里补扣一次。 */
        const ownerIsAdmin = isAdminLogin(env, ev.owner);
        const days = Number(ev.durationDays) || 7;
        const fee = ownerIsAdmin ? 0 : EVENT_DURATIONS[days] || 0;
        let chargedCash = null;
        if (fee > 0 && !(Number(ev.paidPoints) > 0)) {
          const snap = await walletSnapshot(env, ev.ownerUid || ev.owner);
          if (snap.balance < fee) {
            return json(request, { error: `发起人积分不足：需要 ${fee}，当前 ${snap.balance}`, balance: snap.balance }, 402);
          }
          await addPoints(env, ev.ownerUid || ev.owner, -fee, {
            type: "event",
            note: `发起活动 · ${ev.title}（${days} 天）`,
            ref: ev.id,
          }, { opId: `event-charge:${ev.id}:${ev.updatedAt || ev.createdAt || ""}` });
          chargedCash = fee;
        }
        const startMs = Date.now();
        const endMs = startMs + days * 24 * 3600 * 1000;
        patch = {
          status: "published",
          reviewStatus: "approved",
          reviewReason: "",
          reviewedBy: auth.identity.login,
          reviewedAt: nowIso,
          updatedAt: nowIso,
          paidPoints: fee > 0 ? fee : Number(ev.paidPoints) || 0,
          ...(chargedCash != null ? { paidCash: chargedCash, payRef: newId() } : {}),
          startAt: new Date(startMs).toISOString(),
          endAt: new Date(endMs).toISOString(),
          signupDeadline: new Date(endMs).toISOString(),
        };
      } else if (action === "reject") {
        const reason = String(body.reason || "").trim().slice(0, 300);
        if (!reason) return json(request, { error: "驳回需要填写理由" }, 400);
        /* 驳回只退实际从钱包扣掉的钱；用活动发布卡抵扣的部分不能折成积分 */
        const hasCash = ev.paidCash != null && Number.isFinite(Number(ev.paidCash));
        const refundCash = hasCash ? Math.max(0, Number(ev.paidCash)) : Math.max(0, Number(ev.paidPoints) || 0);
        if (refundCash > 0) {
          await addPoints(env, ev.ownerUid || ev.owner, refundCash, {
            type: "event_refund",
            note: `活动未通过审核，退还积分 · ${ev.title}`,
            ref: ev.id,
          }, { opId: `event-refund:${ev.payRef || ev.id}` });
        }
        patch = { status: "rejected", reviewStatus: "rejected", reviewReason: reason, reviewedBy: auth.identity.login, reviewedAt: nowIso, updatedAt: nowIso, paidPoints: 0, paidCash: 0, payRef: "" };
      } else {
        patch = { status: "offline", updatedAt: nowIso };
      }
      const next = { ...ev, ...patch };
      await kvPutJSON(env, eventKey(ev.id), next);
      await eventIndexUpdate(env, ev.id, eventIndexEntry(next));
      return json(request, { ok: true, status: next.status, message: action === "approve" ? "已通过并发布" : action === "reject" ? "已驳回" : "已下架" });
    }

    /* ---------- 广告位（积分购买） ----------
       赞助栏读这里：/ads/active 公开、带缓存，页面不用登录也能看到；
       位置为左右两栏各 6 格（pos 1 = 最上方），价格按位置分三档。 */
    if (url.pathname === "/ads/active" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { ads: [] });
      const all = (await kvGetJSON(env, ADS_KEY, [])) || [];
      /* 左右两栏各自独立计算占位，各返回 ADS_MAX_ACTIVE 个位置内的在投卡 */
      const pickSide = (side) => adLivePositions(all, side)
        .slice(0, ADS_MAX_ACTIVE)
        .map(({ ad: a, pos }) => ({
          id: a.id,
          name: a.name,
          desc: a.desc || "",
          /* 英文站（含日/韩）用这份；没填就回落中文，不留空卡 */
          descEn: a.descEn || "",
          icon: a.icon || "",
          url: a.url || "",
          ownerHandle: a.ownerHandle || "",
          endAt: a.endAt,
          side: adSide(a),
          pos,
          tier: (adTierForPos(pos) || {}).key || "standard",
          targetType: adTargetType(a),
        }));
      const ads = [...pickSide("left"), ...pickSide("right")];
      return json(request, {
        ok: true,
        price: AD_PRICE,
        days: AD_DAYS,
        tiers: adTierPayload(),
        slots: ADS_MAX_ACTIVE,
        ads,
      });
    }

    /* ---------- 赞助位活动信息（公开，登录后附带首投资格） ---------- */
    if (url.pathname === "/ads/campaign" && request.method === "GET") {
      const active = adCampaignActive();
      const state = await readAdCampaignState(env);
      const total = AD_CAMPAIGN.first50.total;
      const remaining = Math.max(0, total - state.used);
      let eligible = false;
      if (active && remaining > 0 && env.PROFILES) {
        const identity = await getIdentity(request, env);
        if (identity) {
          const [marker, all] = await Promise.all([
            env.PROFILES.get(adFirst50MarkerKey(identity)).catch(() => null),
            kvGetJSON(env, ADS_KEY, []) || [],
          ]);
          if (!marker) {
            let owned = false;
            for (const a of (Array.isArray(all) ? all : [])) {
              if (!a) continue;
              if (await recordOwnedBy(env, a, identity, ["ownerUid"], ["owner", "ownerHandle"])) {
                owned = true;
                break;
              }
            }
            eligible = !owned;
          }
        }
      }
      return json(request, {
        ok: true,
        campaign: {
          active,
          startsAt: AD_CAMPAIGN.startsAt,
          endsAt: AD_CAMPAIGN.endsAt,
          first50: {
            discount: AD_CAMPAIGN.first50.discount,
            days: AD_CAMPAIGN.first50.days,
            total,
            used: state.used,
            remaining,
            eligible,
          },
          bonusDays: { "15": AD_CAMPAIGN.bonusDays[15], "30": AD_CAMPAIGN.bonusDays[30] },
          cardBonusDays: AD_CAMPAIGN.cardBonusDays,
        },
      });
    }

    /* 我的投放 + 可投放的产品（登录） */
    if (url.pathname === "/ads/mine" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      const u = await kvGetJSON(env, `user:${sid}`, null, true);
      const handle = (u && u.handle) || handleFromEmail(sid);
      const imgBase = apiBaseOf(request, env);
      const [community, index, all, snap, events, bounties] = await Promise.all([
        readCommunity(env),
        readProductIndex(env),
        kvGetJSON(env, ADS_KEY, []) || [],
        walletSnapshot(env, sid),
        kvGetJSON(env, EVENTS_KEY, []) || [],
        readBounties(env),
      ]);
      const nowMs = Date.now();
      const livePosLeft = new Map(adLivePositions(all, "left").map((x) => [x.ad.id, x.pos]));
      const livePosRight = new Map(adLivePositions(all, "right").map((x) => [x.ad.id, x.pos]));
      const mine = [];
      for (const a of (Array.isArray(all) ? all : [])) {
        if (!a) continue;
        if (!(await recordOwnedBy(env, a, identity, ["ownerUid"], ["owner", "ownerHandle"]))) continue;
        const side = adSide(a);
        const livePos = side === "left" ? livePosLeft.get(a.id) : livePosRight.get(a.id);
        const pos = adStoredPos(a) || livePos || 0;
        mine.push({
          ...a,
          side,
          pos,
          tier: pos ? (adTierForPos(pos) || {}).key || "standard" : undefined,
          targetType: adTargetType(a),
          status: new Date(a.endAt).getTime() > nowMs ? "live" : a.offlineAt ? "offline" : "ended",
          daysLeft: Math.max(0, Math.ceil((new Date(a.endAt).getTime() - nowMs) / 86400000)),
        });
      }
      /* 只有名下确实有投放时才查点击统计，避免购买页普通访客也触发 DO 读取 */
      let totalClicks = 0;
      if (mine.length) {
        const clickMap = await readSponsorClicks(env);
        for (const slot of mine) {
          const clicks = sponsorAdClicks(clickMap, slot.id);
          totalClicks += clicks;
          slot.stats = { clicks };
        }
      }

      /* 只允许买自己名下的内容：
         - 产品：社区提交的（submittedBy）或官方目录里登记的开发者；已下架的大厂产品不放进可选项；
         - 开发者：自己的开发者主页（头像 + 简介）；
         - 活动：自己发起、审核通过且尚未结束的活动。 */
      const options = [];
      const delisted = new Set(
        (Array.isArray(community) ? community : [])
          .filter((p) => p && p.slug && catalogKind(p) === "company")
          .map((p) => p.slug),
      );
      for (const p of community) {
        if (!isListedProduct(p) || !(await communityProductOwnedBy(env, p, identity))) continue;
        options.push({
          type: "product",
          slug: p.slug,
          name: p.name,
          desc: p.shortDescription || "",
          descEn: p.shortDescriptionEn || "",
          icon: absIcon(p.icon),
          url: `${SITE_BASE}/products/${p.slug}/`,
        });
      }
      for (const p of index) {
        if (!p || !p.slug || catalogKind(p) === "company" || delisted.has(p.slug) || !(await productOwnedBy(env, p, identity))) continue;
        options.push({
          type: "product",
          slug: p.slug,
          name: p.name,
          desc: p.shortDescription || "",
          descEn: p.shortDescriptionEn || "",
          icon: absIcon(p.icon),
          url: `${SITE_BASE}/products/${p.slug}/`,
        });
      }
      const seenSlug = new Set();
      const uniq = options.filter((o) => (seenSlug.has(o.slug) ? false : (seenSlug.add(o.slug), true)));

      if (handle) {
        const bio = String((u && u.bio) || "").trim().slice(0, 140);
        const devName = (u && u.displayName) || handle;
        uniq.push({
          type: "developer",
          slug: handle,
          name: devName,
          desc: bio || "独立开发者主页",
          descEn: bio || "Developer on SolHub",
          icon: avatarUrl(imgBase, handle, u && u.avatar, u && u.hasAvatar),
          url: `${SITE_BASE}/developers/?u=${encodeURIComponent(handle)}`,
        });
      }
      for (const e of Array.isArray(events) ? events : []) {
        if (!e || !e.slug || e.status !== "published") continue;
        if (eventState(e, nowMs) === "ended") continue;
        if (!(await recordOwnedBy(env, e, identity, ["ownerUid"], ["owner", "ownerHandle"]))) continue;
        uniq.push({
          type: "event",
          slug: e.slug,
          name: e.title || e.slug,
          desc: String(e.summary || "").trim().slice(0, 140) || "活动招募中",
          descEn: String(e.summary || "").trim().slice(0, 140) || "Event on SolHub",
          icon: absIcon(e.cover),
          url: `${SITE_BASE}/events/detail/?slug=${encodeURIComponent(e.slug)}`,
        });
      }
      for (const b of Array.isArray(bounties) ? bounties : []) {
        if (!bountyAdOpen(b, nowMs)) continue;
        if (!(await recordOwnedBy(env, b, identity, ["ownerUid"], ["owner", "ownerHandle"]))) continue;
        uniq.push({ type: "bounty", ...bountyAdTarget(b) });
      }
      return json(request, {
        ok: true,
        price: AD_PRICE,
        days: AD_DAYS,
        tiers: adTierPayload(),
        balance: snap.balance,
        available: snap.available,
        stats: { clicks: totalClicks },
        ads: mine,
        options: uniq,
      });
    }

    /* ---------- 赞助位管理：续费 ----------
       只能续自己名下的位置；费用与首次投放一致（一周 AD_PRICE 积分），
       已过期的从「现在」开始算，没到期的在原到期时间上叠加。 */
    if (url.pathname === "/ads/renew" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const id = String(body.id || "").trim();
      if (!id) return json(request, { error: "缺少赞助位 id" }, 400);

      const all = (await kvGetJSON(env, ADS_KEY, [])) || [];
      const slot = all.find((a) => a && a.id === id);
      if (!slot) return json(request, { error: "这个赞助位不存在或已被清理" }, 404);
      if (!(await recordOwnedBy(env, slot, identity, ["ownerUid"], ["owner", "ownerHandle"]))) {
        return json(request, { error: "只能管理自己投放的赞助位" }, 403);
      }
      /* 只有「正在展示」的位置能续费：已下架 / 已过期的请重新投放，
         否则续费会把下架状态悄悄改回在投，用户会看不懂。 */
      if (!slot.offlineAt && new Date(slot.endAt).getTime() <= Date.now()) {
        return json(request, { error: "这个位置已经到期，请重新投放" }, 400);
      }
      if (slot.offlineAt) {
        return json(request, { error: "已下架的赞助位不能续费，请重新投放" }, 400);
      }

      /* 续费按该位置所属档位的价格：老数据没有 pos 时按当前实际占位补齐并写回 */
      const renewSide = adSide(slot);
      const renewLive = adLivePositions(all, renewSide).find((x) => x.ad.id === id);
      const renewPos = adStoredPos(slot) || (renewLive ? renewLive.pos : 1);
      const pkg = adPackageForPos(renewPos, body.days ?? AD_DAYS);
      if (!pkg) return json(request, { error: "投放时长只支持 7 / 15 / 30 天" }, 400);
      const snap = await walletSnapshot(env, sid);
      if (snap.balance < pkg.price) {
        return json(request, { error: `积分不够：续费 ${pkg.days} 天需要 ${pkg.price} 积分，当前 ${snap.balance}`, balance: snap.balance }, 402);
      }

      const nowMs = Date.now();
      const renewBonus = adCampaignBonusDays(pkg.days, nowMs);
      const base = Math.max(nowMs, new Date(slot.endAt).getTime() || 0);
      const next = {
        ...slot,
        side: renewSide,
        pos: renewPos,
        endAt: new Date(base + (pkg.days + renewBonus) * 24 * 3600 * 1000).toISOString(),
        offlineAt: "",
      };
      await kvPutJSON(env, ADS_KEY, all.map((a) => (a && a.id === id ? next : a)));
      const wallet = await addPoints(env, sid, -pkg.price, {
        type: "ad",
        note: `续费赞助位 · ${slot.name}（${pkg.days} 天${renewBonus ? ` + 活动加赠 ${renewBonus} 天` : ""}）`,
        ref: id,
      }, { opId: `ad-renew:${id}:${slot.endAt}` });
      return json(request, { ok: true, slot: next, balance: wallet.balance, message: `已续费 ${pkg.days} 天${renewBonus ? `，活动加赠 ${renewBonus} 天` : ""}` });
    }

    /* ---------- 赞助位管理：改介绍 ---------- */
    if (url.pathname === "/ads/update" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const id = String(body.id || "").trim();
      const desc = String(body.desc || "").trim().slice(0, 90);
      /* 英文介绍可选：英文站/日韩站读这份，不填就回落中文 */
      const descEn = body.descEn === undefined ? undefined : String(body.descEn || "").trim().slice(0, 140);
      if (!id) return json(request, { error: "缺少赞助位 id" }, 400);
      if (!desc) return json(request, { error: "介绍不能为空" }, 400);

      const all = (await kvGetJSON(env, ADS_KEY, [])) || [];
      const slot = all.find((a) => a && a.id === id);
      if (!slot) return json(request, { error: "这个赞助位不存在或已被清理" }, 404);
      if (!(await recordOwnedBy(env, slot, identity, ["ownerUid"], ["owner", "ownerHandle"]))) {
        return json(request, { error: "只能管理自己投放的赞助位" }, 403);
      }

      const next = { ...slot, desc, ...(descEn === undefined ? {} : { descEn }) };
      await kvPutJSON(env, ADS_KEY, all.map((a) => (a && a.id === id ? next : a)));
      return json(request, { ok: true, slot: next, message: "介绍已更新" });
    }

    /* ---------- 赞助位管理：下架（立即失效，不退积分） ---------- */
    if (url.pathname === "/ads/offline" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const id = String(body.id || "").trim();
      if (!id) return json(request, { error: "缺少赞助位 id" }, 400);

      const all = (await kvGetJSON(env, ADS_KEY, [])) || [];
      const slot = all.find((a) => a && a.id === id);
      if (!slot) return json(request, { error: "这个赞助位不存在或已被清理" }, 404);
      if (!(await recordOwnedBy(env, slot, identity, ["ownerUid"], ["owner", "ownerHandle"]))) {
        return json(request, { error: "只能管理自己投放的赞助位" }, 403);
      }

      const nowIso = new Date().toISOString();
      const next = { ...slot, endAt: nowIso, offlineAt: nowIso };
      await kvPutJSON(env, ADS_KEY, all.map((a) => (a && a.id === id ? next : a)));
      return json(request, { ok: true, slot: next, message: "已下架，右栏不再显示" });
    }

    /* ---------- 赞助位管理：删除自己的历史记录 ----------
       只删列表里的记录，不动钱包（积分本来就不退）。
       投放中的不许直接删：人还在右栏展示着，删掉会让审核与管理对不上账，
       要先「下架」再删。 */
    if (url.pathname === "/ads/delete" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.login;
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const id = String(body.id || "").trim();
      if (!id) return json(request, { error: "缺少赞助位 id" }, 400);

      const all = (await kvGetJSON(env, ADS_KEY, [])) || [];
      const slot = all.find((a) => a && a.id === id);
      if (!slot) return json(request, { error: "这条记录不存在或已被删除" }, 404);
      if (!(await recordOwnedBy(env, slot, identity, ["ownerUid"], ["owner", "ownerHandle"]))) {
        return json(request, { error: "只能删除自己投放的赞助位" }, 403);
      }
      const live = new Date(slot.endAt).getTime() > Date.now() && !slot.offlineAt;
      if (live) return json(request, { error: "投放中的赞助位需要先下架，再删除记录" }, 400);

      await kvPutJSON(env, ADS_KEY, all.filter((a) => !(a && a.id === id)));
      return json(request, { ok: true, message: "记录已删除" });
    }

    /* 购买广告位：一周 AD_PRICE 积分 */
    if (url.pathname === "/ads/buy" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const targetType = adTargetType(body.targetType);
      const slug = String(body.slug || "").trim().slice(0, 80);
      if (!slug) return json(request, { error: "请选择要投放的内容" }, 400);
      /* 投放位置：left / right（缺省右栏，兼容老客户端）；pos 为每栏第 1–6 格（越上越贵）；
         时长：7 / 15 / 30 天。老客户端不传 pos 时自动分配一个空位。 */
      const side = body.side === "left" ? "left" : "right";
      const daysNum = Number(body.days ?? AD_DAYS);
      if (![7, 15, 30].includes(daysNum)) {
        return json(request, { error: "投放时长只支持 7 / 15 / 30 天" }, 400);
      }
      let requestedPos = 0;
      if (body.pos !== undefined && body.pos !== null && String(body.pos).trim() !== "") {
        requestedPos = Math.floor(Number(body.pos));
        if (!Number.isFinite(requestedPos) || requestedPos < 1 || requestedPos > ADS_MAX_ACTIVE) {
          return json(request, { error: `投放位置只支持每栏第 1–${ADS_MAX_ACTIVE} 格` }, 400);
        }
      }

      const sid = identity.login;
      const u = await kvGetJSON(env, `user:${sid}`, null, true);
      const handle = (u && u.handle) || handleFromEmail(sid);
      const imgBase = apiBaseOf(request, env);
      const [community, index, all, snap] = await Promise.all([
        readCommunity(env),
        readProductIndex(env),
        kvGetJSON(env, ADS_KEY, []) || [],
        walletSnapshot(env, sid),
      ]);

      let target = null;
      if (targetType === "developer") {
        if (slug !== handle) return json(request, { error: "只能投放你自己的开发者主页" }, 403);
        const bio = String((u && u.bio) || "").trim().slice(0, 140);
        target = {
          slug: handle,
          name: (u && u.displayName) || handle,
          desc: bio || "独立开发者主页",
          descEn: bio || "Developer on SolHub",
          icon: avatarUrl(imgBase, handle, u && u.avatar, u && u.hasAvatar),
          url: `${SITE_BASE}/developers/?u=${encodeURIComponent(handle)}`,
        };
      } else if (targetType === "event") {
        const events = (await kvGetJSON(env, EVENTS_KEY, [])) || [];
        const ev = (Array.isArray(events) ? events : []).find((e) => e && (e.id === slug || e.slug === slug));
        if (!ev) return json(request, { error: "活动不存在或已下架" }, 404);
        if (!(await recordOwnedBy(env, ev, identity, ["ownerUid"], ["owner", "ownerHandle"]))) {
          return json(request, { error: "只能投放你自己发起且已通过的活动" }, 403);
        }
        if (ev.status !== "published" || eventState(ev) === "ended") {
          return json(request, { error: "只能投放已通过且未结束的活动" }, 400);
        }
        const evDesc = String(ev.summary || "").trim().slice(0, 140);
        target = {
          slug: ev.slug,
          name: ev.title || ev.slug,
          desc: evDesc || "活动招募中",
          descEn: evDesc || "Event on SolHub",
          icon: absIcon(ev.cover),
          url: `${SITE_BASE}/events/detail/?slug=${encodeURIComponent(ev.slug)}`,
        };
      } else if (targetType === "bounty") {
        const bounties = await readBounties(env);
        const b = bounties.find((x) => x && x.id === slug);
        if (!b) return json(request, { error: "悬赏不存在或已删除" }, 404);
        if (!(await recordOwnedBy(env, b, identity, ["ownerUid"], ["owner", "ownerHandle"]))) {
          return json(request, { error: "只能投放你自己发布的悬赏" }, 403);
        }
        if (!bountyAdOpen(b)) {
          return json(request, { error: "只能投放招募中且还有剩余名额的悬赏" }, 400);
        }
        target = bountyAdTarget(b);
      } else {
        const delisted = new Set(
          (Array.isArray(community) ? community : [])
            .filter((p) => p && p.slug && catalogKind(p) === "company")
            .map((p) => p.slug),
        );
        let product = null;
        for (const p of community) {
          if (isListedProduct(p) && p.slug === slug && await communityProductOwnedBy(env, p, identity)) { product = p; break; }
        }
        if (!product) {
          for (const p of index) {
            if (p && p.slug === slug && catalogKind(p) !== "company" && !delisted.has(p.slug) && await productOwnedBy(env, p, identity)) { product = p; break; }
          }
        }
        if (!product) return json(request, { error: "只能投放你自己名下的产品" }, 403);
        target = {
          slug: product.slug,
          name: product.name,
          desc: product.shortDescription || "",
          descEn: product.shortDescriptionEn || "",
          icon: absIcon(product.icon),
          url: `${SITE_BASE}/products/${product.slug}/`,
        };
      }

      const now = Date.now();
      const sideLabel = side === "left" ? "左栏" : "右栏";
      /* 固定位置校验：每个「侧 + 第几格」同一时间只能有一条在投广告；
         位置固定不上移，空着的位置可被下一位购买者直接选中。 */
      const livePos = adLivePositions(all, side);
      const occupied = new Set(livePos.map((x) => x.pos));
      let pos = requestedPos;
      if (!pos) {
        for (let i = 1; i <= ADS_MAX_ACTIVE; i++) {
          if (!occupied.has(i)) {
            pos = i;
            break;
          }
        }
      }
      if (!pos) {
        return json(request, {
          error: `${sideLabel}赞助位已满（每栏共 ${ADS_MAX_ACTIVE} 个位置），请等有位置空出来再投或续费已有位置`,
          code: "ads_full",
          side,
        }, 409);
      }
      if (occupied.has(pos)) {
        return json(request, {
          error: `${sideLabel}第 ${pos} 位已经被占用，请选择其他空位`,
          code: "ads_pos_taken",
          side,
          pos,
        }, 409);
      }
      const pkg = adPackageForPos(pos, daysNum);
      if (!pkg) return json(request, { error: "投放时长只支持 7 / 15 / 30 天" }, 400);

      /* 赞助 7 天投放卡：只能抵扣 7 天档，不扣积分 */
      let usedAdCard = false;
      if (body.cardId) {
        if (pkg.days !== 7) {
          return json(request, { error: "赞助 7 天投放卡只能用于投放 7 天" }, 400);
        }
        const inv = await rewardInventoryRead(env, sid);
        const card = inv.cards.find((c) => c && c.id === body.cardId && c.item === "ad7" && !c.used);
        if (!card) return json(request, { error: "这张赞助投放卡不可用（已使用或不存在）" }, 400);
        usedAdCard = true;
      }

      /* 新年活动：首投 5 折（7 天档、限前 12 名、每账号一次）+ 买长送长 + 用卡送 3 天 */
      const campaignActive = adCampaignActive(now);
      const bonusDays = usedAdCard
        ? (campaignActive ? AD_CAMPAIGN.cardBonusDays : 0)
        : adCampaignBonusDays(daysNum, now);
      let price = usedAdCard ? 0 : pkg.price;
      let first50 = false;
      let campaignState = null;
      if (!usedAdCard && campaignActive && daysNum === AD_CAMPAIGN.first50.days) {
        campaignState = await readAdCampaignState(env);
        const remaining = Math.max(0, AD_CAMPAIGN.first50.total - campaignState.used);
        if (remaining > 0) {
          let ownedBefore = false;
          for (const a of (Array.isArray(all) ? all : [])) {
            if (!a) continue;
            if (await recordOwnedBy(env, a, identity, ["ownerUid"], ["owner", "ownerHandle"])) {
              ownedBefore = true;
              break;
            }
          }
          const marker = ownedBefore
            ? "owned"
            : await env.PROFILES.get(adFirst50MarkerKey(identity)).catch(() => null);
          if (!marker) {
            first50 = true;
            price = Math.round(price * AD_CAMPAIGN.first50.discount);
          }
        }
      }
      if (!usedAdCard && snap.balance < price) {
        return json(request, { error: `积分不够：投放 ${daysNum} 天需要 ${price} 积分，当前 ${snap.balance}`, balance: snap.balance }, 402);
      }
      const totalDays = daysNum + bonusDays;
      const slot = {
        id: newId(),
        targetType,
        slug: target.slug,
        name: target.name,
        desc: target.desc,
        descEn: target.descEn,
        icon: target.icon,
        url: target.url,
        owner: sid,
        ownerUid: identityUid(identity),
        ownerHandle: handle,
        side,
        pos,
        tier: (adTierForPos(pos) || {}).key || "standard",
        days: daysNum,
        bonusDays: bonusDays || undefined,
        promo: first50 ? "first50" : undefined,
        originalPrice: usedAdCard ? 0 : pkg.price,
        price,
        startAt: new Date(now).toISOString(),
        endAt: new Date(now + totalDays * 24 * 3600 * 1000).toISOString(),
        createdAt: new Date(now).toISOString(),
      };
      if (usedAdCard) {
        const inv = await rewardInventoryRead(env, sid);
        const card = inv.cards.find((c) => c && c.id === body.cardId && c.item === "ad7" && !c.used);
        if (!card) return json(request, { error: "这张赞助投放卡不可用（已使用或不存在）" }, 400);
        if (!(await claimRewardCardOnce(env, identity, card.id))) {
          return json(request, { error: "这张赞助投放卡已被使用，请刷新后重试" }, 400);
        }
        card.used = true;
        card.usedAt = new Date().toISOString();
        card.note = `赞助位 7 天投放${bonusDays ? `（活动加赠 ${bonusDays} 天，共 ${totalDays} 天）` : ""} · ${target.name}`;
        inv.history = [{ id: card.id, item: card.item, at: card.usedAt, note: card.note, kind: "use" }, ...(Array.isArray(inv.history) ? inv.history : [])].slice(0, REWARD_INVENTORY_HISTORY);
        await rewardInventoryWrite(env, sid, inv);
      }
      if (first50) {
        campaignState = campaignState || (await readAdCampaignState(env));
        await writeAdCampaignState(env, { used: Math.max(0, Number(campaignState.used) || 0) + 1 });
        try {
          await env.PROFILES.put(adFirst50MarkerKey(identity), new Date(now).toISOString());
        } catch { /* 标记写失败时不阻断本次投放 */ }
      }
      const next = [slot, ...(Array.isArray(all) ? all : [])].slice(0, 40);
      await kvPutJSON(env, ADS_KEY, next);
      const wallet = usedAdCard
        ? await walletSnapshot(env, sid)
        : await addPoints(env, sid, -price, {
            type: "ad",
            note: `投放广告位 · ${target.name}（${sideLabel}第 ${pos} 位 · ${daysNum} 天${bonusDays ? ` + 活动加赠 ${bonusDays} 天` : ""}${first50 ? " · 首投 5 折" : ""}）`,
            ref: slot.id,
          });
      return json(request, { ok: true, slot, balance: wallet.balance, usedCard: usedAdCard || undefined, first50: first50 || undefined });
    }

    /* ---------- 邀请码解析（公开）：join 页显示「你是由 @x 邀请的」 ---------- */
    if (url.pathname === "/ref/resolve" && request.method === "GET") {
      const code = String(url.searchParams.get("code") || "").trim().toUpperCase();
      if (!REF_CODE_RE.test(code)) return json(request, { ok: false, error: "邀请码格式不对" }, 400);
      if (!env.PROFILES) return json(request, { ok: false }, 500);
      const sid = await env.PROFILES.get(codeIndexKey(code), { cacheTtl: 30 });
      if (!sid) return json(request, { ok: false, error: "邀请码不存在" }, 404);
      const u = await publicUser(env, sid);
      return json(request, {
        ok: true,
        inviter: {
          login: u.login,
          name: u.name,
          avatar: avatarUrl(imgBase, u.login, u.avatar, u.hasAvatar),
        },
      });
    }

    /* ---------- 我的钱包（需要登录）：余额 / 邀请码 / 已邀请 / 明细 ---------- */
    if (url.pathname === "/wallet" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const identity = await getIdentity(request, env);
      if (!identity) return json(request, { error: "请先登录" }, 401);
      const sid = identity.sid || identity.login;
      const code = await refCodeOf(env, sid);
      /* 持卡人信息（handle + 认证）随钱包一起回：卡面上要显示黄V/蓝V，
         不能因为 /me 不带认证字段就一律画成同一个颜色。 */
      const [detail, invited, walletUser] = await Promise.all([
        walletDetail(env, sid),
        kvGetJSON(env, invitedKey(sid), []) || [],
        kvGetJSON(env, `user:${sid}`, null, true),
      ]);
      return json(request, {
        ok: true,
        ...detail.wallet,
        handle: (walletUser && walletUser.handle) || handleFromEmail(sid),
        verified: !!(walletUser && walletUser.verified),
        official: !!(walletUser && walletUser.official),
        code,
        link: code ? `${SITE_BASE}/join/?ref=${code}` : "",
        invitePoints: INVITE_POINTS,
        invitedCount: invited.length,
        invited: invited.slice(0, 20),
        /* 近期 10 条在页面上直接展示，其余放在「查看更多」弹层里；最多返回账本保留的 200 条 */
        ledger: detail.ledger.slice(0, LEDGER_MAX),
      });
    }

    if (url.pathname === "/search" && request.method === "GET") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const qRaw = String(url.searchParams.get("q") || "").trim().slice(0, 60);
      const limit = Math.min(Number(url.searchParams.get("limit") || 20) || 20, 50);
      if (!qRaw) return json(request, { query: "", users: [] });

      const q = qRaw.toLowerCase();
      /* 搜索一次要扫全部账号记录（走 5 分钟实例缓存），结果再按关键词短缓存，
         避免外部脚本换 q 刷爆 reads */
      return publicCachedJson(request, env, ctx, `search:${q}:${limit}`, 300, async () => {
        const users = await searchUsers(env, q, limit, imgBase);
        return json(request, { query: qRaw, users });
      });
    }

    /* 帖子（信息流 / 发帖 / 点赞 / 评论）已下线，接口一并移除。
       /users/* 保留：公开主页与关注关系仍在用。 */

    /* ---------- 世界：用户公开主页 / 关注 ---------- */
    if (url.pathname.startsWith("/users/")) {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      const parts = url.pathname.split("/").filter(Boolean); // users <pid> [follow|following|followers]
      const rawTarget = decodeURIComponent(parts[1] || "");
      const action = parts[2] || "";
      const identity = await getIdentity(request, env);
      const viewer = identity ? identity.login : null; // SID
      const viewerPid = viewer ? await pidOf(env, viewer) : null;
      const targetSid = rawTarget ? await sidOf(env, rawTarget) : "";
      if (!targetSid) return json(request, { error: "用户不存在" }, 404);
      /* 账号必须真实存在，否则任意字符串都会生成一个空白"幽灵主页" */
      if (!(await accountExists(env, targetSid))) {
        return json(request, { error: "用户不存在" }, 404);
      }
      const targetPid = await pidOf(env, targetSid);

      if (action === "follow" && request.method === "POST") {
        if (!identity) return json(request, { error: "登录后才能关注" }, 401);
        const blocked = await blockedIfBanned(request, env, identity.login);
        if (blocked) return blocked;
        if (viewer === targetSid) return json(request, { error: "不能关注自己" }, 400);
        /* 关注关系按 SID 存键（内部），列表里存 PID（公开） */
        const nowFollowing = await toggleInList(env, `following:${viewer}`, targetPid);
        await toggleInList(env, `followers:${targetSid}`, viewerPid);
        const followers = await kvGetJSON(env, `followers:${targetSid}`, []);
        return json(request, { ok: true, following: nowFollowing, followerCount: followers.length });
      }

      if (action === "following" || action === "followers") {
        const list = await kvGetJSON(env, `${action}:${targetSid}`, []);
        const users = [];
        for (const pid of list.slice(0, 100)) {
          const u = await publicUser(env, pid);
          users.push({ ...u, avatar: avatarUrl(imgBase, u.login, u.avatar, u.hasAvatar) });
        }
        return json(request, { users });
      }

      if (action === "") {
        const [followers, following, myFollowing, community, user, index, ban, hostedIndex] = await Promise.all([
          kvGetJSON(env, `followers:${targetSid}`, []),
          kvGetJSON(env, `following:${targetSid}`, []),
          viewer ? kvGetJSON(env, `following:${viewer}`, []) : Promise.resolve([]),
          readCommunity(env),
          kvGetJSON(env, `user:${targetSid}`, null, true),
          readProductIndex(env),
          banOf(env, targetSid),
          /* 有作品的人不多，索引只读一次；工具由 ownerPid 归户，和产品一起算「作品」 */
          hostedIndexRead(env),
        ]);
        const author = await publicUser(env, targetPid);
        const isOfficialProfile = !!((user && user.official) || ["solhub", "solhub_editor"].includes(targetPid));
        /* 隐藏的产品只留在本人的「我的产品」管理页，公开创作者主页不展示 */
        let mine;
        if (isEmailLogin(targetSid)) {
          const targetUid = user ? await ensureUserUid(env, targetSid, user) : await resolveAccountUid(env, targetSid);
          const targetIdentity = {
            type: "email",
            uid: targetUid,
            login: targetSid,
            user: { ...(user || {}), uid: targetUid, handle: targetPid, email: targetSid },
          };
          mine = mergeProducts(
            await productsOfIdentity(env, community, targetIdentity),
            isOfficialProfile ? [] : await claimedSlugsForIdentity(env, index, targetIdentity, user),
            index,
          );
        } else {
          mine = mergeProducts(
            productsOf(community, targetPid),
            isOfficialProfile ? [] : allClaimedSlugs(index, targetPid, user),
            index,
          );
        }
        mine = mine.filter((p) => !p.hidden);
        /* 官方/编辑部主页只展示独立产品，与名录口径一致 */
        if (isOfficialProfile) mine = mine.filter((p) => catalogKind(p) === "indie");
        const overrides = await readProductOverrides(env, mine.map((p) => p.slug));
        /* 作品 = 收录/认领的产品 + 上传的托管工具（官网作品数也是这个口径） */
        const products = [
          ...mine.map((p) => applyOverride(p, overrides)),
          ...(isOfficialProfile ? [] : hostedCardsOf(hostedIndex, targetPid, imgBase)),
        ];
        return json(request, {
          user: {
            ...author,
            avatar: avatarUrl(imgBase, author.login, author.avatar, author.hasAvatar),
            bio: user?.bio || "",
            location: user?.location || "",
            website: user?.website || "",
            contact: user?.contact || author.contact || "",
            cover: normalizeCover(user?.cover) || "aurora",
            /* 登录邮箱恒不公开：公开资料里这个字段永远是空串。
               历史记录里可能还残留 emailPublic=true，这里不认，直接不给。 */
            email: "",
            emailVerified: !!user?.emailVerified,
            joinedAt: user?.createdAt || "",
            verified: !!user?.verified,
            official: !!user?.official,
            banned: !!ban,
          },
          followerCount: followers.length,
          followingCount: following.length,
          productCount: products.length,
          isFollowing: myFollowing.includes(targetPid),
          isSelf: viewer === targetSid,
          products,
        });
      }
    }

    /* ---------- 运维：重置某账号头像（存量头像压缩迁移用） ----------
       只改 user:<email> 的 avatar 一个字段，value 必须是合法的图片 data URL，
       并且 base64 长度要是 4 的倍数（截断/多字符会在这里被挡住，不会写坏数据）。 */
    if (url.pathname === "/admin/set-avatar" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
      let body = {};
      try { body = await request.json(); } catch { return json(request, { error: "invalid json" }, 400); }
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return json(request, { error: "items 不能为空" }, 400);
      const done = [];
      for (const item of items.slice(0, 50)) {
        const email = String(item.email || "").trim().toLowerCase();
        const avatar = String(item.avatar || "");
        if (!EMAIL_RE.test(email)) return json(request, { error: `邮箱格式不正确：${email}` }, 400);
        const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(avatar);
        if (!m) return json(request, { error: `头像不是合法的图片 data URL：${email}` }, 400);
        if (m[2].length % 4 !== 0) return json(request, { error: `头像 base64 长度异常（${m[2].length}）：${email}` }, 400);
        if (avatar.length > 40000) return json(request, { error: `头像过大（${avatar.length}）：${email}` }, 413);
        const key = `user:${email}`;
        const user = await kvGetJSON(env, key, null, true);
        if (!user) return json(request, { error: `账号不存在：${email}` }, 404);
        /* 写独立键，记录里只留 hasAvatar —— 与 PUT /profile 走同一条路径 */
        await writeAvatarRaw(env, email, avatar);
        delete user.avatar;
        user.hasAvatar = true;
        const next = JSON.stringify(user);
        await env.PROFILES.put(key, next);
        await cacheWrite(env, key, next);
        dropCreatorsCache();
        done.push({ email, bytes: Math.floor((m[2].length * 3) / 4) });
      }
      return json(request, { ok: true, updated: done });
    }

    /* ---------- 运维：把存量内联头像搬到 avatar:<sid> ----------
       一次性迁移。对每个 user:* 记录：
         avatar 是 data URL  → 写 avatar:<email>，记录里改成 hasAvatar: true
         avatar 是外链/为空  → 不动（外链本身就是短字符串，没必要搬）
       dryRun 只统计不写库，便于先看影响面。 */
    if (url.pathname === "/admin/externalize-avatars" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
      let body = {};
      try { body = await request.json(); } catch {}
      const dryRun = body.dryRun !== false; /* 默认只看不写 */
      const cap = Math.min(Math.max(1, Number(body.cap || 500) || 500), 2000);

      const idx = await readProfileIndex(env);
      const keys = idx.emails.slice(0, cap).map((e) => `user:${e}`);
      const raws = await kvGetMany(env, keys);
      const report = { dryRun, scanned: keys.length, moved: 0, kept: 0, empty: 0, freedBytes: 0, bytes: [] };

      for (let i = 0; i < keys.length; i += 1) {
        const raw = raws[i];
        if (!raw) continue;
        let u;
        try { u = JSON.parse(raw); } catch { continue; }
        const email = String(u.email || keys[i].slice(5) || "").toLowerCase();
        const av = String(u.avatar || "");
        if (!av) { report.empty += 1; continue; }
        if (!/^data:image\//i.test(av)) { report.kept += 1; continue; }
        if (!dryRun) {
          await writeAvatarRaw(env, email, av);
          delete u.avatar;
          u.hasAvatar = true;
          await env.PROFILES.put(keys[i], JSON.stringify(u));
        }
        report.moved += 1;
        report.freedBytes += av.length;
        if (report.bytes.length < 10) report.bytes.push({ login: u.handle || email, avatarChars: av.length });
      }
      if (!dryRun) dropCreatorsCache();
      return json(request, { ok: true, ...report });
    }

    /* ---------- 运维：指定某账号的用户名（保留名可在此豁免） ---------- */
    if (url.pathname === "/admin/set-handle" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);
      let body = {};
      try { body = await request.json(); } catch {}
      const email = String(body.email || "").trim().toLowerCase();
      const wanted = normalizeHandle(body.handle);
      if (!EMAIL_RE.test(email)) return json(request, { error: "邮箱不正确" }, 400);
      if (!HANDLE_RE.test(wanted)) {
        return json(request, { error: "用户名需 3–20 位，字母开头，只能是小写字母、数字或下划线" }, 400);
      }
      const raw = await env.PROFILES.get(`user:${email}`);
      if (!raw) return json(request, { error: "账号不存在" }, 404);
      const owner = await env.PROFILES.get(`handle:${wanted}`);
      if (owner && owner !== email) {
        const targetUser = await kvGetJSON(env, `user:${email}`, null, true);
        const targetUid = targetUser ? await ensureUserUid(env, email, targetUser) : "";
        const ownerUid = await resolveAccountUid(env, owner);
        if (!targetUid || ownerUid !== targetUid) return json(request, { error: "该用户名已被占用" }, 409);
      }
      let user;
      try { user = JSON.parse(raw); } catch { return json(request, { error: "用户数据损坏" }, 500); }
      const uid = await ensureUserUid(env, email, user);
      const prev = normalizeHandle(user.handle || "");
      /* 不改名释放旧 handle；历史链接和历史资源始终回到同一 UID。 */
      await env.PROFILES.put(`handle:${wanted}`, email);
      await writeUidRecord(env, uid, { email, handle: wanted, legacyHandles: [prev] });
      user.uid = uid;
      user.handle = wanted;
      await env.PROFILES.put(`user:${email}`, JSON.stringify(user));
      await cacheWrite(env, `user:${email}`, JSON.stringify(user));
      dropCreatorsCache();
      return json(request, { ok: true, email, handle: wanted, previous: prev });
    }

    /* ---------- 一次性数据迁移：给存量账号补 handle，把公开标识里的邮箱换掉 ---------- */
    if (url.pathname === "/admin/migrate-handles" && request.method === "POST") {
      if (!env.PROFILES) return json(request, { error: "storage not configured" }, 500);
      if (!adminKeyOk(request, env)) return json(request, { error: "需要管理口令", needKey: true }, 401);

      const idx = await readProfileIndex(env);
      const userKeys = idx.emails.slice(0, 500).map((e) => `user:${e}`);
      const raws = await kvGetMany(env, userKeys);
      const handles = new Map(); // email → handle
      const report = { users: [], posts: 0, comments: 0, follows: 0 };

      for (let i = 0; i < userKeys.length; i += 1) {
        if (!raws[i]) continue;
        let u;
        try { u = JSON.parse(raws[i]); } catch { continue; }
        const email = u.email || userKeys[i].slice(5);
        const before = u.handle || "";
        const handle = await ensureUserHandle(env, email, u);
        const uid = await ensureUserUid(env, email, { ...u, handle });
        handles.set(email, handle);
        report.users.push({ email, before, handle, uid });
      }

      /* 历史邮箱与已存在 handle 一并回填到 UID，旧钱包才能完整导入。 */
      const [aliasKeys, handleKeys] = await Promise.all([
        listKeys(env, "alias:", 2000),
        listKeys(env, "handle:", 2000),
      ]);
      for (const key of aliasKeys) {
        const historical = key.slice(6);
        const target = await env.PROFILES.get(key, { cacheTtl: 30 });
        const current = target ? await resolveCurrentEmail(env, target) : "";
        const user = current ? await kvGetJSON(env, `user:${current}`, null, true) : null;
        if (user) {
          const uid = await ensureUserUid(env, current, user);
          await writeUidRecord(env, uid, { email: current, handle: user.handle || "", legacyEmails: [historical] });
        }
      }
      for (const key of handleKeys) {
        const historical = key.slice(7);
        const target = await env.PROFILES.get(key, { cacheTtl: 30 });
        const current = target ? await resolveCurrentEmail(env, target) : "";
        const user = current ? await kvGetJSON(env, `user:${current}`, null, true) : null;
        if (user) {
          const uid = await ensureUserUid(env, current, user);
          await writeUidRecord(env, uid, { email: current, handle: user.handle || "", legacyHandles: [historical] });
        }
      }

      /* 关注/粉丝列表（键按 SID，值改成 PID） */
      for (const [email, handle] of handles) {
        for (const kind of ["following", "followers"]) {
          const list = await kvGetJSON(env, `${kind}:${email}`, []);
          if (!list.length) continue;
          const mapped = list.map((v) => handles.get(v) || v);
          if (JSON.stringify(mapped) !== JSON.stringify(list)) {
            await kvPutJSON(env, `${kind}:${email}`, mapped);
            report.follows += 1;
          }
        }
      }
      return json(request, { ok: true, ...report });
    }

    return json(request, { error: "not found" }, 404);
}

/** 同源代理前缀：solhub.work/api/* 剥掉 /api 后按内部根路径路由。
 *
 *  为什么要有这条路：接口原来只挂在 solhub-auth.solyoung.top 上，那是**另一个域**，
 *  国内访客每发一次请求都要为它单独做 DNS + TCP + TLS 握手（跨境每次 2–3 个 RTT，
 *  单次 0.5–1s），而且偶发丢包时整块数据区就显示「加载失败」。
 *  挂到主域后，请求复用主站已经建好的同源连接，也不需要 CORS 预检。 */
function stripApiPrefix(request) {
  const url = new URL(request.url);
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return request;
  const next = new URL(request.url);
  next.pathname = url.pathname.slice(4) || "/";
  return new Request(next.toString(), request);
}

/** 静态站（Cloudflare Pages 生产域）地址：Worker 回源取产品详情页用 */
const PAGES_ORIGIN = "https://solhub.pages.dev";

/**
 * 产品详情页入口：
 *  - 静态文件已经构建好（绝大多数产品）→ 原样回源 Pages
 *  - 刚提交的新产品还没重新构建（Pages 返回 404）→ 若云端社区目录里确实有它，
 *    返回预先构建好的同款兜底页（HTTP 200，带全站导航/页脚/产品版式），
 *    页面脚本再按 slug 拉 /api/product/<slug> 填内容；下次构建后自动走正式静态页。
 */
/** 产品不存在 / 已下架：返回站内 404 页，禁止缓存 */
async function productNotFound(request) {
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (request.method === "HEAD") return new Response(null, { status: 404, headers });
  try {
    const nf = await fetch(PAGES_ORIGIN + "/404.html", { headers: { "User-Agent": "SolHub-404" } });
    if (nf.ok) return new Response(await nf.text(), { status: 404, headers });
  } catch { /* 忽略，回退纯文本 */ }
  return new Response(
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>页面不存在 · SolHub</title></head><body><h1>页面不存在</h1><p><a href="/">返回首页</a></p></body></html>',
    { status: 404, headers },
  );
}

async function serveProductPage(request, env) {
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/products\/([^/]+)\/?$/);
  let slug = "";
  if (m) {
    try {
      slug = decodeURIComponent(m[1]);
    } catch {
      slug = "";
    }
  }

  /* 公开目录里没有（已下架 / 隐藏 / 不存在）直接 404，不能先回源 Pages：
     旧静态页可能还留在边缘缓存里，先回源会把已下架的大厂产品继续放出去。 */
  if (slug) {
    let listed = null;
    try {
      const community = await readCommunity(env);
      if (Array.isArray(community) && community.length > 0) {
        listed = community.some((p) => isListedProduct(p) && p.slug === slug);
      }
    } catch { /* 读目录失败就按原流程回源 */ }
    if (listed === false) return productNotFound(request);
  }

  const upstream = await fetch(PAGES_ORIGIN + url.pathname + url.search, {
    method: request.method,
    headers: {
      Accept: request.headers.get("Accept") || "text/html,application/xhtml+xml",
      "User-Agent": request.headers.get("User-Agent") || "SolHub",
    },
    redirect: "manual",
  });
  if (upstream.status !== 404) return upstream;
  if (!slug) return upstream;

  let exists = false;
  try {
    const community = await readCommunity(env);
    exists = (Array.isArray(community) ? community : []).some((p) => isListedProduct(p) && p.slug === slug);
  } catch {
    /* 读目录失败就按不存在处理，让原 404 返回 */
  }
  if (!exists) return upstream;

  try {
    const fb = await fetch(PAGES_ORIGIN + "/product-fallback/index.html", {
      headers: { "User-Agent": "SolHub-Product-Fallback" },
    });
    if (!fb.ok) return upstream;
    const headers = new Headers(fb.headers);
    headers.delete("content-encoding");
    headers.delete("content-length");
    headers.delete("etag");
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set("Cache-Control", "public, max-age=0, must-revalidate");
    headers.set("X-Solhub-Product-Fallback", "1");
    return new Response(request.method === "HEAD" ? null : await fb.text(), { status: 200, headers });
  } catch {
    return upstream;
  }
}

/* ---------------- 定时核验：每天 14:00（Asia/Shanghai）打开最新收录的产品官网 ----------------
   口径：对「已收录 / 待核验」（尚未人工或定时核验过）的社区产品，逐个请求官网；
   能正常打开（2xx/3xx，403 防盗链也放过）就升级为「已核验」，记录核验时间与方法。
   打不开的保持原状态，下次再试。每次只查最新的一批（按从未尝试优先、收录时间倒序），
   避免一次跑太多触发子请求上限；失败记录里的尝试时间让它们排到队尾，不会饿死旧产品。 */
const AUTO_VERIFY_BATCH = 30;
const AUTO_VERIFY_CONCURRENCY = 6;
const AUTO_VERIFY_TIMEOUT_MS = 8000;
const AUTO_VERIFY_METHOD_PREFIX = "定时自动核验：";
const AUTO_VERIFY_ATTEMPTS_KEY = "verify:attempts:v1";
const MANUAL_VERIFY_RE = /人工核验|人工访问|实际访问|实测访|编辑于|已实际访问/;

/** 还没核验过的社区产品：已核验（人工/定时）与演示数据跳过 */
function needsAutoVerify(p) {
  if (!isListedProduct(p) || p.isDemo) return false;
  if (p.verificationStatus !== "verified" && p.verificationStatus !== "pending") return false;
  const method = String(p.verificationMethod || "");
  if (method.includes(AUTO_VERIFY_METHOD_PREFIX)) return false;
  if (MANUAL_VERIFY_RE.test(method) && !/^编辑部自动核验/.test(method)) return false;
  return true;
}

/** 打开产品官网：HEAD 优先，部分站点不支持 HEAD 时退回 GET；重定向逐跳做内网校验 */
async function probeWebsiteReachable(rawUrl) {
  const guard = assertPublicUrl(rawUrl);
  if (!guard.ok) return { ok: false, reason: guard.error };
  for (const method of ["HEAD", "GET"]) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), AUTO_VERIFY_TIMEOUT_MS);
    try {
      const out = await fetchGuarded(guard.url.toString(), {
        method,
        signal: ctrl.signal,
        headers: { "User-Agent": "SolHub-Verifier/1.0 (+https://solhub.work/)" },
      });
      if (out.res) {
        const status = out.res.status;
        try {
          if (out.res.body && typeof out.res.body.cancel === "function") await out.res.body.cancel();
        } catch { /* 丢弃响应体失败不影响判定 */ }
        if (reachableStatus(status)) return { ok: true, status };
        if (method === "GET") return { ok: false, status };
      }
    } catch { /* 超时 / 网络错误：继续尝试下一种方法 */ } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false };
}

function cfDayStr(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 从 Cloudflare GraphQL Analytics API 拉取近 30 天全站流量并聚合。
 *  CF_ANALYTICS_TOKEN / CF_ZONE_ID 缺失或接口异常时返回 null，由调用方保留旧快照。 */
async function fetchSiteTrafficFromCloudflare(env) {
  const token = String(env.CF_ANALYTICS_TOKEN || "").trim();
  const zone = String(env.CF_ZONE_ID || "").trim();
  if (!token || !zone || typeof fetch !== "function") return null;
  const now = Date.now();
  const d = new Date(now);
  const todayUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const startMs = todayUtc - (SITE_TRAFFIC_DAYS - 1) * 86400000;
  const endMs = todayUtc + 86400000;
  /* 按 4 天一块查询独立 IP：单日访客可达数千，整月一次查会触到 10000 行返回上限 */
  const chunks = [];
  for (let t = startMs; t < endMs; t += 4 * 86400000) {
    chunks.push({ from: cfDayStr(t), to: cfDayStr(Math.min(t + 4 * 86400000, endMs)) });
  }
  const fields = chunks.map((c, i) =>
    `c${i}: httpRequestsAdaptiveGroups(limit: 10000, filter: { datetime_geq: "${c.from}T00:00:00Z", datetime_lt: "${c.to}T00:00:00Z" }) { dimensions { clientIp } }`
  );
  fields.push(
    `ov: httpRequestsOverviewAdaptiveGroups(limit: 40, filter: { datetime_geq: "${cfDayStr(startMs)}T00:00:00Z", datetime_lt: "${cfDayStr(endMs)}T00:00:00Z" }) { sum { requests cachedBytes bytes } }`
  );
  const safeZone = zone.replace(/[^a-zA-Z0-9_-]/g, "");
  const query = `query { viewer { zones(filter: { zoneTag: "${safeZone}" }) { ${fields.join(" ")} } } }`;
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data || data.errors || !data.data) return null;
  const zoneData = data.data && data.data.viewer && data.data.viewer.zones && data.data.viewer.zones[0];
  if (!zoneData) return null;
  const ips = new Set();
  for (let i = 0; i < chunks.length; i++) {
    const rows = zoneData[`c${i}`];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const ip = row && row.dimensions && row.dimensions.clientIp;
      if (ip) ips.add(ip);
    }
  }
  const sum = (zoneData.ov && zoneData.ov[0] && zoneData.ov[0].sum) || {};
  const bytes = Number(sum.bytes) || 0;
  const cachedBytes = Number(sum.cachedBytes) || 0;
  return {
    visitors: ips.size,
    requests: Math.max(0, Math.floor(Number(sum.requests) || 0)),
    cachedPercent: bytes > 0 ? Math.round((cachedBytes / bytes) * 1000) / 10 : null,
    windowDays: SITE_TRAFFIC_DAYS,
    source: "Cloudflare",
    updatedAt: new Date(now).toISOString(),
  };
}

let siteTrafficInflight = null;
async function refreshSiteTraffic(env) {
  if (siteTrafficInflight) return siteTrafficInflight;
  siteTrafficInflight = (async () => {
    try {
      const snap = await fetchSiteTrafficFromCloudflare(env);
      if (snap && (snap.visitors > 0 || snap.requests > 0)) {
        /* 每日快照：同一天多次刷新只保留当天最后一次，最多留最近 30 天 */
        const day = cfDayStr(Date.now());
        const entry = {
          date: day,
          visitors: snap.visitors,
          requests: snap.requests,
          cachedPercent: snap.cachedPercent,
        };
        try {
          const prev = await kvGetJSON(env, SITE_TRAFFIC_KEY, null);
          const history = Array.isArray(prev && prev.history)
            ? prev.history.filter((h) => h && h.date)
            : [];
          const next = history.filter((h) => h.date !== day);
          next.push(entry);
          next.sort((a, b) => String(a.date).localeCompare(String(b.date)));
          snap.history = next.slice(-30);
        } catch {
          snap.history = [entry];
        }
        await kvPutJSON(env, SITE_TRAFFIC_KEY, snap);
        return snap;
      }
    } catch { /* 网络/接口异常时保留旧快照 */ }
    return null;
  })();
  try {
    return await siteTrafficInflight;
  } finally {
    siteTrafficInflight = null;
  }
}

async function readSiteTrafficSnapshot(env) {
  try {
    const snap = await kvGetJSON(env, SITE_TRAFFIC_KEY, null);
    if (!snap || typeof snap !== "object") return { snap: null, fresh: false };
    const updated = Date.parse(String(snap.updatedAt || ""));
    const fresh = Number.isFinite(updated) && Date.now() - updated < SITE_TRAFFIC_TTL_MS;
    return { snap, fresh };
  } catch {
    return { snap: null, fresh: false };
  }
}

/* ---------------- 管理后台 · 每日访客 / 注册数据（存账务 DO，不写 KV） ----------------
   访客数据每天北京时间 00:10 从 Cloudflare GraphQL 拉取完整北京自然日并写入 DO；
   首次打开后台会回补最近 30 天。注册数在注册成功时 +1，历史数据首次一次性回填。
   打开仪表盘只读 DO 快照，不扫描用户表、不产生 KV 写入。 */
function bjDayStr(ms = Date.now()) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function recentBjDays(n, endAgo = 0) {
  const count = Math.max(1, Math.floor(Number(n) || 1));
  const out = [];
  const now = Date.now();
  for (let i = count - 1 + endAgo; i >= endAgo; i--) out.push(bjDayStr(now - i * 86400000));
  return out;
}
function isoUtcSecond(ms) {
  return new Date(ms).toISOString().slice(0, 19) + "Z";
}

/** 拉取指定北京自然日（每项 YYYY-MM-DD）的 UV / 请求数 / 缓存命中率 */
async function fetchDailyTrafficFromCloudflare(env, dayList) {
  const token = String(env.CF_ANALYTICS_TOKEN || "").trim();
  const zone = String(env.CF_ZONE_ID || "").trim();
  const days = Array.isArray(dayList) ? dayList.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
  if (!token || !zone || !days.length || typeof fetch !== "function") return null;
  const safeZone = zone.replace(/[^a-zA-Z0-9_-]/g, "");
  const out = [];
  let okChunks = 0;
  for (let i = 0; i < days.length; i += 5) {
    const chunk = days.slice(i, i + 5);
    const fields = [];
    chunk.forEach((day, idx) => {
      const startMs = Date.parse(`${day}T00:00:00+08:00`);
      const from = isoUtcSecond(startMs);
      const to = isoUtcSecond(startMs + 86400000);
      fields.push(`v${idx}: httpRequestsAdaptiveGroups(limit: 10000, filter: { datetime_geq: "${from}", datetime_lt: "${to}" }) { dimensions { clientIp } }`);
      fields.push(`o${idx}: httpRequestsOverviewAdaptiveGroups(limit: 4, filter: { datetime_geq: "${from}", datetime_lt: "${to}" }) { sum { requests cachedBytes bytes } }`);
    });
    const query = `query { viewer { zones(filter: { zoneTag: "${safeZone}" }) { ${fields.join(" ")} } } }`;
    try {
      const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      if (!res.ok) continue;
      const data = await res.json().catch(() => null);
      if (!data || data.errors || !data.data) continue;
      const zoneData = data.data && data.data.viewer && data.data.viewer.zones && data.data.viewer.zones[0];
      if (!zoneData) continue;
      okChunks += 1;
      chunk.forEach((day, idx) => {
        const rows = zoneData[`v${idx}`];
        const ips = new Set();
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const ip = row && row.dimensions && row.dimensions.clientIp;
            if (ip) ips.add(ip);
          }
        }
        const sum = (zoneData[`o${idx}`] && zoneData[`o${idx}`][0] && zoneData[`o${idx}`][0].sum) || {};
        const bytes = Number(sum.bytes) || 0;
        const cachedBytes = Number(sum.cachedBytes) || 0;
        out.push({
          date: day,
          visitors: ips.size,
          requests: Math.max(0, Math.floor(Number(sum.requests) || 0)),
          cachedPercent: bytes > 0 ? Math.round((cachedBytes / bytes) * 1000) / 10 : null,
        });
      });
    } catch { /* 单个分块失败不影响其它日期 */ }
  }
  if (!okChunks) return null;
  out.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

/** 一次性把现有用户按 createdAt 汇总成每日注册数（只读 KV，不写 KV） */
async function seedAnalyticsSignups(env) {
  const idx = await readProfileIndex(env);
  const keys = idx.emails.slice(0, 2000).map((e) => `user:${e}`);
  const raws = keys.length ? await kvGetMany(env, keys) : [];
  const counts = {};
  for (const raw of raws) {
    if (!raw) continue;
    try {
      const user = JSON.parse(raw);
      const t = Date.parse(String((user && user.createdAt) || ""));
      if (!Number.isFinite(t)) continue;
      const day = bjDayStr(t);
      counts[day] = (counts[day] || 0) + 1;
    } catch { /* 单条用户损坏忽略 */ }
  }
  await billingCall(env, "analyticsSeedSignups", { counts, seededAt: new Date().toISOString() });
  return counts;
}

let analyticsRefreshInflight = null;
async function refreshDailyAnalytics(env, opts = {}) {
  if (!env || !env.BILLING) return null;
  if (analyticsRefreshInflight) return analyticsRefreshInflight;
  analyticsRefreshInflight = (async () => {
    let state = null;
    try {
      state = await billingCall(env, "analyticsGet", {});
    } catch { state = null; }
    const needBackfill = !state || !state.trafficBackfillAt;
    const backfillDays = Math.max(1, Math.min(90, Number(opts.backfillDays) || 3));
    const fetchDays = recentBjDays(needBackfill ? Math.max(backfillDays, 30) : backfillDays, 1);
    let trafficRows = null;
    try {
      trafficRows = await fetchDailyTrafficFromCloudflare(env, fetchDays);
    } catch { trafficRows = null; }
    if (trafficRows && trafficRows.length) {
      try {
        await billingCall(env, "analyticsMergeTraffic", {
          entries: trafficRows,
          markBackfill: needBackfill,
        });
      } catch { /* 下次再补 */ }
    }
    if (!state || !state.signupsSeededAt) {
      try { await seedAnalyticsSignups(env); } catch { /* 下次再补 */ }
    }
    return { fetchedDays: trafficRows ? trafficRows.length : 0, backfilled: needBackfill };
  })();
  try {
    return await analyticsRefreshInflight;
  } finally {
    analyticsRefreshInflight = null;
  }
}

/* ---------------- 一次性活动群发邮件（北京时间 2026-12-28 08:00 开始） ----------------
   通过现有阿里云 DirectMail 发送给所有有有效邮箱的注册账号（排除 *.local 内部占位地址）。
   08:00–08:20 窗口内由多个 cron 分批发送（每批最多 30 封，控制在免费版子请求上限内），
   进度写入 KV，已成功的不重复发；失败最多重试 3 次。 */
const MAIL_BROADCAST_KEY = "mail:broadcast:new-year-2027:v1";
const MAIL_BROADCAST_DUE_MS = Date.parse("2026-12-28T00:00:00.000Z"); // 2026-12-28 08:00 北京时间
const MAIL_BROADCAST_WINDOW_MS = 20 * 60 * 1000;
const MAIL_BROADCAST_BATCH = 30;
const MAIL_BROADCAST_CONCURRENCY = 5;
const MAIL_BROADCAST_SUBJECT = "SolHub 新年首投季：赞助位首投 5 折｜50% off your first sponsor slot";

function mailBroadcastText() {
  return `你好，

SolHub 正在做「新年首投季」活动：首次投放赞助位 5 折，活动到 1 月 7 日结束。

【活动时间】
2026-12-28 00:00 至 2027-01-07 24:00（北京时间）

【活动优惠】
· 首投 5 折：仅 7 天档，限前 12 名，每个账号一次
  顶部首位 1800 → 900 积分
  靠前推荐位 1500 → 750 积分
  标准位 1200 → 600 积分
· 买长送长：15 天送 5 天（共 20 天）；30 天送 12 天（共 42 天）
· 投放卡加赠：用 7 天投放卡投放，不扣积分，再送 3 天（共 10 天）

【怎么参加】
1. 打开 https://solhub.work/sponsor/
2. 在左栏或右栏点击一个空位
3. 选择时长和要展示的内容，支付后立即上线

赞助卡会出现在首页、产品、社区、活动、开发者等页面的左右栏固定位置，始终标注「赞助」，不影响自然排名。

活动规则与剩余名额：https://solhub.work/campaign/

不想再收到这类活动邮件？直接回复本邮件，或发邮件至 solhub@agent.qq.com 退订。

— SolHub
solhub.work

----------------------------------------

Hi,

SolHub is running a New Year First-Sponsor Campaign: 50% off your first sponsored slot, now through Jan 7.

Dates
Dec 28, 2026 00:00 – Jan 7, 2027 24:00 (UTC+8)

Offers
· 50% off your first 7-day slot — first 12 orders only, once per account
  Top slot: 1,800 → 900 pts
  Front slot: 1,500 → 750 pts
  Standard slot: 1,200 → 600 pts
· Longer plans: 15 days +5 free (20 total); 30 days +12 free (42 total)
· Sponsor card: use a 7-day card during the campaign for +3 extra days (10 total), no points deducted

How to join
1. Open https://solhub.work/sponsor/
2. Click any empty slot in the left or right rail
3. Pick a duration and what to feature, then pay — your card goes live right away

Sponsored cards appear in fixed rail slots across Home, Products, Community, Events and Developers pages, always labeled “Sponsored”, and never change organic ranking.

Rules & remaining quota: https://solhub.work/campaign/

Don't want campaign emails? Reply to this email or email solhub@agent.qq.com to opt out.

— SolHub
solhub.work`;
}

function mailBroadcastHtml() {
  const accent = "#E8752E";
  return `<div style="margin:0;padding:0;background:#f7f6f3">
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;max-width:560px;margin:0 auto;padding:28px 24px;color:#1a1a1a;background:#ffffff">
  <img src="https://solhub.work/solhub-mark.png?v=3" width="40" height="40" alt="SolHub" style="display:block;width:40px;height:40px;border-radius:10px;margin:0 0 16px;border:0">
  <h1 style="margin:0 0 6px;font-size:21px;line-height:1.4">新年首投季：首次投放赞助位 5 折</h1>
  <p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:#666">2026-12-28 00:00 至 2027-01-07 24:00（北京时间）</p>
  <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#333">你好，SolHub 正在做「新年首投季」活动：首次投放赞助位 5 折，活动到 1 月 7 日结束。</p>
  <div style="margin:0 0 16px;padding:14px 16px;background:#faf7f4;border:1px solid #f0dfd1;border-radius:10px;font-size:14px;line-height:1.8;color:#333">
    <strong>首投 5 折</strong>（仅 7 天档 · 限前 12 名 · 每个账号一次）<br>
    顶部首位 1800 → <strong>900 积分</strong><br>
    靠前推荐位 1500 → <strong>750 积分</strong><br>
    标准位 1200 → <strong>600 积分</strong>
  </div>
  <ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:1.8;color:#333">
    <li><strong>买长送长</strong>：15 天送 5 天（共 20 天）；30 天送 12 天（共 42 天）</li>
    <li><strong>投放卡加赠</strong>：用 7 天投放卡投放，不扣积分，再送 3 天（共 10 天）</li>
  </ul>
  <p style="margin:0 0 8px;font-size:14px;line-height:1.7;color:#333"><strong>怎么参加</strong></p>
  <ol style="margin:0 0 18px;padding-left:20px;font-size:14px;line-height:1.8;color:#333">
    <li>打开 <a href="https://solhub.work/sponsor/" style="color:${accent};text-decoration:none">solhub.work/sponsor</a></li>
    <li>在左栏或右栏点击一个空位</li>
    <li>选择时长和要展示的内容，支付后立即上线</li>
  </ol>
  <p style="margin:0 0 20px;font-size:13px;line-height:1.7;color:#666">赞助卡会出现在首页、产品、社区、活动、开发者等页面的左右栏固定位置，始终标注「赞助」，不影响自然排名。</p>
  <a href="https://solhub.work/sponsor/" style="display:inline-block;padding:10px 22px;background:${accent};color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:999px">去选位投放</a>
  <p style="margin:14px 0 0;font-size:12px;line-height:1.6;color:#888">活动规则与剩余名额：<a href="https://solhub.work/campaign/" style="color:${accent};text-decoration:none">solhub.work/campaign</a></p>
  <div style="margin:22px 0;border-top:1px solid #eee"></div>
  <h2 style="margin:0 0 6px;font-size:18px;line-height:1.4">New Year First-Sponsor Campaign: 50% off your first sponsored slot</h2>
  <p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:#666">Dec 28, 2026 00:00 – Jan 7, 2027 24:00 (UTC+8)</p>
  <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#333">Hi, SolHub is running a New Year First-Sponsor Campaign: 50% off your first sponsored slot, now through Jan 7.</p>
  <div style="margin:0 0 16px;padding:14px 16px;background:#faf7f4;border:1px solid #f0dfd1;border-radius:10px;font-size:14px;line-height:1.8;color:#333">
    <strong>50% off your first 7-day slot</strong> (first 12 orders only · once per account)<br>
    Top slot: 1,800 → <strong>900 pts</strong><br>
    Front slot: 1,500 → <strong>750 pts</strong><br>
    Standard slot: 1,200 → <strong>600 pts</strong>
  </div>
  <ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:1.8;color:#333">
    <li><strong>Longer plans</strong>: 15 days +5 free (20 total); 30 days +12 free (42 total)</li>
    <li><strong>Sponsor card</strong>: use a 7-day card during the campaign for +3 extra days (10 total), no points deducted</li>
  </ul>
  <p style="margin:0 0 8px;font-size:14px;line-height:1.7;color:#333"><strong>How to join</strong></p>
  <ol style="margin:0 0 18px;padding-left:20px;font-size:14px;line-height:1.8;color:#333">
    <li>Open <a href="https://solhub.work/sponsor/" style="color:${accent};text-decoration:none">solhub.work/sponsor</a></li>
    <li>Click any empty slot in the left or right rail</li>
    <li>Pick a duration and what to feature, then pay — your card goes live right away</li>
  </ol>
  <p style="margin:0 0 20px;font-size:13px;line-height:1.7;color:#666">Sponsored cards appear in fixed rail slots across Home, Products, Community, Events and Developers pages, always labeled “Sponsored”, and never change organic ranking.</p>
  <a href="https://solhub.work/sponsor/" style="display:inline-block;padding:10px 22px;background:${accent};color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:999px">Pick a slot</a>
  <p style="margin:14px 0 0;font-size:12px;line-height:1.6;color:#888">Rules &amp; remaining quota: <a href="https://solhub.work/campaign/" style="color:${accent};text-decoration:none">solhub.work/campaign</a></p>
  <div style="margin:22px 0 8px;border-top:1px solid #eee"></div>
  <p style="margin:0;font-size:12px;line-height:1.7;color:#999">不想再收到这类活动邮件？直接回复本邮件，或发邮件至 solhub@agent.qq.com 退订。<br>Don't want campaign emails? Reply to this email or email solhub@agent.qq.com to opt out.</p>
  <p style="margin:8px 0 0;font-size:12px;line-height:1.6;color:#999">— SolHub · <a href="https://solhub.work/" style="color:#999;text-decoration:underline">solhub.work</a></p>
</div>
</div>`;
}

async function runMailBroadcast(env) {
  const now = Date.now();
  if (!env || !env.PROFILES) return null;
  if (now < MAIL_BROADCAST_DUE_MS || now >= MAIL_BROADCAST_DUE_MS + MAIL_BROADCAST_WINDOW_MS) return null;
  let state = null;
  try {
    state = await kvGetJSON(env, MAIL_BROADCAST_KEY, null);
  } catch { state = null; }
  state = state && typeof state === "object" ? state : {};
  if (state.doneAt) return state;
  const sent = state.sent && typeof state.sent === "object" ? { ...state.sent } : {};
  const failed = state.failed && typeof state.failed === "object" ? { ...state.failed } : {};

  const idx = await readProfileIndex(env);
  const recipients = [];
  const seen = new Set();
  for (const raw of (Array.isArray(idx && idx.emails) ? idx.emails : [])) {
    const email = String(raw || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    /* 内部占位邮箱（*.local）无法投递，跳过避免硬退信 */
    if (/\.local$/i.test(email.split("@")[1] || "")) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    recipients.push(email);
  }
  const pending = recipients.filter((email) => {
    if (sent[email]) return false;
    const f = failed[email];
    return !(f && Number(f.attempts) >= 3);
  });
  if (!pending.length) {
    const done = recipients.every((email) => sent[email]);
    const next = {
      ...state,
      recipients: recipients.length,
      sent,
      failed,
      updatedAt: new Date().toISOString(),
      ...(done ? { doneAt: state.doneAt || new Date().toISOString() } : {}),
    };
    await kvPutJSON(env, MAIL_BROADCAST_KEY, next);
    return next;
  }

  const batch = pending.slice(0, MAIL_BROADCAST_BATCH);
  const html = mailBroadcastHtml();
  const text = mailBroadcastText();
  let cursor = 0;
  const worker = async () => {
    while (cursor < batch.length) {
      const email = batch[cursor++];
      const res = await sendMail(env, { to: email, subject: MAIL_BROADCAST_SUBJECT, html, text });
      if (res && res.ok) {
        sent[email] = new Date().toISOString();
        delete failed[email];
      } else {
        const prev = failed[email] && typeof failed[email] === "object" ? failed[email] : {};
        failed[email] = {
          at: new Date().toISOString(),
          error: (res && res.error) || "send failed",
          attempts: (Number(prev.attempts) || 0) + 1,
        };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAIL_BROADCAST_CONCURRENCY, batch.length) }, () => worker()));
  const allDone = recipients.every((email) => sent[email]);
  const next = {
    ...state,
    startedAt: state.startedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    recipients: recipients.length,
    sent,
    failed,
    ...(allDone ? { doneAt: new Date().toISOString() } : {}),
  };
  await kvPutJSON(env, MAIL_BROADCAST_KEY, next);
  console.log(`[broadcast] sent=${Object.keys(sent).length}/${recipients.length} failed=${Object.keys(failed).length}`);
  return next;
}

/* ---------------- 新年礼物邮件提醒（未领取用户） ----------------
   分批发送，进度记在账务 DO（不写 KV）；每封邮件提醒用户去站内通知页领取 500 积分。 */
const GIFT_MAIL_SUBJECT = "你的 500 积分新年礼物还没领（1 月 11 日前有效）";

function giftMailText() {
  return `你好，

SolHub 给你准备了一份 500 积分的新年礼物，目前还没有领取。

领取方式：登录 SolHub 后打开站内通知页：
https://solhub.work/notifications/
点击「领取 500 积分」即可直接到账。

有效期至 2027 年 1 月 11 日 23:59（北京时间），过期作废。

顺便邀请你参加「新年第一颗果实」：活动期间提交并通过的产品会进入专题，并在首页露出。
活动详情：https://solhub.work/events/detail/?slug=2027-maqsld

不想再收到这类活动邮件？直接回复本邮件，或发邮件至 solhub@agent.qq.com 退订。

— SolHub
solhub.work`;
}

function giftMailHtml() {
  const accent = "#E8752E";
  return `<div style="margin:0;padding:0;background:#f7f6f3">
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;max-width:560px;margin:0 auto;padding:28px 24px;color:#1a1a1a;background:#ffffff">
  <img src="https://solhub.work/solhub-mark.png?v=3" width="40" height="40" alt="SolHub" style="display:block;width:40px;height:40px;border-radius:10px;margin:0 0 16px;border:0">
  <h1 style="margin:0 0 6px;font-size:21px;line-height:1.4">你的 500 积分新年礼物还没领</h1>
  <p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:#666">有效期至 2027 年 1 月 11 日 23:59（北京时间）</p>
  <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#333">你好，SolHub 给每位认证用户准备了一份 500 积分的新年礼物，目前显示还没有领取。</p>
  <div style="margin:0 0 16px;padding:14px 16px;background:#faf7f4;border:1px solid #f0dfd1;border-radius:10px;font-size:14px;line-height:1.8;color:#333">
    <strong>领取方式</strong><br>
    1. 登录 <a href="https://solhub.work/" style="color:${accent};text-decoration:none">SolHub</a><br>
    2. 打开站内通知页 <a href="https://solhub.work/notifications/" style="color:${accent};text-decoration:none">solhub.work/notifications</a><br>
    3. 点击「领取 500 积分」，积分立即到账
  </div>
  <a href="https://solhub.work/notifications/" style="display:inline-block;padding:10px 22px;background:${accent};color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:999px">去领取 500 积分</a>
  <p style="margin:14px 0 0;font-size:12px;line-height:1.6;color:#888">有效期至 1 月 11 日，过期作废；每个账号限领一次。</p>
  <div style="margin:22px 0;border-top:1px solid #eee"></div>
  <h2 style="margin:0 0 8px;font-size:17px;line-height:1.4">顺便邀请你参加「新年第一颗果实」</h2>
  <p style="margin:0 0 14px;font-size:14px;line-height:1.7;color:#333">活动期间提交并通过的产品会进入「新年第一颗果实」专题，在首页露出。</p>
  <a href="https://solhub.work/events/detail/?slug=2027-maqsld" style="color:${accent};font-size:13px;text-decoration:none">查看活动详情 →</a>
  <div style="margin:22px 0 8px;border-top:1px solid #eee"></div>
  <p style="margin:0;font-size:12px;line-height:1.7;color:#999">不想再收到这类活动邮件？直接回复本邮件，或发邮件至 solhub@agent.qq.com 退订。<br>— SolHub · <a href="https://solhub.work/" style="color:#999;text-decoration:underline">solhub.work</a></p>
</div>
</div>`;
}

async function runGiftMailBatch(env, limit = 25) {
  const idx = await readProfileIndex(env);
  const recipients = [];
  const seen = new Set();
  for (const raw of Array.isArray(idx && idx.emails) ? idx.emails : []) {
    const email = String(raw || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    if (/\.local$/i.test(email.split("@")[1] || "")) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    recipients.push(email);
  }
  let state = {};
  try {
    const r = await billingCall(env, "mailGiftGet", {});
    state = (r && r.state) || {};
  } catch { state = {}; }
  const sent = state.sent && typeof state.sent === "object" ? { ...state.sent } : {};
  const failed = state.failed && typeof state.failed === "object" ? { ...state.failed } : {};
  const pending = recipients.filter((email) => {
    if (sent[email]) return false;
    const f = failed[email];
    return !(f && Number(f.attempts) >= 3);
  });
  if (!pending.length) {
    const allDone = recipients.every((e) => sent[e]);
    return {
      ok: true,
      done: allDone,
      recipients: recipients.length,
      pendingBefore: 0,
      batchSent: 0,
      batchFailed: 0,
      sentCount: Object.keys(sent).length,
      failedCount: Object.keys(failed).length,
      failedSample: Object.keys(failed).slice(0, 5),
    };
  }
  const batchSize = Math.max(1, Math.min(25, Math.floor(Number(limit) || 25)));
  const batch = pending.slice(0, batchSize);
  const html = giftMailHtml();
  const text = giftMailText();
  let cursor = 0;
  let batchSent = 0;
  let batchFailed = 0;
  let quotaStopped = false;
  const worker = async () => {
    while (cursor < batch.length) {
      const email = batch[cursor++];
      const res = await sendMail(env, { to: email, subject: GIFT_MAIL_SUBJECT, html, text });
      if (res && res.ok) {
        sent[email] = new Date().toISOString();
        delete failed[email];
        batchSent += 1;
      } else {
        if (res && res.quota) quotaStopped = true;
        const prev = failed[email] && typeof failed[email] === "object" ? failed[email] : {};
        failed[email] = {
          at: new Date().toISOString(),
          error: (res && res.error) || "send failed",
          detail: (res && res.detail) || "",
          attempts: (Number(prev.attempts) || 0) + 1,
        };
        batchFailed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, batch.length) }, () => worker()));
  const done = recipients.every((e) => sent[e]);
  try {
    await billingCall(env, "mailGiftSet", { state: { sent, failed } });
  } catch { /* 进度写失败下次重发前可能重复，但不阻断本次发送 */ }
  console.log(`[gift-mail] batch sent=${batchSent} failed=${batchFailed} totalSent=${Object.keys(sent).length}/${recipients.length}`);
  return {
    ok: true,
    done,
    quotaStopped,
    recipients: recipients.length,
    pendingBefore: pending.length,
    batchSent,
    batchFailed,
    sentCount: Object.keys(sent).length,
    failedCount: Object.keys(failed).length,
    failedSample: Object.keys(failed).slice(0, 5),
  };
}

async function runScheduledVerification(env) {
  if (!env || !env.PROFILES) return { checked: 0, verified: 0 };
  const community = await readCommunity(env);
  if (!Array.isArray(community)) return { checked: 0, verified: 0 };
  const attempts = (await kvGetJSON(env, AUTO_VERIFY_ATTEMPTS_KEY, {})) || {};
  const now = Date.now();

  const candidates = community
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => needsAutoVerify(p) && p.websiteUrl)
    .sort((a, b) => {
      const at = Number(attempts[a.p.slug] || 0);
      const bt = Number(attempts[b.p.slug] || 0);
      if (at !== bt) return at - bt; // 从未尝试过的排最前
      return String(b.p.publishedAt || "").localeCompare(String(a.p.publishedAt || "")); // 最新收录优先
    })
    .slice(0, AUTO_VERIFY_BATCH);

  let changed = 0;
  const stamp = new Date().toISOString().slice(0, 10);
  const passed = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < candidates.length) {
      const { p } = candidates[cursor++];
      attempts[p.slug] = now;
      const probe = await probeWebsiteReachable(p.websiteUrl);
      if (probe.ok) passed.push({ slug: p.slug, status: probe.status });
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(AUTO_VERIFY_CONCURRENCY, candidates.length) }, () => worker()),
  );

  /* 探测期间可能有用户编辑/提交：重新读一份最新社区目录再按 slug 合并，
     只改核验状态字段，避免整表覆盖掉并发写入。 */
  let latest = community;
  if (passed.length > 0) {
    try {
      latest = await readCommunity(env);
      if (!Array.isArray(latest) || !latest.length) latest = community;
    } catch { latest = community; }
    const bySlug = new Map(passed.map((x) => [x.slug, x]));
    for (const p of latest) {
      if (!p || !bySlug.has(p.slug)) continue;
      const hit = bySlug.get(p.slug);
      if (!needsAutoVerify(p)) continue;
      p.verificationStatus = "verified";
      p.verificationMethod = `${AUTO_VERIFY_METHOD_PREFIX}官网可正常打开（HTTP ${hit.status}）`;
      p.verifiedAt = stamp;
      p.verifiedBy = "solhub-cron";
      changed += 1;
    }
  }

  if (changed > 0) {
    await kvPutJSON(env, KV_COMMUNITY, latest);
    try {
      await syncCommunityToRepo(
        env,
        latest,
        `chore: auto-verify ${changed} reachable product(s)`,
      );
    } catch { /* 仓库同步失败不影响 KV 主存储 */ }
  }

  /* 只保留仍需核验产品的尝试时间，避免记录表无限膨胀；没有候选时不重复写 */
  const still = new Set(
    latest.filter((p) => needsAutoVerify(p) && p.websiteUrl).map((p) => p.slug),
  );
  const nextAttempts = {};
  for (const [slug, ts] of Object.entries(attempts)) {
    if (still.has(slug)) nextAttempts[slug] = ts;
  }
  if (candidates.length > 0) {
    try {
      await kvPutJSON(env, AUTO_VERIFY_ATTEMPTS_KEY, nextAttempts);
    } catch { /* 尝试记录写失败不影响本次核验结果 */ }
  }

  return { checked: candidates.length, verified: changed };
}

export default {
  async scheduled(event, env, ctx) {
    const cron = String((event && event.cron) || "");
    const tasks = [];
    /* 每日核验（0 6 * * * / 北京时间 14:00） */
    if (cron === "0 6 * * *") {
      tasks.push(
        runScheduledVerification(env).catch((err) => {
          console.error("[auto-verify] 定时核验失败:", err && err.message ? err.message : err);
        }),
      );
    } else if (cron === "0 * * * *") {
      /* 每小时整点：名录快照 + 全站流量快照（只做一次整包扫描并写单键） */
      tasks.push(
        refreshCreatorsSnapshot(env, String(env.SITE_ORIGIN || SITE_BASE))
          .then((snap) => {
            console.log(`[creators] snapshot refreshed: users=${snap.list.length}`);
          })
          .catch((err) => {
            console.error("[creators] 快照刷新失败:", err && err.message ? err.message : err);
          }),
        (async () => {
          const { fresh } = await readSiteTrafficSnapshot(env);
          if (fresh) return;
          const snap = await refreshSiteTraffic(env);
          if (snap) console.log(`[traffic] site snapshot refreshed: visitors=${snap.visitors}`);
        })().catch((err) => {
          console.error("[traffic] 流量快照刷新失败:", err && err.message ? err.message : err);
        }),
      );
    }
    /* 每日访客 / 注册仪表盘：北京时间 00:10（UTC 16:10）汇总昨日完整数据并回补近 3 天 */
    if (cron === "10 16 * * *") {
      tasks.push(
        refreshDailyAnalytics(env, { backfillDays: 3 })
          .then((r) => {
            if (r) console.log(`[analytics] daily refreshed: fetched=${r.fetchedDays} backfill=${r.backfilled}`);
          })
          .catch((err) => {
            console.error("[analytics] 每日汇总失败:", err && err.message ? err.message : err);
          }),
      );
    }
    /* 活动群发：08:00 整点随每小时任务开始，额外 08:02/08:04/08:06/08:08（UTC 00:02/04/06/08）
       的 trigger 继续分批发送；不在活动窗口内时直接跳过。 */
    if (cron !== "0 6 * * *") {
      tasks.push(
        runMailBroadcast(env).catch((err) => {
          console.error("[broadcast] 群发任务失败:", err && err.message ? err.message : err);
        }),
      );
    }
    const run = Promise.all(tasks);
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(run);
    else await run;
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/products/")) {
      const page = await serveProductPage(request, env);
      return withSecurityHeaders(page);
    }
    const incoming = stripApiPrefix(request);
    const response = url.pathname === "/mcp" || url.pathname === "/mcp/"
      ? await handleMcp(incoming, env, ctx, handleApi)
      : await handleApi(incoming, env, ctx);
    return withSecurityHeaders(response);
  },

};

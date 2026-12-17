import { API_BASE } from "@/lib/api-base";

/** 后端 API 源，用于 CSP connect-src/frame-src，跟随 PUBLIC_SOLHUB_API 配置。
 *  默认为同源 /api（由 Worker 路由接管），此时无需额外列源 —— 'self' 已覆盖。 */
function apiOrigin(): string {
  try {
    const url = new URL(API_BASE);
    /* 相对路径会以当前文档为 base 解析出 origin，和 'self' 重复，直接留空 */
    return API_BASE.startsWith("/") ? "" : url.origin;
  } catch {
    return "";
  }
}

const API_ORIGIN = apiOrigin();
const GOOGLE_ADS = [
  "https://pagead2.googlesyndication.com",
  "https://*.googlesyndication.com",
  "https://*.doubleclick.net",
  "https://*.google.com",
  "https://*.adtrafficquality.google",
].join(" ");

/* 接口默认同源 /api（Worker 路由），此时 API_ORIGIN 为空串，由 'self' 覆盖；
   MCP 与图标仍可能走 *.solyoung.top，所以那条保留。 */
const CONNECT_SRC = ["'self'", API_ORIGIN, "https://*.solyoung.top", GOOGLE_ADS].filter(Boolean).join(" ");
const FRAME_SRC = ["'self'", API_ORIGIN, GOOGLE_ADS].filter(Boolean).join(" ");

/** 静态站（GitHub Pages 不支持自定义响应头）通过 meta CSP 做基础约束。 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${GOOGLE_ADS}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src ${CONNECT_SRC}`,
  `frame-src ${FRAME_SRC}`,
  "media-src 'self' data: blob: https:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

export const REFERRER_POLICY = "strict-origin-when-cross-origin";
export const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";

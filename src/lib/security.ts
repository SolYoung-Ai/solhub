import { API_BASE } from "@/lib/api-base";

/** 后端 API 源，用于 CSP connect-src/frame-src，跟随 PUBLIC_SOLHUB_API 配置。 */
function apiOrigin(): string {
  try {
    return new URL(API_BASE).origin;
  } catch {
    return "https://solhub-auth.solyoung.top";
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

/** 静态站（GitHub Pages 不支持自定义响应头）通过 meta CSP 做基础约束。 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${GOOGLE_ADS}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${API_ORIGIN} https://*.solyoung.top ${GOOGLE_ADS}`,
  `frame-src 'self' ${API_ORIGIN} ${GOOGLE_ADS}`,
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

/**
 * 认证服务接口基址
 * =================
 *
 * 全站只有一个地方需要知道「后端在哪」—— 集中在这里，避免各处硬编码域名。
 *
 * 2026-12-01 起后端全部在 Cloudflare Worker（solhub-auth.solyoung.top）：
 * KV 业务数据（目录/社区/活动/钱包/会话）统一存 CF KV，登录与写操作同域。
 *
 * 2026-12-17 起改为**同源 /api**：Worker 用 route `solhub.work/api/*` 接管这个前缀，
 * 内部再剥掉 /api 按原来的根路径路由。
 * 原因：solhub-auth.solyoung.top 是另一个域，国内访客每次请求都要为它单独做
 * DNS + TCP + TLS 握手（跨境 2–3 个 RTT，0.5–1s），丢包时整块数据区直接显示
 * 「加载失败」。同源后复用主站已建立的连接，也没有 CORS 预检。
 *
 * 需要指向别的环境时，用 PUBLIC_SOLHUB_API 环境变量覆盖（构建期注入）。
 */
export const API_BASE = (import.meta.env.PUBLIC_SOLHUB_API as string | undefined) || "/api";

/** 去掉末尾斜杠，方便后面直接拼路径 */
export function base(): string {
  return API_BASE.replace(/\/$/, "");
}

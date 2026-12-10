/**
 * 认证服务接口基址
 * =================
 *
 * 全站只有一个地方需要知道「后端在哪」—— 集中在这里，避免各处硬编码域名。
 *
 * 2026-12-01 起后端全部在 Cloudflare Worker（solhub-auth.solyoung.top）：
 * KV 业务数据（目录/社区/活动/钱包/会话）统一存 CF KV，登录与写操作同域。
 *
 * 路径说明：Worker 路由直接挂在根路径（/me、/catalog、/updates ...），不带 /api 前缀。
 *
 * 需要指向别的环境时，用 PUBLIC_SOLHUB_API 环境变量覆盖（构建期注入）。
 */
export const API_BASE =
  (import.meta.env.PUBLIC_SOLHUB_API as string | undefined) ||
  "https://solhub-auth.solyoung.top";

/** 去掉末尾斜杠，方便后面直接拼路径 */
export function base(): string {
  return API_BASE.replace(/\/$/, "");
}

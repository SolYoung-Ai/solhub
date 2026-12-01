/**
 * 认证服务接口基址
 * =================
 *
 * 全站只有一个地方需要知道「后端在哪」—— 集中在这里，避免各处硬编码域名。
 *
 * 2026-12-01 起后端全部在 Cloudflare Worker（solhub-auth.solyoung.top）：
 * KV 业务数据（目录/社区/活动/钱包/会话）统一存 CF KV，登录、写操作、热点同域。
 *
 * 路径说明：Worker 路由直接挂在根路径（/me、/catalog、/hot ...），不带 /api 前缀。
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

/**
 * 热点接口基址（可以是另一个后端）
 * ================================
 *
 * /hot 是纯读接口：数据每 15 分钟由定时任务整批覆盖，读慢了只是内容旧一点，
 * 不涉及登录态和写入，所以 historically 允许单独指向另一个后端。
 * 2026-12-01 起全站已统一到 Cloudflare Worker，这个变量只作兼容保留。
 *
 * 默认回退到 API_BASE —— 没配置时就是单后端。
 */
export const HOT_API_BASE =
  (import.meta.env.PUBLIC_SOLHUB_HOT_API as string | undefined) || API_BASE;

export function hotBase(): string {
  return HOT_API_BASE.replace(/\/$/, "");
}

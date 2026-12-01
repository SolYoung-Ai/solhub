/**
 * 认证服务接口基址
 * =================
 *
 * 全站只有一个地方需要知道「后端在哪」—— 集中在这里，避免各处硬编码域名。
 *
 * 2026-12-01 起后端全部回到 Cloudflare Worker（solhub-auth.solyoung.top）：
 * 用户不续费 CloudBase，KV 业务数据（目录/社区/活动/钱包/会话）已完整迁到 CF KV，
 * 因此登录、写操作、热点统一走同源 API，CloudBase 只作为历史备份不再调用。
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
 * /hot 是纯读接口：数据每 30 分钟由定时任务整批覆盖，读慢了只是内容旧一点，
 * 不涉及登录态和写入。所以它可以单独指向 Cloudflare Worker（境外节点便宜），
 * 而登录、报名、钱包这些必须走 CloudBase 上海（快、稳）。
 *
 * 默认回退到 API_BASE —— 没配置时就还是单后端，行为与以前完全一致。
 */
export const HOT_API_BASE =
  (import.meta.env.PUBLIC_SOLHUB_HOT_API as string | undefined) || API_BASE;

export function hotBase(): string {
  return HOT_API_BASE.replace(/\/$/, "");
}

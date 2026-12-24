/**
 * 全站公开统计口径（/stats/public）。
 *
 * 口径：
 * - registeredUsers：邮箱注册账号（含官方 / 编辑部，与名录列表一致）
 * - developers：其中已提交产品的账号
 * - products：用户提交与编辑部自动收录分开计数，排除 hidden
 *
 * 首页与开发者名录共用服务端同一份 creatorsList / community 数据源，
 * 不在前端用产品作者名去重瞎算。
 */

import { base } from "@/lib/api-base";

export interface PublicProductStats {
  total: number;
  indie: number;
  company: number;
  official?: number;
  userSubmitted: number;
  editorial: number;
  indieUserSubmitted: number;
  indieEditorial: number;
}

export interface PublicSiteStats {
  registeredUsers: number;
  developers: number;
  officialAccounts: number;
  /** 已认证开发者（不含官方 / 编辑部账号） */
  verifiedDevelopers?: number;
  products: PublicProductStats;
}

let inflight: Promise<PublicSiteStats | null> | null = null;

export async function fetchPublicStats(timeoutMs = 8000): Promise<PublicSiteStats | null> {
  if (inflight) return inflight;
  inflight = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${base()}/stats/public`, { cache: "no-store", signal: ctrl.signal });
      if (!res.ok) return null;
      const data = (await res.json()) as { ok?: boolean; stats?: PublicSiteStats };
      const s = data && data.stats;
      if (!s || typeof s.registeredUsers !== "number" || typeof s.developers !== "number") return null;
      return s;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();
  const out = await inflight;
  /* 失败不清缓存的话下次挂载会永远拿到 null；清掉让页面刷新/重新挂载时重试 */
  if (!out) inflight = null;
  return out;
}

/**
 * 赞助位曝光 / 点击统计（前端侧）。
 *
 * - 曝光：卡片进入视口后上报，同一页面同一广告位只排队一次；
 *   同一页面的多张卡合并成一个批量请求，减少服务端事务次数。
 * - 点击：广告链接被点击时立即上报，keepalive 保证跳转后请求仍发出。
 * - 全部 fire-and-forget，统计失败不影响页面展示与跳转。
 * - 服务端按访客摘要 + 10 分钟窗口去重，不信任前端自报的访客 id。
 */

import { base } from "@/lib/api-base";

const pending = new Set<string>();
const sent = new Set<string>();
let timer: number | null = null;

function pagePath(): string {
  if (typeof window === "undefined") return "/";
  return (window.location.pathname || "/").slice(0, 120);
}

function flushImpressions(): void {
  if (typeof window === "undefined") return;
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
  const ids = [...pending];
  pending.clear();
  if (ids.length === 0) return;
  try {
    void fetch(`${base()}/stats/sponsor/impression`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids, page: pagePath() }),
      keepalive: true,
      credentials: "omit",
    }).catch(() => {});
  } catch {
    /* 统计失败不影响页面 */
  }
}

/** 把一张已进入视口的赞助卡加入曝光队列（350ms 内合并同页多张卡） */
export function queueSponsorImpression(id: string): void {
  if (!id || typeof window === "undefined") return;
  const key = `${id}@${pagePath()}`;
  if (sent.has(key)) return;
  sent.add(key);
  pending.add(id);
  if (timer === null) {
    timer = window.setTimeout(flushImpressions, 350);
  }
}

/** 记一次赞助卡点击 */
export function recordSponsorClick(id: string): void {
  if (!id || typeof window === "undefined") return;
  try {
    void fetch(`${base()}/stats/sponsor/click`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
      keepalive: true,
      credentials: "omit",
    }).catch(() => {});
  } catch {
    /* 统计失败不影响跳转 */
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushImpressions);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushImpressions();
  });
}

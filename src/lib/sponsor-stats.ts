/**
 * 赞助位点击统计（前端侧）。
 *
 * 只统计真实点击：页面加载 / 卡片进入视口不再发任何请求，避免每次页面浏览
 * 都多一次 Worker 请求 + KV 读取 + DO 写入。
 * 点击时 keepalive 上报，统计失败不影响跳转；同一浏览器 10 分钟内同一广告
 * 只上报一次，服务端仍会按访客摘要再做一次 10 分钟去重。
 */

import { base } from "@/lib/api-base";

const CLICK_DEDUPE_MS = 10 * 60 * 1000;

export function recordSponsorClick(id: string): void {
  if (!id || typeof window === "undefined") return;
  try {
    const key = `solhub:sp:clk:${id}`;
    const prev = Number(window.sessionStorage.getItem(key) || 0);
    if (prev > 0 && Date.now() - prev < CLICK_DEDUPE_MS) return;
    window.sessionStorage.setItem(key, String(Date.now()));
  } catch {
    /* 隐私模式 / 存储被禁：照常上报，服务端会去重 */
  }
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

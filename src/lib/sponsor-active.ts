/**
 * 当前在投的赞助卡（桌面左右栏 / 移动端横向赞助条共用）。
 *
 * 同页多个赞助位组件共享一次 /sponsor/active 请求（5 秒内复用），
 * 切回标签页时强制刷新一次，避免位置被买走后还显示旧空位。
 */

import { base } from "@/lib/api-base";

export interface SponsorAd {
  id: string;
  name: string;
  desc: string;
  /** 英文介绍：英文 / 日 / 韩站用这份，没填回落 desc */
  descEn?: string;
  icon: string;
  url: string;
  ownerHandle: string;
  side?: "left" | "right";
}

export interface ActiveSponsorData {
  ads: SponsorAd[];
  slots: number;
}

export const MAX_SLOTS = 6;

let activeCache: (ActiveSponsorData & { at: number }) | null = null;
let activeInflight: Promise<ActiveSponsorData | null> | null = null;

export function loadActive(force = false): Promise<ActiveSponsorData | null> {
  if (!force && activeCache && Date.now() - activeCache.at < 5000) {
    return Promise.resolve({ ads: activeCache.ads, slots: activeCache.slots });
  }
  if (activeInflight) return activeInflight;
  activeInflight = fetch(`${base()}/sponsor/active`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data) return null;
      const next: ActiveSponsorData = {
        ads: Array.isArray(data.ads) ? data.ads.filter((a: SponsorAd) => a && a.name) : [],
        slots: Number(data.slots) > 0 ? Number(data.slots) : MAX_SLOTS,
      };
      activeCache = { ...next, at: Date.now() };
      return next;
    })
    .catch(() => null)
    .finally(() => {
      activeInflight = null;
    });
  return activeInflight;
}

/**
 * 当前在投的赞助卡（桌面左右栏 / 移动端横向赞助条共用）。
 *
 * 同页多个赞助位组件共享一次 /sponsor/active 请求（5 秒内复用），
 * 切回标签页时强制刷新一次，避免位置被买走后还显示旧空位。
 */

import { base } from "@/lib/api-base";

export type AdTargetType = "product" | "developer" | "event" | "bounty";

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
  /** 每栏固定位置 1–6（1 = 最上方） */
  pos?: number;
  tier?: string;
  targetType?: AdTargetType;
}

export function normalizeAdTargetType(v: unknown): AdTargetType {
  return v === "developer" || v === "event" || v === "bounty" ? v : "product";
}

/** 卡片按钮文案按投放类型区分：产品「访问」/ 开发者「查看主页」/ 活动「查看活动」/ 悬赏「查看悬赏」 */
export function adCtaLabel(type: AdTargetType | string | undefined, en: boolean): string {
  const t = normalizeAdTargetType(type);
  if (en) {
    return t === "event" ? "View event" : t === "developer" ? "View profile" : t === "bounty" ? "View bounty" : "Visit";
  }
  return t === "event" ? "查看活动" : t === "developer" ? "查看主页" : t === "bounty" ? "查看悬赏" : "访问";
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

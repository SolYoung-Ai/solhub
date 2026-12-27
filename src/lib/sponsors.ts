/**
 * 赞助位客户端。
 *
 * 口径与 worker 的 /ads/* 一致：
 *   - 左右两栏各 6 个固定位置（pos 1 = 最上方，越上越贵、左右同价）；
 *   - 位置分三档（顶部首位 / 靠前推荐位 / 标准位），时长 7 / 15 / 30 天；
 *   - 只能管理自己名下的位置（后端按 owner 校验，前端只是不给入口）。
 *
 * 注意：文件名不用 ads.ts —— 那个已经是 Google AdSense 的配置模块。
 */

import { request } from "@/lib/net";
import { base } from "@/lib/api-base";

export interface AdOption {
  slug: string;
  name: string;
  desc: string;
  icon: string;
  url: string;
}

export interface AdStats {
  /** 累计真实点击（同一访客 10 分钟内去重）；不做曝光埋点 */
  clicks: number;
}

export interface AdSlot {
  id: string;
  slug: string;
  name: string;
  desc: string;
  /** 英文介绍：英文/日/韩站显示这份，没填回落中文 desc */
  descEn?: string;
  icon: string;
  url: string;
  owner?: string;
  ownerHandle?: string;
  startAt: string;
  endAt: string;
  createdAt: string;
  offlineAt?: string;
  /** 展示栏位：left = 左栏，right = 右栏（缺省按右栏） */
  side?: "left" | "right";
  /** 每栏固定位置 1–6（1 = 最上方，价格最高） */
  pos?: number;
  tier?: string;
  /** 投放内容类型：产品 / 开发者主页 / 活动 / 悬赏（缺省按产品） */
  targetType?: "product" | "developer" | "event" | "bounty";
  days?: number;
  price?: number;
  /** live = 正在展示，ended = 到期，offline = 主动下架 */
  status?: "live" | "ended" | "offline";
  daysLeft?: number;
  /** 该赞助位累计点击统计（/sponsor/mine 返回） */
  stats?: AdStats;
}

export interface AdPackage {
  days: number;
  price: number;
}

export interface AdTier {
  key: string;
  minPos: number;
  maxPos: number;
  packages: AdPackage[];
}

export interface AdsMineData {
  price: number;
  days: number;
  tiers?: AdTier[];
  packages?: AdPackage[];
  balance: number;
  available: number;
  stats?: AdStats;
  ads: AdSlot[];
  options: AdOption[];
}

export type AdsResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: "unauth" | "forbidden" | "net" | "error"; error?: string };

async function call<T>(path: string, init?: RequestInit): Promise<AdsResult<T>> {
  try {
    const res = await request(`${base()}${path}`, { cache: "no-store", ...init }, { retries: 0 });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Record<string, unknown>;
    if (res.status === 401) return { ok: false, reason: "unauth", error: data.error };
    if (res.status === 403) return { ok: false, reason: "forbidden", error: data.error || "只能管理自己投放的赞助位" };
    if (!res.ok || data.ok === false) return { ok: false, reason: "error", error: data.error || `请求失败（${res.status}）` };
    return { ok: true, data: data as unknown as T };
  } catch {
    return { ok: false, reason: "net", error: "网络错误，请稍后重试" };
  }
}

const post = <T>(path: string, body: Record<string, unknown>) =>
  call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const fetchMyAds = () => call<AdsMineData>("/sponsor/mine");

export const renewAd = (id: string) => post<{ slot: AdSlot; balance: number; message: string }>("/sponsor/renew", { id });

export const updateAdDesc = (id: string, desc: string, descEn?: string) =>
  post<{ slot: AdSlot; message: string }>("/sponsor/update", descEn === undefined ? { id, desc } : { id, desc, descEn });

export const offlineAd = (id: string) => post<{ slot: AdSlot; message: string }>("/sponsor/offline", { id });

/** 删除自己投放过的记录：只删列表项，积分不退；投放中的要先下架 */
export const deleteAd = (id: string) => post<{ message: string }>("/sponsor/delete", { id });

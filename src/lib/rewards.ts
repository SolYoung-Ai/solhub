/**
 * 奖励 · 幸运开卡的数据层。
 *
 * 抽奖与发积分全部在 Worker 里完成，前端只负责展示结果与播放翻牌动画；
 * 余额不足时把后端的 error / balance / need 一起抛出来，调用方据此弹充值弹窗。
 */

import { base } from "@/lib/api-base";
import { request } from "@/lib/net";
import { MarketError } from "@/lib/launchpad";

export type RewardTierKey = "normal" | "silver" | "gold";

export interface RewardPrizeWeight {
  points: number;
  weight: number;
}

export interface RewardTier {
  key: RewardTierKey;
  price: number;
  prizes: RewardPrizeWeight[];
}

export interface RewardDraw {
  id: string;
  tier: RewardTierKey;
  prize: number;
  free: boolean;
  cost: number;
  at: string;
  /** 权益卡 key（抽到站内权益时） */
  item?: string;
  /** 权益卡中文名（前端展示时优先用 item） */
  itemName?: string;
  /** 权益卡折算价值（积分） */
  itemValue?: number;
}

export interface RewardItemDef {
  key: string;
  name: string;
  nameEn: string;
  desc: string;
  descEn: string;
  cost: number;
}

export interface RewardCard {
  id: string;
  item: string;
  at: string;
  from?: string;
  used: boolean;
  usedAt?: string;
  note?: string;
  /** 市场状态：空 = 正常；selling = 已上架出售中 */
  market?: string;
}

export interface RewardInventory {
  cards: RewardCard[];
  history: { id: string; item: string; at: string; note?: string; kind?: string }[];
}

export interface RewardFeedItem {
  id: string;
  handle: string;
  tier: RewardTierKey;
  prize: number;
  free?: boolean;
  at: string;
  itemName?: string;
}

export interface RewardDaily {
  day: string;
  freeUsed: number;
  freeLeft: number;
  freeWon: number;
  /** 金色卡连续未出权益卡的次数（10 抽保底用） */
  goldDry?: number;
  goldPity?: number;
  history: RewardDraw[];
}

export interface RewardsState {
  loggedIn: boolean;
  balance: number;
  tiers: RewardTier[];
  rules: { freePerDay: number };
  daily: RewardDaily;
  feed: RewardFeedItem[];
  items: RewardItemDef[];
  inventory: RewardInventory;
}

export interface RewardOpenResult {
  draw: RewardDraw;
  balance: number;
  daily: RewardDaily;
  feed: RewardFeedItem[];
  inventory: RewardInventory;
}

async function readJson<T>(res: Response, fallbackMsg: string): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new MarketError(String(data.error || fallbackMsg), res.status, data);
  }
  return data as T;
}

export async function fetchRewards(): Promise<RewardsState> {
  const res = await request(`${base()}/rewards`, { cache: "no-store" }, { retries: 1 });
  const data = await readJson<Partial<RewardsState>>(res, "读取奖励信息失败");
  return {
    loggedIn: !!data.loggedIn,
    balance: Number(data.balance) || 0,
    tiers: Array.isArray(data.tiers) ? data.tiers : [],
    rules: {
      freePerDay: Number(data.rules?.freePerDay) || 3,
    },
    daily: {
      day: data.daily?.day || "",
      freeUsed: Number(data.daily?.freeUsed) || 0,
      freeLeft: Number(data.daily?.freeLeft) || 0,
      freeWon: Number(data.daily?.freeWon) || 0,
      history: Array.isArray(data.daily?.history) ? data.daily!.history : [],
    },
    feed: Array.isArray(data.feed) ? data.feed : [],
    items: Array.isArray(data.items) ? data.items : [],
    inventory: {
      cards: Array.isArray(data.inventory?.cards) ? data.inventory!.cards : [],
      history: Array.isArray(data.inventory?.history) ? data.inventory!.history : [],
    },
  };
}

export async function openReward(tier: RewardTierKey): Promise<RewardOpenResult> {
  const res = await request(
    `${base()}/rewards/open`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier }),
    },
    { retries: 0 },
  );
  const data = await readJson<Partial<RewardOpenResult>>(res, "开卡失败，请稍后再试");
  if (!data.draw) throw new MarketError("开卡失败，请稍后再试", 500, data as Record<string, unknown>);
  return {
    draw: data.draw,
    balance: Number(data.balance) || 0,
    daily: {
      day: data.daily?.day || "",
      freeUsed: Number(data.daily?.freeUsed) || 0,
      freeLeft: Number(data.daily?.freeLeft) || 0,
      freeWon: Number(data.daily?.freeWon) || 0,
      history: Array.isArray(data.daily?.history) ? data.daily!.history : [],
    },
    feed: Array.isArray(data.feed) ? data.feed : [],
    inventory: {
      cards: Array.isArray(data.inventory?.cards) ? data.inventory!.cards : [],
      history: Array.isArray(data.inventory?.history) ? data.inventory!.history : [],
    },
  };
}

export const TIER_LABELS: Record<RewardTierKey, { zh: string; en: string }> = {
  normal: { zh: "普通卡", en: "Standard" },
  silver: { zh: "银色卡", en: "Silver" },
  gold: { zh: "金色卡", en: "Gold" },
};

/* ---------------- 权益卡市场 ---------------- */
export interface MarketListing {
  id: string;
  item: string;
  itemName: string;
  itemNameEn: string;
  itemCost: number;
  desc: string;
  descEn: string;
  price: number;
  seller: string;
  status: "open" | "sold" | "unlisted";
  createdAt: string;
  soldAt?: string;
  isMine?: boolean;
}

export interface MarketData {
  items: MarketListing[];
  mine: MarketListing[] | null;
}

export async function fetchMarket(): Promise<MarketData> {
  const res = await request(`${base()}/rewards/market`, { cache: "no-store" }, { retries: 1 });
  const data = await readJson<Partial<MarketData>>(res, "加载市场失败");
  return {
    items: Array.isArray(data.items) ? data.items : [],
    mine: Array.isArray(data.mine) ? data.mine : null,
  };
}

export async function listCardForSale(cardId: string, price: number): Promise<{ listing: MarketListing; balance: number }> {
  const res = await request(
    `${base()}/rewards/market/list`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cardId, price }),
    },
    { retries: 0 },
  );
  return readJson(res, "上架失败");
}

export async function unlistMarket(id: string): Promise<{ listing: MarketListing }> {
  const res = await request(
    `${base()}/rewards/market/unlist`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    },
    { retries: 0 },
  );
  return readJson(res, "下架失败");
}

export async function buyMarket(id: string): Promise<{ listing: MarketListing; balance: number }> {
  const res = await request(
    `${base()}/rewards/market/buy`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    },
    { retries: 0 },
  );
  return readJson(res, "购买失败");
}

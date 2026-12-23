/**
 * 世界 · 发射台 / 每周擂台 / 悬赏 的数据层。
 *
 * 所有扣积分动作都在 Worker 里完成，前端不做本地乐观扣分；
 * 失败时把后端的 error / balance / need 一起抛出来，调用方据此弹充值弹窗。
 */

import { base } from "@/lib/api-base";
import { request } from "@/lib/net";

export class MarketError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.name = "MarketError";
    this.status = status;
    this.data = data;
  }
}

async function readJson<T>(res: Response, fallbackMsg: string): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new MarketError(String(data.error || fallbackMsg), res.status, data);
  }
  return data as T;
}

export interface LaunchBoostInfo {
  hours: number;
  startAt?: string;
  endAt: string;
}

export interface LaunchItem {
  slug: string;
  name: string;
  icon: string;
  desc: string;
  descEn?: string;
  category: string;
  developerName: string;
  developerHandle: string;
  publishedAt: string;
  favs: number;
  boost: LaunchBoostInfo | null;
  mine?: boolean;
}

export interface LaunchPage {
  total: number;
  hasMore: boolean;
  items: LaunchItem[];
  boostOptions: { hours: number; price: number }[];
  cooldownHours: number;
  loggedIn: boolean;
}

export async function fetchLaunchpad(opts: { limit?: number; offset?: number } = {}): Promise<LaunchPage> {
  const qs = new URLSearchParams();
  qs.set("limit", String(opts.limit ?? 24));
  qs.set("offset", String(opts.offset ?? 0));
  const res = await request(`${base()}/launchpad?${qs.toString()}`, { cache: "no-store" }, { retries: 1 });
  const data = await readJson<Partial<LaunchPage>>(res, "读取发射台失败");
  return {
    total: Number(data.total) || 0,
    hasMore: !!data.hasMore,
    items: Array.isArray(data.items) ? data.items : [],
    boostOptions: Array.isArray(data.boostOptions) ? data.boostOptions : [],
    cooldownHours: Number(data.cooldownHours) || 72,
    loggedIn: !!data.loggedIn,
  };
}

export interface MyProductOption {
  slug: string;
  name: string;
  icon: string;
  desc: string;
}

export interface BoostMine {
  balance: number;
  available: number;
  products: MyProductOption[];
  boosts: { id: string; slug: string; name: string; hours: number; startAt: string; endAt: string; live: boolean }[];
  options: { hours: number; price: number }[];
  cooldownHours: number;
}

export async function fetchBoostMine(): Promise<BoostMine> {
  const res = await request(`${base()}/boost/mine`, { cache: "no-store" }, { retries: 1 });
  return readJson<BoostMine>(res, "读取助推信息失败");
}

export async function buyBoost(slug: string, hours: number, cardId?: string): Promise<{ balance: number; boost: LaunchBoostInfo & { id: string; slug: string; name: string } }> {
  const res = await request(
    `${base()}/boost/buy`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug, hours, ...(cardId ? { cardId } : {}) }),
    },
    { retries: 0 },
  );
  return readJson(res, "助推失败");
}

export interface ArenaEntry {
  id: string;
  slug: string;
  name: string;
  icon: string;
  ownerHandle: string;
  favs: number;
  delta: number;
  joinedAt: string;
}

export interface ArenaHistory {
  weekKey: string;
  endAt: string;
  prize: number;
  winner: {
    slug: string;
    name: string;
    icon: string;
    ownerHandle: string;
    favs: number;
    delta: number;
  };
}

export interface ArenaData {
  week: { key: string; startAt: string; endAt: string };
  entryFee: number;
  prize: number;
  minDelta?: number;
  entries: ArenaEntry[];
  history: ArenaHistory[];
  me: {
    handle: string;
    balance: number;
    available: number;
    products: MyProductOption[];
    enteredSlugs: string[];
  } | null;
}

export async function fetchArena(): Promise<ArenaData> {
  const res = await request(`${base()}/arena`, { cache: "no-store" }, { retries: 1 });
  return readJson<ArenaData>(res, "读取擂台失败");
}

export async function joinArena(slug: string, cardId?: string): Promise<{ balance: number }> {
  const res = await request(
    `${base()}/arena/join`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug, ...(cardId ? { cardId } : {}) }),
    },
    { retries: 0 },
  );
  return readJson(res, "报名失败");
}

export interface BountyReply {
  id: string;
  userHandle: string;
  userName: string;
  text: string;
  createdAt: string;
  accepted: boolean;
  acceptedAt: string;
  payout: number;
}

export interface BountyItem {
  id: string;
  title: string;
  desc: string;
  productSlug: string;
  productName: string;
  productIcon: string;
  unit: number;
  unitPayout: number;
  slots: number;
  remaining: number;
  status: "open" | "done" | "closed" | "expired";
  createdAt: string;
  expiresAt: string;
  closedAt: string;
  ownerHandle: string;
  ownerName: string;
  mine: boolean;
  replies: BountyReply[];
}

export interface BountyData {
  items: BountyItem[];
  me: { handle: string; balance: number; available: number; products: MyProductOption[] } | null;
  rules: { units: number[]; maxSlots: number; feeRate: number; ttlDays: number };
}

export async function fetchBounties(): Promise<BountyData> {
  const res = await request(`${base()}/bounties`, { cache: "no-store" }, { retries: 1 });
  return readJson<BountyData>(res, "读取悬赏失败");
}

export async function createBounty(input: {
  title: string;
  desc: string;
  productSlug?: string;
  unit: number;
  slots: number;
  cardId?: string;
}): Promise<{ balance: number; bounty: BountyItem }> {
  const res = await request(
    `${base()}/bounties/create`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    { retries: 0 },
  );
  return readJson(res, "发布悬赏失败");
}

export async function replyBounty(id: string, text: string): Promise<{ bounty: BountyItem }> {
  const res = await request(
    `${base()}/bounties/reply`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, text }),
    },
    { retries: 0 },
  );
  return readJson(res, "提交反馈失败");
}

export async function acceptBounty(id: string, replyId: string): Promise<{ payout: number; remaining: number; status: string; bounty: BountyItem }> {
  const res = await request(
    `${base()}/bounties/accept`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, replyId }),
    },
    { retries: 0 },
  );
  return readJson(res, "采纳失败");
}

export async function closeBounty(id: string): Promise<{ refund: number; balance?: number; bounty: BountyItem }> {
  const res = await request(
    `${base()}/bounties/close`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    },
    { retries: 0 },
  );
  return readJson(res, "关闭悬赏失败");
}

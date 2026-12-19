/**
 * 权益 · 权益卡与任务的数据层。
 *
 * 规则（2026-12-19 改版）：
 * - 抽卡与权益卡市场已下线；权益卡只能通过完成站内任务 / 官方活动免费获得，不可交易、不可折现
 * - 权益卡在对应功能场景直接抵扣（擂台报名、发布产品、AI 对话、助推、悬赏、赞助位、活动发布）
 */

import { base } from "@/lib/api-base";
import { request } from "@/lib/net";
import { MarketError } from "@/lib/launchpad";

export interface RewardItemDef {
  key: string;
  name: string;
  nameEn: string;
  desc: string;
  descEn: string;
  cost: number;
}

/** 任务奖励：可以是权益卡、积分，或两者组合 */
export interface RewardTaskReward extends RewardItemDef {
  type: "card" | "points" | "both";
  /** 权益卡 key；纯积分奖励时为空串 */
  card: string;
  points: number;
}

export type RewardTaskStage = "starter" | "growth" | "community" | "advanced";

export interface RewardCard {
  id: string;
  item: string;
  at: string;
  from?: string;
  used: boolean;
  usedAt?: string;
  note?: string;
  /** 历史遗留字段：旧市场挂牌状态；市场已下线，新卡不会再有 */
  market?: string;
}

export interface RewardInventory {
  cards: RewardCard[];
  history: { id: string; item: string; at: string; note?: string; kind?: string }[];
}

export interface RewardsState {
  loggedIn: boolean;
  balance: number;
  items: RewardItemDef[];
  inventory: RewardInventory;
}

export type RewardTaskStatus = "todo" | "claimable" | "claimed" | "login_required";

export interface RewardTask {
  id: string;
  stage: RewardTaskStage;
  condition: string;
  action: string;
  item: string;
  reward: RewardTaskReward;
  title: string;
  titleEn: string;
  desc: string;
  descEn: string;
  target: number;
  progress: number;
  rawProgress: number;
  unit: string;
  unitEn: string;
  /** 对网站的价值 1-5 */
  value: number;
  /** 完成难度 1-5 */
  difficulty: number;
  status: RewardTaskStatus;
  claimedAt?: string;
}

export interface RewardTasksState {
  loggedIn: boolean;
  tasks: RewardTask[];
}

export interface RewardClaimResult {
  already: boolean;
  task?: RewardTask;
  card?: RewardCard;
  reward?: RewardTaskReward;
  inventory?: RewardInventory;
  balance?: number;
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
  const data = await readJson<Partial<RewardsState>>(res, "读取权益卡失败");
  return {
    loggedIn: !!data.loggedIn,
    balance: Number(data.balance) || 0,
    items: Array.isArray(data.items) ? data.items : [],
    inventory: {
      cards: Array.isArray(data.inventory?.cards) ? data.inventory!.cards : [],
      history: Array.isArray(data.inventory?.history) ? data.inventory!.history : [],
    },
  };
}

export async function activateReward(cardId: string): Promise<{ item: string; left: number }> {
  const res = await request(
    `${base()}/rewards/activate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cardId }),
    },
    { retries: 0 },
  );
  const data = await readJson<{ item?: string; left?: number }>(res, "启用失败，请稍后重试");
  return { item: String(data.item || ""), left: Number(data.left) || 0 };
}

export async function fetchRewardTasks(): Promise<RewardTasksState> {
  const res = await request(`${base()}/rewards/tasks`, { cache: "no-store" }, { retries: 1 });
  const data = await readJson<Partial<RewardTasksState>>(res, "读取任务失败");
  return {
    loggedIn: !!data.loggedIn,
    tasks: Array.isArray(data.tasks) ? data.tasks : [],
  };
}

export async function claimRewardTask(id: string): Promise<RewardClaimResult> {
  const res = await request(
    `${base()}/rewards/tasks/claim`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    },
    { retries: 0 },
  );
  const data = await readJson<Partial<RewardClaimResult>>(res, "领取失败，请稍后重试");
  return {
    already: !!data.already,
    task: data.task,
    card: data.card,
    reward: data.reward,
    inventory: data.inventory,
    balance: typeof data.balance === "number" ? data.balance : undefined,
  };
}

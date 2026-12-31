/**
 * 任务中心数据层。
 *
 * 任务分阶段（新手 / 成长 / 社区共建 / 高阶），奖励统一为积分，
 * 由服务端校验真实行为后一次性发放。
 */

import { base } from "@/lib/api-base";
import { request } from "@/lib/net";
import { MarketError } from "@/lib/launchpad";

export interface TaskReward {
  type: "points";
  points: number;
  name: string;
  nameEn: string;
}

export type TaskStage = "starter" | "growth" | "community" | "advanced";

export type TaskStatus = "todo" | "claimable" | "claimed" | "login_required";

export interface TaskItem {
  id: string;
  stage: TaskStage;
  condition: string;
  action: string;
  reward: TaskReward;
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
  status: TaskStatus;
  claimedAt?: string;
}

export interface TasksState {
  loggedIn: boolean;
  tasks: TaskItem[];
}

export interface TaskClaimResult {
  already: boolean;
  task?: TaskItem;
  reward?: TaskReward;
  balance?: number;
}

async function readJson<T>(res: Response, fallbackMsg: string): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new MarketError(String(data.error || fallbackMsg), res.status, data);
  }
  return data as T;
}

export async function fetchTasks(): Promise<TasksState> {
  const res = await request(`${base()}/tasks`, { cache: "no-store" }, { retries: 1 });
  const data = await readJson<Partial<TasksState>>(res, "读取任务失败");
  return {
    loggedIn: !!data.loggedIn,
    tasks: Array.isArray(data.tasks) ? data.tasks : [],
  };
}

export async function claimTask(id: string): Promise<TaskClaimResult> {
  const res = await request(
    `${base()}/tasks/claim`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    },
    { retries: 0 },
  );
  const data = await readJson<Partial<TaskClaimResult>>(res, "领取失败，请稍后重试");
  return {
    already: !!data.already,
    task: data.task,
    reward: data.reward,
    balance: typeof data.balance === "number" ? data.balance : undefined,
  };
}

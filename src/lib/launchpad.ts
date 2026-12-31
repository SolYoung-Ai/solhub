/**
 * 产品助推的数据层。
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

export async function buyBoost(slug: string, hours: number): Promise<{ balance: number; boost: LaunchBoostInfo & { id: string; slug: string; name: string } }> {
  const res = await request(
    `${base()}/boost/buy`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug, hours }),
    },
    { retries: 0 },
  );
  return readJson(res, "助推失败");
}

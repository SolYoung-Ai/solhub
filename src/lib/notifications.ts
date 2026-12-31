import { base } from "@/lib/api-base";
import { request } from "@/lib/net";

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  href: string;
  at: string;
  read: boolean;
  /** 可领取的新年礼物：通知页直接显示「领取 N 积分」按钮 */
  giftId?: string;
  giftPoints?: number;
  claimed?: boolean;
  claimedAt?: string;
  giftExpiresAt?: string;
}

export interface NotificationList {
  ok: boolean;
  items: NotificationItem[];
  unread: number;
  unauthorized?: boolean;
}

export async function fetchNotifications(timeoutMs = 8000): Promise<NotificationList> {
  try {
    const res = await request(`${base()}/notifications`, { cache: "no-store" }, { timeoutMs, retries: 1 });
    if (!res.ok) return { ok: false, items: [], unread: 0, unauthorized: res.status === 401 };
    const data = (await res.json()) as Partial<NotificationList>;
    return {
      ok: true,
      items: Array.isArray(data.items) ? data.items : [],
      unread: Number(data.unread) || 0,
    };
  } catch {
    return { ok: false, items: [], unread: 0 };
  }
}

export interface GiftClaimResult {
  ok: boolean;
  giftId?: string;
  points?: number;
  balance?: number;
  already?: boolean;
  message?: string;
  error?: string;
}

/** 领取通知里的礼物（500 积分）。后端按 opId 幂等，重复点击不会重复加分。 */
export async function claimGift(giftId: string): Promise<GiftClaimResult> {
  try {
    const res = await request(`${base()}/gift/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ giftId }),
    }, { timeoutMs: 15000, retries: 0 });
    const data = (await res.json().catch(() => ({}))) as Partial<GiftClaimResult>;
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `领取失败（${res.status}）` };
    return { ...data, ok: true };
  } catch {
    return { ok: false, error: "网络错误，请稍后重试" };
  }
}

export async function markNotificationsRead(opts: { id?: string; all?: boolean } = { all: true }): Promise<number | null> {
  try {
    const res = await request(`${base()}/notifications/read`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts),
    }, { timeoutMs: 8000, retries: 0 });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return typeof data.unread === "number" ? data.unread : null;
  } catch {
    return null;
  }
}

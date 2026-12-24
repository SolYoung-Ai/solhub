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

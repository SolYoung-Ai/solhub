/**
 * 产品更新流（世界 · 更新）的数据层。
 *
 * 更新必须挂在产品上，只有产品作者能发；这里只负责取列表和发布，
 * 权限判定全在后端（前端拿不到归属信息，也不该拿）。
 */

import { base } from "@/lib/api-base";
import { request } from "@/lib/net";

export interface ProductUpdate {
  id: string;
  slug: string;
  name: string;
  icon?: string;
  websiteUrl?: string;
  /** 发布者的公开标识（handle，取不到时是邮箱 @ 前缀）。后端绝不返回完整邮箱。 */
  loginId: string;
  developerName?: string;
  text: string;
  createdAt: string;
}

export interface UpdatesPage {
  total: number;
  hasMore: boolean;
  items: ProductUpdate[];
}

export async function fetchUpdates(opts: {
  slug?: string;
  /** 只看某个作者发的（创作者主页用；接受 handle，服务端会解析成账号） */
  login?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<UpdatesPage> {
  const qs = new URLSearchParams();
  if (opts.slug) qs.set("slug", opts.slug);
  if (opts.login) qs.set("login", opts.login);
  qs.set("limit", String(opts.limit ?? 20));
  qs.set("offset", String(opts.offset ?? 0));

  const res = await request(`${base()}/updates?${qs.toString()}`, { cache: "no-store" }, { retries: 1 });
  if (!res.ok) throw new Error("读取更新失败");
  const data = await res.json();
  return {
    total: Number(data?.total) || 0,
    hasMore: !!data?.hasMore,
    items: Array.isArray(data?.items) ? data.items : [],
  };
}

/** 发布一条更新；失败时抛出后端给的中文提示（限流、字数、无权限等） */
export async function publishUpdate(slug: string, text: string): Promise<ProductUpdate> {
  const res = await request(
    `${base()}/updates`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug, text }),
    },
    { retries: 0 },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String(data?.error || "发布失败，稍后再试"));
  return data?.update as ProductUpdate;
}

export async function deleteUpdate(id: string): Promise<void> {
  const res = await request(
    `${base()}/updates/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    { retries: 0 },
  );
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(String(data?.error || "删除失败"));
  }
}

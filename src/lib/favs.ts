/**
 * 收藏数（前端侧）
 * ================
 *
 * 与 lib/favorites.ts 的分工：
 * - `favorites.ts` 管「我收藏了什么」，只存本机 localStorage，不登录也能用；
 * - 本文件管「多少人收藏了它」，是服务端计数，别人也能看到。
 *
 * 两者在用户点收藏时同时更新：本地立刻变实心（无延迟），
 * 计数走 fire-and-forget 上报，失败也不回滚 UI —— 收藏这个动作失败比丢一个数字严重得多。
 *
 * 设计约束（与点击统计一致）：
 * - 计数表内存 + sessionStorage 缓存 5 分钟，列表页刷新不必每次都打接口；
 * - 后端按「访客标识 + 目标」永久去重，取消收藏会减回去，所以反复点不会刷高；
 * - 任何异常都吞掉，最差情况是数字不涨，不影响收藏本身。
 */

import { base } from "@/lib/api-base";
import { visitorId } from "@/lib/clicks";
import { getAuthToken } from "@/lib/session";

export type FavCountMap = Record<string, number>;

const CACHE_KEY = "solhub:favcounts:v1";
const CACHE_MS = 5 * 60 * 1000;

let memory: { at: number; map: FavCountMap } | null = null;

function validMap(v: unknown): FavCountMap {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: FavCountMap = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    const num = Number(n);
    if (typeof k === "string" && k && Number.isFinite(num) && num >= 0) out[k] = num;
  }
  return out;
}

function persist(map: FavCountMap): void {
  try {
    if (memory) sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: memory.at, map }));
  } catch {
    /* 私密模式 / 配额满：忽略 */
  }
}

/** 读收藏数表（失败返回上一次的缓存，再失败返回空表 → 一律显示 0） */
export async function fetchFavs(): Promise<FavCountMap> {
  const now = Date.now();
  if (memory && now - memory.at < CACHE_MS) return memory.map;
  try {
    const cached = sessionStorage.getItem(CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached) as { at?: number; map?: unknown };
      if (parsed && typeof parsed.at === "number" && now - parsed.at < CACHE_MS) {
        memory = { at: parsed.at, map: validMap(parsed.map) };
        return memory.map;
      }
    }
  } catch {
    /* 忽略缓存 */
  }
  try {
    const res = await fetch(`${base()}/stats/favs`, { cache: "no-store" });
    if (!res.ok) return memory ? memory.map : {};
    const data = (await res.json()) as { favs?: unknown };
    const map = validMap(data.favs);
    memory = { at: now, map };
    persist(map);
    return map;
  } catch {
    return memory ? memory.map : {};
  }
}

/** 本地先加/减一，让按钮上的数字立刻跟手（不需要等接口回来） */
export function bumpLocal(slug: string, delta: number): FavCountMap {
  if (!memory) memory = { at: Date.now(), map: {} };
  const next = Math.max(0, (Number(memory.map[slug]) || 0) + delta);
  memory.map = { ...memory.map, [slug]: next };
  persist(memory.map);
  return memory.map;
}

/**
 * 上报一次收藏/取消。不 await、不抛错：按钮状态已经由本地收藏决定了，
 * 这里只负责让服务端的公共数字跟上。keepalive 保证用户马上跳走也能发出去。
 */
export function reportFav(slug: string, on: boolean): void {
  if (!slug || typeof slug !== "string") return;
  try {
    /* 带上登录会话：登录且已验证邮箱的收藏会被计入擂台票数 */
    const headers: Record<string, string> = { "content-type": "application/json" };
    let credentials: RequestCredentials = "include";
    try {
      const t = getAuthToken();
      if (t) {
        credentials = "omit";
        headers["X-Solhub-Session"] = t.token;
      }
    } catch { /* sessionStorage 不可用就退回 Cookie */ }
    void fetch(`${base()}/stats/fav`, {
      method: "POST",
      headers,
      body: JSON.stringify({ slug, vid: visitorId(), on }),
      keepalive: true,
      credentials,
    })
      /* 服务端可能返回「其实没计数」（重复收藏 / 清过缓存后取消）：
         把真实数字写回缓存，下一次渲染就以服务端为准 */
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { count?: unknown } | null) => {
        const real = Number(data && data.count);
        if (!Number.isFinite(real)) return;
        if (!memory) memory = { at: Date.now(), map: {} };
        memory.map = { ...memory.map, [slug]: Math.max(0, real) };
        persist(memory.map);
      })
      .catch(() => {});
  } catch {
    /* 统计失败不影响收藏 */
  }
}

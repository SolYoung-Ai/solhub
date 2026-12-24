/**
 * 「创作者」模块客户端（浏览器侧）。
 *
 * 发帖功能已下线：这里只保留「人」相关的读写 —— 创作者名录、公开主页、关注关系。
 * 帖子 / 点赞 / 评论的接口不再被前端使用，服务端接口保留但不再有新入口。
 */

import { request } from "@/lib/net";
import { base } from "@/lib/api-base";

/**
 * 官方账号：用于产品更新日志。
 * 公开标识就是 handle @solhub；历史数据可能仍带邮箱形态，isOfficial 两种都认。
 */
export const OFFICIAL_LOGIN = "solhub";
const OFFICIAL_LEGACY = "solhub@solyoung.top";
export const OFFICIAL_NAME = "SolHub 官方";
export const OFFICIAL_WEBSITE = "https://solhub.work";

export function isOfficial(login: string | undefined | null): boolean {
  if (!login) return false;
  const v = login.toLowerCase();
  return v === OFFICIAL_LOGIN || v === OFFICIAL_LEGACY;
}

/** 用户主页里展示的作品卡片（社区收录产品 + 自己上传的托管工具） */
export interface WorldProduct {
  slug: string;
  name: string;
  shortDescription: string;
  icon?: string;
  websiteUrl: string;
  /** 站内链接（托管工具给 /tools/?id=），有值时优先，按 locale 本地化 */
  href?: string;
  /** tool = 站内托管工具，product 是收录的网站 */
  kind?: "product" | "tool";
  category: string;
  tags: string[];
  verificationStatus: "verified" | "pending" | "unverified";
  publishedAt?: string;
}

export interface PublicProfile {
  user: {
    login: string;
    name: string;
    avatar?: string;
    bio?: string;
    location?: string;
    website?: string;
    /** 联系方式（用户自愿公开） */
    contact?: string;
    /** 主页封面预设 key（见 lib/covers.ts） */
    cover?: string;
    /** 历史字段：登录邮箱永不公开，接口恒回空串 */
    email?: string;
    /** 邮箱是否已通过验证码验证（只用于本人页面与「已验证」标识） */
    emailVerified?: boolean;
    joinedAt?: string;
    /** 账号认证：黄V=创作者，蓝V=官方（official） */
    verified?: boolean;
    /** true = 官方账号（蓝V），由站方维护 */
    official?: boolean;
    /** 已被封禁（主页会提示） */
    banned?: boolean;
  };
  followerCount: number;
  followingCount: number;
  productCount: number;
  isFollowing: boolean;
  isSelf: boolean;
  products: WorldProduct[];
}

export interface FollowUser {
  login: string;
  name: string;
  avatar?: string;
}

/** 创作者名录里的一行 */
export interface Creator {
  login: string;
  name: string;
  avatar?: string;
  bio?: string;
  website?: string;
  location?: string;
  joinedAt?: string;
  /** 账号认证：黄V=创作者，蓝V=官方（official） */
  verified?: boolean;
  /** true = 官方账号（蓝V） */
  official?: boolean;
  /** true = 编辑部代收录账号（SolHub 编辑部） */
  editorial?: boolean;
  productCount: number;
}

export interface CreatorList {
  total: number;
  counts: { all: number; verified: number; products: number };
  /** 账号统计：注册用户（含官方/编辑部，与列表总数一致）、其中已提交产品的开发者 */
  stats: { registeredUsers: number; developers: number; officialAccounts: number; verifiedDevelopers: number };
  creators: Creator[];
  /** 还有下一页（服务端按 offset 分页，避免名录一多就只给前 N 个人） */
  hasMore?: boolean;
  nextOffset?: number;
}

export type CreatorFilter = "all" | "verified" | "products";

async function getJSON<T>(path: string, fallback: T): Promise<T> {
  try {
    const res = await request(`${base()}${path}`, { cache: "no-store" }, { retries: 1 });
    if (!res.ok) return fallback;
    return (await res.json()) as T;
  } catch {
    return fallback;
  }
}

/**
 * 创作者名录（全站注册账号，不限于发过内容的）。
 * 排序由服务端定：有作品优先 → 认证优先 → 先加入优先。
 */
export async function fetchCreators(
  opts: { q?: string; filter?: CreatorFilter; limit?: number; offset?: number } = {},
): Promise<CreatorList> {
  const q = new URLSearchParams();
  if (opts.q) q.set("q", opts.q);
  if (opts.filter && opts.filter !== "all") q.set("filter", opts.filter);
  if (opts.limit) q.set("limit", String(opts.limit));
  if (opts.offset) q.set("offset", String(opts.offset));
  const empty: CreatorList = {
    total: 0,
    counts: { all: 0, verified: 0, products: 0 },
    stats: { registeredUsers: 0, developers: 0, officialAccounts: 0, verifiedDevelopers: 0 },
    creators: [],
    hasMore: false,
  };
  try {
    const res = await request(`${base()}/creators?${q.toString()}`, { cache: "no-store" }, { retries: 1 });
    if (!res.ok) return empty;
    const data = (await res.json()) as Partial<CreatorList>;
    return {
      total: Number(data.total) || 0,
      counts: {
        all: Number(data.counts?.all) || 0,
        verified: Number(data.counts?.verified) || 0,
        products: Number(data.counts?.products) || 0,
      },
      stats: {
        registeredUsers: Number(data.stats?.registeredUsers) || 0,
        developers: Number(data.stats?.developers) || 0,
        officialAccounts: Number(data.stats?.officialAccounts) || 0,
        verifiedDevelopers: Number(data.stats?.verifiedDevelopers) || 0,
      },
      creators: Array.isArray(data.creators) ? data.creators : [],
      hasMore: !!data.hasMore,
      nextOffset: Number(data.nextOffset) || 0,
    };
  } catch {
    return empty;
  }
}

export async function fetchProfile(login: string): Promise<PublicProfile | null> {
  const r = await fetchProfileResult(login);
  return r.status === "ok" ? r.profile : null;
}

/**
 * 主页查询的三种结果分开返回：命中 / 不存在 / 网络失败。
 * 只用 null 无法区分后两者，断网时会把「网络不通」显示成「用户不存在」，
 * 分享出去的链接在弱网下看起来就像账号被删了。
 */
export type ProfileResult =
  | { status: "ok"; profile: PublicProfile }
  | { status: "missing" }
  | { status: "error" };

export async function fetchProfileResult(login: string): Promise<ProfileResult> {
  try {
    const res = await request(`${base()}/users/${encodeURIComponent(login)}`, { cache: "no-store" }, { retries: 1 });
    if (res.status === 404) return { status: "missing" };
    if (!res.ok) return { status: "error" };
    const data = (await res.json()) as PublicProfile | null;
    /* 兼容老接口「查不到时返回 200 + 空对象」的写法 */
    if (!data || !data.user) return { status: "missing" };
    return { status: "ok", profile: data };
  } catch {
    return { status: "error" };
  }
}

export async function toggleFollow(login: string): Promise<{ ok: boolean; following?: boolean; followerCount?: number; error?: string }> {
  try {
    const res = await request(`${base()}/users/${encodeURIComponent(login)}/follow`, {
      method: "POST",
    }, { retries: 0 });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error };
    return { ok: true, following: data.following, followerCount: data.followerCount };
  } catch {
    return { ok: false, error: "网络错误" };
  }
}

export async function fetchFollowList(login: string, kind: "following" | "followers"): Promise<FollowUser[]> {
  const data = await getJSON<{ users: FollowUser[] }>(`/users/${encodeURIComponent(login)}/${kind}`, { users: [] });
  return Array.isArray(data.users) ? data.users : [];
}

/** 从链接取主域名，用于卡片展示 */
export function hostOf(url: string): string {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; }
}

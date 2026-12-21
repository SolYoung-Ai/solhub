/**
 * AI 分析（浏览器侧）
 *
 * 后端 POST /ai/site-brief：抓首页 → 模型写成「一句话介绍 / 详细描述 / 分类 / 标签 / 平台营销方案」。
 * 前端只负责把结果摆出来让用户改，最终是否提交由用户决定 —— AI 写的不能自动上架。
 *
 * 计费：每天前 3 次免费，之后每次 100 积分；命中 7 天缓存不计数也不扣分。
 * 「我的分析」由后端在成功出结果时自动落库（同一网址覆盖），前端只负责增删查。
 *
 * 结果会顺手存一份到 sessionStorage（key: solhub:brief），
 * 「带到提交页」和提交页自己的「AI 分析并填入」共用同一个形状。
 */

import { request } from "@/lib/net";
import type { Locale } from "@/i18n";
import { base } from "@/lib/api-base";

export interface PlatformPlan {
  platform: string;
  /** 为什么这个产品适合这个平台 */
  why: string;
  steps: string[];
  copies: string[];
  /** 中文对照：只有英文平台（X / LinkedIn / Product Hunt / Instagram）才有，逐条对应 copies */
  copiesZh?: string[];
  tip: string;
}

export interface SiteBrief {
  name: string;
  tagline: string;
  description: string;
  /** 分类 slug，跟 src/data/product-categories.ts 同一套 */
  category: string;
  tags: string[];
  audience: string;
  pricing: "free" | "freemium" | "paid" | "unknown";
  highlights: string[];
  /** 没选投放平台时才有：中英各 3 条通用推文 */
  tweets: { zh: string[]; en: string[] };
  /** 用户选过的平台 key，顺序即展示顺序 */
  platforms?: string[];
  plans?: PlatformPlan[];
  icon: string;
  url: string;
  /** 用户填的一句补充（目标人群/差异点） */
  extra?: string;
  /** 抓到的原始标题/描述，用来给用户一个「我抓的是这个页面吗」的确认 */
  fetched?: { title: string; description: string };
}

export interface AnalyzeMeta {
  /** 这条结果在「我的分析」里的 id（用于重新生成/删除） */
  id: string | null;
  cached: boolean;
  /** 今天还剩几次免费 */
  freeLeft: number;
  /** 一次付费分析的价格（积分） */
  price: number;
  /** 这次实际扣了几个积分 */
  charged: number;
  /** 扣费后的余额（缓存命中时为 null） */
  balance: number | null;
}

export type SiteBriefResult =
  | ({ ok: true; data: SiteBrief } & AnalyzeMeta)
  | { ok: false; error: string; freeLeft?: number; price?: number; balance?: number; code?: string };

export interface AnalyzeOptions {
  platforms?: string[];
  extra?: string;
  /** true = 跳过缓存重跑模型（重新生成），会正常计费 */
  force?: boolean;
}

export async function analyzeSite(
  url: string,
  locale: Locale = "zh",
  opts: AnalyzeOptions = {},
): Promise<SiteBriefResult> {
  try {
    const res = await request(
      `${base()}/ai/site-brief`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          locale,
          platforms: opts.platforms ?? [],
          extra: opts.extra ?? "",
          force: opts.force === true,
        }),
      },
      /* 带平台方案时模型要写更多字，前端也要等更久；超时给 60 秒 */
      { retries: 0, timeoutMs: 60000 },
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      data?: SiteBrief;
      cached?: boolean;
      id?: string | null;
      freeLeft?: number;
      price?: number;
      charged?: number;
      balance?: number | null;
      remaining?: number | null;
      error?: string;
      code?: string;
    };
    if (!res.ok || !data.ok || !data.data) {
      return {
        ok: false,
        error: data.error || `分析失败（${res.status}）`,
        freeLeft: data.freeLeft,
        price: data.price,
        balance: data.balance ?? undefined,
        code: data.code,
      };
    }
    return {
      ok: true,
      data: data.data,
      id: data.id ?? null,
      cached: !!data.cached,
      freeLeft: data.freeLeft ?? data.remaining ?? 0,
      price: data.price ?? 100,
      charged: data.charged ?? 0,
      balance: data.balance ?? null,
    };
  } catch {
    return { ok: false, error: "网络错误，稍后重试" };
  }
}

/* ---------------- 我的分析 ---------------- */

export interface AnalysisRow {
  id: string;
  canon: string;
  url: string;
  name: string;
  tagline: string;
  icon: string;
  platforms: string[];
  at: string;
}

export interface AnalysesOverview {
  ok: boolean;
  items: AnalysisRow[];
  freeLeft: number;
  freeLimit: number;
  price: number;
  balance: number;
  error?: string;
}

export async function listAnalyses(): Promise<AnalysesOverview> {
  const empty: AnalysesOverview = { ok: false, items: [], freeLeft: 0, freeLimit: 3, price: 100, balance: 0 };
  try {
    const res = await request(`${base()}/ai/analyses`, {}, { retries: 1, timeoutMs: 12000 });
    const data = (await res.json().catch(() => ({}))) as Partial<AnalysesOverview>;
    if (!res.ok || !data.ok) return { ...empty, error: data.error || "读取失败" };
    return {
      ok: true,
      items: Array.isArray(data.items) ? data.items : [],
      freeLeft: Number(data.freeLeft) || 0,
      freeLimit: Number(data.freeLimit) || 3,
      price: Number(data.price) || 100,
      balance: Number(data.balance) || 0,
    };
  } catch {
    return { ...empty, error: "网络错误" };
  }
}

export type AnalysisDetail = { ok: true; row: AnalysisRow & { data: SiteBrief } } | { ok: false; error: string };

export async function fetchAnalysis(id: string): Promise<AnalysisDetail> {
  try {
    const res = await request(`${base()}/ai/analyses/${encodeURIComponent(id)}`, {}, { retries: 1 });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      data?: SiteBrief;
    } & Partial<AnalysisRow>;
    if (!res.ok || !data.ok || !data.data) return { ok: false, error: data.error || "这条分析打不开了" };
    return { ok: true, row: data as AnalysisRow & { data: SiteBrief } };
  } catch {
    return { ok: false, error: "网络错误" };
  }
}

export async function deleteAnalysis(id: string): Promise<boolean> {
  try {
    const res = await request(`${base()}/ai/analyses/${encodeURIComponent(id)}`, { method: "DELETE" }, { retries: 0 });
    return res.ok;
  } catch {
    return false;
  }
}

/* ---------------- 与提交页之间传结果 ----------------
 * 静态站跳页会整页刷新，React 状态留不住，只能落到 sessionStorage：
 * 只在一处写、一处读，读完即删，避免下次提交莫名其妙被旧结果填满。 */

const BRIEF_KEY = "solhub:brief";

export function stashBrief(brief: SiteBrief) {
  try {
    window.sessionStorage.setItem(BRIEF_KEY, JSON.stringify(brief));
  } catch {
    /* 隐私模式：带不过去就算了，用户还能在提交页再点一次分析 */
  }
}

export function takeBrief(): SiteBrief | null {
  try {
    const raw = window.sessionStorage.getItem(BRIEF_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(BRIEF_KEY);
    const brief = JSON.parse(raw) as SiteBrief;
    return brief && typeof brief === "object" ? brief : null;
  } catch {
    return null;
  }
}

/**
 * AI 站点速读（浏览器侧）
 *
 * 后端 POST /ai/site-brief：抓首页 → 模型写成「一句话介绍 / 详细描述 / 分类 / 标签 / 推文」。
 * 前端只负责把结果摆出来让用户改，最终是否提交由用户决定 —— AI 写的不能自动上架。
 *
 * 结果会顺手存一份到 sessionStorage（key: solhub:brief），
 * 「带到提交页」和提交页自己的「AI 分析并填入」共用同一个形状。
 */

import { request } from "@/lib/net";
import { base } from "@/lib/api-base";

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
  tweets: { zh: string[]; en: string[] };
  icon: string;
  url: string;
  /** 抓到的原始标题/描述，用来给用户一个「我抓的是这个页面吗」的确认 */
  fetched?: { title: string; description: string };
}

export type SiteBriefResult =
  | { ok: true; data: SiteBrief; cached: boolean; remaining: number | null }
  | { ok: false; error: string; remaining?: number };

export async function analyzeSite(url: string, locale: "zh" | "en" = "zh"): Promise<SiteBriefResult> {
  try {
    const res = await request(
      `${base()}/ai/site-brief`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, locale }),
      },
      { retries: 0 },
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      data?: SiteBrief;
      cached?: boolean;
      remaining?: number | null;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.data) {
      return { ok: false, error: data.error || `分析失败（${res.status}）`, remaining: data.remaining ?? undefined };
    }
    return { ok: true, data: data.data, cached: !!data.cached, remaining: data.remaining ?? null };
  } catch {
    return { ok: false, error: "网络错误，稍后重试" };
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

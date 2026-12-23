import type { Product } from "@/data/types";
import type { ClickMap, BoostMap } from "@/lib/clicks";

/**
 * SolHub 产品排序规则 —— 与数据分离，页面只消费排序结果与规则说明。
 *
 * 规则（透明、可解释，不含任何随机分数；助推见 /boost/buy）：
 * 0. 有效助推的产品排最前，按剩余时间（endAt）倒序，带小火苗标志；
 * 1. 核验状态权重：verified(0) > pending(1) > unverified(2)；
 * 2. 同一核验等级内**按点击量倒序**（口径见 /stats/click：只有「访问官网 /
 *    全屏使用」这类真实点击才计数，同一访客 10 分钟只计一次）；
 * 3. 点击量相同（刚收录、还没人点过）时按 rankPosition（编辑精选顺序）；
 * 4. 最后按 publishedAt（收录时间）倒序兜底，保证列表稳定不跳动。
 *
 * 演示数据永远排最后。
 */
/** 排序只读这几个字段：列表页可以传裁剪过的对象，元素类型原样返回。 */
export type RankableProduct = Pick<
  Product,
  "slug" | "publishedAt" | "verificationStatus" | "isDemo" | "rankPosition"
>;

export function rankProducts<T extends RankableProduct>(list: T[], clicks?: ClickMap, boosts?: BoostMap): T[] {
  const c = clicks || {};
  const b = boosts || {};
  const now = Date.now();
  const boostEnd = (slug: string) => {
    const rec = b[slug];
    return rec && Number(rec.endAt) > now ? Number(rec.endAt) : 0;
  };
  return [...list].sort((a, bb) => {
    const demo = Number(a.isDemo) - Number(bb.isDemo);
    if (demo !== 0) return demo;
    /* 助推优先：有效助推的产品排在最前，剩余时间越长越靠上 */
    const ba = boostEnd(a.slug);
    const bbb = boostEnd(bb.slug);
    if ((ba > 0) !== (bbb > 0)) return ba > 0 ? -1 : 1;
    if (ba !== bbb) return bbb - ba;
    const v = verificationWeight(a.verificationStatus) - verificationWeight(bb.verificationStatus);
    if (v !== 0) return v;
    const ca = Number(c[a.slug]) || 0;
    const cb = Number(c[bb.slug]) || 0;
    if (ca !== cb) return cb - ca;
    const ra = a.rankPosition ?? Number.MAX_SAFE_INTEGER;
    const rb = bb.rankPosition ?? Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return new Date(bb.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });
}

function verificationWeight(s: Product["verificationStatus"]): number {
  switch (s) {
    case "verified":
      return 0;
    case "pending":
      return 1;
    case "unverified":
      return 2;
  }
}

/** 排序规则说明（用于产品页 / 关于页向访问者解释排序机制） */
export const rankingRules: { title: string; detail: string }[] = [
  {
    title: "核验优先",
    detail: "已通过实际核验（Verified）的产品排在待核验与未核验之前。核验只代表链接真实可达，不是质量背书。",
  },
  {
    title: "按真实点击量",
    detail: "同一核验等级内按真实点击量排序：打开官网、进入工具都计一次，同一访客 10 分钟内只计一次。用积分「助推」的产品（带小火苗标志）会排到最前，剩余时间越长越靠上。",
  },
  {
    title: "同点击按编辑精选",
    detail: "点击量相同时按 SolHub 编辑维护的精选顺序（rankPosition）排列，最后按收录时间倒序兜底，保证列表稳定。",
  },
];

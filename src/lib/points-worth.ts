/**
 * 积分能换什么（档位卡底部的消耗换算）
 * ----------------------------------
 * 价格口径与后端保持一致：
 *   - AI 分析：100 积分/次（AI_RUN_POINTS）
 *   - 助理对话：20 积分/条（CHAT_MSG_POINTS，每天前 10 条免费）
 *   - 产品上架：第 6 个起 200 积分/个（前 5 个免费）
 *   - 活动：7 天 1000 积分起（EVENT_PLANS）
 *   - 赞助卡：1800 积分/周
 * 后端改价时同步改这里。
 */
export const POINT_COSTS = {
  listing: 200,
  aiAnalyze: 100,
  chatMsg: 20,
  adWeek: 1800,
  eventWeek: 1000,
} as const;

export interface PointsWorth {
  aiAnalyze: number;
  listing: number;
  chat: number;
  adWeeks: number;
  eventWeeks: number;
}

/** 把一个积分档位换算成「能换几次/几个」的整数数量 */
export function pointsWorth(points: number): PointsWorth {
  const p = Math.max(0, Number(points) || 0);
  return {
    aiAnalyze: Math.floor(p / POINT_COSTS.aiAnalyze),
    listing: Math.floor(p / POINT_COSTS.listing),
    chat: Math.floor(p / POINT_COSTS.chatMsg),
    adWeeks: Math.floor(p / POINT_COSTS.adWeek),
    eventWeeks: Math.floor(p / POINT_COSTS.eventWeek),
  };
}

/** 例：5000 积分 → 「50 次 AI 分析 · 25 次产品上架 · 250 条对话 · 2 周赞助卡 · 5 周活动」 */
export function worthText(points: number, en = false): string {
  const w = pointsWorth(points);
  return en
    ? `${w.aiAnalyze} AI analyses · ${w.listing} listings · ${w.chat} chat messages · ${w.adWeeks} sponsored weeks · ${w.eventWeeks} event weeks`
    : `${w.aiAnalyze} 次 AI 分析 · ${w.listing} 次产品上架 · ${w.chat} 条对话 · ${w.adWeeks} 周赞助卡 · ${w.eventWeeks} 周活动`;
}

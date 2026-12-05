/**
 * 充值档位不再由前端写死。
 *
 * 价格、数量、SKU 全部来自支付宝侧（一人付 `/product`），由
 * `src/lib/wallet.ts` 的 `fetchPayPlans()` 读取。这样在支付宝里改了套餐，
 * 页面自动跟着变，不会出现「页面显示 10 元、实际扣 12 元」。
 *
 * 这里只保留与价格无关的展示辅助：算单价、挑出「最划算」。
 */

/** 每 1000 积分的单价 */
export function perK(plan: { points: number; price: number }): number {
  return plan.points > 0 ? (plan.price / plan.points) * 1000 : Number.POSITIVE_INFINITY;
}

/** 单价最低的档位 points 值，用于「最划算」角标；没有套餐返回 0 */
export function bestPoints(plans: { points: number; price: number }[]): number {
  if (!plans.length) return 0;
  return plans.reduce((a, b) => (perK(b) < perK(a) ? b : a)).points;
}

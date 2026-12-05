/**
 * 积分充值档位。
 *
 * 收款走支付宝（一人付 / OPCPay）：
 *   点档位 → 后端 /pay/order 拿到支付宝购买入口 → 付款
 *   → 回到钱包页自动 /pay/sync 对账入账。
 *
 * SolHub 不接触任何银行卡号或支付凭证；加多少积分只认支付宝侧返回的
 * 累计发放量，前端传的 points 仅用于选套餐。
 */
export interface RechargeTier {
  points: number;
  price: number;
  /** 每 1000 积分的单价，用于前端标「最划算」 */
  perK: number;
}

export const RECHARGE_TIERS: RechargeTier[] = [
  { points: 1000, price: 10, perK: 10 },
  { points: 3000, price: 25, perK: 8.33 },
  { points: 5000, price: 40, perK: 8 },
];

/** 按钮是否可点。真正可用性由后端 /pay/order 判断（未配密钥返回 503）。 */
export const RECHARGE_ENABLED = true;

/** 单价最低的档位，用于「最划算」标签。 */
export const BEST_TIER_POINTS = RECHARGE_TIERS.reduce((a, b) => (b.perK < a.perK ? b : a)).points;

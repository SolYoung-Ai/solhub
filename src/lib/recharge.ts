/**
 * 积分充值档位与店铺入口。
 *
 * 支付与发卡都在独立的发卡站（dujiao）完成：下单付款后自动发放一枚
 * SolHub 兑换码，用户回到钱包页兑换即可。SolHub 本身不接触任何支付信息。
 *
 * 店铺地址通过 PUBLIC_RECHARGE_SHOP 配置；未配置时钱包页只展示档位与说明，
 * 购买按钮保持禁用（不假装能买）。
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

/** 发卡站根地址（不含结尾斜杠）；空字符串表示尚未开通。 */
export const RECHARGE_SHOP = String(import.meta.env.PUBLIC_RECHARGE_SHOP || "").replace(/\/+$/, "");

/** 某个档位的商品链接；未开通返回空字符串。 */
export function rechargeUrl(points: number): string {
  if (!RECHARGE_SHOP) return "";
  return `${RECHARGE_SHOP}/?points=${points}`;
}

/** 单价最低的档位，用于「最划算」标签。 */
export const BEST_TIER_POINTS = RECHARGE_TIERS.reduce((a, b) => (b.perK < a.perK ? b : a)).points;

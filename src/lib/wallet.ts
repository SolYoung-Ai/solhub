/**
 * 钱包 / 积分 / 邀请（浏览器侧）
 *
 * 后端口径见 worker/index.js 的 /wallet 与 settleReferral()：
 *   - 每次成功邀请：邀请人和被邀请人各 +200，各写一条明细，一人一生只发一次；
 *   - 邀请码是「按账号算出来的」（SH-XXXXXX），不是随机发号，
 *     所以同一账号在任何设备上看到的码都一样。
 */

import { request } from "@/lib/net";
import { base } from "@/lib/api-base";

export interface WalletLedgerItem {
  id: string;
  at: string;
  amount: number;
  /** invite = 邀请奖励；其它类型留给后续消费 */
  type: string;
  note: string;
  ref?: string;
}

export interface WalletData {
  /** 持卡人的公开标识（可能和登录名不同：改过 handle 的账号） */
  handle?: string;
  /** 账号认证：黄V=创作者，蓝V=官方（official） */
  verified?: boolean;
  official?: boolean;
  balance: number;
  available: number;
  earned: number;
  code: string;
  link: string;
  invitePoints: number;
  invitedCount: number;
  invited: { login: string; at: string }[];
  ledger: WalletLedgerItem[];
}

export type WalletResult =
  | { ok: true; data: WalletData }
  | { ok: false; reason: "unauth" | "net" | "error"; error?: string };

export const WALLET_CACHE_KEY = "solhub:wallet:v1";

/** 读取钱包（登录态）。401 明确返回 unauth，交给界面提示登录而不是报错。 */
export async function fetchWallet(): Promise<WalletResult> {
  try {
    const res = await request(`${base()}/wallet`, { cache: "no-store" }, { retries: 1 });
    if (res.status === 401) return { ok: false, reason: "unauth" };
    if (!res.ok) return { ok: false, reason: "error", error: `HTTP ${res.status}` };
    const data = (await res.json()) as WalletData & { ok?: boolean };
    if (!data || typeof data.balance !== "number") return { ok: false, reason: "error" };
    try {
      sessionStorage.setItem(WALLET_CACHE_KEY, JSON.stringify({ at: Date.now(), data }));
    } catch {
      /* 缓存失败无所谓 */
    }
    return { ok: true, data };
  } catch {
    return { ok: false, reason: "net" };
  }
}

/** 会话内的钱包快照（recruit 区块首屏直接用，避免闪一下加载） */
export function cachedWallet(): WalletData | null {
  try {
    const raw = sessionStorage.getItem(WALLET_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; data?: WalletData };
    if (!parsed || !parsed.data || typeof parsed.at !== "number") return null;
    if (Date.now() - parsed.at > 5 * 60 * 1000) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/** 解析邀请码对应的邀请人（公开接口，join 页横幅用） */
export async function resolveInviter(
  code: string,
): Promise<{ login: string; name: string; avatar?: string } | null> {
  const clean = String(code || "").trim();
  if (!clean) return null;
  try {
    const res = await request(`${base()}/ref/resolve?code=${encodeURIComponent(clean)}`, { cache: "no-store" }, { retries: 1 });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; inviter?: { login: string; name: string; avatar?: string } };
    return data && data.ok && data.inviter ? data.inviter : null;
  } catch {
    return null;
  }
}

/** 邀请码在本地留一份：先点邀请链接、后来才注册也不丢归因 */
export const REF_STORE_KEY = "solhub:ref";

/* ---------------- 兑换码 ---------------- */

export type RedeemResult =
  | { ok: true; points: number; balance: number; message: string }
  | { ok: false; error: string };

/** 用一张兑换码加积分。错误信息直接用后端文案（格式错 / 不存在 / 已被使用）。 */
export async function redeemCode(raw: string): Promise<RedeemResult> {
  const code = String(raw || "").trim().toUpperCase();
  if (!code) return { ok: false, error: "请输入兑换码" };
  try {
    const res = await request(
      `${base()}/redeem`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code }),
      },
      { retries: 0 },
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      points?: number;
      balance?: number;
      message?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `兑换失败（${res.status}）` };
    return { ok: true, points: Number(data.points) || 0, balance: Number(data.balance) || 0, message: data.message || "兑换成功" };
  } catch {
    return { ok: false, error: "网络错误，请稍后重试" };
  }
}

/* ---------------- 支付宝充值（一人付 / OPCPay） ---------------- */

export interface PayPlan {
  sku: string;
  points: number;
  price: number;
  name?: string;
}

/** PayPal 收款链接档位：price 为美元整数，由后端 PAYPAL_LINKS 配置决定 */
export interface PaypalPlan {
  points: number;
  price: number;
  currency: string;
  /** 前端不直接拿这个 URL 跳转，先走 /pay/order 拿带 custom 的链接 */
  url?: string;
}

export type PayPlansResult =
  | { ok: true; plans: PayPlan[]; paypal: PaypalPlan[]; capability: string }
  | { ok: false; error: string };

/**
 * 读支付宝侧已经配好的套餐。
 * 价格与数量都以 /product 为准：前端不写死价格，改了套餐页面自动跟着变。
 */
export async function fetchPayPlans(): Promise<PayPlansResult> {
  try {
    const res = await request(`${base()}/pay/plans`, { cache: "no-store" }, { retries: 1 });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      plans?: PayPlan[];
      paypal?: PaypalPlan[];
      capability?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) return { ok: false, error: data.error || "套餐读取失败" };
    const plans = Array.isArray(data.plans)
      ? data.plans.filter((x) => x && x.sku && Number(x.points) > 0)
      : [];
    const paypal = Array.isArray(data.paypal)
      ? data.paypal.filter((x) => x && Number(x.points) > 0)
      : [];
    return { ok: true, plans, paypal, capability: String(data.capability || "") };
  } catch {
    return { ok: false, error: "网络错误，请稍后重试" };
  }
}

export type PayOrderResult =
  | { ok: true; url: string; qr: string; price: number; expire: string; provider?: string; currency?: string }
  | { ok: false; error: string };

/**
 * 创建一笔充值，返回支付宝购买入口。
 * points 只用于选套餐；实际入账多少由后端按支付宝侧发放量结算，改这个数字没用。
 */
export async function createRechargeOrder(points: number, provider: "alipay" | "paypal" = "alipay"): Promise<PayOrderResult> {
  try {
    const res = await request(
      `${base()}/pay/order`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ points, provider }),
      },
      { retries: 0 },
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      url?: string;
      qr?: string;
      error?: string;
      price?: number;
      expire?: string;
      provider?: string;
      currency?: string;
    };
    if (!res.ok || !data.ok || !data.url) return { ok: false, error: data.error || `创建支付入口失败（${res.status}）` };
    return {
      ok: true,
      url: data.url,
      qr: data.qr || "",
      price: Number(data.price) || 0,
      expire: data.expire || "",
      provider: data.provider,
      currency: data.currency,
    };
  } catch {
    return { ok: false, error: "网络错误，请稍后重试" };
  }
}

export type PaySyncResult =
  | { ok: true; added: number; balance: number; capability: string }
  | { ok: false; error: string };

/**
 * 对账：把支付宝侧已付款、但还没进钱包的额度补进来。
 * 后端按「累计发放量 − 已结算水位」补差额，重复调用不会重复加。
 */
export async function syncRecharge(): Promise<PaySyncResult> {
  try {
    const res = await request(`${base()}/pay/sync`, { method: "POST" }, { retries: 0 });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      added?: number;
      balance?: number;
      capability?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `对账失败（${res.status}）` };
    return {
      ok: true,
      added: Number(data.added) || 0,
      balance: Number(data.balance) || 0,
      capability: String(data.capability || ""),
    };
  } catch {
    return { ok: false, error: "网络错误，请稍后重试" };
  }
}

/**
 * 用户点「我已付款」时的主动核对。
 * 和 /pay/sync 的区别：没查到余额时会回一笔支付状态（PENDING / PAID / …），
 * 让界面能说清是「还没付成功」还是「付了、权益还在同步」，而不是干等。
 */
export interface RechargeCheckResult {
  ok: boolean;
  error?: string;
  added?: number;
  busy?: boolean;
  remaining?: number;
  capability?: string;
  balance?: number;
  payStatus?: string;
  checkedAt?: string;
  orderAt?: string;
  orderPoints?: number;
}

export async function checkRecharge(): Promise<RechargeCheckResult> {
  try {
    const res = await request(`${base()}/pay/check`, { method: "POST" }, { retries: 0, timeoutMs: 20000 });
    const data = (await res.json().catch(() => ({}))) as RechargeCheckResult;
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `核对失败（${res.status}）` };
    return {
      ok: true,
      added: Number(data.added) || 0,
      busy: !!data.busy,
      remaining: Number(data.remaining) || 0,
      capability: String(data.capability || ""),
      balance: Number(data.balance) || 0,
      payStatus: String(data.payStatus || ""),
      checkedAt: String(data.checkedAt || ""),
      orderAt: String(data.orderAt || ""),
      orderPoints: Number(data.orderPoints) || 0,
    };
  } catch {
    return { ok: false, error: "核对超时，网络不太稳，稍后再点一次" };
  }
}



/* ---------------- PayPal 充值（Orders API 动态下单 + 服务端 capture 入账） ---------------- */

export interface PaypalStatus {
  status: "none" | "pending" | "granted" | string;
  points?: number;
  price?: number;
  currency?: string;
  txn?: string;
  at?: string;
  balance?: number;
  busy?: boolean;
}

export interface PaypalCaptureResult extends PaypalStatus {
  ok: boolean;
  error?: string;
}

/**
 * 向 PayPal 查单并在买家已批准时完成 capture：返回 granted / pending / none。
 * 支付返回页、轮询、「我已付款」都走这个接口，后端按 capture id 幂等入账。
 */
export async function capturePaypalOrder(): Promise<PaypalCaptureResult> {
  try {
    const res = await request(`${base()}/pay/paypal/capture`, { method: "POST" }, { retries: 0, timeoutMs: 20000 });
    const data = (await res.json().catch(() => ({}))) as Partial<PaypalCaptureResult>;
    if (!res.ok || !data.ok) {
      return { ok: false, status: "error", error: data.error || `PayPal 查询失败（${res.status}）` };
    }
    return { ...data, ok: true, status: String(data.status || "pending") };
  } catch {
    return { ok: false, status: "error", error: "网络错误，请稍后重试" };
  }
}

export async function fetchPaypalStatus(): Promise<PaypalStatus | null> {
  try {
    const res = await request(`${base()}/pay/paypal/status`, { cache: "no-store" }, { retries: 1 });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean } & PaypalStatus;
    if (!res.ok || !data.ok) return null;
    return data;
  } catch {
    return null;
  }
}

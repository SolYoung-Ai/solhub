import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";
import { p } from "@/lib/paths";
import {
  capturePaypalOrder,
  checkRecharge,
  createRechargeOrder,
  fetchPayPlans,
  fetchWallet,
  syncRecharge,
  type PaypalPlan,
  type PayPlan,
} from "@/lib/wallet";
import { bestPoints } from "@/lib/recharge";

/**
 * 充值积分弹窗（全局复用）
 * ------------------------
 * 任何「需要积分但余额不够」的场景，都通过 openTopUp() 弹这个面板：
 *   - 直接展示支付宝 / PayPal 两档充值入口，不用跳去钱包页再找；
 *   - 带上 need / have / reason，让用户一眼知道差多少、为了什么；
 *   - 支付宝走原有「下单 → 二维码/深链 → 自动对账」链路；
 *   - PayPal 走收款链接 → 付完自动到账（Webhook），超时再点「我已付款」兜底。
 *
 * 触发器（全站任意 React island / 原生脚本均可）：
 *   import { openTopUp } from "@/lib/topup";  openTopUp({ need, have, reason, locale });
 * 或者派发浏览器事件：
 *   window.dispatchEvent(new CustomEvent("solhub:open-topup", { detail: {...} }));
 */

import { openTopUp, type TopUpOpenOpts } from "@/lib/topup";
export { openTopUp };

export interface TopUpDetail extends TopUpOpenOpts {
  locale: Locale;
}

const TOPUP_EVENT = "solhub:open-topup";

function localeFromDocument(): Locale {
  if (typeof document === "undefined") return "zh";
  const html = (document.documentElement.lang || "").toLowerCase();
  if (html.startsWith("en")) return "en";
  if (html.startsWith("zh-tw") || html.startsWith("zh-hant")) return "zh-tw";
  if (html.startsWith("ja")) return "ja";
  if (html.startsWith("ko")) return "ko";
  return "zh";
}

export default function TopUpDialog({ locale: propLocale }: { locale?: Locale }) {
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<TopUpDetail | null>(null);
  const locale = opts?.locale || propLocale || localeFromDocument();
  const en = usesEnglishCopy(locale);

  const [pick, setPick] = useState<number | null>(null);
  const [pickMethod, setPickMethod] = useState<"alipay" | "paypal">("alipay");
  const [plans, setPlans] = useState<PayPlan[]>([]);
  const [ppPlans, setPpPlans] = useState<PaypalPlan[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);

  const [alipayBusy, setAlipayBusy] = useState(0);
  const [alipayOrder, setAlipayOrder] = useState<{
    points: number;
    price: number;
    url: string;
    qr: string;
    expire: string;
  } | null>(null);
  const [ppBusy, setPpBusy] = useState(0);
  const [ppOrder, setPpOrder] = useState<{ points: number; price: number; url: string } | null>(null);
  const [ppPending, setPpPending] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn" | "info"; text: string } | null>(null);
  const [checkBusy, setCheckBusy] = useState(false);

  /* 监听全局事件打开 */
  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<TopUpOpenOpts>).detail || {};
      setOpts({
        need: typeof d.need === "number" ? d.need : undefined,
        have: typeof d.have === "number" ? d.have : undefined,
        reason: d.reason || "",
        locale: d.locale || localeFromDocument(),
      });
      setMsg(null);
      setAlipayOrder(null);
      setPpOrder(null);
      setPpPending(false);
      setPick(null);
      setPickMethod("alipay");
      setOpen(true);
    };
    window.addEventListener(TOPUP_EVENT, onOpen as EventListener);
    return () => window.removeEventListener(TOPUP_EVENT, onOpen as EventListener);
  }, []);

  /* 打开时拉套餐与余额（余额以服务端为准；也兼容调用方传入的 have） */
  const load = useCallback(async () => {
    setLoadingPlans(true);
    try {
      const [planRes, walletRes] = await Promise.all([
        fetchPayPlans().catch(() => null),
        fetchWallet().catch(() => null),
      ]);
      if (planRes && planRes.ok) {
        setPlans(planRes.plans || []);
        setPpPlans(planRes.paypal || []);
      }
      if (walletRes && walletRes.ok) setBalance(walletRes.data.balance);
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  /* Esc 关闭 */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  /* 支付宝面板打开期间轮询对账 */
  useEffect(() => {
    if (!alipayOrder) return;
    let alive = true;
    let tries = 0;
    const id = window.setInterval(async () => {
      tries += 1;
      const r = await syncRecharge().catch(() => null);
      if (!alive) return;
      if (r && r.ok && r.added > 0) {
        setMsg({ tone: "ok", text: en ? `Top-up credited: +${r.added} points` : `充值到账，+${r.added} 积分` });
        setBalance(r.balance || (r.added ? null : balance));
        setAlipayOrder(null);
        void load();
        return;
      }
      if (tries >= 72 && alive) {
        setAlipayOrder(null);
        setMsg({
          tone: "warn",
          text: en ? "Haven't seen the payment yet — refresh after paying." : "还没收到付款。付完刷新页面，积分会自动到账。",
        });
      }
    }, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [alipayOrder, en, load, balance]);

  /* PayPal 面板打开期间每 5 秒查单：买家批准后服务端自动 capture 并入账 */
  useEffect(() => {
    if (!ppOrder) return;
    let alive = true;
    const id = window.setInterval(async () => {
      const st = await capturePaypalOrder().catch(() => null);
      if (!alive || !st || !st.ok) return;
      if (st.status === "granted") {
        setPpOrder(null);
        setPpPending(false);
        setMsg({ tone: "ok", text: en ? "PayPal payment confirmed — points credited." : "PayPal 付款已确认，积分已到账。" });
        void load();
      }
    }, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [ppOrder, en, load]);

  const startAlipay = async (points: number) => {
    if (alipayBusy) return;
    setAlipayBusy(points);
    setMsg(null);
    try {
      const res = await createRechargeOrder(points);
      if (!res.ok) {
        setMsg({ tone: "warn", text: res.error });
        return;
      }
      setAlipayOrder({ points, price: res.price || 0, url: res.url, qr: res.qr, expire: res.expire });
    } finally {
      setAlipayBusy(0);
    }
  };

  const startPayPal = async (points: number) => {
    if (ppBusy) return;
    setPpBusy(points);
    setMsg(null);
    try {
      const res = await createRechargeOrder(points, "paypal");
      if (!res.ok) {
        setMsg({ tone: "warn", text: res.error });
        return;
      }
      setPpOrder({ points, price: res.price || 0, url: res.url });
    } finally {
      setPpBusy(0);
    }
  };

  const markPayPalPaid = async () => {
    if (!ppOrder) return;
    const st = await capturePaypalOrder().catch(() => null);
    if (!st) {
      setMsg({ tone: "warn", text: en ? "Network error — try again." : "网络错误，请重试。" });
      return;
    }
    if (st.ok && st.status === "granted") {
      setPpOrder(null);
      setPpPending(false);
      setMsg({ tone: "ok", text: en ? "PayPal payment confirmed — points credited." : "PayPal 付款已确认，积分已到账。" });
      void load();
      return;
    }
    if (st.ok && st.busy) {
      setMsg({ tone: "info", text: en ? "Still confirming — try again in a few seconds." : "正在确认中，请稍等几秒再点一次。" });
      return;
    }
    if (!st.ok) {
      setMsg({ tone: "warn", text: st.error || (en ? "PayPal check failed, try again." : "PayPal 核对失败，请重试。") });
      return;
    }
    if (st.status === "none") {
      setMsg({ tone: "info", text: en ? "No pending PayPal order — recreate the order." : "没有待确认的 PayPal 订单，请重新下单。" });
      return;
    }
    setMsg({
      tone: "info",
      text: en
        ? "No PayPal payment detected yet. Finish paying in the PayPal page; if you already paid, wait a few seconds and tap again."
        : "还没检测到 PayPal 付款。请先在 PayPal 页面完成支付；若已扣款，等几秒再点一次。",
    });
  };

  const doCheckAlipay = async () => {
    if (checkBusy) return;
    setCheckBusy(true);
    try {
      const r = await checkRecharge();
      if (!r.ok) {
        setMsg({ tone: "warn", text: r.error || (en ? "Check failed. Try again." : "核对失败，再点一次试试。") });
        return;
      }
      if ((r.added || 0) > 0) {
        setMsg({ tone: "ok", text: en ? `Credited +${r.added} points` : `已到账 +${r.added} 积分` });
        setAlipayOrder(null);
        void load();
        return;
      }
      if (r.payStatus === "PAID") {
        setMsg({ tone: "info", text: en ? "Alipay has charged you — the credit is still syncing, try again in ~10 seconds." : "支付宝已扣款，积分还在同步，等 10 秒左右再点一次就会到账。" });
        return;
      }
      if (r.payStatus === "PENDING") {
        setMsg({ tone: "info", text: en ? "No payment yet — finish paying, then tap again." : "还没收到付款。扫完码付成功后再点一次。" });
        return;
      }
      setMsg({ tone: "info", text: en ? "No payment record yet — pay first, then tap this button." : "还没有查到付款记录。先付款，再点一次这个按钮。" });
    } finally {
      setCheckBusy(false);
    }
  };

  if (!open || !opts) return null;

  const have = typeof opts.have === "number" ? opts.have : balance;
  const need = typeof opts.need === "number" ? opts.need : undefined;
  const shortfall = need !== undefined && typeof have === "number" ? Math.max(0, need - have) : undefined;

  const tiers = (() => {
    const map = new Map<number, { points: number; alipayPrice?: number; paypalPrice?: number }>();
    for (const p of plans) {
      const cur = map.get(p.points) || { points: p.points };
      cur.alipayPrice = p.price;
      map.set(p.points, cur);
    }
    for (const p of ppPlans) {
      const cur = map.get(p.points) || { points: p.points };
      cur.paypalPrice = p.price;
      map.set(p.points, cur);
    }
    return [...map.values()].sort((a, b) => a.points - b.points);
  })();
  const best = (() => {
    const withAlipay = tiers.filter((t) => t.alipayPrice !== undefined);
    return withAlipay.length > 1 ? bestPoints(withAlipay.map((t) => ({ points: t.points, price: t.alipayPrice as number }))) : 0;
  })();
  const pickTier = pick !== null ? tiers.find((t) => t.points === pick) : undefined;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label={en ? "Top up points" : "充值积分"}
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-[440px] overflow-hidden rounded-[18px] border border-border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <p className="font-display text-[14px] font-bold text-foreground">{en ? "Top up points" : "充值积分"}</p>
            </div>
            <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
              {shortfall !== undefined && shortfall > 0
                ? en
                  ? `${opts.reason ? opts.reason + " · " : ""}You need ${need} points and have ${have}, ${shortfall} short.`
                  : `${opts.reason ? opts.reason + " · " : ""}这次需要 ${need} 积分，当前 ${have}，还差 ${shortfall}。`
                : opts.reason
                  ? en
                    ? `${opts.reason} — top up and try again.`
                    : `${opts.reason}——充值后即可继续。`
                  : en
                    ? "Pick a tier below and it lands automatically."
                    : "选个档位，付款后积分自动到账。"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={en ? "Close" : "关闭"}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto px-4 py-3.5">
          {loadingPlans && tiers.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {en ? "Loading tiers…" : "正在读取档位…"}
            </div>
          ) : tiers.length === 0 ? (
            <p className="py-6 text-center text-[12px] leading-5 text-muted-foreground">
              {en ? "Top-up isn't available right now — try the redeem code on the wallet page." : "充值通道暂不可用，可到钱包页用兑换码。"}
            </p>
          ) : (
            <>
              {/* 第 1 步：选积分方案（¥ 与 $ 合并展示，按积分去重；底部带积分换算） */}
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {en ? "1 · Choose a package" : "1 · 选择积分方案"}
              </p>
              <div className="grid gap-2 sm:grid-cols-3">
                {tiers.map((t) => {
                  const active = pick === t.points;
                  const isBest = t.points === best;
                  return (
                    <button
                      key={t.points}
                      type="button"
                      onClick={() => {
                        setPick(t.points);
                        setAlipayOrder(null);
                        setPpOrder(null);
                        setMsg(null);
                      }}
                      className={`relative flex flex-col items-start rounded-[10px] border px-3 py-2.5 text-left transition-colors ${
                        active
                          ? "border-accent bg-accent/10 ring-1 ring-accent"
                          : "border-border bg-secondary/40 hover:border-accent/50 hover:bg-accent/5"
                      }`}
                    >
                      {isBest && tiers.length > 1 && (
                        <span className="absolute right-1.5 top-1.5 rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                          {en ? "Best value" : "最划算"}
                        </span>
                      )}
                      <span className="font-display text-[16px] font-extrabold leading-none text-foreground">{t.points.toLocaleString("en-US")}</span>
                      <span className="mt-0.5 text-[11px] text-muted-foreground">{en ? "points" : "积分"}</span>
                      <span className="mt-1 text-[12px] font-semibold text-accent">
                        {t.alipayPrice !== undefined ? `¥${t.alipayPrice}` : ""}
                        {t.alipayPrice !== undefined && t.paypalPrice !== undefined ? <span className="mx-1 text-muted-foreground/60">/</span> : null}
                        {t.paypalPrice !== undefined ? `$${t.paypalPrice}` : ""}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* 第 2 步：选支付方式 → 二维码 / 跳转 */}
              {pickTier && (
                <>
                  <p className="mb-2 mt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {en ? "2 · Choose a payment method" : "2 · 选择支付方式"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {pickTier.alipayPrice !== undefined && (
                      <button
                        type="button"
                        onClick={() => { setPickMethod("alipay"); setPpOrder(null); setMsg(null); }}
                        className={`flex items-center gap-1.5 rounded-[10px] border px-3.5 py-2 text-[12px] font-medium transition-colors ${
                          pickMethod === "alipay" ? "border-accent bg-accent/10 text-accent" : "border-border text-muted-foreground hover:border-accent/40 hover:text-foreground"
                        }`}
                      >
                        {en ? "Alipay" : "支付宝"} · ¥{pickTier.alipayPrice}
                      </button>
                    )}
                    {pickTier.paypalPrice !== undefined && (
                      <button
                        type="button"
                        onClick={() => { setPickMethod("paypal"); setAlipayOrder(null); setMsg(null); }}
                        className={`flex items-center gap-1.5 rounded-[10px] border px-3.5 py-2 text-[12px] font-medium transition-colors ${
                          pickMethod === "paypal" ? "border-accent bg-accent/10 text-accent" : "border-border text-muted-foreground hover:border-accent/40 hover:text-foreground"
                        }`}
                      >
                        PayPal / {en ? "Credit Card" : "信用卡"} · ${pickTier.paypalPrice}
                      </button>
                    )}
                  </div>

                  <div className="mt-3">
                    {pickMethod === "alipay" && pickTier.alipayPrice !== undefined && (
                      <>
                        {!alipayOrder && (
                          <button
                            type="button"
                            onClick={() => void startAlipay(pickTier.points)}
                            disabled={alipayBusy > 0}
                            className="btn btn-accent btn-lg w-full disabled:opacity-60"
                          >
                            {alipayBusy === pickTier.points ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                            {alipayBusy === pickTier.points
                              ? (en ? "Creating order…" : "正在创建订单…")
                              : en ? `Pay ¥${pickTier.alipayPrice} with Alipay` : `用支付宝支付 ¥${pickTier.alipayPrice}`}
                          </button>
                        )}
                        {alipayOrder && (
                          <div className="rounded-[14px] border border-accent/30 bg-accent/5 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[12px] font-semibold text-foreground">
                                {alipayOrder.points.toLocaleString("en-US")} {en ? "points" : "积分"} · ¥{alipayOrder.price}
                              </p>
                              <button type="button" onClick={() => setAlipayOrder(null)} className="text-[11px] text-muted-foreground hover:text-foreground">
                                {en ? "Close" : "关闭"}
                              </button>
                            </div>
                            <div className="mt-2 flex flex-col items-center gap-2">
                              {alipayOrder.qr ? (
                                <div className="rounded-[10px] border border-border bg-white p-2">
                                  <img src={alipayOrder.qr} alt={en ? "Alipay QR code" : "支付宝付款二维码"} width={168} height={168} className="block h-[168px] w-[168px]" />
                                </div>
                              ) : (
                                <p className="text-center text-[12px] leading-5 text-muted-foreground">
                                  {en ? "Open the link below in Alipay to pay." : "请在支付宝里打开下面的链接完成付款。"}
                                </p>
                              )}
                              <a href={alipayOrder.url} className="btn btn-accent btn-sm w-full">
                                {en ? "Open in Alipay" : "在支付宝中打开"}
                              </a>
                              <p className="text-center text-[11px] leading-4 text-muted-foreground">
                                {en ? "Points land automatically — no need to confirm." : "付款后积分自动到账，不用回来确认。"}
                              </p>
                              <button
                                type="button"
                                onClick={() => void doCheckAlipay()}
                                disabled={checkBusy}
                                className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[10px] border border-border bg-secondary/50 text-[12px] font-medium text-foreground hover:border-accent/50 hover:text-accent disabled:opacity-60"
                              >
                                {checkBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                                {checkBusy ? (en ? "Checking…" : "正在核对…") : en ? "I've paid — check now" : "我已付款，检查一下"}
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}

                    {pickMethod === "paypal" && pickTier.paypalPrice !== undefined && (
                      <>
                        {!ppOrder && (
                          <button
                            type="button"
                            onClick={() => void startPayPal(pickTier.points)}
                            disabled={ppBusy > 0}
                            className="btn btn-accent btn-lg w-full disabled:opacity-60"
                          >
                            {ppBusy === pickTier.points ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                            {ppBusy === pickTier.points
                              ? (en ? "Creating order…" : "正在创建订单…")
                              : en ? `Pay $${pickTier.paypalPrice} with PayPal` : `用 PayPal 支付 $${pickTier.paypalPrice}`}
                          </button>
                        )}
                        {ppOrder && (
                          <div className="rounded-[14px] border border-accent/30 bg-accent/5 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[12px] font-semibold text-foreground">
                                {ppOrder.points.toLocaleString("en-US")} {en ? "points" : "积分"} · ${ppOrder.price}
                              </p>
                              <button type="button" onClick={() => setPpOrder(null)} className="text-[11px] text-muted-foreground hover:text-foreground">
                                {en ? "Close" : "关闭"}
                              </button>
                            </div>
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              <a href={ppOrder.url} target="_blank" rel="noopener noreferrer" className="btn btn-accent flex-1 gap-1.5 px-3 text-[12px]">
                                {en ? "Open PayPal checkout" : "打开 PayPal 收款页"}
                              </a>
                              <button type="button" onClick={() => void markPayPalPaid()} className="btn btn-outline btn-sm">
                                {en ? "I've paid" : "我已付款"}
                              </button>
                            </div>
                            <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                              {en
                                ? "Pay in the checkout window; points land automatically once PayPal confirms."
                                : "打开收款页完成付款，积分会自动到账。超过 1 分钟没到账再点「我已付款」。"}
                            </p>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}

              {ppPending && !ppOrder && (
                <p className="mt-2 text-[11px] leading-4 text-accent">
                  {en ? "PayPal order recorded — waiting for PayPal confirmation…" : "PayPal 订单已登记，正在等待确认…"}
                </p>
              )}

              {msg && (
                <p className={`mt-2 text-[12px] leading-5 ${msg.tone === "ok" ? "text-success" : msg.tone === "warn" ? "text-destructive" : "text-accent"}`}>
                  {msg.text}
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          <a href={p("/wallet/", locale)} className="text-[11px] text-muted-foreground hover:text-foreground">
            {en ? "Open wallet →" : "打开钱包 →"}
          </a>
          {typeof have === "number" && (
            <span className="text-[11px] text-muted-foreground">
              {en ? `Balance: ${have.toLocaleString("en-US")} pts` : `当前余额：${have.toLocaleString("en-US")} 积分`}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

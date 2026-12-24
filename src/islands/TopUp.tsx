import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Clock,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Zap,
} from "lucide-react";
import { fetchMe } from "@/lib/auth";
import {
  checkRecharge,
  claimPaypalPaid,
  createRechargeOrder,
  fetchPaypalStatus,
  fetchPayPlans,
  fetchWallet,
  syncRecharge,
  type PaypalPlan,
  type PayPlan,
  type WalletData,
} from "@/lib/wallet";
import { pointsWorth } from "@/lib/points-worth";
import { bestPoints } from "@/lib/recharge";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 充值积分（/wallet/topup/）
 * ========================
 *
 * 从钱包页拆出来独立成二级页：钱包页原来把「选套餐 → 选支付方式 → 二维码」
 * 全塞在一张卡里，字号小、层级挤，像一张表单；独立后按大厂收银台的结构做：
 *   - 顶部三步指示：选择套餐 → 确认支付 → 到账完成
 *   - 左栏：套餐卡片（单价/换算在一张卡上说清）、支付方式单选、常见问题
 *   - 右栏：sticky 订单摘要（套餐、支付方式、应付金额、主按钮、安全说明）
 *   - 支付中：二维码 + 自动核对状态 + 步骤指引，付款成功直接进成功态
 *
 * 数据口径与钱包页一致：全部来自 /pay/plans 与 /wallet，前端不写死价格，
 * 也不做本地乐观加积分 —— 到账数字以 /pay/sync 与 /wallet 为准。
 */

interface Props {
  locale?: Locale;
}

type Stage = "select" | "pay" | "done";
type MsgTone = "ok" | "info" | "warn";
interface Msg {
  tone: MsgTone;
  text: string;
}
interface Receipt {
  points: number;
  price?: number;
  currency?: "¥" | "$";
  method: "alipay" | "paypal";
  balance: number;
}

function fmt(n: number): string {
  return (Number(n) || 0).toLocaleString("en-US");
}

function Notice({ msg }: { msg: Msg }) {
  const cls =
    msg.tone === "ok"
      ? "border-success/25 bg-success/10 text-success"
      : msg.tone === "warn"
        ? "border-destructive/25 bg-destructive/10 text-destructive"
        : "border-border bg-secondary/60 text-foreground/80";
  return (
    <p role="status" className={`rounded-[10px] border px-3.5 py-2.5 text-[12px] leading-5 ${cls}`}>
      {msg.text}
    </p>
  );
}

export default function TopUp({ locale = "zh" }: Props) {
  const en = usesEnglishCopy(locale);

  const [state, setState] = useState<"loading" | "ready" | "guest" | "error">("loading");
  const [data, setData] = useState<WalletData | null>(null);
  const [plans, setPlans] = useState<PayPlan[]>([]);
  const [ppPlans, setPpPlans] = useState<PaypalPlan[]>([]);
  const [plansState, setPlansState] = useState<"loading" | "ready" | "error">("loading");

  const [pick, setPick] = useState<number | null>(null);
  const [pickMethod, setPickMethod] = useState<"alipay" | "paypal">("alipay");
  const [stage, setStage] = useState<Stage>("select");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [expired, setExpired] = useState(false);
  const [checkBusy, setCheckBusy] = useState(false);
  const [ppPending, setPpPending] = useState(false);

  const [payOrder, setPayOrder] = useState<{ points: number; price: number; url: string; qr: string; expire: string } | null>(null);
  const [ppOrder, setPpOrder] = useState<{ points: number; price: number; url: string } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  /* 一次结算只触发一次成功态：轮询 / 主动核对 / 页面挂载对账可能同时命中 */
  const settledRef = useRef(false);

  /* 合并支付宝档（¥）与 PayPal 档（$），按积分去重排序 */
  const tiers = useMemo(() => {
    const map = new Map<number, { points: number; alipayPrice?: number; paypalPrice?: number; sku?: string }>();
    for (const plan of plans) {
      const cur = map.get(plan.points) || { points: plan.points };
      cur.alipayPrice = plan.price;
      cur.sku = plan.sku;
      map.set(plan.points, cur);
    }
    for (const plan of ppPlans) {
      const cur = map.get(plan.points) || { points: plan.points };
      cur.paypalPrice = plan.price;
      map.set(plan.points, cur);
    }
    return [...map.values()].sort((a, b) => a.points - b.points);
  }, [plans, ppPlans]);

  const bestTierPoints = useMemo(() => {
    const withAlipay = tiers.filter((t) => t.alipayPrice !== undefined);
    if (withAlipay.length > 1) return bestPoints(withAlipay.map((t) => ({ points: t.points, price: t.alipayPrice as number })));
    return 0;
  }, [tiers]);

  const pickTier = pick !== null ? tiers.find((t) => t.points === pick) : undefined;
  const methodLabel = pickMethod === "paypal" ? "PayPal" : en ? "Alipay" : "支付宝";
  const selectedPrice =
    pickTier === undefined
      ? undefined
      : pickMethod === "paypal"
        ? pickTier.paypalPrice ?? pickTier.alipayPrice
        : pickTier.alipayPrice ?? pickTier.paypalPrice;
  const priceText = selectedPrice !== undefined ? `${pickMethod === "paypal" ? "$" : "¥"}${selectedPrice}` : "—";

  const reloadWallet = useCallback(async (): Promise<WalletData | null> => {
    const res = await fetchWallet().catch(() => null);
    if (res?.ok) {
      setData(res.data);
      return res.data;
    }
    return null;
  }, []);

  const load = useCallback(async () => {
    setState("loading");
    const me = await fetchMe().catch(() => null);
    const [res, planRes] = await Promise.all([fetchWallet(), fetchPayPlans().catch(() => null)]);
    if (planRes?.ok) {
      setPlans(planRes.plans);
      setPpPlans(planRes.paypal || []);
      setPlansState("ready");
    } else {
      setPlansState("error");
    }
    if (res.ok) {
      setData(res.data);
      setState("ready");
      return;
    }
    setState(res.reason === "unauth" || !me ? "guest" : "error");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* 默认选中：?points=3000 优先，否则推荐「最划算」档，再次是第一个档 */
  useEffect(() => {
    if (state !== "ready" || !tiers.length || pick !== null) return;
    let wanted = 0;
    try {
      wanted = Number(new URLSearchParams(window.location.search).get("points")) || 0;
    } catch {
      /* SSR / 隐私模式忽略 */
    }
    if (wanted && tiers.some((t) => t.points === wanted)) {
      setPick(wanted);
      return;
    }
    setPick(bestTierPoints || tiers[0].points);
  }, [state, tiers, pick, bestTierPoints]);

  /* 切档位后，若当前支付方式不支持该档位，自动切到可用的那个 */
  useEffect(() => {
    if (pick === null) return;
    const tier = tiers.find((t) => t.points === pick);
    if (!tier) return;
    if (pickMethod === "alipay" && tier.alipayPrice === undefined && tier.paypalPrice !== undefined) setPickMethod("paypal");
    if (pickMethod === "paypal" && tier.paypalPrice === undefined && tier.alipayPrice !== undefined) setPickMethod("alipay");
  }, [pick, pickMethod, tiers]);

  const finish = useCallback(
    async (r: Omit<Receipt, "balance">, fallbackBalance = 0) => {
      settledRef.current = true;
      const fresh = await reloadWallet();
      setReceipt({ ...r, balance: fresh?.balance ?? fallbackBalance });
      setPayOrder(null);
      setPpOrder(null);
      setMsg(null);
      setExpired(false);
      setPpPending(false);
      setStage("done");
    },
    [reloadWallet],
  );

  /* 进页面先对一次账：上次付款成功但回跳时没入账的，这里补进来并直接展示成功态 */
  useEffect(() => {
    if (state !== "ready" || settledRef.current) return;
    let alive = true;
    void (async () => {
      const r = await syncRecharge().catch(() => null);
      if (!alive || settledRef.current) return;
      if (r?.ok && r.added > 0) {
        await finish({ points: r.added, method: "alipay" }, r.balance);
        return;
      }
      const st = await fetchPaypalStatus().catch(() => null);
      if (!alive || settledRef.current || !st || st.status !== "granted") return;
      await finish({ points: st.points || 0, price: st.price, currency: "$", method: "paypal" });
    })();
    return () => {
      alive = false;
    };
  }, [state, finish]);

  const createOrder = async () => {
    if (!pickTier || busy) return;
    if (pickMethod === "alipay" && pickTier.alipayPrice === undefined) return;
    if (pickMethod === "paypal" && pickTier.paypalPrice === undefined) return;
    setBusy(true);
    setMsg(null);
    setExpired(false);
    setPpPending(false);
    settledRef.current = false;
    try {
      const res = await createRechargeOrder(pickTier.points, pickMethod);
      if (!res.ok) {
        setMsg({ tone: "warn", text: res.error });
        return;
      }
      if (pickMethod === "alipay") {
        setPayOrder({
          points: pickTier.points,
          price: res.price || pickTier.alipayPrice || 0,
          url: res.url,
          qr: res.qr,
          expire: res.expire,
        });
        setPpOrder(null);
      } else {
        setPpOrder({ points: pickTier.points, price: res.price || pickTier.paypalPrice || 0, url: res.url });
        setPayOrder(null);
      }
      setStage("pay");
    } finally {
      setBusy(false);
    }
  };

  /* 支付宝面板打开期间自动核对：扫码付完自动入账，最多盯 6 分钟 */
  useEffect(() => {
    if (stage !== "pay" || pickMethod !== "alipay" || !payOrder) return;
    let alive = true;
    let tries = 0;
    const id = window.setInterval(async () => {
      tries += 1;
      const r = await syncRecharge().catch(() => null);
      if (!alive || settledRef.current) return;
      if (r?.ok && r.added > 0) {
        await finish(
          { points: payOrder.points, price: payOrder.price, currency: "¥", method: "alipay" },
          r.balance,
        );
        return;
      }
      if (tries >= 72 && alive) {
        window.clearInterval(id);
        setExpired(true);
        setMsg({
          tone: "warn",
          text: en
            ? "This QR code has expired or the payment wasn't detected. Regenerate it to try again."
            : "二维码已过期或暂未检测到付款，点下面按钮重新生成二维码。",
        });
      }
    }, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [stage, pickMethod, payOrder, en, finish]);

  /* PayPal 面板打开期间每 5 秒查一次：Webhook 确认后自动进成功态 */
  useEffect(() => {
    if (stage !== "pay" || pickMethod !== "paypal" || !ppOrder) return;
    let alive = true;
    const id = window.setInterval(async () => {
      const st = await fetchPaypalStatus().catch(() => null);
      if (!alive || settledRef.current || !st) return;
      if (st.status === "granted") {
        await finish({ points: ppOrder.points, price: ppOrder.price, currency: "$", method: "paypal" });
      } else if (st.status === "pending") {
        setPpPending(true);
      }
    }, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [stage, pickMethod, ppOrder, finish]);

  /* 「我已完成支付」：区分没付 / 扣款同步中 / 已到账 */
  const doCheck = async () => {
    if (checkBusy) return;
    setCheckBusy(true);
    setMsg(null);
    try {
      const r = await checkRecharge();
      if (!r.ok) {
        setMsg({ tone: "warn", text: r.error || (en ? "Check failed, try again." : "核对失败，再点一次试试。") });
        return;
      }
      if ((r.added || 0) > 0) {
        await finish(
          { points: payOrder?.points ?? r.added ?? 0, price: payOrder?.price, currency: "¥", method: "alipay" },
          r.balance,
        );
        return;
      }
      if (r.payStatus === "PAID") {
        setMsg({
          tone: "info",
          text: en
            ? "Alipay has charged you — the entitlement is still syncing. Try again in ~10 seconds."
            : "支付宝已扣款，权益还在同步。等 10 秒左右再点一次就会到账。",
        });
        return;
      }
      if (r.payStatus === "PENDING") {
        setMsg({
          tone: "info",
          text: en
            ? "No payment yet — finish scanning and paying, then tap this button again."
            : "还没收到付款。扫完码付成功后再点一次，积分会自动到账。",
        });
        return;
      }
      if (r.payStatus === "REFUNDED") {
        setMsg({ tone: "warn", text: en ? "This order was refunded." : "这笔订单已退款。" });
        return;
      }
      setMsg({
        tone: "info",
        text: en
          ? "No payment record found yet — pay with Alipay first, then tap this button again."
          : "还没有查到付款记录。先用支付宝扫码付掉，再点一次这个按钮。",
      });
    } finally {
      setCheckBusy(false);
    }
  };

  const markPayPalPaid = async () => {
    if (!ppOrder) return;
    setMsg(null);
    const r = await claimPaypalPaid(ppOrder.points);
    if (!r.ok) {
      setMsg({ tone: "warn", text: r.error || (en ? "Could not record it, try again." : "登记失败，请重试") });
      return;
    }
    const st = await fetchPaypalStatus().catch(() => null);
    if (st?.status === "granted") {
      await finish({ points: ppOrder.points, price: ppOrder.price, currency: "$", method: "paypal" });
      return;
    }
    setPpPending(true);
    setMsg({
      tone: "info",
      text: en
        ? "Recorded. Points land as soon as PayPal confirms — usually within seconds."
        : "已记录。PayPal 确认付款后积分会自动到账，通常几秒内。",
    });
  };

  const backToSelect = () => {
    setStage("select");
    setPayOrder(null);
    setPpOrder(null);
    setMsg(null);
    setExpired(false);
    setPpPending(false);
  };

  const topUpAgain = () => {
    settledRef.current = false;
    setReceipt(null);
    setStage("select");
    setPayOrder(null);
    setPpOrder(null);
    setMsg(null);
    setExpired(false);
    setPpPending(false);
  };

  /* ---------------- 加载 / 登录 / 错误态 ---------------- */
  if (state === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {en ? "Opening checkout…" : "正在打开充值页…"}
      </div>
    );
  }

  if (state === "guest") {
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-[18px] border border-border bg-card text-accent">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 font-display text-xl font-extrabold text-foreground">
          {en ? "Sign in to top up" : "登录后充值积分"}
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-[13px] leading-6 text-muted-foreground">
          {en
            ? "Top-up needs to know which wallet to credit. Sign in first — you'll come right back here."
            : "充值需要知道给哪个账号入账，先登录一下，登录后会自动回到这里。"}
        </p>
        <a href={p("/login/?next=/wallet/topup/", locale)} className="btn btn-accent btn-lg mt-5">
          {en ? "Sign in" : "去登录"}
        </a>
      </div>
    );
  }

  if (state === "error" || !data) {
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Checkout failed to load" : "充值页没能加载出来"}</p>
        <p className="mt-1 text-[13px] text-muted-foreground">{en ? "Network hiccup — try again." : "网络不稳定，再试一次。"}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline btn-lg mt-5 px-5 text-sm">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  /* ---------------- 到账成功态 ---------------- */
  if (stage === "done" && receipt) {
    return (
      <div className="mx-auto max-w-[560px]">
        <div className="mb-5">
          <a href={p("/wallet/", locale)} className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {en ? "Back to wallet" : "返回钱包"}
          </a>
        </div>
        <section className="animate-rise rounded-[20px] border border-border bg-card p-8 text-center shadow-card">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-success/12 text-success">
            <Check className="h-7 w-7" strokeWidth={2.6} aria-hidden="true" />
          </span>
          <h2 className="mt-4 font-display text-[22px] font-extrabold tracking-tight text-foreground">
            {en ? "Top-up complete" : "充值成功"}
          </h2>
          <p className="mt-1.5 text-[14px] text-foreground/75">
            {en ? `+${fmt(receipt.points)} points added to your wallet` : `+${fmt(receipt.points)} 积分已到账`}
          </p>
          <div className="mx-auto mt-5 flex max-w-[300px] items-center justify-between rounded-[12px] border border-border bg-secondary/40 px-4 py-3 text-left">
            <span className="text-[13px] text-muted-foreground">{en ? "Current balance" : "当前余额"}</span>
            <span className="font-display text-[16px] font-extrabold tabular-nums text-foreground">
              {fmt(receipt.balance)} <span className="text-[12px] font-normal text-muted-foreground">{en ? "pts" : "积分"}</span>
            </span>
          </div>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <a href={p("/wallet/", locale)} className="btn btn-primary h-12 text-[15px] font-semibold sm:px-6">
              {en ? "Back to wallet" : "返回钱包"}
            </a>
            <button type="button" onClick={topUpAgain} className="btn btn-outline h-12 text-[15px] sm:px-6">
              {en ? "Top up again" : "再充一笔"}
            </button>
          </div>
          <p className="mt-4 text-[12px] leading-5 text-muted-foreground">
            {en
              ? "Points are in your wallet now — use them for boosts, sponsor cards, AI analyses and assistant replies."
              : "积分已计入钱包，可用于助推、赞助卡、AI 分析与AI助理对话。"}
          </p>
        </section>
      </div>
    );
  }

  /* ---------------- 套餐未取到（加载失败） ---------------- */
  if (!tiers.length) {
    return (
      <div className="mx-auto max-w-[560px]">
        <div className="mb-5">
          <a href={p("/wallet/", locale)} className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {en ? "Back to wallet" : "返回钱包"}
          </a>
        </div>
        <section className="rounded-[20px] border border-border bg-card p-8 text-center shadow-card">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-muted-foreground">
            <Clock className="h-5 w-5" aria-hidden="true" />
          </span>
          <h2 className="mt-4 font-display text-[18px] font-bold text-foreground">
            {plansState === "loading"
              ? en ? "Loading top-up plans…" : "正在获取充值套餐…"
              : en ? "Couldn't load top-up plans" : "暂时无法获取充值套餐"}
          </h2>
          <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
            {plansState === "loading"
              ? en
                ? "Fetching the latest plans for Alipay and PayPal."
                : "正在获取支付宝 / PayPal 的最新充值套餐。"
              : en
                ? "The payment channel is available, but plans failed to load. Try again — redeem codes in your wallet still work."
                : "支付通道正常，只是套餐没有加载出来。请重试；钱包页的兑换码仍然可用。"}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => void load()} className="btn btn-accent btn-lg sm:px-6">
              {en ? "Retry" : "重试"}
            </button>
            <a href={p("/wallet/", locale)} className="btn btn-outline btn-lg sm:px-6">
              {en ? "Back to wallet" : "返回钱包"}
            </a>
          </div>
        </section>
      </div>
    );
  }

  const steps = en ? ["Choose a plan", "Confirm & pay", "Done"] : ["选择套餐", "确认支付", "到账完成"];
  const currentStep = stage === "select" ? 0 : 1;

  const checkMsgNode = msg ? <Notice msg={msg} /> : null;

  const pendingBadge = (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-foreground/70">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
      {en ? "Awaiting payment" : "等待支付"}
    </span>
  );

  return (
    <div className="mx-auto max-w-[1040px]">
      {/* 页头：返回 + 标题 + 安全标识 */}
      <div className="mb-5">
        <a href={p("/wallet/", locale)} className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {en ? "Back to wallet" : "返回钱包"}
        </a>
        <div className="mt-2.5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-[22px] font-extrabold tracking-tight text-foreground sm:text-[26px]">
              {en ? "Top up points" : "充值积分"}
            </h1>
            <p className="mt-1.5 text-[14px] leading-6 text-muted-foreground">
              {en
                ? "Choose a plan and pay with Alipay or PayPal — points land in your wallet instantly."
                : "选择套餐并用支付宝或 PayPal 完成支付，积分实时到账。"}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden="true" />
            {en ? "Secure checkout" : "安全支付"}
          </span>
        </div>
      </div>

      {/* 三步指示 */}
      <ol className="mb-5 flex items-center gap-2 sm:mb-6 sm:gap-3" aria-label={en ? "Checkout progress" : "充值进度"}>
        {steps.map((label, i) => (
          <li key={label} className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums ${
                i < currentStep
                  ? "border-accent bg-accent text-accent-foreground"
                  : i === currentStep
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-border text-muted-foreground"
              }`}
            >
              {i < currentStep ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : i + 1}
            </span>
            <span className={`truncate text-[13px] ${i === currentStep ? "font-medium text-foreground" : "text-muted-foreground"}`}>{label}</span>
            {i < steps.length - 1 && <span className={`h-px flex-1 ${i < currentStep ? "bg-accent/50" : "bg-border"}`} aria-hidden="true" />}
          </li>
        ))}
      </ol>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_336px]">
        {/* ==================== 左栏 ==================== */}
        <div className="min-w-0 space-y-4">
          {stage === "select" && (
            <>
              {/* 1. 选择套餐 */}
              <section className="overflow-hidden rounded-[16px] border border-border bg-card shadow-card">
                <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
                  <h2 className="font-display text-[15px] font-bold text-foreground">
                    {en ? "1 · Choose a plan" : "1 · 选择积分套餐"}
                  </h2>
                </div>
                <div className="p-4 sm:p-5">
                  <div className="grid gap-3 sm:grid-cols-3">
                    {tiers.map((t) => {
                      const active = pick === t.points;
                      const isBest = t.points === bestTierPoints && tiers.length > 1;
                      const w = pointsWorth(t.points);
                      /* 价格按当前支付方式显示当前币种，另一币种作为次要信息 */
                      const primary =
                        pickMethod === "paypal"
                          ? t.paypalPrice !== undefined
                            ? `$${t.paypalPrice}`
                            : `¥${t.alipayPrice}`
                          : t.alipayPrice !== undefined
                            ? `¥${t.alipayPrice}`
                            : `$${t.paypalPrice}`;
                      const secondary =
                        pickMethod === "paypal"
                          ? t.alipayPrice !== undefined && t.paypalPrice !== undefined
                            ? `¥${t.alipayPrice}`
                            : ""
                          : t.paypalPrice !== undefined && t.alipayPrice !== undefined
                            ? `$${t.paypalPrice}`
                            : "";
                      return (
                        <button
                          key={t.points}
                          type="button"
                          onClick={() => {
                            setPick(t.points);
                            setMsg(null);
                          }}
                          aria-pressed={active}
                          className={`relative flex flex-col rounded-[14px] border p-4 text-left transition-all ${
                            active
                              ? "border-accent bg-accent/[0.06] shadow-[0_0_0_1px_var(--color-accent)]"
                              : "border-border bg-card hover:border-border-strong hover:bg-secondary/30"
                          }`}
                        >
                          <div className="flex h-5 items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5">
                              {isBest && (
                                <span className="rounded-full bg-foreground px-2 py-0.5 text-[11px] font-semibold leading-none text-background">
                                  {en ? "Best value" : "最划算"}
                                </span>
                              )}
                            </span>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                active ? "border-accent bg-accent text-accent-foreground" : "border-border-strong text-transparent"
                              }`}
                              aria-hidden="true"
                            >
                              <Check className="h-3 w-3" strokeWidth={3} />
                            </span>
                          </div>
                          <div className="mt-2.5 flex items-baseline gap-1">
                            <span className="font-display text-[24px] font-extrabold leading-none tracking-tight text-foreground">
                              {fmt(t.points)}
                            </span>
                            <span className="text-[12px] text-muted-foreground">{en ? "pts" : "积分"}</span>
                          </div>
                          <div className="mt-2.5 flex items-baseline gap-1.5">
                            <span className="text-[16px] font-semibold text-foreground">{primary}</span>
                            {secondary && <span className="text-[12px] text-muted-foreground">{secondary}</span>}
                          </div>
                          {/* 权益按项拆开：flex-wrap 只在项之间换行，不会把「3」和「次上架」拆到两行 */}
                          <div className="mt-3 flex flex-wrap gap-x-2 gap-y-1 border-t border-border/70 pt-2.5 text-[12px] leading-[18px] text-muted-foreground">
                            <span className="whitespace-nowrap">{w.chat} {en ? "chats" : "条对话"}</span>
                            <span className="whitespace-nowrap">{w.aiAnalyze} {en ? "AI reviews" : "次 AI 分析"}</span>
                            <span className="whitespace-nowrap">{w.listing} {en ? "listings" : "次上架"}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
                    {en
                      ? "Points never expire. They can't be withdrawn or refunded once credited."
                      : "积分长期有效，到账后不可提现或退款。"}
                  </p>
                </div>
              </section>

              {/* 2. 选择支付方式 */}
              {pickTier && (
                <section className="overflow-hidden rounded-[16px] border border-border bg-card shadow-card">
                  <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
                    <h2 className="font-display text-[15px] font-bold text-foreground">
                      {en ? "2 · Choose a payment method" : "2 · 选择支付方式"}
                    </h2>
                  </div>
                  <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
                    {/* 支付宝 */}
                    {(() => {
                      const available = pickTier.alipayPrice !== undefined;
                      const active = pickMethod === "alipay" && available;
                      return (
                        <button
                          type="button"
                          disabled={!available}
                          onClick={() => {
                            setPickMethod("alipay");
                            setMsg(null);
                          }}
                          aria-pressed={active}
                          className={`flex items-center gap-3 rounded-[14px] border p-3.5 text-left transition-all ${
                            active
                              ? "border-accent bg-accent/[0.06] shadow-[0_0_0_1px_var(--color-accent)]"
                              : available
                                ? "border-border bg-card hover:border-border-strong hover:bg-secondary/30"
                                : "cursor-not-allowed border-border bg-secondary/30 opacity-55"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-white transition-opacity ${available ? "opacity-100" : "opacity-45"}`}
                          >
                            <img
                              src={p("/icons/payments/alipay.png")}
                              alt=""
                              aria-hidden="true"
                              className="h-7 w-7 object-contain"
                              loading="lazy"
                            />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[14px] font-semibold text-foreground">
                              {en ? "Alipay" : "支付宝"}
                            </span>
                            <span className="mt-0.5 block text-[12px] leading-[18px] text-muted-foreground">
                              {available
                                ? en
                                  ? `CNY · scan to pay · ¥${pickTier.alipayPrice}`
                                  : `人民币 · 手机扫码支付 · ¥${pickTier.alipayPrice}`
                                : en
                                  ? "Not available for this plan"
                                  : "该套餐暂不支持"}
                            </span>
                          </span>
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                              active ? "border-accent bg-accent text-accent-foreground" : "border-border-strong text-transparent"
                            }`}
                            aria-hidden="true"
                          >
                            <Check className="h-3 w-3" strokeWidth={3} />
                          </span>
                        </button>
                      );
                    })()}

                    {/* PayPal */}
                    {(() => {
                      const available = pickTier.paypalPrice !== undefined;
                      const active = pickMethod === "paypal" && available;
                      return (
                        <button
                          type="button"
                          disabled={!available}
                          onClick={() => {
                            setPickMethod("paypal");
                            setMsg(null);
                          }}
                          aria-pressed={active}
                          className={`flex items-center gap-3 rounded-[14px] border p-3.5 text-left transition-all ${
                            active
                              ? "border-accent bg-accent/[0.06] shadow-[0_0_0_1px_var(--color-accent)]"
                              : available
                                ? "border-border bg-card hover:border-border-strong hover:bg-secondary/30"
                                : "cursor-not-allowed border-border bg-secondary/30 opacity-55"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-white transition-opacity ${available ? "opacity-100" : "opacity-45"}`}
                          >
                            <img
                              src={p("/icons/payments/paypal.svg")}
                              alt=""
                              aria-hidden="true"
                              className="h-7 w-7 object-contain"
                              loading="lazy"
                            />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[14px] font-semibold text-foreground">PayPal</span>
                            <span className="mt-0.5 block text-[12px] leading-[18px] text-muted-foreground">
                              {available
                                ? en
                                  ? `USD · credit or debit card · $${pickTier.paypalPrice}`
                                  : `美元 · 支持信用卡 / 借记卡 · $${pickTier.paypalPrice}`
                                : en
                                  ? "Not available for this plan"
                                  : "该套餐暂不支持"}
                            </span>
                          </span>
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                              active ? "border-accent bg-accent text-accent-foreground" : "border-border-strong text-transparent"
                            }`}
                            aria-hidden="true"
                          >
                            <Check className="h-3 w-3" strokeWidth={3} />
                          </span>
                        </button>
                      );
                    })()}
                  </div>
                </section>
              )}

              {/* 常见问题 */}
              <section className="overflow-hidden rounded-[16px] border border-border bg-card">
                <div className="border-b border-border px-5 py-3.5">
                  <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Good to know" : "常见问题"}</h2>
                </div>
                <dl className="divide-y divide-border text-[13px] leading-[22px]">
                  <div className="px-5 py-3.5">
                    <dt className="font-medium text-foreground">{en ? "When do points arrive?" : "什么时候到账？"}</dt>
                    <dd className="mt-1 text-muted-foreground">
                      {en
                        ? "Alipay payments are detected within seconds. PayPal payments are confirmed by webhook right after checkout — no manual step needed."
                        : "支付宝扫码付款后通常几秒内自动入账；PayPal 付款后由后台确认，同样自动入账，无需手动操作。"}
                    </dd>
                  </div>
                  <div className="px-5 py-3.5">
                    <dt className="font-medium text-foreground">{en ? "What can points be used for?" : "积分能用来做什么？"}</dt>
                    <dd className="mt-1 text-muted-foreground">
                      {en
                        ? "24-hour product boosts, sponsor slots (pricing on /sponsor/), AI analyses, extra listings, events and assistant replies."
                        : "产品 24 小时助推、赞助位（价格见 /sponsor/）、AI 分析、额外上架、活动发布与AI助理对话等。"}
                    </dd>
                  </div>
                  <div className="px-5 py-3.5">
                    <dt className="font-medium text-foreground">{en ? "Payment issue?" : "付款遇到问题怎么办？"}</dt>
                    <dd className="mt-1 text-muted-foreground">
                      {en ? "Email " : "发邮件至 "}
                      <a href="mailto:solhub@agent.qq.com" className="text-foreground underline decoration-accent/50 underline-offset-2">
                        solhub@agent.qq.com
                      </a>
                      {en
                        ? " with the plan and approximate time — we'll check the payment status and credit it manually if needed."
                        : "，附上套餐和大致付款时间，我们会核对支付状态，必要时手动入账。"}
                    </dd>
                  </div>
                </dl>
              </section>
            </>
          )}

          {/* 支付宝扫码面板 */}
          {stage === "pay" && pickMethod === "alipay" && payOrder && (
            <section className="animate-rise overflow-hidden rounded-[16px] border border-border bg-card shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
                <div className="min-w-0">
                  <h2 className="font-display text-[15px] font-bold text-foreground">
                    {en ? "Scan to pay with Alipay" : "支付宝扫码支付"}
                  </h2>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {en
                      ? `Order: ${fmt(payOrder.points)} points · ¥${payOrder.price}`
                      : `订单：${fmt(payOrder.points)} 积分 · ¥${payOrder.price}`}
                  </p>
                </div>
                <button type="button" onClick={backToSelect} className="btn btn-ghost btn-sm">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  {en ? "Change plan" : "返回修改"}
                </button>
              </div>

              <div className="grid gap-6 p-5 sm:grid-cols-[200px_minmax(0,1fr)] sm:items-start sm:p-6">
                {/* 二维码 */}
                <div className="mx-auto w-fit">
                  <div className="rounded-[16px] border border-border bg-white p-3 shadow-sm">
                    {payOrder.qr ? (
                      <img
                        src={payOrder.qr}
                        alt={en ? "Alipay payment QR code" : "支付宝付款二维码"}
                        width={168}
                        height={168}
                        className="block h-[168px] w-[168px] rounded-[8px]"
                      />
                    ) : (
                      <div className="flex h-[168px] w-[168px] items-center justify-center rounded-[8px] bg-secondary px-3 text-center text-[12px] leading-5 text-muted-foreground">
                        {en ? "Use the button to open Alipay" : "请点右侧按钮在支付宝中打开"}
                      </div>
                    )}
                  </div>
                  {payOrder.expire && (
                    <p className="mt-2 flex items-center justify-center gap-1 text-[12px] text-muted-foreground">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {en ? `Valid until ${payOrder.expire}` : `有效期至 ${payOrder.expire}`}
                    </p>
                  )}
                </div>

                {/* 支付指引与动作 */}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-display text-[30px] font-extrabold leading-none tracking-tight text-foreground">
                      ¥{payOrder.price}
                    </span>
                    <span className="text-[13px] text-muted-foreground">
                      {en ? `for ${fmt(payOrder.points)} points` : `到账 ${fmt(payOrder.points)} 积分`}
                    </span>
                  </div>

                  <div className="mt-3.5 flex items-center gap-2 rounded-[10px] bg-accent/[0.07] px-3 py-2 text-[13px] text-foreground/80">
                    {!expired && (
                      <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
                      </span>
                    )}
                    {expired
                      ? en
                        ? "Waiting stopped — regenerate the QR code or check status."
                        : "已停止自动检测，请重新生成二维码或手动检查状态。"
                      : en
                        ? "Waiting for payment — credited automatically once paid"
                        : "等待支付中，付款后积分自动到账"}
                  </div>

                  <ol className="mt-4 space-y-2 text-[13px] leading-[22px] text-foreground/80">
                    {[
                      en ? "Open Alipay on your phone and scan the QR code" : "打开手机支付宝，扫一扫左侧二维码",
                      en ? "Check the amount and confirm the payment" : "核对金额并确认付款",
                      en ? "Points land in your wallet automatically" : "积分自动到账，无需刷新页面",
                    ].map((text, i) => (
                      <li key={text} className="flex items-start gap-2.5">
                        <span className="mt-[2px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-foreground/70">
                          {i + 1}
                        </span>
                        <span>{text}</span>
                      </li>
                    ))}
                  </ol>

                  <div className="mt-5 space-y-2">
                    <a href={payOrder.url} className="btn btn-primary h-12 w-full text-[15px] font-semibold">
                      <Smartphone className="h-4 w-4" aria-hidden="true" />
                      {en ? "Open in Alipay" : "在支付宝中打开"}
                    </a>
                    <button
                      type="button"
                      onClick={() => void doCheck()}
                      disabled={checkBusy}
                      className="btn btn-outline h-12 w-full text-[15px] disabled:opacity-60"
                    >
                      {checkBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      )}
                      {checkBusy
                        ? en
                          ? "Checking…"
                          : "正在核对…"
                        : en
                          ? "I've paid — check status"
                          : "我已完成支付，检查状态"}
                    </button>
                  </div>

                  {msg && (
                    <div className="mt-3">
                      {expired && (
                        <button
                          type="button"
                          onClick={() => void createOrder()}
                          disabled={busy}
                          className="mb-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground underline decoration-accent/60 underline-offset-2 hover:text-accent disabled:opacity-60"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          {en ? "Regenerate QR code" : "重新生成二维码"}
                        </button>
                      )}
                      <div className="mt-0">{checkMsgNode}</div>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* PayPal 支付面板 */}
          {stage === "pay" && pickMethod === "paypal" && ppOrder && (
            <section className="animate-rise overflow-hidden rounded-[16px] border border-border bg-card shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
                <div className="min-w-0">
                  <h2 className="font-display text-[15px] font-bold text-foreground">
                    {en ? "Pay with PayPal" : "PayPal 支付"}
                  </h2>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {en
                      ? `Order: ${fmt(ppOrder.points)} points · $${ppOrder.price}`
                      : `订单：${fmt(ppOrder.points)} 积分 · $${ppOrder.price}`}
                  </p>
                </div>
                <button type="button" onClick={backToSelect} className="btn btn-ghost btn-sm">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  {en ? "Change plan" : "返回修改"}
                </button>
              </div>

              <div className="p-5 sm:p-6">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-display text-[30px] font-extrabold leading-none tracking-tight text-foreground">
                    ${ppOrder.price}
                  </span>
                  <span className="text-[13px] text-muted-foreground">
                    {en ? `for ${fmt(ppOrder.points)} points` : `到账 ${fmt(ppOrder.points)} 积分`}
                  </span>
                </div>

                <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start">
                  <ol className="flex-1 space-y-2 text-[13px] leading-[22px] text-foreground/80">
                    {[
                      en ? "Tap “Open PayPal checkout” below" : "点下方「打开 PayPal 收款页」",
                      en ? "Pay with your PayPal balance or a credit / debit card" : "用 PayPal 余额或信用卡 / 借记卡完成付款",
                      en ? "Return here — points land automatically" : "返回本页，积分会自动到账",
                    ].map((text, i) => (
                      <li key={text} className="flex items-start gap-2.5">
                        <span className="mt-[2px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-foreground/70">
                          {i + 1}
                        </span>
                        <span>{text}</span>
                      </li>
                    ))}
                  </ol>
                  <div className="flex w-full shrink-0 gap-2 sm:w-auto sm:flex-col">
                    <a
                      href={ppOrder.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary h-12 flex-1 text-[15px] font-semibold sm:w-full"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      {en ? "Open PayPal checkout" : "打开 PayPal 收款页"}
                    </a>
                    <button
                      type="button"
                      onClick={() => void markPayPalPaid()}
                      className="btn btn-outline h-12 flex-1 text-[15px] sm:w-full"
                    >
                      {en ? "I've paid" : "我已完成付款"}
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex items-center gap-2 rounded-[10px] bg-accent/[0.07] px-3 py-2 text-[13px] text-foreground/80">
                  <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
                  </span>
                  {ppPending
                    ? en
                      ? "Payment recorded — waiting for PayPal confirmation"
                      : "付款已登记，等待 PayPal 确认中"
                    : en
                      ? "Waiting for payment — points land automatically once confirmed"
                      : "等待支付中，确认后积分自动到账"}
                </div>

                {msg && <div className="mt-3">{checkMsgNode}</div>}

                <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
                  {en
                    ? "Points usually land within a few seconds after checkout. Only tap “I've paid” if they don't arrive after a minute."
                    : "付款完成后通常几秒内到账；超过 1 分钟还没到账，再点「我已完成付款」。"}
                </p>
              </div>
            </section>
          )}
        </div>

        {/* ==================== 右栏：订单摘要 ==================== */}
        <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
          <section className="overflow-hidden rounded-[16px] border border-border bg-card shadow-card">
            <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
              <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Order summary" : "订单摘要"}</h2>
              {stage === "pay" && pendingBadge}
            </div>

            <div className="px-5 py-4">
              <dl className="space-y-2.5 text-[13.5px]">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">{en ? "Plan" : "积分套餐"}</dt>
                  <dd className="font-medium text-foreground">
                    {pickTier ? `${fmt(pickTier.points)} ${en ? "pts" : "积分"}` : "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">{en ? "Payment" : "支付方式"}</dt>
                  <dd className="font-medium text-foreground">{methodLabel}</dd>
                </div>
              </dl>
              <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-border pt-3.5">
                <span className="text-[13px] text-muted-foreground">{en ? "Total due" : "应付金额"}</span>
                <span className="font-display text-[26px] font-extrabold leading-none tracking-tight tabular-nums text-foreground">
                  {priceText}
                </span>
              </div>
            </div>

            <div className="px-5 pb-5">
              {stage === "select" ? (
                <>
                  <button
                    type="button"
                    onClick={() => void createOrder()}
                    disabled={!pickTier || busy}
                    className="btn btn-primary h-12 w-full text-[15px] font-semibold disabled:opacity-50"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Lock className="h-4 w-4" aria-hidden="true" />}
                    {busy
                      ? en
                        ? "Creating order…"
                        : "正在创建订单…"
                      : pickMethod === "paypal"
                        ? en
                          ? `Continue to PayPal · ${priceText}`
                          : `前往 PayPal 支付 ${priceText}`
                        : en
                          ? `Pay ${priceText}`
                          : `确认支付 ${priceText}`}
                  </button>
                  <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    {en ? "Encrypted checkout · points credited instantly" : "支付全程加密，积分实时到账"}
                  </p>
                </>
              ) : (
                <a href={p("/wallet/", locale)} className="btn btn-outline h-12 w-full text-[15px]">
                  {en ? "Back to wallet" : "返回钱包"}
                </a>
              )}

              {stage === "select" && msg && (
                <div className="mt-3">
                  <Notice msg={msg} />
                </div>
              )}

              <ul className="mt-4 space-y-2 border-t border-border pt-4">
                <li className="flex items-start gap-2 text-[12px] leading-5 text-muted-foreground">
                  <ShieldCheck className="mt-[3px] h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                  {en ? "Official Alipay / PayPal payment channel" : "支付宝 / PayPal 官方收款通道"}
                </li>
                <li className="flex items-start gap-2 text-[12px] leading-5 text-muted-foreground">
                  <Zap className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                  {en ? "Points credited automatically after payment" : "支付成功后积分自动到账"}
                </li>
                <li className="flex items-start gap-2 text-[12px] leading-5 text-muted-foreground">
                  <RefreshCw className="mt-[3px] h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {en ? "Automatic reconciliation if a payment is delayed" : "未到账自动核对，无需联系客服"}
                </li>
              </ul>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

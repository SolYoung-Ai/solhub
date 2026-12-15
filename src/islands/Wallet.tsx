import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Ticket,
  Check,
  ChevronDown,
  ChevronUp,
  Gift,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserPlus,
  Wallet as WalletIcon,
  X,
} from "lucide-react";
import { fetchMe, type AuthUser } from "@/lib/auth";
import {
  cachedWallet,
  checkRecharge,
  claimPaypalPaid,
  createRechargeOrder,
  fetchPaypalStatus,
  fetchPayPlans,
  fetchWallet,
  redeemCode,
  syncRecharge,
  type PaypalPlan,
  type PaypalStatus,
  type PayPlan,
  type WalletData,
  type WalletLedgerItem,
} from "@/lib/wallet";
import { copyText } from "@/lib/utils";
import { bestPoints } from "@/lib/recharge";
import { pointsWorth } from "@/lib/points-worth";
import GoldBadge from "@/components/GoldBadge";
import BlueBadge from "@/components/BlueBadge";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 我的钱包
 * =========
 *
 * 视觉目标：像一张银行卡，而不是积分流水表。
 *   - 卡面用深炭→暖橙的斜向渐变 + 两团柔光 + 极淡的斜纹，模拟塑料卡的反光；
 *   - 芯片、无接触标识用纯 CSS 画，不引外部图片，深浅主题都不会花；
 *   - 积分数字是卡面主角，其余信息（持卡人 / 邀请码 / 加入时间）压低层级。
 *
 * 数据全部来自 /wallet（后端把余额、明细、邀请码、已邀请名单一次给全），
 * 前端不做任何「本地加一分」的乐观计算 —— 数字必须和账本一致。
 */

interface Props {
  locale?: Locale;
}

function fmt(n: number): string {
  return (Number(n) || 0).toLocaleString("en-US");
}

function dayText(iso: string, en: boolean): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return en
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function ledgerLabel(type: string, en: boolean): string {
  if (type === "invite") return en ? "Referral" : "邀请奖励";
  if (type === "signup") return en ? "Welcome" : "注册奖励";
  if (type === "ad") return en ? "Ad slot" : "广告位";
  if (type === "redeem") return en ? "Redeem code" : "兑换码";
  if (type === "spend") return en ? "Spend" : "积分消费";
  if (type === "reward_open") return en ? "Card draw" : "开卡消耗";
  if (type === "reward_prize") return en ? "Card prize" : "开卡奖励";
  return en ? "Points" : "积分变动";
}

export default function Wallet({ locale = "zh" }: Props) {
  const en = usesEnglishCopy(locale);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [data, setData] = useState<WalletData | null>(() => cachedWallet());
  const [state, setState] = useState<"loading" | "ready" | "guest" | "error">("loading");
  const [copied, setCopied] = useState<"" | "code" | "link">("");
  /* 积分明细是否展开（默认收起，只露标题 + 一条摘要） */
  const [ledgerOpen, setLedgerOpen] = useState(false);
  /* 兑换码 */
  const [redeemInput, setRedeemInput] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemMsg, setRedeemMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  /* 充值：正在下单的档位（0 = 空闲）+ 提示 */
  const [payBusy, setPayBusy] = useState(0);
  const [payMsg, setPayMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  /* 套餐来自支付宝侧（/product），前端不自己定价 */
  const [plans, setPlans] = useState<PayPlan[]>([]);
  /* PayPal 收款链接档位（美元）：来自 Worker 的 PAYPAL_LINKS */
  const [ppPlans, setPpPlans] = useState<PaypalPlan[]>([]);
  const [ppBusy, setPpBusy] = useState(0);
  const [ppOrder, setPpOrder] = useState<{ points: number; price: number; url: string } | null>(null);
  const [ppMsg, setPpMsg] = useState<{ tone: "ok" | "warn" | "info"; text: string } | null>(null);
  const [ppStatus, setPpStatus] = useState<PaypalStatus | null>(null);
  /* 下单成功后打开的付款面板。
     一人付返回的是 alipays:// 深链，不是网页地址：桌面浏览器没有对应 handler，
     直接 location.href 会静默失败（页面不动，看起来一直在转圈）。
     所以统一弹面板——桌面用二维码扫，手机点「在支付宝打开」。 */
  const [payOrder, setPayOrder] = useState<{
    points: number;
    price: number;
    url: string;
    qr: string;
    expire: string;
  } | null>(null);
  /* 「我已付款」主动核对：付完没反应时点一下，后端会把支付宝侧的状态说清楚 */
  const [checkBusy, setCheckBusy] = useState(false);
  /* 选中的档位 + 支付方式（先选方案，再选支付宝/PayPal） */
  const [pick, setPick] = useState<number | null>(null);
  const [pickMethod, setPickMethod] = useState<"alipay" | "paypal">("alipay");
  const [checkMsg, setCheckMsg] = useState<{ tone: "ok" | "warn" | "info"; text: string } | null>(null);

  /* 合并支付宝档（¥）与 PayPal 档（$），按积分去重排序，作为「选择积分方案」的候选 */
  const tiers = useMemo(() => {
    const map = new Map<number, { points: number; alipayPrice?: number; paypalPrice?: number; sku?: string }>();
    for (const p of plans) {
      const cur = map.get(p.points) || { points: p.points };
      cur.alipayPrice = p.price;
      cur.sku = p.sku;
      map.set(p.points, cur);
    }
    for (const p of ppPlans) {
      const cur = map.get(p.points) || { points: p.points };
      cur.paypalPrice = p.price;
      map.set(p.points, cur);
    }
    return [...map.values()].sort((a, b) => a.points - b.points);
  }, [plans, ppPlans]);
  const bestTierPoints = useMemo(() => {
    const withAlipay = tiers.filter((t) => t.alipayPrice !== undefined);
    if (withAlipay.length > 1) return bestPoints(withAlipay.map((t) => ({ points: t.points, price: t.alipayPrice as number })));
    return 0;
  }, [tiers]);
  const pickTier = pick !== null ? tiers.find((t) => t.points === pick) : undefined;

  const load = useCallback(async () => {
    const me = await fetchMe().catch(() => null);
    setUser(me);
    const [res, planRes] = await Promise.all([fetchWallet(), fetchPayPlans().catch(() => null)]);
    if (planRes && planRes.ok) {
      setPlans(planRes.plans);
      setPpPlans(planRes.paypal || []);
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

  /* 进钱包时读一次 PayPal 订单状态（付款完成后由 Webhook 自动入账，granted 即到账） */
  useEffect(() => {
    if (state !== "ready") return;
    let alive = true;
    void fetchPaypalStatus().then((st) => {
      if (!alive || !st) return;
      setPpStatus(st);
      if (st.status === "granted") {
        setPpOrder(null);
        setPpMsg({ tone: "ok", text: en ? "PayPal payment confirmed — points credited." : "PayPal 付款已确认，积分已到账。" });
        void load();
      }
    });
    return () => { alive = false; };
  }, [state, en, load]);

  /* 从支付宝回来（或每次进钱包）对一次账：把已付款但还没入账的额度补进来。
     后端按「支付宝累计发放量 − 已结算水位」补差额，重复跑也不会重复加。 */
  useEffect(() => {
    if (state !== "ready") return;
    let alive = true;
    void syncRecharge().then((res) => {
      if (!alive || !res.ok || res.added <= 0) return;
      setRedeemMsg({
        tone: "ok",
        text: en ? `Alipay top-up credited: +${fmt(res.added)} points` : `支付宝充值到账，+${fmt(res.added)} 积分`,
      });
      void load();
    });
    return () => {
      alive = false;
    };
  }, [state, en, load]);

  /* 点档位：拿支付宝付款入口（深链 + 二维码）后弹面板，不再整页跳转 */
  const startPay = async (points: number) => {
    if (payBusy) return;
    setPayBusy(points);
    setPayMsg(null);
    try {
      const res = await createRechargeOrder(points);
      if (!res.ok) {
        setPayMsg({ tone: "warn", text: res.error });
        return;
      }
      setPayOrder({ points, price: res.price || 0, url: res.url, qr: res.qr, expire: res.expire });
      /* 新开一单，上一单的核对结果不再适用 —— 不带到新面板里 */
      setCheckMsg(null);
    } finally {
      /* 无论成功失败都要复位，否则按钮会一直转圈 */
      setPayBusy(0);
    }
  };

  /* ---------------- PayPal 付款：打开收款页 → 付完由 Webhook 自动入账 ---------------- */
  const startPayPal = async (points: number) => {
    if (ppBusy) return;
    setPpBusy(points);
    setPpMsg(null);
    setPpStatus(null);
    try {
      const res = await createRechargeOrder(points, "paypal");
      if (!res.ok) {
        setPpMsg({ tone: "warn", text: res.error });
        return;
      }
      setPpOrder({ points, price: res.price || 0, url: res.url });
    } finally {
      setPpBusy(0);
    }
  };

  const markPayPalPaid = async () => {
    if (!ppOrder) return;
    const r = await claimPaypalPaid(ppOrder.points);
    if (!r.ok) {
      setPpMsg({ tone: "warn", text: r.error || "登记失败，请重试" });
      return;
    }
    setPpMsg({
      tone: "info",
      text: en
        ? "Recorded. We'll confirm the payment and credit your points shortly."
        : "已记录。PayPal 付款确认后积分会自动到账，通常几秒内。",
    });
    const st = await fetchPaypalStatus().catch(() => null);
    if (st) setPpStatus(st);
  };

  /* PayPal 面板打开期间每 5 秒查一次，Webhook 自动入账后自动关面板提示到账 */
  useEffect(() => {
    if (!ppOrder) return;
    let alive = true;
    const id = window.setInterval(async () => {
      const st = await fetchPaypalStatus().catch(() => null);
      if (!alive || !st) return;
      setPpStatus(st);
      if (st.status === "granted") {
        setPpOrder(null);
        setPpMsg({ tone: "ok", text: en ? "PayPal payment confirmed — points credited." : "PayPal 付款已确认，积分已到账。" });
        void load();
      }
    }, 5000);
    return () => { alive = false; window.clearInterval(id); };
  }, [ppOrder, en, load]);

  /* 面板打开期间轮询对账：扫码付完自动入账，不用手动刷新。
     最多盯 6 分钟（30 分钟有效期的前段），超时就提示用户刷新。 */
  useEffect(() => {
    if (!payOrder) return;
    let alive = true;
    let tries = 0;
    const id = window.setInterval(async () => {
      tries += 1;
      const r = await syncRecharge().catch(() => null);
      if (!alive) return;
      if (r && r.ok && r.added > 0) {
        setPayMsg({ tone: "ok", text: en ? `Top-up credited: +${fmt(r.added)} points` : `充值到账，+${fmt(r.added)} 积分` });
        setPayOrder(null);
        void load();
        return;
      }
      if (tries >= 72 && alive) {
        setPayOrder(null);
        setPayMsg({
          tone: "warn",
          text: en ? "Haven't seen the payment yet — refresh this page after paying." : "还没收到付款。付完刷新本页，积分会自动到账。",
        });
      }
    }, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [payOrder, en, load]);

  /* 「我已付款」：主动问一次后端，把「没付成功 / 付了在同步 / 已到账」分清楚 */
  const doCheck = async () => {
    if (checkBusy) return;
    setCheckBusy(true);
    setCheckMsg(null);
    try {
      const r = await checkRecharge();
      if (!r.ok) {
        setCheckMsg({ tone: "warn", text: r.error || (en ? "Check failed, try again." : "核对失败，再点一次试试。") });
        return;
      }
      if ((r.added || 0) > 0) {
        const text = en ? `Credited +${fmt(r.added || 0)} points` : `已到账 +${fmt(r.added || 0)} 积分`;
        setCheckMsg({ tone: "ok", text });
        setPayMsg({ tone: "ok", text });
        setPayOrder(null);
        void load();
        return;
      }
      if (r.payStatus === "PAID") {
        setCheckMsg({
          tone: "info",
          text: en
            ? "Alipay has charged you — the entitlement is still syncing. Try again in ~10 seconds."
            : "支付宝已扣款，权益还在同步。等 10 秒左右再点一次就会到账。",
        });
        return;
      }
      if (r.payStatus === "PENDING") {
        /* 「还没付」不是错误，只是还没发生：用中性提示，别用报错样式吓人 */
        setCheckMsg({
          tone: "info",
          text: en
            ? "No payment yet — finish scanning and paying, then tap this button again."
            : "还没收到付款。扫完码付成功后再点一次，积分会自动到账。",
        });
        return;
      }
      if (r.payStatus === "REFUNDED") {
        setCheckMsg({ tone: "warn", text: en ? "This order was refunded." : "这笔订单已退款。" });
        return;
      }
      setCheckMsg({
        tone: "info",
        text: en
          ? "No payment record found yet — pay with Alipay first, then tap this button again."
          : "还没有查到付款记录。先用支付宝扫码付掉，再点一次这个按钮。",
      });
    } finally {
      setCheckBusy(false);
    }
  };

  /* Esc 关掉付款面板 */
  useEffect(() => {
    if (!payOrder) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPayOrder(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [payOrder]);

  const copy = async (what: "code" | "link") => {
    const text = what === "code" ? data?.code || "" : data?.link || "";
    if (!text) return;
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(what);
    window.setTimeout(() => setCopied(""), 1600);
  };

  const submitRedeem = async () => {
    const code = redeemInput.trim();
    if (!code || redeemBusy) return;
    setRedeemBusy(true);
    setRedeemMsg(null);
    const res = await redeemCode(code);
    if (!res.ok) {
      setRedeemBusy(false);
      setRedeemMsg({ tone: "warn", text: res.error });
      return;
    }
    setRedeemInput("");
    setRedeemMsg({
      tone: "ok",
      text: en ? `+${fmt(res.points)} points added.` : `兑换成功，+${fmt(res.points)} 积分已到账`,
    });
    await load();
    setRedeemBusy(false);
  };

  const holder = useMemo(() => {
    const name = data?.handle || user?.handle || user?.login || "";
    return name ? `@${name}` : "—";
  }, [data?.handle, user?.handle, user?.login]);

  if (state === "loading" && !data) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {en ? "Loading wallet…" : "正在打开钱包…"}
      </div>
    );
  }

  if (state === "guest") {
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-[18px] border border-border bg-card text-accent">
          <WalletIcon className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 font-display text-xl font-extrabold text-foreground">{en ? "Sign in to open your wallet" : "登录后查看我的钱包"}</h1>
        <p className="mx-auto mt-2 max-w-sm text-[13px] leading-6 text-muted-foreground">
          {en
            ? "Your points, balance and activity live with your SolHub account."
            : "积分、余额与明细都跟着 SolHub 账号走，登录后即可查看。"}
        </p>
        <a href={p(`/login/?next=/wallet/`, locale)} className="btn btn-accent mt-5 !h-10 px-5 text-sm">
          {en ? "Sign in" : "去登录"}
        </a>
      </div>
    );
  }

  if (state === "error" || !data) {
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Wallet failed to load" : "钱包没能加载出来"}</p>
        <p className="mt-1 text-[13px] text-muted-foreground">{en ? "Network hiccup — try again." : "网络不稳定，再试一次。"}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-5 !h-10 px-5 text-sm">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  /* 后端字段理论上齐全，但老缓存 / 灰度期间可能缺项，这里兜一层，别整页白屏 */
  const invitedRows = Array.isArray(data.invited) ? data.invited : [];
  const ledgerRows = Array.isArray(data.ledger) ? data.ledger : [];

  /* 核对结果提示：付款面板和充值卡各显示一次，共用同一段 */
  const checkMsgNode = checkMsg ? (
    <p
      className={`mt-2 rounded-[10px] px-3 py-2 text-[12px] leading-5 ${
        checkMsg.tone === "ok"
          ? "bg-success/10 text-success"
          : checkMsg.tone === "info"
            ? "bg-secondary/60 text-foreground/80"
            : "bg-destructive/10 text-destructive"
      }`}
      role="status"
    >
      {checkMsg.text}
    </p>
  ) : null;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* ==================== 左栏：卡面 + 兑换码 ==================== */}
      <div className="min-w-0">
      {/* ---------------- 卡面 ---------------- */}
      <div
        className="relative flex min-h-[210px] flex-col overflow-hidden rounded-[18px] px-6 pb-6 pt-5 text-white shadow-[0_24px_60px_-28px_rgba(70,35,10,.6)] sm:min-h-[236px] sm:px-8 sm:pb-7 sm:pt-6"
        style={{ background: "linear-gradient(132deg,#241f1d 0%,#3d2b21 46%,#7c4016 100%)" }}
      >
        <div className="pointer-events-none absolute -right-20 -top-24 h-60 w-60 rounded-full bg-[#ff9a4d]/25 blur-3xl" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-28 -left-12 h-56 w-56 rounded-full bg-[#ffd7a8]/12 blur-3xl" aria-hidden="true" />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.045]"
          style={{ backgroundImage: "repeating-linear-gradient(114deg,#fff 0 1px,transparent 1px 10px)" }}
          aria-hidden="true"
        />

        <div className="relative flex items-start justify-between">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/70">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {en ? "SolHub · Developer wallet" : "SolHub · 开发者钱包"}
          </div>
          <div className="flex items-center gap-2.5">
            {/* 芯片 */}
            <span
              className="relative block h-7 w-10 overflow-hidden rounded-[6px]"
              style={{ background: "linear-gradient(135deg,#f7ddb0,#c99b4d)" }}
              aria-hidden="true"
            >
              <span className="absolute inset-x-[5px] top-[7px] h-px bg-[#8a6a2f]/55" />
              <span className="absolute inset-x-[5px] top-[13px] h-px bg-[#8a6a2f]/55" />
              <span className="absolute inset-y-[9px] left-[13px] w-px bg-[#8a6a2f]/45" />
            </span>
            {/* 无接触标识 */}
            <svg viewBox="0 0 24 24" className="h-5 w-5 text-white/60" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M6 8.5a8 8 0 0 1 0 7" />
              <path d="M9.5 7a11 11 0 0 1 0 10" />
              <path d="M13 5.5a14 14 0 0 1 0 13" />
            </svg>
          </div>
        </div>

        <div className="relative mt-6 sm:mt-7">
          <p className="text-[11px] uppercase tracking-[0.16em] text-white/55">{en ? "Points balance" : "积分余额"}</p>
          <div className="mt-1 flex items-end gap-2">
            <span className="font-display text-[40px] font-extrabold leading-none tracking-tight sm:text-[46px]">{fmt(data.balance)}</span>
            <span className="pb-1 text-[12px] text-white/60">{en ? "pts" : "积分"}</span>
          </div>
        </div>

        <div className="relative mt-auto flex items-end justify-between gap-4 pt-7">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-[0.16em] text-white/45">{en ? "Holder" : "持卡人"}</p>
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[13px] font-semibold">
              {holder}
              {/* 用户都是黄V；官方账号（编辑部 / 官方号）才是蓝V */}
              {data.verified && (data.official ? <BlueBadge className="h-3.5 w-3.5" /> : <GoldBadge className="h-3.5 w-3.5" />)}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[11px] uppercase tracking-[0.16em] text-white/45">{en ? "Invite code" : "邀请码"}</p>
            <p className="mt-0.5 font-mono text-[13px] font-semibold tracking-[0.12em]">{data.code || "—"}</p>
          </div>
        </div>
      </div>

      {/* ---------------- 充值积分（左栏：选方案 → 选支付方式 → 二维码/跳转） ---------------- */}
      <section className="mt-4 overflow-hidden rounded-[18px] border border-border bg-card">
        <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Top up points" : "充值积分"}</h2>
          </div>
          <span className="shrink-0 text-[11px] text-muted-foreground">
            {en ? "Alipay / PayPal" : "支付宝 / PayPal"}
          </span>
        </div>
        <div className="px-5 py-4">
          {tiers.length === 0 ? (
            <p className="text-[12px] leading-5 text-muted-foreground">
              {en
                ? "Top-up isn't live yet — existing redeem codes below still work."
                : "充值通道正在开通中，暂时先用下面的兑换码。"}
            </p>
          ) : (
            <>
              {/* 第 1 步：选积分方案（支付宝人民币档 + PayPal 美元档合并展示，按积分去重） */}
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {en ? "1 · Choose a package" : "1 · 选择积分方案"}
              </p>
              <div className="grid gap-2 sm:grid-cols-3">
                {tiers.map((t) => {
                  const active = pick === t.points;
                  const isBest = t.points === bestTierPoints;
                  const w = pointsWorth(t.points);
                  const worth = en
                    ? `${w.aiAnalyze} AI analyses · ${w.listing} listings · ${w.chat} chat msgs · ${w.adWeeks}w sponsor · ${w.eventWeeks}w event`
                    : `${w.aiAnalyze} 次 AI 分析 · ${w.listing} 次上架 · ${w.chat} 条对话 · ${w.adWeeks} 周赞助卡 · ${w.eventWeeks} 周活动`;
                  return (
                    <button
                      key={t.points}
                      type="button"
                      onClick={() => { setPick(t.points); setPayOrder(null); setPpOrder(null); setPayMsg(null); setCheckMsg(null); }}
                      className={`relative flex flex-col items-start rounded-[10px] border px-3.5 py-3 text-left transition-colors ${
                        active
                          ? "border-accent bg-accent/10 ring-1 ring-accent"
                          : "border-border bg-secondary/40 hover:border-accent/50 hover:bg-accent/5"
                      }`}
                    >
                      {isBest && tiers.length > 1 && (
                        <span className="absolute right-2 top-2 rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                          {en ? "Best value" : "最划算"}
                        </span>
                      )}
                      <span className="font-display text-[17px] font-extrabold leading-none text-foreground">{fmt(t.points)}</span>
                      <span className="mt-0.5 text-[11px] text-muted-foreground">{en ? "points" : "积分"}</span>
                      <span className="mt-1.5 text-[13px] font-semibold text-accent">
                        {t.alipayPrice !== undefined ? `¥${t.alipayPrice}` : ""}
                        {t.alipayPrice !== undefined && t.paypalPrice !== undefined ? <span className="mx-1 text-muted-foreground/60">/</span> : null}
                        {t.paypalPrice !== undefined ? `$${t.paypalPrice}` : ""}
                      </span>
                      <span className="mt-1.5 text-[10px] leading-4 text-muted-foreground">{worth}</span>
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
                        onClick={() => { setPickMethod("alipay"); setPpOrder(null); setPayMsg(null); }}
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
                        onClick={() => { setPickMethod("paypal"); setPayOrder(null); setPayMsg(null); }}
                        className={`flex items-center gap-1.5 rounded-[10px] border px-3.5 py-2 text-[12px] font-medium transition-colors ${
                          pickMethod === "paypal" ? "border-accent bg-accent/10 text-accent" : "border-border text-muted-foreground hover:border-accent/40 hover:text-foreground"
                        }`}
                      >
                        PayPal / {en ? "Credit Card" : "信用卡"} · ${pickTier.paypalPrice}
                      </button>
                    )}
                  </div>

                  {/* 支付动作：支付宝 → 生成二维码；PayPal → 打开收款页 */}
                  <div className="mt-3">
                    {pickMethod === "alipay" && pickTier.alipayPrice !== undefined && (
                      <>
                        {!payOrder && (
                          <button
                            type="button"
                            onClick={() => void startPay(pickTier.points)}
                            disabled={payBusy > 0}
                            className="btn btn-accent !h-10 w-full gap-1.5 text-[13px] disabled:opacity-60"
                          >
                            {payBusy === pickTier.points ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Smartphone className="h-4 w-4" aria-hidden="true" />}
                            {payBusy === pickTier.points
                              ? (en ? "Creating order…" : "正在创建订单…")
                              : en ? `Pay ¥${pickTier.alipayPrice} with Alipay` : `用支付宝支付 ¥${pickTier.alipayPrice}`}
                          </button>
                        )}
                        {payOrder && (
                          <div className="rounded-[12px] border border-accent/30 bg-accent/5 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[12px] font-semibold text-foreground">
                                {fmt(payOrder.points)} {en ? "points" : "积分"} · ¥{payOrder.price}
                              </p>
                              <button type="button" onClick={() => setPayOrder(null)} className="text-[11px] text-muted-foreground hover:text-foreground">
                                {en ? "Close" : "关闭"}
                              </button>
                            </div>
                            <div className="mt-2 flex flex-col items-center gap-2">
                              {payOrder.qr ? (
                                <div className="rounded-[10px] border border-border bg-white p-2">
                                  <img src={payOrder.qr} alt={en ? "Alipay QR code" : "支付宝付款二维码"} width={168} height={168} className="block h-[168px] w-[168px]" />
                                </div>
                              ) : (
                                <p className="text-center text-[12px] leading-5 text-muted-foreground">
                                  {en ? "Open the link below in Alipay to pay." : "请在支付宝里打开下面的链接完成付款。"}
                                </p>
                              )}
                              <a href={payOrder.url} className="btn btn-accent !h-9 w-full gap-1.5 px-3 text-[12px]">
                                <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                                {en ? "Open in Alipay" : "在支付宝中打开"}
                              </a>
                              <p className="text-center text-[11px] leading-4 text-muted-foreground">
                                {en ? "Scan with Alipay — points land automatically." : "手机支付宝扫码即可，付款后积分自动到账。"}
                              </p>
                              {payOrder.expire && (
                                <p className="text-center text-[11px] text-muted-foreground/80">
                                  {en ? `Valid until ${payOrder.expire}` : `二维码有效期至 ${payOrder.expire}`}
                                </p>
                              )}
                              <button
                                type="button"
                                onClick={() => void doCheck()}
                                disabled={checkBusy}
                                className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[10px] border border-border bg-secondary/50 text-[12px] font-medium text-foreground hover:border-accent/50 hover:text-accent disabled:opacity-60"
                              >
                                {checkBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                                {checkBusy ? (en ? "Checking…" : "正在核对…") : en ? "I've paid — check now" : "我已付款，检查一下"}
                              </button>
                            </div>
                          </div>
                        )}
                        <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                          {en
                            ? "Points never expire and can't be withdrawn or refunded."
                            : "积分不会过期，也不可提现或退款。"}
                        </p>
                      </>
                    )}

                    {pickMethod === "paypal" && pickTier.paypalPrice !== undefined && (
                      <>
                        {!ppOrder && (
                          <button
                            type="button"
                            onClick={() => void startPayPal(pickTier.points)}
                            disabled={ppBusy > 0}
                            className="btn btn-accent !h-10 w-full gap-1.5 text-[13px] disabled:opacity-60"
                          >
                            {ppBusy === pickTier.points ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                            {ppBusy === pickTier.points
                              ? (en ? "Creating order…" : "正在创建订单…")
                              : en ? `Pay $${pickTier.paypalPrice} with PayPal` : `用 PayPal 支付 $${pickTier.paypalPrice}`}
                          </button>
                        )}
                        {ppOrder && (
                          <div className="rounded-[12px] border border-accent/30 bg-accent/5 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[12px] font-semibold text-foreground">
                                {fmt(ppOrder.points)} {en ? "points" : "积分"} · ${ppOrder.price}
                              </p>
                              <button type="button" onClick={() => setPpOrder(null)} className="text-[11px] text-muted-foreground hover:text-foreground">
                                {en ? "Close" : "关闭"}
                              </button>
                            </div>
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              <a href={ppOrder.url} target="_blank" rel="noopener noreferrer" className="btn btn-accent !h-9 flex-1 gap-1.5 px-3 text-[12px]">
                                {en ? "Open PayPal checkout" : "打开 PayPal 收款页"}
                              </a>
                              <button type="button" onClick={() => void markPayPalPaid()} className="btn btn-outline !h-9 px-3 text-[12px]">
                                {en ? "I've paid" : "我已付款"}
                              </button>
                            </div>
                            <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                              {en
                                ? "Pay in the checkout window — points land automatically. Tap “I've paid” only if it doesn't arrive in a minute."
                                : "打开收款页完成付款即可，积分自动到账。超过 1 分钟没到账再点「我已付款」。"}
                            </p>
                          </div>
                        )}
                        <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                          {en
                            ? "Points never expire and can't be withdrawn or refunded."
                            : "积分不会过期，也不可提现或退款。"}
                        </p>
                      </>
                    )}
                  </div>
                </>
              )}

              {ppMsg && (
                <p className={`mt-2 text-[12px] leading-5 ${ppMsg.tone === "ok" ? "text-success" : ppMsg.tone === "warn" ? "text-destructive" : "text-accent"}`}>
                  {ppMsg.text}
                </p>
              )}
              {ppStatus && ppStatus.status === "pending" && !ppOrder && (
                <p className="mt-2 text-[12px] leading-5 text-accent">
                  {en ? `PayPal order ${ppStatus.points || ""} pts — waiting for confirmation.` : `PayPal 订单${ppStatus.points ? ` ${ppStatus.points} 积分` : ""} 已登记，等待确认中…`}
                </p>
              )}
              {checkMsgNode}
              {payMsg && (
                <p className={`mt-2 text-[12px] leading-5 ${payMsg.tone === "ok" ? "text-success" : "text-destructive"}`}>
                  {payMsg.text}
                </p>
              )}
            </>
          )}
        </div>
      </section>

      {/* ---------------- 兑换码（左栏） ---------------- */}
      <section className="mt-4 overflow-hidden rounded-[18px] border border-border bg-card">
        <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
          <Ticket className="h-4 w-4 text-accent" aria-hidden="true" />
          <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Redeem a code" : "兑换码"}</h2>
        </div>
        <div className="px-5 py-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={redeemInput}
              onChange={(e) => {
                setRedeemInput(e.target.value.toUpperCase());
                setRedeemMsg(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitRedeem();
              }}
              placeholder={en ? "SHUB-XXXX-XXXX" : "输入兑换码，例如 SHUB-XXXX-XXXX"}
              spellCheck={false}
              autoCapitalize="characters"
              autoComplete="off"
              aria-label={en ? "Redeem code" : "兑换码"}
              className="input h-10 flex-1 font-mono !text-[13px] tracking-[0.12em]"
            />
            <button
              type="button"
              onClick={() => void submitRedeem()}
              disabled={!redeemInput.trim() || redeemBusy}
              className="btn btn-accent !h-10 shrink-0 px-5 text-sm disabled:opacity-50"
            >
              {redeemBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {redeemBusy ? (en ? "Redeeming…" : "兑换中…") : en ? "Redeem" : "兑换"}
            </button>
          </div>
          {redeemMsg && (
            <p
              className={`mt-2.5 rounded-[10px] px-3 py-2 text-[12px] ${
                redeemMsg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"
              }`}
              role="status"
            >
              {redeemMsg.text}
            </p>
          )}
          <p className="mt-2.5 text-[12px] leading-5 text-muted-foreground">
            {en
              ? "Codes are issued by the team (rewards, compensation, offline sales) — each works once. Top up with Alipay above."
              : "兑换码由官方发放（活动奖励、补偿、线下购买），每张只能用一次；自己充值用上面的支付宝扫码。"}
          </p>
        </div>
      </section>
      </div>

      {/* ==================== 右栏：开发者计划 + 积分明细（可独立滚动） ==================== */}
      <div className="wallet-rail min-w-0">
      {/* ---------------- 开发者计划 ---------------- */}
      <section className="overflow-hidden rounded-[14px] border border-border bg-card">
        <div className="flex items-start gap-2.5 border-b border-border bg-secondary/30 px-4 py-3.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-accent/12 text-accent">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-[13px] font-bold text-foreground">
              {en ? "Developer Program" : "开发者计划"}
            </h2>
            <p className="mt-0.5 text-[12px] leading-[18px] text-muted-foreground">
              {en
                ? "Share SolHub with another developer."
                : "把 SolHub 分享给其他开发者。"}
            </p>
          </div>
        </div>

        <div className="px-4 py-3.5">
          <button type="button" onClick={() => void copy("link")} className="btn btn-accent !h-9 w-full gap-1.5 px-3 text-[12px]">
            {copied === "link" ? <Check className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
            {copied === "link" ? (en ? "Invite link copied" : "邀请链接已复制") : en ? "Copy invite link" : "一键复制邀请链接"}
          </button>
        </div>

        {invitedRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-4 py-2.5">
            <span className="text-[11px] text-muted-foreground">{en ? "Invited" : "已邀请"}</span>
            {invitedRows.slice(0, 8).map((it) => (
              <a
                key={it.login + it.at}
                href={p(`/developers/?u=${encodeURIComponent(it.login)}`, locale)}
                className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[11px] text-foreground/80 hover:border-accent/40 hover:text-accent"
              >
                @{it.login}
              </a>
            ))}
            {data.invitedCount > 8 && (
              <span className="text-[11px] text-muted-foreground">{en ? `+${data.invitedCount - 8} more` : `等 ${data.invitedCount} 人`}</span>
            )}
          </div>
        )}

        <div className="border-t border-border px-4 py-2.5">
          <a href={p("/join/", locale)} className="inline-flex items-center gap-1 text-[12px] text-accent hover:underline">
            {en ? "Join the developer program" : "了解开发者计划"}
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </section>

      {/* ---------------- 积分明细（可展开看最近 10 次） ---------------- */}
      <section className="mt-3 overflow-hidden rounded-[14px] border border-border bg-card">
        <button
          type="button"
          onClick={() => setLedgerOpen((v) => !v)}
          aria-expanded={ledgerOpen}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
        >
          <span className="min-w-0">
            <span className="font-display text-[13px] font-bold text-foreground">{en ? "Points activity" : "积分明细"}</span>
            {ledgerRows.length > 0 && !ledgerOpen && (
              <span className="ml-1.5 text-[11px] text-muted-foreground">
                {en ? `${Math.min(ledgerRows.length, 10)} recent` : `最近 ${Math.min(ledgerRows.length, 10)} 次`}
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
            {ledgerOpen ? (en ? "Collapse" : "收起") : en ? "Expand" : "展开"}
            {ledgerOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </span>
        </button>
        {ledgerOpen && (
          <div className="border-t border-border">
            {ledgerRows.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <ShieldCheck className="mx-auto h-6 w-6 text-muted-foreground/50" aria-hidden="true" />
                <p className="mt-2 text-[12px] font-medium text-foreground/70">{en ? "No activity yet" : "还没有积分记录"}</p>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  {en ? "Top up or redeem a code — activity will show up here." : "充值或兑换积分后，记录会出现在这里。"}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {ledgerRows.slice(0, 10).map((it: WalletLedgerItem) => (
                  <li key={it.id} className="flex items-center gap-2.5 px-4 py-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                      <Gift className="h-3 w-3" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-foreground">{it.note || ledgerLabel(it.type, en)}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {ledgerLabel(it.type, en)} · {dayText(it.at, en)}
                      </p>
                    </div>
                    <span className={`shrink-0 font-display text-[12px] font-extrabold ${it.amount >= 0 ? "text-success" : "text-destructive"}`}>
                      {it.amount >= 0 ? "+" : ""}
                      {fmt(it.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
      </div>
    </div>
  );
}

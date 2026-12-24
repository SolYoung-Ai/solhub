import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Ticket,
  Check,
  Gift,
  Loader2,
  ShieldCheck,
  Sparkles,
  UserPlus,
  X,
  Wallet as WalletIcon,
} from "lucide-react";
import { fetchMe, type AuthUser } from "@/lib/auth";
import {
  cachedWallet,
  fetchPayPlans,
  fetchWallet,
  redeemCode,
  syncRecharge,
  type PaypalPlan,
  type PayPlan,
  type WalletData,
  type WalletLedgerItem,
} from "@/lib/wallet";
import { copyText } from "@/lib/utils";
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
  /* 积分明细默认一直展开，只展示最近 10 条；「查看更多」用弹层看全部，避免把权益卡顶走 */
  const [ledgerAllOpen, setLedgerAllOpen] = useState(false);
  /* 兑换码 */
  const [redeemInput, setRedeemInput] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemMsg, setRedeemMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  /* 充值到账提示（从充值页回来 / 进钱包时对账补入的额度） */
  const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  /* 套餐来自支付通道（/pay/plans），前端不自己定价；这里只用来渲染充值入口的快速档位 */
  const [plans, setPlans] = useState<PayPlan[]>([]);
  /* PayPal 收款链接档位（美元）：来自 Worker 的 PAYPAL_LINKS */
  const [ppPlans, setPpPlans] = useState<PaypalPlan[]>([]);
  /* 充值套餐加载状态：区分「加载中」和「失败」，不要用空数组显示成通道未开通 */
  const [plansState, setPlansState] = useState<"loading" | "ready" | "error">("loading");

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

  const load = useCallback(async () => {
    const me = await fetchMe().catch(() => null);
    setUser(me);
    const [res, planRes] = await Promise.all([fetchWallet(), fetchPayPlans().catch(() => null)]);
    if (planRes && planRes.ok) {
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

  useEffect(() => {
    if (!ledgerAllOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLedgerAllOpen(false);
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [ledgerAllOpen]);

  /* 从支付宝回来（或每次进钱包）对一次账：把已付款但还没入账的额度补进来。
     后端按「支付宝累计发放量 − 已结算水位」补差额，重复跑也不会重复加。 */
  useEffect(() => {
    if (state !== "ready") return;
    let alive = true;
    void syncRecharge().then((res) => {
      if (!alive || !res.ok || res.added <= 0) return;
      setNotice({
        tone: "ok",
        text: en ? `Top-up credited: +${fmt(res.added)} points` : `充值到账，+${fmt(res.added)} 积分`,
      });
      void load();
    });
    return () => {
      alive = false;
    };
  }, [state, en, load]);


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
        <h1 className="mt-4 font-display text-xl font-extrabold text-foreground">{en ? "Sign in to see your points" : "登录后查看我的积分"}</h1>
        <p className="mx-auto mt-2 max-w-sm text-[13px] leading-6 text-muted-foreground">
          {en
            ? "Your points, balance and activity live with your SolHub account."
            : "积分、余额与明细都跟着 SolHub 账号走，登录后即可查看。"}
        </p>
        <a href={p(`/login/?next=/wallet/`, locale)} className="btn btn-accent btn-lg mt-5">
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
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-5 btn-lg px-5 text-sm">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  /* 后端字段理论上齐全，但老缓存 / 灰度期间可能缺项，这里兜一层，别整页白屏 */
  const invitedRows = Array.isArray(data.invited) ? data.invited : [];
  const ledgerRows = Array.isArray(data.ledger) ? data.ledger : [];

  const ledgerItem = (it: WalletLedgerItem) => (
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
  );

  return (
    <>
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

      {/* ---------------- 充值积分入口（完整流程在独立二级页 /wallet/topup/） ---------------- */}
      <section className="mt-4 overflow-hidden card">
        <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Top up points" : "充值积分"}</h2>
          </div>
          <span className="shrink-0 text-[11px] text-muted-foreground">{en ? "Alipay / PayPal" : "支付宝 / PayPal"}</span>
        </div>
        <div className="px-5 py-4">
          {notice && (
            <p className="mb-3 rounded-[10px] border border-success/25 bg-success/10 px-3 py-2 text-[12px] leading-5 text-success" role="status">
              {notice.text}
            </p>
          )}
          {plansState === "loading" ? (
            <p className="flex items-center gap-2 text-[12px] leading-5 text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {en ? "Loading top-up plans…" : "正在获取充值套餐…"}
            </p>
          ) : plansState === "error" || tiers.length === 0 ? (
            <>
              <p className="text-[12px] leading-5 text-muted-foreground">
                {en
                  ? "Couldn't load top-up plans right now. Refresh to retry — top-up is still available, and redeem codes below work too."
                  : "暂时无法获取充值套餐，请刷新重试；充值功能正常，也可以继续使用下面的兑换码。"}
              </p>
              <a href={p("/wallet/topup/", locale)} className="btn btn-accent btn-lg mt-4 w-full sm:w-auto sm:px-6">
                {en ? "Open top-up page" : "进入充值页"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </>
          ) : (
            <>
              <p className="text-[13px] leading-6 text-muted-foreground">
                {en
                  ? "Open the secure checkout, pick a plan and pay with Alipay or PayPal — points land in your wallet automatically."
                  : "进入充值页选择套餐，用支付宝或 PayPal 安全支付，积分自动到账。"}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {tiers.map((t) => {
                  const price = t.alipayPrice !== undefined ? `¥${t.alipayPrice}` : `$${t.paypalPrice}`;
                  return (
                    <a
                      key={t.points}
                      href={p(`/wallet/topup/?points=${t.points}`, locale)}
                      className="inline-flex items-baseline gap-1.5 rounded-[10px] border border-border bg-secondary/30 px-3 py-1.5 text-[12px] text-foreground transition-colors hover:border-accent/45 hover:bg-accent/5"
                    >
                      <span className="font-semibold tabular-nums">{fmt(t.points)}</span>
                      <span className="text-[11px] text-muted-foreground">{en ? "pts" : "积分"}</span>
                      <span className="font-medium text-accent">{price}</span>
                    </a>
                  );
                })}
              </div>
              <a href={p("/wallet/topup/", locale)} className="btn btn-accent btn-lg mt-4 w-full sm:w-auto sm:px-6">
                {en ? "Top up points" : "充值积分"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </>
          )}
        </div>
      </section>

      {/* ---------------- 兑换码（左栏） ---------------- */}
      <section className="mt-4 overflow-hidden card">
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
              className="btn btn-accent btn-lg shrink-0 px-5 text-sm disabled:opacity-50"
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
              : "兑换码由官方发放（活动奖励、补偿、线下购买），每张只能用一次；自己充值用上面的「充值积分」。"}
          </p>
        </div>
      </section>
      </div>

      {/* ==================== 右栏：开发者计划 + 积分明细（可独立滚动） ==================== */}
      <div className="wallet-rail min-w-0">
      {/* ---------------- 开发者计划 ---------------- */}
      <section className="overflow-hidden card">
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
          <button type="button" onClick={() => void copy("link")} className="btn btn-accent btn-sm w-full">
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

      {/* ---------------- 积分明细（默认展开，只展示最近 10 条；更多用弹层看全部） ---------------- */}
      <section className="mt-3 overflow-hidden card">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <span className="min-w-0">
            <span className="font-display text-[13px] font-bold text-foreground">{en ? "Points activity" : "积分明细"}</span>
            {ledgerRows.length > 0 && (
              <span className="ml-1.5 text-[11px] text-muted-foreground">
                {en ? `Latest ${Math.min(ledgerRows.length, 10)}` : `最近 ${Math.min(ledgerRows.length, 10)} 次`}
              </span>
            )}
          </span>
        </div>
        <div>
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
              {ledgerRows.slice(0, 10).map(ledgerItem)}
            </ul>
          )}
        </div>
        {ledgerRows.length > 10 && (
          <div className="border-t border-border px-4 py-2.5 text-center">
            <button
              type="button"
              onClick={() => setLedgerAllOpen(true)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline"
            >
              {en ? `View more · all ${ledgerRows.length}` : `查看更多 · 共 ${ledgerRows.length} 条`}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </section>
      </div>
    </div>
    {ledgerAllOpen && (
      <div
        className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label={en ? "All points activity" : "全部积分明细"}
        onClick={() => setLedgerAllOpen(false)}
      >
        <div
          className="flex max-h-[86dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[18px] border border-border bg-card shadow-xl sm:rounded-[18px]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <p className="font-display text-[15px] font-bold text-foreground">{en ? "All points activity" : "全部积分明细"}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {en ? `${ledgerRows.length} records` : `共 ${ledgerRows.length} 条记录`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLedgerAllOpen(false)}
              aria-label={en ? "Close" : "关闭"}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
            {ledgerRows.map(ledgerItem)}
          </ul>
        </div>
      </div>
    )}
    </>
  );
}

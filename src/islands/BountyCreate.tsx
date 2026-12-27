import { useEffect, useState } from "react";
import { ArrowLeft, Coins, Gift, Loader2 } from "lucide-react";
import { p } from "@/lib/paths";
import { openTopUp } from "@/lib/topup";
import { fetchRewards, type RewardCard } from "@/lib/rewards";
import {
  MarketError,
  createBounty,
  fetchBounties,
  type BountyData,
} from "@/lib/launchpad";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 发起悬赏（独立页面，对应 /bounties/create/）
 *
 * 发布时把 unit × slots 托管进悬赏池，采纳反馈时才真正付给反馈者；
 * 悬赏次卡最多抵扣 400 积分托管（不找零）。成功后跳到「我的悬赏」。
 */
export default function BountyCreate({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [data, setData] = useState<BountyData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [cards, setCards] = useState<RewardCard[]>([]);
  const [useCard, setUseCard] = useState(false);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [productSlug, setProductSlug] = useState("");
  const [unit, setUnit] = useState(100);
  const [slots, setSlots] = useState(1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([fetchBounties(), fetchRewards().catch(() => null)])
      .then(([d, r]) => {
        if (!alive) return;
        setData(d);
        setUnit(d.rules.units[1] || d.rules.units[0] || 100);
        if (r) setCards((r.inventory?.cards || []).filter((c) => c.item === "bounty" && !c.used));
        setState("ready");
      })
      .catch(() => {
        if (alive) setState("error");
      });
    return () => {
      alive = false;
    };
  }, []);

  if (state === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {en ? "Loading…" : "加载中…"}
      </div>
    );
  }

  if (state === "error" || !data) {
    return (
      <div className="container-page max-w-md py-16 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Could not load bounty form" : "悬赏信息加载失败"}</p>
        <a href={p("/bounties/create/", locale)} className="btn btn-outline mt-4">
          {en ? "Reload" : "重新加载"}
        </a>
      </div>
    );
  }

  if (!data.me) {
    return (
      <div className="container-page max-w-md py-16 text-center">
        <Gift className="mx-auto h-8 w-8 text-accent" aria-hidden="true" />
        <h1 className="mt-3 font-display text-xl font-extrabold text-foreground">
          {en ? "Post a bounty" : "发起悬赏"}
        </h1>
        <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
          {en ? "Sign in to escrow points and post a bounty." : "登录后即可托管积分、发起悬赏。"}
        </p>
        <a
          href={p(`/login/?next=${encodeURIComponent("/bounties/create/")}`, locale)}
          className="btn btn-accent mt-4 px-4 text-xs"
        >
          {en ? "Sign in" : "去登录"}
        </a>
      </div>
    );
  }

  const me = data.me;
  const rules = data.rules;
  const total = unit * slots;
  const balance = me.balance;
  const hasCard = cards.length > 0;
  const cardOn = useCard && hasCard;
  /* 悬赏次卡面额 400 积分，最多抵掉实际托管总额（不找零，超过部分补差价） */
  const cardOff = cardOn ? Math.min(total, 400) : 0;
  const due = Math.max(0, total - cardOff);
  const enough = balance >= due;

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await createBounty({
        title: title.trim(),
        desc: desc.trim(),
        productSlug,
        unit,
        slots,
        cardId: cardOn && cards[0] ? cards[0].id : undefined,
      });
      window.location.href = p("/bounties/mine/", locale);
    } catch (err) {
      const e = err instanceof MarketError ? err : null;
      const text = e?.message || (en ? "Could not publish. Try again." : "发布失败，请稍后重试。");
      setMsg({ tone: "warn", text });
      if (e && (e.status === 402 || /积分不够|insufficient/i.test(text))) {
        const need = typeof e.data.need === "number" ? e.data.need : due;
        const have = typeof e.data.balance === "number" ? e.data.balance : balance;
        openTopUp({ need, have, reason: en ? "Bounty escrow" : "发布悬赏", locale });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page max-w-3xl py-8">
      <a
        href={p("/world/?tab=bounty", locale)}
        className="mb-4 inline-flex items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {en ? "All bounties" : "全部悬赏"}
      </a>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">
            {en ? "Post a bounty" : "发起悬赏"}
          </h1>
          <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
            {en
              ? "Escrow points now; you only pay reviewers when you accept their feedback. Unused escrow is refunded when it ends or you close it."
              : "发布时先托管积分，采纳反馈时才真正付给反馈者；到期或你主动关闭时，未采纳部分的托管积分原路退回。"}
          </p>
        </div>
        <a href={p("/bounties/mine/", locale)} className="btn btn-outline px-4 text-xs">
          {en ? "My bounties" : "我的悬赏"}
        </a>
      </div>

      <section className="card mt-5 p-5 sm:p-6">
        <div className="flex items-center justify-between rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px]">
          <span className="text-muted-foreground">{en ? "My points" : "我的积分"}</span>
          <span className="inline-flex items-center gap-2">
            <strong className="font-display text-[15px] tabular-nums text-foreground">{balance.toLocaleString("en-US")}</strong>
            <button
              type="button"
              onClick={() => openTopUp({ need: total, have: balance, reason: en ? "Bounty escrow" : "发布悬赏", locale })}
              className="text-[11px] font-medium text-accent hover:underline"
            >
              {en ? "Top up" : "充值"}
            </button>
          </span>
        </div>

        <label className="mt-4 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          {en ? "Title" : "标题"}
        </label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={60}
          placeholder={en ? "e.g. Try my tool and tell me what confused you" : "例如：试用我的工具，告诉我哪里不好用"}
          className="mt-1.5 h-9 w-full rounded-[10px] border border-border bg-card px-3 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus:border-accent/60"
        />

        <label className="mt-3 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          {en ? "What feedback do you want?" : "想让大家反馈什么"}
        </label>
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          rows={4}
          maxLength={500}
          placeholder={en ? "Describe the product, who it is for, and 2-3 concrete questions." : "说清产品是什么、面向谁，以及你最想知道的 2-3 个问题。"}
          className="mt-1.5 w-full resize-none rounded-[10px] border border-border bg-card px-3 py-2 text-[12.5px] leading-5 text-foreground outline-none placeholder:text-muted-foreground focus:border-accent/60"
        />

        {me.products.length > 0 && (
          <>
            <label className="mt-3 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              {en ? "Link one of my products (optional)" : "关联我的产品（可选）"}
            </label>
            <select
              value={productSlug}
              onChange={(e) => setProductSlug(e.target.value)}
              className="mt-1.5 h-9 w-full rounded-[10px] border border-border bg-card px-2.5 text-[12.5px] text-foreground outline-none focus:border-accent/60"
            >
              <option value="">{en ? "No product attached" : "不关联产品"}</option>
              {me.products.map((prod) => (
                <option key={prod.slug} value={prod.slug}>
                  {prod.name}
                </option>
              ))}
            </select>
          </>
        )}

        <label className="mt-3 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          {en ? "Reward per accepted feedback" : "每条被采纳反馈的悬赏"}
        </label>
        <div className="mt-1.5 grid grid-cols-3 gap-2">
          {rules.units.map((u) => {
            const on = unit === u;
            return (
              <button
                key={u}
                type="button"
                onClick={() => setUnit(u)}
                className={`rounded-[10px] border px-2 py-2 text-center transition-colors ${on ? "border-accent/60 bg-accent/5" : "border-border hover:bg-secondary/40"}`}
              >
                <span className="block font-display text-[14px] font-extrabold text-foreground">{u}</span>
                <span className="block text-[10px] text-muted-foreground">{en ? `reviewer +${Math.floor(u * 0.9)}` : `到手 ${Math.floor(u * 0.9)}`}</span>
              </button>
            );
          })}
        </div>

        <label className="mt-3 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          {en ? "How many feedback slots?" : "需要几条反馈"}
        </label>
        <div className="mt-1.5 flex items-center gap-2">
          {Array.from({ length: rules.maxSlots }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setSlots(n)}
              className={`h-8 w-8 rounded-[9px] border text-[12px] font-semibold transition-colors ${
                slots === n ? "border-accent bg-accent text-accent-foreground" : "border-border text-foreground/80 hover:bg-secondary/40"
              }`}
            >
              {n}
            </button>
          ))}
        </div>

        {hasCard && (
          <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-[10px] border border-accent/40 bg-accent/[0.05] px-3 py-2 text-[12px]">
            <input
              type="checkbox"
              checked={useCard}
              onChange={(e) => setUseCard(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span className="min-w-0">
              <span className="block font-semibold text-foreground">
                {en ? `Use a bounty card (you have ${cards.length})` : `使用悬赏次卡（你有 ${cards.length} 张）`}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {en ? "Covers up to 400 pts of escrow (no change if smaller; pay the rest)." : "最多抵扣 400 积分托管（托管不足 400 按实际抵扣、不找零；超出部分补差价）。"} · <a className="text-accent hover:underline" href="/wallet/#benefits">{en ? "My benefits" : "我的权益"}</a>
              </span>
            </span>
          </label>
        )}

        <div className="mt-4 flex items-center justify-between rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px]">
          <span className="text-muted-foreground">{en ? "Escrow now" : "现在托管"}</span>
          <span className="inline-flex items-center gap-1 font-display text-[15px] font-extrabold text-foreground">
            <Coins className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            {cardOff > 0 ? (
              <>
                {total} − {cardOff} = {due} {en ? "pts" : "积分"}
              </>
            ) : (
              <>
                {unit} × {slots} = {total} {en ? "pts" : "积分"}
              </>
            )}
          </span>
        </div>

        {!enough && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/30 bg-warning/10 px-3 py-2 text-[11.5px] text-warning">
            <span>
              {en
                ? `Need ${due - balance} more points (balance ${balance.toLocaleString("en-US")}).`
                : `还差 ${due - balance} 积分（当前 ${balance.toLocaleString("en-US")}）。`}
            </span>
            <button
              type="button"
              onClick={() => openTopUp({ need: total, have: balance, reason: en ? "Bounty escrow" : "发布悬赏", locale })}
              className="shrink-0 rounded-full border border-warning/50 px-2.5 py-1 text-[11px] font-medium text-warning hover:bg-warning/10"
            >
              {en ? "Top up" : "充值积分"}
            </button>
          </div>
        )}

        {msg && (
          <p className={`mt-3 rounded-[10px] px-3 py-2 text-[11.5px] ${msg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
            {msg.text}
          </p>
        )}

        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || title.trim().length < 4 || desc.trim().length < 10 || !enough}
          className="btn btn-accent mt-4 btn-lg w-full gap-1.5 text-[13px] disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Gift className="h-4 w-4" aria-hidden="true" />}
          {cardOff > 0
            ? en
              ? `Escrow & publish · ${due} points + card`
              : `托管并发布 · 扣 ${due} 积分 + 悬赏次卡`
            : en
              ? `Escrow & publish · ${total} points`
              : `托管并发布 · 扣 ${total} 积分`}
        </button>
        <p className="mt-2 text-center text-[10.5px] text-muted-foreground">
          {en
            ? `${rules.ttlDays} days to collect feedback; unused escrow is refunded automatically when it expires or when you close it.`
            : `${rules.ttlDays} 天内收集反馈；到期或你主动关闭时，未采纳部分的托管积分原路退回。`}
        </p>
      </section>
    </div>
  );
}

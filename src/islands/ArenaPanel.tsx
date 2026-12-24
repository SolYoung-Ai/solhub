import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, Coins, Crown, Heart, Loader2, Trophy, X } from "lucide-react";
import ListingIcon from "@/components/ListingIcon";
import { p } from "@/lib/paths";
import { openTopUp } from "@/lib/topup";
import { MarketError, fetchArena, joinArena, type ArenaData } from "@/lib/launchpad";
import { fetchRewards, type RewardCard } from "@/lib/rewards";
import { countdownText, dateText } from "@/lib/world-format";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 世界 · 每周新品擂台
 *
 * 北京时间每周一 00:00 开新一期；每个产品交 200 积分报名（每个产品每周一次），
 * 本期「新增收藏」最高的产品在下一期开始时自动结算，拿走 1000 积分（幂等，由后端入账）。
 */
export default function ArenaPanel({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [data, setData] = useState<ArenaData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [, setNow] = useState(() => Date.now());

  const [joinOpen, setJoinOpen] = useState(false);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [arenaCards, setArenaCards] = useState<RewardCard[]>([]);
  const [useCard, setUseCard] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const d = await fetchArena();
      setData(d);
      setState("ready");
      setPicked((prev) => {
        if (d.me?.products.some((x) => x.slug === prev)) return prev;
        const free = d.me?.products.find((x) => !d.me?.enteredSlugs.includes(x.slug));
        return free?.slug || d.me?.products[0]?.slug || "";
      });
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* 权益卡：打开报名弹窗时读取我可用的「擂台报名卡」 */
  useEffect(() => {
    if (!joinOpen) return;
    let alive = true;
    fetchRewards()
      .then((d) => {
        if (!alive) return;
        const cards = (d.inventory?.cards || []).filter((c) => c.item === "arena" && !c.used);
        setArenaCards(cards);
        if (!cards.length) setUseCard(false);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [joinOpen]);

  /* 倒计时每 30 秒刷新一次就够（显示到小时/分钟） */
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!joinOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setJoinOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [joinOpen]);

  const submit = async () => {
    if (!picked || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const cardId = useCard ? arenaCards[0]?.id : undefined;
      await joinArena(picked, cardId);
      setMsg({
        tone: "ok",
        text: cardId
          ? en
            ? "You're in! Arena pass used — no points deducted."
            : "报名成功，已使用擂台报名卡（未扣积分）。"
          : en
            ? "You're in! This product now competes this week."
            : "报名成功，这个产品已经进入本周擂台。",
      });
      setUseCard(false);
      setJoinOpen(false);
      await load();
    } catch (err) {
      const e = err instanceof MarketError ? err : null;
      const text = e?.message || (en ? "Could not enter. Try again." : "报名失败，请稍后重试。");
      setMsg({ tone: "warn", text });
      if (e && (e.status === 402 || /积分不够|insufficient/i.test(text))) {
        openTopUp({
          need: typeof e.data.need === "number" ? e.data.need : data?.entryFee,
          have: typeof e.data.balance === "number" ? e.data.balance : data?.me?.balance,
          reason: en ? "Arena entry" : "擂台报名",
          locale,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  if (state === "loading") {
    return (
      <div className="grid gap-3" aria-busy="true">
        <div className="card h-40 animate-pulse" />
        <div className="card h-28 animate-pulse" />
        <div className="card h-28 animate-pulse" />
      </div>
    );
  }

  if (state === "error" || !data) {
    return (
      <div className="card px-5 py-14 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Could not load the arena" : "擂台加载失败"}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-4">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  const me = data.me;
  const entered = new Set(me?.enteredSlugs || []);
  const pickedProduct = me?.products.find((x) => x.slug === picked);
  const hasCard = arenaCards.length > 0;
  const enough = (me?.balance ?? 0) >= data.entryFee || (useCard && hasCard);
  const lastWinner = data.history[0];
  const minDelta = data.minDelta ?? 5;
  const pastHighlights = data.history.slice(0, 3);
  /* 旧赛季（+1 收藏就能拿 1000 积分）的历史记录，展示时标注旧规则，避免和现行门槛混淆 */
  const isOldRule = (h: { winner: { delta?: number } }) => Number(h?.winner?.delta || 0) < minDelta;

  return (
    <div className="space-y-4">
      {/* 头部信息 */}
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-xl">
            <h2 className="font-display text-lg font-extrabold tracking-tight text-foreground sm:text-xl">
              {en ? `Most new favorites this week wins 1000 points (min +${minDelta})` : `本周新增收藏最高且达到 +${minDelta} 的产品，拿走 1000 积分`}
            </h2>
            <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
              {en
                ? `One season per week (Mon 00:00 UTC+8). Enter a product for 200 points; the entry whose verified favorites grow the most during the week wins 1000 points only if it gains at least ${minDelta} new favorites, settled automatically.`
                : `北京时间每周一 00:00 开新一期。每个产品交 200 积分报名，本周内新增收藏（仅统计登录且已验证邮箱的账号）最多且至少新增 ${minDelta} 个收藏的产品获胜，自动发放 1000 积分。`}
            </p>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            {me ? (
              <button
                type="button"
                onClick={() => {
                  setMsg(null);
                  setJoinOpen(true);
                }}
                className="btn btn-accent btn-lg gap-1.5 px-5 text-xs"
              >
                <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                {en ? `Enter · ${data.entryFee} points` : `报名参赛 · ${data.entryFee} 积分`}
              </button>
            ) : (
              <a href={p("/login/?next=/world/", locale)} className="btn btn-accent btn-lg text-xs">
                {en ? "Sign in to enter" : "登录后报名"}
              </a>
            )}
            {me && (
              <span className="text-[11px] text-muted-foreground">
                {en ? "Balance " : "当前余额 "}
                <strong className="font-semibold text-foreground">{me.balance.toLocaleString("en-US")}</strong>
                {" · "}
                <button type="button" onClick={() => openTopUp({ need: data.entryFee, have: me.balance, reason: en ? "Arena entry" : "擂台报名", locale })} className="text-accent hover:underline">
                  {en ? "Top up" : "充值"}
                </button>
              </span>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-[14px] border border-border bg-secondary/30 px-3 py-2.5">
            <p className="text-[10.5px] text-muted-foreground">{en ? "Entry fee" : "报名费"}</p>
            <p className="mt-0.5 font-display text-[17px] font-extrabold text-foreground">
              {data.entryFee}
              <span className="ml-0.5 text-[10.5px] font-medium text-muted-foreground">{en ? "pts" : "积分"}</span>
            </p>
          </div>
          <div className="rounded-[14px] border border-border bg-secondary/30 px-3 py-2.5">
            <p className="text-[10.5px] text-muted-foreground">{en ? "Winner prize" : "冠军奖金"}</p>
            <p className="mt-0.5 font-display text-[17px] font-extrabold text-accent">
              {data.prize}
              <span className="ml-0.5 text-[10.5px] font-medium text-muted-foreground">{en ? "pts" : "积分"}</span>
            </p>
          </div>
          <div className="rounded-[14px] border border-border bg-secondary/30 px-3 py-2.5">
            <p className="text-[10.5px] text-muted-foreground">{en ? "Entries this week" : "本期参赛"}</p>
            <p className="mt-0.5 font-display text-[17px] font-extrabold text-foreground">{data.entries.length}</p>
          </div>
          <div className="rounded-[14px] border border-border bg-secondary/30 px-3 py-2.5">
            <p className="text-[10.5px] text-muted-foreground">{en ? "Ends in" : "距结算"}</p>
            <p className="mt-0.5 font-display text-[17px] font-extrabold text-foreground">
              {countdownText(data.week.endAt, en) || "—"}
            </p>
          </div>
        </div>
        <p className="mt-2.5 text-[11px] text-muted-foreground">
          {en
            ? `Season ${data.week.key} · ${dateText(data.week.startAt, en)} – ${dateText(data.week.endAt, en)} · 1 entry per product per week · win condition: +${minDelta} new favorites this week`
            : `第 ${data.week.key} 期 · ${dateText(data.week.startAt, en)} 至 ${dateText(data.week.endAt, en)} · 每个产品每周限报一次 · 获奖门槛：本周新增收藏 ≥${minDelta}`}
        </p>
      </section>

      {msg && (
        <p className={`rounded-[10px] px-3.5 py-2.5 text-[12px] ${msg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
          {msg.text}
        </p>
      )}

      {/* 上期冠军 */}
      {lastWinner && (
        <section className="flex flex-wrap items-center gap-3 rounded-[14px] border border-accent/25 bg-accent/[0.04] px-4 py-3">
          <Crown className="h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <ListingIcon icon={lastWinner.winner.icon} name={lastWinner.winner.name} size="h-7 w-7 text-[11px]" />
              <a href={p(`/products/${lastWinner.winner.slug}/`, locale)} className="text-[13px] font-bold text-foreground hover:text-accent">
                {lastWinner.winner.name}
              </a>
              {lastWinner.winner.ownerHandle && <span className="text-[11px] text-muted-foreground">@{lastWinner.winner.ownerHandle}</span>}
              <span className="text-[11px] text-muted-foreground">
                {en ? `+${lastWinner.winner.delta} favorites · won ${lastWinner.prize} pts` : `新增 ${lastWinner.winner.delta} 收藏 · 已发 ${lastWinner.prize} 积分`}
              </span>
              {isOldRule(lastWinner) && (
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[10.5px] text-muted-foreground">
                  {en ? "Old rule (+1 favorite could win, retired)" : "旧规则（+1 收藏即获奖，已停用）"}
                </span>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 榜单 */}
      <section className="overflow-hidden card">
        <div className="flex items-center justify-between border-b border-border bg-secondary/30 px-4 py-3">
          <h3 className="font-display text-[14px] font-bold text-foreground">{en ? "This week's leaderboard" : "本周榜单"}</h3>
          <span className="text-[11px] text-muted-foreground">{en ? `New favorites this week · min +${minDelta} to win` : `本周新增收藏 · 至少 +${minDelta} 才能获奖`}</span>
        </div>
        {data.entries.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Trophy className="mx-auto h-6 w-6 text-accent" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-foreground">{en ? "No entries yet this week" : "本期还没有产品参赛"}</p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              {en
                ? `Be the first — 200 points to enter; reach +${minDelta} new favorites this week to win 1000 points.`
                : `第一个报名就是暂列第一：报名 200 积分，本周新增收藏达到 ${minDelta} 个即可竞争 1000 积分。`}
              {pastHighlights.length > 0 && (
                <>
                  {" "}
                  {en ? "Past winners are featured below." : "也可以先看看下方的往期精选。"}
                </>
              )}
            </p>
            <div className="mt-4">
              {me ? (
                <button
                  type="button"
                  onClick={() => {
                    setMsg(null);
                    setJoinOpen(true);
                  }}
                  className="btn btn-accent"
                >
                  {en ? "Enter this week's arena" : "报名本期擂台"}
                </button>
              ) : (
                <a href={p("/login/?next=/world/?tab=arena", locale)} className="btn btn-accent">
                  {en ? "Sign in to enter" : "登录后报名参赛"}
                </a>
              )}
            </div>
          </div>
        ) : (
          <ol className="divide-y divide-border">
            {data.entries.map((entry, i) => (
              <li key={entry.slug} className="flex items-center gap-3 px-4 py-3">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-[12px] font-extrabold ${
                    i === 0 ? "bg-accent/15 text-accent" : "bg-secondary text-muted-foreground"
                  }`}
                >
                  {i + 1}
                </span>
                <ListingIcon icon={entry.icon} name={entry.name} size="h-10 w-10 text-[14px]" />
                <div className="min-w-0 flex-1">
                  <a href={p(`/products/${entry.slug}/`, locale)} className="block truncate text-[13.5px] font-bold text-foreground hover:text-accent">
                    {entry.name}
                  </a>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                    {entry.ownerHandle && <span>@{entry.ownerHandle}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Heart className="h-3 w-3" aria-hidden="true" /> {en ? `${entry.favs} total` : `总收藏 ${entry.favs}`}
                    </span>
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-display text-[16px] font-extrabold tabular-nums text-accent">+{entry.delta}</p>
                  <p className="text-[10px] text-muted-foreground">{en ? "this week" : "本周新增"}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {pastHighlights.length > 0 && (
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-border bg-secondary/30 px-4 py-3">
            <h3 className="font-display text-[14px] font-bold text-foreground">
              {en ? "Past highlights" : "往期精选"}
            </h3>
            <span className="text-[11px] text-muted-foreground">
              {en ? "Earlier seasons · winners" : "往期赛季冠军"}
            </span>
          </div>
          <ul className="divide-y divide-border">
            {pastHighlights.map((h) => (
              <li key={h.weekKey} className="flex items-center gap-3 px-4 py-3">
                <ListingIcon icon={h.winner.icon} name={h.winner.name} size="h-9 w-9 text-[13px]" />
                <div className="min-w-0 flex-1">
                  <a
                    href={p(`/products/${h.winner.slug}/`, locale)}
                    className="block truncate text-[13px] font-semibold text-foreground hover:text-accent"
                  >
                    {h.winner.name}
                  </a>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                    <span>{h.weekKey}</span>
                    {h.winner.ownerHandle && <span>@{h.winner.ownerHandle}</span>}
                    <span>
                      {en
                        ? `+${h.winner.delta} favorites · ${h.prize} pts`
                        : `新增 ${h.winner.delta} 收藏 · ${h.prize} 积分`}
                    </span>
                    {isOldRule(h) && (
                      <span className="rounded-full bg-secondary px-1.5 py-px text-[10px]">
                        {en ? "Old rule" : "旧规则"}
                      </span>
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 报名弹窗 */}
      {joinOpen && me && (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={en ? "Enter the arena" : "报名参赛"}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setJoinOpen(false);
          }}
        >
          <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[18px] border border-border bg-card p-5 shadow-xl sm:rounded-[18px]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-extrabold text-foreground">{en ? "Enter this week's arena" : "报名本周擂台"}</h3>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {en ? "Entry fee is deducted once; one entry per product per week." : "报名即扣 200 积分，一个产品每周只能报一次。"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJoinOpen(false)}
                aria-label={en ? "Close" : "关闭"}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px]">
              <span className="text-muted-foreground">{en ? "My points" : "我的积分"}</span>
              <span className="inline-flex items-center gap-2">
                <strong className="font-display text-[15px] tabular-nums text-foreground">{me.balance.toLocaleString("en-US")}</strong>
                <button
                  type="button"
                  onClick={() => openTopUp({ need: data.entryFee, have: me.balance, reason: en ? "Arena entry" : "擂台报名", locale })}
                  className="text-[11px] font-medium text-accent hover:underline"
                >
                  {en ? "Top up" : "充值"}
                </button>
              </span>
            </div>

            {hasCard && (
              <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded-[10px] border border-accent/40 bg-accent/[0.05] px-3 py-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={useCard}
                  onChange={(e) => setUseCard(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                />
                <span className="min-w-0">
                  <span className="block font-semibold text-foreground">
                    {en ? "Use an Arena pass (you have" : "使用擂台报名卡（你有"} {arenaCards.length}
                    {en ? ")" : " 张）"}
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    {en ? "Free entry — no 200 points deducted." : "报名不扣 200 积分，卡会即时标记为已使用。"} · <a className="text-accent hover:underline" href="/rewards/?tab=mine">{en ? "My benefits" : "我的权益"}</a>
                  </span>
                </span>
              </label>
            )}

            {me.products.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-[13px] text-muted-foreground">
                  {en ? "No indie product under your account yet." : "你名下还没有可参赛的独立产品。"}
                </p>
                <a href={p("/submit/", locale)} className="btn btn-accent mt-4">
                  {en ? "Submit a product" : "去提交产品"}
                </a>
              </div>
            ) : (
              <>
                <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{en ? "Pick a product" : "选择参赛产品"}</p>
                <div className="mt-2 max-h-52 space-y-1.5 overflow-y-auto pr-0.5">
                  {me.products.map((prod) => {
                    const done = entered.has(prod.slug);
                    const on = picked === prod.slug;
                    return (
                      <button
                        key={prod.slug}
                        type="button"
                        disabled={done}
                        onClick={() => setPicked(prod.slug)}
                        className={`flex w-full items-center gap-2.5 rounded-[10px] border px-2.5 py-2 text-left transition-colors ${
                          on ? "border-accent/60 bg-accent/5" : "border-border hover:bg-secondary/40"
                        } disabled:opacity-55`}
                      >
                        <ListingIcon icon={prod.icon} name={prod.name} size="h-8 w-8 text-[12px]" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-semibold text-foreground">{prod.name}</span>
                          {done && <span className="block text-[10.5px] text-accent">{en ? "Already entered this week" : "本周已报名"}</span>}
                        </span>
                        <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${on ? "border-accent bg-accent" : "border-border"}`} aria-hidden="true">
                          {on && <span className="h-1.5 w-1.5 rounded-full bg-card" />}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {!enough && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/30 bg-warning/10 px-3 py-2 text-[11.5px] text-warning">
                    <span>
                      {en
                        ? `Need ${data.entryFee - me.balance} more points (balance ${me.balance.toLocaleString("en-US")}).`
                        : `还差 ${data.entryFee - me.balance} 积分（当前 ${me.balance.toLocaleString("en-US")}）。`}
                    </span>
                    <button
                      type="button"
                      onClick={() => openTopUp({ need: data.entryFee, have: me.balance, reason: en ? "Arena entry" : "擂台报名", locale })}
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
                  disabled={!pickedProduct || busy || !enough || entered.has(picked)}
                  className="btn btn-accent mt-4 btn-lg w-full gap-1.5 text-[13px] disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trophy className="h-4 w-4" aria-hidden="true" />}
                  {useCard && hasCard
                    ? en
                      ? "Enter with pass · free"
                      : "使用报名卡报名 · 免积分"
                    : en
                      ? `Enter · ${data.entryFee} points`
                      : `报名参赛 · 扣 ${data.entryFee} 积分`}
                </button>
                <p className="mt-2 text-center text-[10.5px] text-muted-foreground">
                  {en
                    ? "Ranking counts favorites from signed-in, email-verified accounts gained after entering; entry fees are not refunded."
                    : "排名按报名后的新增收藏计算（仅统计登录且已验证邮箱的账号），报名后积分不退。比赛结束后自动结算并通知冠军。"}
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

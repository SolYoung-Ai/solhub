import { fetchRewards, type RewardCard } from "@/lib/rewards";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  Coins,
  Flame,
  Heart,
  Loader2,
  Plus,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import ListingIcon from "@/components/ListingIcon";
import { p } from "@/lib/paths";
import { openTopUp } from "@/lib/topup";
import { MarketError, buyBoost, fetchBoostMine, fetchLaunchpad, type BoostMine, type LaunchPage } from "@/lib/launchpad";
import { timeAgo } from "@/lib/world-format";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

const PAGE = 24;

/**
 * 世界 · 发射台
 *
 * 已收录的独立产品自动组成时间流（不需要作者手动发更新）；
 * 作者可以用积分「助推」自己的产品：24 小时 600 积分 / 48 小时 1000 积分 / 72 小时 1400 积分，
 * 助推期间排在流最前并带高亮标；同一产品助推中可续费（时长顺延），没有冷却。
 */
export default function LaunchFeed({
  locale = "zh",
  onOpenArena,
}: {
  locale?: Locale;
  onOpenArena?: () => void;
}) {
  const en = usesEnglishCopy(locale);
  const [page, setPage] = useState<LaunchPage | null>(null);
  const [items, setItems] = useState<LaunchPage["items"]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [loadingMore, setLoadingMore] = useState(false);

  /* 助推弹窗 */
  const [boostOpen, setBoostOpen] = useState(false);
  const [boostState, setBoostState] = useState<"idle" | "loading" | "ready" | "guest" | "error">("idle");
  const [boostData, setBoostData] = useState<BoostMine | null>(null);
  const [boostSlug, setBoostSlug] = useState("");
  const [boostHours, setBoostHours] = useState(24);
  const [boostBusy, setBoostBusy] = useState(false);
  const [boostMsg, setBoostMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [boostCards, setBoostCards] = useState<RewardCard[]>([]);
  const [useBoostCard, setUseBoostCard] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const data = await fetchLaunchpad({ limit: PAGE, offset: 0 });
      setPage(data);
      setItems(data.items);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    if (!page || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await fetchLaunchpad({ limit: PAGE, offset: items.length });
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.slug));
        return [...prev, ...next.items.filter((x) => !seen.has(x.slug))];
      });
      setPage((prev) => (prev ? { ...prev, hasMore: next.hasMore, total: next.total } : next));
    } catch {
      /* 追加失败保持现状 */
    } finally {
      setLoadingMore(false);
    }
  };

  /* 从「我的权益」点助推卡的使用 → /world/?boost=1 自动打开助推弹窗 */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("boost") !== "1") return;
    q.delete("boost");
    const next = `${window.location.pathname}${q.toString() ? `?${q.toString()}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", next);
    void openBoost();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openBoost = async (presetSlug = "") => {
    setBoostOpen(true);
    setBoostMsg(null);
    setUseBoostCard(false);
    setBoostState("loading");
    if (presetSlug) setBoostSlug(presetSlug);
    try {
      const data = await fetchBoostMine();
      setBoostData(data);
      setBoostState("ready");
      if (presetSlug && data.products.some((x) => x.slug === presetSlug)) setBoostSlug(presetSlug);
      else if (!data.products.some((x) => x.slug === boostSlug)) setBoostSlug(data.products[0]?.slug || "");
      const rw = await fetchRewards().catch(() => null);
      const cards = (rw?.inventory?.cards || []).filter((c) => c.item === "boost24" && !c.used);
      setBoostCards(cards);
      if (!cards.length) setUseBoostCard(false);
    } catch (err) {
      if (err instanceof MarketError && err.status === 401) setBoostState("guest");
      else setBoostState("error");
    }
  };

  const submitBoost = async () => {
    if (!boostSlug || boostBusy || !boostData) return;
    const opt = boostData.options.find((o) => o.hours === boostHours) || boostData.options[0];
    if (!opt) return;
    setBoostBusy(true);
    setBoostMsg(null);
    try {
      const wasLive = pickedLive;
      await buyBoost(boostSlug, useBoostCard ? 24 : opt.hours, useBoostCard ? boostCards[0]?.id : undefined);
      setBoostMsg({
        tone: "ok",
        text: wasLive
          ? useBoostCard
            ? en
              ? "Renewed for 24h with your boost card — end time extended."
              : "已用助推 24 小时卡续费，到期时间顺延 24 小时。"
            : en
              ? `Renewed! End time extended by ${opt.hours}h.`
              : `续费成功，到期时间已顺延 ${opt.hours} 小时。`
          : useBoostCard
            ? en
              ? "Boosted for 24h with your boost card — no points deducted."
              : "已用助推 24 小时卡完成助推（未扣积分），产品在发射台顶部展示 24 小时。"
            : en
              ? `Boosted! It now sits at the top of the launchpad for ${opt.hours}h.`
              : `助推成功，已经在发射台顶部展示 ${opt.hours} 小时。`,
      });
      setUseBoostCard(false);
      const fresh = await fetchBoostMine().catch(() => null);
      if (fresh) {
        setBoostData(fresh);
        setBoostSlug(fresh.products[0]?.slug || "");
      }
      await load();
    } catch (err) {
      const e = err instanceof MarketError ? err : null;
      const msg = e?.message || (en ? "Boost failed. Try again." : "助推失败，请稍后重试。");
      setBoostMsg({ tone: "warn", text: msg });
      if (e && (e.status === 402 || /积分不够|insufficient/i.test(msg))) {
        openTopUp({
          need: typeof e.data.need === "number" ? e.data.need : opt.price,
          have: typeof e.data.balance === "number" ? e.data.balance : boostData?.balance,
          reason: en ? "Launchpad boost" : "发射台助推",
          locale,
        });
      }
    } finally {
      setBoostBusy(false);
    }
  };

  /* 弹窗打开时锁住背景滚动 */
  useEffect(() => {
    if (!boostOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBoostOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [boostOpen]);

  const options = boostData?.options?.length ? boostData.options : (page?.boostOptions || [{ hours: 24, price: 600 }, { hours: 48, price: 1000 }, { hours: 72, price: 1400 }]);
  const pickedOpt = options.find((o) => o.hours === boostHours) || options[0];
  const balance = boostData?.balance ?? 0;
  const pickedLive = !!boostData?.boosts.some((b) => b.slug === boostSlug && b.live);
  const hasBoostCard = boostCards.length > 0;
  const enough = (!!pickedOpt && balance >= pickedOpt.price) || (useBoostCard && hasBoostCard);

  if (state === "loading") {
    return (
      <div className="grid gap-3" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card animate-pulse p-4">
            <div className="flex gap-3">
              <div className="h-11 w-11 shrink-0 rounded-[10px] bg-secondary" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-32 rounded bg-secondary" />
                <div className="h-3 w-3/4 rounded bg-secondary" />
                <div className="h-3 w-40 rounded bg-secondary" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (state === "error" || !page) {
    return (
      <div className="card px-5 py-14 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Could not load the launchpad" : "发射台加载失败"}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-4">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 顶部横幅 */}
      <section className="card relative overflow-hidden p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-xl">
            <h2 className="font-display text-lg font-extrabold tracking-tight text-foreground sm:text-xl">
              {en ? "New indie products, launching here automatically" : "新收录的独立产品，自动出现在这里"}
            </h2>
            <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
              {en
                ? "No manual update needed — every listed product enters the feed the moment it goes live. Want more eyes? Boost it to the top with points."
                : "不用手动发动态：产品一收录就自动进入时间流。想多曝光，可以用积分把产品助推到顶部。"}
            </p>
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <a href={p("/submit/", locale)} className="btn btn-accent">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {en ? "Submit product" : "提交产品"}
              </a>
              <button type="button" onClick={() => void openBoost()} className="btn btn-outline gap-1.5 px-4 text-xs">
                <Flame className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                {en ? "Boost my product" : "助推我的产品"}
              </button>
              <span className="text-[11px] text-muted-foreground">
                {en
                  ? `${options.map((o) => `${o.hours}h · ${o.price} pts`).join(" / ")}`
                  : `${options.map((o) => `${o.hours} 小时 ${o.price} 积分`).join(" / ")}`}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 每周擂台入口 */}
      <button
        type="button"
        onClick={() => onOpenArena?.()}
        className="group flex w-full items-center gap-3 rounded-[14px] border border-accent/25 bg-accent/[0.04] px-4 py-3 text-left transition-colors hover:border-accent/50"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-accent/25 bg-card text-accent">
          <Trophy className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-foreground">
            {en ? "Weekly New-Product Arena" : "每周新品擂台"}
          </span>
          <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
            {en
              ? "200 pts to enter · +5 new favorites needed to win 1000 pts · settles every Monday"
              : "报名 200 积分 · 本周新增收藏 ≥5 且最高者拿 1000 积分 · 每周一结算"}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-0.5 text-[12px] text-accent">
          {en ? "View" : "去看看"}
          <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" />
        </span>
      </button>

      {/* 时间流 */}
      <div className="flex items-center justify-between px-1">
        <p className="text-[12px] text-muted-foreground">
          {en ? `${page.total} indie products listed` : `共 ${page.total} 个独立产品`}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {en ? "Boosted first, then newest" : "助推优先，其余按收录时间"}
        </p>
      </div>

      <ul className="grid gap-3">
        {items.map((item) => {
          const desc = en ? item.descEn || item.desc : item.desc;
          const liveBoost = item.boost && Date.parse(item.boost.endAt) > Date.now();
          return (
            <li
              key={item.slug}
              className={`rounded-[18px] border bg-card p-4 transition-colors ${
                liveBoost ? "border-accent/45 bg-accent/[0.025]" : "border-border"
              }`}
            >
              <div className="flex items-start gap-3">
                <ListingIcon icon={item.icon} name={item.name} size="h-11 w-11 text-[15px]" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={p(`/products/${item.slug}/`, locale)}
                      className="truncate text-[14px] font-bold text-foreground hover:text-accent"
                    >
                      {item.name}
                    </a>
                    {liveBoost && (
                      <span className="inline-flex items-center gap-0.5 rounded-full border border-accent/35 bg-accent/10 px-1.5 py-px text-[10px] font-semibold text-accent">
                        <Flame className="h-2.5 w-2.5" aria-hidden="true" />
                        {en ? `Boosted · ${item.boost?.hours}h` : `助推 · ${item.boost?.hours}h`}
                      </span>
                    )}
                  </div>
                  {desc && <p className="mt-1 line-clamp-2 text-[12.5px] leading-[1.55] text-muted-foreground">{desc}</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
                    {item.developerName && (
                      <span className="truncate">
                        {item.developerName}
                        {item.developerHandle ? ` @${item.developerHandle}` : ""}
                      </span>
                    )}
                    {item.publishedAt && <span>{item.publishedAt}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Heart className="h-3 w-3" aria-hidden="true" />
                      {item.favs}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <a
                    href={p(`/products/${item.slug}/`, locale)}
                    className="inline-flex items-center gap-0.5 rounded-full border border-border px-2.5 py-1 text-[11px] text-foreground/80 transition-colors hover:border-accent/50 hover:text-accent"
                  >
                    {en ? "View" : "查看"}
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                  {item.mine && (
                    <button
                      type="button"
                      onClick={() => void openBoost(item.slug)}
                      className="inline-flex items-center gap-1 rounded-full border border-accent/35 px-2.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-accent/10"
                    >
                      <Flame className="h-3 w-3" aria-hidden="true" />
                      {en ? "Boost" : "助推"}
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {items.length === 0 && (
        <div className="card px-5 py-14 text-center">
          <Sparkles className="mx-auto h-6 w-6 text-accent" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground">{en ? "No products yet" : "还没有收录产品"}</p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {en ? "Launch the first one — it will show up here automatically." : "发布第一个产品，它会自动出现在发射台。"}
          </p>
          <a href={p("/submit/", locale)} className="btn btn-accent mt-4">
            {en ? "Submit a product" : "去提交产品"}
          </a>
        </div>
      )}

      {page.hasMore && (
        <div className="pt-1 text-center">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore}
            className="btn btn-outline px-5 text-xs disabled:opacity-50"
          >
            {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {en ? "Load more" : "加载更多"}
          </button>
        </div>
      )}

      {/* 助推弹窗 */}
      {boostOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={en ? "Boost my product" : "助推我的产品"}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setBoostOpen(false);
          }}
        >
          <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[18px] border border-border bg-card p-5 shadow-xl sm:rounded-[18px]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-extrabold text-foreground">
                  {en ? "Boost my product" : "助推我的产品"}
                </h3>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {en
                    ? "Pins your product to the top of the launchpad with a Boosted badge."
                    : "让产品排在发射台最前并带「助推」标；助推中可续费顺延时长，无需等待冷却。"}
                </p>
                <p className="mt-2 rounded-[10px] border border-border bg-secondary/30 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                  {en
                    ? "Placement: top of the Launchpad feed (and higher in the product directory) with a “Boosted” label, for the hours you pick. Exposure: we don't have historical exposure/click stats to promise a number; actual views depend on traffic. Points are deducted when the boost starts and aren't refunded."
                    : "展示位置：发射台时间流最前、并在产品库排序靠前，带「助推」标识，时长按所选小时数计算。预计曝光：站内暂无历史曝光 / 点击数据，因此不承诺具体曝光量，实际效果取决于页面流量；积分在开始助推时扣除，开始后不退。"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBoostOpen(false)}
                aria-label={en ? "Close" : "关闭"}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {boostState === "loading" && (
              <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {en ? "Loading…" : "加载中…"}
              </div>
            )}

            {boostState === "guest" && (
              <div className="py-8 text-center">
                <p className="text-[13px] text-muted-foreground">
                  {en ? "Sign in to boost your product with points." : "登录后可以用积分为自己的产品助推。"}
                </p>
                <a href={p("/login/?next=/world/", locale)} className="btn btn-accent mt-4">
                  {en ? "Sign in" : "去登录"}
                </a>
              </div>
            )}

            {boostState === "error" && (
              <div className="py-8 text-center">
                <p className="text-[13px] text-muted-foreground">{en ? "Could not load your products." : "没能读取你的产品列表。"}</p>
                <button type="button" onClick={() => void openBoost(boostSlug)} className="btn btn-outline mt-3 btn-sm">
                  {en ? "Retry" : "重试"}
                </button>
              </div>
            )}

            {boostState === "ready" && boostData && (
              <>
                <div className="mt-4 flex items-center justify-between rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px]">
                  <span className="text-muted-foreground">{en ? "My points" : "我的积分"}</span>
                  <span className="inline-flex items-center gap-2">
                    <strong className="font-display text-[15px] tabular-nums text-foreground">{balance.toLocaleString("en-US")}</strong>
                    <button
                      type="button"
                      onClick={() => openTopUp({ reason: en ? "Launchpad boost" : "发射台助推", locale })}
                      className="text-[11px] font-medium text-accent hover:underline"
                    >
                      {en ? "Top up" : "充值"}
                    </button>
                  </span>
                </div>

                {boostData.products.length === 0 ? (
                  <div className="py-9 text-center">
                    <p className="text-[13px] text-muted-foreground">
                      {en ? "No indie product under your account yet." : "你名下还没有可助推的独立产品。"}
                    </p>
                    <a href={p("/submit/", locale)} className="btn btn-accent mt-4">
                      {en ? "Submit a product" : "去提交产品"}
                    </a>
                  </div>
                ) : (
                  <>
                    <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      {en ? "Pick a product" : "选择产品"}
                    </p>
                    <div className="mt-2 max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
                      {boostData.products.map((prod) => {
                        const on = boostSlug === prod.slug;
                        const live = boostData.boosts.find((b) => b.slug === prod.slug && b.live);
                        return (
                          <button
                            key={prod.slug}
                            type="button"
                            onClick={() => setBoostSlug(prod.slug)}
                            className={`flex w-full items-center gap-2.5 rounded-[10px] border px-2.5 py-2 text-left transition-colors ${
                              on ? "border-accent/60 bg-accent/5" : "border-border hover:bg-secondary/40"
                            } disabled:opacity-60`}
                          >
                            <ListingIcon icon={prod.icon} name={prod.name} size="h-8 w-8 text-[12px]" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12.5px] font-semibold text-foreground">{prod.name}</span>
                              {live && (
                                <span className="block text-[10.5px] text-accent">
                                  {en ? "Boost live until " : "助推中，至 "}
                                  {new Date(live.endAt).toLocaleString(en ? "en-US" : "zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                                  {en ? " · pick to renew" : " · 可选它续费"}
                                </span>
                              )}
                            </span>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                on ? "border-accent bg-accent" : "border-border"
                              }`}
                              aria-hidden="true"
                            >
                              {on && <span className="h-1.5 w-1.5 rounded-full bg-card" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      {en ? "Boost duration" : "助推时长"}
                    </p>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {options.map((opt) => {
                        const on = boostHours === opt.hours;
                        const cardOn = useBoostCard && hasBoostCard && opt.hours === 24;
                        return (
                          <button
                            key={opt.hours}
                            type="button"
                            onClick={() => {
                              setBoostHours(opt.hours);
                              setUseBoostCard(hasBoostCard && opt.hours === 24);
                            }}
                            className={`rounded-[14px] border px-3 py-2.5 text-left transition-colors ${
                              on ? "border-accent/60 bg-accent/5" : "border-border hover:bg-secondary/40"
                            } ${cardOn ? "ring-1 ring-accent/40" : ""}`}
                          >
                            <span className="block font-display text-[15px] font-extrabold text-foreground">
                              {opt.hours}
                              <span className="ml-0.5 text-[11px] font-medium text-muted-foreground">{en ? "h" : " 小时"}</span>
                            </span>
                            <span className="mt-0.5 inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
                              {opt.hours === 24 && hasBoostCard ? (
                                <>
                                  <Sparkles className="h-3 w-3 text-accent" aria-hidden="true" />
                                  {en ? "Boost card / 600 pts" : "助推卡 / 600 积分"}
                                </>
                              ) : (
                                <>
                                  <Coins className="h-3 w-3 text-accent" aria-hidden="true" />
                                  {opt.price} {en ? "pts" : "积分"}
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {hasBoostCard && boostHours === 24 && (
                      <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-[10px] border border-accent/40 bg-accent/[0.05] px-3 py-2 text-[12px]">
                        <input
                          type="checkbox"
                          checked={useBoostCard}
                          onChange={(e) => setUseBoostCard(e.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                        />
                        <span className="min-w-0">
                          <span className="block font-semibold text-foreground">
                            {en ? `Use a 24h boost card (you have ${boostCards.length})` : `使用助推 24 小时卡（你有 ${boostCards.length} 张）`}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            {en ? "24h boost with no points deducted." : "直接抵扣 24 小时助推，不扣积分。"} · <a className="text-accent hover:underline" href="/wallet/#benefits">{en ? "My benefits" : "我的权益"}</a>
                          </span>
                        </span>
                      </label>
                    )}

                    {pickedOpt && !enough && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/30 bg-warning/10 px-3 py-2 text-[11.5px] text-warning">
                        <span>
                          {en
                            ? `Need ${pickedOpt.price - balance} more points (balance ${balance.toLocaleString("en-US")}).`
                            : `还差 ${pickedOpt.price - balance} 积分（当前 ${balance.toLocaleString("en-US")}）。`}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            openTopUp({
                              need: pickedOpt.price,
                              have: balance,
                              reason: en ? "Launchpad boost" : "发射台助推",
                              locale,
                            })
                          }
                          className="shrink-0 rounded-full border border-warning/50 px-2.5 py-1 text-[11px] font-medium text-warning hover:bg-warning/10"
                        >
                          {en ? "Top up" : "充值积分"}
                        </button>
                      </div>
                    )}

                    {boostMsg && (
                      <p
                        className={`mt-3 rounded-[10px] px-3 py-2 text-[11.5px] ${
                          boostMsg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"
                        }`}
                      >
                        {boostMsg.text}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() => void submitBoost()}
                      disabled={!boostSlug || boostBusy || !pickedOpt || !enough}
                      className="btn btn-accent mt-4 btn-lg w-full gap-1.5 text-[13px] disabled:opacity-50"
                    >
                      {boostBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Flame className="h-4 w-4" aria-hidden="true" />}
                      {useBoostCard && hasBoostCard
                        ? en
                          ? `Renew 24h with card · free`
                          : "使用助推卡 · 续费 24 小时免积分"
                        : pickedOpt
                          ? pickedLive
                            ? en
                              ? `Renew ${pickedOpt.hours}h · ${pickedOpt.price} points`
                              : `续费 ${pickedOpt.hours} 小时 · 扣 ${pickedOpt.price} 积分`
                            : en
                              ? `Boost ${pickedOpt.hours}h · ${pickedOpt.price} points`
                              : `助推 ${pickedOpt.hours} 小时 · 扣 ${pickedOpt.price} 积分`
                          : en
                            ? "Boost"
                            : "助推"}
                    </button>
                    <p className="mt-2 text-center text-[10.5px] text-muted-foreground">
                      {en
                        ? "Renewing while boosted extends the current end time. Points are not refunded."
                        : "助推中续费会顺延到期时间；助推开始后积分不退。"}
                    </p>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 奖励 · 幸运开卡（/rewards/）
 *
 * 三档卡片（普通 20 / 银色 50 / 金色 100 积分），每天前 3 次普通卡免费。
 * 三档奖池各不相同：普通最高 200、银色最高 300、金色最高 800 积分。
 * 奖品档位：10/20/30/40/50/60/70/80/90，100 起 150/200/250/300/350/400/500/600/800。
 * 选一张牌翻开：3D 翻牌 + 洗牌动画；结果与积分全部以 Worker 返回为准，
 * 前端不本地算奖也不乐观扣分。
 */

import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  CircleAlert,
  Clock,
  Coins,
  Crown,
  Gift,
  RefreshCw,
  Sparkles,
  Star,
  Trophy,
  Wallet,
} from "lucide-react";
import { p } from "@/lib/paths";
import { cx } from "@/lib/utils";
import { openTopUp } from "@/lib/topup";
import { MarketError } from "@/lib/launchpad";
import {
  TIER_LABELS,
  fetchRewards,
  openReward,
  type RewardDraw,
  type RewardTier,
  type RewardTierKey,
  type RewardsState,
} from "@/lib/rewards";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

const TIER_ORDER: RewardTierKey[] = ["normal", "silver", "gold"];

const TIER_META: Record<
  RewardTierKey,
  {
    zh: string;
    en: string;
    sub: { zh: string; en: string };
    icon: typeof Gift;
  }
> = {
  normal: {
    zh: "普通卡",
    en: "Standard",
    sub: { zh: "最高 800 积分", en: "Up to 800 pts" },
    icon: Gift,
  },
  silver: {
    zh: "银色卡",
    en: "Silver",
    sub: { zh: "更容易出权益卡", en: "Better card odds" },
    icon: Star,
  },
  gold: {
    zh: "金色卡",
    en: "Gold",
    sub: { zh: "高值权益卡概率最高", en: "Best benefit cards" },
    icon: Crown,
  },
};

function timeText(iso: string, en: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 中奖时的彩纸屑：只用 CSS 变量做位移与旋转，不引第三方库 */
const CONFETTI = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2;
  const dist = 70 + ((i * 37) % 60);
  return {
    tx: Math.cos(angle) * dist,
    ty: Math.sin(angle) * dist - 20,
    rot: (i % 2 ? 1 : -1) * (180 + i * 21),
    delay: (i % 6) * 24,
    color: ["#f59e0b", "#fb923c", "#facc15", "#38bdf8", "#a78bfa", "#f472b6"][i % 6],
  };
});


/** 各档位可能掉落的权益卡 key（与 worker 的 REWARD_TIER_ITEMS 保持一致） */
const TIER_ITEMS: Record<RewardTierKey, string[]> = {
  normal: ["arena", "ai10", "launch"],
  silver: ["arena", "launch", "ai10", "boost24", "bounty", "ad7", "event"],
  gold: ["arena", "launch", "ai10", "boost24", "bounty", "ad7", "event"],
};
const ALL_ITEM_KEYS = ["arena", "launch", "ai10", "boost24", "bounty", "ad7", "event"];
function itemsForTier(tier: RewardTierKey): [string][] {
  return (TIER_ITEMS[tier] || []).map((k) => [k] as [string]);
}

export default function RewardCards({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const loginHref = p(`/login/?next=${encodeURIComponent("/rewards/")}`, locale);

  const [state, setState] = useState<RewardsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [tier, setTier] = useState<RewardTierKey>("normal");
  const [roundKey, setRoundKey] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<RewardDraw | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchRewards()
      .then((data) => {
        if (!alive) return;
        setState(data);
      })
      .catch(() => {
        if (alive) setError(en ? "Could not load rewards. Please retry." : "读取奖励信息失败，请稍后重试。");
      })
      .finally(() => {
        if (!alive) return;
        setLoading(false);
        setRoundKey((k) => k + 1);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tierDef: RewardTier | undefined = useMemo(
    () => state?.tiers.find((t) => t.key === tier),
    [state, tier],
  );
  const cost = tierDef?.price ?? (tier === "gold" ? 200 : tier === "silver" ? 100 : 50);
  const tierMax = useMemo(() => {
    const list = tierDef?.prizes ?? [];
    return list.reduce((max, row) => Math.max(max, row.points), 0) || 800;
  }, [tierDef, tier]);
  const freeLeft = state?.daily.freeLeft ?? 0;
  const itemLabel = (key: string) => {
    const def = state?.items?.find((it) => it.key === key);
    return { zh: def?.name || key, en: def?.nameEn || key };
  };
  const nextIsFree = tier === "normal" && freeLeft > 0;

  const resetRound = () => {
    setResult(null);
    setPicked(null);
    setError(null);
    setRoundKey((k) => k + 1);
  };

  const pickTier = (next: RewardTierKey) => {
    if (busy || next === tier) return;
    setTier(next);
    resetRound();
  };

  const pickCard = async (index: number) => {
    if (busy || result) return;
    if (!state?.loggedIn) {
      window.location.href = loginHref;
      return;
    }
    setError(null);
    setPicked(index);
    setBusy(true);
    try {
      const res = await openReward(tier);
      setResult(res.draw);
      setState((prev) =>
        prev
          ? { ...prev, balance: res.balance, daily: res.daily, feed: res.feed }
          : prev,
      );
    } catch (e) {
      setPicked(null);
      if (e instanceof MarketError) {
        if (e.status === 401) {
          window.location.href = loginHref;
          return;
        }
        if (e.status === 402) {
          openTopUp({
            need: Number(e.data.need) || cost,
            have: Number(e.data.balance) || state.balance,
            reason: en ? "Lucky card" : "幸运开卡",
            locale,
          });
        }
        setError(e.message);
      } else {
        setError(en ? "Network error. Please try again." : "网络不稳定，请稍后再试。");
      }
    } finally {
      setBusy(false);
    }
  };

  const revealed = !!result && picked !== null;
  const boardTier = result?.tier ?? tier;

  if (loading) {
    return (
      <div className="reward-panel flex min-h-[420px] items-center justify-center">
        <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 顶部状态条：每日免费次数 / 余额 */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/[0.07] px-3 text-[12px] font-medium text-accent">
          <Gift className="h-3.5 w-3.5" aria-hidden="true" />
          {en
            ? `Free today ${Math.max(0, 3 - freeLeft)}/3`
            : `今日免费 ${Math.max(0, 3 - freeLeft)}/3`}
        </span>
        {state?.loggedIn ? (
          <>
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[12px] text-muted-foreground">
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              {en ? "Balance" : "我的余额"}
              <b className="tabular-nums text-foreground">{state.balance}</b>
              {en ? "pts" : "积分"}
            </span>
          </>
        ) : (
          <a href={loginHref} className="inline-flex h-8 items-center gap-1 rounded-full bg-accent px-3.5 text-[12px] font-semibold text-accent-foreground">
            {en ? "Log in to play" : "登录后开卡"}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        )}
      </div>

      {/* ============ 主玩法区 ============ */}
      <div className="space-y-5">
        <section className="reward-panel overflow-hidden">
          {/* 档位选择 */}
          <div className="grid grid-cols-3 gap-2 border-b border-border px-3 py-3 sm:gap-3 sm:px-4">
            {TIER_ORDER.map((key) => {
              const meta = TIER_META[key];
              const def = state?.tiers.find((t) => t.key === key);
              const price = def?.price ?? (key === "gold" ? 100 : key === "silver" ? 50 : 20);
              const active = tier === key;
              const isFreeNow = key === "normal" && freeLeft > 0;
              const Icon = meta.icon;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => pickTier(key)}
                  disabled={busy}
                  aria-pressed={active}
                  className={cx(
                    "rc-tier group relative flex flex-col items-start gap-1 rounded-[12px] border px-2.5 py-2.5 text-left transition-all disabled:opacity-60 sm:px-3.5 sm:py-3",
                    `rc-tier--${key}`,
                    active
                      ? "border-accent/70 shadow-[0_10px_28px_-18px_rgb(0_0_0/0.45)] ring-2 ring-accent/20"
                      : "border-border hover:border-accent/40",
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-1">
                    <span className={cx("flex items-center gap-1 text-[12px] font-bold sm:text-[13px]", active ? "text-foreground" : "text-foreground/80")}>
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {en ? meta.en : meta.zh}
                    </span>
                    {active && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                    )}
                  </span>
                  <span className="text-[11px] leading-4 text-muted-foreground">
                    {isFreeNow
                      ? en
                        ? `Free · ${freeLeft} left today`
                        : `今日免费 · 剩 ${freeLeft} 次`
                      : en
                        ? `${price} pts / draw`
                        : `${price} 积分 / 次`}
                  </span>
                  <span className="hidden text-[10.5px] leading-4 text-muted-foreground/75 sm:block">
                    {key === "gold" && state?.loggedIn && typeof state.daily.goldDry === "number"
                      ? en
                        ? `Next card in ${Math.max(1, (state.daily.goldPity ?? 10) - state.daily.goldDry)} draw${Math.max(1, (state.daily.goldPity ?? 10) - state.daily.goldDry) === 1 ? "" : "s"} (pity)`
                        : `再抽 ${Math.max(1, (state.daily.goldPity ?? 10) - state.daily.goldDry)} 次必出卡（保底）`
                      : en ? meta.sub.en : meta.sub.zh}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 三张卡片 */}
          <div className="relative px-3 pb-2 pt-6 sm:px-6 sm:pt-8">
            <div className={cx("rc-board", `rc-board--${boardTier}`)}>
              {[0, 1, 2].map((i) => {
                const chosen = picked === i;
                const faceUp = chosen && revealed && !!result;
                return (
                  <button
                    key={`${roundKey}-${i}`}
                    type="button"
                    className={cx(
                      "rc-slot",
                      `rc-slot--${i}`,
                      chosen && "is-chosen",
                      revealed && !chosen && "is-dim",
                      busy && chosen && "is-pending",
                    )}
                    style={{ animationDelay: `${i * 90}ms` }}
                    onClick={() => pickCard(i)}
                    disabled={busy || !!result}
                    aria-label={
                      en ? `Reveal card ${i + 1}` : `翻开第 ${i + 1} 张卡`
                    }
                  >
                    <div className="rc-scene">
                      <div
                        className={cx(
                          "rc-card",
                          `rc-card--${boardTier}`,
                          faceUp && "is-flipped",
                        )}
                      >
                        {/* 背面 */}
                        <div className="rc-face rc-back">
                          <span className="rc-back-brand">SOLHUB</span>
                          <span className="rc-back-emblem">
                            {boardTier === "gold" ? (
                              <Crown aria-hidden="true" />
                            ) : boardTier === "silver" ? (
                              <Star aria-hidden="true" />
                            ) : (
                              <Gift aria-hidden="true" />
                            )}
                          </span>
                          <span className="rc-back-label">
                            {en ? TIER_META[boardTier].en : TIER_META[boardTier].zh}
                          </span>
                          <span className="rc-back-hint">{en ? "Tap to flip" : "点击翻开"}</span>
                        </div>

                        {/* 正面：只有被翻开的牌才有内容 */}
                        <div className="rc-face rc-front">
                          {faceUp && result ? (
                            <div className={cx("rc-front-inner", result.prize === 0 && "is-empty")}>
                              {result.prize > 0 || result.item ? (
                                <>
                                  {result.prize >= 100 && (
                                    <span className="rc-confetti" aria-hidden="true">
                                      {CONFETTI.map((c, n) => (
                                        <i
                                          key={n}
                                          style={
                                            {
                                              "--tx": `${c.tx}px`,
                                              "--ty": `${c.ty}px`,
                                              "--rot": `${c.rot}deg`,
                                              "--delay": `${c.delay}ms`,
                                              background: c.color,
                                            } as React.CSSProperties
                                          }
                                        />
                                      ))}
                                    </span>
                                  )}
                                  <span className="rc-front-icon">
                                    {result.prize >= cost * 2 ? (
                                      <Trophy aria-hidden="true" />
                                    ) : (
                                      <Coins aria-hidden="true" />
                                    )}
                                  </span>
                                  <span className="rc-front-label">{en ? "You won" : "恭喜开出"}</span>
                                  {result.item ? (
                                    <span className="rc-front-prize">
                                      {itemLabel(result.item).en ? (en ? itemLabel(result.item).en : itemLabel(result.item).zh) : result.item}
                                    </span>
                                  ) : (
                                    <span className="rc-front-prize">
                                      +{result.prize}
                                      <small>{en ? "pts" : "积分"}</small>
                                    </span>
                                  )}
                                  <span className="rc-front-tags">
                                    {result.free && (
                                      <em className="rc-tag rc-tag--free">{en ? "Free draw" : "免费开卡"}</em>
                                    )}
                                    {result.prize >= tierMax && (
                                      <em className="rc-tag rc-tag--top">{en ? "Top prize" : "最高奖"}</em>
                                    )}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <span className="rc-front-icon">
                                    <CircleAlert aria-hidden="true" />
                                  </span>
                                  <span className="rc-front-label">{en ? "Empty card" : "空卡"}</span>
                                  <span className="rc-front-empty-msg">
                                    {en ? "Better luck next draw" : "这次没中，下次再来"}
                                  </span>
                                </>
                              )}
                            </div>
                          ) : (
                            <span className="rc-front-placeholder" aria-hidden="true" />
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 状态 / 结果条 */}
            <div className="mt-6 sm:mt-7">
              {error && (
                <p className="mb-3 flex items-start gap-1.5 rounded-[10px] border border-destructive/30 bg-destructive/[0.06] px-3 py-2 text-[12.5px] leading-5 text-destructive">
                  <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {error}
                </p>
              )}

              {!revealed && (
                <div className="flex flex-col items-center gap-1.5 text-center">
                  <p className="text-[13px] font-medium text-foreground">
                    {busy
                      ? en
                        ? "Flipping…"
                        : "正在翻开…"
                      : nextIsFree
                        ? en
                          ? `Pick any card — this draw is free (${freeLeft} free left today)`
                          : `选一张卡翻开 · 本次免费（今日还剩 ${freeLeft} 次）`
                        : en
                          ? `Pick any card to reveal (${cost} pts per draw)`
                          : `选一张卡翻开（每次 ${cost} 积分）`}
                  </p>
                  <p className="text-[11.5px] text-muted-foreground">
                    {en
                      ? "Every card is shuffled — the prize is decided when you flip."
                      : "每轮三张牌都会重新洗牌，翻开即出结果。"}
                  </p>
                </div>
              )}

              {revealed && result && (
                <div
                  className={cx(
                    "rc-result",
                    result.prize > 0 || result.item ? `rc-result--win rc-result--${result.tier}` : "rc-result--empty",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="rc-result-title">
                      {result.item
                        ? en
                          ? `Won ${itemLabel(result.item).en} — in "My rewards"`
                          : `抽中权益卡：${itemLabel(result.item).zh}，已放入「我的奖励」`
                        : result.prize > 0
                          ? en
                            ? `+${result.prize} pts added to your wallet`
                            : `+${result.prize} 积分已存入钱包`
                          : en
                            ? "Empty card this time"
                            : "这次是空卡"}
                    </p>
                    <p className="rc-result-sub">
                      {result.free
                        ? en
                          ? "Free draw · no points deducted"
                          : "免费开卡 · 未扣积分"
                        : result.prize > 0
                          ? en
                            ? `Spent ${result.cost} pts · net +${result.prize - result.cost}`
                            : `已扣 ${result.cost} 积分 · 净变化 +${result.prize - result.cost}`
                          : en
                            ? `Spent ${result.cost} pts`
                            : `已扣 ${result.cost} 积分`}
                      {" · "}
                      {en ? "Balance" : "余额"} {state?.balance ?? 0}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={resetRound}
                    className="rc-next-btn"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {tier === "normal" && freeLeft > 0
                      ? en
                        ? `Draw again · free (${freeLeft} left)`
                        : `再来一次 · 免费（剩 ${freeLeft} 次）`
                      : en
                        ? `Draw again · ${cost} pts`
                        : `再来一次 · ${cost} 积分`}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

          {/* ============ 玩法规则（整宽，放在抽奖下方） ============ */}
          <section className="reward-panel p-4 sm:p-5">
            <h2 className="flex items-center gap-1.5 text-[13px] font-bold text-foreground">
              <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              {en ? "How it works" : "玩法规则"}
            </h2>
            <ul className="mt-2.5 grid gap-1.5 text-[12px] leading-5 text-muted-foreground sm:grid-cols-2 sm:gap-x-6">
              {(en
                ? [
                    "Pick a tier, then flip one of the three cards to win points immediately.",
                    "The first 3 Standard draws each day are free; after that: Standard 20, Silver 50, Gold 100 pts per flip.",
                    "Each tier has its own pool — Standard up to 800, Silver up to 800, Gold up to 800 pts. Prizes are 10 / 20 / 30 … 90, then 100 / 150 / 200 … up to 800. Every card wins at least 10 pts — no empty cards. All three tiers can drop benefit cards (about 4% / 10% / 20%); Gold has the best odds for valuable ones like the 7-day sponsor slot, event pass and 24h boost.",
                    "Gold pity: 10 Gold flips without a benefit card guarantees one on the 10th. Silver pity: 8 Silver flips without a card guarantees one on the 8th.",
                    "Points are credited or deducted instantly. Paid draws are not refunded.",
                  ]
                : [
                    "选一个档位，翻开三张牌中的任意一张，积分立刻进钱包。",
                    "每天前 3 次普通卡免费；之后普通卡 20、银色卡 50、金色卡 100 积分 / 次。",
                    "三档最高都是 800 积分，奖值为 10 / 20 / 30 … 90，100 起按 150 / 200 / 250 … 300 … 800；每张牌至少 10 积分，没有空卡。三档都能抽到权益卡（普通卡约 4%、银色卡约 10%、金色卡约 20%），金色卡更容易抽到赞助 7 天投放卡、活动发布卡、助推 24 小时卡等高价值权益卡。",
                    "金色卡 10 抽保底：连续 10 次金色卡没出权益卡，第 10 抽必出金色卡池里的权益卡；银色卡 8 抽保底（若未出卡，第 8 张给权益卡）。",
                    "开卡即扣积分或奖励积分，付费开卡后不支持退回。",
                  ]
              ).map((line, i) => (
                <li key={i} className="flex gap-1.5">
                  <span className="mt-[3px] h-1 w-1 shrink-0 rounded-full bg-accent/70" aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* ============ 奖励展示（整宽，放在规则下方）：当前档位的积分奖池 + 权益卡奖池 ============ */}
          <section className="reward-panel p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[13px] font-bold text-foreground">
                {en ? `${TIER_META[tier].en} rewards` : `${TIER_META[tier].zh}奖励`}
              </h2>
              <span className="text-[11px] text-muted-foreground">
                {en
                  ? `Costs ${cost} pts per flip (free while daily quota lasts)`
                  : `每次 ${cost} 积分（每日免费次数内不扣）`}
              </span>
            </div>

            <p className="mt-3 text-[11.5px] font-semibold text-muted-foreground">
              {en ? "Points prizes" : "积分奖励"}
            </p>
            <div className="mt-1.5 flex items-center gap-3 rounded-[10px] border border-border bg-card px-3 py-2">
              <span className="font-display text-[15px] font-extrabold tabular-nums text-foreground">10 – 800</span>
              <span className="text-[11.5px] text-muted-foreground">
                {en ? "points per card · at least 10 pts every time, no empty cards" : "积分 / 张 · 每张至少 10 积分，没有空卡"}
              </span>
            </div>

            <p className="mt-3.5 text-[11.5px] font-semibold text-muted-foreground">
              {en ? "Benefit cards" : "权益卡奖励"}
            </p>
            {(() => {
              const tierSet = new Set(itemsForTier(tier).map(([k]) => k));
              const allItems = state?.items?.length
                ? state.items
                : ALL_ITEM_KEYS.map((key) => ({ key, name: key, nameEn: key, desc: "", descEn: "", cost: 0 }));
              return (
                <div className="mt-1.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {allItems.map((it) => {
                    const inTier = tierSet.has(it.key);
                    return (
                      <div
                        key={it.key}
                        className={cx(
                          "flex items-start gap-2 rounded-[10px] border px-3 py-2",
                          inTier ? "border-accent/30 bg-accent/[0.04]" : "border-border bg-secondary/20 opacity-60",
                        )}
                      >
                        <Gift
                          className={cx("mt-0.5 h-3.5 w-3.5 shrink-0", inTier ? "text-accent" : "text-muted-foreground")}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-1.5 text-[12px] font-bold text-foreground">
                            {en ? it.nameEn : it.name}
                            {it.cost > 0 && (
                              <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                {en ? `worth ${it.cost} pts` : `价值 ${it.cost} 积分`}
                              </span>
                            )}
                            {!inTier && (
                              <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                {en ? "higher tiers" : "更高档可出"}
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                            {en ? it.descEn || it.desc : it.desc}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </section>

          {/* ============ 我的今日记录 / 最近开出（同一排） ============ */}
          <div className="grid gap-4 md:grid-cols-2">
            {state?.loggedIn && state.daily.history.length > 0 && (
              <section className="reward-panel p-4">
                <h2 className="flex items-center gap-1.5 text-[13px] font-bold text-foreground">
                  <Clock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  {en ? "My draws today" : "我的今日记录"}
                </h2>
                <ul className="mt-2 divide-y divide-border/70">
                  {state.daily.history.slice(0, 8).map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-2 py-1.5 text-[12px]">
                      <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                        <span className="truncate">
                          {en ? TIER_LABELS[h.tier].en : TIER_LABELS[h.tier].zh}
                          {h.free ? (en ? " · free" : " · 免费") : ` · −${h.cost}`}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span
                          className={cx(
                            "font-semibold tabular-nums",
                            h.prize > 0 || h.item ? "text-accent" : "text-muted-foreground",
                          )}
                        >
                          {h.item ? (en ? itemLabel(h.item).en : itemLabel(h.item).zh) : h.prize > 0 ? `+${h.prize}` : en ? "Empty" : "空"}
                        </span>
                        <span className="w-9 text-right text-[10.5px] tabular-nums text-muted-foreground/70">
                          {timeText(h.at, en)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="reward-panel p-4">
              <h2 className="text-[13px] font-bold text-foreground">
                {en ? "Recent wins" : "最近开出"}
              </h2>
              {state?.feed && state.feed.length > 0 ? (
                <ul className="mt-2 space-y-1.5">
                  {state.feed.slice(0, 8).map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="min-w-0 truncate text-muted-foreground">
                        @{f.handle || (en ? "builder" : "开发者")}
                        <span className="ml-1.5 text-muted-foreground/60">
                          {en ? TIER_LABELS[f.tier].en : TIER_LABELS[f.tier].zh}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-accent">
                        {f.itemName ? f.itemName : `+${f.prize}`}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-[11.5px] leading-5 text-muted-foreground">
                  {en ? "No wins recorded yet — be the first." : "还没有中奖记录，来开出第一条。"}
                </p>
              )}
            </section>
          </div>
      </div>
    </div>
  );
}

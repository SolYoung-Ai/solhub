/**
 * 奖励 · 我的奖励（权益卡背包 + 上架到市场）
 *
 * 和 RewardCards 共用 /rewards 接口返回的 items / inventory：
 * - 展示我抽到 / 买到的权益卡（未使用 / 出售中 / 已使用）
 * - 未使用的卡可「到市场出售」：填价格后调用 /rewards/market/list 上架
 * - 出售中的卡可「下架」：找到我的对应挂牌调用 /rewards/market/unlist 退回背包
 */
import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Loader2, RefreshCw, Sparkles, Tag } from "lucide-react";
import { p } from "@/lib/paths";
import { cx } from "@/lib/utils";
import { MarketError } from "@/lib/launchpad";
import {
  fetchMarket,
  fetchRewards,
  listCardForSale,
  unlistMarket,
  type MarketListing,
  type RewardCard,
  type RewardItemDef,
} from "@/lib/rewards";
import { request } from "@/lib/net";
import { base } from "@/lib/api-base";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

function timeText(iso: string, en: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export default function MyRewards({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const loginHref = p(`/login/?next=${encodeURIComponent("/rewards/")}`, locale);

  const [loading, setLoading] = useState(true);
  const [loggedIn, setLoggedIn] = useState(false);
  const [cards, setCards] = useState<RewardCard[]>([]);
  const [items, setItems] = useState<RewardItemDef[]>([]);
  const [market, setMarket] = useState<MarketListing[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sellingId, setSellingId] = useState<string | null>(null);
  const [price, setPrice] = useState("0");

  const load = async () => {
    try {
      const d = await fetchRewards();
      setLoggedIn(d.loggedIn);
      setCards(d.inventory?.cards || []);
      setItems(d.items || []);
      if (d.loggedIn) {
        const m = await fetchMarket().catch(() => null);
        setMarket(Array.isArray(m?.mine) ? m!.mine! : []);
      } else {
        setMarket([]);
      }
    } catch {
      setError(en ? "Could not load your rewards." : "读取我的奖励失败。");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void (async () => {
      try {
        const d = await fetchRewards();
        if (!alive) return;
        setLoggedIn(d.loggedIn);
        setCards(d.inventory?.cards || []);
        setItems(d.items || []);
        if (d.loggedIn) {
          const m = await fetchMarket().catch(() => null);
          if (!alive) return;
          setMarket(Array.isArray(m?.mine) ? m!.mine! : []);
        }
      } catch {
        if (alive) setError(en ? "Could not load your rewards." : "读取我的奖励失败。");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const itemDef = (key: string) => items.find((it) => it.key === key);
  /** 权益卡在哪个功能页使用（点「使用」直接跳过去） */
  const useHref = (item: string): string => {
    switch (item) {
      case "arena": return p("/world/?tab=arena", locale);
      case "boost24": return p("/world/?boost=1", locale);
      case "bounty": return p("/world/?tab=bounty", locale);
      case "ad7": return p("/ads/", locale);
      case "launch": return p("/submit/", locale);
      case "event": return p("/events/create/", locale);
      default: return p("/rewards/", locale);
    }
  };
  const label = (key: string) => {
    const d = itemDef(key);
    return { zh: d?.name || key, en: d?.nameEn || key };
  };

  /* 某张卡对应的在售挂牌（用于下架） */
  const listingFor = useMemo(() => {
    const map = new Map<string, MarketListing>();
    for (const row of market) {
      if (row.status === "open" && row.isMine) map.set(row.item, row);
    }
    return map;
  }, [market]);

  const openSelling = cards.filter((c) => c.market === "selling");
  const available = cards.filter((c) => !c.used && c.market !== "selling");
  const usedCards = cards.filter((c) => c.used && c.market !== "selling");

  const startSell = (card: RewardCard) => {
    const d = itemDef(card.item);
    setSellingId(card.id);
    setPrice(String(Math.round((d?.cost || 200) * 0.6)));
    setError(null);
    setNotice(null);
  };

  const activateCard = async (card: RewardCard) => {
    setBusyId(card.id);
    setError(null);
    setNotice(null);
    try {
      const res = await request(
        `${base()}/rewards/activate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cardId: card.id }),
        },
        { retries: 0 },
      );
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; left?: number; error?: string };
      if (!res.ok || !j.ok) {
        setError(j.error || (en ? "Could not activate this card." : "启用失败，请稍后重试。"));
        return;
      }
      setNotice(
        en
          ? `Activated — ${j.left} AI chats available now.`
          : `已启用，当前共有 ${j.left} 次 AI 对话可用。`,
      );
      await load();
    } catch {
      setError(en ? "Could not activate this card." : "启用失败，请稍后重试。");
    } finally {
      setBusyId(null);
    }
  };

  const submitSell = async (card: RewardCard) => {
    const value = Math.floor(Number(price));
    if (!Number.isFinite(value) || value < 10 || value > 3000) {
      setError(en ? "Price must be 10–3000 pts." : "价格需为 10–3000 的整数积分。");
      return;
    }
    setBusyId(card.id);
    setError(null);
    try {
      await listCardForSale(card.id, value);
      setNotice(
        en
          ? `${label(card.item).en} is now for sale at ${value} pts.`
          : `已上架：${label(card.item).zh}，售价 ${value} 积分。`,
      );
      setSellingId(null);
      await load();
    } catch (e) {
      setError(e instanceof MarketError ? e.message : en ? "Could not list this card." : "上架失败，请稍后重试。");
    } finally {
      setBusyId(null);
    }
  };

  const cancelSell = async (card: RewardCard) => {
    const row = listingFor.get(card.item);
    if (!row) {
      setError(en ? "Could not find the listing to unlist." : "没找到对应的挂牌。");
      return;
    }
    setBusyId(card.id);
    setError(null);
    try {
      await unlistMarket(row.id);
      setNotice(en ? "Unlisted — the card is back in your rewards." : "已下架，卡已退回「我的奖励」。");
      await load();
    } catch (e) {
      setError(e instanceof MarketError ? e.message : en ? "Could not unlist." : "下架失败。");
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="reward-panel flex min-h-[240px] items-center justify-center">
        <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="reward-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-[14px] font-bold text-foreground">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            {en ? "My rewards" : "我的奖励"}
          </h2>
          <span className="text-[11.5px] text-muted-foreground">
            {en
              ? `${available.length} available · ${openSelling.length} on sale · ${usedCards.length} used`
              : `可用 ${available.length} 张 · 出售中 ${openSelling.length} 张 · 已用 ${usedCards.length} 张`}
          </span>
        </div>

        {!loggedIn ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-border bg-secondary/30 px-4 py-3">
            <p className="text-[12.5px] text-muted-foreground">
              {en
                ? "Sign in to see the benefit cards you won and sell them on the market."
                : "登录后查看你抽到或买到的权益卡；未使用的卡可以上架到市场出售。"}
            </p>
            <a href={loginHref} className="btn btn-accent !h-8 px-3 text-xs">
              {en ? "Sign in" : "去登录"}
            </a>
          </div>
        ) : cards.length === 0 ? (
          <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
            {en
              ? "No benefit cards yet. Silver and Gold draws can drop Arena passes, 24h boosts, sponsor slots and more."
              : "还没有权益卡。普通卡、银色卡、金色卡都有机会抽到权益卡：擂台报名卡、发布卡、AI 对话 10 次卡、助推 24 小时卡、悬赏次卡、赞助 7 天投放卡、活动发布卡。"}
          </p>
        ) : (
          <div className="mt-3 space-y-5">
            {available.length > 0 && (
              <CardGroup title={en ? "Available" : "可使用的卡"} tone="accent">
                {available.map((c) => {
                  const d = itemDef(c.item);
                  const lb = label(c.item);
                  return (
                    <li key={c.id} className="rounded-[12px] border border-accent/30 bg-accent/[0.04] p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-bold text-foreground">
                            {en ? lb.en : lb.zh}
                            <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                              {d ? (en ? `worth ${d.cost} pts` : `价值 ${d.cost} 积分`) : ""}
                            </span>
                          </p>
                          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                            {en ? d?.descEn || d?.desc || "" : d?.desc || ""}
                          </p>
                          <p className="mt-0.5 text-[10.5px] text-muted-foreground/70">
                            {en ? "Got it" : "获得"} {timeText(c.at, en)}
                          </p>
                        </div>
                        {sellingId === c.id ? (
                          <div className="flex shrink-0 flex-col items-end gap-1.5">
                            <input
                              type="number"
                              min={10}
                              max={3000}
                              value={price}
                              onChange={(e) => setPrice(e.target.value)}
                              className="h-8 w-24 rounded-[8px] border border-border bg-card px-2 text-right text-[12px] tabular-nums text-foreground outline-none focus:border-accent/60"
                              aria-label={en ? "Price in points" : "出售价格（积分）"}
                            />
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => void submitSell(c)}
                                disabled={busyId === c.id}
                                className="btn btn-accent !h-7 px-2.5 text-[11px]"
                              >
                                {busyId === c.id ? <Loader2 className="h-3 w-3 animate-spin" /> : en ? "List" : "上架"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setSellingId(null)}
                                className="btn btn-outline !h-7 px-2 text-[11px]"
                              >
                                {en ? "Cancel" : "取消"}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            {c.item === "ai10" ? (
                              <button
                                type="button"
                                onClick={() => void activateCard(c)}
                                disabled={busyId === c.id}
                                className="btn btn-accent !h-8 px-2.5 text-[11.5px]"
                              >
                                {busyId === c.id ? <Loader2 className="h-3 w-3 animate-spin" /> : en ? "Use" : "使用"}
                              </button>
                            ) : (
                              <a
                                href={useHref(c.item)}
                                className="btn btn-accent !h-8 px-2.5 text-[11.5px]"
                              >
                                {en ? "Use" : "使用"}
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => startSell(c)}
                              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[9px] border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground/80 transition-colors hover:border-accent/50 hover:text-foreground"
                            >
                              <Tag className="h-3 w-3" aria-hidden="true" />
                              {en ? "Sell" : "出售"}
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </CardGroup>
            )}

            {openSelling.length > 0 && (
              <CardGroup title={en ? "On sale" : "出售中"}>
                {openSelling.map((c) => {
                  const lb = label(c.item);
                  return (
                    <li key={c.id} className="rounded-[12px] border border-border bg-secondary/30 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[12.5px] font-bold text-foreground">{en ? lb.en : lb.zh}</p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{c.note || ""}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void cancelSell(c)}
                          disabled={busyId === c.id}
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[9px] border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground/80 hover:border-accent/50"
                        >
                          {busyId === c.id ? <Loader2 className="h-3 w-3 animate-spin" /> : en ? "Unlist" : "下架"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </CardGroup>
            )}

            {usedCards.length > 0 && (
              <CardGroup title={en ? "Used" : "已使用"} muted>
                {usedCards.map((c) => {
                  const lb = label(c.item);
                  return (
                    <li key={c.id} className="rounded-[12px] border border-border bg-secondary/20 p-3 opacity-70">
                      <p className="text-[12.5px] font-bold text-foreground">{en ? lb.en : lb.zh}</p>
                      <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                        {en ? "Used" : "已使用"} · {timeText(c.usedAt || c.at, en)}
                        {c.note ? ` · ${c.note}` : ""}
                      </p>
                    </li>
                  );
                })}
              </CardGroup>
            )}
          </div>
        )}

        {notice && (
          <p className="mt-3 rounded-[10px] border border-success/30 bg-success/[0.06] px-3 py-2 text-[12px] leading-5 text-success">
            {notice}
          </p>
        )}
        {error && (
          <p className="mt-3 flex items-start gap-1.5 rounded-[10px] border border-destructive/30 bg-destructive/[0.06] px-3 py-2 text-[12px] leading-5 text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function CardGroup({
  title,
  tone,
  muted,
  children,
}: {
  title: string;
  tone?: "accent";
  muted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h3 className={cx("text-[11.5px] font-semibold", muted ? "text-muted-foreground" : tone === "accent" ? "text-accent" : "text-muted-foreground")}>
        {title}
      </h3>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">{children}</ul>
    </div>
  );
}

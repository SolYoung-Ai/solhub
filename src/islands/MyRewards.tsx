/**
 * 权益 · 我的权益卡背包
 *
 * 权益卡只能通过完成任务 / 官方活动获得，不可交易、不可折现：
 * - 展示未使用 / 已使用的权益卡（旧市场挂牌状态不再存在）
 * - 未使用的卡点「使用」跳到对应功能页直接抵扣（AI 对话 10 次卡先启用为剩余次数）
 */
import { useEffect, useState } from "react";
import { AlertCircle, ArrowRight, Gift, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { p } from "@/lib/paths";
import { cx } from "@/lib/utils";
import { MarketError } from "@/lib/launchpad";
import {
  activateReward,
  fetchRewards,
  type RewardCard,
  type RewardItemDef,
} from "@/lib/rewards";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

function timeText(iso: string, en: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export default function MyRewards({
  locale = "zh",
  onOpenTasks,
}: {
  locale?: Locale;
  onOpenTasks?: () => void;
}) {
  const en = usesEnglishCopy(locale);
  const loginHref = p(`/login/?next=${encodeURIComponent("/rewards/")}`, locale);

  const [loading, setLoading] = useState(true);
  const [loggedIn, setLoggedIn] = useState(false);
  const [cards, setCards] = useState<RewardCard[]>([]);
  const [items, setItems] = useState<RewardItemDef[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      const d = await fetchRewards();
      setLoggedIn(d.loggedIn);
      setCards(d.inventory?.cards || []);
      setItems(d.items || []);
    } catch {
      setError(en ? "Could not load your benefits." : "读取我的权益失败。");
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
      } catch {
        if (alive) setError(en ? "Could not load your benefits." : "读取我的权益失败。");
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
      case "ad7": return p("/sponsor/", locale);
      case "launch": return p("/submit/", locale);
      case "event": return p("/events/create/", locale);
      default: return p("/rewards/?tab=tasks", locale);
    }
  };
  const label = (key: string) => {
    const d = itemDef(key);
    return { zh: d?.name || key, en: d?.nameEn || key };
  };

  const available = cards.filter((c) => !c.used);
  const usedCards = cards.filter((c) => c.used);
  /** 同类型权益卡合并成一张展示（带 ×N 数量），不再每张卡平铺一行 */
  const groupByItem = (list: RewardCard[]) => {
    const map = new Map<string, RewardCard[]>();
    for (const c of list) {
      const key = c.item || "";
      const arr = map.get(key);
      if (arr) arr.push(c);
      else map.set(key, [c]);
    }
    return [...map.entries()].map(([item, group]) => ({ item, cards: group }));
  };

  const activateCard = async (card: RewardCard) => {
    setBusyId(card.id);
    setError(null);
    setNotice(null);
    try {
      const r = await activateReward(card.id);
      setNotice(
        en
          ? `Activated — ${r.left} AI chats available now.`
          : `已启用，当前共有 ${r.left} 次 AI 对话可用。`,
      );
      await load();
    } catch (e) {
      setError(
        e instanceof MarketError
          ? e.message
          : en
            ? "Could not activate this card."
            : "启用失败，请稍后重试。",
      );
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
      <div className="reward-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-[14px] font-bold text-foreground">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            {en ? "My benefits" : "我的权益"}
          </h2>
          <span className="text-[11.5px] text-muted-foreground">
            {en
              ? `${available.length} available · ${usedCards.length} used`
              : `可用 ${available.length} 张 · 已用 ${usedCards.length} 张`}
          </span>
        </div>

        {!loggedIn ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border bg-secondary/30 px-4 py-3">
            <p className="text-[12.5px] text-muted-foreground">
              {en
                ? "Sign in to see the benefit cards you earned from tasks and events."
                : "登录后查看你通过任务或活动获得的权益卡。"}
            </p>
            <a href={loginHref} className="btn btn-accent btn-sm">
              {en ? "Sign in" : "去登录"}
            </a>
          </div>
        ) : cards.length === 0 ? (
          <div className="mt-4 rounded-[14px] border border-dashed border-border bg-secondary/20 p-4">
            <p className="text-[12.5px] leading-[1.7] text-muted-foreground">
              {en
                ? "No benefit cards yet. Complete a task to claim one for free — e.g. fill in your profile for 10 AI chats, or publish 5 verified products for a 24h boost."
                : "还没有权益卡。去任务中心完成任务即可免费领取，比如完善资料领 AI 对话 10 次卡、发布 5 个产品领助推 24 小时卡。"}
            </p>
            <button
              type="button"
              onClick={() => {
                if (onOpenTasks) onOpenTasks();
                else window.location.href = p("/rewards/?tab=tasks", locale);
              }}
              className="btn btn-accent btn-sm mt-3"
            >
              {en ? "Go to Tasks" : "去任务中心"}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-5">
            {available.length > 0 && (
              <CardGroup title={en ? "Available" : "可使用的卡"} tone="accent">
                {groupByItem(available).map((g) => {
                  const c = g.cards[0];
                  const d = itemDef(g.item);
                  const lb = label(g.item);
                  const count = g.cards.length;
                  return (
                    <li key={g.item} className="rounded-[14px] border border-accent/30 bg-accent/[0.04] p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-bold text-foreground">
                            {en ? lb.en : lb.zh}
                            <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-bold leading-none text-accent">
                              ×{count}
                            </span>
                            <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                              {d ? (en ? `worth ${d.cost} pts` : `价值 ${d.cost} 积分`) : ""}
                            </span>
                          </p>
                          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                            {en ? d?.descEn || d?.desc || "" : d?.desc || ""}
                          </p>
                          <p className="mt-0.5 text-[10.5px] text-muted-foreground/70">
                            {count > 1
                              ? en
                                ? `Latest ${timeText(c.at, en)}`
                                : `最近获得 ${timeText(c.at, en)}`
                              : en
                                ? `Got it ${timeText(c.at, en)}`
                                : `获得 ${timeText(c.at, en)}`}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {g.item === "ai10" ? (
                            <button
                              type="button"
                              onClick={() => void activateCard(c)}
                              disabled={busyId === c.id}
                              className="btn btn-accent btn-sm min-w-[68px]"
                            >
                              {busyId === c.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : en ? (
                                "Use"
                              ) : (
                                "使用"
                              )}
                            </button>
                          ) : (
                            <a href={useHref(g.item)} className="btn btn-accent btn-sm min-w-[68px]">
                              {en ? "Use" : "使用"}
                            </a>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </CardGroup>
            )}

            {usedCards.length > 0 && (
              <CardGroup title={en ? "Used" : "已使用"} muted>
                {groupByItem(usedCards).map((g) => {
                  const c = g.cards[0];
                  const lb = label(g.item);
                  const count = g.cards.length;
                  return (
                    <li key={g.item} className="rounded-[14px] border border-border bg-secondary/20 p-3 opacity-70">
                      <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-bold text-foreground">
                        {en ? lb.en : lb.zh}
                        <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-muted-foreground">
                          ×{count}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                        {en ? "Used" : "已使用"} · {count > 1 ? (en ? "latest " : "最近 ") : ""}
                        {timeText(c.usedAt || c.at, en)}
                        {count === 1 && c.note ? ` · ${c.note}` : ""}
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

        <p className="mt-4 flex items-start gap-1.5 border-t border-border/70 pt-3 text-[11px] leading-[1.7] text-muted-foreground">
          <Gift className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {en
            ? "Benefit cards are free rewards from tasks and events. They cannot be traded or cashed out; one card per order, no change or stacking."
            : "权益卡只能通过任务与活动免费获得，不可交易、不可折现；每笔订单限用 1 张，不找零、不叠加。"}
        </p>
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
      <h3
        className={cx(
          "text-[11.5px] font-semibold",
          muted ? "text-muted-foreground" : tone === "accent" ? "text-accent" : "text-muted-foreground",
        )}
      >
        {title}
      </h3>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">{children}</ul>
    </div>
  );
}

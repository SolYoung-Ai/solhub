/**
 * 奖励 · 权益卡市场（/rewards/ 标签页之一）
 *
 * - 自由市场：所有用户可以把抽到 / 买到的「权益卡」上架出售，价格自定（10–3000 积分）
 * - 任意登录用户可以用积分购买别人的挂牌，成交后卡直接进入买家的「我的奖励」
 * - 不能在市场买自己的挂牌；出售中的卡不在背包可用，下架后自动退回
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Check, Coins, Loader2, RefreshCw, Search, Tag, X } from "lucide-react";
import { p } from "@/lib/paths";
import { cx } from "@/lib/utils";
import { openTopUp } from "@/lib/topup";
import { MarketError } from "@/lib/launchpad";
import { fetchMe } from "@/lib/auth";
import { fetchWallet } from "@/lib/wallet";
import {
  buyMarket,
  fetchMarket,
  type MarketListing,
} from "@/lib/rewards";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

function timeText(iso: string, en: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export default function RewardMarket({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const loginHref = p(`/login/?next=${encodeURIComponent("/rewards/")}`, locale);

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<MarketListing[]>([]);
  const [mine, setMine] = useState<MarketListing[]>([]);
  const [me, setMe] = useState<{ handle: string; balance: number } | null>(null);
  const [loggedIn, setLoggedIn] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"new" | "cheap" | "value">("new");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await fetchMarket();
      setItems(data.items);
      setMine(data.mine || []);
    } catch {
      setError(en ? "Could not load the market." : "加载市场失败。");
    } finally {
      setLoading(false);
    }
  }, [en]);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      await load();
      try {
        const u = await fetchMe();
        if (u) {
          setLoggedIn(true);
          const w = await fetchWallet().catch(() => null);
          const bal = w && w.ok ? Number((w.data as { balance?: number }).balance) || 0 : 0;
          setMe({ handle: u.handle || "", balance: bal });
        }
      } catch {
        /* 访客 */
      }
    })();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = items.filter((row) => row.status === "open");
    if (q) {
      list = list.filter((row) =>
        `${row.itemName} ${row.itemNameEn} ${row.seller} ${row.desc} ${row.descEn}`.toLowerCase().includes(q),
      );
    }
    if (sort === "cheap") list = [...list].sort((a, b) => a.price - b.price);
    else if (sort === "value") list = [...list].sort((a, b) => (b.itemCost - b.price) / (b.itemCost || 1) - (a.itemCost - a.price) / (a.itemCost || 1));
    else list = [...list].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return list;
  }, [items, query, sort]);

  const buy = async (row: MarketListing) => {
    if (!loggedIn) {
      window.location.href = loginHref;
      return;
    }
    if (busyId) return;
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    try {
      const res = await buyMarket(row.id);
      setNotice(
        en
          ? `Bought ${row.itemNameEn} for ${row.price} pts — it is in My rewards.`
          : `已购买「${row.itemName}」（${row.price} 积分），卡已进入「我的奖励」。`,
      );
      if (me) setMe({ ...me, balance: res.balance });
      await load();
    } catch (e) {
      const m = e instanceof MarketError ? e : null;
      setError(m?.message || (en ? "Purchase failed." : "购买失败，请稍后重试。"));
      if (m && (m.status === 402 || /积分不够|insufficient/i.test(m.message))) {
        openTopUp({
          need: typeof m.data.need === "number" ? m.data.need : row.price,
          have: typeof m.data.balance === "number" ? m.data.balance : me?.balance,
          reason: en ? "Market purchase" : "市场购买权益卡",
          locale,
        });
      }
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

  const myOpen = mine.filter((r) => r.status === "open");

  return (
    <div className="space-y-4">
      {/* 顶部工具条：搜索 + 排序 */}
      <div className="reward-panel p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-border bg-card px-3">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={en ? "Search cards or sellers…" : "搜索权益卡或卖家…"}
              className="h-9 min-w-0 flex-1 bg-transparent text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} aria-label={en ? "Clear" : "清空"} className="text-muted-foreground hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
          <div className="flex shrink-0 items-center gap-1.5">
            {(
              [
                { key: "new", zh: "最新", en: "Newest" },
                { key: "cheap", zh: "最便宜", en: "Cheapest" },
                { key: "value", zh: "最划算", en: "Best value" },
              ] as const
            ).map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => setSort(o.key)}
                className={cx(
                  "h-8 rounded-full border px-3 text-[11.5px] font-medium transition-colors",
                  sort === o.key
                    ? "border-accent/60 bg-accent/[0.08] text-accent"
                    : "border-border bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {en ? o.en : o.zh}
              </button>
            ))}
          </div>
        </div>
        {loggedIn && me && (
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[11.5px] text-muted-foreground">
            {en ? "My balance" : "我的余额"}
            <b className="tabular-nums text-foreground">{me.balance}</b>
            {en ? "pts" : "积分"}
          </p>
        )}
        <p className="mt-2 text-[11px] text-muted-foreground">
          {en
            ? "Users sell benefit cards they won from Lucky cards. Prices are set by sellers; you pay in points and the card moves to your My rewards instantly."
            : "这里可以买卖用户抽到的权益卡：卖家自定价格，买家付积分，成交后卡直接进入你的「我的奖励」。想出售自己的卡，去「我的奖励」里点出售。"}
        </p>
      </div>

      {notice && (
        <p className="rounded-[10px] border border-success/30 bg-success/[0.06] px-3.5 py-2.5 text-[12px] text-success">
          {notice}
        </p>
      )}
      {error && (
        <p className="rounded-[10px] border border-destructive/30 bg-destructive/[0.06] px-3.5 py-2.5 text-[12px] text-destructive">
          {error}
        </p>
      )}

      {/* 我的挂牌（登录后且有挂牌） */}
      {loggedIn && myOpen.length > 0 && (
        <section className="reward-panel p-4">
          <h3 className="text-[12.5px] font-bold text-foreground">
            {en ? "My listings" : "我的挂牌"} <span className="text-muted-foreground font-normal">（{myOpen.length}）</span>
          </h3>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
            {myOpen.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-secondary/30 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] font-semibold text-foreground">{en ? row.itemNameEn : row.itemName}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {row.price} {en ? "pts" : "积分"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent("rewards-tab", { detail: "mine" }))}
                  className="shrink-0 text-[11px] text-accent hover:underline"
                >
                  {en ? "Manage in My rewards" : "去我的奖励管理"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 商品列表 */}
      {filtered.length === 0 ? (
        <div className="reward-panel px-5 py-12 text-center">
          <Tag className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground">
            {query ? (en ? "No listings match your search." : "没有匹配的挂牌。") : en ? "No cards for sale yet." : "市场还没有挂牌的权益卡。"}
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {en ? "Win a card in Lucky cards and list it in My rewards to be the first seller." : "抽到权益卡后，在「我的奖励」里点「出售」就能成为第一个卖家。"}
          </p>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((row) => {
            const discount = row.itemCost > 0 ? Math.round((1 - row.price / row.itemCost) * 100) : 0;
            const canBuy = loggedIn && me?.handle !== row.seller;
            return (
              <li key={row.id} className="reward-panel flex flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-bold text-foreground">{en ? row.itemNameEn : row.itemName}</p>
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-5 text-muted-foreground">
                      {en ? row.descEn || row.desc : row.desc}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    {en ? `worth ${row.itemCost}` : `价值 ${row.itemCost}`}
                  </span>
                </div>
                <div className="mt-3 flex items-end justify-between gap-2">
                  <div>
                    <p className="font-display text-[19px] font-extrabold tabular-nums text-foreground">
                      {row.price}
                      <span className="ml-0.5 text-[11px] font-medium text-muted-foreground">{en ? " pts" : " 积分"}</span>
                    </p>
                    {discount > 0 && (
                      <p className="text-[10.5px] font-semibold text-accent">
                        {en ? `${discount}% off` : `比原价值低 ${discount}%`}
                      </p>
                    )}
                  </div>
                  <span className="text-[10.5px] text-muted-foreground">@{row.seller}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void buy(row)}
                  disabled={!!busyId || (loggedIn && me?.handle === row.seller)}
                  className="btn btn-accent mt-3 !h-9 w-full gap-1.5 text-[12.5px] disabled:opacity-50"
                >
                  {busyId === row.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : loggedIn && me?.handle === row.seller ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Coins className="h-4 w-4" aria-hidden="true" />
                  )}
                  {!loggedIn
                    ? en
                      ? "Sign in to buy"
                      : "登录后购买"
                    : me?.handle === row.seller
                      ? en
                        ? "Your own listing"
                        : "自己的挂牌"
                      : en
                        ? `Buy · ${row.price} pts`
                        : `购买 · ${row.price} 积分`}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!loggedIn && (
        <p className="text-center text-[12px] text-muted-foreground">
          <a href={loginHref} className="inline-flex items-center gap-1 text-accent hover:underline">
            {en ? "Sign in to buy or sell cards" : "登录后可购买或出售权益卡"} <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </a>
        </p>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Coins, Flame, Loader2, Sparkles, X } from "lucide-react";
import ListingIcon from "@/components/ListingIcon";
import { p } from "@/lib/paths";
import { openTopUp } from "@/lib/topup";
import { MarketError, buyBoost, fetchBoostMine, type BoostMine } from "@/lib/launchpad";
import { fetchRewards, type RewardCard } from "@/lib/rewards";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 产品助推入口 + 弹窗
 *
 * 默认渲染「助推我的产品」按钮（产品详情页使用）；showButton=false 时只做自动弹窗
 * （权益卡「使用」跳到 /launches/?boost=1 时用）。
 * 规则：24 小时 600 积分 / 48 小时 1000 积分 / 72 小时 1400 积分，
 * 助推期间产品在产品库排序靠前并带小火苗；助推中可续费顺延时长。
 */
export default function ProductBoost({
  locale = "zh",
  slug = "",
  showButton = true,
  autoOpen = false,
}: {
  locale?: Locale;
  slug?: string;
  showButton?: boolean;
  autoOpen?: boolean;
}) {
  const en = usesEnglishCopy(locale);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "guest" | "error">("idle");
  const [data, setData] = useState<BoostMine | null>(null);
  const [pickSlug, setPickSlug] = useState("");
  const [hours, setHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [cards, setCards] = useState<RewardCard[]>([]);
  const [useCard, setUseCard] = useState(false);

  const openBoost = async (presetSlug = "") => {
    setOpen(true);
    setMsg(null);
    setUseCard(false);
    setState("loading");
    if (presetSlug) setPickSlug(presetSlug);
    try {
      const fresh = await fetchBoostMine();
      setData(fresh);
      setState("ready");
      if (presetSlug && fresh.products.some((x) => x.slug === presetSlug)) setPickSlug(presetSlug);
      else if (!fresh.products.some((x) => x.slug === pickSlug)) setPickSlug(fresh.products[0]?.slug || "");
      const rw = await fetchRewards().catch(() => null);
      const list = (rw?.inventory?.cards || []).filter((c) => c.item === "boost24" && !c.used);
      setCards(list);
      if (!list.length) setUseCard(false);
    } catch (err) {
      if (err instanceof MarketError && err.status === 401) setState("guest");
      else setState("error");
    }
  };

  /* 从「我的权益」/ 任务点助推卡的使用 → /launches/?boost=1 自动打开弹窗 */
  useEffect(() => {
    if (!autoOpen || typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("boost") !== "1") return;
    q.delete("boost");
    const next = `${window.location.pathname}${q.toString() ? `?${q.toString()}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", next);
    void openBoost(slug);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const options = data?.options?.length ? data.options : [{ hours: 24, price: 600 }, { hours: 48, price: 1000 }, { hours: 72, price: 1400 }];
  const pickedOpt = options.find((o) => o.hours === hours) || options[0];
  const balance = data?.balance ?? 0;
  const pickedLive = !!data?.boosts.some((b) => b.slug === pickSlug && b.live);
  const hasCard = cards.length > 0;
  const enough = (!!pickedOpt && balance >= pickedOpt.price) || (useCard && hasCard);

  const submit = async () => {
    if (!pickSlug || busy || !data) return;
    const opt = options.find((o) => o.hours === hours) || options[0];
    if (!opt) return;
    setBusy(true);
    setMsg(null);
    try {
      const wasLive = pickedLive;
      await buyBoost(pickSlug, useCard ? 24 : opt.hours, useCard ? cards[0]?.id : undefined);
      setMsg({
        tone: "ok",
        text: wasLive
          ? useCard
            ? en
              ? "Renewed for 24h with your boost card — end time extended."
              : "已用助推 24 小时卡续费，到期时间顺延 24 小时。"
            : en
              ? `Renewed! End time extended by ${opt.hours}h.`
              : `续费成功，到期时间已顺延 ${opt.hours} 小时。`
          : useCard
            ? en
              ? "Boosted for 24h with your boost card — no points deducted."
              : "已用助推 24 小时卡完成助推（未扣积分），产品会在产品库靠前展示 24 小时。"
            : en
              ? `Boosted! It now ranks higher in the product directory for ${opt.hours}h.`
              : `助推成功，产品会在产品库靠前展示 ${opt.hours} 小时。`,
      });
      setUseCard(false);
      const fresh = await fetchBoostMine().catch(() => null);
      if (fresh) {
        setData(fresh);
        setPickSlug(fresh.products[0]?.slug || "");
      }
      window.dispatchEvent(new Event("solhub:boost-updated"));
    } catch (err) {
      const e = err instanceof MarketError ? err : null;
      const text = e?.message || (en ? "Boost failed. Try again." : "助推失败，请稍后重试。");
      setMsg({ tone: "warn", text });
      if (e && (e.status === 402 || /积分不够|insufficient/i.test(text))) {
        openTopUp({
          need: typeof e.data.need === "number" ? e.data.need : opt.price,
          have: typeof e.data.balance === "number" ? e.data.balance : data?.balance,
          reason: en ? "Product boost" : "产品助推",
          locale,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const loginNext = typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/";

  return (
    <>
      {showButton && (
        <button
          type="button"
          onClick={() => void openBoost(slug)}
          className="btn btn-outline btn-lg w-full gap-1.5"
        >
          <Flame className="h-4 w-4 text-accent" aria-hidden="true" />
          {en ? "Boost my product" : "助推我的产品"}
        </button>
      )}

      {open && (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={en ? "Boost my product" : "助推我的产品"}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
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
                    ? "Ranks your product higher in the product directory with a flame badge."
                    : "让产品在产品库排序靠前并带「助推」小火苗；助推中可续费顺延时长，无需等待冷却。"}
                </p>
                <p className="mt-2 rounded-[10px] border border-border bg-secondary/30 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                  {en
                    ? "Placement: the product directory lists boosted products first with a “Boosted” label, for the hours you pick. Exposure: we don't have historical exposure/click stats to promise a number; actual views depend on traffic. Points are deducted when the boost starts and aren't refunded."
                    : "展示位置：产品库列表靠前展示，带「助推」标识，时长按所选小时数计算。预计曝光：站内暂无历史曝光 / 点击数据，因此不承诺具体曝光量，实际效果取决于页面流量；积分在开始助推时扣除，开始后不退。"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={en ? "Close" : "关闭"}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {state === "loading" && (
              <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {en ? "Loading…" : "加载中…"}
              </div>
            )}

            {state === "guest" && (
              <div className="py-8 text-center">
                <p className="text-[13px] text-muted-foreground">
                  {en ? "Sign in to boost your product with points." : "登录后可以用积分为自己的产品助推。"}
                </p>
                <a href={p(`/login/?next=${encodeURIComponent(loginNext)}`, locale)} className="btn btn-accent mt-4">
                  {en ? "Sign in" : "去登录"}
                </a>
              </div>
            )}

            {state === "error" && (
              <div className="py-8 text-center">
                <p className="text-[13px] text-muted-foreground">{en ? "Could not load your products." : "没能读取你的产品列表。"}</p>
                <button type="button" onClick={() => void openBoost(slug)} className="btn btn-outline mt-3 btn-sm">
                  {en ? "Retry" : "重试"}
                </button>
              </div>
            )}

            {state === "ready" && data && (
              <>
                <div className="mt-4 flex items-center justify-between rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px]">
                  <span className="text-muted-foreground">{en ? "My points" : "我的积分"}</span>
                  <span className="inline-flex items-center gap-2">
                    <strong className="font-display text-[15px] tabular-nums text-foreground">{balance.toLocaleString("en-US")}</strong>
                    <button
                      type="button"
                      onClick={() => openTopUp({ reason: en ? "Product boost" : "产品助推", locale })}
                      className="text-[11px] font-medium text-accent hover:underline"
                    >
                      {en ? "Top up" : "充值"}
                    </button>
                  </span>
                </div>

                {data.products.length === 0 ? (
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
                      {data.products.map((prod) => {
                        const on = pickSlug === prod.slug;
                        const live = data.boosts.find((b) => b.slug === prod.slug && b.live);
                        return (
                          <button
                            key={prod.slug}
                            type="button"
                            onClick={() => setPickSlug(prod.slug)}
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
                        const on = hours === opt.hours;
                        const cardOn = useCard && hasCard && opt.hours === 24;
                        return (
                          <button
                            key={opt.hours}
                            type="button"
                            onClick={() => {
                              setHours(opt.hours);
                              setUseCard(hasCard && opt.hours === 24);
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
                              {opt.hours === 24 && hasCard ? (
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

                    {hasCard && hours === 24 && (
                      <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-[10px] border border-accent/40 bg-accent/[0.05] px-3 py-2 text-[12px]">
                        <input
                          type="checkbox"
                          checked={useCard}
                          onChange={(e) => setUseCard(e.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                        />
                        <span className="min-w-0">
                          <span className="block font-semibold text-foreground">
                            {en ? `Use a 24h boost card (you have ${cards.length})` : `使用助推 24 小时卡（你有 ${cards.length} 张）`}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            {en ? "24h boost with no points deducted." : "直接抵扣 24 小时助推，不扣积分。"} ·{" "}
                            <a className="text-accent hover:underline" href={p("/wallet/#benefits", locale)}>
                              {en ? "My benefits" : "我的权益"}
                            </a>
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
                              reason: en ? "Product boost" : "产品助推",
                              locale,
                            })
                          }
                          className="shrink-0 rounded-full border border-warning/50 px-2.5 py-1 text-[11px] font-medium text-warning hover:bg-warning/10"
                        >
                          {en ? "Top up" : "充值积分"}
                        </button>
                      </div>
                    )}

                    {msg && (
                      <p
                        className={`mt-3 rounded-[10px] px-3 py-2 text-[11.5px] ${
                          msg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"
                        }`}
                      >
                        {msg.text}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() => void submit()}
                      disabled={!pickSlug || busy || !pickedOpt || !enough}
                      className="btn btn-accent mt-4 btn-lg w-full gap-1.5 text-[13px] disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Flame className="h-4 w-4" aria-hidden="true" />}
                      {useCard && hasCard
                        ? en
                          ? "Renew 24h with card · free"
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
    </>
  );
}

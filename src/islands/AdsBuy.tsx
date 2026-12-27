import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, Check, Coins, Loader2, Megaphone, Plus, Sparkles } from "lucide-react";
import { request } from "@/lib/net";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import { openTopUp } from "@/lib/topup";
import { fetchRewards, type RewardCard } from "@/lib/rewards";
import { adCtaLabel, type AdTargetType } from "@/lib/sponsor-active";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 广告位购买（积分）
 *
 * 规则跟后端一致：可投放内容分产品 / 开发者主页 / 活动三类，可选全站左栏 / 右栏，
 * 时长 7 / 15 / 30 天三档；扣积分、写一条 ad 明细、生成对应时长有效的广告位。
 * 这里**不做本地乐观扣分** —— 买完重新拉一次 /sponsor/mine，余额与列表都以服务端为准。
 */

type TargetType = AdTargetType;

interface Option {
  type?: TargetType;
  slug: string;
  name: string;
  desc: string;
  descEn?: string;
  icon: string;
  url: string;
}

interface Slot {
  id: string;
  name: string;
  slug: string;
  startAt: string;
  endAt: string;
  side?: "left" | "right";
  targetType?: TargetType;
}

function optionKey(o: Pick<Option, "type" | "slug">): string {
  return `${o.type || "product"}:${o.slug}`;
}

function optionDesc(o: Option, en: boolean): string {
  return en ? o.descEn || o.desc : o.desc;
}

interface AdPackage {
  days: number;
  price: number;
}

interface AdsData {
  price: number;
  days: number;
  packages?: AdPackage[];
  balance: number;
  available: number;
  ads: Slot[];
  options: Option[];
}

/* 侧栏预览用：正在展示的其他赞助卡（来自公开接口 /sponsor/active） */
interface RailAd {
  id: string;
  name: string;
  desc: string;
  descEn?: string;
  icon: string;
  url: string;
  ownerHandle: string;
  side?: "left" | "right";
  targetType?: TargetType;
}

function dayText(iso: string, en: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return en
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : `${d.getMonth() + 1}月${d.getDate()}日`;
}

/* 与后端默认规则一致；用于未登录或加载中的公开规则展示 */
const PUBLIC_PRICE = 1800;
const PUBLIC_DAYS = 7;
const DEFAULT_PACKAGES: AdPackage[] = [
  { days: 7, price: 1800 },
  { days: 15, price: 3200 },
  { days: 30, price: 5600 },
];

/* 每档预计真实点击区间（按近期站内流量与 0.5%–2% 点击率估算，仅作参考） */
const EST_CLICKS: Record<number, [number, number]> = {
  7: [50, 200],
  15: [110, 430],
  30: [220, 860],
};

function estClicksText(days: number, en: boolean): string {
  const range = EST_CLICKS[days];
  if (!range) return "";
  return en
    ? `Est. clicks ${range[0].toLocaleString("en-US")}–${range[1].toLocaleString("en-US")}`
    : `预计点击 ${range[0]}–${range[1]} 次`;
}

function pickPackage(list: AdPackage[], d: number): AdPackage {
  return list.find((p) => p.days === d) || list[0] || { days: PUBLIC_DAYS, price: PUBLIC_PRICE };
}

export default function AdsBuy({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [data, setData] = useState<AdsData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "guest" | "error">("loading");
  const [picked, setPicked] = useState("");
  const [kind, setKind] = useState<TargetType>("product");
  const [side, setSide] = useState<"left" | "right">("right");
  const [days, setDays] = useState(PUBLIC_DAYS);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [adCards, setAdCards] = useState<RewardCard[]>([]);
  const [useAdCard, setUseAdCard] = useState(false);
  const [railAds, setRailAds] = useState<RailAd[]>([]);
  const [railSlots, setRailSlots] = useState(6);

  const packages = data?.packages?.length ? data.packages : DEFAULT_PACKAGES;
  const pkg = pickPackage(packages, days);
  const hasAdCard = adCards.length > 0;
  const usingCard = useAdCard && hasAdCard;
  const activePrice = usingCard ? 0 : pkg.price;
  const sideLabel = side === "left" ? (en ? "left rail" : "左侧栏") : en ? "right rail" : "右侧栏";
  const options = data?.options || [];
  const pickedOption = options.find((o) => optionKey(o) === picked) || null;
  const kindCounts: Record<TargetType, number> = {
    product: options.filter((o) => (o.type || "product") === "product").length,
    developer: options.filter((o) => o.type === "developer").length,
    event: options.filter((o) => o.type === "event").length,
    bounty: options.filter((o) => o.type === "bounty").length,
  };
  const kindOptions = options.filter((o) => (o.type || "product") === kind);

  const load = useCallback(async () => {
    try {
      const res = await request(`${base()}/sponsor/mine`, { cache: "no-store" }, { retries: 1 });
      if (res.status === 401) {
        setState("guest");
        return;
      }
      if (!res.ok) {
        setState("error");
        return;
      }
      const json = (await res.json()) as AdsData & { ok?: boolean };
      setData(json);
      setState("ready");
      const opts = json.options || [];
      const products = opts.filter((o) => (o.type || "product") === "product");
      /* 从「我的产品 → 投成赞助卡」跳来时带 ?slug=，自动预选，少一步操作 */
      try {
        const wanted = new URLSearchParams(window.location.search).get("slug") || "";
        const hit = wanted ? products.find((o) => o.slug === wanted) : null;
        if (hit) {
          setKind("product");
          setPicked(optionKey(hit));
        }
      } catch { /* 地址栏解析失败就保持未选 */ }
      /* 没有可投产品时默认落到其它有内容的类型，少点一次 */
      if (!products.length) {
        if (opts.some((o) => o.type === "developer")) setKind("developer");
        else if (opts.some((o) => o.type === "event")) setKind("event");
        else if (opts.some((o) => o.type === "bounty")) setKind("bounty");
      }
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
    fetchRewards()
      .then((d) => setAdCards((d.inventory?.cards || []).filter((c) => c.item === "ad7" && !c.used)))
      .catch(() => {});
    /* 右侧预览：拉一次当前全站在投的赞助卡，按真实顺序拼出右栏 */
    fetch(`${base()}/sponsor/active`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.ads)) setRailAds(d.ads.filter((a: RailAd) => a && a.name));
        if (d && Number(d.slots) > 0) setRailSlots(Number(d.slots));
      })
      .catch(() => {});
  }, [load]);

  const buy = async () => {
    if (!pickedOption || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await request(`${base()}/sponsor/buy`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetType: pickedOption.type || "product",
          slug: pickedOption.slug,
          side,
          days: usingCard ? 7 : pkg.days,
          ...(usingCard && adCards[0] ? { cardId: adCards[0].id } : {}),
        }),
      }, { retries: 0 });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; balance?: number };
      if (!res.ok || !json.ok) {
        setMsg({ tone: "warn", text: json.error || (en ? "Purchase failed." : "购买失败，请稍后重试。") });
        if (res.status === 402 || /积分不够|积分不足|not enough/i.test(json.error || "")) {
          openTopUp({ need: pkg.price, have: typeof json.balance === "number" ? json.balance : data?.balance, reason: en ? "Sponsored slot" : "投放赞助位", locale });
        }
        return;
      }
      const bookedDays = usingCard ? 7 : pkg.days;
      setMsg({
        tone: "ok",
        text: usingCard
          ? en
            ? `Slot is live — your 7-day sponsor card was used (no points deducted), now showing in the ${side} rail.`
            : `投放成功，已使用赞助 7 天投放卡（未扣积分），卡片已显示在全站${sideLabel}。`
          : en
            ? `Slot is live — it now shows in the ${side} rail across the site for ${bookedDays} days.`
            : `投放成功，卡片会在全站${sideLabel}展示 ${bookedDays} 天。`,
      });
      setPicked("");
      await load();
    } catch {
      setMsg({ tone: "warn", text: en ? "Network error." : "网络错误，请重试。" });
    } finally {
      setBusy(false);
    }
  };

  const publicInfo = (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Price" : "价格"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">
            {PUBLIC_PRICE}
            <span className="ml-1 text-[11px] font-medium text-muted-foreground">{en ? `pts / ${PUBLIC_DAYS} days` : `积分 / ${PUBLIC_DAYS} 天起`}</span>
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {en ? "15d 3,200 · 30d 5,600 pts" : "15 天 3200 · 30 天 5600 积分"}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Where" : "展示位置"}</p>
          <p className="mt-1 text-[13px] font-semibold text-foreground">{en ? "Left or right rail, site-wide" : "全站左栏或右栏"}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Label" : "展示标识"}</p>
          <p className="mt-1 text-[13px] font-semibold text-foreground">{en ? "Always marked Sponsored" : "始终标注「赞助」"}</p>
        </div>
      </div>
      <section className="mt-4 overflow-hidden card">
        <div className="border-b border-border bg-secondary/30 px-5 py-3.5">
          <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "How it works" : "购买流程与规则"}</h2>
        </div>
        <ol className="space-y-2.5 px-5 py-4 text-[13px] leading-6 text-foreground/80">
          <li>{en ? "1. Sign in and pick what to feature: a listed product, your developer profile, an approved event that has not ended, or your open bounty with slots left." : "1. 登录后选择要投放的内容：自己名下的已收录产品、自己的开发者主页、已通过且未结束的活动，或自己发布且仍在招募中的悬赏。"}</li>
          <li>{en ? "2. Choose left or right rail and a duration: 7 days 1,800 · 15 days 3,200 · 30 days 5,600 points (or use a 7-day sponsor card)." : "2. 选择左栏或右栏与投放时长：7 天 1800 · 15 天 3200 · 30 天 5600 积分，或使用「赞助 7 天投放卡」免费抵扣。"}</li>
          <li>{en ? "3. The card appears in your chosen rail across the site for the full duration; on phones and narrow windows (under 1024px) it shows in the horizontal Sponsored picks strip — always marked “Sponsored”." : "3. 卡片会在全站对应侧的赞助栏展示所购时长，手机与窄窗口（宽度不足 1024px）也会在内容区「赞助推荐」横向条展示，并明确标注「赞助」。"}</li>
          <li>{en ? "4. Paid slots never change organic product ranking or buy a verified badge." : "4. 付费赞助不改变自然产品排名，也买不到「已核验」徽章。"}</li>
        </ol>
        <div className="border-t border-border bg-secondary/30 px-5 py-4 text-[12px] leading-6 text-muted-foreground">
          <p className="font-semibold text-foreground">{en ? "What you get" : "展示说明与预期"}</p>
          <ul className="mt-1.5 space-y-1">
            <li>{en ? "Placement: the left or right sponsor rail on Home, Products, Community, Events, Developers and My points pages (up to 6 cards per rail per page); on phones and narrow windows under 1024px, a horizontal Sponsored picks strip at the top of the content shows cards from both rails." : "展示位置：首页、产品、社区、活动、开发者、我的积分等页面的左侧栏或右侧栏（每栏最多 6 格）；手机与窄窗口（宽度不足 1024px）在内容区顶部以「赞助推荐」横向条展示，左右两栏在投的卡都会出现。"}</li>
            <li>{en ? "Duration: 7, 15 or 30 days from booking, then automatically removed; renew anytime." : "展示时长：可选 7 / 15 / 30 天，投放后连续展示，到期自动下架，可随时续投。"}</li>
            <li>{en ? "Card: icon / avatar / event cover / bounty title, name, one-line pitch and a direct link, always labeled “Sponsored”; the button reads Visit, View profile, View event or View bounty to match what you feature." : "卡片样式：产品图标 / 头像 / 活动封面 / 悬赏标题、名称、一句话介绍与直达链接，始终标注「赞助」；按钮会按类型显示「访问 / 查看主页 / 查看活动 / 查看悬赏」。"}</li>
            <li>{en ? "Clicks: each card records first-party clicks, visible in “My sponsors” (same visitor deduplicated for 10 minutes). Actual views depend on page traffic; no guaranteed impressions are sold." : "点击统计：每张赞助卡会记录站内真实点击，可在「我的赞助」查看（同一访客 10 分钟内去重）。实际曝光取决于页面访问量，不承诺固定曝光量。"}</li>
          </ul>
        </div>
      </section>
    </div>
  );

  /* 侧栏实时预览：整列只拼赞助栏——「你的卡片」+ 当前在投赞助卡 + 其余待售空位；按所选左/右栏过滤 */
  const railTotal = Math.max(1, Math.min(6, railSlots));
  const sideRailAds = railAds.filter((a) => (a.side === "left" ? "left" : "right") === side);
  const otherRailAds = sideRailAds.slice(0, Math.max(0, railTotal - 1));
  const railSaleFill = Math.max(0, railTotal - 1 - otherRailAds.length);
  const bookDays = usingCard ? 7 : pkg.days;

  /* 预览卡片：桌面侧栏竖排 / 手机横排共用同一份渲染 */
  const renderPreviewCards = (mobile: boolean) => {
    const box = (extra = "") =>
      `card relative flex flex-col overflow-hidden ${extra} ${
        mobile ? "h-[172px] w-[216px] shrink-0 snap-start" : "h-full min-h-0"
      }`;
    const saleCount = mobile ? Math.min(railSaleFill, 2) : railSaleFill;
    return (
      <>
        {/* 你的卡片：选中产品后按真实样式预览 */}
        <div className={box("border-accent/60 ring-2 ring-accent/15")}>
          <span className="absolute right-1.5 top-1.5 z-10 rounded-full bg-accent px-1.5 py-px text-[9px] font-semibold leading-4 text-accent-foreground">
            {en ? "Your card" : "你的卡片"}
          </span>
          <div className="flex flex-1 flex-col px-2.5 pb-1.5 pt-2">
            <div className="mb-1 flex items-start gap-2">
              {pickedOption?.icon ? (
                <img
                  src={pickedOption.icon}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-7 w-7 shrink-0 rounded-[8px] border border-border bg-card object-cover"
                />
              ) : (
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-accent/25 bg-accent/10 text-accent">
                  <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              )}
              <div className="min-w-0 flex-1 pr-10">
                <p className="truncate text-[12px] font-bold leading-[1.25] text-foreground">
                  {pickedOption ? pickedOption.name : en ? "Your card" : "你的内容"}
                </p>
                <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-[1.35] text-muted-foreground">
                  {pickedOption
                    ? optionDesc(pickedOption, en)
                    : en
                      ? "Pick an item on the left to preview the live card here."
                      : "在左侧选择要投放的内容后，这里会显示实际卡片。"}
                </p>
              </div>
            </div>
            <span className="mt-auto flex h-5 w-full items-center justify-center gap-1 rounded-full bg-accent text-[10.5px] font-medium text-accent-foreground">
              {adCtaLabel(pickedOption?.type, en)}
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-auto flex items-center justify-between border-t border-border px-2.5 py-0.5 text-[9.5px] text-muted-foreground">
            <span className="rounded-full border border-accent/40 px-1.5 py-px text-accent">{en ? "Sponsored" : "赞助"}</span>
            <span className="truncate">{en ? `${bookDays} days` : `展示 ${bookDays} 天`}</span>
          </div>
        </div>

        {/* 当前在投的其他赞助卡 */}
        {otherRailAds.map((ad) => (
          <div key={`rail-${ad.id}`} className={box()}>
            <span className="absolute right-1.5 top-1.5 z-10 rounded-full border border-border bg-background/85 px-1.5 py-px text-[9px] font-medium leading-4 text-muted-foreground backdrop-blur">
              {en ? "Sponsored" : "赞助"}
            </span>
            <div className="flex flex-1 flex-col px-2.5 pb-1.5 pt-2">
              <div className="mb-1 flex items-start gap-2">
                {ad.icon ? (
                  <img
                    src={ad.icon}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-7 w-7 shrink-0 rounded-[8px] border border-border bg-card object-cover"
                  />
                ) : (
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-border bg-secondary text-[11px] font-bold text-foreground/70">
                    {ad.name.slice(0, 1)}
                  </span>
                )}
                <div className="min-w-0 flex-1 pr-10">
                  <p className="truncate text-[12px] font-bold leading-[1.25] text-foreground">{ad.name}</p>
                  <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-[1.35] text-muted-foreground">
                    {en ? ad.descEn || ad.desc : ad.desc}
                  </p>
                </div>
              </div>
              <span className="mt-auto flex h-5 w-full items-center justify-center gap-1 rounded-full border border-border text-[10.5px] font-medium text-foreground">
                {adCtaLabel(ad.targetType, en)}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-border px-2.5 py-0.5 text-[9.5px] text-muted-foreground">
              <span className="rounded-full border border-border px-1.5 py-px">{en ? "Sponsored" : "赞助"}</span>
              {ad.ownerHandle && <span className="truncate">@{ad.ownerHandle}</span>}
            </div>
          </div>
        ))}

        {/* 其余空位：待售赞助位（与全站右栏一致，不再夹官方内容卡） */}
        {Array.from({ length: saleCount }, (_, i) => (
          <div key={`slot-${i}`} className={box("border-dashed bg-card/60")}>
            <div className="flex flex-1 flex-col px-2.5 pb-1.5 pt-2">
              <div className="mb-1 flex items-start gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-dashed border-border text-muted-foreground">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1 truncate text-[12px] font-bold leading-[1.25] text-foreground">
                    {en ? "Your product here" : "你的产品在这里"}
                    <Sparkles className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-[1.35] text-muted-foreground">
                    {en ? "Site-wide placement" : "全站展示"}
                  </p>
                </div>
              </div>
              <span className="mt-auto inline-flex items-center gap-0.5 self-start text-[10.5px] font-medium text-muted-foreground">
                {en ? "Book this slot" : "购买这个位置"}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-dashed border-border px-2.5 py-0.5 text-[9.5px] text-muted-foreground">
              <span className="rounded-full border border-border px-1.5 py-px">{en ? "Slot" : "赞助位"}</span>
              <span className="truncate">{en ? "Available" : "待售"}</span>
            </div>
          </div>
        ))}
      </>
    );
  };

  const sideToggle = (
    <div className="flex items-center gap-0.5 rounded-full border border-border bg-card p-0.5">
      {(["left", "right"] as const).map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => setSide(s)}
          aria-pressed={side === s}
          className={`rounded-full px-2 py-0.5 text-[10px] font-medium leading-4 transition-colors ${
            side === s ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {en ? (s === "left" ? "Left rail" : "Right rail") : s === "left" ? "全站左栏" : "全站右栏"}
        </button>
      ))}
    </div>
  );

  /* 窄屏 / 手机：预览不隐藏，放在主内容顶部（横排卡片 + 左右切换） */
  const mobilePreview = (
    <div className="mb-4 lg:hidden">
      <div className="overflow-hidden card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/30 px-3.5 py-2.5">
          <p className="font-display text-[13px] font-bold text-foreground">{en ? "Placement preview" : "展示位置与预览"}</p>
          {sideToggle}
        </div>
        <div className="flex snap-x gap-2 overflow-x-auto p-3 [scrollbar-width:thin]">{renderPreviewCards(true)}</div>
        <p className="border-t border-border px-3.5 py-2.5 text-[11px] leading-5 text-muted-foreground">
          {en
            ? `On desktop your card shows in the ${side} rail; on phones it also shows in the horizontal Sponsored picks strip in the content area — always labeled “Sponsored”.`
            : `桌面端展示在${sideLabel}；手机端也会在内容区的「赞助推荐」横向栏展示，始终标注「赞助」。`}
        </p>
      </div>
    </div>
  );

  const railPreview = (
    <aside className="hidden w-[240px] shrink-0 lg:block" aria-label={en ? "Slot preview" : "赞助位预览"}>
      <div className="sticky top-4 flex h-[calc(100dvh-2rem)] flex-col">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="font-display text-[13px] font-bold text-foreground">{en ? "Slot preview" : "赞助位预览"}</p>
          {/* 左栏 / 右栏选择按钮（原「全站右栏」标签位置） */}
          {sideToggle}
        </div>
        <div
          className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]"
          style={{ gridTemplateRows: `repeat(${railTotal}, minmax(104px, 1fr))` }}
        >
          {renderPreviewCards(false)}
        </div>
        <p className="mt-2 rounded-[10px] border border-border bg-secondary/30 px-2.5 py-2 text-[11px] leading-[1.5] text-muted-foreground">
          {en
            ? `Your card appears at the top of the ${side} rail on desktop and in the mobile Sponsored picks strip on phones (home, products, community, events, developers and my-benefits pages), always labeled “Sponsored”.`
            : `投放后在首页、产品、社区、活动、开发者、我的权益等页面的${sideLabel}展示，手机端也会在内容区「赞助推荐」横向栏展示，始终标注「赞助」，不改变自然排名。`}
        </p>
      </div>
    </aside>
  );

  if (state === "loading") {
    return (
      <div className="lg:flex lg:items-start lg:gap-6">
        <div className="mx-auto min-w-0 max-w-3xl lg:mx-0 lg:flex-1">
          {mobilePreview}
          {publicInfo}
          <p className="mt-4 flex items-center justify-center gap-2 text-[12px] text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {en ? "Checking sign-in status…" : "正在确认登录状态…"}
          </p>
        </div>
        {railPreview}
      </div>
    );
  }

  if (state === "guest") {
    return (
      <div className="lg:flex lg:items-start lg:gap-6">
        <div className="mx-auto min-w-0 max-w-3xl lg:mx-0 lg:flex-1">
          {mobilePreview}
          {publicInfo}
          <div className="card mt-4 p-5 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[16px] border border-border bg-card text-accent">
              <Megaphone className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-3 font-display text-base font-extrabold text-foreground">{en ? "Sign in to book a slot" : "登录后即可购买赞助位"}</h2>
            <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-6 text-muted-foreground">
              {en ? "Sign in to feature your product, your developer profile, an approved event or an open bounty with points. New here? Create an account first." : "登录后可以投放自己名下的产品、开发者主页、已通过的活动或招募中的悬赏，用积分购买；还没有账号可以先免费注册。"}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <a href={p("/login/?next=/sponsor/", locale)} className="btn btn-accent btn-lg">
                {en ? "Sign in" : "去登录"}
              </a>
              <a href={p("/login/?mode=register&next=/sponsor/", locale)} className="btn btn-outline btn-lg">
                {en ? "Create account" : "注册账号"}
              </a>
            </div>
          </div>
        </div>
        {railPreview}
      </div>
    );
  }

  if (state === "error" || !data) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Could not load slots" : "没能加载广告位信息"}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-4">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  const enough = usingCard || data.balance >= pkg.price;
  const active = data.ads.filter((a) => new Date(a.endAt).getTime() > Date.now());

  return (
    <div className="lg:flex lg:items-start lg:gap-6">
      <div className="mx-auto min-w-0 max-w-3xl lg:mx-0 lg:flex-1">
      {mobilePreview}
      {/* 价格 / 余额 */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Price" : "价格"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">
            {activePrice}
            <span className="ml-1 text-[11px] font-medium text-muted-foreground">{en ? `pts / ${pkg.days}d` : `积分 / ${pkg.days} 天`}</span>
          </p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "My points" : "我的积分"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">{data.balance.toLocaleString("en-US")}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Active slots" : "在投位置"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">{active.length}</p>
        </div>
      </div>

      {/* 手机 / 平板没有预览栏，用一行文字说明展示位置 */}
      <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground lg:hidden">
        <Megaphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
        {en
          ? `Shows in the Sponsored picks strip across the site (home, products, events, developers, rewards) for ${bookDays} days — always labeled “Sponsored”.`
          : `展示位置：首页、产品、活动、开发者、权益等页面的「赞助推荐」横向条，持续 ${bookDays} 天，始终标注「赞助」。`}
      </p>

      {!enough && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-[12px] leading-5 text-warning">
          <span>
            {en
              ? `You need ${pkg.price - data.balance} more points (balance ${data.balance.toLocaleString("en-US")}).`
              : `还差 ${pkg.price - data.balance} 积分（当前 ${data.balance.toLocaleString("en-US")}）。`}
          </span>
          <button
            type="button"
            onClick={() => openTopUp({ need: pkg.price, have: data.balance, reason: en ? "Sponsored slot" : "投放赞助位", locale })}
            className="shrink-0 rounded-full border border-warning/50 px-2.5 py-1 text-[11px] font-medium text-warning hover:bg-warning/10"
          >
            {en ? "Top up points" : "充值积分"}
          </button>
        </div>
      )}

      {/* 选投放时长：7 / 15 / 30 天 */}
      <section className="mt-4 overflow-hidden card">
        <div className="border-b border-border bg-secondary/30 px-5 py-3.5">
          <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Choose duration" : "选择投放时长"}</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {en ? "Longer plans cost less per day. Slot ends automatically when time is up." : "时间越长越划算，到期自动下架。"}
          </p>
        </div>
        <div className="grid gap-2 p-4 sm:grid-cols-3">
          {packages.map((p) => {
            const on = bookDays === p.days;
            const lockedByCard = usingCard && p.days !== 7;
            return (
              <button
                key={p.days}
                type="button"
                disabled={lockedByCard}
                onClick={() => setDays(p.days)}
                aria-pressed={on}
                className={`rounded-[12px] border px-3 py-2.5 text-left transition-colors ${
                  on ? "border-accent bg-accent/[0.06] ring-1 ring-accent/25" : "border-border hover:bg-secondary/40"
                } disabled:cursor-not-allowed disabled:opacity-40`}
              >
                <span className="block text-[13px] font-bold text-foreground">{en ? `${p.days} days` : `${p.days} 天`}</span>
                <span className="mt-0.5 block font-display text-[16px] font-extrabold text-accent">
                  {p.price.toLocaleString("en-US")}
                  <span className="ml-1 text-[11px] font-medium text-muted-foreground">{en ? "pts" : "积分"}</span>
                </span>
                {estClicksText(p.days, en) && (
                  <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                    {estClicksText(p.days, en)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="border-t border-border px-5 py-3 text-[11px] leading-5 text-muted-foreground">
          {en
            ? "Estimated clicks are based on recent site traffic and a 0.5%–2% click-through rate — for reference only, not a guarantee. Actual clicks are shown in My sponsors."
            : "预计点击基于近 30 天站内流量与 0.5%–2% 点击率估算，仅供参考、不构成承诺；实际以「我的赞助」里的真实点击统计为准。"}
        </p>
      </section>

      {/* 选投放内容：产品 / 开发者主页 / 活动 */}
      <section className="mt-4 overflow-hidden card">
        <div className="border-b border-border bg-secondary/30 px-5 py-3.5">
          <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Pick what to feature" : "选择要投放的内容"}</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {en
              ? "Feature your own listed product, your developer profile, or an approved event that has not ended."
              : "可以投放自己名下的已收录产品、自己的开发者主页，或已通过且未结束的活动。"}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 border-b border-border px-5 py-3">
          {(
            [
              { key: "product", zh: "产品", en: "Products" },
              { key: "developer", zh: "开发者", en: "Developer" },
              { key: "event", zh: "活动", en: "Events" },
              { key: "bounty", zh: "悬赏", en: "Bounties" },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={kind === t.key}
              onClick={() => {
                setKind(t.key);
                setPicked("");
              }}
              className="chip"
            >
              {en ? t.en : t.zh}
              <span className="chip-count">{kindCounts[t.key]}</span>
            </button>
          ))}
        </div>
        {kindOptions.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-[13px] font-medium text-foreground/70">
              {kind === "product"
                ? en
                  ? "No product to feature yet"
                  : "还没有可投放的产品"
                : kind === "developer"
                  ? en
                    ? "No developer profile to feature yet"
                    : "还没有可投放的开发者主页"
                  : kind === "event"
                    ? en
                      ? "No event to feature yet"
                      : "还没有可投放的活动"
                    : en
                      ? "No bounty to feature yet"
                      : "还没有可投放的悬赏"}
            </p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              {kind === "product"
                ? en
                  ? "Submit a product first — it goes live once the link opens."
                  : "先提交一个产品，链接能打开就会自动收录。"
                : kind === "developer"
                  ? en
                    ? "Your developer profile becomes available automatically after sign-in."
                    : "登录后会自动读取你自己的开发者主页。"
                  : kind === "event"
                    ? en
                      ? "Only approved events that have not ended can be featured."
                      : "发起活动并审核通过、尚未结束后就可以投放。"
                    : en
                      ? "Only your open bounties with slots left can be featured."
                      : "自己发布、仍在招募且还有剩余名额的悬赏可以投放。"}
            </p>
            {kind === "product" ? (
              <a href={p("/submit/", locale)} className="btn btn-accent mt-4">
                {en ? "Submit a product" : "去提交产品"}
              </a>
            ) : kind === "event" ? (
              <a href={p("/events/create/", locale)} className="btn btn-accent mt-4">
                {en ? "Create an event" : "去发起活动"}
              </a>
            ) : kind === "bounty" ? (
              <a href={p("/bounties/create/", locale)} className="btn btn-accent mt-4">
                {en ? "Post a bounty" : "去发起悬赏"}
              </a>
            ) : null}
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {kindOptions.map((o) => {
              const key = optionKey(o);
              const on = picked === key;
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => setPicked(on ? "" : key)}
                    className={`flex w-full items-center gap-3 px-5 py-3 text-left transition-colors ${on ? "bg-accent/5" : "hover:bg-secondary/40"}`}
                  >
                    {o.icon ? (
                      <img src={o.icon} alt="" className="h-9 w-9 shrink-0 rounded-[10px] border border-border object-cover" />
                    ) : (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary text-[13px] font-bold text-foreground/70">
                        {o.name.slice(0, 1)}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-foreground">{o.name}</span>
                      <span className="mt-0.5 line-clamp-1 block text-[12px] text-muted-foreground">{optionDesc(o, en)}</span>
                    </span>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${on ? "border-accent bg-accent text-white" : "border-border"}`}>
                      {on && <Check className="h-3 w-3" aria-hidden="true" />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {msg && (
        <p className={`mt-3 rounded-[10px] px-3.5 py-2.5 text-[12px] ${msg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
          {msg.text}
        </p>
      )}

      {hasAdCard && (
        <label className="mt-4 flex cursor-pointer items-start gap-2 rounded-[14px] border border-accent/40 bg-accent/[0.05] px-3.5 py-2.5 text-[12px]">
          <input
            type="checkbox"
            checked={useAdCard}
            onChange={(e) => {
              setUseAdCard(e.target.checked);
              if (e.target.checked) setDays(7);
            }}
            className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
          />
          <span className="min-w-0">
            <span className="block font-semibold text-foreground">
              {en ? `Use a 7-day sponsor card (you have ${adCards.length})` : `使用赞助 7 天投放卡（你有 ${adCards.length} 张）`}
            </span>
            <span className="block text-[11px] text-muted-foreground">
              {en ? "Free 7-day slot — no points deducted (7-day plan only)." : "仅支持 7 天档，不扣积分，卡会即时标记为已使用。"} · <a className="text-accent hover:underline" href="/wallet/#benefits">{en ? "My benefits" : "我的权益"}</a>
            </span>
          </span>
        </label>
      )}

      <button
        type="button"
        onClick={() => void buy()}
        disabled={!picked || busy || !enough}
        className="btn btn-accent mt-4 btn-lg w-full gap-1.5 text-sm disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
        {usingCard
          ? en
            ? `Book 7 days · ${side} rail · free`
            : `投放 7 天 · ${sideLabel} · 免费`
          : en
            ? `Book ${pkg.days} days · ${side} rail · ${pkg.price} points`
            : `投放 ${pkg.days} 天 · ${sideLabel} · 扣 ${pkg.price} 积分`}
      </button>

      {/* 我的投放 */}
      <section className="mt-6 overflow-hidden card">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "My slots" : "我的投放"}</h2>
          <span className="inline-flex items-center gap-3">
            <a href={p("/sponsor/mine/", locale)} className="inline-flex items-center gap-0.5 text-[12px] text-accent">
              {en ? "Manage slots" : "管理我的赞助"} <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
            <a href={p("/wallet/", locale)} className="inline-flex items-center gap-0.5 text-[12px] text-muted-foreground hover:text-accent">
              {en ? "Points" : "积分明细"}
            </a>
          </span>
        </div>
        {data.ads.length === 0 ? (
          <p className="px-5 py-10 text-center text-[12px] text-muted-foreground">
            {en ? "Nothing running yet." : "还没有投放记录。"}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {data.ads.map((a) => {
              const live = new Date(a.endAt).getTime() > Date.now();
              return (
                <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                  <Sparkles className={`h-4 w-4 shrink-0 ${live ? "text-accent" : "text-muted-foreground"}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{a.name}</span>
                  <span className={`shrink-0 text-[12px] ${live ? "text-success" : "text-muted-foreground"}`}>
                    {live ? (en ? `until ${dayText(a.endAt, en)}` : `至 ${dayText(a.endAt, en)}`) : en ? "ended" : "已结束"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      </div>
      {railPreview}
    </div>
  );
}

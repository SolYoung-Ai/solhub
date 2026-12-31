import { useCallback, useEffect, useState, type ReactNode } from "react";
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
 * 规则跟后端一致：可投放内容分产品 / 开发者主页 / 活动 / 悬赏四类；
 * 左右两栏各 6 个固定位置（1 = 最上方），越靠上价格越高、左右同价；
 * 用户在左右栏预览里点击空位自由选位，选好后 7 / 15 / 30 天套餐按该位置报价。
 * 这里**不做本地乐观扣分** —— 买完重新拉一次 /sponsor/mine 与 /sponsor/active，余额、列表与空位都以服务端为准。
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
  pos?: number;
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

interface AdTier {
  key: string;
  minPos: number;
  maxPos: number;
  packages: AdPackage[];
}

interface AdCampaignInfo {
  active: boolean;
  startsAt: string;
  endsAt: string;
  first50: {
    discount: number;
    days: number;
    total: number;
    used: number;
    remaining: number;
    eligible: boolean;
  };
  bonusDays: Record<string, number>;
  cardBonusDays: number;
}

interface AdsData {
  price: number;
  days: number;
  tiers?: AdTier[];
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
  pos?: number;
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
const PUBLIC_PRICE = 1200;
const PUBLIC_DAYS = 7;
const SLOTS_PER_SIDE = 6;
const DEFAULT_TIERS: AdTier[] = [
  {
    key: "top",
    minPos: 1,
    maxPos: 1,
    packages: [
      { days: 7, price: 1800 },
      { days: 15, price: 3200 },
      { days: 30, price: 5600 },
    ],
  },
  {
    key: "front",
    minPos: 2,
    maxPos: 3,
    packages: [
      { days: 7, price: 1500 },
      { days: 15, price: 2700 },
      { days: 30, price: 4800 },
    ],
  },
  {
    key: "standard",
    minPos: 4,
    maxPos: 6,
    packages: [
      { days: 7, price: 1200 },
      { days: 15, price: 2200 },
      { days: 30, price: 3900 },
    ],
  },
];

/* 各档位预计真实点击区间（按近期站内流量、点击率与位置曝光差异估算，仅作参考） */
const EST_CLICKS: Record<string, Record<number, [number, number]>> = {
  top: { 7: [100, 350], 15: [220, 750], 30: [440, 1500] },
  front: { 7: [70, 260], 15: [150, 550], 30: [300, 1100] },
  standard: { 7: [50, 200], 15: [110, 430], 30: [220, 860] },
};

function pickPackage(list: AdPackage[], d: number): AdPackage {
  return list.find((p) => p.days === d) || list[0] || { days: PUBLIC_DAYS, price: PUBLIC_PRICE };
}

function tierForPos(tiers: AdTier[], pos: number): AdTier {
  return (
    tiers.find((t) => pos >= t.minPos && pos <= t.maxPos) ||
    tiers[tiers.length - 1] ||
    DEFAULT_TIERS[DEFAULT_TIERS.length - 1]
  );
}

function tierLabel(key: string, en: boolean): string {
  if (key === "top") return en ? "Top slot" : "顶部首位";
  if (key === "front") return en ? "Front slot" : "靠前推荐位";
  return en ? "Standard slot" : "标准位";
}

function posLabel(side: "left" | "right", pos: number, en: boolean): string {
  if (en) return `${side === "left" ? "Left" : "Right"} · Slot ${pos}`;
  return `${side === "left" ? "左栏" : "右栏"}第 ${pos} 位`;
}

function estClicksText(tierKey: string, days: number, en: boolean): string {
  const range = (EST_CLICKS[tierKey] || EST_CLICKS.standard)[days];
  if (!range) return "";
  return en
    ? `Est. clicks ${range[0].toLocaleString("en-US")}–${range[1].toLocaleString("en-US")}`
    : `预计点击 ${range[0]}–${range[1]} 次`;
}

export default function AdsBuy({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [data, setData] = useState<AdsData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "guest" | "error">("loading");
  const [picked, setPicked] = useState("");
  const [kind, setKind] = useState<TargetType>("product");
  const [slotPick, setSlotPick] = useState<{ side: "left" | "right"; pos: number } | null>(null);
  const [days, setDays] = useState(PUBLIC_DAYS);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [adCards, setAdCards] = useState<RewardCard[]>([]);
  const [useAdCard, setUseAdCard] = useState(false);
  const [railAds, setRailAds] = useState<RailAd[]>([]);
  const [railSlots, setRailSlots] = useState(SLOTS_PER_SIDE);
  const [campaign, setCampaign] = useState<AdCampaignInfo | null>(null);

  const tiers = data?.tiers?.length ? data.tiers : DEFAULT_TIERS;
  const slotsPerSide = Math.max(1, Math.min(SLOTS_PER_SIDE, railSlots || SLOTS_PER_SIDE));
  const selectedTier = slotPick ? tierForPos(tiers, slotPick.pos) : tiers[0] || DEFAULT_TIERS[0];
  const packages = selectedTier.packages;
  const pkg = pickPackage(packages, days);
  const hasSlot = !!slotPick;
  const hasAdCard = adCards.length > 0;
  const usingCard = useAdCard && hasAdCard;
  const campaignOn = !!campaign && campaign.active;
  const first50 = campaignOn && campaign ? campaign.first50 : null;
  const first50EligibleFor7 = !!first50 && first50.eligible && !usingCard && first50.remaining > 0;
  const first50Applies = first50EligibleFor7 && pkg.days === first50!.days;
  const activePrice = usingCard ? 0 : first50Applies ? Math.round(pkg.price * first50.discount) : pkg.price;
  const bookDays = usingCard ? PUBLIC_DAYS : pkg.days;
  const bonusDays = campaignOn && campaign
    ? usingCard
      ? campaign.cardBonusDays
      : Number(campaign.bonusDays[String(bookDays)] || 0)
    : 0;
  const totalShowDays = bookDays + bonusDays;
  const campaignEndText = campaign
    ? (() => {
        const d = new Date(campaign.endsAt);
        return Number.isNaN(d.getTime())
          ? ""
          : en
            ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
            : `${d.getMonth() + 1}月${d.getDate()}日`;
      })()
    : "";
  const sideLabel = slotPick
    ? slotPick.side === "left"
      ? en
        ? "left rail"
        : "左侧栏"
      : en
        ? "right rail"
        : "右侧栏"
    : "";
  const slotText = slotPick ? posLabel(slotPick.side, slotPick.pos, en) : "";
  const options = data?.options || [];
  const pickedOption = options.find((o) => optionKey(o) === picked) || null;
  const kindCounts: Record<TargetType, number> = {
    product: options.filter((o) => (o.type || "product") === "product").length,
    developer: options.filter((o) => o.type === "developer").length,
    event: options.filter((o) => o.type === "event").length,
    bounty: options.filter((o) => o.type === "bounty").length,
  };
  const kindOptions = options.filter((o) => (o.type || "product") === kind);

  const loadCampaign = useCallback(async () => {
    try {
      /* 用统一网络层：会带上 X-Solhub-Session 令牌，后端才能识别当前账号的首投资格 */
      const r = await request(`${base()}/sponsor/campaign`, { cache: "no-store" }, { retries: 1 });
      const d = r.ok ? await r.json() : null;
      if (d && d.campaign) setCampaign(d.campaign);
    } catch {
      /* 活动信息加载失败不影响正常购买 */
    }
  }, []);

  const loadRailAds = useCallback(async () => {
    try {
      const r = await fetch(`${base()}/sponsor/active`, { cache: "no-store" });
      const d = r.ok ? await r.json() : null;
      if (d && Array.isArray(d.ads)) setRailAds(d.ads.filter((a: RailAd) => a && a.name));
      if (d && Number(d.slots) > 0) setRailSlots(Math.min(SLOTS_PER_SIDE, Math.max(1, Number(d.slots))));
    } catch {
      /* 预览加载失败时仍可用空位选择 */
    }
  }, []);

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
      /* 从「我的产品 → 投成赞助卡」或赞助栏空位跳来时带 ?slug= / ?side=&pos=，自动预选 */
      try {
        const sp = new URLSearchParams(window.location.search);
        const wanted = sp.get("slug") || "";
        const hit = wanted ? products.find((o) => o.slug === wanted) : null;
        if (hit) {
          setKind("product");
          setPicked(optionKey(hit));
        }
        const qSide = sp.get("side");
        const qPos = Math.floor(Number(sp.get("pos")));
        if ((qSide === "left" || qSide === "right") && Number.isFinite(qPos) && qPos >= 1 && qPos <= SLOTS_PER_SIDE) {
          setSlotPick({ side: qSide, pos: qPos });
        }
      } catch {
        /* 地址栏解析失败就保持未选 */
      }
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
    void loadRailAds();
    void loadCampaign();
  }, [load, loadRailAds, loadCampaign]);

  const buy = async () => {
    if (!pickedOption || !slotPick || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await request(`${base()}/sponsor/buy`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetType: pickedOption.type || "product",
          slug: pickedOption.slug,
          side: slotPick.side,
          pos: slotPick.pos,
          days: usingCard ? PUBLIC_DAYS : pkg.days,
          ...(usingCard && adCards[0] ? { cardId: adCards[0].id } : {}),
        }),
      }, { retries: 0 });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; balance?: number; code?: string };
      if (!res.ok || !json.ok) {
        setMsg({ tone: "warn", text: json.error || (en ? "Purchase failed." : "购买失败，请稍后重试。") });
        if (res.status === 402 || /积分不够|积分不足|not enough/i.test(json.error || "")) {
          openTopUp({ need: activePrice, have: typeof json.balance === "number" ? json.balance : data?.balance, reason: en ? "Sponsored slot" : "投放赞助位", locale });
        }
        /* 位置刚被别人买走：清掉已选位置并刷新两栏预览，让用户重新选空位 */
        if (res.status === 409) {
          if (json.code === "ads_pos_taken") setSlotPick(null);
          void loadRailAds();
        }
        return;
      }
      setMsg({
        tone: "ok",
        text: usingCard
          ? en
            ? `Slot is live — your 7-day sponsor card was used (no points deducted), now showing at ${slotText}${bonusDays ? ` for ${totalShowDays} days (+${bonusDays} bonus)` : ""}.`
            : `投放成功，已使用赞助 7 天投放卡（未扣积分），卡片已显示在${slotText}${bonusDays ? `（活动加赠 ${bonusDays} 天，共 ${totalShowDays} 天）` : ""}。`
          : en
            ? `Slot is live — it now shows at ${slotText} for ${totalShowDays} days${bonusDays ? ` (${bookDays} + ${bonusDays} bonus)` : ""}.`
            : `投放成功，卡片会在${slotText}展示 ${totalShowDays} 天${bonusDays ? `（${bookDays} 天 + 活动加赠 ${bonusDays} 天）` : ""}。`,
      });
      setPicked("");
      setSlotPick(null);
      /* 清掉地址栏里的选位参数，避免重新拉取时又选中刚买下的位置 */
      try {
        window.history.replaceState(null, "", window.location.pathname);
      } catch {
        /* 忽略 */
      }
      await load();
      void loadRailAds();
      void loadCampaign();
      fetchRewards()
        .then((d) => setAdCards((d.inventory?.cards || []).filter((c) => c.item === "ad7" && !c.used)))
        .catch(() => {});
    } catch {
      setMsg({ tone: "warn", text: en ? "Network error." : "网络错误，请重试。" });
    } finally {
      setBusy(false);
    }
  };

  const campaignBanner = campaignOn && campaign ? (
    <div className="mb-4 rounded-[14px] border border-accent/30 bg-accent/[0.06] px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-display text-[14px] font-bold text-foreground">
          {en ? "New Year First-Sponsor Campaign" : "新年首投季"}
          <span className="ml-2 text-[11px] font-medium text-accent">{en ? "Dec 28 – Jan 7" : "12/28 – 1/7"}</span>
        </p>
        <a href={p("/campaign/", locale)} className="text-[11.5px] font-medium text-accent hover:underline">
          {en ? "Campaign rules →" : "查看活动规则 →"}
        </a>
      </div>
      <ul className="mt-1.5 space-y-0.5 text-[12px] leading-5 text-foreground/80">
        <li>
          · {en
            ? `First sponsorship: 50% off the 7-day plan (top 900 / front 750 / standard 600 pts), first ${campaign.first50.total} only — ${campaign.first50.remaining} left.`
            : `首投 5 折：7 天档半价（顶部 900 / 靠前 750 / 标准 600 积分），限前 ${campaign.first50.total} 名，还剩 ${campaign.first50.remaining} 名${state === "ready" && first50 && !first50.eligible ? "（当前账号不满足首投资格）" : ""}。`}
        </li>
        <li>· {en ? "Buy 15 days get +5 days (20 total); buy 30 days get +12 days (42 total)." : "买 15 天送 5 天（实得 20 天），买 30 天送 12 天（实得 42 天）。"}</li>
        <li>· {en ? "Use a 7-day sponsor card during the campaign for +3 extra days (10 total)." : "活动期间用 7 天投放卡投放，再送 3 天（实得 10 天）。"}</li>
      </ul>
    </div>
  ) : null;

  const publicInfo = (
    <div>
      {campaignBanner}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Price" : "价格"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">
            {PUBLIC_PRICE}
            <span className="ml-1 text-[11px] font-medium text-muted-foreground">{en ? `pts / ${PUBLIC_DAYS} days` : `积分 / ${PUBLIC_DAYS} 天起`}</span>
          </p>
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
            {en ? "Top 1,800 · Front 1,500 · Standard 1,200 (7d)" : "顶部首位 1800 · 靠前位 1500 · 标准位 1200（7 天）"}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Where" : "展示位置"}</p>
          <p className="mt-1 text-[13px] font-semibold text-foreground">{en ? "Left or right rail, 6 fixed slots each" : "全站左栏 / 右栏，各 6 个固定位置"}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{en ? "Click a slot to select; higher costs more" : "点击空位自由选位，越靠上越贵"}</p>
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
          <li>{en ? "2. Click any empty slot in the left or right rail preview to choose your position (1 = top, most valuable). Prices: Top 1,800 / 3,200 / 5,600 · Front 1,500 / 2,700 / 4,800 · Standard 1,200 / 2,200 / 3,900 points for 7 / 15 / 30 days, or use a 7-day sponsor card." : "2. 在左侧或右侧栏预览中点击空位选择位置（每栏 1–6 格，1 在最上方、价格最高）：顶部首位 1800 / 3200 / 5600、靠前推荐位 1500 / 2700 / 4800、标准位 1200 / 2200 / 3900 积分（7 / 15 / 30 天），或使用「赞助 7 天投放卡」免费抵扣。"}</li>
          <li>{en ? "3. Positions are fixed and do not move up: each slot fits one active card, and empty slots stay for sale. The card appears in your chosen slot across the site; on phones it shows in the horizontal Sponsored picks strip — always marked “Sponsored”." : "3. 位置固定不上移：每格同一时间只放一张在投卡，空位继续待售。卡片会在全站对应栏的所选格位展示；手机与窄窗口（宽度不足 1024px）也会在内容区「赞助推荐」横向条展示，并明确标注「赞助」。"}</li>
          <li>{en ? "4. Paid slots never change organic product ranking or buy a verified badge." : "4. 付费赞助不改变自然产品排名，也买不到「已核验」徽章。"}</li>
        </ol>
        <div className="border-t border-border bg-secondary/30 px-5 py-4 text-[12px] leading-6 text-muted-foreground">
          <p className="font-semibold text-foreground">{en ? "What you get" : "展示说明与预期"}</p>
          <ul className="mt-1.5 space-y-1">
            <li>{en ? "Placement: the left or right sponsor rail on Home, Products, Community, Events, Developers and My points pages (6 fixed slots per rail per page; prices vary by slot height, left and right cost the same); on phones and narrow windows under 1024px, a horizontal Sponsored picks strip shows cards from both rails, ordered from higher slots first." : "展示位置：首页、产品、社区、活动、开发者、我的积分等页面的左侧栏或右侧栏（每栏 6 个固定位置；按上下位置分档定价，左右同价）；手机与窄窗口（宽度不足 1024px）在内容区顶部以「赞助推荐」横向条展示，位置靠前的卡片优先出现。"}</li>
            <li>{en ? "Duration: 7, 15 or 30 days from booking, then automatically removed; renew anytime at the same slot price." : "展示时长：可选 7 / 15 / 30 天，投放后连续展示，到期自动下架，可按同一位置价格随时续投。"}</li>
            <li>{en ? "Card: icon / avatar / event cover / bounty title, name, one-line pitch and a direct link, always labeled “Sponsored”; the button reads Visit, View profile, View event or View bounty to match what you feature." : "卡片样式：产品图标 / 头像 / 活动封面 / 悬赏标题、名称、一句话介绍与直达链接，始终标注「赞助」；按钮会按类型显示「访问 / 查看主页 / 查看活动 / 查看悬赏」。"}</li>
            <li>{en ? "Clicks: each card records first-party clicks, visible in “My sponsors” (same visitor deduplicated for 10 minutes). Actual views depend on page traffic; no guaranteed impressions are sold." : "点击统计：每张赞助卡会记录站内真实点击，可在「我的赞助」查看（同一访客 10 分钟内去重）。实际曝光取决于页面访问量，不承诺固定曝光量。"}</li>
          </ul>
        </div>
      </section>
    </div>
  );

  /* 两栏在投卡按位置建索引：有 pos 的按 pos，老数据没 pos 的按顺序补进空位 */
  const railMapFor = (side: "left" | "right") => {
    const map = new Map<number, RailAd>();
    const list = railAds.filter((a) => (a.side === "left" ? "left" : "right") === side);
    for (const a of list) {
      const pos = Math.floor(Number(a.pos));
      if (pos >= 1 && pos <= slotsPerSide && !map.has(pos)) map.set(pos, a);
    }
    let next = 1;
    for (const a of list) {
      if (map.get(Math.floor(Number(a.pos))) === a) continue;
      while (map.has(next)) next++;
      if (next <= slotsPerSide) {
        map.set(next, a);
        next++;
      }
    }
    return map;
  };
  const railMaps = { left: railMapFor("left"), right: railMapFor("right") };

  /* 单个位置卡片：已售显示在投广告；选中显示「你的卡片」；空位可点击选位 */
  const renderPosCard = (side: "left" | "right", pos: number, ad: RailAd | undefined, mobile: boolean) => {
    const selected = !!slotPick && slotPick.side === side && slotPick.pos === pos;
    const tier = tierForPos(tiers, pos);
    const box = `card relative flex flex-col overflow-hidden text-left ${
      mobile ? "h-[160px] w-[192px] shrink-0 snap-start" : "h-full min-h-0 w-full"
    }`;

    if (ad) {
      return (
        <div key={`${side}-${pos}-ad`} className={box}>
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
            <span className="rounded-full border border-border px-1.5 py-px">{en ? `Slot ${pos}` : `第 ${pos} 位`}</span>
            {ad.ownerHandle && <span className="truncate">@{ad.ownerHandle}</span>}
          </div>
        </div>
      );
    }

    if (selected) {
      return (
        <div key={`${side}-${pos}-sel`} className={`${box} border-accent/60 ring-2 ring-accent/15`}>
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
            <span className="rounded-full border border-accent/40 px-1.5 py-px text-accent">{en ? `Slot ${pos}` : `第 ${pos} 位`}</span>
            <span className="truncate">{en ? `${totalShowDays} days` : `展示 ${totalShowDays} 天`}</span>
          </div>
        </div>
      );
    }

    const fromPrice = tier.packages.find((x) => x.days === PUBLIC_DAYS)?.price ?? PUBLIC_PRICE;
    return (
      <button
        key={`${side}-${pos}-sale`}
        type="button"
        onClick={() => setSlotPick({ side, pos })}
        className={`${box} group cursor-pointer border-dashed bg-card/60 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/50`}
        aria-label={`${posLabel(side, pos, en)} · ${tierLabel(tier.key, en)}`}
      >
        <div className="flex flex-1 flex-col px-2.5 pb-1.5 pt-2">
          <div className="mb-1 flex items-start gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-dashed border-border text-muted-foreground">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-bold leading-[1.25] text-foreground">
                {en ? "Your card here" : "你的产品在这里"}
              </p>
              <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-[1.35] text-muted-foreground">
                {tierLabel(tier.key, en)} · {en ? `${fromPrice} pts / 7d` : `7 天 ${fromPrice} 积分`}
              </p>
            </div>
          </div>
          <span className="mt-auto inline-flex items-center gap-0.5 self-start text-[10.5px] font-medium text-muted-foreground transition-colors group-hover:text-accent">
            {en ? "Select this slot" : "点击选择这个位置"}
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-auto flex items-center justify-between border-t border-dashed border-border px-2.5 py-0.5 text-[9.5px] text-muted-foreground">
          <span className="rounded-full border border-border px-1.5 py-px">{en ? `Slot ${pos}` : `第 ${pos} 位`}</span>
          <span className="truncate">{en ? "Available" : "待售"}</span>
        </div>
      </button>
    );
  };

  const desktopRail = (side: "left" | "right") => {
    const map = railMaps[side];
    return (
      <aside
        className="hidden lg:sticky lg:top-4 lg:flex lg:w-[176px] lg:shrink-0 lg:flex-col xl:w-[206px]"
        aria-label={en ? (side === "left" ? "Left rail preview" : "Right rail preview") : side === "left" ? "左栏预览" : "右栏预览"}
      >
        <div className="flex h-[calc(100dvh-2rem)] flex-col">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="font-display text-[13px] font-bold text-foreground">
              {side === "left" ? (en ? "Left rail" : "左栏预览") : en ? "Right rail" : "右栏预览"}
            </p>
            <span className="text-[10.5px] text-muted-foreground">{en ? "Click an empty slot" : "点击空位选位"}</span>
          </div>
          <div
            className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]"
            style={{ gridTemplateRows: `repeat(${slotsPerSide}, minmax(104px, 1fr))` }}
          >
            {Array.from({ length: slotsPerSide }, (_, i) => renderPosCard(side, i + 1, map.get(i + 1), false))}
          </div>
        </div>
      </aside>
    );
  };

  const mobileRailPicker = (
    <div className="mb-4 lg:hidden">
      <div className="overflow-hidden card">
        <div className="border-b border-border bg-secondary/30 px-3.5 py-2.5">
          <p className="font-display text-[13px] font-bold text-foreground">
            {en ? "Pick a slot (tap an empty card)" : "选择投放位置（点击空位）"}
          </p>
          <p className="mt-0.5 text-[11.5px] leading-5 text-muted-foreground">
            {slotPick
              ? en
                ? `Selected: ${slotText} · ${tierLabel(selectedTier.key, en)}`
                : `已选：${slotText}（${tierLabel(selectedTier.key, en)}）`
              : en
                ? "Tap any empty slot in the Left / Right rails below — higher slots cost more."
                : "点击下方左栏或右栏的任意空位即可选位，越靠上价格越高。"}
          </p>
        </div>
        <div className="space-y-3 p-3">
          {(["left", "right"] as const).map((side) => (
            <div key={side}>
              <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
                {side === "left" ? (en ? "Left rail" : "左栏") : en ? "Right rail" : "右栏"}
              </p>
              <div className="flex snap-x gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
                {Array.from({ length: slotsPerSide }, (_, i) =>
                  renderPosCard(side, i + 1, railMaps[side].get(i + 1), true),
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  const withRails = (main: ReactNode) => (
    <div className="lg:flex lg:items-start lg:gap-3 xl:gap-5">
      {desktopRail("left")}
      <div className="mx-auto w-full min-w-0 max-w-3xl lg:mx-0 lg:flex-1">{main}</div>
      {desktopRail("right")}
    </div>
  );

  if (state === "loading") {
    return withRails(
      <>
        {mobileRailPicker}
        {publicInfo}
        <p className="mt-4 flex items-center justify-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {en ? "Checking sign-in status…" : "正在确认登录状态…"}
        </p>
      </>,
    );
  }

  if (state === "guest") {
    return withRails(
      <>
        {mobileRailPicker}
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
      </>,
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

  const enough = usingCard || data.balance >= activePrice;
  const active = data.ads.filter((a) => new Date(a.endAt).getTime() > Date.now());

  const main = (
    <>
      {mobileRailPicker}
      {campaignBanner}
      {/* 价格 / 余额 */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Price" : "价格"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">
            {hasSlot ? activePrice : "—"}
            <span className="ml-1 text-[11px] font-medium text-muted-foreground">
              {hasSlot ? (en ? `pts / ${bookDays} days` : `积分 / ${bookDays} 天`) : en ? "pick a slot first" : "先选位置"}
            </span>
            {hasSlot && first50Applies && (
              <span className="ml-2 text-[11px] font-medium text-muted-foreground line-through">
                {pkg.price.toLocaleString("en-US")}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {hasSlot && slotPick
              ? `${tierLabel(selectedTier.key, en)} · ${slotText}${bonusDays > 0 ? (en ? ` · +${bonusDays} bonus days (${totalShowDays} total)` : ` · 送 ${bonusDays} 天，共展示 ${totalShowDays} 天`) : ""}${first50Applies ? (en ? " · First sponsorship 50% off" : " · 首投 5 折已生效") : ""}`
              : en
                ? "Top 1,800 · Front 1,500 · Standard 1,200 (7d)"
                : "顶部 1800 · 靠前 1500 · 标准 1200（7天）"}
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

      {slotPick ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-accent/30 bg-accent/[0.05] px-3.5 py-2.5 text-[12px] leading-5 text-foreground">
          <span>
            {en ? "Selected slot: " : "已选位置："}
            <strong>{slotText}</strong> · {tierLabel(selectedTier.key, en)}
            <span className="ml-1 text-muted-foreground">
              {en ? "(click another empty slot to change)" : "（点其他空位可更换）"}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setSlotPick(null)}
            className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {en ? "Clear" : "取消选择"}
          </button>
        </div>
      ) : (
        <div className="mt-3 flex items-start gap-1.5 rounded-[10px] border border-border bg-secondary/40 px-3.5 py-2.5 text-[12px] leading-5 text-muted-foreground">
          <Megaphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
          {en
            ? "Click any empty slot in the Left / Right rail previews to choose where your card shows. Higher slots cost more; prices below update for the selected slot."
            : "请在左侧或右侧栏预览中点击一个空位选择投放位置；越靠上价格越高，下方套餐价格会随所选位置更新。"}
        </div>
      )}

      {/* 手机 / 平板没有预览栏，用一行文字说明展示位置 */}
      <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground lg:hidden">
        <Megaphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
        {en
          ? `Desktop: your chosen slot in the selected rail. Phones: the Sponsored picks strip across the site for ${totalShowDays} days — always labeled “Sponsored”.`
          : `桌面端展示在所选栏对应格位；手机端会在全站「赞助推荐」横向条展示，持续 ${totalShowDays} 天，始终标注「赞助」。`}
      </p>

      {slotPick && !enough && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-[12px] leading-5 text-warning">
          <span>
            {en
              ? `You need ${activePrice - data.balance} more points (balance ${data.balance.toLocaleString("en-US")}).`
              : `还差 ${activePrice - data.balance} 积分（当前 ${data.balance.toLocaleString("en-US")}）。`}
          </span>
          <button
            type="button"
            onClick={() => openTopUp({ need: activePrice, have: data.balance, reason: en ? "Sponsored slot" : "投放赞助位", locale })}
            className="shrink-0 rounded-full border border-warning/50 px-2.5 py-1 text-[11px] font-medium text-warning hover:bg-warning/10"
          >
            {en ? "Top up points" : "充值积分"}
          </button>
        </div>
      )}

      {/* 选投放时长：价格随所选位置档位变化 */}
      <section className="mt-4 overflow-hidden card">
        <div className="border-b border-border bg-secondary/30 px-5 py-3.5">
          <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Choose duration" : "选择投放时长"}</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {slotPick
              ? en
                ? `${slotText} · ${tierLabel(selectedTier.key, en)} — prices below are for this slot. Longer plans cost less per day.`
                : `当前位置：${slotText}（${tierLabel(selectedTier.key, en)}），以下为对应报价；时间越长越划算，到期自动下架。`
              : en
                ? "Prices below use the top slot as an example and update once you pick a slot. Higher slots cost more."
                : "先点击空位选择位置；下方暂以顶部首位为例，选好位置后自动切换为该位置报价。"}
          </p>
        </div>
        <div className="grid gap-2 p-4 sm:grid-cols-3">
          {packages.map((p) => {
            const on = bookDays === p.days;
            const lockedByCard = usingCard && p.days !== 7;
            const pFirst50 = first50EligibleFor7 && p.days === first50?.days;
            const pPrice = pFirst50 ? Math.round(p.price * first50!.discount) : p.price;
            const pBonus = campaignOn && campaign
              ? usingCard
                ? p.days === 7
                  ? campaign.cardBonusDays
                  : 0
                : Number(campaign.bonusDays[String(p.days)] || 0)
              : 0;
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
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13px] font-bold text-foreground">{en ? `${p.days} days` : `${p.days} 天`}</span>
                  {pFirst50 && (
                    <span className="rounded-full bg-accent/10 px-1.5 py-px text-[10px] font-semibold leading-4 text-accent">
                      {en ? "First 50% off" : "首投 5 折"}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 flex flex-wrap items-baseline gap-1.5">
                  <span className="font-display text-[16px] font-extrabold text-accent">
                    {pPrice.toLocaleString("en-US")}
                    <span className="ml-1 text-[11px] font-medium text-muted-foreground">{en ? "pts" : "积分"}</span>
                  </span>
                  {pFirst50 && (
                    <span className="text-[11px] font-medium text-muted-foreground line-through">{p.price.toLocaleString("en-US")}</span>
                  )}
                </span>
                {pBonus > 0 && (
                  <span className="mt-0.5 block text-[11px] font-medium leading-4 text-success">
                    {en ? `+${pBonus} bonus days (${p.days + pBonus} total)` : `送 ${pBonus} 天，共 ${p.days + pBonus} 天`}
                  </span>
                )}
                {estClicksText(selectedTier.key, p.days, en) && (
                  <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                    {estClicksText(selectedTier.key, p.days, en)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="border-t border-border px-5 py-3 text-[11px] leading-5 text-muted-foreground">
          {en
            ? "Estimated clicks are based on recent site traffic, a 0.5%–2% click-through rate and slot visibility — for reference only, not a guarantee. Actual clicks are shown in My sponsors."
            : "预计点击基于近 30 天站内流量、0.5%–2% 点击率与位置曝光差异估算，仅供参考、不构成承诺；实际以「我的赞助」里的真实点击统计为准。"}
        </p>
      </section>

      {/* 选投放内容：产品 / 开发者主页 / 活动 / 悬赏 */}
      <section className="mt-4 overflow-hidden card">
        <div className="border-b border-border bg-secondary/30 px-5 py-3.5">
          <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "Pick what to feature" : "选择要投放的内容"}</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {en
              ? "Feature your own listed product, your developer profile, an approved event that has not ended, or your open bounty."
              : "可以投放自己名下的已收录产品、自己的开发者主页、已通过且未结束的活动，或自己发布且仍在招募中的悬赏。"}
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
              if (e.target.checked) setDays(PUBLIC_DAYS);
            }}
            className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
          />
          <span className="min-w-0">
            <span className="block font-semibold text-foreground">
              {en ? `Use a 7-day sponsor card (you have ${adCards.length})` : `使用赞助 7 天投放卡（你有 ${adCards.length} 张）`}
            </span>
            <span className="block text-[11px] text-muted-foreground">
              {en ? "Free 7-day slot — no points deducted (7-day plan only)." : "仅支持 7 天档，不扣积分，卡会即时标记为已使用。"}
              {campaignOn && campaign ? (en ? ` Campaign: +${campaign.cardBonusDays} extra days (${7 + campaign.cardBonusDays} total).` : `活动期间再送 ${campaign.cardBonusDays} 天（实得 ${7 + campaign.cardBonusDays} 天）。`) : ""}
              {" · "}
              <a className="text-accent hover:underline" href="/wallet/#benefits">{en ? "My benefits" : "我的权益"}</a>
            </span>
          </span>
        </label>
      )}

      <button
        type="button"
        onClick={() => void buy()}
        disabled={!picked || !slotPick || busy || !enough}
        className="btn btn-accent mt-4 btn-lg w-full gap-1.5 text-sm disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
        {!slotPick
          ? en
            ? "Pick a slot first"
            : "请先点击空位选择投放位置"
          : usingCard
            ? en
              ? `Book 7 days${bonusDays > 0 ? ` (+${bonusDays} bonus, ${totalShowDays} total)` : ""} · ${slotText} · free`
              : `投放 7 天${bonusDays > 0 ? `（送 ${bonusDays} 天，共 ${totalShowDays} 天）` : ""} · ${slotText} · 免费`
            : en
              ? `Book ${pkg.days} days${bonusDays > 0 ? ` (+${bonusDays} bonus, ${totalShowDays} total)` : ""} · ${slotText} · ${activePrice} points`
              : `投放 ${pkg.days} 天${bonusDays > 0 ? `（送 ${bonusDays} 天，共 ${totalShowDays} 天）` : ""} · ${slotText} · 扣 ${activePrice} 积分`}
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
              const loc = a.pos ? posLabel(a.side === "left" ? "left" : "right", a.pos, en) : "";
              return (
                <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                  <Sparkles className={`h-4 w-4 shrink-0 ${live ? "text-accent" : "text-muted-foreground"}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{a.name}</span>
                  {loc && <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{loc}</span>}
                  <span className={`shrink-0 text-[12px] ${live ? "text-success" : "text-muted-foreground"}`}>
                    {live ? (en ? `until ${dayText(a.endAt, en)}` : `至 ${dayText(a.endAt, en)}`) : en ? "ended" : "已结束"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );

  return withRails(main);
}

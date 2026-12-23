import { useEffect, useState } from "react";
import { ArrowUpRight, Coins, Plus, Rocket, Sparkles, Users } from "lucide-react";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 右栏赞助位（全站带右栏的页面共用：产品 / 活动 / 开发者）
 *
 * 只做展示：读 /sponsor/active，把当前在投的广告渲染成卡片；剩下的位置
 * 全部用「你的产品在这里」的空白赞助卡铺满，不混其它内容。
 *
 * 宽度固定 240px 且只在 lg 以上出现 —— 主内容区不被压窄，
 * 手机端整块隐藏（广告不该占手机首屏）。
 */

/** 右栏固定 6 张卡（含已投放的）：后端最多 5 个可售位；
 *  空位最多保留 2 个「待售」卡，其余用站内推荐卡（house ads）补满。 */
const FILL_COUNT = 6;
const SALE_SLOTS = 2;

interface Ad {
  id: string;
  name: string;
  desc: string;
  /** 英文介绍：英文 / 日 / 韩站用这份，没填回落 desc */
  descEn?: string;
  icon: string;
  url: string;
  ownerHandle: string;
}

export default function AdRail({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [ads, setAds] = useState<Ad[]>([]);
  const [price, setPrice] = useState(1800);
  const [days, setDays] = useState(7);
  const [slots, setSlots] = useState(5);

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetch(`${base()}/sponsor/active`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!alive || !data) return;
          if (Array.isArray(data.ads)) setAds(data.ads.filter((a: Ad) => a && a.name));
          if (Number(data.price) > 0) setPrice(Number(data.price));
          if (Number(data.days) > 0) setDays(Number(data.days));
          if (Number(data.slots) > 0) setSlots(Number(data.slots));
        })
        .catch(() => {});
    };
    load();
    /* 位置被别人买走 / 自己刚买完，切回这个标签页时自动补上新位置 */
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const shownAds = ads.slice(0, FILL_COUNT);
  const remainingSlots = Math.max(0, FILL_COUNT - shownAds.length);
  const saleSlots = Math.min(SALE_SLOTS, remainingSlots);
  const houseSlots = Math.max(0, remainingSlots - saleSlots);
  const houseAds = [
    {
      icon: Rocket,
      title: en ? "Submit your product" : "免费提交产品",
      desc: en ? "First 3 listings free — live once the link opens" : "前 3 个产品免费收录，链接可访问即上线",
      href: p("/submit/", locale),
      cta: en ? "Submit now" : "提交产品",
    },
    {
      icon: Coins,
      title: en ? "Boost for 24h" : "积分助推 24h",
      desc: en ? "From 600 points — pinned with a boost flame" : "600 积分起，助推期间带小火苗置顶",
      href: p("/world/?tab=launchpad", locale),
      cta: en ? "Open launchpad" : "去发射台",
    },
    {
      icon: Users,
      title: en ? "Join SolHub" : "加入初创玩家",
      desc: en ? "Create a developer profile and light up your badge" : "注册开发者账号，完善资料并点亮认证",
      href: p("/join/", locale),
      cta: en ? "Join free" : "免费加入",
    },
  ];

  /* 短页面（如世界页空态）主栏还没一屏高：aside 保底一屏高，把整行撑开，
     右栏六张卡才能真正铺满一屏，不会压在页脚上。 */
  return (
      <aside
        className="hidden w-[240px] shrink-0 self-stretch lg:flex lg:min-h-[calc(100dvh-2rem)] lg:flex-col"
        aria-label={en ? "Sponsored" : "赞助位"}
      >
        {/* 独立滚动区：内容超高时这一栏自己滚，滚到底再把剩余滚动交给页面。
            这里**不能加 overscroll-contain** —— 它会让滚轮锁在这一栏里，
            而赞助卡不满一屏（实测 scrollHeight === clientHeight）时这一栏
            根本滚不动，结果就是鼠标落在右栏、整页一点不动，看着像卡死。 */}
        {/* 固定 6 行等高（每行最低 122px，正好容纳一张广告卡的全部内容）：
            不管这行是已投广告、待售位还是站内推荐，高度都完全一样；
            视口够高时 6 行均分一屏、底部不留白，视口太矮时这一栏内部滚动，卡片不变形。 */}
        <div className="sticky top-4 grid h-[calc(100dvh-2rem)] grid-cols-1 grid-rows-[repeat(6,minmax(122px,1fr))] gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
          {shownAds.map((ad) => {
            /* 赞助卡文字跟着站点语言走：英文/日/韩读 descEn，简繁读中文原稿 */
            const descText = en ? ad.descEn || ad.desc : ad.desc;
            return (
              <div key={ad.id} className="card relative flex h-full min-h-0 flex-col overflow-hidden">
                <span className="absolute right-2 top-2 z-10 rounded-full border border-border bg-background/85 px-1.5 py-px text-[9px] font-medium leading-4 text-muted-foreground backdrop-blur">
                  {en ? "Sponsored" : "赞助"}
                </span>
                <div className="flex flex-1 flex-col px-3 pb-2 pt-2.5">
                  <div className="mb-1.5 flex items-start gap-2">
                    {ad.icon ? (
                      <img
                        src={ad.icon}
                        alt=""
                        loading="lazy" decoding="async"
                        className="h-8 w-8 shrink-0 rounded-[10px] border border-border bg-card object-cover"
                      />
                    ) : (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary text-[12px] font-bold text-foreground/70">
                        {ad.name.slice(0, 1)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-bold leading-[1.3] text-foreground">{ad.name}</p>
                      <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.4] text-muted-foreground">{descText}</p>
                    </div>
                  </div>
                  <a
                    href={ad.url}
                    className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-full bg-foreground text-[11px] font-medium text-background transition-opacity hover:opacity-85"
                  >
                    {en ? "Visit" : "访问"}
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <div className="mt-auto flex items-center justify-between border-t border-border px-3 py-1 text-[10px] text-muted-foreground">
                  <span className="rounded-full border border-border px-1.5 py-px">{en ? "Sponsored" : "赞助"}</span>
                  {ad.ownerHandle && <span className="truncate">@{ad.ownerHandle}</span>}
                </div>
              </div>
            );
        })}

        {/* 空白赞助卡铺满右栏：结构与尺寸跟广告卡完全一致（图标位 + 标题 + 两行说明 + 按钮 + 底栏），
            同一行里无论有没有卖掉，高度都由网格行固定，不会一张大一张小。 */}
        {Array.from({ length: saleSlots }, (_, i) => (
          <a
            key={`slot-${i}`}
            href={p("/sponsor/", locale)}
            className="card group flex h-full min-h-0 flex-col overflow-hidden border-dashed bg-card/60 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/50"
          >
            <div className="flex flex-1 flex-col px-3 pb-2 pt-2.5">
              <div className="mb-1.5 flex items-start gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-border text-muted-foreground">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1 truncate text-[12.5px] font-bold leading-[1.3] text-foreground">
                    {en ? "Your product here" : "你的产品在这里"}
                    <Sparkles className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.4] text-muted-foreground">
                    {en
                      ? `${price} pts / ${days} days · site-wide`
                      : `每周 ${price} 积分 · 全站展示`}
                  </p>
                </div>
              </div>
              <span className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-full bg-accent/10 text-[11px] font-medium text-accent transition-colors group-hover:bg-accent/15">
                {en ? "Get this slot" : "购买这个位置"}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-dashed border-border px-3 py-1 text-[10px] text-muted-foreground">
              <span className="rounded-full border border-border px-1.5 py-px">{en ? "Slot" : "赞助位"}</span>
              <span className="truncate">{en ? "Available" : "待售"}</span>
            </div>
          </a>
        ))}

        {/* 站内推荐（house ads）：不是付费广告，用来替代多余的「待售」空卡 */}
        {Array.from({ length: houseSlots }, (_, i) => {
          const item = houseAds[i % houseAds.length];
          const Icon = item.icon;
          return (
            <a
              key={`house-${i}`}
              href={item.href}
              className="card group flex h-full min-h-0 flex-col overflow-hidden border-border bg-card transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40"
            >
              <div className="flex flex-1 flex-col px-3 pb-2 pt-2.5">
                <div className="mb-1.5 flex items-start gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-accent/25 bg-accent/10 text-accent">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-bold leading-[1.3] text-foreground">{item.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.4] text-muted-foreground">{item.desc}</p>
                  </div>
                </div>
                <span className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-full bg-accent/10 text-[11px] font-medium text-accent transition-colors group-hover:bg-accent/15">
                  {item.cta}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-auto flex items-center justify-between border-t border-border px-3 py-1 text-[10px] text-muted-foreground">
                <span className="rounded-full border border-border px-1.5 py-px">{en ? "Picks" : "推荐"}</span>
                <span className="truncate">SolHub</span>
              </div>
            </a>
          );
        })}
      </div>
    </aside>
  );
}

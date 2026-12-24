import { useEffect, useState } from "react";
import { ArrowUpRight, CalendarDays, Compass, Plus, Rocket, Sparkles, Upload, UserPlus, Users } from "lucide-react";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 右栏固定位（全站带右栏的页面共用：产品 / 活动 / 开发者 / 权益）
 *
 * 只展示：读 /sponsor/active 渲染当前在投的赞助卡；有可售空位时只保留 1 张
 * 「你的产品在这里」赞助位卡（让用户知道能投放），其余位置全部用编辑精选 /
 * 官方内容卡补满。
 *
 * 宽度固定 240px 且只在 lg 以上出现；手机端整块隐藏。
 */

const FILL_COUNT = 6;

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
  const remaining = Math.max(0, FILL_COUNT - shownAds.length);
  /* 折中方案：有可售空位时只恢复 1 张赞助位卡，其余空位继续用编辑精选/官方内容补满 */
  const canSell = shownAds.length < Math.max(1, slots);
  const saleSlots = canSell ? Math.min(1, remaining) : 0;
  const houseSlots = Math.max(0, remaining - saleSlots);

  /* 官方内容 / 编辑精选：替代空赞助位，不带价格 */
  const houseAds = [
    {
      icon: Sparkles,
      title: en ? "Editor's picks" : "编辑精选",
      desc: en ? "Indie products and tools checked by our editors" : "编辑部人工核验过的独立产品与工具",
      href: p("/launches/?sort=ranked", locale),
      cta: en ? "See picks" : "去看精选",
    },
    {
      icon: Rocket,
      title: en ? "Newest listings" : "最新收录",
      desc: en ? "Fresh products, sorted by listing time" : "刚上架的新产品，按收录时间排",
      href: p("/launches/?sort=newest", locale),
      cta: en ? "Browse new" : "逛新品",
    },
    {
      icon: CalendarDays,
      title: en ? "Events & recruiting" : "活动与招募",
      desc: en ? "Official recruiting, contests and meetups" : "官方招募、比赛与线下聚会",
      href: p("/events/", locale),
      cta: en ? "Open events" : "看活动",
    },
    {
      icon: Users,
      title: en ? "Developer directory" : "开发者名录",
      desc: en ? "Meet makers ranked by listed products" : "按收录数排名，发现优秀创作者",
      href: p("/developers/", locale),
      cta: en ? "Open directory" : "逛名录",
    },
    {
      icon: Compass,
      title: en ? "World · Launchpad" : "世界 · 发射台",
      desc: en ? "New indie products land here automatically" : "新产品自动上榜，看看大家在做什么",
      href: p("/world/?tab=launchpad", locale),
      cta: en ? "Open launchpad" : "去发射台",
    },
    {
      icon: Upload,
      title: en ? "Submit your product" : "提交你的产品",
      desc: en ? "First 3 listings free — live once the link opens" : "前 3 个产品免费收录，链接可访问即上线",
      href: p("/submit/", locale),
      cta: en ? "Submit now" : "提交产品",
    },
    {
      icon: UserPlus,
      title: en ? "Join SolHub" : "加入初创玩家",
      desc: en ? "Create a developer profile and light up your badge" : "注册开发者账号，完善资料并点亮认证",
      href: p("/join/", locale),
      cta: en ? "Join free" : "免费加入",
    },
  ];

  return (
    <aside
      className="hidden w-[240px] shrink-0 self-stretch lg:flex lg:min-h-[calc(100dvh-2rem)] lg:flex-col"
      aria-label={en ? "Picks and sponsored" : "精选与赞助"}
    >
      <div className="sticky top-4 grid h-[calc(100dvh-2rem)] grid-cols-1 grid-rows-[repeat(6,minmax(122px,1fr))] gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
        {shownAds.map((ad) => {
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
                      loading="lazy"
                      decoding="async"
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
                  className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-full bg-accent text-[11px] font-medium text-accent-foreground transition-opacity hover:opacity-90"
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
                    {en ? `${price} pts / ${days} days · site-wide` : `每周 ${price} 积分 · 全站展示`}
                  </p>
                </div>
              </div>
              <span className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-full bg-accent text-[11px] font-medium text-accent-foreground transition-opacity group-hover:opacity-90">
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
                <span className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-full border border-border text-[11px] font-medium text-foreground transition-colors group-hover:border-accent/50 group-hover:text-accent">
                  {item.cta}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-auto flex items-center justify-between border-t border-border px-3 py-1 text-[10px] text-muted-foreground">
                <span className="rounded-full border border-border px-1.5 py-px">{en ? "Picks" : "精选"}</span>
                <span className="truncate">SolHub</span>
              </div>
            </a>
          );
        })}
      </div>
    </aside>
  );
}

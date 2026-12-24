import { useEffect, useState } from "react";
import { ArrowUpRight, Plus, Sparkles } from "lucide-react";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 右栏固定位（全站带右栏的页面共用：首页 / 产品 / 活动 / 开发者 / 权益）
 *
 * 整列只放赞助栏：读 /sponsor/active 渲染当前在投的赞助卡；
 * 没卖完的位置全部渲染成「你的产品在这里」可售赞助位卡，不再夹杂官方内容卡。
 * 卡片用紧凑高度（约 102px/张），一屏尽量同时容纳 6 个赞助位。
 *
 * 宽度固定 240px 且只在 lg 以上出现；手机端整块隐藏。
 */

const MAX_SLOTS = 6;
/* 单张卡片的固定行高（px）：6 张 + 5 个 8px 间距 ≈ 652px，常见屏幕一屏能放下 */
const CARD_ROW_PX = 102;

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
  const [slots, setSlots] = useState(6);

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

  const slotCount = Math.min(MAX_SLOTS, Math.max(1, slots));
  const shownAds = ads.slice(0, slotCount);
  const saleSlots = Math.max(0, slotCount - shownAds.length);
  const total = Math.max(1, shownAds.length + saleSlots);

  return (
    <aside
      className="hidden w-[240px] shrink-0 self-stretch lg:flex lg:min-h-[calc(100dvh-2rem)] lg:flex-col"
      aria-label={en ? "Sponsored slots" : "赞助位"}
    >
      <div
        className="sticky top-4 grid max-h-[calc(100dvh-2rem)] grid-cols-1 gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]"
        style={{ gridTemplateRows: `repeat(${total}, ${CARD_ROW_PX}px)` }}
      >
        {shownAds.map((ad) => {
          const descText = en ? ad.descEn || ad.desc : ad.desc;
          return (
            <div key={ad.id} className="card relative flex h-full min-h-0 flex-col overflow-hidden">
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
                    <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-[1.35] text-muted-foreground">{descText}</p>
                  </div>
                </div>
                <a
                  href={ad.url}
                  className="mt-auto flex h-5 w-full items-center justify-center gap-1 rounded-full bg-accent text-[10.5px] font-medium text-accent-foreground transition-opacity hover:opacity-90"
                >
                  {en ? "Visit" : "访问"}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
              <div className="mt-auto flex items-center justify-between border-t border-border px-2.5 py-0.5 text-[9.5px] text-muted-foreground">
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
                    {en ? `${price} pts / ${days} days · site-wide` : `每周 ${price} 积分 · 全站展示`}
                  </p>
                </div>
              </div>
              <span className="mt-auto flex h-5 w-full items-center justify-center gap-1 rounded-full bg-accent text-[10.5px] font-medium text-accent-foreground transition-opacity group-hover:opacity-90">
                {en ? "Get this slot" : "购买这个位置"}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-dashed border-border px-2.5 py-0.5 text-[9.5px] text-muted-foreground">
              <span className="rounded-full border border-border px-1.5 py-px">{en ? "Slot" : "赞助位"}</span>
              <span className="truncate">{en ? "Available" : "待售"}</span>
            </div>
          </a>
        ))}
      </div>
    </aside>
  );
}

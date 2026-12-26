import { useEffect, useState } from "react";
import { ArrowUpRight, Megaphone, Plus } from "lucide-react";
import { p } from "@/lib/paths";
import { loadActive, MAX_SLOTS, type ActiveSponsorData, type SponsorAd } from "@/lib/sponsor-active";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 移动端 / 窄窗口（< lg）赞助位横向条。
 *
 * 桌面端广告分左栏、右栏两列；1039px 以下两列都收起，付费广告会完全没曝光。
 * 这里把左右两栏的在投广告合并成内容区顶部一条横向滑动卡片流（始终标注「赞助」），
 * 末尾留一张待售位卡，没卖完时也能持续招揽投放。
 * lg 以上自动隐藏，交回桌面左右栏。
 */

export default function MobileAdRail({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [ads, setAds] = useState<SponsorAd[]>([]);
  const [slots, setSlots] = useState(MAX_SLOTS);

  useEffect(() => {
    let alive = true;
    const apply = (data: ActiveSponsorData | null) => {
      if (!alive || !data) return;
      setAds(data.ads);
      setSlots(data.slots);
    };
    void loadActive().then(apply);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadActive(true).then(apply);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const slotCount = Math.min(MAX_SLOTS, Math.max(1, slots));
  /* 手机端不分左右栏：左右两侧在投的卡全部合并展示（最多 12 张），付费者都能获得移动端曝光 */
  const shownAds = ads.slice(0, slotCount * 2);

  return (
    <section className="mb-4 lg:hidden" aria-label={en ? "Sponsored picks" : "赞助推荐"}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
          <Megaphone className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          {en ? "Sponsored picks" : "赞助推荐"}
        </p>
        <a
          href={p("/sponsor/", locale)}
          className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-accent"
        >
          {en ? "Advertise here" : "投放赞助位"}
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>

      {shownAds.length === 0 ? (
        <a
          href={p("/sponsor/", locale)}
          className="card group flex items-center gap-3 border-dashed bg-card/60 p-3 transition-colors hover:border-accent/50"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-border text-muted-foreground">
            <Plus className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-bold leading-[1.3] text-foreground">
              {en ? "Your product here" : "你的产品在这里"}
            </span>
            <span className="mt-0.5 block text-[11px] leading-[1.4] text-muted-foreground">
              {en ? "Left / right rail on desktop, this strip on phones" : "桌面左右栏 + 手机端赞助推荐，全站展示"}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-muted-foreground transition-colors group-hover:text-accent">
            {en ? "Book a slot" : "购买这个位置"}
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </a>
      ) : (
        <div className="flex snap-x gap-2.5 overflow-x-auto pb-1 pr-0.5 [scrollbar-width:thin]">
          {shownAds.map((ad) => (
            <div
              key={`m-ad-${ad.id}`}
              className="card relative flex w-[224px] shrink-0 snap-start flex-col overflow-hidden"
            >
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
                  <div className="min-w-0 flex-1 pr-10">
                    <p className="truncate text-[12.5px] font-bold leading-[1.3] text-foreground">{ad.name}</p>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-[1.4] text-muted-foreground">
                      {en ? ad.descEn || ad.desc : ad.desc}
                    </p>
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
          ))}

          {/* 末尾待售位：在投广告后面保留投放入口 */}
          <a
            href={p("/sponsor/", locale)}
            className="card group flex w-[180px] shrink-0 snap-start flex-col overflow-hidden border-dashed bg-card/60 transition-colors hover:border-accent/50"
          >
            <div className="flex flex-1 flex-col justify-center px-3 py-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-dashed border-border text-muted-foreground">
                <Plus className="h-4 w-4" aria-hidden="true" />
              </span>
              <p className="mt-2 text-[12px] font-bold leading-[1.3] text-foreground">
                {en ? "Your product here" : "你的产品在这里"}
              </p>
              <span className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-muted-foreground transition-colors group-hover:text-accent">
                {en ? "Book a slot" : "购买这个位置"}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-dashed border-border px-3 py-1 text-[10px] text-muted-foreground">
              <span className="rounded-full border border-border px-1.5 py-px">{en ? "Slot" : "赞助位"}</span>
              <span className="truncate">{en ? "Available" : "待售"}</span>
            </div>
          </a>
        </div>
      )}
    </section>
  );
}

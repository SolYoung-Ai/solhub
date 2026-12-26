import { useEffect, useState } from "react";
import { ArrowUpRight, Megaphone, Plus } from "lucide-react";
import { p } from "@/lib/paths";
import { loadActive, MAX_SLOTS, type ActiveSponsorData, type SponsorAd } from "@/lib/sponsor-active";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 窄屏 / 手机端兜底赞助条（横向滑动）。
 *
 * 为什么需要：左右固定赞助栏只在够宽时才显示，以前窄窗口和手机完全看不到赞助位，
 * 付费投放等于在这些设备上零曝光。这里在内容顶部补一条横向赞助栏：
 *   - <1024：左右两栏的赞助卡全部合并展示（手机上不再分左右）；
 *   - 1024–1535 及「左栏收起」区间：右栏已固定显示，这里只展示左栏赞助卡；
 *   - 左右固定栏都显示后（≥1536 收起侧栏 / ≥1700）自动隐藏，避免重复。
 * 具体显隐与按 side 过滤由 global.css 的 .sponsor-strip 媒体查询控制。
 */

export default function AdStrip({ locale = "zh" }: { locale?: Locale }) {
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
  const shownAds = ads.slice(0, slotCount * 2);
  /* 两栏都满时不占位；否则在末尾保留一张「你的产品在这里」招租卡 */
  const showCta = shownAds.length < slotCount * 2;

  return (
    <section className="sponsor-strip mb-4 lg:mb-5" aria-label={en ? "Sponsored picks" : "赞助推荐"}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
          <Megaphone className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          {en ? "Sponsored picks" : "赞助推荐"}
        </span>
        <a
          href={p("/sponsor/", locale)}
          className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-accent"
        >
          {en ? "Advertise here" : "投放赞助位"}
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
      <div className="-mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {shownAds.map((ad) => {
          const descText = en ? ad.descEn || ad.desc : ad.desc;
          const side = ad.side === "left" ? "left" : "right";
          return (
            <div
              key={ad.id}
              data-side={side}
              className="card relative flex h-[152px] w-[232px] shrink-0 snap-start flex-col overflow-hidden"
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

        {showCta && (
          <a
            href={p("/sponsor/", locale)}
            className="card group flex h-[152px] w-[232px] shrink-0 snap-start flex-col overflow-hidden border-dashed bg-card/60 transition-all duration-200 hover:border-accent/50"
          >
            <div className="flex flex-1 flex-col px-3 pb-2 pt-2.5">
              <div className="mb-1.5 flex items-start gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-border text-muted-foreground">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] font-bold leading-[1.3] text-foreground">
                    {en ? "Your product here" : "你的产品在这里"}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.4] text-muted-foreground">
                    {en ? "Site-wide placement" : "全站展示"}
                  </p>
                </div>
              </div>
              <span className="mt-auto inline-flex items-center gap-0.5 self-start text-[11px] font-medium text-muted-foreground transition-colors group-hover:text-accent">
                {en ? "Book this slot" : "购买这个位置"}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-dashed border-border px-3 py-1 text-[10px] text-muted-foreground">
              <span className="rounded-full border border-border px-1.5 py-px">{en ? "Slot" : "赞助位"}</span>
              <span className="truncate">{en ? "Available" : "待售"}</span>
            </div>
          </a>
        )}
      </div>
    </section>
  );
}

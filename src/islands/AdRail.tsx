import { useEffect, useState } from "react";
import { ArrowUpRight, Megaphone, Plus } from "lucide-react";
import { p } from "@/lib/paths";
import { adCtaLabel, loadActive, MAX_SLOTS, type ActiveSponsorData, type SponsorAd } from "@/lib/sponsor-active";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 左右栏赞助位（全站带侧栏的页面共用：首页 / 产品 / 社区 / 活动 / 开发者）
 * 赞助卡可投放产品 / 开发者主页 / 活动 / 悬赏（targetType 决定按钮文案与跳转）。
 *
 * 整列只放赞助栏：读 /sponsor/active 渲染当前在投的赞助卡；
 * 没卖完的位置全部渲染成「你的产品在这里」可售赞助位卡，不再夹杂官方内容卡。
 * 6 张卡片按视口高度均分撑满整列（单张最小 104px，窗口过矮时整列滚动）；
 * 待售卡只用文字链，不做醒目的橙色实心按钮。
 *
 * 分级展示（具体显隐在 global.css）：
 *   ≥1700      左栏完整卡片 + 主内容 + 右栏完整卡片
 *   1400–1699  主导航自动收起，三栏完整保留（容器收到 64rem）
 *   1200–1399  左栏收成 72px 图标竖条，悬停/聚焦展开完整卡片浮层；右栏保持 240px
 *   1024–1199  左栏并入右栏（左右广告交替排序填 6 格）
 *   <1024      顶部横向「赞助推荐」条 AdStrip
 */

function interleaveAds(left: SponsorAd[], right: SponsorAd[]): SponsorAd[] {
  const out: SponsorAd[] = [];
  const max = Math.max(left.length, right.length);
  for (let i = 0; i < max; i += 1) {
    if (left[i]) out.push(left[i]);
    if (right[i]) out.push(right[i]);
  }
  return out;
}

export default function AdRail({ locale = "zh", side = "right" }: { locale?: Locale; side?: "left" | "right" }) {
  const en = usesEnglishCopy(locale);
  const [ads, setAds] = useState<SponsorAd[]>([]);
  const [slots, setSlots] = useState(6);

  useEffect(() => {
    let alive = true;
    const apply = (data: ActiveSponsorData | null) => {
      if (!alive || !data) return;
      setAds(data.ads);
      setSlots(data.slots);
    };
    void loadActive().then(apply);
    /* 位置被别人买走 / 自己刚买完，切回这个标签页时自动补上新位置 */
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
  /* 接口同时返回左右两栏在投的卡：左栏只显示 side=left，右栏显示 side=right（老数据没有 side 按右栏算） */
  const sideAds = ads.filter((a) => (a.side === "left" ? "left" : "right") === side);
  const shownAds = sideAds.slice(0, slotCount);
  const saleSlots = Math.max(0, slotCount - shownAds.length);

  /* 1024–1199 左栏收起时右栏合并展示：左右在投广告交替排序，避免某一侧总是排在前面 */
  const leftAds = ads.filter((a) => a.side === "left").slice(0, slotCount);
  const mergedAds = interleaveAds(leftAds, shownAds).slice(0, slotCount);
  const mergedSaleSlots = Math.max(0, slotCount - mergedAds.length);

  const renderCards = (gridAds: SponsorAd[], gridSaleSlots: number) => (
    <>
      {gridAds.map((ad) => {
        const descText = en ? ad.descEn || ad.desc : ad.desc;
        return (
          <div key={ad.id} className="card relative flex h-full min-h-[104px] min-w-0 flex-col overflow-hidden">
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
                {adCtaLabel(ad.targetType, en)}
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

      {Array.from({ length: gridSaleSlots }, (_, i) => (
        <a
          key={`slot-${i}`}
          href={p("/sponsor/", locale)}
          className="card group flex h-full min-h-[104px] min-w-0 flex-col overflow-hidden border-dashed bg-card/60 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/50"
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
      ))}
    </>
  );

  const renderGrid = (gridAds: SponsorAd[], gridSaleSlots: number) => {
    const gridTotal = Math.max(1, gridAds.length + gridSaleSlots);
    return (
      <div
        className="sticky top-4 grid h-[calc(100dvh-2rem)] grid-cols-1 gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]"
        style={{ gridTemplateRows: `repeat(${gridTotal}, minmax(104px, 1fr))` }}
      >
        {renderCards(gridAds, gridSaleSlots)}
      </div>
    );
  };

  if (side === "left") {
    return (
      <>
        <aside className="rail-full flex h-full w-full flex-col" aria-label={en ? "Sponsored slots" : "赞助位"}>
          {renderGrid(shownAds, saleSlots)}
        </aside>

        {/* 1200–1399：左栏收成 72px 图标竖条，悬停/聚焦展开完整卡片浮层 */}
        <aside className="rail-mini relative h-full w-full" aria-label={en ? "Sponsored slots" : "赞助位"}>
          <div className="sticky top-4">
            <div className="rail-mini-inner relative flex flex-col items-center gap-1.5 rounded-[18px] border border-border bg-card/70 p-1.5 shadow-sm">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/10 text-accent" aria-hidden="true">
                <Megaphone className="h-3.5 w-3.5" />
              </span>
              {shownAds.map((ad) => (
                <a
                  key={`mini-${ad.id}`}
                  href={ad.url}
                  title={ad.name}
                  aria-label={ad.name}
                  className="relative flex h-10 w-10 items-center justify-center overflow-hidden rounded-[10px] border border-border bg-card transition-transform hover:scale-105"
                >
                  {ad.icon ? (
                    <img src={ad.icon} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                  ) : (
                    <span className="text-[12px] font-bold text-foreground/70">{ad.name.slice(0, 1)}</span>
                  )}
                </a>
              ))}
              {shownAds.length === 0 && (
                <a
                  href={p("/sponsor/", locale)}
                  title={en ? "Book a slot" : "购买赞助位"}
                  className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-dashed border-border text-muted-foreground transition-colors hover:border-accent/50 hover:text-accent"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </a>
              )}
              {shownAds.length > 0 && saleSlots > 0 && (
                <a
                  href={p("/sponsor/", locale)}
                  title={en ? "Book a slot" : "购买赞助位"}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-dashed border-border text-muted-foreground transition-colors hover:border-accent/50 hover:text-accent"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
              <span className="pt-0.5 text-[9px] font-medium leading-none text-muted-foreground">{en ? "Ads" : "赞助"}</span>

              <div className="rail-mini-pop absolute left-0 top-0 z-50 w-[232px] rounded-[18px] border border-border bg-background/95 p-2 shadow-[0_18px_48px_-18px_rgb(9_9_11/0.35)] backdrop-blur">
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold text-muted-foreground">{en ? "Sponsored" : "赞助位"}</span>
                  <a href={p("/sponsor/", locale)} className="inline-flex items-center gap-0.5 text-[10.5px] text-accent hover:underline">
                    {en ? "Book" : "投放"}
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <div
                  className="grid max-h-[calc(100dvh-5rem)] grid-cols-1 gap-2 overflow-y-auto [scrollbar-width:thin]"
                  style={{ gridTemplateRows: `repeat(${Math.max(1, shownAds.length + saleSlots)}, minmax(104px, auto))` }}
                >
                  {renderCards(shownAds, saleSlots)}
                </div>
              </div>
            </div>
          </div>
        </aside>
      </>
    );
  }

  return (
    <>
      <aside
        className="rail-right-normal hidden w-[240px] shrink-0 self-stretch lg:flex lg:min-h-[calc(100dvh-2rem)] lg:flex-col"
        aria-label={en ? "Sponsored slots" : "赞助位"}
      >
        {renderGrid(shownAds, saleSlots)}
      </aside>
      <aside
        className="rail-right-merged hidden w-[240px] shrink-0 self-stretch lg:flex lg:min-h-[calc(100dvh-2rem)] lg:flex-col"
        aria-label={en ? "Sponsored slots" : "赞助位"}
      >
        {renderGrid(mergedAds, mergedSaleSlots)}
      </aside>
    </>
  );
}

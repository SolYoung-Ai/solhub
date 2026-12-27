import { useEffect, useState } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { p } from "@/lib/paths";
import { adCtaLabel, loadActive, MAX_SLOTS, type ActiveSponsorData, type SponsorAd } from "@/lib/sponsor-active";
import { recordSponsorClick } from "@/lib/sponsor-stats";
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
 * 响应式（具体宽度/间距变量在 global.css，方案 A）：
 *   ≥1024  桌面端始终三栏：窗口变窄时自动收起主导航，并按宽度阶梯收窄左右栏、
 *          列间距和内容容器；左栏与主内容间距始终等于列间距
 *   <1024  顶部横向「赞助推荐」条 AdStrip
 */

function SponsorRailCard({ ad, en }: { ad: SponsorAd; en: boolean }) {
  const descText = en ? ad.descEn || ad.desc : ad.desc;
  return (
    <div className="card relative flex h-full min-h-[104px] min-w-0 flex-col overflow-hidden">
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
          onClick={() => recordSponsorClick(ad.id)}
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
  /* 接口同时返回左右两栏在投的卡：左栏只显示 side=left，右栏显示 side=right（老数据没有 side 按右栏算）。
     位置固定为 1–6（1 在最上方），每格同一时间只放一张卡，空位保留「待售」占位、不会上移。 */
  const sideAds = ads.filter((a) => (a.side === "left" ? "left" : "right") === side);
  const byPos = new Map<number, SponsorAd>();
  for (const a of sideAds) {
    const pos = Math.floor(Number(a.pos));
    if (pos >= 1 && pos <= slotCount && !byPos.has(pos)) byPos.set(pos, a);
  }
  let nextPos = 1;
  for (const a of sideAds) {
    if (byPos.get(Math.floor(Number(a.pos))) === a) continue;
    while (byPos.has(nextPos)) nextPos++;
    if (nextPos <= slotCount) {
      byPos.set(nextPos, a);
      nextPos++;
    }
  }

  const renderGrid = () => (
    <div
      className="sticky top-4 grid h-[calc(100dvh-2rem)] grid-cols-1 gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]"
      style={{ gridTemplateRows: `repeat(${slotCount}, minmax(104px, 1fr))` }}
    >
      {Array.from({ length: slotCount }, (_, i) => {
        const pos = i + 1;
        const ad = byPos.get(pos);
        if (ad) return <SponsorRailCard key={ad.id} ad={ad} en={en} />;
        return (
          <a
            key={`slot-${side}-${pos}`}
            href={`${p("/sponsor/", locale)}?side=${side}&pos=${pos}`}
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
              <span className="rounded-full border border-border px-1.5 py-px">{en ? `Slot ${pos}` : `第 ${pos} 位`}</span>
              <span className="truncate">{en ? "Available" : "待售"}</span>
            </div>
          </a>
        );
      })}
    </div>
  );

  if (side === "left") {
    return (
      <aside className="flex h-full w-full flex-col" aria-label={en ? "Sponsored slots" : "赞助位"}>
        {renderGrid()}
      </aside>
    );
  }

  return (
    <aside
      className="rail-right hidden shrink-0 self-stretch lg:flex lg:min-h-[calc(100dvh-2rem)] lg:flex-col"
      aria-label={en ? "Sponsored slots" : "赞助位"}
    >
      {renderGrid()}
    </aside>
  );
}

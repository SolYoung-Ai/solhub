import { useEffect, useState } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 左右栏赞助位（全站带侧栏的页面共用：首页 / 产品 / 社区 / 活动 / 开发者）
 *
 * 整列只放赞助栏：读 /sponsor/active 渲染当前在投的赞助卡；
 * 没卖完的位置全部渲染成「你的产品在这里」可售赞助位卡，不再夹杂官方内容卡。
 * 6 张卡片按视口高度均分撑满整列（单张最小 104px，窗口过矮时整列滚动）；
 * 待售卡只用文字链，不做醒目的橙色实心按钮。
 *
 * side="right"：右栏固定 240px，lg 以上出现，手机端隐藏；
 * side="left" ：宽屏左侧留白的镜像一列，由外层 .rail-left 控制显隐与宽度（180–240px）。
 */

const MAX_SLOTS = 6;

interface Ad {
  id: string;
  name: string;
  desc: string;
  /** 英文介绍：英文 / 日 / 韩站用这份，没填回落 desc */
  descEn?: string;
  icon: string;
  url: string;
  ownerHandle: string;
  side?: "left" | "right";
}

interface ActiveData {
  ads: Ad[];
  slots: number;
}

/* 同页左右两列共用一次 /sponsor/active 请求（5 秒内复用），不额外增加接口与 KV 读取 */
let activeCache: (ActiveData & { at: number }) | null = null;
let activeInflight: Promise<ActiveData | null> | null = null;

function loadActive(force = false): Promise<ActiveData | null> {
  if (!force && activeCache && Date.now() - activeCache.at < 5000) {
    return Promise.resolve({ ads: activeCache.ads, slots: activeCache.slots });
  }
  if (activeInflight) return activeInflight;
  activeInflight = fetch(`${base()}/sponsor/active`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data) return null;
      const next: ActiveData = {
        ads: Array.isArray(data.ads) ? data.ads.filter((a: Ad) => a && a.name) : [],
        slots: Number(data.slots) > 0 ? Number(data.slots) : MAX_SLOTS,
      };
      activeCache = { ...next, at: Date.now() };
      return next;
    })
    .catch(() => null)
    .finally(() => {
      activeInflight = null;
    });
  return activeInflight;
}

export default function AdRail({ locale = "zh", side = "right" }: { locale?: Locale; side?: "left" | "right" }) {
  const en = usesEnglishCopy(locale);
  const [ads, setAds] = useState<Ad[]>([]);
  const [slots, setSlots] = useState(6);

  useEffect(() => {
    let alive = true;
    const apply = (data: ActiveData | null) => {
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
  const total = Math.max(1, shownAds.length + saleSlots);

  return (
    <aside
      className={
        side === "left"
          ? "flex h-full w-full flex-col"
          : "hidden w-[240px] shrink-0 self-stretch lg:flex lg:min-h-[calc(100dvh-2rem)] lg:flex-col"
      }
      aria-label={en ? "Sponsored slots" : "赞助位"}
    >
      <div
        className="sticky top-4 grid h-[calc(100dvh-2rem)] grid-cols-1 gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]"
        style={{ gridTemplateRows: `repeat(${total}, minmax(104px, 1fr))` }}
      >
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
      </div>
    </aside>
  );
}

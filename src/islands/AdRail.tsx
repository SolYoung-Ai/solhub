import { useEffect, useState } from "react";
import { ArrowUpRight, Plus, Sparkles } from "lucide-react";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 右栏赞助位（全站带右栏的页面共用：产品 / 活动 / 开发者）
 *
 * 只做展示：读 /ads/active，把当前在投的广告渲染成卡片；剩下的位置
 * 全部用「你的产品在这里」的空白赞助卡铺满，不混其它内容。
 *
 * 宽度固定 240px 且只在 lg 以上出现 —— 主内容区不被压窄，
 * 手机端整块隐藏（广告不该占手机首屏）。
 */

/** 右栏固定 6 张卡（含已投放的）：后端最多 5 个可售位，剩下用招商空位补满，
 *  每张卡尺寸统一，正好铺满一屏不出现第 7 张半截卡。 */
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
  const [price, setPrice] = useState(600);
  const [days, setDays] = useState(7);
  const [slots, setSlots] = useState(5);

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetch(`${base()}/ads/active`, { cache: "no-store" })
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
            不管这行是已投广告还是「你的产品在这里」，高度都完全一样；
            视口够高时 6 行均分一屏、底部不留白，视口太矮时这一栏内部滚动，卡片不变形。 */}
        <div className="sticky top-4 grid h-[calc(100dvh-2rem)] grid-cols-1 grid-rows-[repeat(6,minmax(122px,1fr))] gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
          {ads.slice(0, FILL_COUNT).map((ad) => {
            /* 赞助卡文字跟着站点语言走：英文/日/韩读 descEn，简繁读中文原稿 */
            const descText = en ? ad.descEn || ad.desc : ad.desc;
            return (
              <div key={ad.id} className="flex h-full min-h-0 flex-col overflow-hidden rounded-[13px] border border-border bg-card">
                <div className="flex flex-1 flex-col px-3 pb-2 pt-2.5">
                  <div className="mb-1.5 flex items-start gap-2">
                    {ad.icon ? (
                      <img
                        src={ad.icon}
                        alt=""
                        loading="lazy" decoding="async"
                        className="h-8 w-8 shrink-0 rounded-[9px] border border-border bg-card object-cover"
                      />
                    ) : (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border border-border bg-secondary text-[12px] font-bold text-foreground/70">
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
                    className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-[8px] bg-foreground text-[11px] font-medium text-background transition-opacity hover:opacity-85"
                  >
                    {en ? "Visit" : "访问"}
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <div className="mt-auto flex items-center justify-between border-t border-border px-3 py-1 text-[10px] text-muted-foreground">
                  <span className="rounded-[6px] border border-border px-1 py-px">{en ? "Ad" : "广告"}</span>
                  {ad.ownerHandle && <span className="truncate">@{ad.ownerHandle}</span>}
                </div>
              </div>
            );
        })}

        {/* 空白赞助卡铺满右栏：结构与尺寸跟广告卡完全一致（图标位 + 标题 + 两行说明 + 按钮 + 底栏），
            同一行里无论有没有卖掉，高度都由网格行固定，不会一张大一张小。 */}
        {Array.from({ length: Math.max(0, FILL_COUNT - ads.length) }, (_, i) => (
          <a
            key={`slot-${i}`}
            href={p("/ads/", locale)}
            className="group flex h-full min-h-0 flex-col overflow-hidden rounded-[13px] border border-dashed border-border bg-card/60 transition-colors hover:border-accent/50"
          >
            <div className="flex flex-1 flex-col px-3 pb-2 pt-2.5">
              <div className="mb-1.5 flex items-start gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border border-dashed border-border text-muted-foreground">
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
              <span className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-[8px] bg-accent/10 text-[11px] font-medium text-accent transition-colors group-hover:bg-accent/15">
                {en ? "Get this slot" : "购买这个位置"}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-dashed border-border px-3 py-1 text-[10px] text-muted-foreground">
              <span className="rounded-[6px] border border-border px-1 py-px">{en ? "Ad" : "广告"}</span>
              <span className="truncate">{en ? "Available" : "待售"}</span>
            </div>
          </a>
        ))}
      </div>
    </aside>
  );
}

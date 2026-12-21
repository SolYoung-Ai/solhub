import { useEffect, useState } from "react";
import { ArrowUpRight, Plus, Sparkles } from "lucide-react";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 侧栏赞助位（左右两栏共用：产品 / 活动 / 开发者等页面）
 *
 * 只做展示：读 /sponsor/active，把当前在投的广告渲染成卡片；剩余位置用
 * 「你的产品在这里」的招商卡补位。左右各 5 个位置，互不重复。
 *
 * 左栏 200px 且只在 ≥1536px 出现；右栏 240px 在 lg 以上出现；手机端隐藏。
 * 卡片不再强制拉满一屏高度：按内容自适应、吸顶、超出视口内部滚动，
 * 每侧最多保留 2 张空白招商卡，避免页面看起来大片空白。
 */

/** 每侧最多 5 个位置；空位最多补 2 张，避免一屏全是虚线占位卡 */
const MAX_PER_SIDE = 5;
const MAX_EMPTY_SLOTS = 2;

interface Ad {
  id: string;
  name: string;
  desc: string;
  /** 英文介绍：英文 / 日 / 韩站用这份，没填回落 desc */
  descEn?: string;
  icon: string;
  url: string;
  ownerHandle: string;
  /** 投放位置：left / right；历史数据没有该字段，按 right 处理 */
  side?: "left" | "right";
}

export default function AdRail({ locale = "zh", side = "right" }: { locale?: Locale; side?: "left" | "right" }) {
  const en = usesEnglishCopy(locale);
  const isLeft = side === "left";
  const [ads, setAds] = useState<Ad[]>([]);
  const [price, setPrice] = useState(1800);
  const [days, setDays] = useState(7);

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

  const sideAds = ads.filter((ad) => (ad.side === "left" ? "left" : "right") === side).slice(0, MAX_PER_SIDE);
  const emptyCount = Math.min(MAX_EMPTY_SLOTS, Math.max(0, MAX_PER_SIDE - sideAds.length));

  return (
    <aside
      className={
        isLeft
          ? "hidden w-[200px] shrink-0 self-stretch 2xl:flex 2xl:min-h-[calc(100dvh-2rem)] 2xl:flex-col"
          : "hidden w-[240px] shrink-0 self-stretch lg:flex lg:min-h-[calc(100dvh-2rem)] lg:flex-col"
      }
      aria-label={en ? "Sponsored" : "赞助位"}
    >
      {/* 吸顶 + 按卡片内容自适应高度；超出视口时这一栏内部滚动（不能加 overscroll-contain，
          否则滚到底后页面滚轮会被锁住）。 */}
      <div className="sticky top-4 flex max-h-[calc(100dvh-2rem)] flex-col gap-2 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
        {sideAds.map((ad) => {
          /* 赞助卡文字跟着站点语言走：英文/日/韩读 descEn，简繁读中文原稿 */
          const descText = en ? ad.descEn || ad.desc : ad.desc;
          return (
            <div key={ad.id} className="card flex min-h-[122px] flex-col overflow-hidden">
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
                <span className="rounded-full border border-border px-1.5 py-px">{en ? "Ad" : "广告"}</span>
                {ad.ownerHandle && <span className="truncate">@{ad.ownerHandle}</span>}
              </div>
            </div>
          );
        })}

        {/* 空白招商卡：结构与广告卡一致，但数量封顶 2 张，且不再拉满一屏 */}
        {Array.from({ length: emptyCount }, (_, i) => (
          <a
            key={`slot-${side}-${i}`}
            href={p("/sponsor/", locale)}
            className="card group flex min-h-[122px] flex-col overflow-hidden border-dashed bg-card/60 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/50"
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
              <span className="mt-auto flex h-6 w-full items-center justify-center gap-1 rounded-full bg-accent/10 text-[11px] font-medium text-accent transition-colors group-hover:bg-accent/15">
                {en ? "Get this slot" : "购买这个位置"}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-auto flex items-center justify-between border-t border-dashed border-border px-3 py-1 text-[10px] text-muted-foreground">
              <span className="rounded-full border border-border px-1.5 py-px">{en ? "Ad" : "广告"}</span>
              <span className="truncate">{en ? "Available" : "待售"}</span>
            </div>
          </a>
        ))}
      </div>
    </aside>
  );
}

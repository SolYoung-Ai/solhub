import { useEffect, useState } from "react";
import { ArrowUpRight, Plus, Sparkles } from "lucide-react";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy, tr } from "@/i18n";
import type { RailCat, RailPick } from "@/lib/rail";

/**
 * 右栏赞助位（全站带右栏的页面共用：产品 / 活动 / 开发者）
 *
 * 只做展示：读 /ads/active，把当前在投的广告渲染成卡片；下面跟一张
 * 「你的产品在这里」的招商卡，点了去 /ads/ 用积分买。
 *
 * 宽度固定 240px 且只在 lg 以上出现 —— 主内容区不被压窄，
 * 手机端整块隐藏（广告不该占手机首屏）。
 */

interface Ad {
  id: string;
  name: string;
  desc: string;
  icon: string;
  url: string;
  ownerHandle: string;
}

export default function AdRail({
  locale = "zh",
  picks = [],
  cats = [],
}: {
  locale?: Locale;
  /** 本週新收錄：构建期算好的 3 条，见 src/lib/rail.ts */
  picks?: RailPick[];
  /** 熱門分類：6 个，点了走 /launches/?q=分类名 */
  cats?: RailCat[];
}) {
  const en = usesEnglishCopy(locale);
  const [ads, setAds] = useState<Ad[]>([]);
  const [price, setPrice] = useState(300);
  const [days, setDays] = useState(7);
  const [, setSlots] = useState(3);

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

  return (
    <aside className="hidden w-[240px] shrink-0 self-stretch lg:block" aria-label={en ? "Sponsored" : "赞助位"}>
      {/* 与主页面互不影响的独立滚动区：滚这一栏不会带动页面，滚页面也不会带动它 */}
      <div className="sticky top-4 flex h-fit max-h-[calc(100dvh-2rem)] flex-col gap-3 overflow-y-auto overscroll-contain pb-2 pr-0.5 [scrollbar-width:thin]">
        {ads.map((ad) => (
          <div key={ad.id} className="overflow-hidden rounded-[14px] border border-border bg-card">
            <div className="px-3.5 pt-3.5">
              <div className="flex items-start gap-2.5">
                {ad.icon ? (
                  <img
                    src={ad.icon}
                    alt=""
                    loading="lazy"
                    className="h-9 w-9 shrink-0 rounded-[10px] border border-border bg-card object-cover"
                  />
                ) : (
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary text-[13px] font-bold text-foreground/70">
                    {ad.name.slice(0, 1)}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-bold text-foreground">{ad.name}</p>
                  <p className="mt-0.5 line-clamp-2 text-[12px] leading-[1.45] text-muted-foreground">{ad.desc}</p>
                </div>
              </div>
              <a
                href={ad.url}
                className="mt-2.5 flex h-7 w-full items-center justify-center gap-1 rounded-[10px] bg-foreground text-[12px] font-medium text-background transition-opacity hover:opacity-85"
              >
                {en ? "Visit" : "访问"}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-border px-3.5 py-2 text-[11px] text-muted-foreground">
              <span className="rounded-[6px] border border-border px-1 py-px">{en ? "Ad" : "广告"}</span>
              {ad.ownerHandle && <span className="truncate">@{ad.ownerHandle}</span>}
            </div>
          </div>
        ))}

        {/* 招商卡：虚线框，一眼看出是空位而不是广告 */}
        <a
          href={p("/ads/", locale)}
          className="block rounded-[14px] border border-dashed border-border bg-card/60 px-3.5 py-3.5 transition-colors hover:border-accent/50"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-[10px] border border-dashed border-border text-muted-foreground">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <p className="mt-2 flex items-center gap-1 text-[12px] font-semibold text-foreground">
            {en ? "Your product here" : "你的产品在这里"}
            <Sparkles className="h-3 w-3 text-accent" aria-hidden="true" />
          </p>
          <p className="mt-1 text-[11px] leading-[1.5] text-muted-foreground">
            {en
              ? `${price} points per ${days} days · shown across the whole site.`
              : `每周 ${price} 积分 · 全站赞助位同时展示。`}

          </p>
          <span className="mt-2 inline-flex items-center gap-0.5 text-[11px] text-accent">
            {en ? "Get this slot" : "购买这个位置"}
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </a>

        {/* 以下是「填满右栏」的实用卡：广告只有 1 张时下面会空一大截，
            堆重复的招商卡没有意义，放三张真内容反而有人点。 */}

        {picks.length > 0 && (
          <div className="rounded-[14px] border border-border bg-card px-3.5 py-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-[12px] font-semibold text-foreground">
                {tr(locale, "本周新收录", "New this week", "今週の新着", "이번 주 신규", "本週新收錄")}
              </p>
              <a href={p("/launches/", locale)} className="shrink-0 text-[11px] text-muted-foreground hover:text-accent">
                {tr(locale, "全部", "All", "すべて", "전체", "全部")}
              </a>
            </div>
            <ul className="mt-2.5 space-y-2">
              {picks.map((x) => (
                <li key={x.slug}>
                  <a href={x.href} className="group flex items-center gap-2.5">
                    {x.icon ? (
                      <img
                        src={x.icon}
                        alt=""
                        loading="lazy"
                        className="h-7 w-7 shrink-0 rounded-[8px] border border-border bg-card object-cover"
                      />
                    ) : (
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-border bg-secondary text-[11px] font-bold text-foreground/70">
                        {x.name.slice(0, 1)}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium text-foreground transition-colors group-hover:text-accent">
                        {x.name}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">{x.category}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        {cats.length > 0 && (
          <div className="rounded-[14px] border border-border bg-card px-3.5 py-3">
            <p className="text-[12px] font-semibold text-foreground">
              {tr(locale, "热门分类", "Popular categories", "人気カテゴリ", "인기 카테고리", "熱門分類")}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {cats.map((c) => (
                <a
                  key={c.href}
                  href={c.href}
                  className="rounded-full border border-border px-2 py-1 text-[11px] text-foreground/75 transition-colors hover:border-accent/50 hover:text-accent"
                >
                  {c.label}
                  <span className="ml-1 tabular-nums text-muted-foreground">{c.count}</span>
                </a>
              ))}
            </div>
          </div>
        )}

        <nav
          className="rounded-[14px] border border-border bg-card px-3.5 py-2.5"
          aria-label={tr(locale, "更多入口", "More", "もっと見る", "더 보기", "更多入口")}
        >
          {[
            { href: p("/launches/", locale), label: tr(locale, "全部产品", "All products", "すべてのプロダクト", "모든 프로덕트", "全部產品") },
            { href: p("/developers/", locale), label: tr(locale, "开发者名录", "Developers", "開発者", "개발자", "開發者名錄") },
            { href: p("/events/", locale), label: tr(locale, "活动", "Events", "イベント", "이벤트", "活動") },
          ].map((l, i) => (
            <a
              key={l.href}
              href={l.href}
              className={`flex items-center justify-between py-1.5 text-[12px] text-foreground/80 transition-colors hover:text-accent ${
                i > 0 ? "border-t border-border" : ""
              }`}
            >
              {l.label}
              <ArrowUpRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
            </a>
          ))}
        </nav>
      </div>
    </aside>
  );
}

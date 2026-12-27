import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Megaphone, Plus } from "lucide-react";
import { p } from "@/lib/paths";
import { adCtaLabel, loadActive, MAX_SLOTS, type ActiveSponsorData, type SponsorAd } from "@/lib/sponsor-active";
import { recordSponsorClick } from "@/lib/sponsor-stats";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 手机 / 窄屏（<1024px）紧凑轮播赞助条。
 *
 * 桌面端左右固定赞助栏在 lg 以下都会隐藏，付费广告会完全没曝光。
 * 这里在内容区顶部把左右两栏的在投卡合并成一条单行小卡片轮播：
 *   - 高度压缩到 64px，只保留图标、名称、一行简介和 CTA，避免占满首屏；
 *   - 每 3 秒自动轮播，支持左右滑动、圆点切换，悬停/按住时暂停；
 *   - 同时在投广告超过 1 条才显示圆点/轮播；没有在投广告时只显示一条紧凑招租。
 * lg 以上自动隐藏，交回桌面固定栏（避免桌面顶部冒出空位）。
 */

const AUTOPLAY_MS = 3000;

function StripSponsorCard({ ad, en }: { ad: SponsorAd; en: boolean }) {
  const descText = en ? ad.descEn || ad.desc : ad.desc;
  return (
    <a
      href={ad.url}
      onClick={() => recordSponsorClick(ad.id)}
      className="card relative flex h-[64px] w-full shrink-0 snap-start items-center gap-2.5 overflow-hidden px-2.5 transition-colors hover:border-accent/50"
    >
      {ad.icon ? (
        <img
          src={ad.icon}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-9 w-9 shrink-0 rounded-[10px] border border-border bg-card object-cover"
        />
      ) : (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary text-[13px] font-bold text-foreground/70">
          {ad.name.slice(0, 1)}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1">
          <span className="truncate text-[12.5px] font-bold leading-tight text-foreground">{ad.name}</span>
          <span className="shrink-0 rounded-full border border-border px-1.5 py-px text-[8.5px] font-medium leading-none text-muted-foreground">
            {en ? "Ad" : "赞助"}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-muted-foreground">{descText}</span>
      </span>
      <span className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full bg-accent px-2.5 text-[10.5px] font-medium text-accent-foreground">
        {adCtaLabel(ad.targetType, en)}
        <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
      </span>
    </a>
  );
}

export default function AdStrip({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [ads, setAds] = useState<SponsorAd[]>([]);
  const [slots, setSlots] = useState(MAX_SLOTS);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);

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
  /* 位置越靠前（pos 越小）价值越高，手机横向轮播也按位置优先展示，顶部首位先出现 */
  const orderedAds = [...ads].sort((a, b) => {
    const pa = Number(a.pos) || 99;
    const pb = Number(b.pos) || 99;
    if (pa !== pb) return pa - pb;
    return (a.side === "left" ? 0 : 1) - (b.side === "left" ? 0 : 1);
  });
  const shownAds = orderedAds.slice(0, slotCount * 2);
  const slideCount = Math.max(1, shownAds.length);

  /* 数据变化 / 切页后保证当前索引不越界，只有一条时滚回开头 */
  useEffect(() => {
    setIndex((i) => (i < slideCount ? i : 0));
    if (slideCount <= 1) trackRef.current?.scrollTo({ left: 0 });
  }, [slideCount]);

  /* 自动轮播：只有一条、暂停或页面不可见时不推进 */
  useEffect(() => {
    if (shownAds.length <= 1 || paused) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setIndex((prev) => {
        const next = (prev + 1) % shownAds.length;
        const el = trackRef.current;
        if (el) {
          el.scrollTo({
            left: next * el.clientWidth,
            behavior: next === 0 ? "auto" : "smooth",
          });
        }
        return next;
      });
    }, AUTOPLAY_MS);
    return () => window.clearInterval(timer);
  }, [shownAds.length, paused]);

  const goTo = (i: number) => {
    const next = Math.max(0, Math.min(slideCount - 1, i));
    setIndex(next);
    const el = trackRef.current;
    if (el) el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
  };

  const onScroll = () => {
    const el = trackRef.current;
    if (!el || !el.clientWidth) return;
    const next = Math.round(el.scrollLeft / el.clientWidth);
    if (next >= 0 && next < shownAds.length && next !== index) setIndex(next);
  };

  return (
    <section className="sponsor-strip mb-3" aria-label={en ? "Sponsored picks" : "赞助推荐"}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-foreground">
          <Megaphone className="h-3 w-3 text-accent" aria-hidden="true" />
          {en ? "Sponsored" : "赞助推荐"}
        </span>
        <div className="flex items-center gap-2">
          {shownAds.length > 1 && (
            <span className="flex items-center gap-1" aria-hidden="true">
              {shownAds.map((ad, i) => (
                <button
                  key={`dot-${ad.id}`}
                  type="button"
                  tabIndex={-1}
                  onClick={() => goTo(i)}
                  className={`h-1 rounded-full transition-all ${
                    i === index ? "w-3 bg-accent" : "w-1 bg-border hover:bg-muted-foreground/50"
                  }`}
                  aria-label={en ? `Sponsor ${i + 1}` : `第 ${i + 1} 条赞助`}
                />
              ))}
            </span>
          )}
          <a
            href={p("/sponsor/", locale)}
            className="inline-flex items-center gap-0.5 text-[10.5px] text-muted-foreground transition-colors hover:text-accent"
          >
            {en ? "Advertise" : "投放赞助位"}
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      <div
        ref={trackRef}
        onScroll={onScroll}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onMouseDown={() => setPaused(true)}
        onMouseUp={() => setPaused(false)}
        onTouchStart={() => setPaused(true)}
        onTouchEnd={() => setPaused(false)}
        onTouchCancel={() => setPaused(false)}
        className="-mx-1 flex snap-x snap-mandatory overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {shownAds.length === 0 ? (
          <a
            href={p("/sponsor/", locale)}
            className="card group flex h-[64px] w-full shrink-0 snap-start items-center gap-2.5 border-dashed bg-card/60 px-2.5 transition-colors hover:border-accent/50"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-border text-muted-foreground">
              <Plus className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] font-bold leading-tight text-foreground">
                {en ? "Your product here" : "你的产品在这里"}
              </span>
              <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-muted-foreground">
                {en ? "Site-wide placement · book a slot" : "全站展示 · 购买这个位置"}
              </span>
            </span>
            <span className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full border border-accent/45 px-2.5 text-[10.5px] font-medium text-accent">
              {en ? "Book" : "去投放"}
              <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          </a>
        ) : (
          shownAds.map((ad, i) => (
            <StripSponsorCard key={ad.id} ad={ad} en={en} />
          ))
        )}
      </div>
    </section>
  );
}

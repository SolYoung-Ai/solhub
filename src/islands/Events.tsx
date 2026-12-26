import { useEffect, useMemo, useState } from "react";
import { usesEnglishCopy } from "@/i18n";
import { CalendarDays, Loader2, MapPin, Users } from "lucide-react";
import SearchInput from "@/components/SearchInput";
import CategoryBar from "@/components/CategoryBar";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import {
  EVENT_CATEGORIES,
  categoryLabel,
  listEvents,
  rangeText,
  stateLabel,
  type EventCard,
} from "@/lib/events";

/**
 * 活动列表
 *
 * 排序由后端决定：置顶 → 进行中 → 报名中 → 已结束。
 * 这里的筛选（状态/类型/分类）直接打到接口，前端不再二次过滤，
 * 否则分页数字会和列表对不上。
 */
export default function Events({ locale = "zh", showActions = false }: { locale?: Locale; showActions?: boolean }) {
  const en = usesEnglishCopy(locale);
  const [items, setItems] = useState<EventCard[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [past, setPast] = useState<EventCard[]>([]);
  const [state, setState] = useState("all");
  const [category, setCategory] = useState("all");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    void listEvents({ state, category, q: debounced, limit: 50 }).then((res) => {
      if (!alive) return;
      if (!res.ok || !res.data) {
        setError(res.error || "加载失败");
        setItems([]);
      } else {
        setItems(res.data.events || []);
        setTotal(res.data.total || 0);
      }
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [state, category, debounced]);

  /* 往期回顾：单独拉已结束活动，用于列表底部展示历史活动 */
  useEffect(() => {
    let alive = true;
    void listEvents({ state: "ended", limit: 4 }).then((res) => {
      if (alive && res.ok && res.data) setPast(res.data.events || []);
    });
    return () => {
      alive = false;
    };
  }, []);

  const states = useMemo(
    () => [
      { key: "all", label: en ? "All" : "全部" },
      { key: "upcoming", label: en ? "Open" : "报名中" },
      { key: "ongoing", label: en ? "Live" : "进行中" },
      { key: "ended", label: en ? "Ended" : "已结束" },
    ],
    [en],
  );

  return (
    <div>
      {/* 筛选面板：状态 + 搜索 + 常驻入口同排，类型单独一行 */}
      <div className="mb-5 rounded-[18px] border border-border bg-card/60 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full min-w-0 overflow-x-auto pb-0.5 [scrollbar-width:none] sm:w-auto sm:shrink-0 sm:overflow-visible sm:pb-0">
            <CategoryBar
              ariaLabel={en ? "Event state" : "活动状态"}
              value={state}
              onChange={setState}
              items={states.map((s) => ({ key: s.key, label: s.label }))}
            />
          </div>
          <SearchInput
            size="sm"
            className="w-full sm:min-w-[100px] sm:max-w-[180px] sm:flex-1"
            value={q}
            onValueChange={setQ}
            placeholder={en ? "Search events" : "搜索活动"}
            ariaLabel={en ? "Search events" : "搜索活动"}
            clearLabel={en ? "Clear search" : "清除搜索"}
          />
          {showActions && (
            <div className="flex items-center gap-2 sm:ml-auto">
              <a href={p("/events/mine/", locale)} className="btn btn-outline gap-1.5 px-3.5 text-[13px]">
                {en ? "My events" : "我的活动"}
              </a>
              <a href={p("/events/create/", locale)} className="btn btn-accent gap-1 px-3.5 text-[13px]">
                <span className="text-[15px] leading-none">+</span>
                {en ? "Host an event" : "发起活动"}
              </a>
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-3">
          {[{ key: "all", zh: "全部分类", en: "All types" }, ...EVENT_CATEGORIES.map((c) => ({ key: c.key, zh: c.zh, en: c.en }))].map(
            (c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setCategory(c.key)}
                aria-pressed={category === c.key}
                className="chip"
              >
                {en ? c.en : c.zh}
              </button>
            ),
          )}
        </div>
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="card overflow-hidden">
              <div className="aspect-[2/1] animate-pulse bg-secondary" />
              <div className="space-y-2 p-4">
                <div className="h-3 w-24 animate-pulse rounded-full bg-secondary" />
                <div className="h-4 w-4/5 animate-pulse rounded-full bg-secondary" />
                <div className="h-3 w-2/3 animate-pulse rounded-full bg-secondary" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="card p-6 text-center text-[13px] text-muted-foreground">
          {error}
        </div>
      ) : items.length === 0 ? (
        <div className="card px-6 py-16 text-center">
          <CalendarDays className="mx-auto h-8 w-8 text-muted-foreground/60" />
          <p className="mt-3 text-[15px] font-medium text-foreground">
            {en ? "No events here yet" : "这里还没有活动"}
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {en ? "Be the first to start one." : "不如你来发起第一场。"}
          </p>
          <a href={p("/events/create/", locale)} className="btn btn-outline btn-sm mt-4">
            {en ? "Create event" : "发起活动"}
          </a>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {items.map((e) => (
              <EventCardView key={e.id} event={e} locale={locale} />
            ))}
          </div>
          <p className="mt-5 text-center text-[12px] text-muted-foreground">
            {en ? `${total} event${total === 1 ? "" : "s"}` : `共 ${total} 场活动`}
          </p>
        </>
      )}

      {!loading && !error && state === "all" && category === "all" && !debounced && (
        past.length > 0 ? (
          <section className="mt-10 border-t border-border pt-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-foreground">{en ? "Past events" : "往期回顾"}</h2>
              <button
                type="button"
                onClick={() => setState("ended")}
                className="text-[12px] text-accent hover:underline"
              >
                {en ? "View all" : "查看全部"}
              </button>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {past.slice(0, 4).map((e) => (
                <EventCardView key={e.id} event={e} locale={locale} />
              ))}
            </div>
          </section>
        ) : (
          <section className="mt-10 flex flex-col items-start gap-3 rounded-[18px] border border-dashed border-border p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-display text-[15px] font-bold text-foreground">{en ? "Next event — coming soon" : "下一场预告"}</p>
              <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                {en
                  ? "The next event is being prepared and will appear here once announced. You can also host one yourself."
                  : "下一场活动正在筹备中，公布后会第一时间出现在这里；你也可以现在发起一场。"}
              </p>
            </div>
            <a href={p("/events/create/", locale)} className="btn btn-outline btn-sm shrink-0">
              {en ? "Host an event" : "发起活动"}
            </a>
          </section>
        )
      )}
    </div>
  );
}

function EventCardView({ event: e, locale }: { event: EventCard; locale: Locale }) {
  const en = usesEnglishCopy(locale);
  const closed = e.state === "ended" || (e.state === "upcoming" && e.signupOpen === false);
  const badge =
    e.state === "ongoing"
      ? "absolute right-3 top-3 rounded-full bg-emerald-500/90 px-2 py-0.5 text-[11px] font-semibold text-white"
      : closed
        ? "absolute right-3 top-3 rounded-full bg-foreground/55 px-2 py-0.5 text-[11px] font-medium text-background"
        : "absolute right-3 top-3 rounded-full bg-accent/90 px-2 py-0.5 text-[11px] font-semibold text-accent-foreground";
  const badgeText = closed && e.state !== "ended" ? (en ? "Signup closed" : "报名截止") : stateLabel(e.state, en);
  return (
    <a
      href={p(`/events/detail/?slug=${encodeURIComponent(e.slug)}`, locale)}
      className="card group flex flex-col overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-md"
    >
      <div className="relative aspect-[2/1] overflow-hidden bg-secondary">
        {e.cover ? (
          <img
            src={e.cover}
            alt=""
            loading="lazy" decoding="async"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[linear-gradient(135deg,rgba(240,133,63,0.18),rgba(255,196,132,0.10))] px-5 text-center">
            <img src="/solhub-mark.png?v=3" alt="" width={38} height={38} loading="lazy" decoding="async" className="h-[38px] w-[38px] shrink-0" />
            <span className="line-clamp-1 font-display text-[15px] font-bold tracking-tight text-foreground/80">{e.title}</span>
          </div>
        )}
        <span className="absolute left-3 top-3 rounded-full bg-background/85 px-2 py-0.5 text-[11px] font-medium text-foreground backdrop-blur">
          {categoryLabel(e.category, en)}
        </span>
        <span className={badge}>
          {badgeText}
        </span>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          {e.ownerType === "official" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#2F80ED]/10 px-1.5 py-0.5 font-medium text-[#2F80ED]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#2F80ED]" />
              {en ? "Official" : "官方"}
            </span>
          ) : (
            <span className="truncate">@{e.ownerHandle}</span>
          )}
          {e.capacity > 0 && (
            <span className="ml-auto inline-flex items-center gap-1 tabular-nums">
              <Users className="h-3 w-3" />
              {e.used}/{e.capacity}
            </span>
          )}
        </div>

        <h2 className="line-clamp-2 font-display text-[15px] font-bold leading-6 tracking-tight text-foreground">
          {e.title}
        </h2>
        {e.summary && (
          <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-muted-foreground">{e.summary}</p>
        )}

        <div className="mt-auto flex items-center gap-1.5 pt-3 text-[12px] text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{rangeText(e.startAt, e.endAt, en)}</span>
        </div>
        {e.location && (
          <div className="mt-1 flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{e.location}</span>
          </div>
        )}
      </div>
    </a>
  );
}

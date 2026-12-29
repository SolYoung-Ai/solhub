import { useCallback, useEffect, useState } from "react";
import { usesEnglishCopy } from "@/i18n";
import { CalendarDays, Loader2, Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import {
  categoryLabel,
  eventAction,
  myEvents,
  rangeText,
  regStatusLabel,
  stateLabel,
  type EventCard,
  type RegistrationStatus,
} from "@/lib/events";

/** 我的活动：我创办的（含草稿/审核中/已驳回）+ 我报名的。 */
export default function MyEvents({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [tab, setTab] = useState<"created" | "joined">("created");
  const [created, setCreated] = useState<EventCard[]>([]);
  const [joined, setJoined] = useState<{ event: EventCard; reg: { id: string; status: RegistrationStatus; at: string } }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const res = await myEvents();
    if (!res.ok || !res.data) {
      setError(res.status === 401 ? "unauth" : res.error || "加载失败");
    } else {
      setCreated(res.data.created || []);
      setJoined(res.data.joined || []);
      setError("");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(id: string, action: "submit" | "offline" | "restore" | "delete") {
    if (action === "delete") {
      const ok = window.confirm(
        en
          ? "Delete this event permanently? This cannot be undone."
          : "确定永久删除这个活动吗？删除后无法恢复。",
      );
      if (!ok) return;
    }
    setBusyId(id);
    setNotice("");
    const res = await eventAction(id, action);
    setBusyId("");
    if (!res.ok) return setNotice(res.error || "操作失败");
    setNotice(res.data?.message || "已更新");
    await load();
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {en ? "Loading…" : "加载中…"}
      </div>
    );
  }

  if (error === "unauth") {
    return (
      <div className="container-page py-20 text-center">
        <p className="text-[15px] font-medium text-foreground">{en ? "Log in to see your events" : "登录后查看你的活动"}</p>
        <a href={p("/login/", locale)} className="btn btn-accent mt-4 px-4 text-xs">
          {en ? "Log in" : "去登录"}
        </a>
      </div>
    );
  }

  return (
    <div className="container-page max-w-5xl py-8">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">{en ? "My events" : "我的活动"}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {en ? "Events you created and events you joined." : "你发起的活动，以及你报名参加的活动。"}
          </p>
        </div>
        <a href={p("/events/create/", locale)} className="btn btn-accent px-4 text-xs">
          <Plus className="mr-1.5 h-3.5 w-3.5" />
          {en ? "Create" : "发起活动"}
        </a>
      </header>

      <div className="segmented mb-4" role="tablist">
        {[
          { key: "created" as const, label: `${en ? "Created" : "我创办的"} ${created.length}` },
          { key: "joined" as const, label: `${en ? "Joined" : "我报名的"} ${joined.length}` },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            data-active={tab === t.key}
            onClick={() => setTab(t.key)}
            className="segmented-item"
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <p className="mb-3 rounded-[10px] bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error}</p>}
      {notice && <p className="mb-3 rounded-[10px] bg-secondary px-3 py-2 text-[12px] text-foreground/75">{notice}</p>}

      {tab === "created" ? (
        created.length === 0 ? (
          <Empty en={en} text={en ? "You have not created any event yet." : "你还没有发起过活动。"} />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {created.map((e) => {
              const href = p(`/events/detail/?slug=${encodeURIComponent(e.slug)}`, locale);
              const badge = eventBadgeClass(e);
              return (
                <li key={e.id} className="card group flex flex-col overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-md">
                  <a href={href} className="block">
                    <div className="relative aspect-[2/1] overflow-hidden bg-secondary">
                      <EventCover event={e} />
                      <span className="absolute left-3 top-3 rounded-full bg-background/85 px-2 py-0.5 text-[11px] font-medium text-foreground backdrop-blur">
                        {categoryLabel(e.category, en)}
                      </span>
                      <span className={`absolute right-3 top-3 rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge}`}>
                        {stateLabel(e.state || e.status, en)}
                      </span>
                    </div>
                  </a>
                  <div className="flex flex-1 flex-col p-4">
                    <a
                      href={href}
                      className="line-clamp-2 font-display text-[15px] font-bold leading-6 tracking-tight text-foreground hover:text-accent"
                    >
                      {e.title}
                    </a>
                    {e.summary && (
                      <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-muted-foreground">{e.summary}</p>
                    )}
                    <div className="mb-3 mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                        {rangeText(e.startAt, e.endAt, en)}
                      </span>
                      {e.regCount > 0 && (
                        <span>· {e.regCount} {en ? "signups" : "人报名"}</span>
                      )}
                    </div>
                    <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
                      <a
                        href={p(`/events/edit/?id=${encodeURIComponent(e.id)}`, locale)}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-border px-2.5 text-[12px] text-foreground/80 hover:border-foreground/25"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        {en ? "Edit" : "编辑"}
                      </a>
                      <a
                        href={p(`/events/manage/?id=${encodeURIComponent(e.id)}`, locale)}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-border px-2.5 text-[12px] text-foreground/80 hover:border-foreground/25"
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                        {en ? "Manage" : "管理"}
                      </a>
                      {(e.status === "draft" || e.status === "rejected") && (
                        <button
                          type="button"
                          onClick={() => act(e.id, "submit")}
                          disabled={busyId === e.id}
                          className="inline-flex h-8 flex-1 items-center justify-center rounded-[10px] bg-accent/12 px-2.5 text-[12px] font-medium text-accent disabled:opacity-50"
                        >
                          {busyId === e.id ? "…" : en ? "Submit" : "发布"}
                        </button>
                      )}
                      {e.status === "published" && (
                        <button
                          type="button"
                          onClick={() => act(e.id, "offline")}
                          disabled={busyId === e.id}
                          className="inline-flex h-8 flex-1 items-center justify-center rounded-[10px] bg-secondary px-2.5 text-[12px] text-muted-foreground disabled:opacity-50"
                        >
                          {en ? "Take down" : "下架"}
                        </button>
                      )}
                      {e.status === "offline" && (
                        <>
                          <button
                            type="button"
                            onClick={() => act(e.id, "restore")}
                            disabled={busyId === e.id}
                            className="inline-flex h-8 flex-1 items-center justify-center rounded-[10px] bg-secondary px-2.5 text-[12px] text-muted-foreground disabled:opacity-50"
                          >
                            {en ? "Restore" : "恢复"}
                          </button>
                          <button
                            type="button"
                            onClick={() => act(e.id, "delete")}
                            disabled={busyId === e.id}
                            className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-[10px] border border-destructive/30 px-2.5 text-[12px] font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            {en ? "Delete" : "删除"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )
      ) : joined.length === 0 ? (
        <Empty en={en} text={en ? "You have not joined any event yet." : "你还没有报名任何活动。"} />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {joined.map((j) => {
            const e = j.event;
            const href = p(`/events/detail/?slug=${encodeURIComponent(e.slug)}`, locale);
            const regCls =
              j.reg.status === "approved" || j.reg.status === "won"
                ? "bg-emerald-500/90 text-white"
                : j.reg.status === "pending"
                  ? "bg-amber-400/90 text-amber-950"
                  : "bg-foreground/55 text-background";
            return (
              <li key={e.id} className="card group flex flex-col overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-md">
                <a href={href} className="block">
                  <div className="relative aspect-[2/1] overflow-hidden bg-secondary">
                    <EventCover event={e} />
                    <span className="absolute left-3 top-3 rounded-full bg-background/85 px-2 py-0.5 text-[11px] font-medium text-foreground backdrop-blur">
                      {categoryLabel(e.category, en)}
                    </span>
                    <span className={`absolute right-3 top-3 rounded-full px-2 py-0.5 text-[11px] font-semibold ${regCls}`}>
                      {regStatusLabel(j.reg.status, en)}
                    </span>
                  </div>
                </a>
                <div className="flex flex-1 flex-col p-4">
                  <a
                    href={href}
                    className="line-clamp-2 font-display text-[15px] font-bold leading-6 tracking-tight text-foreground hover:text-accent"
                  >
                    {e.title}
                  </a>
                  {e.summary && (
                    <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-muted-foreground">{e.summary}</p>
                  )}
                  <div className="mt-auto flex items-center gap-1.5 pt-3 text-[12px] text-muted-foreground">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                    {rangeText(e.startAt, e.endAt, en)}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function eventBadgeClass(e: EventCard): string {
  const s = e.state || e.status;
  if (s === "ongoing") return "bg-emerald-500/90 text-white";
  if (s === "upcoming") return "bg-accent/90 text-accent-foreground";
  if (s === "pending") return "bg-amber-400/90 text-amber-950";
  if (s === "rejected") return "bg-destructive/85 text-white";
  return "bg-foreground/60 text-background";
}

function EventCover({ event: e }: { event: EventCard }) {
  return e.cover ? (
    <img
      src={e.cover}
      alt=""
      loading="lazy"
      decoding="async"
      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
    />
  ) : (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[linear-gradient(135deg,rgba(240,133,63,0.18),rgba(255,196,132,0.10))] px-5 text-center">
      <img src="/solhub-mark.png?v=3" alt="" width={34} height={34} loading="lazy" decoding="async" className="h-[34px] w-[34px] shrink-0" />
      <span className="line-clamp-1 font-display text-[13px] font-bold tracking-tight text-foreground/75">{e.title}</span>
    </div>
  );
}

function Empty({ en, text }: { en: boolean; text: string }) {
  return (
    <div className="card px-6 py-14 text-center">
      <CalendarDays className="mx-auto h-7 w-7 text-muted-foreground/60" />
      <p className="mt-3 text-[13px] text-muted-foreground">{text}</p>
      <a href={p("/events/", en ? "en" : "zh")} className="btn btn-outline btn-sm mt-4">
        {en ? "Browse events" : "去看看活动"}
      </a>
    </div>
  );
}

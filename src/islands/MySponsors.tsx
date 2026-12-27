import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarPlus,
  Check,
  Loader2,
  Megaphone,
  Pencil,
  PowerOff,
  ShieldOff,
  Trash2,
  X,
} from "lucide-react";
import {
  deleteAd,
  fetchMyAds,
  offlineAd,
  renewAd,
  updateAdDesc,
  type AdSlot,
  type AdsMineData,
} from "@/lib/sponsors";
import { p } from "@/lib/paths";
import { openTopUp } from "@/lib/topup";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 我的赞助
 * --------
 * 只管自己名下的位置：列表 / 状态 / 续费 / 改介绍 / 下架。
 * 所有写操作都先给确认，成功后重新拉一次列表 —— 状态和余额都以服务端为准。
 */

interface Props {
  locale?: Locale;
}

function dayText(iso: string, en: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return en
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ctrText(value: number | undefined): string {
  const n = Number(value) || 0;
  return n > 0 ? `${n.toFixed(1)}%` : "0%";
}

export default function MySponsors({ locale = "zh" }: Props) {
  const en = usesEnglishCopy(locale);
  const [data, setData] = useState<AdsMineData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "guest" | "forbidden" | "error">("loading");
  const [err, setErr] = useState("");
  const [flash, setFlash] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [busyId, setBusyId] = useState("");
  /** 待确认的操作：{ id, kind } */
  const [confirm, setConfirm] = useState<{ id: string; kind: "renew" | "offline" | "delete" } | null>(null);
  /** 正在编辑介绍的位置 */
  const [editing, setEditing] = useState<{ id: string; text: string; textEn: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetchMyAds();
    if (!res.ok) {
      if (res.reason === "unauth") return setState("guest");
      if (res.reason === "forbidden") {
        setErr(res.error || "");
        return setState("forbidden");
      }
      setErr(res.error || (en ? "Could not load your slots" : "没能加载你的赞助位"));
      return setState("error");
    }
    setData(res.data);
    setState("ready");
  }, [en]);

  useEffect(() => {
    void load();
  }, [load]);

  const note = (tone: "ok" | "warn", text: string) => {
    setFlash({ tone, text });
    window.setTimeout(() => setFlash(null), 3600);
  };

  const doRenew = async (id: string) => {
    setConfirm(null);
    setBusyId(id);
    const res = await renewAd(id);
    setBusyId("");
    if (!res.ok) {
      note("warn", res.error || (en ? "Renew failed" : "续费失败"));
      if (/积分|point|balance|余额/i.test(res.error || "")) {
        openTopUp({ need: data?.price, have: data?.balance, reason: en ? "Renewing a sponsored slot" : "续费赞助位", locale });
      }
      return;
    }
    note("ok", en ? "Renewed for another week." : `已续费 ${data?.days ?? 7} 天`);
    await load();
  };

  const doOffline = async (id: string) => {
    setConfirm(null);
    setBusyId(id);
    const res = await offlineAd(id);
    setBusyId("");
    if (!res.ok) {
      note("warn", res.error || (en ? "Could not take it down" : "下架失败"));
      return;
    }
    note("ok", en ? "Taken down — it no longer shows in the rail." : "已下架，赞助栏不再显示");
    await load();
  };

  const doDelete = async (id: string) => {
    setConfirm(null);
    setBusyId(id);
    const res = await deleteAd(id);
    setBusyId("");
    if (!res.ok) {
      note("warn", res.error || (en ? "Could not delete the record" : "删除失败"));
      return;
    }
    note("ok", en ? "Record deleted." : "记录已删除");
    await load();
  };

  const saveDesc = async () => {
    if (!editing) return;
    const text = editing.text.trim();
    if (!text) {
      note("warn", en ? "Description cannot be empty" : "介绍不能为空");
      return;
    }
    setBusyId(editing.id);
    /* 英文留空就存空串：右栏英文站会自动回落中文，不会出现空卡片 */
    const res = await updateAdDesc(editing.id, text, editing.textEn.trim());
    setBusyId("");
    if (!res.ok) {
      note("warn", res.error || (en ? "Save failed" : "保存失败"));
      return;
    }
    setEditing(null);
    note("ok", en ? "Description updated." : "介绍已更新，赞助栏会显示新文案");
    await load();
  };

  if (state === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {en ? "Loading your slots…" : "正在加载你的赞助位…"}
      </div>
    );
  }

  if (state === "guest") {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-[18px] border border-border bg-card text-accent">
          <Megaphone className="h-6 w-6" aria-hidden="true" />
        </span>
        <h2 className="mt-4 font-display text-lg font-extrabold text-foreground">{en ? "Sign in to manage slots" : "登录后管理你的赞助位"}</h2>
        <p className="mx-auto mt-2 max-w-sm text-[13px] leading-6 text-muted-foreground">
          {en ? "Your slots, renewals and edits live with your SolHub account." : "赞助位跟账号走，登录后可以看到状态、续费或下架。"}
        </p>
        <a href={p("/login/?next=/sponsor/mine/", locale)} className="btn btn-accent btn-lg mt-5">
          {en ? "Sign in" : "去登录"}
        </a>
      </div>
    );
  }

  if (state === "forbidden") {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <ShieldOff className="mx-auto h-9 w-9 text-muted-foreground/60" aria-hidden="true" />
        <h2 className="mt-3 font-display text-lg font-bold text-foreground">{en ? "No access" : "没有权限"}</h2>
        <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">{err || (en ? "You can only manage slots bought on your own account." : "只能管理自己账号下购买的赞助位。")}</p>
        <a href={p("/sponsor/", locale)} className="btn btn-outline mt-5 px-4 text-xs">
          {en ? "Back to ad slots" : "回到广告位"} 
        </a>
      </div>
    );
  }

  if (state === "error" || !data) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <AlertTriangle className="mx-auto h-8 w-8 text-warning" aria-hidden="true" />
        <p className="mt-3 text-sm font-medium text-foreground">{en ? "Could not load your slots" : "没能加载你的赞助位"}</p>
        <p className="mt-1 text-[12px] text-muted-foreground">{err}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-4">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  const live = data.ads.filter((a) => a.status === "live");
  const totals = data.stats || data.ads.reduce(
    (acc, slot) => {
      acc.impressions += Number(slot.stats?.impressions) || 0;
      acc.clicks += Number(slot.stats?.clicks) || 0;
      return acc;
    },
    { impressions: 0, clicks: 0, ctr: 0 },
  );
  if (!data.stats) {
    totals.ctr = totals.impressions > 0 ? Math.round((totals.clicks / totals.impressions) * 1000) / 10 : 0;
  }

  return (
    <div className="w-full">
      {/* 概览 */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Live slots" : "投放中"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">{live.length}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "My points" : "我的积分"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">{data.balance.toLocaleString("en-US")}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Renew price" : "续费价格"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">
            {data.price}
            <span className="ml-1 text-[11px] font-medium text-muted-foreground">{en ? `pts / ${data.days}d` : `积分 / ${data.days} 天`}</span>
          </p>
        </div>
      </div>

      {/* 曝光与点击 */}
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Impressions" : "累计曝光"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">{totals.impressions.toLocaleString("en-US")}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Clicks" : "累计点击"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">{totals.clicks.toLocaleString("en-US")}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] text-muted-foreground">{en ? "Click-through rate" : "点击率"}</p>
          <p className="mt-1 font-display text-xl font-extrabold text-foreground">{ctrText(totals.ctr)}</p>
        </div>
      </div>
      <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
        {en
          ? "First-party stats: a card counts an impression when at least half of it is visible; repeat views/clicks from the same visitor are deduplicated for 10 minutes. Actual exposure depends on site traffic and is not guaranteed."
          : "站内第一方统计：卡片至少露出一半计一次曝光；同一访客 10 分钟内重复曝光 / 点击只计一次。实际曝光取决于页面流量，不承诺固定曝光量。"}
      </p>

      {flash && (
        <p
          className={`mt-3 rounded-[10px] px-3.5 py-2.5 text-[12px] ${
            flash.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"
          }`}
          role="status"
        >
          {flash.text}
        </p>
      )}

      {data.ads.length === 0 ? (
        <div className="mt-4 rounded-[18px] border border-dashed border-border bg-card px-6 py-14 text-center">
          <Megaphone className="mx-auto h-8 w-8 text-muted-foreground/50" aria-hidden="true" />
          <p className="mt-3 text-[15px] font-semibold text-foreground">{en ? "No slots yet" : "还没有赞助位"}</p>
          <p className="mx-auto mt-1 max-w-sm text-[12px] leading-6 text-muted-foreground">
            {en
              ? `Slots start at ${data.price} points for 7 days — pick the left or right rail and your product shows across the site.`
              : `7 天 ${data.price} 积分起，可选左栏或右栏，产品会出现在全站对应赞助栏。`}
          </p>
          <a href={p("/sponsor/", locale)} className="btn btn-accent mt-5 btn-lg gap-1.5 px-5 text-sm">
            {en ? "Buy a slot" : "去购买赞助位"}
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {data.ads.map((slot: AdSlot) => {
            const liveNow = slot.status === "live";
            const isBusy = busyId === slot.id;
            const isEditing = editing?.id === slot.id;
            const targetType = slot.targetType || "product";
            const targetHref = !slot.slug
              ? ""
              : targetType === "event"
                ? p(`/events/detail/?slug=${encodeURIComponent(slot.slug)}`, locale)
                : targetType === "developer"
                  ? p(`/developers/?u=${encodeURIComponent(slot.slug)}`, locale)
                  : targetType === "bounty"
                    ? p("/world/?tab=bounty", locale)
                    : p(`/products/${slot.slug}/`, locale);
            const targetLabel = en
              ? targetType === "event"
                ? "view event"
                : targetType === "developer"
                  ? "view profile"
                  : targetType === "bounty"
                    ? "view bounty"
                    : "view product"
              : targetType === "event"
                ? "查看活动"
                : targetType === "developer"
                  ? "查看主页"
                  : targetType === "bounty"
                    ? "查看悬赏"
                    : "查看产品";
            return (
              <li key={slot.id} className="overflow-hidden card">
                <div className="flex items-start gap-3 p-4">
                  {slot.icon ? (
                    <img src={slot.icon} alt="" className="h-10 w-10 shrink-0 rounded-[10px] border border-border object-cover" />
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary text-[15px] font-bold text-foreground/70">
                      {slot.name.slice(0, 1)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-[15px] font-semibold text-foreground">{slot.name}</p>
                      <span className="shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-[11px] font-semibold leading-none text-muted-foreground">
                        {slot.side === "left" ? (en ? "Left rail" : "左栏") : en ? "Right rail" : "右栏"}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
                          liveNow ? "bg-success/10 text-success" : slot.status === "offline" ? "bg-secondary text-muted-foreground" : "bg-warning/10 text-warning"
                        }`}
                      >
                        {liveNow
                          ? en
                            ? `Live · ${slot.daysLeft}d left`
                            : `投放中 · 剩 ${slot.daysLeft} 天`
                          : slot.status === "offline"
                            ? en
                              ? "Taken down"
                              : "已下架"
                            : en
                              ? "Ended"
                              : "已到期"}
                      </span>
                    </div>
                    {isEditing ? (
                      <div className="mt-2 space-y-1.5">
                        <textarea
                          value={editing.text}
                          onChange={(e) => setEditing({ ...editing, text: e.target.value.slice(0, 90) })}
                          rows={2}
                          className="w-full rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px] leading-5 text-foreground outline-none focus:border-accent"
                          placeholder={en ? "One line about your product" : "一句话介绍你的产品"}
                        />
                        <textarea
                          value={editing.textEn}
                          onChange={(e) => setEditing({ ...editing, textEn: e.target.value.slice(0, 140) })}
                          rows={2}
                          className="w-full rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px] leading-5 text-foreground outline-none focus:border-accent"
                          placeholder={en ? "English description (optional)" : "英文介绍（可选，英文 / 日 / 韩站显示）"}
                        />
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => void saveDesc()} disabled={isBusy} className="btn btn-accent btn-xs gap-1">
                            {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />} {en ? "Save" : "保存"}
                          </button>
                          <button type="button" onClick={() => setEditing(null)} className="btn btn-outline btn-xs">
                            <X className="h-3 w-3" /> {en ? "Cancel" : "取消"}
                          </button>
                          <span className="text-[11px] text-muted-foreground">{editing.text.length}/90</span>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-muted-foreground">{slot.desc || (en ? "No description" : "还没有介绍")}</p>
                    )}
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      {en ? "Until " : "到期 "}
                      {dayText(slot.endAt, en)}
                      {targetHref && (
                        <>
                          {" · "}
                          <a href={targetHref} className="text-accent hover:underline">
                            {targetLabel}
                          </a>
                        </>
                      )}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {en
                        ? `Impressions ${(slot.stats?.impressions ?? 0).toLocaleString("en-US")} · Clicks ${(slot.stats?.clicks ?? 0).toLocaleString("en-US")} · CTR ${ctrText(slot.stats?.ctr)}`
                        : `曝光 ${(slot.stats?.impressions ?? 0).toLocaleString("en-US")} · 点击 ${(slot.stats?.clicks ?? 0).toLocaleString("en-US")} · 点击率 ${ctrText(slot.stats?.ctr)}`}
                    </p>
                  </div>
                </div>

                {/* 操作区 */}
                {confirm?.id === slot.id ? (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border bg-secondary/30 px-4 py-2.5">
                    <span className="text-[12px] text-foreground/80">
                      {confirm.kind === "renew"
                        ? en
                          ? `Renew for ${data.days} days and spend ${data.price} points?`
                          : `确认续费 ${data.days} 天、扣 ${data.price} 积分？`
                        : confirm.kind === "delete"
                          ? en
                            ? "Delete this record? It disappears from this list and cannot be restored."
                            : "确认删除这条记录？从列表移除，无法恢复。"
                          : en
                            ? "Take this slot down now? Remaining time is not refunded."
                            : "确认立即下架？剩余时间不退积分。"}
                    </span>
                    <div className="ml-auto flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          confirm.kind === "renew"
                            ? void doRenew(slot.id)
                            : confirm.kind === "delete"
                              ? void doDelete(slot.id)
                              : void doOffline(slot.id)
                        }
                        className="btn btn-accent btn-xs"
                      >
                        {en ? "Confirm" : "确认"}
                      </button>
                      <button type="button" onClick={() => setConfirm(null)} className="btn btn-outline btn-xs">
                        {en ? "Cancel" : "取消"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => setConfirm({ id: slot.id, kind: "renew" })}
                      disabled={isBusy || !liveNow}
                      className="btn btn-outline btn-xs disabled:opacity-40"
                    >
                      <CalendarPlus className="h-3 w-3" /> {en ? "Renew" : "续费"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing({ id: slot.id, text: slot.desc || "", textEn: slot.descEn || "" })}
                      disabled={isBusy || !!editing || !liveNow}
                      className="btn btn-outline btn-xs disabled:opacity-40"
                    >
                      <Pencil className="h-3 w-3" /> {en ? "Edit text" : "改介绍"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm({ id: slot.id, kind: "offline" })}
                      disabled={isBusy || !liveNow}
                      className="btn btn-outline btn-xs text-destructive hover:border-destructive/40 disabled:opacity-40"
                    >
                      <PowerOff className="h-3 w-3" /> {en ? "Take down" : "下架"}
                    </button>
                    {/* 删除只清记录：投放中的位置要先把「下架」再删，避免右栏还在展示却被删掉 */}
                    <button
                      type="button"
                      onClick={() => setConfirm({ id: slot.id, kind: "delete" })}
                      disabled={isBusy || liveNow}
                      title={liveNow ? (en ? "Take it down first" : "先下架才能删除") : undefined}
                      className="btn btn-outline btn-xs text-muted-foreground hover:border-destructive/40 hover:text-destructive disabled:opacity-40"
                    >
                      <Trash2 className="h-3 w-3" /> {en ? "Delete" : "删除"}
                    </button>
                    {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

    </div>
  );
}

import { useEffect, useState } from "react";
import { ArrowRight, Bell, Check, CheckCheck, Gift, Heart, Loader2, Trophy, MessageSquare } from "lucide-react";
import { p } from "@/lib/paths";
import { claimGift, fetchNotifications, markNotificationsRead, type NotificationItem } from "@/lib/notifications";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

function ago(iso: string, en: boolean): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = Math.max(0, Date.now() - t);
  if (diff < 60_000) return en ? "just now" : "刚刚";
  const min = Math.floor(diff / 60_000);
  if (min < 60) return en ? `${min}m ago` : `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return en ? `${hr}h ago` : `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return en ? `${day}d ago` : `${day} 天前`;
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatGiftDeadline(iso: string, en: boolean): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + 8 * 3600 * 1000);
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return en
    ? `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][month - 1]} ${day}`
    : `${month} 月 ${day} 日`;
}

function iconFor(type: string) {
  if (type === "gift") return Gift;
  if (type === "favorite") return Heart;
  if (type === "arena") return Trophy;
  if (type === "bounty_reply" || type === "bounty_accept") return MessageSquare;
  return Bell;
}

export default function NotificationsPage({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [loading, setLoading] = useState(true);
  const [guest, setGuest] = useState(false);
  const [error, setError] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [claiming, setClaiming] = useState("");
  const [giftMsg, setGiftMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    setError(false);
    const res = await fetchNotifications();
    setLoading(false);
    if (!res.ok) {
      if (res.unauthorized) setGuest(true);
      else setError(true);
      return;
    }
    setItems(res.items);
    if (res.unread > 0) {
      void markNotificationsRead({ all: true }).then(() => {
        window.dispatchEvent(new Event("solhub:notifications-read"));
      });
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const claimGiftNow = async (giftId: string) => {
    if (!giftId || claiming) return;
    setClaiming(giftId);
    setGiftMsg(null);
    const res = await claimGift(giftId);
    setClaiming("");
    if (!res.ok) {
      setGiftMsg({ tone: "warn", text: res.error || (en ? "Claim failed, try again." : "领取失败，请稍后重试") });
      return;
    }
    setItems((prev) =>
      prev.map((n) => (n.giftId === giftId ? { ...n, claimed: true, read: true } : n)),
    );
    setGiftMsg({
      tone: "ok",
      text: res.already
        ? en ? "This gift was already claimed — points are in your wallet." : "这份新年礼物已经领取过了，积分已在钱包里。"
        : en ? `Claimed! +${res.points || 0} points added to your wallet.` : `领取成功，+${res.points || 0} 积分已到账。`,
    });
    window.dispatchEvent(new Event("solhub:notifications-read"));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {en ? "Loading notifications…" : "正在加载通知…"}
      </div>
    );
  }

  if (guest) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-[18px] border border-border bg-card text-accent">
          <Bell className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 font-display text-xl font-extrabold text-foreground">{en ? "Sign in to see notifications" : "登录后查看通知"}</h1>
        <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
          {en
            ? "Comment, favorite, bounty and Arena updates will show up here."
            : "评论、收藏、悬赏与擂台结果会在这里通知你。"}
        </p>
        <a href={p("/login/?next=/notifications/", locale)} className="btn btn-accent btn-lg mt-5">
          {en ? "Sign in" : "去登录"}
        </a>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Notifications failed to load" : "通知没能加载出来"}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-4 btn-lg">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex items-center justify-between gap-2">
        <p className="text-[12px] text-muted-foreground">
          {en ? `${items.length} notifications` : `共 ${items.length} 条通知`}
        </p>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setItems((prev) => prev.map((n) => ({ ...n, read: true })));
              void markNotificationsRead({ all: true }).then(() => {
                window.dispatchEvent(new Event("solhub:notifications-read"));
              });
            }}
            className="inline-flex items-center gap-1.5 text-[12px] text-accent hover:underline"
          >
            <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {en ? "Mark all read" : "全部已读"}
          </button>
        )}
      </div>
      {giftMsg && (
        <p
          role="status"
          className={`mb-3 rounded-[10px] border px-3.5 py-2.5 text-[12px] leading-5 ${
            giftMsg.tone === "ok"
              ? "border-success/25 bg-success/10 text-success"
              : "border-destructive/25 bg-destructive/10 text-destructive"
          }`}
        >
          {giftMsg.text}
        </p>
      )}
      {items.length === 0 ? (
        <div className="card px-5 py-14 text-center text-[13px] text-muted-foreground">
          {en ? "Nothing yet — favorites, bounty replies and Arena results will appear here." : "暂时没有通知：产品被收藏、悬赏收到反馈或被采纳、擂台结果都会出现在这里。"}
        </div>
      ) : (
        <ul className="overflow-hidden card divide-y divide-border">
          {items.map((n) => {
            const Icon = iconFor(n.type);
            if (n.giftId) {
              const busy = claiming === n.giftId;
              const expired = !!n.giftExpiresAt && Date.now() >= Date.parse(n.giftExpiresAt);
              const deadline = n.giftExpiresAt ? formatGiftDeadline(n.giftExpiresAt, en) : "";
              return (
                <li key={n.id} className={n.read ? "" : "bg-accent/[0.04]"}>
                  <div className="flex flex-wrap items-start gap-3 px-4 py-3.5">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-[200px] flex-1">
                      <span className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-foreground">{n.title}</span>
                        {!n.read && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-label={en ? "Unread" : "未读"} />}
                      </span>
                      {n.body && <span className="mt-0.5 block text-[12px] leading-5 text-muted-foreground">{n.body}</span>}
                      <span className="mt-1 block text-[11px] text-muted-foreground/80">
                        {ago(n.at, en)}
                        {!n.claimed && deadline && (
                          <> · {expired ? (en ? "Expired" : "已过期") : (en ? `Valid until ${deadline}` : `有效期至 ${deadline}`)}</>
                        )}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                      {n.claimed ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2.5 py-1 text-[11.5px] font-semibold text-success">
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          {en ? "Claimed" : "已领取"}
                        </span>
                      ) : expired ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary px-2.5 py-1 text-[11.5px] font-semibold text-muted-foreground">
                          {en ? "Expired" : "已过期"}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void claimGiftNow(n.giftId as string)}
                          disabled={!!claiming}
                          className="btn btn-accent btn-sm gap-1.5 disabled:opacity-60"
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Gift className="h-3.5 w-3.5" aria-hidden="true" />}
                          {busy
                            ? en ? "Claiming…" : "领取中…"
                            : en ? `Claim ${n.giftPoints || 0} pts` : `领取 ${n.giftPoints || 0} 积分`}
                        </button>
                      )}
                      {n.href && (
                        <a
                          href={n.href}
                          className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-accent hover:underline"
                        >
                          {en ? "View event" : "查看活动"}
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </span>
                  </div>
                </li>
              );
            }
            return (
              <li key={n.id}>
                <a
                  href={n.href || "#"}
                  className={`flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-secondary/40 ${n.read ? "" : "bg-accent/[0.04]"}`}
                >
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-semibold text-foreground">{n.title}</span>
                      {!n.read && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-label={en ? "Unread" : "未读"} />}
                    </span>
                    {n.body && <span className="mt-0.5 block text-[12px] leading-5 text-muted-foreground">{n.body}</span>}
                    <span className="mt-1 block text-[11px] text-muted-foreground/80">{ago(n.at, en)}</span>
                  </span>
                  <ArrowRight className="mt-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

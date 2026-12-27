import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Clock,
  Coins,
  Gift,
  Loader2,
  MessageSquare,
  Plus,
} from "lucide-react";
import ListingIcon from "@/components/ListingIcon";
import { p } from "@/lib/paths";
import {
  MarketError,
  acceptBounty,
  closeBounty,
  fetchBounties,
  type BountyData,
  type BountyItem,
} from "@/lib/launchpad";
import { dateText, timeAgo } from "@/lib/world-format";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 我的悬赏：管理自己发布的悬赏。
 * 查看反馈、采纳回复（立即打款给反馈者）、关闭悬赏并退回未采纳的剩余托管。
 */

const STATUS_LABEL: Record<string, { zh: string; en: string; tone: string }> = {
  open: { zh: "进行中", en: "Open", tone: "border-success/35 bg-success/10 text-success" },
  done: { zh: "已发完", en: "Fulfilled", tone: "border-border bg-secondary text-muted-foreground" },
  closed: { zh: "已关闭", en: "Closed", tone: "border-border bg-secondary text-muted-foreground" },
  expired: { zh: "已过期", en: "Expired", tone: "border-border bg-secondary text-muted-foreground" },
};

export default function MyBounties({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [data, setData] = useState<BountyData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [tab, setTab] = useState<"all" | "open" | "ended">("all");
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [accepting, setAccepting] = useState("");
  const [closing, setClosing] = useState("");
  const [confirmClose, setConfirmClose] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await fetchBounties();
      setData(d);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const accept = async (b: BountyItem, replyId: string) => {
    if (accepting) return;
    setAccepting(replyId);
    setMsg(null);
    try {
      const res = await acceptBounty(b.id, replyId);
      setMsg({
        tone: "ok",
        text: en
          ? `Accepted — ${res.payout} points sent to the reviewer.`
          : `已采纳，${res.payout} 积分已发给反馈者。`,
      });
      await load();
    } catch (err) {
      setMsg({
        tone: "warn",
        text: err instanceof MarketError ? err.message : en ? "Could not accept. Try again." : "采纳失败，请稍后重试。",
      });
    } finally {
      setAccepting("");
    }
  };

  const close = async (b: BountyItem) => {
    if (closing) return;
    setClosing(b.id);
    setConfirmClose("");
    setMsg(null);
    try {
      const res = await closeBounty(b.id);
      setMsg({
        tone: "ok",
        text: en
          ? `Closed — ${res.refund} escrowed points returned to your wallet.`
          : `悬赏已关闭，剩余托管的 ${res.refund} 积分已退回你的钱包。`,
      });
      await load();
    } catch (err) {
      setMsg({
        tone: "warn",
        text: err instanceof MarketError ? err.message : en ? "Could not close. Try again." : "关闭失败，请稍后重试。",
      });
    } finally {
      setClosing("");
    }
  };

  if (state === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {en ? "Loading your bounties…" : "正在加载你的悬赏…"}
      </div>
    );
  }

  if (state === "error" || !data) {
    return (
      <div className="card mx-auto my-12 max-w-md px-6 py-12 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Could not load bounties" : "悬赏加载失败"}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-4">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  if (!data.me) {
    return (
      <div className="container-page max-w-md py-16 text-center">
        <Gift className="mx-auto h-8 w-8 text-accent" aria-hidden="true" />
        <h1 className="mt-3 font-display text-xl font-extrabold text-foreground">
          {en ? "My bounties" : "我的悬赏"}
        </h1>
        <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
          {en ? "Sign in to see and manage the bounties you posted." : "登录后查看和管理你发布的悬赏。"}
        </p>
        <a
          href={p(`/login/?next=${encodeURIComponent("/bounties/mine/")}`, locale)}
          className="btn btn-accent mt-4 px-4 text-xs"
        >
          {en ? "Sign in" : "去登录"}
        </a>
      </div>
    );
  }

  const mine = data.items.filter((b) => b.mine);
  const openCount = mine.filter((b) => b.status === "open").length;
  const endedCount = mine.length - openCount;
  const shown = mine.filter((b) => tab === "all" || (tab === "open" ? b.status === "open" : b.status !== "open"));

  return (
    <div className="container-page max-w-5xl py-8">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <a
            href={p("/world/?tab=bounty", locale)}
            className="mb-2 inline-flex items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {en ? "All bounties" : "全部悬赏"}
          </a>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">
            {en ? "My bounties" : "我的悬赏"}
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {en
              ? "Review feedback, accept replies, or close a bounty and get unused escrow back."
              : "查看反馈、采纳回复，或关闭悬赏并退回剩余托管。"}
          </p>
        </div>
        <a href={p("/bounties/create/", locale)} className="btn btn-accent px-4 text-xs">
          <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          {en ? "Post a bounty" : "发起悬赏"}
        </a>
      </header>

      <div className="segmented mb-4" role="tablist">
        {(
          [
            { key: "all" as const, label: `${en ? "All" : "全部"} ${mine.length}` },
            { key: "open" as const, label: `${en ? "Open" : "进行中"} ${openCount}` },
            { key: "ended" as const, label: `${en ? "Ended" : "已结束"} ${endedCount}` },
          ]
        ).map((t) => (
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

      {msg && (
        <p
          className={`mb-3 rounded-[10px] px-3.5 py-2.5 text-[12px] ${
            msg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"
          }`}
          role="status"
        >
          {msg.text}
        </p>
      )}

      {mine.length === 0 ? (
        <div className="card px-5 py-14 text-center">
          <Gift className="mx-auto h-6 w-6 text-accent" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground">
            {en ? "You have not posted any bounty yet" : "你还没有发布过悬赏"}
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {en
              ? "Escrow points and let real users try your product and write feedback."
              : "托管积分，让真实用户体验产品并给出反馈。"}
          </p>
          <a href={p("/bounties/create/", locale)} className="btn btn-accent mt-4">
            {en ? "Post a bounty" : "发起悬赏"}
          </a>
        </div>
      ) : shown.length === 0 ? (
        <div className="card px-5 py-12 text-center text-[13px] text-muted-foreground">
          {tab === "open"
            ? en
              ? "No open bounties right now."
              : "当前没有进行中的悬赏。"
            : en
              ? "No ended bounties yet."
              : "还没有已结束的悬赏。"}
        </div>
      ) : (
        <ul className="grid gap-4">
          {shown.map((b) => {
            const st = STATUS_LABEL[b.status] || STATUS_LABEL.open;
            const open = b.status === "open";
            const replied = b.replies.length;
            return (
              <li key={b.id} className="card p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-full border px-2 py-px text-[10px] font-medium ${st.tone}`}>
                        {en ? st.en : st.zh}
                      </span>
                      <span className="text-[11px] text-muted-foreground">· {timeAgo(b.createdAt, en)}</span>
                    </div>
                    <h3 className="mt-1.5 font-display text-[15px] font-extrabold leading-snug text-foreground">{b.title}</h3>
                    <p className="mt-1 whitespace-pre-line text-[12.5px] leading-[1.65] text-muted-foreground">{b.desc}</p>
                    {b.productSlug && (
                      <a
                        href={p(`/products/${b.productSlug}/`, locale)}
                        className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-secondary/40 py-0.5 pl-1 pr-2.5 text-[11.5px] text-foreground/80 transition-colors hover:border-accent/50 hover:text-accent"
                      >
                        <ListingIcon icon={b.productIcon} name={b.productName || b.productSlug} size="h-5 w-5 rounded-[10px] text-[9px]" />
                        <span className="truncate">{b.productName || b.productSlug}</span>
                        <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-medium text-foreground/80">
                        <Coins className="h-3 w-3 text-accent" aria-hidden="true" />
                        {en ? `${b.unit} pts / feedback · reviewer gets ${b.unitPayout}` : `每条 ${b.unit} 积分 · 采纳到手 ${b.unitPayout}`}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Gift className="h-3 w-3" aria-hidden="true" />
                        {en ? `${b.remaining} / ${b.slots} slots left` : `剩余 ${b.remaining} / ${b.slots} 条`}
                      </span>
                      {open && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {en ? `ends ${dateText(b.expiresAt, en)}` : `截止 ${dateText(b.expiresAt, en)}`}
                        </span>
                      )}
                    </div>
                  </div>

                  {open && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                      {confirmClose === b.id ? (
                        <>
                          <span className="text-[11px] text-muted-foreground">
                            {en ? "Close and refund unused escrow?" : "确认关闭并退回剩余托管？"}
                          </span>
                          <button
                            type="button"
                            onClick={() => void close(b)}
                            disabled={closing === b.id}
                            className="btn btn-accent btn-xs disabled:opacity-50"
                          >
                            {closing === b.id ? (en ? "Closing…" : "关闭中…") : en ? "Confirm" : "确认关闭"}
                          </button>
                          <button type="button" onClick={() => setConfirmClose("")} className="btn btn-outline btn-xs">
                            {en ? "Cancel" : "取消"}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClose(b.id)}
                          disabled={closing === b.id}
                          className="btn btn-outline btn-xs disabled:opacity-50"
                        >
                          {en ? "Close & refund unused" : "关闭并退回剩余托管"}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="mt-3 border-t border-border pt-3">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    <MessageSquare className="h-3 w-3" aria-hidden="true" />
                    {en ? `Feedback (${replied})` : `反馈（${replied}）`}
                  </p>
                  {replied === 0 ? (
                    <p className="mt-2 text-[12px] text-muted-foreground">
                      {open
                        ? en
                          ? "No feedback yet. Share your bounty — you can also feature it in Sponsored slots."
                          : "还没有反馈。可以催一催大家，也可以把悬赏投放到赞助位让更多人看到。"
                        : en
                          ? "No feedback was accepted."
                          : "这个悬赏没有采纳任何反馈。"}
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {b.replies.map((r) => (
                        <li key={r.id} className="rounded-[10px] border border-border bg-secondary/25 px-3 py-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11.5px]">
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-card text-[10px] font-bold text-foreground/70">
                                {(r.userName || r.userHandle || "?").slice(0, 1).toUpperCase()}
                              </span>
                              <span className="font-semibold text-foreground">{r.userName || r.userHandle}</span>
                              <span className="text-muted-foreground">@{r.userHandle} · {timeAgo(r.createdAt, en)}</span>
                            </span>
                            {r.accepted ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-px text-[10.5px] font-medium text-success">
                                <Check className="h-3 w-3" aria-hidden="true" />
                                {en ? `Accepted · +${r.payout} pts` : `已采纳 · +${r.payout} 积分`}
                              </span>
                            ) : (
                              open && (
                                <button
                                  type="button"
                                  onClick={() => void accept(b, r.id)}
                                  disabled={accepting === r.id}
                                  className="inline-flex items-center gap-1 rounded-full border border-accent/45 px-2.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent/10 disabled:opacity-50"
                                >
                                  {accepting === r.id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Check className="h-3 w-3" aria-hidden="true" />}
                                  {en ? `Accept · pay ${b.unitPayout} pts` : `采纳并支付 ${b.unitPayout} 积分`}
                                </button>
                              )
                            )}
                          </div>
                          <p className="mt-1.5 whitespace-pre-line text-[12.5px] leading-[1.6] text-foreground/85">{r.text}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Clock,
  Coins,
  Gift,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  X,
} from "lucide-react";
import ListingIcon from "@/components/ListingIcon";
import { p } from "@/lib/paths";
import { openTopUp } from "@/lib/topup";
import { fetchRewards, type RewardCard } from "@/lib/rewards";
import {
  MarketError,
  acceptBounty,
  closeBounty,
  createBounty,
  fetchBounties,
  replyBounty,
  type BountyData,
  type BountyItem,
} from "@/lib/launchpad";
import { dateText, timeAgo } from "@/lib/world-format";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 世界 · 悬赏
 *
 * 作者用积分换真实反馈：发布时把 unit × slots 托管进悬赏池，反馈者写反馈，
 * 作者采纳一条就实时发一条给反馈者（平台留 10% 服务费）；到期没人采纳的
 * 剩余托管原价退回发布者（前端只是出口，退款在 Worker 读列表时自动结算）。
 */

const STATUS_LABEL: Record<string, { zh: string; en: string; tone: string }> = {
  open: { zh: "进行中", en: "Open", tone: "border-success/35 bg-success/10 text-success" },
  done: { zh: "已发完", en: "Fulfilled", tone: "border-border bg-secondary text-muted-foreground" },
  closed: { zh: "已关闭", en: "Closed", tone: "border-border bg-secondary text-muted-foreground" },
  expired: { zh: "已过期", en: "Expired", tone: "border-border bg-secondary text-muted-foreground" },
};

export default function BountyBoard({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [data, setData] = useState<BountyData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [bountyCards, setBountyCards] = useState<RewardCard[]>([]);
  const [useBountyCard, setUseBountyCard] = useState(false);

  /* 发布弹窗 */
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [productSlug, setProductSlug] = useState("");
  const [unit, setUnit] = useState(100);
  const [slots, setSlots] = useState(1);
  const [busy, setBusy] = useState(false);

  /* 反馈输入：同一时间只展开一条悬赏的输入框 */
  const [replyFor, setReplyFor] = useState("");
  const [replyText, setReplyText] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [accepting, setAccepting] = useState("");
  const [closing, setClosing] = useState("");

  const load = useCallback(async () => {
    setState("loading");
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

  useEffect(() => {
    if (!createOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCreateOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [createOpen]);

  const openCreate = () => {
    setMsg(null);
    setTitle("");
    setDesc("");
    setProductSlug("");
    setUnit(data?.rules.units[1] || 100);
    setSlots(1);
    setUseBountyCard(false);
    setCreateOpen(true);
    void fetchRewards()
      .then((d) => setBountyCards((d.inventory?.cards || []).filter((c) => c.item === "bounty" && !c.used)))
      .catch(() => {});
  };

  const submitCreate = async () => {
    if (busy || !data) return;
    setBusy(true);
    setMsg(null);
    try {
      await createBounty({
        title: title.trim(),
        desc: desc.trim(),
        productSlug,
        unit,
        slots,
        cardId: useBountyCard && bountyCards[0] ? bountyCards[0].id : undefined,
      });
      setCreateOpen(false);
      setMsg({
        tone: "ok",
        text: useBountyCard && bountyCards[0]
          ? en
            ? "Bounty is live — your bounty card covered part of the escrow."
            : "悬赏已发布，已使用悬赏次卡抵扣托管积分。"
          : en
            ? "Bounty is live — feedback can be submitted now."
            : "悬赏已发布，大家现在就可以提交反馈了。",
      });
      setUseBountyCard(false);
      await load();
    } catch (err) {
      const e = err instanceof MarketError ? err : null;
      const text = e?.message || (en ? "Could not publish. Try again." : "发布失败，请稍后重试。");
      setMsg({ tone: "warn", text });
      if (e && (e.status === 402 || /积分不够|insufficient/i.test(text))) {
        const need = typeof e.data.need === "number" ? e.data.need : unit * slots;
        const have = typeof e.data.balance === "number" ? e.data.balance : data.me?.balance;
        openTopUp({ need, have, reason: en ? "Bounty escrow" : "发布悬赏", locale });
      }
    } finally {
      setBusy(false);
    }
  };

  const submitReply = async (id: string) => {
    if (replyBusy) return;
    setReplyBusy(true);
    setMsg(null);
    try {
      await replyBounty(id, replyText.trim());
      setReplyFor("");
      setReplyText("");
      setMsg({ tone: "ok", text: en ? "Feedback submitted — the author can now accept it." : "反馈已提交，等待作者采纳。" });
      await load();
    } catch (err) {
      const text = err instanceof MarketError ? err.message : en ? "Could not submit. Try again." : "提交失败，请稍后重试。";
      setMsg({ tone: "warn", text });
    } finally {
      setReplyBusy(false);
    }
  };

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
      setMsg({ tone: "warn", text: err instanceof MarketError ? err.message : en ? "Could not accept. Try again." : "采纳失败，请稍后重试。" });
    } finally {
      setAccepting("");
    }
  };

  const close = async (b: BountyItem) => {
    if (closing) return;
    setClosing(b.id);
    setMsg(null);
    try {
      const res = await closeBounty(b.id);
      setMsg({
        tone: "ok",
        text: en
          ? `Closed — ${res.refund} escrowed points returned to you.`
          : `悬赏已关闭，剩余托管的 ${res.refund} 积分已退回你的钱包。`,
      });
      await load();
    } catch (err) {
      setMsg({ tone: "warn", text: err instanceof MarketError ? err.message : en ? "Could not close. Try again." : "关闭失败，请稍后重试。" });
    } finally {
      setClosing("");
    }
  };

  if (state === "loading") {
    return (
      <div className="grid gap-3" aria-busy="true">
        <div className="card h-36 animate-pulse" />
        <div className="card h-32 animate-pulse" />
      </div>
    );
  }

  if (state === "error" || !data) {
    return (
      <div className="card px-5 py-14 text-center">
        <p className="text-sm font-medium text-foreground">{en ? "Could not load bounties" : "悬赏加载失败"}</p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-4">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  const me = data.me;
  const total = unit * slots;
  const balance = me?.balance ?? 0;
  const hasBountyCard = bountyCards.length > 0;
  /* 悬赏次卡面额 400 积分，最多抵掉实际托管总额（不找零，超过部分补差价） */
  const cardOff = useBountyCard && hasBountyCard ? Math.min(total, 400) : 0;
  const due = Math.max(0, total - cardOff);
  const enough = balance >= due;
  const openCount = data.items.filter((b) => b.status === "open").length;

  return (
    <div className="space-y-4">
      {/* 头部 */}
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-xl">
            <h2 className="font-display text-lg font-extrabold tracking-tight text-foreground sm:text-xl">
              {en ? "Pay points for real feedback" : "用积分换真实反馈"}
            </h2>
            <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
              {en
                ? "Escrow points and let users try your product and write feedback. Accept a reply and the reviewer gets paid instantly; unused escrow is refunded when the bounty ends or is closed."
                : "发布时把积分托管进悬赏池，用户体验后写反馈；你采纳哪条，积分就实时发给谁。没人采纳的部分到期或关闭时原路退回。"}
            </p>
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              {me ? (
                <button type="button" onClick={openCreate} className="btn btn-accent">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {en ? "Post a bounty" : "发布悬赏"}
                </button>
              ) : (
                <a href={p("/login/?next=/world/", locale)} className="btn btn-accent px-4 text-xs">
                  {en ? "Sign in to post" : "登录后发布悬赏"}
                </a>
              )}
              {me && (
                <span className="text-[11px] text-muted-foreground">
                  {en ? "Balance " : "余额 "}
                  <strong className="font-semibold text-foreground">{balance.toLocaleString("en-US")}</strong>
                  {" · "}
                  <button
                    type="button"
                    onClick={() => openTopUp({ reason: en ? "Bounty escrow" : "发布悬赏", locale })}
                    className="text-accent hover:underline"
                  >
                    {en ? "Top up" : "充值"}
                  </button>
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full border border-border bg-secondary/40 px-3 py-1 text-[11px] text-muted-foreground">
              {en ? `${openCount} open` : `${openCount} 个进行中`}
            </span>
            <span className="rounded-full border border-border bg-secondary/40 px-3 py-1 text-[11px] text-muted-foreground">
              {en ? `${data.rules.ttlDays} days · unpaid refunded` : `${data.rules.ttlDays} 天有效 · 未采纳退回`}
            </span>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span>
            {en
              ? `Bounty amount is set by the poster (${data.rules.units.join(" / ")} point tiers when posting)`
              : `悬赏积分由发布者设定（发布时可选 ${data.rules.units.join(" / ")} 积分档）`}
          </span>
          <span>{en ? "Reviewers receive 90% (10% platform fee)" : "被采纳者得 90%（平台服务费 10%）"}</span>
          <span>{en ? `Up to ${data.rules.maxSlots} feedback slots per bounty` : `单个悬赏最多 ${data.rules.maxSlots} 条`}</span>
        </div>
      </section>

      {msg && (
        <p className={`rounded-[10px] px-3.5 py-2.5 text-[12px] ${msg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
          {msg.text}
        </p>
      )}

      {/* 列表 */}
      {data.items.length === 0 ? (
        <div className="card px-5 py-14 text-center">
          <Gift className="mx-auto h-6 w-6 text-accent" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground">{en ? "No bounties yet" : "还没有悬赏"}</p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {en ? "Post the first bounty and get honest feedback from real users." : "发布第一个悬赏，让真实用户帮你体验产品、提意见。"}
          </p>
          {me && (
            <button type="button" onClick={openCreate} className="btn btn-accent mt-4">
              {en ? "Post a bounty" : "发布悬赏"}
            </button>
          )}
        </div>
      ) : (
        <ul className="grid gap-3">
          {data.items.map((b) => {
            const st = STATUS_LABEL[b.status] || STATUS_LABEL.open;
            const open = b.status === "open";
            const repliedByMe = !!me && b.replies.some((r) => r.userHandle === me.handle);
            const canReply = !!me && open && !b.mine && !repliedByMe;
            const replied = b.replies.length;
            return (
              <li key={b.id} className="card p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-full border px-2 py-px text-[10px] font-medium ${st.tone}`}>
                        {en ? st.en : st.zh}
                      </span>
                      <span className="text-[11px] text-muted-foreground">@{b.ownerHandle}</span>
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
                      {b.mine && open && (
                        <button
                          type="button"
                          onClick={() => void close(b)}
                          disabled={closing === b.id}
                          className="text-[11px] text-muted-foreground underline-offset-2 hover:text-destructive hover:underline disabled:opacity-50"
                        >
                          {closing === b.id ? (en ? "Closing…" : "关闭中…") : en ? "Close & refund unused" : "关闭并退回剩余托管"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* 反馈列表 */}
                <div className="mt-3 border-t border-border pt-3">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    <MessageSquare className="h-3 w-3" aria-hidden="true" />
                    {en ? `Feedback (${replied})` : `反馈（${replied}）`}
                  </p>
                  {replied === 0 ? (
                    <p className="mt-2 text-[12px] text-muted-foreground">
                      {open
                        ? en
                          ? "No feedback yet — be the first to try it and reply."
                          : "还没有反馈，来当第一个体验并留言的人。"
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
                              b.mine && open && (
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

                  {/* 写反馈入口 */}
                  {canReply && (
                    <div className="mt-3">
                      {replyFor === b.id ? (
                        <div className="rounded-[10px] border border-border bg-secondary/20 p-2.5">
                          <textarea
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            rows={3}
                            maxLength={600}
                            placeholder={en ? "Share what you tried and what could be better (10+ chars, no links)…" : "写下你的真实体验或改进建议（至少 10 字，不放链接）…"}
                            className="w-full resize-none rounded-[10px] border border-border bg-card px-2.5 py-2 text-[12.5px] leading-5 text-foreground outline-none placeholder:text-muted-foreground focus:border-accent/60"
                          />
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <span className="text-[10.5px] text-muted-foreground">
                              {en ? `${replyText.trim().length}/600 · accepted = ${b.unitPayout} pts` : `${replyText.trim().length}/600 · 被采纳可得 ${b.unitPayout} 积分`}
                            </span>
                            <span className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyFor("");
                                  setReplyText("");
                                }}
                                className="rounded-full px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                              >
                                {en ? "Cancel" : "取消"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void submitReply(b.id)}
                                disabled={replyBusy || replyText.trim().length < 10}
                                className="inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1 text-[11px] font-medium text-background disabled:opacity-45"
                              >
                                {replyBusy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Send className="h-3 w-3" aria-hidden="true" />}
                                {en ? "Submit" : "提交反馈"}
                              </button>
                            </span>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setReplyFor(b.id);
                            setReplyText("");
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-[11.5px] font-medium text-foreground/85 transition-colors hover:border-accent/50 hover:text-accent"
                        >
                          <MessageSquare className="h-3 w-3" aria-hidden="true" />
                          {en ? `Write feedback · earn ${b.unitPayout} pts if accepted` : `写反馈 · 被采纳得 ${b.unitPayout} 积分`}
                        </button>
                      )}
                    </div>
                  )}
                  {me && open && !b.mine && repliedByMe && (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      {en ? "You already submitted feedback — waiting for the author to review." : "你已提交反馈，等待作者采纳。"}
                    </p>
                  )}
                  {!me && open && (
                    <a href={p("/login/?next=/world/", locale)} className="mt-2 inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline">
                      {en ? "Sign in to write feedback" : "登录后写反馈"}
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* 发布悬赏弹窗 */}
      {createOpen && me && (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={en ? "Post a bounty" : "发布悬赏"}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCreateOpen(false);
          }}
        >
          <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[18px] border border-border bg-card p-5 shadow-xl sm:rounded-[18px]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-extrabold text-foreground">{en ? "Post a bounty" : "发布悬赏"}</h3>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  {en ? "Points are escrowed now; you pay reviewers as you accept their feedback." : "发布时先托管积分，采纳反馈时才真正付给反馈者。"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label={en ? "Close" : "关闭"}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px]">
              <span className="text-muted-foreground">{en ? "My points" : "我的积分"}</span>
              <span className="inline-flex items-center gap-2">
                <strong className="font-display text-[15px] tabular-nums text-foreground">{balance.toLocaleString("en-US")}</strong>
                <button type="button" onClick={() => openTopUp({ need: total, have: balance, reason: en ? "Bounty escrow" : "发布悬赏", locale })} className="text-[11px] font-medium text-accent hover:underline">
                  {en ? "Top up" : "充值"}
                </button>
              </span>
            </div>

            <label className="mt-4 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              {en ? "Title" : "标题"}
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={60}
              placeholder={en ? "e.g. Try my tool and tell me what confused you" : "例如：试用我的工具，告诉我哪里不好用"}
              className="mt-1.5 h-9 w-full rounded-[10px] border border-border bg-card px-3 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus:border-accent/60"
            />

            <label className="mt-3 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              {en ? "What feedback do you want?" : "想让大家反馈什么"}
            </label>
            <textarea
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder={en ? "Describe the product, who it is for, and 2-3 concrete questions." : "说清产品是什么、面向谁，以及你最想知道的 2-3 个问题。"}
              className="mt-1.5 w-full resize-none rounded-[10px] border border-border bg-card px-3 py-2 text-[12.5px] leading-5 text-foreground outline-none placeholder:text-muted-foreground focus:border-accent/60"
            />

            {me.products.length > 0 && (
              <>
                <label className="mt-3 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  {en ? "Link one of my products (optional)" : "关联我的产品（可选）"}
                </label>
                <select
                  value={productSlug}
                  onChange={(e) => setProductSlug(e.target.value)}
                  className="mt-1.5 h-9 w-full rounded-[10px] border border-border bg-card px-2.5 text-[12.5px] text-foreground outline-none focus:border-accent/60"
                >
                  <option value="">{en ? "No product attached" : "不关联产品"}</option>
                  {me.products.map((prod) => (
                    <option key={prod.slug} value={prod.slug}>
                      {prod.name}
                    </option>
                  ))}
                </select>
              </>
            )}

            <label className="mt-3 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              {en ? "Reward per accepted feedback" : "每条被采纳反馈的悬赏"}
            </label>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {data.rules.units.map((u) => {
                const on = unit === u;
                return (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUnit(u)}
                    className={`rounded-[10px] border px-2 py-2 text-center transition-colors ${on ? "border-accent/60 bg-accent/5" : "border-border hover:bg-secondary/40"}`}
                  >
                    <span className="block font-display text-[14px] font-extrabold text-foreground">{u}</span>
                    <span className="block text-[10px] text-muted-foreground">{en ? `reviewer +${Math.floor(u * 0.9)}` : `到手 ${Math.floor(u * 0.9)}`}</span>
                  </button>
                );
              })}
            </div>

            <label className="mt-3 block text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              {en ? "How many feedback slots?" : "需要几条反馈"}
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              {Array.from({ length: data.rules.maxSlots }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSlots(n)}
                  className={`h-8 w-8 rounded-[9px] border text-[12px] font-semibold transition-colors ${
                    slots === n ? "border-accent bg-accent text-accent-foreground" : "border-border text-foreground/80 hover:bg-secondary/40"
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>

            {hasBountyCard && (
              <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-[10px] border border-accent/40 bg-accent/[0.05] px-3 py-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={useBountyCard}
                  onChange={(e) => setUseBountyCard(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                />
                <span className="min-w-0">
                  <span className="block font-semibold text-foreground">
                    {en ? `Use a bounty card (you have ${bountyCards.length})` : `使用悬赏次卡（你有 ${bountyCards.length} 张）`}
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    {en ? "Covers up to 400 pts of escrow (no change if smaller; pay the rest)." : "最多抵扣 400 积分托管（托管不足 400 按实际抵扣、不找零；超出部分补差价）。"} · <a className="text-accent hover:underline" href="/rewards/?tab=mine">{en ? "My benefits" : "我的权益"}</a>
                  </span>
                </span>
              </label>
            )}

            <div className="mt-4 flex items-center justify-between rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[12px]">
              <span className="text-muted-foreground">{en ? "Escrow now" : "现在托管"}</span>
              <span className="inline-flex items-center gap-1 font-display text-[15px] font-extrabold text-foreground">
                <Coins className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                {cardOff > 0 ? (
                  <>
                    {total} − {cardOff} = {due} {en ? "pts" : "积分"}
                  </>
                ) : (
                  <>
                    {unit} × {slots} = {total} {en ? "pts" : "积分"}
                  </>
                )}
              </span>
            </div>

            {!enough && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/30 bg-warning/10 px-3 py-2 text-[11.5px] text-warning">
                <span>
                  {en
                    ? `Need ${due - balance} more points (balance ${balance.toLocaleString("en-US")}).`
                    : `还差 ${due - balance} 积分（当前 ${balance.toLocaleString("en-US")}）。`}
                </span>
                <button
                  type="button"
                  onClick={() => openTopUp({ need: total, have: balance, reason: en ? "Bounty escrow" : "发布悬赏", locale })}
                  className="shrink-0 rounded-full border border-warning/50 px-2.5 py-1 text-[11px] font-medium text-warning hover:bg-warning/10"
                >
                  {en ? "Top up" : "充值积分"}
                </button>
              </div>
            )}

            {msg && (
              <p className={`mt-3 rounded-[10px] px-3 py-2 text-[11.5px] ${msg.tone === "ok" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
                {msg.text}
              </p>
            )}

            <button
              type="button"
              onClick={() => void submitCreate()}
              disabled={busy || title.trim().length < 4 || desc.trim().length < 10 || !enough}
              className="btn btn-accent mt-4 btn-lg w-full gap-1.5 text-[13px] disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Gift className="h-4 w-4" aria-hidden="true" />}
              {cardOff > 0
                ? en
                  ? `Escrow & publish · ${due} points + card`
                  : `托管并发布 · 扣 ${due} 积分 + 悬赏次卡`
                : en
                  ? `Escrow & publish · ${total} points`
                  : `托管并发布 · 扣 ${total} 积分`}
            </button>
            <p className="mt-2 text-center text-[10.5px] text-muted-foreground">
              {en
                ? `${data.rules.ttlDays} days to collect feedback; unused escrow is refunded automatically when it expires or when you close it.`
                : `${data.rules.ttlDays} 天内收集反馈；到期或你主动关闭时，未采纳部分的托管积分原路退回。`}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

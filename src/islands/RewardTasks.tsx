/**
 * 权益 · 任务中心
 *
 * 权益卡只能通过完成任务免费领取（不再有积分抽卡与权益卡市场）。
 * 右上角「领取」由 Worker 校验行为是否真实完成，每项任务一生只能领一次；
 * 领到的卡进「我的权益」，再到对应功能页直接抵扣。
 */
import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Gift,
  Loader2,
  MessageSquare,
  Package,
  RefreshCw,
  Sparkles,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import { p } from "@/lib/paths";
import { cx } from "@/lib/utils";
import { MarketError } from "@/lib/launchpad";
import {
  claimRewardTask,
  fetchRewardTasks,
  type RewardTask,
} from "@/lib/rewards";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

function timeText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function actionIcon(action: string) {
  switch (action) {
    case "creators": return Users;
    case "submit": return Package;
    case "bounty": return MessageSquare;
    case "invite": return UserPlus;
    default: return User;
  }
}

export default function RewardTasks({
  locale = "zh",
  onOpenMine,
}: {
  locale?: Locale;
  onOpenMine?: () => void;
}) {
  const en = usesEnglishCopy(locale);
  const loginHref = p(`/login/?next=${encodeURIComponent("/rewards/")}`, locale);

  const [loading, setLoading] = useState(true);
  const [loggedIn, setLoggedIn] = useState(false);
  const [tasks, setTasks] = useState<RewardTask[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      const d = await fetchRewardTasks();
      setLoggedIn(d.loggedIn);
      setTasks(d.tasks);
    } catch {
      setError(en ? "Could not load tasks." : "读取任务失败，请稍后再试。");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void (async () => {
      try {
        const d = await fetchRewardTasks();
        if (!alive) return;
        setLoggedIn(d.loggedIn);
        setTasks(d.tasks);
      } catch {
        if (alive) setError(en ? "Could not load tasks." : "读取任务失败，请稍后再试。");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const actionHref = (action: string): string => {
    switch (action) {
      case "profile": return p("/account/", locale);
      case "creators": return p("/world/?tab=creators", locale);
      case "submit": return p("/submit/", locale);
      case "bounty": return p("/world/?tab=bounty", locale);
      case "invite": return p("/wallet/", locale);
      default: return p("/rewards/", locale);
    }
  };

  const claimableCount = tasks.filter((t) => t.status === "claimable").length;
  const claimedCount = tasks.filter((t) => t.status === "claimed").length;

  const claim = async (task: RewardTask) => {
    setBusyId(task.id);
    setError(null);
    setNotice(null);
    try {
      const r = await claimRewardTask(task.id);
      const name = en ? r.reward?.nameEn || task.reward.nameEn : r.reward?.name || task.reward.name;
      setNotice(
        r.already
          ? en
            ? `${name} was already claimed.`
            : `「${name}」已经领取过了。`
          : en
            ? `Claimed: ${name} is now in My benefits.`
            : `已领取：${name} 已放入「我的权益」。`,
      );
      await load();
    } catch (e) {
      setError(
        e instanceof MarketError
          ? e.message
          : en
            ? "Could not claim this reward. Please try again."
            : "领取失败，请稍后重试。",
      );
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="reward-panel flex min-h-[240px] items-center justify-center">
        <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="reward-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-[14px] font-bold text-foreground">
              <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
              {en ? "Tasks" : "任务中心"}
            </h2>
            <p className="mt-1 max-w-[560px] text-[12px] leading-[1.7] text-muted-foreground">
              {en
                ? "Complete real actions on SolHub to earn benefit cards for free. Cards cannot be traded or cashed out — use them directly where they apply."
                : "完成站内真实行为，免费领取权益卡；权益卡不可交易、不可折现，领取后在对应功能里直接抵扣。"}
            </p>
          </div>
          {loggedIn && (
            <span className="rounded-full border border-border bg-secondary/40 px-2.5 py-1 text-[11px] text-muted-foreground">
              {en
                ? `${claimableCount} ready · ${claimedCount} claimed`
                : `可领取 ${claimableCount} · 已领取 ${claimedCount}`}
            </span>
          )}
        </div>

        {!loggedIn ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border bg-secondary/30 px-4 py-3">
            <p className="text-[12.5px] text-muted-foreground">
              {en
                ? "Sign in to see your task progress and claim free benefit cards."
                : "登录后查看任务进度，完成即可免费领取权益卡。"}
            </p>
            <a href={loginHref} className="btn btn-accent btn-sm">
              {en ? "Sign in" : "去登录"}
            </a>
          </div>
        ) : (
          <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {tasks.map((t) => {
              const Icon = actionIcon(t.action);
              const claimed = t.status === "claimed";
              const claimable = t.status === "claimable";
              const pct = t.target > 0 ? Math.min(100, Math.round((t.progress / t.target) * 100)) : 0;
              const unit = en ? t.unitEn : t.unit;
              return (
                <li
                  key={t.id}
                  className={cx(
                    "flex flex-col justify-between gap-3 rounded-[14px] border p-3.5",
                    claimable
                      ? "border-accent/35 bg-accent/[0.04]"
                      : claimed
                        ? "border-border bg-secondary/20"
                        : "border-border bg-card",
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-border bg-secondary/40 text-foreground/75">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-bold text-foreground">
                        {en ? t.titleEn : t.title}
                        <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                          {en ? t.reward.nameEn : t.reward.name}
                        </span>
                      </p>
                      <p className="mt-1 text-[11.5px] leading-[1.6] text-muted-foreground">
                        {en ? t.descEn : t.desc}
                      </p>
                      {claimed ? (
                        <p className="mt-2 flex items-center gap-1 text-[11px] text-success">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {en ? "Claimed" : "已领取"}
                          {t.claimedAt ? ` · ${timeText(t.claimedAt)}` : ""}
                        </p>
                      ) : (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <div className="h-1.5 w-full max-w-[180px] overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                            <div
                              className={cx("h-full rounded-full", claimable ? "bg-accent" : "bg-foreground/25")}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[10.5px] tabular-nums text-muted-foreground">
                            {t.progress}/{t.target}
                            {unit ? ` ${unit}` : ""}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    {claimed ? (
                      <span className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-secondary/40 px-3 text-[11.5px] text-muted-foreground">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {en ? "Done" : "已完成"}
                      </span>
                    ) : claimable ? (
                      <button
                        type="button"
                        onClick={() => void claim(t)}
                        disabled={busyId === t.id}
                        className="btn btn-accent btn-sm min-w-[76px]"
                      >
                        {busyId === t.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <>
                            <Gift className="h-3.5 w-3.5" aria-hidden="true" />
                            {en ? "Claim" : "领取"}
                          </>
                        )}
                      </button>
                    ) : (
                      <a href={actionHref(t.action)} className="btn btn-outline btn-sm min-w-[76px]">
                        {en ? "Go" : "去完成"}
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {notice && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-success/30 bg-success/[0.06] px-3 py-2 text-[12px] leading-5 text-success">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => {
                if (onOpenMine) onOpenMine();
                else window.location.href = p("/rewards/?tab=mine", locale);
              }}
              className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
            >
              {en ? "View My benefits" : "查看我的权益"}
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        )}
        {error && (
          <p className="mt-3 flex items-start gap-1.5 rounded-[10px] border border-destructive/30 bg-destructive/[0.06] px-3 py-2 text-[12px] leading-5 text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

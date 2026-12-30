/**
 * 权益 · 任务中心
 *
 * 任务分阶段（新手 / 成长 / 社区共建 / 高阶），奖励可以是权益卡、积分或两者组合，
 * 任务配置由 Worker 读取 KV（后台 /guanli/ 的「任务」页可编辑）。
 * 右上角「领取」由 Worker 校验行为是否真实完成，每项任务只能领一次；
 * 领取后的任务从默认列表移除，收进「已完成」视图。
 */
import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Gift,
  Loader2,
  MessageSquare,
  Package,
  RefreshCw,
  Sparkles,
  Swords,
  Trophy,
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
  type RewardTaskStage,
} from "@/lib/rewards";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

const STAGE_ORDER: RewardTaskStage[] = ["starter", "growth", "community", "advanced"];

const STAGE_META: Record<RewardTaskStage, { zh: string; en: string; hintZh: string; hintEn: string }> = {
  starter: { zh: "新手任务", en: "Getting started", hintZh: "刚来 SolHub？先把这些基础动作做一遍", hintEn: "New to SolHub? Start with these basics" },
  growth: { zh: "成长任务", en: "Growth", hintZh: "持续完善你的主页与产品，积累站内影响力", hintEn: "Keep building your profile and products" },
  community: { zh: "社区共建", en: "Community", hintZh: "给别人的产品写反馈、参加擂台、发起悬赏", hintEn: "Give feedback, join the Arena, post bounties" },
  advanced: { zh: "高阶任务", en: "Advanced", hintZh: "对站点贡献最大的挑战，奖励也更丰厚", hintEn: "High-impact challenges with bigger rewards" },
};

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
    case "arena": return Swords;
    case "events": return CalendarDays;
    case "boost": return Sparkles;
    default: return User;
  }
}

function Dots({ level, tone }: { level: number; tone: "value" | "difficulty" }) {
  const n = Math.max(1, Math.min(5, Math.floor(Number(level) || 1)));
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={cx(
            "h-1.5 w-1.5 rounded-full",
            i <= n ? (tone === "value" ? "bg-accent" : "bg-foreground/55") : "bg-secondary",
          )}
        />
      ))}
    </span>
  );
}

export default function RewardTasks({
  locale = "zh",
  onOpenMine,
}: {
  locale?: Locale;
  onOpenMine?: () => void;
}) {
  const en = usesEnglishCopy(locale);
  const loginHref = p(`/login/?next=${encodeURIComponent("/world/?tab=tasks")}`, locale);

  const [loading, setLoading] = useState(true);
  const [loggedIn, setLoggedIn] = useState(false);
  const [tasks, setTasks] = useState<RewardTask[]>([]);
  const [view, setView] = useState<"active" | "done">("active");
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
      case "creators": return p("/developers/", locale);
      case "submit": return p("/submit/", locale);
      case "bounty": return p("/world/?tab=bounty", locale);
      case "invite": return p("/wallet/", locale);
      case "arena": return p("/world/?tab=arena", locale);
      case "events": return p("/events/", locale);
      case "boost": return p("/launches/?boost=1", locale);
      default: return p("/world/?tab=tasks", locale);
    }
  };

  const doneTasks = tasks.filter((t) => t.status === "claimed");
  const activeTasks = tasks.filter((t) => t.status !== "claimed");
  const claimedCount = doneTasks.length;

  const claim = async (task: RewardTask) => {
    setBusyId(task.id);
    setError(null);
    setNotice(null);
    try {
      const r = await claimRewardTask(task.id);
      const reward = r.reward || task.reward;
      const name = en ? reward.nameEn : reward.name;
      const hasCard = reward.type === "card" || reward.type === "both";
      const hasPoints = reward.type === "points" || reward.type === "both";
      let msg: string;
      if (r.already) {
        msg = en ? `${name} was already claimed.` : `「${name}」已经领取过了。`;
      } else if (hasCard && hasPoints) {
        msg = en
          ? `Claimed: ${name}. The card is in My benefits and points have been added to your balance.`
          : `已领取：${name}。权益卡已放入「我的权益」，积分已到账。`;
      } else if (hasPoints) {
        const bal = typeof r.balance === "number" ? (en ? ` Balance: ${r.balance}.` : `当前余额 ${r.balance}。`) : "";
        msg = en ? `Claimed: +${reward.points} points.${bal}` : `已领取：+${reward.points} 积分已到账。${bal}`;
      } else {
        msg = en
          ? `Claimed: ${name} is now in My benefits.`
          : `已领取：${name} 已放入「我的权益」。`;
      }
      setNotice(msg);
      /* 本地先把状态置为已领取，让它立即从进行中列表消失，再拉一次最新进度 */
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id ? { ...t, status: "claimed" as const, claimedAt: r.task?.claimedAt || new Date().toISOString() } : t,
        ),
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

  const renderTask = (t: RewardTask) => {
    const Icon = actionIcon(t.action);
    const claimed = t.status === "claimed";
    const claimable = t.status === "claimable";
    const guest = t.status === "login_required" || !loggedIn;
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
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                {en ? "Value" : "价值"} <Dots level={t.value} tone="value" />
              </span>
              <span className="inline-flex items-center gap-1">
                {en ? "Difficulty" : "难度"} <Dots level={t.difficulty} tone="difficulty" />
              </span>
            </div>
            {claimed ? (
              <p className="mt-2 flex items-center gap-1 text-[11px] text-success">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {en ? "Claimed" : "已领取"}
                {t.claimedAt ? ` · ${timeText(t.claimedAt)}` : ""}
              </p>
            ) : guest ? (
              <p className="mt-2 text-[11px] text-muted-foreground">
                {en ? `Target: ${t.target}${unit ? ` ${unit}` : ""} · sign in to see progress` : `目标：${t.target}${unit ? ` ${unit}` : ""} · 登录后查看个人进度`}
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
          {guest && !claimed ? (
            <a href={loginHref} className="btn btn-outline btn-sm min-w-[76px]">
              {en ? "Sign in to claim" : "登录后领取"}
            </a>
          ) : claimed ? (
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
  };

  return (
    <div className="space-y-4">
      <div className="reward-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-bold text-foreground">
              {en ? "Tasks" : "任务中心"}
            </h2>
            <p className="mt-1 max-w-[560px] text-[12px] leading-[1.7] text-muted-foreground">
              {en
                ? "Complete real actions on SolHub to earn benefit cards and points for free. Cards cannot be traded or cashed out — use them directly where they apply."
                : "完成站内真实行为，免费领取权益卡与积分；想领的任务越多、难度越高，奖励越丰厚。权益卡不可交易、不可折现，领取后在对应功能里直接抵扣。"}
            </p>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              <span>{en ? "Legend" : "图例"}</span>
              <span className="inline-flex items-center gap-1">
                {en ? "Value" : "价值"} <Dots level={5} tone="value" />
              </span>
              <span className="inline-flex items-center gap-1">
                {en ? "Difficulty" : "难度"} <Dots level={5} tone="difficulty" />
              </span>
              <span>{en ? "1–5 dots, more = higher" : "圆点 1–5 个，越多越高"}</span>
            </p>
          </div>
          {loggedIn && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setView("active")}
                className={cx(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                  view === "active"
                    ? "border-accent/40 bg-accent/10 text-accent"
                    : "border-border bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {en ? `To do (${activeTasks.length})` : `未完成 (${activeTasks.length})`}
              </button>
              <button
                type="button"
                onClick={() => setView("done")}
                className={cx(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                  view === "done"
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-border bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {en ? `Completed (${claimedCount})` : `已完成 (${claimedCount})`}
              </button>
            </div>
          )}
        </div>

        {!loggedIn && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border bg-secondary/30 px-4 py-3">
            <p className="text-[12.5px] text-muted-foreground">
              {en
                ? "Preview below shows the tasks and rewards. Sign in to see your progress and claim free benefit cards and points."
                : "下面可预览全部任务与奖励规则；登录后查看个人进度，完成即可免费领取权益卡与积分。"}
            </p>
            <a href={loginHref} className="btn btn-accent btn-sm">
              {en ? "Sign in" : "去登录"}
            </a>
          </div>
        )}
        {(loggedIn && view === "done") ? (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-muted-foreground">
                {en
                  ? `You have completed ${claimedCount} task${claimedCount === 1 ? "" : "s"}.`
                  : `你已经完成 ${claimedCount} 个任务，继续保持。`}
              </p>
            </div>
            {doneTasks.length === 0 ? (
              <div className="mt-3 flex items-center gap-2 rounded-[14px] border border-dashed border-border px-4 py-6 text-[12.5px] text-muted-foreground">
                <Trophy className="h-4 w-4" aria-hidden="true" />
                {en ? "Nothing here yet — claim a task and it will move here." : "还没有完成的任务，领取后的任务会收进这里。"}
              </div>
            ) : (
              <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">{doneTasks.map(renderTask)}</ul>
            )}
          </>
        ) : activeTasks.length === 0 ? (
          <div className="mt-4 flex items-center gap-2 rounded-[14px] border border-dashed border-border px-4 py-6 text-[12.5px] text-muted-foreground">
            <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
            {en ? "All tasks completed — new tasks are on the way." : "所有任务都已完成，等待新任务上线。"}
          </div>
        ) : (
          <div className="mt-4 space-y-5">
            {STAGE_ORDER.map((stage) => {
              const list = activeTasks.filter((t) => (t.stage || "starter") === stage);
              if (list.length === 0) return null;
              const meta = STAGE_META[stage];
              return (
                <section key={stage}>
                  <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h3 className="text-[12.5px] font-bold text-foreground">{en ? meta.en : meta.zh}</h3>
                    <span className="text-[11px] text-muted-foreground">{en ? meta.hintEn : meta.hintZh}</span>
                  </div>
                  <ul className="grid gap-2.5 sm:grid-cols-2">{list.map(renderTask)}</ul>
                </section>
              );
            })}
          </div>
        )}

        {notice && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-success/30 bg-success/[0.06] px-3 py-2 text-[12px] leading-5 text-success">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => {
                if (onOpenMine) onOpenMine();
                else window.location.href = p("/wallet/", locale) + "#benefits";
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

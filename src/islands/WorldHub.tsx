/**
 * 社区（/world/）
 * =================
 *
 * 五栏，用 tab 切：
 *  - 发射台：已收录独立产品自动组成的时间流 + 积分助推（默认）
 *  - 活动：官方招募、线下聚会、工作坊与比赛，也可自己发起（/events/ 独立页保留）
 *  - 擂台：每周新品擂台（报名 200 积分，本周新增收藏最高者拿 1000 积分）
 *  - 悬赏：用积分托管换真实反馈
 *  - 任务：站内任务中心（完成任务免费领权益卡与积分）
 *
 * 开发者名录已单拎为一级导航「开发者」（/developers/）；
 * 旧链接 /world/?tab=creators、/world/?u=、/world/?h= 会就地跳到 /developers/。
 *
 * 旧「更新」栏（作者手动发动态）已于 2026-12-16 下线：
 * 作者来 SolHub 是来拿流量的，不会额外写动态；内容改由产品收录行为自动产生。
 *
 * tab 状态仍放 URL（?tab=events|arena|bounty|tasks），分享出去能直达对应栏目；
 * 只在切换时 replaceState，不触发整页请求。
 */

import { useEffect, useRef, useState } from "react";
import CategoryBar from "@/components/CategoryBar";
import LaunchFeed from "./LaunchFeed";
import Events from "./Events";
import ArenaPanel from "./ArenaPanel";
import BountyBoard from "./BountyBoard";
import RewardTasks from "./RewardTasks";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

type Tab = "launchpad" | "events" | "arena" | "bounty" | "tasks";

const TABS: { key: Tab; zh: string; en: string }[] = [
  { key: "launchpad", zh: "发射台", en: "Launchpad" },
  { key: "events", zh: "活动", en: "Events" },
  { key: "arena", zh: "擂台", en: "Arena" },
  { key: "bounty", zh: "悬赏", en: "Bounties" },
  { key: "tasks", zh: "任务", en: "Tasks" },
];

function tabFromUrl(): Tab {
  if (typeof window === "undefined") return "launchpad";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "events") return "events";
  if (tab === "arena") return "arena";
  if (tab === "bounty") return "bounty";
  if (tab === "tasks") return "tasks";
  return "launchpad";
}

export default function WorldHub({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [tab, setTab] = useState<Tab>(tabFromUrl);
  /* 访问过的栏目保持挂载（首次点开才加载数据）：切回来不再卸载重挂、重新请求接口，
     避免每次切换都要等一次跨境接口，弱网下也不容易打开失败。
     离开超过 60 秒再切回来会强制重挂一次，顺便刷新余额与榜单。 */
  const [mounted, setMounted] = useState<Tab[]>(() => [tabFromUrl()]);
  const [rev, setRev] = useState<Record<Tab, number>>({ launchpad: 0, events: 0, arena: 0, bounty: 0, tasks: 0 });
  const lastSeen = useRef<Partial<Record<Tab, number>>>({ [tabFromUrl()]: Date.now() });

  /* 开发者名录已单拎到 /developers/：旧链接（?tab=creators / ?u= / ?h=）直接带参数过去 */
  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    if (qs.get("tab") === "creators" || qs.get("u") || qs.get("h")) {
      const dest = p("/developers/", locale);
      const search = qs.toString();
      window.location.replace(search ? `${dest}?${search}` : dest);
    }
  }, [locale]);

  useEffect(() => {
    const onPop = () => {
      const next = tabFromUrl();
      setTab(next);
      setMounted((prev) => (prev.includes(next) ? prev : [...prev, next]));
      setRev((prev) => ({ ...prev, [next]: (prev[next] || 0) + 1 }));
      lastSeen.current[next] = Date.now();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const pick = (next: Tab) => {
    const now = Date.now();
    const prevSeen = lastSeen.current[next];
    setTab(next);
    setMounted((prev) => (prev.includes(next) ? prev : [...prev, next]));
    if (prevSeen && now - prevSeen > 60000) {
      setRev((prev) => ({ ...prev, [next]: (prev[next] || 0) + 1 }));
    }
    lastSeen.current[next] = now;
    const url = new URL(window.location.href);
    url.searchParams.delete("u");
    url.searchParams.delete("h");
    if (next === "launchpad") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState({}, "", url);
  };

  const hint =
    tab === "launchpad"
      ? en
        ? "New products land here automatically · boost with points"
        : "新收录产品自动上墙，可用积分助推"
      : tab === "events"
        ? en
          ? "Official meetups, workshops & contests — or host your own"
          : "官方招募、聚会、工作坊与比赛，也可以自己发起"
        : tab === "arena"
          ? en
            ? "200 pts entry · 1000 pts weekly prize"
            : "报名 200 积分 · 每周冠军 1000 积分"
          : tab === "bounty"
            ? en
              ? "Escrow points for real customer feedback"
              : "用积分托管，换真实用户反馈"
            : en
              ? "Complete tasks to earn benefit cards and points for free"
              : "完成任务免费领权益卡与积分";

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="max-w-full overflow-x-auto pb-0.5 [scrollbar-width:none]">
          <CategoryBar
            ariaLabel={en ? "Community sections" : "社区栏目"}
            value={tab}
            onChange={(v) => pick(v as Tab)}
            items={TABS.map((t) => ({ key: t.key, label: en ? t.en : t.zh }))}
          />
        </div>
        <span className="text-[11px] text-muted-foreground">{hint}</span>
      </div>

      {mounted.includes("launchpad") && (
        <div className={tab === "launchpad" ? "" : "hidden"}>
          <LaunchFeed key={`launchpad-${rev.launchpad}`} locale={locale} onOpenArena={() => pick("arena")} />
        </div>
      )}
      {mounted.includes("events") && (
        <div className={tab === "events" ? "" : "hidden"}>
          {/* 原 /events/ 页头里的两个常驻入口：并进社区后放在活动栏顶部 */}
          <div className="mb-4 flex flex-wrap items-center justify-end gap-2">
            <a href={p("/events/mine/", locale)} className="btn btn-outline btn-sm">
              {en ? "My events" : "我的活动"}
            </a>
            <a href={p("/events/create/", locale)} className="btn btn-accent btn-sm">
              <span className="text-[15px] leading-none">+</span>
              {en ? "Host an event" : "发起活动"}
            </a>
          </div>
          <Events key={`events-${rev.events}`} locale={locale} />
        </div>
      )}
      {mounted.includes("arena") && (
        <div className={tab === "arena" ? "" : "hidden"}>
          <ArenaPanel key={`arena-${rev.arena}`} locale={locale} />
        </div>
      )}
      {mounted.includes("bounty") && (
        <div className={tab === "bounty" ? "" : "hidden"}>
          <BountyBoard key={`bounty-${rev.bounty}`} locale={locale} />
        </div>
      )}
      {mounted.includes("tasks") && (
        <div className={tab === "tasks" ? "" : "hidden"}>
          <RewardTasks key={`tasks-${rev.tasks}`} locale={locale} />
        </div>
      )}
    </div>
  );
}

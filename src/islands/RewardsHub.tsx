/**
 * 权益（/rewards/）—— 任务领卡 + 我的权益卡
 *
 * 顶部用全站统一的分类条在「任务中心 / 我的权益」之间切换；
 * 只切换本地 tab（URL 带 ?tab= 方便分享），不整页刷新。
 * 旧链接里的 ?tab=mine 仍直达「我的权益」，?tab=cards / ?tab=market 落到任务中心。
 */
import { useEffect, useState } from "react";
import CategoryBar from "@/components/CategoryBar";
import RewardTasks from "./RewardTasks";
import MyRewards from "./MyRewards";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

type Tab = "tasks" | "mine";

const TABS: { key: Tab; zh: string; en: string }[] = [
  { key: "tasks", zh: "任务中心", en: "Tasks" },
  { key: "mine", zh: "我的权益", en: "My benefits" },
];

function tabFromUrl(): Tab {
  if (typeof window === "undefined") return "tasks";
  const qs = new URLSearchParams(window.location.search);
  return qs.get("tab") === "mine" ? "mine" : "tasks";
}

export default function RewardsHub({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  /* 首帧固定用 tasks，和 SSR 输出保持一致，避免 ?tab=mine 直达时 hydration 后
     分段条高亮与内容不同步；挂载后立刻按 URL 同步一次。 */
  const [tab, setTab] = useState<Tab>("tasks");

  useEffect(() => {
    setTab(tabFromUrl());
    const onPop = () => setTab(tabFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const pick = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "tasks") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState({}, "", url);
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="max-w-full overflow-x-auto pb-0.5 [scrollbar-width:none]">
          <CategoryBar
            ariaLabel={en ? "Task center sections" : "任务中心栏目"}
            value={tab}
            onChange={(v) => pick(v as Tab)}
            items={TABS.map((t) => ({ key: t.key, label: en ? t.en : t.zh }))}
          />
        </div>
      </div>

      {tab === "tasks" && <RewardTasks locale={locale} onOpenMine={() => pick("mine")} />}
      {tab === "mine" && <MyRewards locale={locale} onOpenTasks={() => pick("tasks")} />}
    </div>
  );
}

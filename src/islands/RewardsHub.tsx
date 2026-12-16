/**
 * 奖励（/rewards/）—— 积分娱乐玩法中心
 *
 * 顶部用 SegmentedControl 在「幸运开卡 / 权益卡市场 / 我的奖励」之间切换；
 * 只切换本地 tab（URL 带 ?tab= 方便分享），不整页刷新。
 * 右栏赞助卡由页面 AdRail 提供。
 */
import { useEffect, useState } from "react";
import { SegmentedControl } from "glisse";
import "glisse/styles.css";
import RewardCards from "./RewardCards";
import RewardMarket from "./RewardMarket";
import MyRewards from "./MyRewards";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

type Tab = "cards" | "market" | "mine";

const TABS: { key: Tab; zh: string; en: string }[] = [
  { key: "cards", zh: "幸运开卡", en: "Lucky cards" },
  { key: "market", zh: "权益卡市场", en: "Market" },
  { key: "mine", zh: "我的奖励", en: "My rewards" },
];

function tabFromUrl(): Tab {
  if (typeof window === "undefined") return "cards";
  const qs = new URLSearchParams(window.location.search);
  const t = qs.get("tab");
  if (t === "market") return "market";
  if (t === "mine") return "mine";
  return "cards";
}

export default function RewardsHub({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [tab, setTab] = useState<Tab>(tabFromUrl);

  useEffect(() => {
    const onPop = () => setTab(tabFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /* 子组件（市场页的「去我的奖励管理」）通过事件切 tab */
  useEffect(() => {
    const onTab = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail === "mine" || detail === "market" || detail === "cards") pick(detail);
    };
    window.addEventListener("rewards-tab", onTab);
    return () => window.removeEventListener("rewards-tab", onTab);
  }, []);

  const pick = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "cards") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState({}, "", url);
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="max-w-full overflow-x-auto pb-0.5 [scrollbar-width:none]">
          <SegmentedControl
            size="md"
            aria-label={en ? "Rewards sections" : "奖励栏目"}
            items={TABS.map((t) => ({ value: t.key, label: en ? t.en : t.zh }))}
            value={tab}
            onValueChange={(v) => pick(v as Tab)}
          />
        </div>
        <span className="text-[11px] text-muted-foreground">
          {tab === "cards"
            ? en
              ? "Flip cards for points and benefit cards"
              : "开卡抽积分与权益卡"
            : tab === "market"
              ? en
                ? "Buy and sell benefit cards with points"
                : "用积分买卖用户抽到的权益卡"
              : en
                ? "Your benefit cards — use them or sell them"
                : "你抽到 / 买到的权益卡：可使用，也可出售"}
        </span>
      </div>

      {tab === "cards" && <RewardCards locale={locale} />}
      {tab === "market" && <RewardMarket locale={locale} />}
      {tab === "mine" && <MyRewards locale={locale} />}
    </div>
  );
}

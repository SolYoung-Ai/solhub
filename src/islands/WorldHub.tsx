/**
 * 世界（/world/）
 * =================
 *
 * 一个栏目装三样东西，用 tab 切：
 *  - 更新：产品作者发的短更新（2026-12 新增，替代原来独立的发帖功能）
 *  - 热点：42 家媒体的聚合流（原 /hot/，页面已 301 到这里）
 *  - 创作者：创作者名录（原 /world/ 的内容，保留原入口）
 *
 * tab 状态放 URL（?tab=hot），这样分享出去能直达对应栏目；
 * 只在切换时 replaceState，不刷新页面，也不触发整页请求。
 */

import { useEffect, useState } from "react";
import { SegmentedControl } from "glisse";
import "glisse/styles.css";
import UpdatesFeed from "./UpdatesFeed";
import HotFeed from "./HotFeed";
import Creators from "./Creators";
import type { Locale } from "@/i18n";

type Tab = "updates" | "hot" | "creators";

const TABS: { key: Tab; zh: string; en: string }[] = [
  { key: "updates", zh: "更新", en: "Updates" },
  { key: "hot", zh: "热点", en: "Hot" },
  { key: "creators", zh: "开发者", en: "Developers" },
];

function tabFromUrl(): Tab {
  if (typeof window === "undefined") return "updates";
  const qs = new URLSearchParams(window.location.search);
  const t = qs.get("tab");
  if (t === "hot" || t === "creators") return t;
  /* 带 ?u= / ?h= 的链接是「某人的主页」，一律落到创作者栏。
     以前 /world/?u=xxx（产品页的开发者入口、钱包、我的产品里都是这种）
     会停在默认的更新流，看着像是点错了地方。 */
  if (qs.get("u") || qs.get("h")) return "creators";
  return "updates";
}

export default function WorldHub({ locale = "zh" }: { locale?: Locale }) {
  const en = locale === "en";
  const [tab, setTab] = useState<Tab>(tabFromUrl);

  useEffect(() => {
    const onPop = () => setTab(tabFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const pick = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "updates") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    /* 离开创作者栏时清掉 ?u= / ?h=：否则带着「某人的主页」地址切到更新/热点，
       刷新一次又会被 tabFromUrl 送回主页。 */
    if (next !== "creators") {
      url.searchParams.delete("u");
      url.searchParams.delete("h");
    }
    window.history.replaceState({}, "", url);
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <SegmentedControl
          size="md"
          aria-label={en ? "World sections" : "世界栏目"}
          items={TABS.map((t) => ({ value: t.key, label: en ? t.en : t.zh }))}
          value={tab}
          onValueChange={(v) => pick(v as Tab)}
        />
        <span className="text-[11px] text-muted-foreground">
          {en
            ? "Developer updates · 42 sources · developer directory"
            : "作者更新 · 42 家媒体 · 开发者名录"}
        </span>
      </div>

      {tab === "updates" && <UpdatesFeed locale={locale} />}
      {tab === "hot" && <HotFeed locale={locale} />}
      {tab === "creators" && <Creators locale={locale} />}
    </div>
  );
}

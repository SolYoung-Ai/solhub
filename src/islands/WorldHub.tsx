/**
 * 世界（/world/）
 * =================
 *
 * 三栏，用 tab 切：
 *  - 更新：产品作者发的短更新（2026-12 新增，替代原来独立的发帖功能）
 *  - 热点：42 家媒体的聚合流（原 /hot/，页面已 301 到这里）
 *  - 开发者：独立开发者名录（2026-12-08 曾拆成 /developers/ 一级栏目，
 *    当天晚上又并回来 —— 名录只有十来人，撑不起一级导航；
 *    /developers/ 作为名录的独立落地页保留，站内开发者主页链接仍指向它）
 *
 * tab 状态仍放 URL（?tab=hot / ?tab=creators），分享出去能直达对应栏目；
 * 只在切换时 replaceState，不触发整页请求。带 ?u= / ?h= 进来时落到开发者栏，
 * 由 Creators 自己读参数渲染主页。
 */

import { useEffect, useState } from "react";
import { SegmentedControl } from "glisse";
import "glisse/styles.css";
import UpdatesFeed from "./UpdatesFeed";
import HotFeed from "./HotFeed";
import Creators from "./Creators";
import { p } from "@/lib/paths";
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
  const tab = qs.get("tab");
  /* 带 handle 的地址（旧链接、产品页里的开发者入口）一律落到开发者栏 */
  if (qs.get("u") || qs.get("h")) return "creators";
  if (tab === "hot") return "hot";
  if (tab === "creators") return "creators";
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
    /* 换栏目时清掉上个栏目带的 handle，否则切到热点还挂着 ?u= */
    url.searchParams.delete("u");
    url.searchParams.delete("h");
    if (next === "updates") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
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
        {tab === "creators" ? (
          <a
            href={p("/developers/", locale)}
            className="text-[11px] text-muted-foreground transition-colors hover:text-accent"
          >
            {en ? "Open the directory page ↗" : "名录独立页 ↗"}
          </a>
        ) : tab === "hot" ? (
          <span className="text-[11px] text-muted-foreground">
            {en ? "42 sources" : "42 家媒体"}
          </span>
        ) : (
          /* 「42 家媒体」是热点栏的数字，原来在更新栏下也这么写，属于文案错配 */
          <span className="text-[11px] text-muted-foreground">
            {en ? "Shipped by product authors" : "产品作者的最新动静"}
          </span>
        )}
      </div>

      {tab === "updates" && <UpdatesFeed locale={locale} />}
      {tab === "hot" && <HotFeed locale={locale} />}
      {tab === "creators" && <Creators locale={locale} />}
    </div>
  );
}

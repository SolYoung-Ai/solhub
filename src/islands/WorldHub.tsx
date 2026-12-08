/**
 * 世界（/world/）
 * =================
 *
 * 2026-12-08 起只剩两栏，用 tab 切：
 *  - 更新：产品作者发的短更新（2026-12 新增，替代原来独立的发帖功能）
 *  - 热点：42 家媒体的聚合流（原 /hot/，页面已 301 到这里）
 *
 * 「开发者」名录当天独立成了 /developers/（侧栏入口排在「世界」下面）。
 * 旧地址 /world/?tab=creators 与 /world/?u=<handle>（产品页的开发者入口、
 * 钱包、我的产品里到处都是）进来后在这里就地 replace 到新地址，
 * 保留 ?u= / ?h=，不刷新两次也不留历史。
 *
 * tab 状态仍放 URL（?tab=hot），分享出去能直达对应栏目；
 * 只在切换时 replaceState，不触发整页请求。
 */

import { useEffect, useState } from "react";
import { SegmentedControl } from "glisse";
import "glisse/styles.css";
import UpdatesFeed from "./UpdatesFeed";
import HotFeed from "./HotFeed";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";

type Tab = "updates" | "hot";

const TABS: { key: Tab; zh: string; en: string }[] = [
  { key: "updates", zh: "更新", en: "Updates" },
  { key: "hot", zh: "热点", en: "Hot" },
];

function tabFromUrl(): Tab {
  if (typeof window === "undefined") return "updates";
  const qs = new URLSearchParams(window.location.search);
  return qs.get("tab") === "hot" ? "hot" : "updates";
}

/** 旧「开发者」地址 → /developers/ 的等价地址（带上 ?u= / ?h=） */
function legacyCreatorsUrl(locale: Locale): string | null {
  if (typeof window === "undefined") return null;
  const qs = new URLSearchParams(window.location.search);
  const isCreators = qs.get("tab") === "creators";
  const handle = qs.get("u") || qs.get("h");
  if (!isCreators && !handle) return null;
  const next = new URL(p("/developers/", locale), window.location.origin);
  if (handle) next.searchParams.set("u", handle);
  return next.toString();
}

export default function WorldHub({ locale = "zh" }: { locale?: Locale }) {
  const en = locale === "en";
  const [tab, setTab] = useState<Tab>(tabFromUrl);

  useEffect(() => {
    /* replace 而不是 assign：旧链接不该在返回键里留一层跳转 */
    const legacy = legacyCreatorsUrl(locale);
    if (legacy) {
      window.location.replace(legacy);
      return;
    }
    const onPop = () => setTab(tabFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [locale]);

  const pick = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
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
        <span className="text-[11px] text-muted-foreground">
          {en ? "Developer updates · 42 sources" : "作者更新 · 42 家媒体"}
        </span>
      </div>

      {tab === "updates" && <UpdatesFeed locale={locale} />}
      {tab === "hot" && <HotFeed locale={locale} />}
    </div>
  );
}

/**
 * 世界（/world/）
 * =================
 *
 * 四栏，用 tab 切：
 *  - 发射台：已收录独立产品自动组成的时间流 + 积分助推（默认）
 *  - 擂台：每周新品擂台（报名 100 积分，本周新增收藏最高者拿 500 积分）
 *  - 悬赏：用积分托管换真实反馈
 *  - 开发者：独立开发者名录（/developers/ 仍作为独立落地页保留）
 *
 * 旧「更新」栏（作者手动发动态）已于 2026-12-16 下线：
 * 作者来 SolHub 是来拿流量的，不会额外写动态；内容改由产品收录行为自动产生。
 *
 * tab 状态仍放 URL（?tab=arena|bounty|creators），分享出去能直达对应栏目；
 * 只在切换时 replaceState，不触发整页请求。带 ?u= / ?h= 进来时落到开发者栏，
 * 由 Creators 自己读参数渲染主页。
 */

import { useEffect, useRef, useState } from "react";
import { SegmentedControl } from "glisse";
import "glisse/styles.css";
import LaunchFeed from "./LaunchFeed";
import ArenaPanel from "./ArenaPanel";
import BountyBoard from "./BountyBoard";
import Creators from "./Creators";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

type Tab = "launchpad" | "arena" | "bounty" | "creators";

const TABS: { key: Tab; zh: string; en: string }[] = [
  { key: "launchpad", zh: "发射台", en: "Launchpad" },
  { key: "arena", zh: "擂台", en: "Arena" },
  { key: "bounty", zh: "悬赏", en: "Bounties" },
  { key: "creators", zh: "开发者", en: "Developers" },
];

function tabFromUrl(): Tab {
  if (typeof window === "undefined") return "launchpad";
  const qs = new URLSearchParams(window.location.search);
  const tab = qs.get("tab");
  /* 带 handle 的地址（旧链接、产品页里的开发者入口）一律落到开发者栏 */
  if (qs.get("u") || qs.get("h")) return "creators";
  if (tab === "creators") return "creators";
  if (tab === "arena") return "arena";
  if (tab === "bounty") return "bounty";
  return "launchpad";
}

export default function WorldHub({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [tab, setTab] = useState<Tab>(tabFromUrl);
  /* 访问过的栏目保持挂载（首次点开才加载数据）：切回来不再卸载重挂、重新请求接口，
     避免每次切换都要等一次跨境接口，弱网下也不容易打开失败。
     离开超过 60 秒再切回来会强制重挂一次，顺便刷新余额与榜单。 */
  const [mounted, setMounted] = useState<Tab[]>(() => [tabFromUrl()]);
  const [rev, setRev] = useState<Record<Tab, number>>({ launchpad: 0, arena: 0, bounty: 0, creators: 0 });
  const lastSeen = useRef<Partial<Record<Tab, number>>>({ [tabFromUrl()]: Date.now() });

  useEffect(() => {
    const onPop = () => {
      const next = tabFromUrl();
      setTab(next);
      setMounted((prev) => (prev.includes(next) ? prev : [...prev, next]));
      /* 地址栏参数可能变了（例如从 ?u= 的主页后退），重挂对应栏目让它重读参数 */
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
    /* 换栏目时清掉上个栏目带的 handle，否则切回默认栏还挂着 ?u= */
    const hadTarget = url.searchParams.has("u") || url.searchParams.has("h");
    url.searchParams.delete("u");
    url.searchParams.delete("h");
    if (next === "launchpad") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState({}, "", url);
    /* 从某位开发者的主页离开：下次点回开发者栏要回名录，而不是停在旧主页 */
    if (tab === "creators" && hadTarget && next !== "creators") {
      setRev((prev) => ({ ...prev, creators: (prev.creators || 0) + 1 }));
    }
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="max-w-full overflow-x-auto pb-0.5 [scrollbar-width:none]">
          <SegmentedControl
            size="md"
            aria-label={en ? "World sections" : "世界栏目"}
            items={TABS.map((t) => ({ value: t.key, label: en ? t.en : t.zh }))}
            value={tab}
            onValueChange={(v) => pick(v as Tab)}
          />
        </div>
        {tab === "creators" ? (
          <a
            href={p("/developers/", locale)}
            className="text-[11px] text-muted-foreground transition-colors hover:text-accent"
          >
            {en ? "Open the directory page ↗" : "名录独立页 ↗"}
          </a>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            {tab === "launchpad"
              ? en
                ? "New products land here automatically · boost with points"
                : "新收录产品自动上墙，可用积分助推"
              : tab === "arena"
                ? en
                  ? "100 pts entry · 500 pts weekly prize"
                  : "报名 100 积分 · 每周冠军 500 积分"
                : en
                  ? "Escrow points for real customer feedback"
                  : "用积分托管，换真实用户反馈"}
          </span>
        )}
      </div>

      {mounted.includes("launchpad") && (
        <div className={tab === "launchpad" ? "" : "hidden"}>
          <LaunchFeed key={`launchpad-${rev.launchpad}`} locale={locale} onOpenArena={() => pick("arena")} />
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
      {mounted.includes("creators") && (
        <div className={tab === "creators" ? "" : "hidden"}>
          <Creators key={`creators-${rev.creators}`} locale={locale} />
        </div>
      )}
    </div>
  );
}

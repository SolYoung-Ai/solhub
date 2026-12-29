import { useEffect, useState } from "react";
import { base } from "@/lib/api-base";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { tr, usesEnglishCopy } from "@/i18n";

/**
 * 首页「全站流量」数据溯源条。
 *
 * 数据来自 /stats/site（Worker 定时从 Cloudflare 官方 GraphQL 统计同步的快照）：
 * - 独立访客：近 30 天按访问 IP 去重的数量（与 CF 后台「唯一访问者」同口径）
 * - 请求数：页面、脚本、图片与接口等总请求数
 * 不展示任何单个访客信息，接口失败时整条隐藏，不占位也不报错。
 */

interface SiteTrafficStats {
  visitors: number;
  requests: number;
  windowDays?: number;
  source?: string;
  updatedAt?: string;
}

function formatCount(n: number, en: boolean): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (en) {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
    return Math.round(n).toLocaleString("en-US");
  }
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万`;
  return Math.round(n).toLocaleString("en-US");
}

function formatUpdated(iso: string | undefined, locale: Locale): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const lang = locale === "en" ? "en-US" : locale === "ja" ? "ja-JP" : locale === "ko" ? "ko-KR" : locale === "zh-tw" ? "zh-TW" : "zh-CN";
  try {
    return d.toLocaleString(lang, {
      month: locale === "en" ? "short" : "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return d.toISOString().slice(5, 16).replace("T", " ");
  }
}

export default function SiteTraffic({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [stats, setStats] = useState<SiteTrafficStats | null>(null);

  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    fetch(`${base()}/stats/site`, { cache: "no-store", signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; stats?: SiteTrafficStats | null } | null) => {
        if (!alive) return;
        const s = data && data.stats;
        if (s && Number(s.visitors) > 0) setStats(s);
      })
      .catch(() => {})
      .finally(() => clearTimeout(timer));
    return () => {
      alive = false;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, []);

  /* 加载中/失败时保留同样高度，数字出来后首屏不跳动 */
  const holder = "mt-4 flex min-h-7 items-center justify-center";
  if (!stats) return <div className={holder} aria-hidden="true" />;

  const days = Number(stats.windowDays) || 30;
  const visitors = formatCount(Number(stats.visitors), en);
  const requests = formatCount(Number(stats.requests), en);
  const updated = formatUpdated(stats.updatedAt, locale);

  const periodLabel = tr(locale, `近 ${days} 天`, `Last ${days} days`, `過去 ${days} 日`, `최근 ${days}일`, `近 ${days} 天`);
  const visitorsLabel = tr(locale, "独立访客", "unique visitors", "ユニークビジター", "순 방문자", "獨立訪客");
  const requestsLabel = tr(locale, "次请求", "requests", "リクエスト", "요청", "次請求");
  const sourceLabel = tr(
    locale,
    "数据来自 Cloudflare 官方流量统计",
    "Source: Cloudflare official traffic analytics",
    "Cloudflare 公式トラフィック統計",
    "Cloudflare 공식 트래픽 통계",
    "資料來自 Cloudflare 官方流量統計",
  );
  const updatedLabel = updated ? tr(locale, `更新于 ${updated}`, `Updated ${updated}`, `更新 ${updated}`, `업데이트 ${updated}`, `更新於 ${updated}`) : "";
  const detailsLabel = tr(locale, "数据说明", "Data notes", "データについて", "데이터 안내", "資料說明");
  const tip = tr(
    locale,
    "独立访客按访问 IP 去重（与 Cloudflare 后台「唯一访问者」同口径）；请求数包含页面、脚本、图片与接口请求。数据每 6 小时从 Cloudflare 官方接口同步一次，页面只展示聚合结果。",
    "Unique visitors are deduplicated by visitor IP (same basis as Cloudflare's “Unique visitors”); requests include pages, scripts, images and API calls. Synced from Cloudflare's official API every 6 hours; only aggregate counts are shown.",
    "ユニークビジターはアクセス IP で重複排除した数（Cloudflare 管理画面の「ユニークビジター」と同基準）。リクエスト数にはページ・スクリプト・画像・API を含みます。Cloudflare 公式 API から 6 時間ごとに同期し、集計値のみ表示します。",
    "순 방문자는 접속 IP 기준 중복 제거 수치(Cloudflare 관리 화면의 '순 방문자'와 동일 기준)입니다. 요청 수에는 페이지·스크립트·이미지·API 호출이 포함됩니다. Cloudflare 공식 API에서 6시간마다 동기화하며 집계값만 표시합니다.",
    "獨立訪客按訪問 IP 去重（與 Cloudflare 後台「唯一訪問者」同口徑）；請求數包含頁面、腳本、圖片與介面請求。資料每 6 小時從 Cloudflare 官方介面同步一次，頁面只顯示彙總結果。",
  );

  return (
    <div className={holder}>
      <div
        className="inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-full border border-border/80 bg-card/70 px-3 py-1 text-[11.5px] leading-5 text-muted-foreground"
        title={tip}
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
          <span>{periodLabel}</span>
          <strong className="font-display font-bold tabular-nums text-foreground">{visitors}</strong>
          <span>{visitorsLabel}</span>
          <span className="text-border" aria-hidden="true">·</span>
          <strong className="font-display font-bold tabular-nums text-foreground">{requests}</strong>
          <span>{requestsLabel}</span>
        </span>
        <span className="hidden text-border sm:inline" aria-hidden="true">|</span>
        <span className="text-[11px] text-muted-foreground/85">
          <span className="hidden sm:inline">
            {sourceLabel}
            {updatedLabel ? ` · ${updatedLabel}` : ""}
            {" · "}
          </span>
          <a href={p("/data/", locale)} className="whitespace-nowrap font-medium text-accent hover:underline">
            {detailsLabel} →
          </a>
        </span>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { base } from "@/lib/api-base";
import type { Locale } from "@/i18n";
import { tr } from "@/i18n";

/**
 * 数据说明页的实时快照与每日记录表。
 *
 * 数据来自 /stats/site（Worker 每 6 小时从 Cloudflare 官方 GraphQL 统计同步的快照）：
 * - 顶部卡片：当前快照的近 30 天独立访客 / 请求数 / 缓存命中率 / 同步时间
 * - 下方表格：每天同步到的 30 天滚动快照（同一天多次同步只保留最后一次）
 */

interface HistoryPoint {
  date: string;
  visitors: number;
  requests: number;
  cachedPercent?: number | null;
}

interface SiteTrafficStats {
  visitors: number;
  requests: number;
  cachedPercent?: number | null;
  windowDays?: number;
  source?: string;
  updatedAt?: string;
  history?: HistoryPoint[];
}

function langOf(locale: Locale): string {
  return locale === "en" ? "en-US" : locale === "ja" ? "ja-JP" : locale === "ko" ? "ko-KR" : locale === "zh-tw" ? "zh-TW" : "zh-CN";
}

function fmtInt(n: number, locale: Locale): string {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return "0";
  return Math.round(v).toLocaleString(langOf(locale));
}

function fmtPercent(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  return `${Number(n).toFixed(1)}%`;
}

function fmtTime(iso: string | undefined, locale: Locale): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return d.toLocaleString(langOf(locale), {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

export default function SiteTrafficDetail({ locale = "zh" }: { locale?: Locale }) {
  const [stats, setStats] = useState<SiteTrafficStats | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    fetch(`${base()}/stats/site`, { cache: "no-store", signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; stats?: SiteTrafficStats | null } | null) => {
        if (!alive) return;
        const s = data && data.stats;
        if (s && Number(s.visitors) > 0) {
          setStats(s);
          setState("ready");
        } else {
          setState("error");
        }
      })
      .catch(() => {
        if (alive) setState("error");
      })
      .finally(() => clearTimeout(timer));
    return () => {
      alive = false;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, []);

  const t = (zh: string, en: string, ja: string, ko: string, tw: string) => tr(locale, zh, en, ja, ko, tw);

  if (state === "loading") {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-hidden="true">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card h-[86px] animate-pulse bg-secondary/40" />
        ))}
      </div>
    );
  }

  if (state === "error" || !stats) {
    return (
      <p className="rounded-[12px] border border-border bg-secondary/30 px-4 py-3 text-[13px] text-muted-foreground">
        {t(
          "暂时无法加载流量快照，请稍后刷新页面重试。",
          "Traffic snapshot is temporarily unavailable. Please refresh and try again later.",
          "トラフィックスナップショットを一時的に読み込めません。時間をおいて再読み込みしてください。",
          "트래픽 스냅샷을 일시적으로 불러올 수 없습니다. 잠시 후 새로고침해 주세요.",
          "暫時無法載入流量快照，請稍後重新整理頁面再試。",
        )}
      </p>
    );
  }

  const days = Number(stats.windowDays) || 30;
  const history = (Array.isArray(stats.history) ? stats.history : [])
    .slice()
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const cards = [
    {
      label: t(`近 ${days} 天独立访客`, `${days}-day unique visitors`, `過去 ${days} 日のユニークビジター`, `최근 ${days}일 순 방문자`, `近 ${days} 天獨立訪客`),
      value: fmtInt(stats.visitors, locale),
    },
    {
      label: t(`近 ${days} 天请求数`, `${days}-day requests`, `過去 ${days} 日のリクエスト`, `최근 ${days}일 요청`, `近 ${days} 天請求數`),
      value: fmtInt(stats.requests, locale),
    },
    {
      label: t("缓存命中率", "Cache hit rate", "キャッシュヒット率", "캐시 적중률", "快取命中率"),
      value: fmtPercent(stats.cachedPercent),
    },
    {
      label: t("最近同步时间", "Last synced", "最終同期", "최근 동기화", "最近同步時間"),
      value: fmtTime(stats.updatedAt, locale),
      small: true,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="card p-4">
            <p className="text-[11px] text-muted-foreground">{c.label}</p>
            <p
              className={`mt-1 font-display font-extrabold tabular-nums text-foreground ${
                c.small ? "text-[14px] leading-6" : "text-xl"
              }`}
            >
              {c.value}
            </p>
          </div>
        ))}
      </div>

      <section className="overflow-hidden card">
        <div className="border-b border-border bg-secondary/30 px-4 py-3 sm:px-5">
          <h2 className="font-display text-[14px] font-bold text-foreground">
            {t("每日快照记录", "Daily snapshots", "日次スナップショット", "일일 스냅샷 기록", "每日快照紀錄")}
          </h2>
          <p className="mt-0.5 text-[11.5px] leading-5 text-muted-foreground">
            {t(
              "每天同步到的近 30 天滚动数据；同一天多次同步只保留最后一次，最多保留最近 30 天。",
              "Rolling 30-day figures captured each day; multiple syncs on the same day keep only the latest, up to the most recent 30 days.",
              "毎日同期された直近 30 日のローリングデータです。同日の複数回同期は最後の 1 件のみ保持し、直近 30 日分を保存します。",
              "매일 동기화된 최근 30일 롤링 데이터입니다. 같은 날 여러 번 동기화하면 마지막 값만 유지하며 최근 30일치를 보관합니다.",
              "每天同步到的近 30 天滾動資料；同一天多次同步只保留最後一次，最多保留最近 30 天。",
            )}
          </p>
        </div>
        {history.length === 0 ? (
          <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground sm:px-5">
            {t(
              "每日快照从 2026-12-27 开始积累，明天起这里会出现历史记录。",
              "Daily snapshots started on 2026-12-27 — history will appear here from tomorrow.",
              "日次スナップショットは 2026-12-27 から蓄積を開始しました。翌日以降ここに履歴が表示されます。",
              "일일 스냅샷은 2026-12-27부터 누적되며, 다음 날부터 여기에 기록이 표시됩니다.",
              "每日快照從 2026-12-27 開始累積，明天起這裡會出現歷史紀錄。",
            )}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[440px] border-collapse text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-border text-[11.5px] text-muted-foreground">
                  <th className="px-4 py-2 font-medium sm:px-5">{t("日期（UTC）", "Date (UTC)", "日付（UTC）", "날짜(UTC)", "日期（UTC）")}</th>
                  <th className="px-4 py-2 text-right font-medium sm:px-5">{t("独立访客", "Unique visitors", "ユニークビジター", "순 방문자", "獨立訪客")}</th>
                  <th className="px-4 py-2 text-right font-medium sm:px-5">{t("请求数", "Requests", "リクエスト", "요청", "請求數")}</th>
                  <th className="px-4 py-2 text-right font-medium sm:px-5">{t("缓存命中率", "Cache hit rate", "キャッシュヒット率", "캐시 적중률", "快取命中率")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {history.map((h) => (
                  <tr key={h.date} className="text-foreground">
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums sm:px-5">{h.date}</td>
                    <td className="px-4 py-2 text-right tabular-nums sm:px-5">{fmtInt(h.visitors, locale)}</td>
                    <td className="px-4 py-2 text-right tabular-nums sm:px-5">{fmtInt(h.requests, locale)}</td>
                    <td className="px-4 py-2 text-right tabular-nums sm:px-5">{fmtPercent(h.cachedPercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

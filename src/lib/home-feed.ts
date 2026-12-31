import type { Locale } from "@/i18n";

/**
 * 首页「本周精选 + 最近收录」的纯计算逻辑。
 * 不依赖运行环境，构建期与浏览器端（相对日期刷新）共用。
 */

export function datePart(value: string | undefined): string {
  const s = String(value || "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

/** 北京时间（Asia/Shanghai）的今天，YYYY-MM-DD */
export function shanghaiToday(now: Date = new Date()): string {
  return now.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}

export function relativeDayLabel(publishedAt: string, today: string, locale: Locale): string {
  const date = datePart(publishedAt);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return date;
  const diff = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000,
  );
  if (!Number.isFinite(diff)) return date;
  if (diff <= 0) {
    if (locale === "en") return "Today";
    if (locale === "ja") return "今日";
    if (locale === "ko") return "오늘";
    return "今天";
  }
  if (diff === 1) {
    if (locale === "en") return "Yesterday";
    if (locale === "ja") return "昨日";
    if (locale === "ko") return "어제";
    return "昨天";
  }
  if (locale === "en") return `${diff} days ago`;
  if (locale === "ja") return `${diff} 日前`;
  if (locale === "ko") return `${diff}일 전`;
  return `${diff} 天前`;
}

export interface RecentSelection<T> {
  mode: "today" | "recent";
  items: T[];
  todayCount: number;
  windowDates: string[];
}

/**
 * 最近收录选品：
 * - 今天有新品 → 取最新 8 个（今天优先，不够再从近期补齐）；
 * - 今天没有新品 → 只在最近两个有收录的日期窗口里取，最多 8 个，不硬凑「每日」。
 * 入参可以已排序；这里会按日期稳定重排，同一天内保持入参顺序。
 */
export function selectRecentProducts<T extends { publishedAt?: string }>(
  sorted: T[],
  today: string,
  max = 8,
): RecentSelection<T> {
  const rows = sorted
    .map((item, index) => ({ item, index, date: datePart(item.publishedAt) }))
    .filter((row) => row.date)
    .sort((a, b) => b.date.localeCompare(a.date) || a.index - b.index);

  const todayCount = rows.filter((row) => row.date === today).length;
  if (todayCount > 0) {
    const selected = rows.slice(0, max);
    return {
      mode: "today",
      items: selected.map((row) => row.item),
      todayCount,
      windowDates: [...new Set(selected.map((row) => row.date))],
    };
  }

  const windowDates = [...new Set(rows.map((row) => row.date))].slice(0, 2);
  const allowed = new Set(windowDates);
  const pool = rows.filter((row) => allowed.has(row.date));
  let selected = pool;
  if (windowDates.length > 1) {
    /* 两天都有收录时各取一半，保证「最近两天」都露面；某一天不够再互相补齐 */
    const firstCap = Math.ceil(max / 2);
    const first = pool.filter((row) => row.date === windowDates[0]).slice(0, firstCap);
    const second = pool
      .filter((row) => row.date === windowDates[1])
      .slice(0, Math.max(0, max - first.length));
    selected = [...first, ...second];
    if (selected.length < max) {
      const used = new Set(selected);
      const extra = pool
        .filter((row) => !used.has(row))
        .slice(0, max - selected.length);
      selected = [...selected, ...extra].sort(
        (a, b) => b.date.localeCompare(a.date) || a.index - b.index,
      );
    }
  } else {
    selected = pool.slice(0, max);
  }
  return {
    mode: "recent",
    items: selected.map((row) => row.item),
    todayCount: 0,
    windowDates,
  };
}

/** 取覆盖今天的周精选；否则回退到最近已开始的一期 */
export function pickWeeklyIssue<T extends { weekStart: string; weekEnd: string }>(
  issues: T[],
  today: string,
): { issue: T; isCurrent: boolean } | null {
  if (!issues.length) return null;
  const current = issues.find((issue) => today >= issue.weekStart && today <= issue.weekEnd);
  if (current) return { issue: current, isCurrent: true };
  const past = issues
    .filter((issue) => issue.weekStart <= today)
    .sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  if (past.length) return { issue: past[0], isCurrent: false };
  return {
    issue: [...issues].sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0],
    isCurrent: false,
  };
}

/** "2026-12-28" → "12.28" */
export function formatMonthDay(date: string): string {
  const d = datePart(date);
  if (!d) return "";
  return `${d.slice(5, 7)}.${d.slice(8, 10)}`;
}

/** "2026-12-28" – "2027-01-03" → "2026.12.28 – 2027.01.03" */
export function formatWeekRange(start: string, end: string): string {
  const a = datePart(start);
  const b = datePart(end);
  const fmt = (v: string) => (v ? `${v.slice(0, 4)}.${v.slice(5, 7)}.${v.slice(8, 10)}` : "");
  return [fmt(a), fmt(b)].filter(Boolean).join(" – ");
}

/** 世界页通用的时间/日期文案 */

export function timeAgo(iso: string, en: boolean): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = Math.max(0, Date.now() - t);
  if (diff < 60_000) return en ? "just now" : "刚刚";
  const min = Math.floor(diff / 60_000);
  if (min < 60) return en ? `${min}m ago` : `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return en ? `${hr}h ago` : `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 7) return en ? `${day}d ago` : `${day} 天前`;
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function dateText(iso: string, en: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return en
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function countdownText(iso: string, en: boolean): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = t - Date.now();
  if (diff <= 0) return en ? "Ended" : "已结束";
  const day = Math.floor(diff / 86_400_000);
  const hr = Math.floor((diff % 86_400_000) / 3_600_000);
  const min = Math.floor((diff % 3_600_000) / 60_000);
  if (en) {
    if (day > 0) return `${day}d ${hr}h`;
    if (hr > 0) return `${hr}h ${min}m`;
    return `${min}m`;
  }
  if (day > 0) return `${day} 天 ${hr} 小时`;
  if (hr > 0) return `${hr} 小时 ${min} 分`;
  return `${min} 分钟`;
}

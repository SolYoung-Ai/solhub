import { ChevronDown, Loader2, Plus, Trash2 } from "lucide-react";
import { platformName } from "@/data/platforms";
import type { AnalysisRow } from "@/lib/site-brief";

function relativeTime(iso: string, en: boolean): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diff = Date.now() - t;
  const min = Math.floor(diff / 60000);
  if (min < 1) return en ? "just now" : "刚刚";
  if (min < 60) return en ? `${min}m ago` : `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return en ? `${hr}h ago` : `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return en ? `${day}d ago` : `${day} 天前`;
  return new Date(iso).toLocaleDateString(en ? "en-US" : "zh-CN");
}

/**
 * 我的分析：用户自己分析过的站点清单。
 * 结果由后端在出结果时自动保存（同一网址覆盖），这里只负责展示、打开、删除。
 */
export default function MyAnalyses({
  en,
  items,
  loading,
  error,
  activeId,
  onOpen,
  onCollapse,
  onDelete,
  onNew,
  confirmId,
  onAskDelete,
}: {
  en: boolean;
  items: AnalysisRow[];
  loading: boolean;
  error?: string;
  activeId: string | null;
  onOpen: (id: string) => void;
  onCollapse: () => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  confirmId: string | null;
  onAskDelete: (id: string | null) => void;
}) {
  return (
    <section className="rounded-[20px] border border-border bg-card">
      <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
        <h2 className="font-display text-[15px] font-bold text-foreground">{en ? "My analyses" : "我的分析"}</h2>
        <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-foreground">
          {items.length}
        </span>
        <button
          type="button"
          onClick={onNew}
          className="ml-auto inline-flex items-center gap-1 rounded-[8px] border border-border px-2 py-1 text-[11.5px] text-muted-foreground transition-colors hover:border-accent/50 hover:text-accent"
        >
          <Plus className="h-3 w-3" />
          {en ? "Analyze another site" : "分析新网站"}
        </button>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 px-5 py-6 text-[12px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {en ? "Loading…" : "读取中…"}
        </div>
      ) : error ? (
        <p className="px-5 py-6 text-[12px] text-muted-foreground">{error}</p>
      ) : items.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-[13px] font-semibold text-foreground">{en ? "No analyses yet" : "还没有分析记录"}</p>
          <p className="mx-auto mt-1 max-w-xs text-[11.5px] leading-5 text-muted-foreground">
            {en
              ? "Analyze a site once and it lands here — each site is kept as one entry, so regenerating won't pile up duplicates."
              : "分析过的网站会自动存在这里。同一个网址只保留一条，重新生成会覆盖旧结果，不会越堆越多。"}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((it) => (
            <li key={it.id} className={`flex items-start gap-3 px-4 py-3 transition-colors ${activeId === it.id ? "bg-accent/[0.04]" : ""}`}>
              <button
                type="button"
                onClick={() => (activeId === it.id ? onCollapse() : onOpen(it.id))}
                aria-expanded={activeId === it.id}
                className="flex min-w-0 flex-1 items-start gap-3 text-left"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-border bg-secondary text-[12px] font-bold text-muted-foreground">
                  {it.icon ? <img src={it.icon} alt="" className="h-full w-full object-cover" loading="lazy" /> : (it.name || "?").slice(0, 1)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="truncate text-[13px] font-semibold text-foreground">{it.name || it.url}</span>
                    <span className="whitespace-nowrap text-[10.5px] text-muted-foreground">{relativeTime(it.at, en)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">{it.tagline || it.url}</span>
                  {it.platforms.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {it.platforms.map((p) => (
                        <span key={p} className="rounded-[5px] bg-secondary px-1.5 py-0.5 text-[10px] text-foreground/70">
                          {platformName(p, en)}
                        </span>
                      ))}
                    </span>
                  )}
                </span>
              </button>

              {confirmId === it.id ? (
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onDelete(it.id)}
                    className="rounded-[6px] bg-destructive/10 px-1.5 py-1 text-[10.5px] font-semibold text-destructive"
                  >
                    {en ? "Delete" : "删除"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAskDelete(null)}
                    className="rounded-[6px] px-1.5 py-1 text-[10.5px] text-muted-foreground hover:text-foreground"
                  >
                    {en ? "Cancel" : "取消"}
                  </button>
                </span>
              ) : (
                <span className="flex shrink-0 items-center">
                  <button
                    type="button"
                    onClick={() => (activeId === it.id ? onCollapse() : onOpen(it.id))}
                    className="rounded-[6px] p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    aria-label={activeId === it.id ? (en ? "Collapse" : "收起") : en ? "Open" : "展开"}
                  >
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-200 ${
                        activeId === it.id ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => onAskDelete(it.id)}
                    className="rounded-[6px] p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive"
                    aria-label={en ? "Delete analysis" : "删除这条分析"}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

import { useMemo, useRef, useState, useEffect } from "react";
import { Search, X } from "lucide-react";
import { getDict, translate, tr, type Locale, usesEnglishCopy } from "@/i18n";
import { searchIndex, type SearchIndexEntry } from "@/lib/search";
import { loadSearchIndex, prefetchSearchIndex } from "@/lib/search-data";
import { p } from "@/lib/paths";

/**
 * 首页 Hero 搜索条：直接输入出下拉结果。
 *
 * locale 必须由页面传进来，不能用 getLocale() 在渲染期读地址栏：
 * 服务端渲染时没有 window，getLocale() 一律返回 "zh"，而客户端首帧读到 "en"，
 * 于是英文首页的按钮文案（Search / 搜索）在 SSR 与首帧之间不一致，
 * React 会判定水合失败（#418）并整块重渲染。中文页因为两边都是 "zh" 才没暴露。
 * 读地址栏只能放在 effect 里（下面的 narrow 就是这么做的）。
 */
export default function HeroSearch({ locale = "zh" }: { locale?: Locale }) {
  const dict = getDict(locale);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  /* 用户是否用方向键在下拉里挪动过：挪过 → Enter 进选中项；没挪过 → Enter 去产品页看全部结果 */
  const [keyNav, setKeyNav] = useState(false);
  /* 窄屏放不下完整占位文案（会被硬截断成 “SolY”），单独给一版短的。
     用 effect 而非初始值，避免 SSR 与首帧水合不一致。 */
  const [narrow, setNarrow] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /* 索引按需加载：以前这里 import 整个产品目录现建索引，编译出 364KB 的
     bundle，等于为了一个下拉框把全站产品数据再打包一遍。现在与顶栏搜索
     共用 /search-index.<lang>.json，挂载后立即拉取（约 20KB gzip）。 */
  const [index, setIndex] = useState<SearchIndexEntry[] | null>(null);
  useEffect(() => {
    let alive = true;
    prefetchSearchIndex(locale);
    loadSearchIndex(locale).then((list) => {
      if (alive) setIndex(list);
    });
    return () => {
      alive = false;
    };
  }, [locale]);
  const results = query.trim() && index ? searchIndex(query, index, locale).slice(0, 8) : [];

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const go = (r: SearchIndexEntry) => {
    window.location.href = p(r.href, locale);
  };

  /* 提交搜索：统一去产品页，带上关键词看完整列表（而不是替用户直接跳进某个产品）。
     产品页的 LaunchesExplorer 会读 ?q= 把关键词填进搜索框并过滤。 */
  const submit = () => {
    const q = query.trim();
    if (!q) {
      inputRef.current?.focus();
      return;
    }
    window.location.href = `${p("/launches/", locale)}?q=${encodeURIComponent(q)}`;
  };

  return (
    <div ref={boxRef} className="relative mx-auto w-full max-w-xl">
      <div className="search-box">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); setKeyNav(false); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setKeyNav(true); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setKeyNav(true); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter") {
              e.preventDefault();
              /* 用方向键选过 → 进那一个；只是敲了词直接回车 → 去产品页看全部结果 */
              if (keyNav && results[active]) go(results[active]);
              else submit();
            }
            else if (e.key === "Escape") setOpen(false);
          }}
          placeholder={tr(
            locale,
            narrow ? "搜索网站、工具…" : "搜索网站、在线工具或关键词，比如 “json”“二维码”“压缩”…",
            narrow ? "Search products…" : "Search websites, tools, keywords — “json”, “qr code”…",
            narrow ? "サイト・ツールを検索…" : "サイト・ツール・キーワードを検索 — “json”“QR コード”…",
            narrow ? "사이트·도구 검색…" : "사이트·도구·키워드 검색 — “json”“QR 코드”…",
            narrow ? "搜尋網站、工具…" : "搜尋網站、線上工具或關鍵字，例如 “json”“QR Code”“壓縮”…",
          )}
          /* 移动端 16px：iOS Safari 对小于 16px 的输入框会在聚焦时自动放大页面。
             w-0 + min-w-0：flex 子项默认 min-width:auto，Safari 会按 input 的固有宽度
             （由 placeholder 长度和字号决定）撑住不收缩，右侧搜索按钮就被挤到圆角框外
             甚至屏幕外。basis 归零 + min-width:0 之后，宽度完全由 flex 分配，任何
             字号下按钮都留在框内。 */
          className="w-0 min-w-0 flex-1 bg-transparent text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-sm"
          aria-label={translate(dict, "nav.search")}
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label={tr(locale, "清除", "Clear", "クリア", "지우기", "清除")}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={submit}
          className="btn btn-accent btn-sm shrink-0 !px-3"
          aria-label={tr(locale, "在产品中搜索", "Search all products", "プロダクトを検索", "프로덕트 검색", "在產品中搜尋")}
        >
          <span className="hidden sm:inline">{tr(locale, "搜索", "Search", "検索", "검색", "搜尋")}</span>
          <Search className="h-3.5 w-3.5 sm:hidden" aria-hidden="true" />
        </button>
      </div>
      {open && query.trim() && results.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-50 mt-2 glass-sheet overflow-hidden rounded-[18px]">
          <ul className="max-h-80 overflow-y-auto py-1">
            {results.map((r, i) => (
              <li key={r.slug}>
                <button
                  type="button"
                  onClick={() => go(r)}
                  onMouseEnter={() => setActive(i)}
                  className={
                    "flex w-full items-center gap-2 px-4 py-2.5 text-left text-[15px] " +
                    (i === active ? "bg-secondary" : "")
                  }
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-foreground/40" />
                  <span className="min-w-0 flex-1 truncate text-foreground">{r.name}</span>
                  <span className="shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {usesEnglishCopy(locale) ? "Product" : "产品"}
                  </span>
                </button>
              </li>
            ))}
            {/* 不想逐条挑？去产品页看完整结果 */}
            <li className="border-t border-border">
              <button
                type="button"
                onClick={submit}
                className="flex w-full items-center justify-between px-4 py-2 text-[12px] text-accent hover:bg-secondary"
              >
                <span>{usesEnglishCopy(locale) ? "See all results in products" : "在产品中查看全部结果"}</span>
                <span aria-hidden="true">→</span>
              </button>
            </li>
          </ul>
        </div>
      )}
      {open && query.trim() && results.length === 0 && (
        <div className="absolute left-0 right-0 top-full z-50 mt-2 glass-sheet rounded-[18px] px-4 py-3 text-[13px] text-muted-foreground">
          <p>{translate(dict, "search.emptyTitle", { q: query.trim() })}</p>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" onClick={submit} className="text-[12px] text-accent hover:underline">
              {usesEnglishCopy(locale) ? "Search products anyway →" : "仍然去产品里搜一次 →"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

import { useMemo, useRef, useState, useEffect, useCallback } from "react";
import { AppWindow, ArrowRight, Bookmark, Globe, LayoutGrid, ShieldCheck } from "lucide-react";
import type { Product } from "@/data/types";
import { rankProducts } from "@/lib/ranking";
import {
  productCategories,
  productCategoryName,
  productGroups,
  groupOfCategory,
} from "@/data/product-categories";
import { formatDateIso } from "@/lib/utils";
import { p } from "@/lib/paths";
import { buildSearchIndex, searchIndex } from "@/lib/search";
import { cx } from "@/lib/utils";
import { fetchHostedTools, type HostedTool } from "@/lib/hosted";
import { fetchLiveCommunity } from "@/lib/community";
import { fetchClicks, type ClickMap } from "@/lib/clicks";
import { isFavorite, toggleFavorite, subscribeFavorites, type FavItem, type FavKind } from "@/lib/favorites";
import { fetchFavs, bumpLocal, reportFav, type FavCountMap } from "@/lib/favs";
import type { Locale } from "@/i18n";
import { productCategoryNameLocalized, productShortDescription } from "@/i18n/data";
import { tagLocalized } from "@/data/tags-en";
/* Liquid Glass 本体：glisse（MIT）。样式表静态引入，保证首帧就是玻璃，
   不依赖 hydration 后的 JS 注入，避免筛选条先裸奔一下再变成玻璃。 */
import { Button, SearchField, SegmentedControl } from "glisse";
import "glisse/styles.css";
import { usesEnglishCopy } from "@/i18n";

interface Props {
  products: Product[];
  locale?: Locale;
}

/** 一级筛选：网站 / 工具（工具 = 目录里的在线工具 + 站内托管的 HTML 工具） */
type KindFilter = "all" | "site" | "tool";

function VerificationBadge({ status, isDemo, locale }: { status: Product["verificationStatus"]; isDemo: boolean; locale: Locale }) {
  const cfg = {
    verified: {
      label: usesEnglishCopy(locale) ? "Verified" : "Verified",
      cls: "border-success/30 bg-success/10 text-success",
    },
    pending: { label: usesEnglishCopy(locale) ? "Pending" : "Pending", cls: "border-warning/30 bg-warning/10 text-warning" },
    unverified: {
      label: usesEnglishCopy(locale) ? "Unverified" : "Unverified",
      cls: "border-border-strong bg-secondary/60 text-muted-foreground",
    },
  }[status];
  return (
    <span className="inline-flex items-center gap-1.5">
      {isDemo && (
        <span className="badge border-border-strong bg-secondary text-muted-foreground">{usesEnglishCopy(locale) ? "Demo data" : "演示数据"}</span>
      )}
      <span className={cx("badge inline-flex items-center gap-1", cfg.cls)}>
        {status === "verified" && <ShieldCheck className="h-3 w-3" aria-hidden="true" />}
        {cfg.label}
      </span>
    </span>
  );
}

/**
 * 行尾的收藏按钮：本地收藏 + 公开收藏数。
 *
 * 它必须放在整行的链接**之外**（列表行用的是「绝对定位铺满的透明 <a>」），
 * 否则 <a> 里嵌 <button> 一是 HTML 不合法，二是点收藏会顺带跳转。
 */
function FavButton({
  kind,
  id,
  count,
  item,
  locale,
  onCount,
}: {
  kind: FavKind;
  id: string;
  count: number;
  item: Omit<FavItem, "addedAt">;
  locale: Locale;
  onCount: (delta: number) => void;
}) {
  /* 首帧固定 false：本地收藏只有客户端才知道，直接在 useState 里读会和服务端产物对不上 */
  const [on, setOn] = useState(false);

  useEffect(() => {
    const sync = () => setOn(isFavorite(kind, id));
    sync();
    return subscribeFavorites(sync);
  }, [kind, id]);

  const label = on ? (usesEnglishCopy(locale) ? "Remove from saved" : "取消收藏") : usesEnglishCopy(locale) ? "Save" : "收藏";

  return (
    <button
      type="button"
      onClick={() => {
        const next = toggleFavorite(item);
        setOn(next);
        onCount(next ? 1 : -1);
        reportFav(id, next);
      }}
      aria-pressed={on}
      aria-label={`${label} · ${count}`}
      title={label}
      className={cx(
        /* 手机上收紧内边距（窄屏每像素都宝贵），桌面才固定宽度保证右边缘齐整 */
        "inline-flex shrink-0 items-center justify-center gap-1 rounded-full border px-1.5 py-1 text-[12px] font-medium tabular-nums transition-colors sm:min-w-[3rem] sm:gap-1.5 sm:px-2",
        on
          ? "border-accent/40 bg-accent/10 text-accent"
          : "border-border-strong/50 bg-secondary/50 text-muted-foreground hover:border-accent/40 hover:bg-accent/10 hover:text-accent",
      )}
    >
      <Bookmark className={cx("h-3.5 w-3.5 shrink-0", on && "fill-current")} aria-hidden="true" />
      <span className={cx(on ? "" : "text-foreground/55")}>{count}</span>
    </button>
  );
}

export default function LaunchesExplorer({ products, locale = "zh" }: Props) {

  /* 社区那部分产品以云端实时数据为准：静态构建里的 community.json 可能是旧的
     （用户删了但仓库没同步成功 → 列表还挂着已删除的产品）。接口失败就退回构建期数据。 */
  const [liveCommunity, setLiveCommunity] = useState<Product[] | null>(null);
  /* 计数要等社区与托管工具都拉完再显示：构建期产物里的数字（121）
     和运行时真值（136）差一截，先显示再跳变比不显示更难看。 */
  const [communityReady, setCommunityReady] = useState(false);
  useEffect(() => {
    if (!products.some((p) => p.submittedBy)) {
      setCommunityReady(true);
      return;
    }
    let alive = true;
    fetchLiveCommunity()
      .then((list) => {
        if (alive && list) setLiveCommunity(list);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setCommunityReady(true);
      });
    return () => {
      alive = false;
    };
  }, [products]);

  /* 点击量：排序第二优先级（核验等级之后），拿不到就退回精选顺序 */
  const [clicks, setClicks] = useState<ClickMap>({});
  useEffect(() => {
    let alive = true;
    fetchClicks().then((map) => {
      if (alive) setClicks(map);
    });
    return () => {
      alive = false;
    };
  }, []);

  /* 收藏数：每行右侧展示，用来体现这个产品有多受欢迎。拿不到就都显示 0（不影响收藏本身） */
  const [favs, setFavs] = useState<FavCountMap>({});
  useEffect(() => {
    let alive = true;
    fetchFavs().then((map) => {
      if (alive) setFavs(map);
    });
    return () => {
      alive = false;
    };
  }, []);

  /* 收藏/取消后本地先改数字（请求是异步的，不能让用户盯着旧值） */
  const bumpFav = useCallback((slug: string, delta: number) => {
    setFavs(bumpLocal(slug, delta));
  }, []);

  const catalog = useMemo(() => {
    if (!liveCommunity) return products;
    /* 目录收录的（无 submittedBy）留在构建期数据里，社区条目整体换成实时的 */
    return [...products.filter((p) => !p.submittedBy), ...liveCommunity];
  }, [products, liveCommunity]);

  const ranked = useMemo(() => rankProducts(catalog, clicks), [catalog, clicks]);
  const categories = useMemo(() => {
    const set = new Set(catalog.map((p) => p.category));
    return Array.from(set);
  }, [catalog]);

  /* 公开托管工具：客户端拉取（接口异常就当作没有，不影响静态列表） */
  const [hosted, setHosted] = useState<HostedTool[]>([]);
  /* 工具数是客户端拉的，服务端产物里一定是 0。加载完之前不显示数字 ——
     否则英文页首屏会写着「Tools 0」，看着像工具全没了。 */
  const [hostedReady, setHostedReady] = useState(false);
  useEffect(() => {
    let alive = true;
    fetchHostedTools().then((list) => {
      if (alive) {
        setHosted(list);
        setHostedReady(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const [kind, setKind] = useState<KindFilter>("all");
  const [category, setCategory] = useState<string>("all");
  /* 一级分组：选中后二级条只显示该组下的分类。
     「全部」时把八个一组全铺出来，等于回到原来的一层平铺，但分组标签还在。 */
  const [group, setGroup] = useState<string>("all");
  const [sort, setSort] = useState<"ranked" | "newest">("ranked");
  /* 出品方：首页只收独立开发者作品，公司/平台产品（GitHub、Notion 这类）留在这里可查 */
  const [maker, setMaker] = useState<"all" | "indie" | "company">("all");
  const [query, setQuery] = useState("");
  const urlSynced = useRef(false);

  /* 首页搜索条提交后带 ?q= 跳到这里：挂载后读一次，命中就把关键词填进搜索框。
     用 effect 而不是 useState 初始值 —— SSR 阶段没有 location，写成初始值会导致水合不一致。 */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    if (q) setQuery(q);
    const k = params.get("kind");
    if (k === "site" || k === "tool") setKind(k);
  }, []);

  /* 关键词 / 形态变化时写回地址栏，方便分享。首次渲染跳过，避免地址栏闪动。 */
  useEffect(() => {
    if (!urlSynced.current) {
      urlSynced.current = true;
      return;
    }
    const url = new URL(window.location.href);
    const q = query.trim();
    if (q) url.searchParams.set("q", q);
    else url.searchParams.delete("q");
    if (kind === "all") url.searchParams.delete("kind");
    else url.searchParams.set("kind", kind);
    window.history.replaceState(null, "", url.toString());
  }, [query, kind]);

  /* 分类 chips：产品分类 + 托管工具实际用到的分类，按 productCategories 顺序排 */
  /* 有产品的分类集合（含托管工具带来的分类） */
  const visibleCats = useMemo(() => {
    const set = new Set(categories);
    hosted.forEach((t) => set.add(t.category));
    return set;
  }, [categories, hosted]);

  /* 一级分组条：只显示「下面还有产品」的组，没有产品的组不占位置 */
  const groupTabs = useMemo(() => {
    return productGroups
      .map((g) => ({
        ...g,
        count: Array.from(visibleCats).filter((c) => groupOfCategory(c) === g.slug).length,
      }))
      .filter((g) => g.count > 0);
  }, [visibleCats]);

  /* 二级分类条：选中一级时只列该组；「全部」时按分组顺序平铺全部，
     这样两层筛选在「全部」状态下退化成一层，不增加点击成本。 */
  const categoryChips = useMemo(() => {
    const inGroup = (slug: string) => group === "all" || groupOfCategory(slug) === group;
    const ordered = productCategories
      .filter((c) => visibleCats.has(c.slug) && inGroup(c.slug))
      .map((c) => c.slug);
    const extra = Array.from(visibleCats).filter(
      (c) => !ordered.includes(c) && inGroup(c),
    );
    return [...ordered, ...extra];
  }, [visibleCats, group]);

  /* 切换一级时把二级重置回「该组全部」——否则会留在上一组的二级分类上，
     出现「选着 AI 组、二级却卡在设计组的某个分类」这种自相矛盾的状态。 */
  const pickGroup = (next: string) => {
    setGroup(next);
    if (next === "all") return;
    if (category !== "all" && groupOfCategory(category) !== next) setCategory("all");
  };

  /* 口径（2026-11-20 用户定）：目录收录的一律算「网站」（外链），
     「工具」只指用户上传、站内沙箱运行的 HTML 工具。 */
  const kindCounts = useMemo(
    () => ({ site: ranked.length, tool: hosted.length, all: ranked.length + hosted.length }),
    [ranked, hosted],
  );

  const filteredProducts = useMemo(() => {
    let list = kind === "tool" ? [] : ranked;
    if (maker !== "all") {
      list = list.filter((p) => (p.makerType || "indie") === maker);
    }
    if (category !== "all") {
      list = list.filter((p) => p.category === category);
    }
    if (query.trim()) {
      /* 复用首页搜索条同一套索引与评分，保证「首页能搜到的，这里也一定搜得到」 */
      const matched = new Set(
        searchIndex(query, buildSearchIndex(catalog, locale), locale).map((e) => e.slug),
      );
      list = list.filter((p) => matched.has(p.slug));
    }
    return list;
  }, [ranked, kind, maker, category, query, locale, catalog]);

  const filteredHosted = useMemo(() => {
    if (kind === "site") return [];
    const q = query.trim().toLowerCase();
    return hosted
      .filter((t) => (category === "all" ? true : t.category === category))
      .filter((t) =>
        !q ? true : `${t.name} ${t.description} ${t.tags.join(" ")}`.toLowerCase().includes(q),
      )
      .slice()
      /* 工具与产品同一套口径：先按点击量，再按收录时间 */
      .sort((a, b) => {
        const ca = Number(clicks[`tool-${a.id}`]) || 0;
        const cb = Number(clicks[`tool-${b.id}`]) || 0;
        if (ca !== cb) return cb - ca;
        return String(b.createdAt).localeCompare(String(a.createdAt));
      });
  }, [hosted, kind, category, query, clicks]);

  /* 列表行：产品 + 托管工具合并，按排序规则排列 */
  const rows = useMemo(() => {
    const prodRows = filteredProducts.map((p) => ({ type: "product" as const, p, order: null as number | null }));
    /* 托管工具没有目录排名，序号接在目录产品之后，保证列表编号连续好看 */
    const hostedRows = filteredHosted.map((t, i) => ({
      type: "hosted" as const,
      t,
      order: (ranked.length + i + 1) as number | null,
    }));
    if (sort === "newest") {
      return [...prodRows, ...hostedRows].sort((a, b) => {
        const da = a.type === "product" ? a.p.publishedAt : a.t.createdAt;
        const db = b.type === "product" ? b.p.publishedAt : b.t.createdAt;
        return new Date(db).getTime() - new Date(da).getTime();
      });
    }
    return [...prodRows, ...hostedRows];
  }, [filteredProducts, filteredHosted, sort, ranked]);

  const shown = rows;
  const total = rows.length;
  const rankOf = (p: Product) => ranked.findIndex((r) => r.id === p.id) + 1;

  const countsReady = hostedReady && communityReady;
  const kindTabs: { key: KindFilter; label: string; count: number; icon: typeof Globe }[] = [
    { key: "all", label: usesEnglishCopy(locale) ? "All" : "全部", count: kindCounts.all, icon: LayoutGrid },
    { key: "site", label: usesEnglishCopy(locale) ? "Sites" : "网站", count: kindCounts.site, icon: Globe },
    { key: "tool", label: usesEnglishCopy(locale) ? "Tools" : "工具", count: kindCounts.tool, icon: AppWindow },
  ];

  return (
    <div>
      {/* 从首页搜索跳过来时的关键词提示条：让人一眼确认「搜的就是这个词」 */}
      {query.trim() && (
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-accent/25 bg-accent/[0.06] px-3 py-2 text-[12px] text-muted-foreground">
          <span>
            {usesEnglishCopy(locale) ? "Results for " : "搜索结果："}
            <strong className="font-medium text-foreground">“{query.trim()}”</strong>
            {usesEnglishCopy(locale) ? ` · ${total} found` : ` · 共 ${total} 个`}
          </span>
          <button
            type="button"
            onClick={() => setQuery("")}
            className="text-accent underline-offset-2 hover:underline"
          >
            {usesEnglishCopy(locale) ? "Clear" : "清除关键词"}
          </button>
        </div>
      )}

      {/* 一级筛选：网站 / 工具。
         不用 glisse 的分段控件：它把每段写死成 84px，英文标签加计数会顶到胶囊边。
         这里按内容自适应；数字单独做成小 chip，和文字之间留出固定呼吸位，
         选中态的白色胶囊始终完整包住内容。窄屏整条横滑，不挤压文字。 */}
      <div
        role="tablist"
        aria-label={usesEnglishCopy(locale) ? "Content type" : "内容类型"}
        className="mb-3 flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-border bg-secondary/45 p-1 [scrollbar-width:none] sm:w-fit [&::-webkit-scrollbar]:hidden"
      >
        {kindTabs.map(({ key, label, count }) => {
          const active = kind === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setKind(key)}
              className={cx(
                "inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-[13px] font-medium transition-colors sm:px-3.5",
                active
                  ? "bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.1)]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
              {/* 工具数还没拉到就不显示：All 与 Tools 都含工具，SSR 时会是
                  「All 123 / Tools 0」这种会跳变的假数字 */}
              {countsReady ? (
                <span
                  className={cx(
                    "rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
                    active ? "bg-foreground/[0.07] text-foreground/70" : "bg-foreground/[0.045] text-muted-foreground/80",
                  )}
                >
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 筛选与排序工具条 */}
      <div className="flex flex-col gap-3">
        {/* 一级分组：8 个方向，先定大方向再细挑。视觉上比二级弱一档（无边框、字重更轻），
            避免两层胶囊长得一样、看不出哪层在上。 */}
        <div className="chips-scroll -mx-4 flex flex-nowrap items-center gap-1 overflow-x-auto px-4 pb-0.5 [&>*]:shrink-0 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
          <button
            type="button"
            onClick={() => pickGroup("all")}
            aria-pressed={group === "all"}
            className={cx(
              "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-colors",
              group === "all" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {usesEnglishCopy(locale) ? "Everything" : "全部方向"}
          </button>
          {groupTabs.map((g) => {
            const active = group === g.slug;
            return (
              <button
                key={g.slug}
                type="button"
                onClick={() => pickGroup(g.slug)}
                aria-pressed={active}
                title={g.description}
                className={cx(
                  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-colors",
                  active ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {usesEnglishCopy(locale) ? g.nameEn : g.name}
                <span className={cx("text-[11px] tabular-nums", active ? "text-background/70" : "text-muted-foreground/70")}>
                  {g.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* 二级分类：选中一级后只列该组的分类，数量少一半以上，一眼能扫完。
            手机仍是单行横滑，避免吃掉首屏。 */}
        <div className="chips-scroll -mx-4 flex flex-nowrap items-center gap-1.5 overflow-x-auto px-4 pb-0.5 [&>*]:shrink-0 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
          {/* 分类：glisse 原生玻璃按钮，选中态用品牌橙填充 */}
          <Button
            size="sm"
            variant={category === "all" ? "filled" : "glass"}
            tint={category === "all" ? "var(--color-accent)" : undefined}
            onClick={() => setCategory("all")}
            aria-pressed={category === "all"}
          >
            {usesEnglishCopy(locale) ? "All categories" : "全部分类"}
          </Button>
          {categoryChips.map((c) => (
            <Button
              key={c}
              size="sm"
              variant={category === c ? "filled" : "glass"}
              tint={category === c ? "var(--color-accent)" : undefined}
              onClick={() => setCategory(c)}
              aria-pressed={category === c}
            >
              {productCategoryNameLocalized(c, productCategoryName(c), locale)}
            </Button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <SearchField
            size="md"
            className="w-full sm:max-w-xs"
            value={query}
            onValueChange={setQuery}
            placeholder={usesEnglishCopy(locale) ? "Search by name, description or tag…" : "搜索名称、介绍或标签…"}
            aria-label={usesEnglishCopy(locale) ? "Search products" : "搜索产品"}
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {/* 出品方筛选：默认全部；首页只放独立开发者作品，公司产品从这里查 */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{usesEnglishCopy(locale) ? "Maker" : "出品"}</span>
              <SegmentedControl
                size="sm"
                aria-label={usesEnglishCopy(locale) ? "Who made it" : "出品方"}
                items={[
                  { value: "all", label: usesEnglishCopy(locale) ? "All" : "全部" },
                  { value: "indie", label: usesEnglishCopy(locale) ? "Indie" : "独立开发者" },
                  { value: "company", label: usesEnglishCopy(locale) ? "Company" : "平台工具" },
                ]}
                value={maker}
                onValueChange={(v) => setMaker(v as "all" | "indie" | "company")}
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{usesEnglishCopy(locale) ? "Sort" : "排序"}</span>
              <SegmentedControl
                size="sm"
                aria-label={usesEnglishCopy(locale) ? "Sort order" : "排序方式"}
                items={[
                  { value: "ranked", label: usesEnglishCopy(locale) ? "Curated" : "精选顺序" },
                  { value: "newest", label: usesEnglishCopy(locale) ? "Newest" : "最新收录" },
                ]}
                value={sort}
                onValueChange={(v) => setSort(v as "ranked" | "newest")}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 列表 */}
      <div className="mt-6">
        {shown.length === 0 && (
          <div className="card p-10 text-center">
            {kind === "tool" && kindCounts.tool === 0 ? (
              <>
                <p className="text-sm text-foreground/70">
                  {usesEnglishCopy(locale) ? "No hosted tools yet." : "暂时没有托管的工具。"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {usesEnglishCopy(locale)
                    ? "You can upload a self-contained HTML tool and it will appear here."
                    : "上传一个自包含的 HTML 工具，就会出现在这里。"}
                </p>
                <a href={p("/submit/?kind=hosted", locale)} className="btn btn-accent mt-4 !h-9 px-4 text-xs">
                  {usesEnglishCopy(locale) ? "Upload a tool" : "上传工具"}
                </a>
              </>
            ) : (
              <>
                <p className="text-sm text-foreground/70">{usesEnglishCopy(locale) ? "Nothing matches your criteria." : "没有符合条件的内容。"}</p>
                <p className="mt-1 text-xs text-muted-foreground">{usesEnglishCopy(locale) ? "Try adjusting the category, keywords or sort order." : "试试调整分类、关键词或排序方式。"}</p>
              </>
            )}
          </div>
        )}

        <ul className="divide-y divide-border rounded-[10px] border border-border bg-card">
          {shown.map((row) => {
            /* ---------- 在线工具（站内托管，沙箱运行） ---------- */
            if (row.type === "hosted") {
              const t = row.t;
              return (
                <li key={`hosted-${t.id}`} className="group relative flex items-center transition-colors hover:bg-secondary/40">
                  {/* 铺满整行的透明链接：内容层 pointer-events-none 把点击让出来，
                      这样收藏按钮才能独立收到点击，而点行内任何其他地方都进详情 */}
                  <a
                    href={p(`/tools/?id=${t.id}`, locale)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t.name}
                    className="absolute inset-0 z-0"
                  />
                  <div className="pointer-events-none relative z-10 flex min-w-0 flex-1 items-center gap-4 py-4 pl-4 sm:pl-5">
                    {sort === "ranked" && row.order !== null ? (
                      <span
                        className="font-display min-w-7 shrink-0 px-0.5 text-center text-base font-bold text-muted-foreground/50"
                        aria-label={`${usesEnglishCopy(locale) ? "Rank" : "第"} ${row.order} ${usesEnglishCopy(locale) ? "" : "名"}`}
                      >
                        #{row.order}
                      </span>
                    ) : (
                      <span className="w-7 shrink-0" aria-hidden="true" />
                    )}
                    {t.logoUrl ? (
                      <img
                        src={t.logoUrl}
                        alt=""
                        loading="lazy" decoding="async"
                        className="h-10 w-10 shrink-0 rounded-[10px] border border-border object-cover"
                      />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary text-foreground/60" aria-hidden="true">
                        <AppWindow className="h-4 w-4" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-display text-[15px] font-bold text-foreground group-hover:text-accent">{t.name}</span>
                        {/* 与目录产品同一套标签：形态（灰）+ 分类（灰）+ 核验状态，不给托管工具搞特殊样式 */}
                        <span className="badge hidden border-border-strong bg-secondary/60 text-muted-foreground sm:inline-flex">
                          {usesEnglishCopy(locale) ? "Tool" : "工具"}
                        </span>
                        <span className="badge inline-flex items-center gap-1 border-success/30 bg-success/10 text-success">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          Verified
                        </span>
                      </span>
                      {t.description && (
                        <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground sm:line-clamp-1">{t.description}</span>
                      )}
                      <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        {/* 手机上形态 badge 下移成一个小图标，避免和标题挤成三行 */}
                        <AppWindow className="h-3 w-3 shrink-0 sm:hidden" aria-hidden="true" />
                        <span className="font-medium text-foreground/60">
                          {productCategoryNameLocalized(t.category, productCategoryName(t.category), locale)}
                        </span>
                        {t.tags
                          .map((tag) => tagLocalized(tag, locale))
                          .filter(Boolean)
                          .slice(0, 3)
                          .map((tag, i) => (
                            <span key={tag} className={i >= 2 ? "hidden sm:inline" : undefined}>#{tag}</span>
                          ))}
                        <span>{usesEnglishCopy(locale) ? `Added ${formatDateIso(t.createdAt)}` : `收录于 ${formatDateIso(t.createdAt)}`}</span>
                      </span>
                    </span>
                  </div>
                  <div className="relative z-20 flex shrink-0 items-center gap-1.5 py-4 pr-2.5 pl-1.5 sm:pr-4 sm:pl-2">
                    <FavButton
                      kind="tool"
                      id={t.id}
                      count={favs[t.id] || 0}
                      locale={locale}
                      onCount={(delta) => bumpFav(t.id, delta)}
                      item={{
                        kind: "tool",
                        id: t.id,
                        name: t.name,
                        desc: t.description || "",
                        href: p(`/tools/?id=${t.id}`, locale),
                        icon: t.logoUrl || "",
                        meta: productCategoryNameLocalized(t.category, productCategoryName(t.category), locale),
                      }}
                    />
                    <ArrowRight className="hidden h-4 w-4 text-muted-foreground/50 transition-all duration-150 group-hover:translate-x-0.5 group-hover:text-accent sm:block" aria-hidden="true" />
                  </div>
                </li>
              );
            }

            /* ---------- 目录产品（网站 / 外链工具） ---------- */
            const product = row.p;
            const rank = sort === "ranked" ? rankOf(product) : null;
            return (
              <li key={product.id} className="group relative flex items-center transition-colors hover:bg-secondary/40">
                <a
                  href={p(`/products/${product.slug}/`, locale)}
                  aria-label={product.name}
                  className="absolute inset-0 z-0"
                />
                <div className="pointer-events-none relative z-10 flex min-w-0 flex-1 items-center gap-4 py-4 pl-4 sm:pl-5">
                  {rank !== null ? (
                    <span
                      className={cx(
                        "font-display min-w-7 shrink-0 px-0.5 text-center text-base font-bold",
                        rank === 1 ? "text-accent" : rank === 2 ? "text-foreground/80" : "text-muted-foreground/50",
                      )}
                      aria-label={`${usesEnglishCopy(locale) ? "Rank" : "第"} ${rank} ${usesEnglishCopy(locale) ? "" : "名"}`}
                    >
                      #{rank}
                    </span>
                  ) : (
                    <span className="w-7 shrink-0" aria-hidden="true" />
                  )}
                  {product.icon ? (
                    <img src={product.icon} alt="" loading="lazy" decoding="async" className="h-10 w-10 shrink-0 rounded-[10px] border border-border bg-card object-cover" />
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary font-display text-sm font-bold text-foreground/70" aria-hidden="true">
                      {product.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-display text-[15px] font-bold text-foreground group-hover:text-accent">
                        {product.name}
                      </span>
                      <span className="badge hidden border-border-strong bg-secondary/60 text-muted-foreground sm:inline-flex">
                        {usesEnglishCopy(locale) ? "Website" : "网站"}
                      </span>
                      {product.makerType === "company" && (
                        <span className="badge hidden border-border bg-secondary/60 text-muted-foreground sm:inline-flex">
                          {usesEnglishCopy(locale) ? "Company" : "平台工具"}
                        </span>
                      )}
                      <VerificationBadge status={product.verificationStatus} isDemo={product.isDemo} locale={locale} />
                    </span>
                    <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground sm:line-clamp-1">
                      {productShortDescription(
                        product.slug,
                        product.shortDescription,
                        locale,
                        product.shortDescriptionZh,
                        product.shortDescriptionEn,
                      )}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      {/* 手机上形态 badge 下移成一个小图标，避免和长标题挤成三行 */}
                      <Globe className="h-3 w-3 shrink-0 sm:hidden" aria-hidden="true" />
                      <span className="font-medium text-foreground/60">{productCategoryNameLocalized(product.category, productCategoryName(product.category), locale)}</span>
                      {product.tags
                        .map((tag) => tagLocalized(tag, locale))
                        .filter(Boolean)
                        .slice(0, 3)
                        .map((tag, i) => (
                          <span key={tag} className={i >= 2 ? "hidden sm:inline" : undefined}>#{tag}</span>
                        ))}
                      <span>{usesEnglishCopy(locale) ? `Added ${formatDateIso(product.publishedAt)}` : `收录于 ${formatDateIso(product.publishedAt)}`}</span>
                    </span>
                  </span>
                </div>
                <div className="relative z-20 flex shrink-0 items-center gap-1.5 py-4 pr-2.5 pl-1.5 sm:pr-4 sm:pl-2">
                  <FavButton
                    kind="product"
                    id={product.slug}
                    count={favs[product.slug] || 0}
                    locale={locale}
                    onCount={(delta) => bumpFav(product.slug, delta)}
                    item={{
                      kind: "product",
                      id: product.slug,
                      name: product.name,
                      desc: productShortDescription(
                        product.slug,
                        product.shortDescription,
                        locale,
                        product.shortDescriptionZh,
                        product.shortDescriptionEn,
                      ),
                      href: p(`/products/${product.slug}/`, locale),
                      icon: product.icon || "",
                      meta: productCategoryNameLocalized(product.category, productCategoryName(product.category), locale),
                    }}
                  />
                  <ArrowRight className="hidden h-4 w-4 text-muted-foreground/50 transition-all duration-150 group-hover:translate-x-0.5 group-hover:text-accent sm:block" aria-hidden="true" />
                </div>
              </li>
            );
          })}

        </ul>
      </div>

      <div className="mt-4 flex flex-col items-center gap-1.5">
        <p className="text-center text-xs text-muted-foreground">
          {/* 筛了某一类时先说当前结果，再给全站总数，避免「共 1 个 · 9 个网站」这种自相矛盾 */}
          {kind === "all"
            ? usesEnglishCopy(locale)
              ? `${total} listed · ${kindCounts.site} websites · ${kindCounts.tool} tools · verification reflects actual SolHub checks`
              : `共 ${total} 个 · ${kindCounts.site} 个网站 · ${kindCounts.tool} 个工具 · 核验状态以 SolHub 实际核验为准`
            : usesEnglishCopy(locale)
              ? `${total} ${kind === "site" ? "websites" : "tools"} · ${kindCounts.all} in total · verification reflects actual SolHub checks`
              : `共 ${total} 个${kind === "site" ? "网站" : "工具"} · 全站共 ${kindCounts.all} 个 · 核验状态以 SolHub 实际核验为准`}
        </p>
        <a
          href={p("/submit/?type=hosted", locale)}
          className="inline-flex items-center gap-1 text-[12px] text-muted-foreground underline-offset-2 hover:text-accent hover:underline"
        >
          {usesEnglishCopy(locale) ? "Upload your own HTML tool" : "上传自己的 HTML 工具"}
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

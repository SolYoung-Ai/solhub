import { memo, useMemo, useRef, useState, useEffect, useCallback } from "react";
import { ArrowRight, Bookmark, Flame, Globe, ShieldCheck } from "lucide-react";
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
import { whenIdle } from "@/lib/idle";
import { fetchLiveCommunity } from "@/lib/community";
import { fetchBoosts, fetchClicks, type BoostMap, type ClickMap } from "@/lib/clicks";
import { isFavorite, toggleFavorite, subscribeFavorites, type FavItem, type FavKind } from "@/lib/favorites";
import { fetchFavs, bumpLocal, reportFav, type FavCountMap } from "@/lib/favs";
import type { Locale } from "@/i18n";
import { productCategoryNameLocalized, productShortDescription } from "@/i18n/data";
import { tagLocalized } from "@/data/tags-en";
import SearchInput from "@/components/SearchInput";
import { usesEnglishCopy } from "@/i18n";

interface Props {
  products: LaunchProduct[];
  locale?: Locale;
}

/**
 * 列表页只需要这些字段。
 *
 * 完整 Product 每个还带 websiteUrl / launchBatch / verificationMethod / verifiedAt /
 * rankPosition / kind / developerLogin / descriptionZh —— 223 个产品全部序列化进
 * astro-island 的 props，实测多传约 50KB 而组件一个都不读。国内链路上这 50KB
 * 要好几秒，所以这里显式只挑用得到的字段（字段名与 Product 保持一致，结构兼容）。
 */
export type LaunchProduct = Pick<
  Product,
  | "id"
  | "slug"
  | "name"
  | "shortDescription"
  | "shortDescriptionEn"
  | "shortDescriptionZh"
  | "description"
  | "descriptionEn"
  | "developerName"
  | "icon"
  | "category"
  | "tags"
  | "publishedAt"
  | "verificationStatus"
  | "makerType"
  | "rankPosition"
  | "isDemo"
  | "submittedBy"
>;

/* 每次「加载更多」追加的行数，也是首屏行数 */
const PAGE_SIZE = 48;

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
      className="chip min-w-[3rem] !px-2.5 tabular-nums"
    >
      <Bookmark className={cx("h-3.5 w-3.5 shrink-0", on && "fill-current")} aria-hidden="true" />
      <span className={cx(on ? "" : "text-foreground/55")}>{count}</span>
    </button>
  );
}

/* ---------------------------------------------------------------------------
   列表行：独立的 memo 组件。

   为什么必须拆出来：这个页面一次铺 194 行、约 7200 个节点，而挂载后还有
   liveCommunity / clicks / favs / hosted 等五六次 setState。行内联在父组件里时，
   每次 setState 都要把 194 行全部重新建一遍 —— 实测到达页面后两秒内
   style recalc 有 157 次、合成帧率掉到 30fps。拆成 memo 后，只有 props
   真的变了的那一行才重算（比如收藏数变化只碰一行）。
--------------------------------------------------------------------------- */

interface RowSharedProps {
  locale: Locale;
  /** 是否在助推有效期内（收藏按钮左侧显示小火苗） */
  boosted?: boolean;
  /** 该行的公开收藏数。父组件只把这个数字传进来，不是整张 map —— 否则任何一行数字变化都会让 194 行全部失效 */
  favCount: number;
  /** 收藏增减。父组件的 bumpFav 是 useCallback 稳住的，不能在这里现造闭包 */
  onBump: (slug: string, delta: number) => void;
}

/** 目录产品（网站 / 外链工具） */
const ProductRow = memo(function ProductRow({
  product,
  rank,
  favCount,
  locale,
  onBump,
  boosted,
}: RowSharedProps & { product: LaunchProduct; rank: number | null }) {
  const en = usesEnglishCopy(locale);
  const desc = productShortDescription(
    product.slug,
    product.shortDescription,
    locale,
    product.shortDescriptionZh,
    product.shortDescriptionEn,
  );
  return (
    <li className="group relative flex items-center transition-colors hover:bg-secondary/40">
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
            aria-label={`${en ? "Rank" : "第"} ${rank} ${en ? "" : "名"}`}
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
              {en ? "Website" : "网站"}
            </span>
            {product.makerType === "company" && (
              <span className="badge hidden border-border bg-secondary/60 text-muted-foreground sm:inline-flex">
                {en ? "Company" : "平台工具"}
              </span>
            )}
            <VerificationBadge status={product.verificationStatus} isDemo={product.isDemo} locale={locale} />
          </span>
          <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground sm:line-clamp-1">
            {desc}
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <Globe className="h-3 w-3 shrink-0 sm:hidden" aria-hidden="true" />
            <span className="font-medium text-foreground/60">{productCategoryNameLocalized(product.category, productCategoryName(product.category), locale)}</span>
            {product.tags
              .map((tag) => tagLocalized(tag, locale))
              .filter(Boolean)
              .slice(0, 3)
              .map((tag, i) => (
                <span key={tag} className={i >= 2 ? "hidden sm:inline" : undefined}>#{tag}</span>
              ))}
            <span>{en ? `Added ${formatDateIso(product.publishedAt)}` : `收录于 ${formatDateIso(product.publishedAt)}`}</span>
          </span>
        </span>
      </div>
      <div className="relative z-20 flex shrink-0 items-center gap-1.5 py-4 pr-2.5 pl-1.5 sm:pr-4 sm:pl-2">
        {boosted && (
          <span
            className="inline-flex shrink-0 items-center text-accent"
            title={en ? "Boosted — sorted by remaining time" : "助推中 · 按剩余时间靠前"}
            aria-label={en ? "Boosted" : "助推中"}
          >
            <Flame className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        )}
        <FavButton
          kind="product"
          id={product.slug}
          count={favCount}
          locale={locale}
          onCount={(delta) => onBump(product.slug, delta)}
          item={{
            kind: "product",
            id: product.slug,
            name: product.name,
            desc,
            href: p(`/products/${product.slug}/`, locale),
            icon: product.icon || "",
            meta: productCategoryNameLocalized(product.category, productCategoryName(product.category), locale),
          }}
        />
        <ArrowRight className="hidden h-4 w-4 text-muted-foreground/50 transition-all duration-150 group-hover:translate-x-0.5 group-hover:text-accent sm:block" aria-hidden="true" />
      </div>
    </li>
  );
});

export default function LaunchesExplorer({ products, locale = "zh" }: Props) {

  /* 社区那部分产品以云端实时数据为准：静态构建里的 community.json 可能是旧的
     （用户删了但仓库没同步成功 → 列表还挂着已删除的产品）。接口失败就退回构建期数据。 */
  const [liveCommunity, setLiveCommunity] = useState<LaunchProduct[] | null>(null);
  useEffect(() => {
    if (!products.some((p) => p.submittedBy)) return;
    let alive = true;
    /* 这几个请求都是「补数据」而不是「出首屏」：推迟到首帧之后，
       别和 HTML/CSS/island JS 抢跨境连接（国内 RTT 200ms 起） */
    const cancel = whenIdle(() => {
      fetchLiveCommunity()
        .then((list) => {
          if (alive && list) setLiveCommunity(list);
        })
        .catch(() => {});
    });
    return () => {
      alive = false;
      cancel();
    };
  }, [products]);

  /* 点击量：排序第二优先级（核验等级之后），拿不到就退回精选顺序 */
  const [clicks, setClicks] = useState<ClickMap>({});
  /* 助推：有效期内按剩余时间排最前，卡片名后带小火苗 */
  const [boosts, setBoosts] = useState<BoostMap>({});
  useEffect(() => {
    let alive = true;
    const cancel = whenIdle(() => {
      fetchClicks().then((map) => {
        if (alive) setClicks(map);
      });
      fetchBoosts().then((map) => {
        if (alive) setBoosts(map);
      });
    });
    return () => {
      alive = false;
      cancel();
    };
  }, []);

  /* 收藏数：每行右侧展示，用来体现这个产品有多受欢迎。拿不到就都显示 0（不影响收藏本身） */
  const [favs, setFavs] = useState<FavCountMap>({});
  useEffect(() => {
    let alive = true;
    const cancel = whenIdle(() => {
      fetchFavs().then((map) => {
        if (alive) setFavs(map);
      });
    });
    return () => {
      alive = false;
      cancel();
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

  const ranked = useMemo(() => rankProducts(catalog, clicks, boosts), [catalog, clicks, boosts]);
  const categories = useMemo(() => {
    const set = new Set(catalog.map((p) => p.category));
    return Array.from(set);
  }, [catalog]);

  /* 方向分组：选中后二级条只显示该组下的分类。
     「全部方向」时把八个一组全铺出来，等于回到原来的一层平铺，但分组标签还在。 */
  const [group, setGroup] = useState<string>("all");
  const [category, setCategory] = useState<string>("all");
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
  }, []);

  /* 关键词变化时写回地址栏，方便分享。首次渲染跳过，避免地址栏闪动。 */
  useEffect(() => {
    if (!urlSynced.current) {
      urlSynced.current = true;
      return;
    }
    const url = new URL(window.location.href);
    const q = query.trim();
    if (q) url.searchParams.set("q", q);
    else url.searchParams.delete("q");
    window.history.replaceState(null, "", url.toString());
  }, [query]);

  /* 有产品的分类集合 */
  const visibleCats = useMemo(() => new Set(categories), [categories]);

  /* 每个分类的产品数：分类胶囊右侧显示，和方向分段里的计数徽标保持同一套信息层级 */
  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of catalog) map.set(p.category, (map.get(p.category) || 0) + 1);
    return map;
  }, [catalog]);

  /* 一级分组条：只显示「下面还有产品」的组，没有产品的组不占位置。
     徽标是**产品数**，与下方分类胶囊、底部「共 N 个」同一口径；
     这里以前统计的是分类数，同一个界面上两种数字混着读，很容易误判规模。 */
  const groupCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of catalog) {
      const slug = groupOfCategory(p.category);
      if (!slug) continue;
      map.set(slug, (map.get(slug) || 0) + 1);
    }
    return map;
  }, [catalog]);

  const groupTabs = useMemo(() => {
    return productGroups
      .map((g) => ({ ...g, count: groupCounts.get(g.slug) || 0 }))
      .filter((g) => g.count > 0);
  }, [groupCounts]);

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

  const filteredProducts = useMemo(() => {
    let list = ranked;
    if (maker !== "all") {
      list = list.filter((p) => (p.makerType || "indie") === maker);
    }
    if (group !== "all") {
      list = list.filter((p) => groupOfCategory(p.category) === group);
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
    if (sort === "newest") {
      const now = Date.now();
      const bEnd = (slug: string) => {
        const rec = boosts[slug];
        return rec && rec.endAt > now ? rec.endAt : 0;
      };
      list = list.slice().sort((a, b) => {
        const ba = bEnd(a.slug);
        const bb = bEnd(b.slug);
        if ((ba > 0) !== (bb > 0)) return ba > 0 ? -1 : 1;
        if (ba !== bb) return bb - ba;
        return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
      });
    }
    return list;
  }, [ranked, maker, group, category, query, locale, catalog, sort]);

  const shown = filteredProducts;
  const total = shown.length;

  /* 首屏只铺 PAGE_SIZE 行，其余点「加载更多」追加。
     200 多行一次铺开是约 8000 个节点，手机端首帧和滚动都要为看不见的内容付钱；
     分批后首帧只处理 48 行。筛选/搜索/换方向时不分批 —— 匹配结果本来就少，
     再藏起来反而要用户多点一次。 */
  const [limit, setLimit] = useState(PAGE_SIZE);
  const filtering = maker !== "all" || group !== "all" || category !== "all" || query.trim() !== "";
  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [maker, group, category, query]);
  const visibleRows = filtering ? shown : shown.slice(0, limit);
  const remaining = total - visibleRows.length;
  /* 排名查找原来是每行一次 ranked.findIndex，194 行就是 194×194 次比较，
     而且每次重渲染都重来一遍。改成一次性建表。 */
  const rankMap = useMemo(() => {
    const map = new Map<string, number>();
    ranked.forEach((r, i) => map.set(r.id, i + 1));
    return map;
  }, [ranked]);

  /* 方向分段：全部方向 + 有产品的方向组（组内数字 = 该方向下的产品数） */
  const directionTabs = useMemo(
    () => [
      { slug: "all", label: usesEnglishCopy(locale) ? "All" : "全部方向", count: catalog.length, description: "" },
      ...groupTabs.map((g) => ({
        slug: g.slug,
        label: usesEnglishCopy(locale) ? g.nameEn : g.name,
        count: g.count,
        description: g.description,
      })),
    ],
    [groupTabs, locale, catalog.length],
  );

  return (
    <div>
      {/* 从首页搜索跳过来时的关键词提示条：让人一眼确认「搜的就是这个词」 */}
      {query.trim() && (
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[14px] border border-accent/25 bg-accent/[0.06] px-3 py-2 text-[12px] text-muted-foreground">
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

      {/* 方向分段：全部方向 + 各方向（原来的「全部 / 网站 / 工具」分段已移除，
          这里由方向分类接替，沿用同款胶囊分段设计）。 */}
      <div
        role="tablist"
        aria-label={usesEnglishCopy(locale) ? "Direction" : "方向"}
        className="segmented mb-3"
      >
        {directionTabs.map((t) => {
          const active = group === t.slug;
          return (
            <button
              key={t.slug}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => pickGroup(t.slug)}
              title={t.description}
              className="segmented-item"
            >
              {t.label}
              <span className="segmented-count">{t.count}</span>
            </button>
          );
        })}
      </div>

      {/* 筛选与排序工具条 */}
      <div className="flex flex-col gap-3">
        {/* 二级分类：选中一级后只列该组的分类，数量少一半以上，一眼能扫完。
            手机仍是单行横滑，避免吃掉首屏。 */}
        <div className="chips-scroll -mx-4 flex flex-nowrap items-center gap-1.5 overflow-x-auto px-4 pb-0.5 [&>*]:shrink-0 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
          <button
            type="button"
            className="chip"
            aria-pressed={category === "all"}
            onClick={() => setCategory("all")}
          >
            {usesEnglishCopy(locale) ? "All categories" : "全部分类"}
            <span className="chip-count">{catalog.length}</span>
          </button>
          {categoryChips.map((c) => (
            <button
              key={c}
              type="button"
              className="chip"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
            >
              {productCategoryNameLocalized(c, productCategoryName(c), locale)}
              <span className="chip-count">{categoryCounts.get(c) || 0}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput
            size="sm"
            className="w-full sm:max-w-xs"
            value={query}
            onValueChange={setQuery}
            placeholder={usesEnglishCopy(locale) ? "Search by name, description or tag…" : "搜索名称、介绍或标签…"}
            ariaLabel={usesEnglishCopy(locale) ? "Search products" : "搜索产品"}
            clearLabel={usesEnglishCopy(locale) ? "Clear search" : "清除搜索"}
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {/* 出品方筛选：默认全部；首页只放独立开发者作品，公司产品从这里查 */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{usesEnglishCopy(locale) ? "Maker" : "出品"}</span>
              <div role="group" aria-label={usesEnglishCopy(locale) ? "Who made it" : "出品方"} className="segmented">
                {([
                  { value: "all", label: usesEnglishCopy(locale) ? "All" : "全部" },
                  { value: "indie", label: usesEnglishCopy(locale) ? "Indie" : "独立开发者" },
                  { value: "company", label: usesEnglishCopy(locale) ? "Company" : "平台工具" },
                ] as const).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className="segmented-item"
                    data-active={maker === item.value}
                    aria-pressed={maker === item.value}
                    onClick={() => setMaker(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{usesEnglishCopy(locale) ? "Sort" : "排序"}</span>
              <div role="group" aria-label={usesEnglishCopy(locale) ? "Sort order" : "排序方式"} className="segmented">
                {([
                  { value: "ranked", label: usesEnglishCopy(locale) ? "Curated" : "精选顺序" },
                  { value: "newest", label: usesEnglishCopy(locale) ? "Newest" : "最新收录" },
                ] as const).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className="segmented-item"
                    data-active={sort === item.value}
                    aria-pressed={sort === item.value}
                    onClick={() => setSort(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 列表 */}
      <div className="mt-6">
        {shown.length === 0 && (
          <div className="card p-10 text-center">
            <p className="text-sm text-foreground/70">{usesEnglishCopy(locale) ? "Nothing matches your criteria." : "没有符合条件的内容。"}</p>
            <p className="mt-1 text-xs text-muted-foreground">{usesEnglishCopy(locale) ? "Try adjusting the category, keywords or sort order." : "试试调整分类、关键词或排序方式。"}</p>
          </div>
        )}

        {shown.length > 0 && (
          <ul className="card divide-y divide-border overflow-hidden">
            {visibleRows.map((p) => (
              <ProductRow
              key={p.id}
              product={p}
              rank={sort === "ranked" ? rankMap.get(p.id) ?? null : null}
              favCount={favs[p.slug] || 0}
              locale={locale}
              onBump={bumpFav}
              boosted={!!(() => { const b = boosts[p.slug]; return b && b.endAt > Date.now(); })()}
            />
            ))}
          </ul>
        )}

        {remaining > 0 && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setLimit((n) => n + PAGE_SIZE)}
            >
              {usesEnglishCopy(locale) ? `Show more · ${remaining} left` : `加载更多 · 还剩 ${remaining} 个`}
            </button>
          </div>
        )}
      </div>

      <p className="mt-4 text-center text-xs text-muted-foreground">
        {usesEnglishCopy(locale)
          ? `${total} listed · verification reflects actual SolHub checks`
          : `共 ${total} 个 · 核验状态以 SolHub 实际核验为准`}
      </p>
    </div>
  );
}

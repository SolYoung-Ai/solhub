/**
 * 发现页的产品墙（首页）
 * =====================
 *
 * 首页原来是「构建期取前 3 个 + 一个『查看全部产品』按钮」，用户点进来才发现后面还有
 * 一整页。改成直接在首页铺满全部产品：三列、按点击量排行，翻到底就是全部。
 *
 * 为什么放客户端而不是构建期 SSR：
 * 排序口径里有「点击量」，那是运行时数据（/stats/clicks），构建时拿不到。构建期渲染
 * 出来的顺序会一直冻在上次构建那一刻，和产品页上写的「按点击量排名」对不上。
 *
 * 降级：JS 未启用或接口失败时，用构建期传入的 initialList（已按核验+精选+时间排好）
 * 渲染同样的卡片，只是少了点击量这一层——列表不会空着。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { fetchClicks, recordClick, type ClickMap } from "@/lib/clicks";
import { rankProducts } from "@/lib/ranking";
import { p } from "@/lib/paths";
import { productCategoryName } from "@/data/product-categories";
import { productCategoryNameLocalized } from "@/i18n/data";
import type { Product } from "@/data/types";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

const PAGE = 24;

function shortDesc(x: Product, en: boolean): string {
  return (en ? x.shortDescriptionEn || x.shortDescription : x.shortDescription) || "";
}

function Card({ product, rank, locale, en }: { product: Product; rank: number; locale: Locale; en: boolean }) {
  const href = p(`/products/${product.slug}/`, locale);
  const desc = shortDesc(product, en);
  return (
    <a
      href={href}
      onClick={() => recordClick(product.slug)}
      className="card group relative flex h-full flex-col p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
    >
      <div className="flex items-start gap-3">
        {product.icon ? (
          <img
            src={product.icon}
            alt=""
            loading="lazy"
            className="h-11 w-11 shrink-0 rounded-[10px] border border-border bg-card object-cover"
          />
        ) : (
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary font-display text-[15px] font-bold text-foreground/70">
            {product.name.trim().slice(0, 2).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1 pr-7">
          <h3 className="font-display line-clamp-2 text-[15px] font-bold leading-snug text-foreground transition-colors group-hover:text-accent">
            {product.name}
          </h3>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {/* 原来写死「产品」，每张卡副标题都一样、等于没信息；改成真实分类名 */}
            {productCategoryNameLocalized(product.category, productCategoryName(product.category), locale)}
          </p>
        </div>
        <span className="font-display absolute right-4 top-4 flex h-6 w-6 items-center justify-center rounded-[6px] bg-secondary text-[11px] font-bold text-muted-foreground">
          {rank}
        </span>
      </div>

      {desc && (
        <p className="mt-3 line-clamp-2 flex-1 text-[13px] leading-6 text-foreground/75">{desc}</p>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 pt-1">
        <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
          ✓ {en ? "Verified" : "已核验"}
        </span>
        <span className="text-[11px] text-muted-foreground">{product.publishedAt?.slice(0, 10)}</span>
      </div>
    </a>
  );
}

export default function ProductWall({
  initialList,
  locale = "zh",
}: {
  initialList: Product[];
  locale?: Locale;
}) {
  const en = usesEnglishCopy(locale);
  const [clicks, setClicks] = useState<ClickMap>({});
  const [ready, setReady] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    fetchClicks()
      .then((m) => {
        if (alive.current) setClicks(m);
      })
      .catch(() => {
        /* 统计失败就按无点击量排序，不阻断列表 */
      })
      .finally(() => {
        if (alive.current) setReady(true);
      });
    return () => {
      alive.current = false;
    };
  }, []);

  /* 点击量到手后重排：核验优先 → 点击量 → 精选顺序 → 时间，规则与产品页同一份 */
  const ranked = useMemo(() => rankProducts(initialList, clicks), [initialList, clicks]);
  const list = ranked.slice(0, shown);
  const hasMore = shown < ranked.length;

  return (
    <div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((product, i) => (
          <div key={product.slug} className="relative">
            <Card product={product} rank={i + 1} locale={locale} en={en} />
          </div>
        ))}
      </div>

      {hasMore && (
        <div className="mt-6 text-center">
          <button
            type="button"
            onClick={() => setShown((n) => n + PAGE)}
            className="btn btn-outline !h-10 gap-1.5 px-6 text-[13px]"
          >
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
            {en
              ? `Show more · ${ranked.length - shown} left`
              : `加载更多 · 还有 ${ranked.length - shown} 个`}
          </button>
        </div>
      )}

      {/* 首屏还没拿到点击量时，底部给一行轻提示，避免「顺序会跳」被当成 bug */}
      {!ready && (
        <p className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          {en ? "Loading click counts…" : "正在读取点击量…"}
        </p>
      )}
    </div>
  );
}

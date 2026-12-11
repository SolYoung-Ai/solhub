/**
 * 发现页的产品墙（首页）
 * =====================
 *
 * 首页直接铺满全部产品，三列、按收录时间从新到旧，翻到底就是全部。
 *
 * 排序在构建期就定好（见 index.astro 的 initialList），不在客户端重排：
 * 时间是静态数据，谁先谁后每次都一样，没必要等服务端统计回来再跳一次顺序。
 * 客户端只负责「加载更多」的分页，点击统计照旧上报。
 */

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { recordClick } from "@/lib/clicks";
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
  const [shown, setShown] = useState(PAGE);

  /* 兜底再排一次：万一上游传进来的顺序变了，这里仍按收录时间从新到旧。
     没有 publishedAt 的排到最后，保持相对位置（sort 稳定）。 */
  const sorted = useMemo(
    () =>
      [...initialList].sort((a, b) => {
        const da = (a.publishedAt || "").slice(0, 10);
        const db = (b.publishedAt || "").slice(0, 10);
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        return db.localeCompare(da);
      }),
    [initialList],
  );

  const list = sorted.slice(0, shown);
  const hasMore = shown < sorted.length;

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
            {en ? `Show more · ${sorted.length - shown} left` : `加载更多 · 还有 ${sorted.length - shown} 个`}
          </button>
        </div>
      )}
    </div>
  );
}

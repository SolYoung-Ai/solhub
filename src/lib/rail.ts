/**
 * 右栏侧栏数据（构建期计算，作为 props 传给 AdRail）。
 *
 * 为什么不在 AdRail 里直接 import products：
 * AdRail 是客户端 island，`products` 有 180+ 条含长描述，打包进去会给
 * 世界 / 活动 / 开发者这几个页面凭空加一份几十 KB 的 JS。这里在 Astro
 * frontmatter 里算好，序列化成 3 条 + 6 个分类的小数组传下去。
 */
import type { Locale } from "@/i18n";
import { products } from "@/data/products";
import { productCategories, productCategoryName } from "@/data/product-categories";
import { productCategoryNameLocalized } from "@/i18n/data";
import { p } from "@/lib/paths";

export interface RailPick {
  slug: string;
  name: string;
  icon: string;
  category: string;
  href: string;
}

export interface RailCat {
  label: string;
  count: number;
  href: string;
}

export function railSidebar(locale: Locale): { picks: RailPick[]; cats: RailCat[] } {
  /* 新收录：只按发布时间倒序，不掺点击量 —— 侧栏这张卡说的是「最近有什么新东西」，
     按热度排会永远是那几个老面孔，和右栏的小字对不上。
     但在「最新」里优先挑有图标的：没有图标会退化成首字母方块，
     一栏三个灰方块很难看，宁可往前挪几天。 */
  const byNew = [...products].sort((a, b) =>
    String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")),
  );
  const picksRaw = [
    ...byNew.filter((x) => x.icon),
    ...byNew.filter((x) => !x.icon),
  ].slice(0, 3);

  const picks: RailPick[] = picksRaw.map((x) => ({
      slug: x.slug,
      name: x.name,
      icon: x.icon || "",
      category: productCategoryNameLocalized(x.category, productCategoryName(x.category), locale),
      href: p(`/products/${x.slug}/`, locale),
    }));

  const cats: RailCat[] = productCategories
    .map((c) => ({
      label: productCategoryNameLocalized(c.slug, c.name, locale),
      slug: c.slug,
      count: products.filter((x) => x.category === c.slug).length,
    }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map((c) => ({
      label: c.label,
      count: c.count,
      href: `${p("/launches/", locale)}?q=${encodeURIComponent(c.label)}`,
    }));

  return { picks, cats };
}

import { useEffect, useState } from "react";
import { Rss } from "lucide-react";
import { fetchUpdates, formatUpdateTime, type ProductUpdate } from "@/lib/updates";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 产品详情页的「最近更新」区块。
 *
 * 更新是运行时 KV 数据，不在静态构建里，所以挂载后按 slug 拉最近 3 条；
 * 没有更新时整块不渲染，不占位。删除与管理入口在「个人中心 → 我的产品」。
 */
export default function ProductUpdates({ slug, locale = "zh" }: { slug: string; locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [items, setItems] = useState<ProductUpdate[]>([]);

  useEffect(() => {
    let alive = true;
    void fetchUpdates({ slug, limit: 3 })
      .then((page) => {
        if (alive) setItems(page.items);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug]);

  if (!items.length) return null;

  return (
    <section className="mt-8">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
        <Rss className="h-4 w-4 text-accent" aria-hidden="true" />
        {en ? "Recent updates" : "最近更新"}
      </h2>
      <ul className="mt-3 space-y-2.5">
        {items.map((u) => (
          <li key={u.id} className="rounded-[12px] border border-border bg-card px-4 py-3">
            <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground/85">{u.text}</p>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {en ? "Published " : "发布于 "}
              {formatUpdateTime(u.createdAt, en)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

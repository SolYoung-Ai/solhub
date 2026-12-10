/**
 * 产品更新流（世界 · 更新）
 * =================
 *
 * 只有产品作者能发，一条 200 字以内，挂在产品上。这里只读公开列表。
 * 列表按时间倒序，一次 20 条，点「加载更多」翻页；不做自动轮询 ——
 * 更新是低频内容，挂着页面反复请求只会白烧额度。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ExternalLink, Loader2, RefreshCw, Rss, Send, Trash2 } from "lucide-react";
import { p } from "@/lib/paths";
import { fetchMeState } from "@/lib/auth";
import { deleteUpdate, fetchUpdates, type ProductUpdate } from "@/lib/updates";
import type { Locale } from "@/i18n";

const PAGE = 20;

function timeAgo(iso: string, en: boolean): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = Date.now() - t;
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

function ProductIcon({ icon, name }: { icon?: string; name: string }) {
  const [broken, setBroken] = useState(false);
  if (icon && !broken) {
    return (
      <img
        src={icon}
        alt=""
        width={36}
        height={36}
        loading="lazy"
        onError={() => setBroken(true)}
        className="h-9 w-9 shrink-0 rounded-[10px] border border-border bg-secondary object-cover"
      />
    );
  }
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary text-[13px] font-bold text-muted-foreground">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export default function UpdatesFeed({ locale = "zh" }: { locale?: Locale }) {
  const en = locale === "en";
  const [items, setItems] = useState<ProductUpdate[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [me, setMe] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const page = await fetchUpdates({ limit: PAGE, offset: 0 });
      if (!alive.current) return;
      setItems(page.items);
      setTotal(page.total);
      setHasMore(page.hasMore);
    } catch {
      if (alive.current) setFailed(true);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void load();
    /* 只在已登录时问一次「我是谁」，用来给自己的更新显示删除按钮 */
    void fetchMeState()
      .then(({ user }) => {
        /* 只拿公开标识做比对：接口返的 loginId 是 handle，我的也得用同一口径 */
        if (alive.current) setMe(user?.handle || (user?.login || "").split("@")[0] || null);
      })
      .catch(() => {});
    return () => {
      alive.current = false;
    };
  }, [load]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const page = await fetchUpdates({ limit: PAGE, offset: items.length });
      setItems((prev) => [...prev, ...page.items]);
      setTotal(page.total);
      setHasMore(page.hasMore);
    } catch {
      /* 追加失败就保持现状，用户可再点一次 */
    } finally {
      setLoadingMore(false);
    }
  };

  const remove = async (id: string) => {
    setDeleting(id);
    try {
      await deleteUpdate(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      setTotal((n) => Math.max(0, n - 1));
    } catch {
      /* 失败时列表不变，用户可以重试 */
    } finally {
      setDeleting(null);
    }
  };

  if (loading) {
    return (
      <div className="grid gap-4" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="card animate-pulse p-4">
            <div className="flex gap-3">
              <div className="h-9 w-9 shrink-0 rounded-[10px] bg-secondary" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-28 rounded bg-secondary" />
                <div className="h-3 w-3/4 rounded bg-secondary" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (failed) {
    return (
      <div className="rounded-[14px] border border-dashed border-border bg-secondary/30 py-14 text-center">
        <p className="text-sm text-muted-foreground">
          {en ? "Couldn't load updates — the network looks unstable." : "更新没读出来，当前网络不太稳定。"}
        </p>
        <button type="button" onClick={() => void load()} className="btn btn-outline mt-4 !h-9 px-4 text-xs">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  return (
    /* 外层已经是「内容 + 广告栏」两栏，这里再分一次栏，1280 以下就会三栏挤成一坨。
       所以右栏只在 2xl（≥1536）才出现，那时内容区足够宽。 */
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_264px]">
      {/* ---------- 左：更新流 ---------- */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="min-w-0 text-[13px] text-muted-foreground">
            {total > 0
              ? en
                ? `${total} ${total === 1 ? "update" : "updates"} from product authors`
                : `${total} 条更新，全部来自产品作者`
              : en
                ? "No updates yet"
                : "还没有更新"}
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="btn btn-outline !h-8 gap-1.5 px-3 text-xs"
              title={en ? "Refresh" : "刷新"}
            >
              <RefreshCw className="h-3 w-3" /> {en ? "Refresh" : "刷新"}
            </button>
            <a href={p("/my-products/", locale)} className="btn btn-accent !h-8 gap-1.5 px-3 text-xs">
              <Send className="h-3 w-3" /> {en ? "Post an update" : "发更新"}
            </a>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="mt-5 rounded-[14px] border border-dashed border-border bg-secondary/30 px-6 py-12 text-center">
            <Rss className="mx-auto h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-foreground/80">
              {en ? "Nothing here yet" : "这里还是空的"}
            </p>
            <p className="mx-auto mt-1.5 max-w-sm text-[13px] leading-6 text-muted-foreground">
              {en
                ? "Product authors can post a short update (up to 200 characters) from My products — new versions, new features, limited-time free access."
                : "产品作者可以在「我的产品」里为自己的产品发一条 200 字以内的更新：新版本、新功能、限时免费。"}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <a href={p("/my-products/", locale)} className="btn btn-accent !h-9 gap-1.5 px-4 text-xs">
                <Send className="h-3 w-3" /> {en ? "Post an update" : "去发一条更新"}
              </a>
              <a href={p("/submit/", locale)} className="btn btn-outline !h-9 px-4 text-xs">
                {en ? "Submit a product first" : "先提交一个产品"}
              </a>
            </div>
          </div>
        ) : (
          <ul className="mt-4 grid gap-3">
            {items.map((item) => (
              <li key={item.id} className="card group p-4">
                <div className="flex items-start gap-3">
                  <ProductIcon icon={item.icon} name={item.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <a
                        href={p(`/products/${item.slug}/`, locale)}
                        className="text-sm font-bold text-foreground transition-colors hover:text-accent"
                      >
                        {item.name}
                      </a>
                      <span className="text-[11px] text-muted-foreground">{timeAgo(item.createdAt, en)}</span>
                      {me && me === item.loginId && (
                        <button
                          type="button"
                          onClick={() => void remove(item.id)}
                          disabled={deleting === item.id}
                          className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-destructive"
                          title={en ? "Delete this update" : "删除这条更新"}
                        >
                          {deleting === item.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>
                    <p className="mt-1.5 break-words text-[13px] leading-6 text-foreground/90">{item.text}</p>
                    {/* 底部一条：作者 + 去产品页 / 去官网。原来只有一行灰字署名，
                        信息到此就断了，用户没有下一步可走。 */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="text-[11px] text-muted-foreground">
                        {item.developerName || item.loginId}
                      </span>
                      <a
                        href={p(`/products/${item.slug}/`, locale)}
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-accent"
                      >
                        {en ? "View product" : "查看产品"}
                        <ArrowRight className="h-2.5 w-2.5" />
                      </a>
                      {item.websiteUrl && (
                        <a
                          href={item.websiteUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-accent"
                        >
                          {en ? "Website" : "官网"}
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {hasMore && (
          <div className="mt-5 text-center">
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={loadingMore}
              className="btn btn-outline !h-9 gap-1.5 px-5 text-xs"
            >
              {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
              {en ? "Load more" : "加载更多"}
            </button>
          </div>
        )}

        {/* 「怎么发一条」：2xl 以下没有右栏，这段是唯一说明入口，必须留在正文里 */}
        <section className="mt-4 rounded-[14px] border border-border bg-card px-4 py-3.5 2xl:hidden">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="text-[13px] font-semibold text-foreground">{en ? "Post an update" : "怎么发一条更新"}</h2>
            <span className="text-[11px] text-muted-foreground">
              {en
                ? "Open My products → pick a product → tap Update"
                : "打开「我的产品」→ 选一个产品 → 点「发更新」"}
            </span>
            <a
              href={p("/my-products/", locale)}
              className="ml-auto inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-accent hover:underline"
            >
              {en ? "Go" : "去发"}
              <ArrowRight className="h-3 w-3" />
            </a>
          </div>
        </section>

        {/* 「怎么发一条」：2xl 以下没有右栏，这段是唯一说明入口，必须留在正文里 */}
        <section className="mt-4 rounded-[14px] border border-border bg-card px-4 py-3.5 2xl:hidden">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="text-[13px] font-semibold text-foreground">{en ? "Post an update" : "怎么发一条更新"}</h2>
            <span className="text-[11px] text-muted-foreground">
              {en
                ? "Open My products → pick a product → tap Update"
                : "打开「我的产品」→ 选一个产品 → 点「发更新」"}
            </span>
            <a
              href={p("/my-products/", locale)}
              className="ml-auto inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-accent hover:underline"
            >
              {en ? "Go" : "去发"}
              <ArrowRight className="h-3 w-3" />
            </a>
          </div>
        </section>

        {/* 更新少的时候，底部补一段「这里是什么」——否则整页只剩一张卡，看不出这是条流 */}
        {items.length > 0 && items.length < 3 && (
          <div className="mt-4 rounded-[14px] border border-dashed border-border bg-secondary/25 px-5 py-5">
            <p className="text-[13px] font-medium text-foreground/80">
              {en ? "Updates are still sparse" : "更新还不算多"}
            </p>
            <p className="mt-1 text-[12px] leading-6 text-muted-foreground">
              {en
                ? "Authors post when they ship something: a new version, a new feature, a limited free window. A product you own can post from My products."
                : "作者发布新版本、新功能、限时免费时会在这里说一句。你名下的产品可以在「我的产品」里发。"}
            </p>
            <a
              href={p("/launches/", locale)}
              className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline"
            >
              {en ? "Browse all products" : "先去看看全部产品"}
              <ArrowRight className="h-3 w-3" />
            </a>
          </div>
        )}
      </div>

      {/* ---------- 右：说明与入口 ---------- */}
      {/* 只在 lg 以上出现；窄屏时右侧内容会让首屏变长，反而挡住更新本身 */}
      <aside className="hidden 2xl:block">
        <div className="sticky top-4 space-y-3">
          <section className="card p-4">
            <h2 className="text-[13px] font-semibold text-foreground">
              {en ? "What's this feed" : "这条流是什么"}
            </h2>
            <p className="mt-1.5 text-[12px] leading-6 text-muted-foreground">
              {en
                ? "Short posts from product authors, tied to a specific product. New versions, new features, limited free access."
                : "产品作者发的短消息，每条都挂在某个产品上：新版本、新功能、限时免费。"}
            </p>
            <ul className="mt-3 space-y-2 text-[12px] leading-6 text-muted-foreground">
              <li className="flex gap-2">
                <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                {en ? "Up to 200 characters, no links" : "200 字以内，不允许带链接"}
              </li>
              <li className="flex gap-2">
                <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                {en ? "5 per day, 10 min between posts on the same product" : "每天 5 条，同一产品间隔 10 分钟"}
              </li>
              <li className="flex gap-2">
                <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                {en ? "Only the product's author can post" : "只有产品作者本人能发"}
              </li>
            </ul>
          </section>

          <section className="card p-4">
            <h2 className="text-[13px] font-semibold text-foreground">
              {en ? "Post one" : "发一条"}
            </h2>
            <ol className="mt-2 space-y-2.5">
              {[
                en ? "Open My products" : "打开「我的产品」",
                en ? "Pick a product, tap Update" : "选一个产品，点「发更新」",
                en ? "Say what shipped in one or two lines" : "一两句说清楚这次更新了什么",
              ].map((step, i) => (
                <li key={i} className="flex gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] bg-secondary text-[11px] font-semibold text-foreground/60">
                    {i + 1}
                  </span>
                  <span className="text-[12px] leading-5 text-muted-foreground">{step}</span>
                </li>
              ))}
            </ol>
            <a
              href={p("/my-products/", locale)}
              className="btn btn-accent mt-3.5 !h-8 w-full gap-1.5 px-3 text-xs"
            >
              <Send className="h-3 w-3" /> {en ? "Go to My products" : "去我的产品"}
            </a>
          </section>

          <section className="card p-4">
            <h2 className="text-[13px] font-semibold text-foreground">
              {en ? "Elsewhere" : "也看看"}
            </h2>
            <div className="mt-2 space-y-1">
              {[
                { href: p("/launches/", locale), zh: "全部产品", enT: "All products" },
                { href: p("/developers/", locale), zh: "开发者名录", enT: "Developer directory" },
                { href: p("/events/", locale), zh: "活动与招募", enT: "Events" },
              ].map((l) => (
                <a
                  key={l.href}
                  href={l.href}
                  className="flex items-center justify-between rounded-[10px] px-2 py-1.5 text-[12px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
                >
                  {en ? l.enT : l.zh}
                  <ArrowRight className="h-3 w-3 opacity-40" />
                </a>
              ))}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}

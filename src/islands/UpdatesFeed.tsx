/**
 * 产品更新流（世界 · 更新）
 * =================
 *
 * 只有产品作者能发，一条 200 字以内，挂在产品上。这里只读公开列表。
 * 列表按时间倒序，一次 20 条，点「加载更多」翻页；不做自动轮询 ——
 * 更新是低频内容，挂着页面反复请求只会白烧额度。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, Rss, Send, Trash2 } from "lucide-react";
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
    <div>
      {/* 英文「1 update from product authors」比中文长一截，和两个按钮挤在一行
          会把「Post an update」顶出屏幕；允许换行后按钮整体靠右。 */}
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
        <div className="mt-5 rounded-[14px] border border-dashed border-border bg-secondary/30 px-6 py-14 text-center">
          <Rss className="mx-auto h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground/80">
            {en ? "Nothing here yet" : "这里还是空的"}
          </p>
          <p className="mx-auto mt-1.5 max-w-sm text-[13px] leading-6 text-muted-foreground">
            {en
              ? "Product authors can post a short update (up to 200 characters) from My products — new versions, new features, limited-time free access."
              : "产品作者可以在「我的产品」里为自己的产品发一条 200 字以内的更新：新版本、新功能、限时免费。"}
          </p>
          <a href={p("/submit/", locale)} className="btn btn-outline mt-5 !h-9 px-4 text-xs">
            {en ? "Submit a product first" : "先提交一个产品"}
          </a>
        </div>
      ) : (
        <ul className="mt-5 grid gap-3">
          {items.map((item) => (
            <li key={item.id} className="card p-4">
              <div className="flex items-start gap-3">
                <ProductIcon icon={item.icon} name={item.name} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <a
                      href={p(`/products/${item.slug}/`, locale)}
                      className="text-sm font-bold text-foreground hover:text-accent"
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
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    {item.developerName || item.loginId}
                  </p>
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
    </div>
  );
}

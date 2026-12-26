import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  Megaphone,
  PackagePlus,
  Pencil,
  Rss,
  Trash2,
  UploadCloud,
  WifiOff,
} from "lucide-react";
import { Component } from "react";
import CategoryBar from "@/components/CategoryBar";
import { productCategories } from "@/data/product-categories";
import { productCategoryNameLocalized } from "@/i18n/data";
import { p } from "@/lib/paths";
import { request } from "@/lib/net";
import { deleteUpdate, fetchUpdates, formatUpdateTime, publishUpdate, type ProductUpdate } from "@/lib/updates";
import { base } from "@/lib/api-base";
import { fetchMeState, type AuthUser } from "@/lib/auth";
import { ensureHttps } from "@/lib/utils";
import { shrinkImage } from "@/lib/image";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

interface CommunityProduct {
  slug: string;
  name: string;
  shortDescription?: string;
  description?: string;
  websiteUrl?: string;
  category?: string;
  tags?: string[];
  /** 图标地址：本站 /icon/<id> 或外部图片链接 */
  icon?: string;
  verificationStatus?: string;
  /** 隐藏后不在创作者主页 / 公开目录展示，但本人仍可管理 */
  hidden?: boolean;
  /** 来自官方目录的认领项：只能隐藏，不可改/删 */
  claimed?: boolean;
}

class PanelErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  render() {
    if (this.state.err) {
      return (
        <div className="py-20 text-center">
          <p className="text-sm font-bold text-foreground">页面出错了</p>
          <p className="mt-2 text-xs text-muted-foreground">{this.state.err.message || "未知错误"}</p>
          <button type="button" onClick={() => window.location.reload()} className="btn btn-outline mt-4">
            刷新页面重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function MyProductsWithBoundary({ locale = "zh" }: { locale?: Locale }) {
  return (
    <PanelErrorBoundary>
      <MyProducts locale={locale} />
    </PanelErrorBoundary>
  );
}

function MyProducts({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [products, setProducts] = useState<CommunityProduct[]>([]);
  const [filter, setFilter] = useState<"all" | "visible" | "hidden">("all");

  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", shortDescription: "", description: "", websiteUrl: "", category: "", tags: "", iconUrl: "" });
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /* 发一条产品更新：挂在产品上，200 字以内，不放链接；发布后展示在产品详情页和开发者主页 */
  const [updateSlug, setUpdateSlug] = useState<string | null>(null);
  const [updateText, setUpdateText] = useState("");
  const [updateBusy, setUpdateBusy] = useState(false);
  const [myUpdates, setMyUpdates] = useState<ProductUpdate[]>([]);
  const [expandedUpdates, setExpandedUpdates] = useState<string[]>([]);
  const [deletingUpdate, setDeletingUpdate] = useState<string | null>(null);

  const loadUpdates = useCallback(async (who: string) => {
    try {
      const page = await fetchUpdates({ login: who, limit: 60 });
      setMyUpdates(page.items);
    } catch { /* 更新列表拉取失败不影响产品管理 */ }
  }, []);

  const loadProducts = useCallback(async () => {
    try {
      const res = await request(`${base()}/my-products`, { cache: "no-store" }, { retries: 1 });
      if (res.ok) {
        const data = await res.json();
        setProducts(Array.isArray(data?.products) ? data.products : []);
      }
    } catch { /* 产品区显示空态 */ }
  }, []);

  const load = useCallback(async () => {
    try {
      const { user: me, failed, stale } = await fetchMeState();
      setStale(stale);
      if (failed && !me) {
        setLoadFailed(true);
        setUser(null);
        return;
      }
      setLoadFailed(false);
      setUser(me);
      if (!me) return;
      const who = me.handle || me.login;
      await Promise.all([loadProducts(), who ? loadUpdates(who) : Promise.resolve()]);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [loadProducts, loadUpdates]);

  useEffect(() => { void load(); }, [load]);

  const startEdit = (prod: CommunityProduct) => {
    setEditingSlug(prod.slug);
    setActionError(null);
    setNotice(null);
    setEditForm({
      name: prod.name || "",
      shortDescription: prod.shortDescription || "",
      description: prod.description || "",
      websiteUrl: prod.websiteUrl || "",
      category: prod.category || "",
      tags: (prod.tags || []).join(", "),
      iconUrl: prod.icon || "",
    });
  };

  /** 统一走 PUT /my-products/:slug；PATCH 语义由 body 里的 hidden 决定。 */
  const mutate = async (slug: string, body: Record<string, unknown>, okText: string) => {
    setBusySlug(slug);
    setActionError(null);
    setNotice(null);
    try {
      const res = await request(`${base()}/my-products/${encodeURIComponent(slug)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || `操作失败（${res.status}）`);
        return false;
      }
      setProducts((prev) => prev.map((x) => (x.slug === slug ? { ...x, ...body } : x)));
      setNotice(okText);
      return true;
    } catch {
      setActionError(en ? "Network error. Please retry." : "网络错误，请稍后重试。");
      return false;
    } finally {
      setBusySlug(null);
    }
  };

  /** 本地选图先换成本站 /icon/<id> 短链接；上传失败就把 data URL 交给后端兜底转存 */
  const resolveIconUrl = async (raw: string): Promise<string> => {
    if (!raw || !raw.startsWith("data:")) return raw;
    try {
      const res = await request(`${base()}/icon`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl: raw }),
      }, { retries: 0 });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) return String(data.url);
    } catch {
      /* 网络失败：走后端兜底 */
    }
    return raw;
  };

  const saveProduct = async (slug: string) => {
    setBusySlug(slug);
    const iconUrl = await resolveIconUrl(editForm.iconUrl.trim());
    const ok = await mutate(slug, {
      name: editForm.name.trim(),
      shortDescription: editForm.shortDescription.trim(),
      description: editForm.description.trim(),
      websiteUrl: editForm.websiteUrl.trim(),
      ...(editForm.category ? { category: editForm.category } : {}),
      tags: editForm.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
      iconUrl,
    }, en ? "Product updated." : "产品已更新。");
    if (ok) setEditingSlug(null);
  };

  const toggleHidden = (prod: CommunityProduct) => {
    const next = !prod.hidden;
    if (!confirm(en
      ? (next ? "Hide this product from your public profile and the catalog?" : "Show this product again?")
      : (next ? "隐藏后该产品不再出现在你的公开主页和产品目录，确定隐藏？" : "重新公开这个产品？"))) return;
    void mutate(prod.slug, { hidden: next }, next
      ? (en ? "Product hidden." : "产品已隐藏。")
      : (en ? "Product is public again." : "产品已重新公开。"));
  };

  const submitUpdate = async (slug: string) => {
    setUpdateBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const created = await publishUpdate(slug, updateText.trim());
      if (created) setMyUpdates((prev) => [created, ...prev]);
      setNotice(en
        ? "Update published — shown on the product page and your developer profile."
        : "更新已发布：已展示在产品详情页与开发者主页。");
      setUpdateSlug(null);
      setUpdateText("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : (en ? "Failed to publish." : "发布失败，稍后再试。"));
    } finally {
      setUpdateBusy(false);
    }
  };

  const removeUpdate = async (id: string) => {
    if (!confirm(en ? "Delete this update? This cannot be undone." : "确定删除这条更新？删除后不可恢复。")) return;
    setDeletingUpdate(id);
    setActionError(null);
    setNotice(null);
    try {
      await deleteUpdate(id);
      setMyUpdates((prev) => prev.filter((u) => u.id !== id));
      setNotice(en ? "Update deleted." : "更新已删除。");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : (en ? "Delete failed." : "删除失败，请稍后重试。"));
    } finally {
      setDeletingUpdate(null);
    }
  };

  const deleteProduct = async (slug: string, claimed = false) => {
    if (
      !confirm(
        claimed
          ? en
            ? "Remove this product from your list?"
            : "确定移除这个产品？移除后不再出现在你的产品列表中。"
          : en
            ? "Delete this product? This cannot be undone."
            : "确定删除这个产品？删除后不可恢复。",
      )
    )
      return;
    setBusySlug(slug);
    setActionError(null);
    setNotice(null);
    try {
      const res = await request(`${base()}/my-products/${encodeURIComponent(slug)}`, { method: "DELETE" }, { retries: 0 });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || `删除失败（${res.status}）`);
        return;
      }
      setProducts((prev) => prev.filter((x) => x.slug !== slug));
      setNotice(en ? "Product deleted." : "产品已删除。");
    } catch {
      setActionError(en ? "Network error. Please retry." : "网络错误，请稍后重试。");
    } finally {
      setBusySlug(null);
    }
  };

  const updatesBySlug = useMemo(() => {
    const map: Record<string, ProductUpdate[]> = {};
    for (const u of myUpdates) {
      if (!u?.slug) continue;
      (map[u.slug] ||= []).push(u);
    }
    return map;
  }, [myUpdates]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
        <h1 className="sr-only">{en ? "My products" : "我的产品"}</h1>
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {en ? "Loading…" : "加载中…"}
      </div>
    );
  }

  if (loadFailed && !user) {
    return (
      <div className="py-20 text-center">
        <WifiOff className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
        <p className="mt-4 text-sm text-muted-foreground">
          {en ? "Couldn't reach the auth service — the network link looks unstable." : "连不上认证服务，当前网络链路不太稳定。"}
        </p>
        <button onClick={() => { setLoading(true); setLoadFailed(false); void load(); }} className="btn btn-accent btn-lg mt-6">
          {en ? "Retry" : "重试"}
        </button>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="py-20 text-center">
        <LogIn className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
        <p className="mt-4 text-sm text-muted-foreground">
          {en ? "Log in to manage your products." : "登录后即可管理你提交的产品。"}
        </p>
        <a href={p("/login/?next=" + encodeURIComponent("/my-products/"), locale)} className="btn btn-accent btn-lg mt-6">
          {en ? "Log in / Sign up" : "登录 / 注册"}
        </a>
      </div>
    );
  }

  const visibleCount = products.filter((x) => !x.hidden).length;
  const hiddenCount = products.length - visibleCount;
  const list = products.filter((x) => filter === "all" ? true : filter === "hidden" ? !!x.hidden : !x.hidden);

  return (
    <div className="pb-10">
      <h1 className="font-display text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
        {en ? "My products" : "我的产品"}
      </h1>
      <p className="mt-1 text-[13px] text-muted-foreground">
        {en
          ? "Manage your listings — edit, hide, promote or delete."
          : "在这里管理你名下的产品：修改资料、隐藏、投成赞助卡或删除。"}
      </p>

      {stale && (
        <p className="mt-3 flex items-center gap-1.5 rounded-[10px] bg-secondary px-3 py-2 text-xs text-muted-foreground">
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {en ? "Network is unstable — showing your last known data." : "当前网络不稳定，以下为你上次同步的数据。"}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <CategoryBar
          ariaLabel={en ? "Product status" : "产品状态"}
          value={filter}
          onChange={(v) => setFilter(v as typeof filter)}
          items={[
            { key: "all", label: en ? "All" : "全部", count: products.length },
            { key: "visible", label: en ? "Visible" : "展示中", count: visibleCount },
            { key: "hidden", label: en ? "Hidden" : "已隐藏", count: hiddenCount },
          ]}
        />
        <a href={p("/submit/", locale)} className="btn btn-accent ml-auto gap-1.5 px-4 text-xs">
          <PackagePlus className="h-3.5 w-3.5" /> {en ? "New submission" : "提交新产品"}
        </a>
      </div>

      {actionError && (
        <p className="mt-4 rounded-[10px] bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">{actionError}</p>
      )}
      {notice && (
        <p className="mt-4 flex items-center gap-1.5 rounded-[10px] bg-success/10 px-3 py-2 text-xs text-success" role="status">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />{notice}
        </p>
      )}

      {list.length === 0 ? (
        <div className="mt-6 rounded-[14px] border border-dashed border-border bg-secondary/30 py-14 text-center">
          <PackagePlus className="mx-auto h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground/70">
            {en ? "No products here" : filter === "hidden" ? "没有隐藏的产品" : "暂无产品"}
          </p>
          <a href={p("/submit/", locale)} className="btn btn-accent mt-4">
            {en ? "Submit a product" : "去提交产品"}
          </a>
        </div>
      ) : (
        <ul className="mt-6 grid gap-4">
          {list.map((prod) => {
            const editingThis = editingSlug === prod.slug;
            const busy = busySlug === prod.slug;
            return (
              <li key={prod.slug} className="card p-5">
                {editingThis ? (
                  <div className="space-y-3">
                    <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="input w-full" placeholder={en ? "Name" : "名称"} maxLength={80} />
                    <input value={editForm.websiteUrl} onChange={(e) => setEditForm({ ...editForm, websiteUrl: e.target.value })} className="input w-full font-mono !text-[13px]" placeholder="https://example.com" />
                    <input value={editForm.shortDescription} onChange={(e) => setEditForm({ ...editForm, shortDescription: e.target.value })} className="input w-full" placeholder={en ? "One-line description" : "一句话介绍"} maxLength={200} />
                    <select
                      value={editForm.category}
                      onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                      className="input select w-full"
                      aria-label={en ? "Category" : "分类"}
                    >
                      {!editForm.category && <option value="">{en ? "Category (unchanged)" : "分类（保持不变）"}</option>}
                      {productCategories.map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {productCategoryNameLocalized(c.slug, c.name, locale)}
                        </option>
                      ))}
                    </select>
                    <textarea value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} rows={4} className="input w-full resize-y" placeholder={en ? "Detailed description" : "详细描述"} maxLength={2000} />
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[10px] border border-border bg-card">
                        {editForm.iconUrl ? (
                          <img src={editForm.iconUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <UploadCloud className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        )}
                      </span>
                      <label className="btn btn-outline shrink-0 cursor-pointer btn-sm">
                        {editForm.iconUrl ? (en ? "Replace logo" : "换图标") : en ? "Upload logo" : "上传图标"}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file) return;
                            if (!/^image\//i.test(file.type)) return;
                            void shrinkImage(file).then((url) => setEditForm({ ...editForm, iconUrl: url }));
                          }}
                        />
                      </label>
                      <input
                        value={editForm.iconUrl.startsWith("data:") ? "" : editForm.iconUrl}
                        onChange={(e) => setEditForm({ ...editForm, iconUrl: e.target.value })}
                        className="input h-8 w-full font-mono !text-[12px]"
                        placeholder={en ? "or paste an image URL" : "或粘贴图片链接"}
                      />
                    </div>
                    <input value={editForm.tags} onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })} className="input w-full" placeholder={en ? "Tags, comma-separated" : "标签，逗号分隔"} />
                    <p className="text-[11px] text-muted-foreground">
                      {en ? "If the website URL is changed, it must open correctly before saving." : "修改官网链接时，新链接必须可正常打开才能保存。"}
                    </p>
                    <div className="flex gap-2">
                      <button onClick={() => void saveProduct(prod.slug)} disabled={busy} className="btn btn-accent btn-sm">
                        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                        {en ? "Save" : "保存"}
                      </button>
                      <button onClick={() => setEditingSlug(null)} className="btn btn-outline btn-sm">
                        {en ? "Cancel" : "取消"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={ensureHttps(prod.websiteUrl || "")} target="_blank" rel="noopener noreferrer" className="truncate text-sm font-bold text-foreground hover:text-accent">
                          {prod.name}
                        </a>
                        <span className={`badge shrink-0 ${prod.verificationStatus === "verified" ? "border-success/40 bg-success/10 text-success" : "border-warning/40 bg-warning/10 text-warning"}`}>
                          {prod.verificationStatus === "verified" ? (en ? "Live" : "已上线") : (en ? "Pending" : "待核验")}
                        </span>
                        {prod.hidden && (
                          <span className="badge shrink-0 border-border bg-secondary text-muted-foreground">
                            {en ? "Hidden" : "已隐藏"}
                          </span>
                        )}
                        {prod.claimed && (
                          <span className="badge shrink-0 border-border bg-secondary text-muted-foreground">
                            {en ? "Catalog" : "目录收录"}
                          </span>
                        )}
                      </div>
                      {prod.shortDescription && (
                        <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{prod.shortDescription}</p>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {prod.websiteUrl && (
                          <a href={ensureHttps(prod.websiteUrl)} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-xs">
                            {en ? "Visit" : "访问"} <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {!prod.claimed && (
                          <button onClick={() => startEdit(prod)} className="btn btn-outline btn-xs">
                            <Pencil className="h-3 w-3" /> {en ? "Edit" : "修改"}
                          </button>
                        )}
                        {!prod.claimed && (
                          <button
                            onClick={() => {
                              setUpdateSlug(updateSlug === prod.slug ? null : prod.slug);
                              setUpdateText("");
                              setActionError(null);
                              setNotice(null);
                            }}
                            className="btn btn-outline btn-xs"
                            title={en ? "Post an update to the product page and your developer profile" : "发布一条更新，展示在产品详情页与开发者主页"}
                          >
                            <Rss className="h-3 w-3" /> {en ? "Post update" : "发更新"}
                          </button>
                        )}
                        <button
                          onClick={() => toggleHidden(prod)}
                          disabled={busy}
                          className="btn btn-outline btn-xs"
                          title={prod.hidden ? (en ? "Show again" : "重新公开") : (en ? "Hide from public" : "从公开渠道隐藏")}
                        >
                          {prod.hidden ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                          {prod.hidden ? (en ? "Unhide" : "取消隐藏") : (en ? "Hide" : "隐藏")}
                        </button>
                        {!prod.claimed && (
                          <a
                            href={p(`/sponsor/?slug=${encodeURIComponent(prod.slug)}`, locale)}
                            className="btn btn-outline btn-xs"
                            title={en ? "Feature this product in the site-wide rail" : "投成全站赞助卡（一周）"}
                          >
                            <Megaphone className="h-3 w-3" /> {en ? "Promote" : "投成赞助卡"}
                          </a>
                        )}
                        <button
                          onClick={() => void deleteProduct(prod.slug, !!prod.claimed)}
                          disabled={busy}
                          className="btn btn-outline btn-xs text-destructive hover:bg-destructive/10"
                        >
                          <Trash2 className="h-3 w-3" /> {prod.claimed ? (en ? "Remove" : "移除") : en ? "Delete" : "删除"}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {updateSlug === prod.slug && !editingThis && (
                  <div className="mt-3 rounded-[10px] border border-border bg-secondary/40 p-3">
                    <textarea
                      autoFocus
                      value={updateText}
                      onChange={(e) => setUpdateText(e.target.value)}
                      rows={3}
                      maxLength={200}
                      className="input w-full resize-y !text-[13px]"
                      placeholder={en
                        ? "What changed? New version, new feature, limited-time free access."
                        : "这次更新了什么：新版本、新功能、限时免费。"}
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] tabular-nums text-muted-foreground">{updateText.length}/200</span>
                      <span className="text-[11px] text-muted-foreground">
                        {en
                          ? "No links. Up to 5 per day. Shown on the product page and your developer profile — you can delete anytime."
                          : "不放链接，每天最多 5 条；展示在产品详情页与开发者主页，可随时删除。"}
                      </span>
                      <div className="ml-auto flex gap-2">
                        <button
                          onClick={() => { setUpdateSlug(null); setUpdateText(""); }}
                          className="btn btn-outline btn-sm"
                        >
                          {en ? "Cancel" : "取消"}
                        </button>
                        <button
                          onClick={() => void submitUpdate(prod.slug)}
                          disabled={updateBusy || !updateText.trim()}
                          className="btn btn-accent btn-sm"
                        >
                          {updateBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                          {en ? "Publish" : "发布"}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {!editingThis && (updatesBySlug[prod.slug]?.length ?? 0) > 0 && (
                  <div className="mt-3 rounded-[10px] border border-border bg-secondary/20 p-3">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-foreground/80">
                      <Rss className="h-3.5 w-3.5" aria-hidden="true" />
                      {en ? "Published updates" : "已发更新"}
                      <span className="text-[11px] font-normal tabular-nums text-muted-foreground">
                        {updatesBySlug[prod.slug].length}
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {(expandedUpdates.includes(prod.slug)
                        ? updatesBySlug[prod.slug]
                        : updatesBySlug[prod.slug].slice(0, 3)
                      ).map((u) => (
                        <li key={u.id} className="flex items-start gap-2 rounded-[8px] bg-card px-2.5 py-2">
                          <div className="min-w-0 flex-1">
                            <p className="whitespace-pre-wrap break-words text-[12px] leading-5 text-foreground/85">{u.text}</p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">{formatUpdateTime(u.createdAt, en)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void removeUpdate(u.id)}
                            disabled={deletingUpdate === u.id}
                            className="btn btn-outline btn-xs shrink-0 text-destructive hover:bg-destructive/10"
                            title={en ? "Delete this update" : "删除这条更新"}
                            aria-label={en ? "Delete update" : "删除这条更新"}
                          >
                            {deletingUpdate === u.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                            {en ? "Delete" : "删除"}
                          </button>
                        </li>
                      ))}
                    </ul>
                    {updatesBySlug[prod.slug].length > 3 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedUpdates((prev) =>
                            prev.includes(prod.slug)
                              ? prev.filter((s) => s !== prod.slug)
                              : [...prev, prod.slug],
                          )
                        }
                        className="mt-2 text-[11px] font-medium text-accent hover:underline"
                      >
                        {expandedUpdates.includes(prod.slug)
                          ? (en ? "Show less" : "收起")
                          : (en ? `Show all ${updatesBySlug[prod.slug].length}` : `展开全部 ${updatesBySlug[prod.slug].length} 条`)}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

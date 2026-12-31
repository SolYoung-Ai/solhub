import { Component, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bookmark,
  Camera,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Link as LinkIcon,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  Megaphone,
  MessageCircle,
  PackagePlus,
  Pencil,
  Rss,
  Search,
  Share2,
  Trash2,
  UploadCloud,
  WifiOff,
} from "lucide-react";
import { p } from "@/lib/paths";
import { request } from "@/lib/net";
import { avatarOf, fetchMeState, logout, resizeImageToDataUrl, saveProfile, type AuthUser } from "@/lib/auth";
import { copyText, ensureHttps } from "@/lib/utils";
import { fetchFollowList, fetchProfile, type FollowUser, type PublicProfile } from "@/lib/world";
import GoldBadge from "@/components/GoldBadge";
import Avatar from "@/components/Avatar";
import SearchInput from "@/components/SearchInput";
import CategoryBar from "@/components/CategoryBar";
import ProductBoost from "@/islands/ProductBoost";
import { productCategories } from "@/data/product-categories";
import { productCategoryNameLocalized } from "@/i18n/data";
import { deleteUpdate, fetchUpdates, formatUpdateTime, publishUpdate, type ProductUpdate } from "@/lib/updates";
import { shrinkImage } from "@/lib/image";
import { base } from "@/lib/api-base";
import { COVER_PRESETS, DEFAULT_COVER, coverVars, normalizeCover } from "@/lib/covers";
import { filterFavorites, readFavorites, removeFavorite, subscribeFavorites, type FavItem } from "@/lib/favorites";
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
  developerName?: string;
  verificationStatus?: string;
  publishedAt?: string;
  /** 隐藏后不在创作者主页 / 公开目录展示，但本人仍可管理 */
  hidden?: boolean;
  /** true = 来自官方产品目录的认领项（不可在站内改/删） */
  claimed?: boolean;
}

/* ---------- 错误兜底：任何渲染异常都显示可恢复的提示，而不是空白 ---------- */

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



export default function MySubmissionsWithBoundary({ locale = "zh" }: { locale?: Locale }) {
  return (
    <PanelErrorBoundary>
      <MySubmissions locale={locale} />
    </PanelErrorBoundary>
  );
}

function MySubmissions({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [products, setProducts] = useState<CommunityProduct[]>([]);

  /* 资料编辑。邮箱不参与公开资料：登录邮箱一律仅本人可见，没有「公开」开关 */
  const [editingProfile, setEditingProfile] = useState(false);
  const [pf, setPf] = useState({ displayName: "", bio: "", location: "", website: "", avatar: "", handle: "", contact: "", cover: DEFAULT_COVER });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  /* 一键分享个人主页链接 */
  const [shared, setShared] = useState(false);
  const shareProfile = async () => {
    if (!user) return;
    const handle = user.handle || user.login || "";
    if (!handle) return;
    /* 短链接 /@<handle>：404 页重定向到独立展示页 /u/?h=，无侧栏、可直接对外展示 */
    const url = `${window.location.origin}${p(`/@${encodeURIComponent(handle)}`)}`;
    const ok = await copyText(url);
    if (ok) {
      setShared(true);
      window.setTimeout(() => setShared(false), 1800);
    } else {
      /* 复制失败（如非安全上下文）则退化为让用户手动复制 */
      window.prompt(en ? "Copy this link:" : "复制下面的主页链接：", url);
    }
  };

  /* 产品管理 */
  const [filter, setFilter] = useState<"all" | "visible" | "hidden">("all");
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", shortDescription: "", description: "", websiteUrl: "", category: "", tags: "", iconUrl: "" });
  const [savingSlug, setSavingSlug] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /* 发一条产品更新：挂在产品上，200 字以内，不放链接；发布后展示在产品详情页和开发者主页 */
  const [updateSlug, setUpdateSlug] = useState<string | null>(null);
  const [updateText, setUpdateText] = useState("");
  const [updateBusy, setUpdateBusy] = useState(false);
  const [myUpdates, setMyUpdates] = useState<ProductUpdate[]>([]);
  const [expandedUpdates, setExpandedUpdates] = useState<string[]>([]);
  const [deletingUpdate, setDeletingUpdate] = useState<string | null>(null);

  /* 创作者：我的产品 / 关注 / 粉丝 / 收藏 */
  const [tab, setTab] = useState<"products" | "following" | "followers" | "favorites">("products");
  const [world, setWorld] = useState<PublicProfile | null>(null);
  const [followList, setFollowList] = useState<FollowUser[]>([]);
  const [followLoading, setFollowLoading] = useState(false);

  /* 收藏（本机 localStorage，未登录也能收藏，所以这里不依赖 user） */
  const [favs, setFavs] = useState<FavItem[]>([]);
  const [favQuery, setFavQuery] = useState("");

  const loadProducts = useCallback(async () => {
    try {
      const res = await request(`${base()}/my-products`, { cache: "no-store" }, { retries: 1 });
      if (res.ok) {
        const data = await res.json();
        setProducts(Array.isArray(data?.products) ? data.products : []);
      }
    } catch { /* 忽略，产品区显示空态 */ }
  }, []);

  const loadUpdates = useCallback(async (who: string) => {
    try {
      const page = await fetchUpdates({ login: who, limit: 60 });
      setMyUpdates(page.items);
    } catch { /* 更新列表拉取失败不影响产品管理 */ }
  }, []);

  /* 加载个人主页数据。
     认证服务部署在境外边缘节点，跨境链路抖动会造成偶发超时/丢包，
     这里把「取登录态」与后续请求拆开处理：
       - 登录态取不到（网络失败）→ 置 loadFailed，不能误判成「未登录」；
       - 取到之后，产品 / 帖子 / Issue 三路请求并行发起，
         避免串行叠加把首屏拖到十几秒。 */
  const load = useCallback(async () => {
    try {
      const { user: me, failed, stale } = await fetchMeState();
      setStale(stale);
      if (failed && !me) {
        /* 既没连上、也没有本地缓存 → 无法判断登录态，交给重试入口 */
        setLoadFailed(true);
        setUser(null);
        return;
      }
      setLoadFailed(false);
      setUser(me);
      if (!me) return;
      setPf({
        displayName: me.displayName || "",
        bio: me.bio || "",
        location: me.location || "",
        website: me.website || "",
        avatar: me.avatar || "",
        handle: me.handle || me.login || "",
        contact: me.contact || "",
        cover: normalizeCover(me.cover),
      });
      await Promise.all([
        loadProducts(),
        loadUpdates(me.handle || me.login),
        fetchProfile(me.login)
          .then((prof) => {
            if (prof) {
              setWorld(prof);
              /* 封面存在 profile 里，/me 不返回；用公开资料回填当前选择 */
              const c = prof.user.cover;
              if (c) setPf((v) => ({ ...v, cover: normalizeCover(c) }));
              setUser((u) => (u ? { ...u, cover: normalizeCover(c) } : u));
            }
          })
          .catch(() => { /* 忽略，关注 / 粉丝区显示空态 */ }),
      ]);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [loadProducts, loadUpdates]);

  useEffect(() => {
    void load();
  }, [load]);

  /* 收藏：进页面读一次，之后跟着本地变化同步（详情页点了收藏，切回来就是最新的） */
  useEffect(() => {
    setFavs(readFavorites());
    return subscribeFavorites(setFavs);
  }, []);

  /* 支持 /my-submissions/?tab=favorites 直达收藏标签 */
  useEffect(() => {
    try {
      const t = new URLSearchParams(window.location.search).get("tab");
      if (t === "favorites") setTab(t);
    } catch {
      /* 地址栏解析失败时保持默认标签 */
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    if (tab === "following" || tab === "followers") {
      setFollowLoading(true);
      void fetchFollowList(user.login, tab).then((list) => {
        setFollowList(list);
        setFollowLoading(false);
      });
    }
  }, [tab, user]);

  const pickAvatar = async (file: File | undefined) => {
    if (!file) return;
    setProfileError(null);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setPf((v) => ({ ...v, avatar: dataUrl }));
    } catch {
      setProfileError(en ? "Failed to read image." : "图片读取失败，请换一张试试。");
    }
  };

  const saveProfileEdit = async () => {
    setProfileSaving(true);
    setProfileError(null);
    const payload: Record<string, string | boolean> = {
      displayName: pf.displayName,
      bio: pf.bio,
      location: pf.location,
      website: ensureHttps(pf.website),
      /* 联系方式是显式公开字段，每次保存都同步当前值；登录邮箱不在此列 */
      contact: pf.contact.trim(),
      cover: normalizeCover(pf.cover),
    };
    /* 用户名：仅当改动过才提交，避免空值覆盖 */
    const currentHandle = user?.handle || user?.login || "";
    if (pf.handle.trim() && pf.handle.trim() !== currentHandle) payload.handle = pf.handle.trim();
    /* 只有当用户新选了头像时才提交 avatar 字段 */
    if (pf.avatar !== (user?.avatar || "")) payload.avatar = pf.avatar;
    const result = await saveProfile(payload);
    setProfileSaving(false);
    if (result.ok) {
      setUser((u) => {
        if (!u) return u;
        const next = { ...u, ...(payload as unknown as Partial<AuthUser>) };
        if (typeof payload.handle === "string" && payload.handle) next.login = payload.handle;
        return next;
      });
      setEditingProfile(false);
    } else {
      setProfileError(result.error || "保存失败");
    }
  };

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

  /** 统一走 PUT /my-products/:slug；隐藏状态也通过同一接口更新。 */
  const mutate = async (slug: string, body: Record<string, unknown>, okText: string) => {
    setSavingSlug(slug);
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
      setSavingSlug(null);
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
    setSavingSlug(slug);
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
    setSavingSlug(slug);
    setActionError(null);
    setNotice(null);
    try {
      const res = await request(`${base()}/my-products/${encodeURIComponent(slug)}`, {
        method: "DELETE",
      }, { retries: 0 });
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
      setSavingSlug(null);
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
        <h1 className="sr-only">{en ? "My submissions" : "我的提交"}</h1>
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {en ? "Loading…" : "加载中…"}
      </div>
    );
  }

  /* 网络异常：登录状态未知，别误导成「未登录」 */
  if (loadFailed && !user) {
    return (
      <div className="py-20 text-center">
        <h1 className="sr-only">{en ? "My submissions" : "我的提交"}</h1>
        <WifiOff className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
        <p className="mt-4 text-sm text-muted-foreground">
          {en
            ? "Couldn't reach the auth service — the network link looks unstable."
            : "连不上认证服务，当前网络链路不太稳定。"}
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            onClick={() => { setLoading(true); setLoadFailed(false); void load(); }}
            className="btn btn-accent btn-lg"
          >
            {en ? "Retry" : "重试"}
          </button>
          <a href={p("/login/?next=" + encodeURIComponent("/my-submissions/"), locale)} className="btn btn-outline btn-lg">
            {en ? "Log in / Sign up" : "登录 / 注册"}
          </a>
        </div>
      </div>
    );
  }

  /* 未登录：登录引导 */
  if (!user) {
    return (
      <div className="py-20 text-center">
        <h1 className="sr-only">{en ? "My submissions" : "我的提交"}</h1>
        <LogIn className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
        <p className="mt-4 text-sm text-muted-foreground">
          {en
            ? "Log in with email to view and manage your products."
            : "登录后即可查看和管理你提交的产品。"}
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <a href={p("/login/?next=" + encodeURIComponent("/my-submissions/"), locale)} className="btn btn-accent btn-lg">
            {en ? "Log in / Sign up" : "登录 / 注册"}
          </a>
          <a href={p("/submit/", locale)} className="btn btn-outline btn-lg">
            {en ? "Submit a product" : "先去提交一个产品"}
          </a>
        </div>
        {loadFailed && (
          <p className="mt-4 text-xs text-destructive">
            {en ? "Network error, data may be stale. Try refreshing." : "网络异常，数据可能不完整，可尝试刷新。"}
          </p>
        )}
        <p className="mt-4 text-xs text-muted-foreground">
          {en
            ? "Email + password sign-in. Your session is stored in a secure cookie."
            : "使用邮箱 + 密码登录；会话保存在安全的 Cookie 中。"}
        </p>
      </div>
    );
  }

  const avatar = avatarOf(user);

  return (
    <div className="pb-10">
      {stale && (
        <p className="mb-3 flex items-center gap-1.5 rounded-[10px] bg-secondary px-3 py-2 text-xs text-muted-foreground">
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {en
            ? "Network is unstable right now — showing your last known data."
            : "当前网络不稳定，以下为你上次同步的数据。"}
        </p>
      )}
      {/* ---------- X 风格个人主页头部 ---------- */}
      <div className="overflow-hidden card">
        {/* 封面条：用户从预设里选，深浅色各一套渐变；非编辑态也可直接点开切换 */}
        <div
          className="profile-cover h-28 sm:h-36"
          style={coverVars(normalizeCover(pf.cover))}
          aria-hidden="true"
        />

        {!editingProfile ? (
          <div className="px-5 pb-5 sm:px-7 sm:pb-6">
            <div className="-mt-10 flex items-end justify-between sm:-mt-12">
              <Avatar
                name={pf.displayName || user.displayName || user.login}
                src={avatar}
                className="h-20 w-20 border-4 border-card text-3xl sm:h-24 sm:w-24"
              />
              {/* 窄屏用 flex-wrap + 短文案 + 收窄 padding：三个按钮放不下时换行而不是被裁掉 */}
              <div className="flex flex-wrap justify-end gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => void shareProfile()}
                  title={en ? "Copy your profile link" : "复制你的主页分享链接"}
                  className="btn btn-outline btn-sm sm:px-4"
                >
                  {shared ? <Check className="h-3 w-3" /> : <Share2 className="h-3 w-3" />}
                  <span className="sm:hidden">{shared ? (en ? "Copied" : "已复制") : (en ? "Share" : "分享")}</span>
                  <span className="hidden sm:inline">{shared ? (en ? "Copied" : "已复制") : (en ? "Share" : "分享主页")}</span>
                </button>
                <button onClick={() => { setEditingProfile(true); setProfileError(null); }} className="btn btn-outline btn-sm sm:px-4">
                  <Pencil className="h-3 w-3" />
                  <span className="sm:hidden">{en ? "Edit" : "编辑"}</span>
                  <span className="hidden sm:inline">{en ? "Edit profile" : "编辑资料"}</span>
                </button>
                <button
                  onClick={() => { void logout().then(() => window.location.reload()); }}
                  className="btn btn-outline btn-sm text-muted-foreground hover:text-destructive sm:px-4"
                >
                  <LogOut className="h-3 w-3" />
                  <span className="sm:hidden">{en ? "Log out" : "退出"}</span>
                  <span className="hidden sm:inline">{en ? "Log out" : "退出登录"}</span>
                </button>
              </div>
            </div>

            <div className="mt-3">
              <h1 className="flex flex-wrap items-center gap-1.5 font-display text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
                {user.displayName || (en ? "Anonymous developer" : "匿名开发者")}
                {/* 黄V：与公开主页（/developers/?u=）口径一致，读公开资料里的 verified */}
                {world?.user.verified && <GoldBadge className="h-[18px] w-[18px] shrink-0" />}
              </h1>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                <a
                  href={p(`/developers/?u=${encodeURIComponent(user.handle || user.login)}`, locale)}
                  className="font-medium text-accent hover:underline"
                >
                  @{user.handle || user.login}
                </a>
                {user.email && (
                  <span className="inline-flex flex-wrap items-center gap-x-1 text-[11px] text-muted-foreground/80">
                    {/* 登录邮箱只给本人看：不提供任何公开开关，公开主页也不会出现它 */}
                    · {en ? "sign-in email (only you can see it)" : "登录邮箱（仅自己可见）"}
                    <span>{user.email}</span>
                  </span>
                )}
              </p>
              {user.bio && <p className="mt-2 text-sm leading-6 text-foreground/80">{user.bio}</p>}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {user.location && (
                  <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{user.location}</span>
                )}
                {user.website && (
                  <a href={ensureHttps(user.website)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                    <LinkIcon className="h-3 w-3" />{user.website.replace(/^https?:\/\//, "")}
                  </a>
                )}
                {user.contact && (
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle className="h-3 w-3" />{user.contact}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <PackagePlus className="h-3 w-3" />                  {en ? `${products.length} product${products.length === 1 ? "" : "s"}` : `${products.length} 个产品`}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* 编辑资料 */
          <div className="space-y-4 border-t border-border px-5 py-5 sm:px-7">
            <p className="text-sm font-bold text-foreground">{en ? "Edit profile" : "编辑资料"}</p>
            <div className="flex items-center gap-4">
              <Avatar
                name={pf.displayName || user.displayName || user.login}
                src={pf.avatar}
                className="h-16 w-16 border border-border text-2xl"
              />
              <label className="btn btn-outline cursor-pointer btn-sm gap-1.5">
                <Camera className="h-3.5 w-3.5" />
                {en ? "Change avatar" : "更换头像"}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void pickAvatar(e.target.files?.[0])}
                />
              </label>
              {pf.avatar !== (user.avatar || "") && (
                <button
                  type="button"
                  onClick={() => setPf((v) => ({ ...v, avatar: user.avatar || "" }))}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  {en ? "Reset" : "还原"}
                </button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {en ? "Square image recommended; auto-cropped to 192×192." : "建议用正方形图片，会自动居中裁剪为 192×192。"}
            </p>
            {/* 主页封面：预设渐变/纯色，点选后随资料一起保存。深浅色自动切换。 */}
            <div>
              <span className="label">{en ? "Profile cover" : "主页封面"}</span>
              <div className="mt-2 flex flex-wrap gap-2">
                {COVER_PRESETS.map((c) => {
                  const on = normalizeCover(pf.cover) === c.key;
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => setPf((v) => ({ ...v, cover: c.key }))}
                      title={c.label}
                      aria-label={`${en ? "Cover" : "封面"}：${c.label}`}
                      aria-pressed={on}
                      className={`h-9 w-20 rounded-[10px] border-2 transition-all ${on ? "border-accent ring-2 ring-accent/25" : "border-border hover:border-foreground/30"}`}
                      style={coverVars(c.key)}
                    >
                      <span className="profile-cover block h-full w-full rounded-[10px]" />
                    </button>
                  );
                })}
              </div>
              <span className="mt-1 block text-[11px] text-muted-foreground">
                {en ? "Pick a cover — it also shows on your public profile." : "选一个封面，公开主页也会同步显示；深浅色主题各自适配。"}
              </span>
            </div>
            <label className="block">
              <span className="label">{en ? "Username" : "用户名"}</span>
              <div className="mt-1 flex items-center gap-1">
                <span className="text-sm text-muted-foreground">@</span>
                <input
                  value={pf.handle}
                  onChange={(e) => setPf({ ...pf, handle: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })}
                  className="input w-full"
                  maxLength={20}
                  placeholder="yourname"
                />
              </div>
              <span className="mt-1 block text-[11px] text-muted-foreground">
                {en
                  ? "Your public page: solhub.work/@username. 3–20 chars, letters/digits/underscore; changing it also renames your past posts."
                  : "公开主页地址里的名字：/@用户名。3–20 位字母数字下划线；修改后历史帖子会一起改名。"}
              </span>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <input value={pf.displayName} onChange={(e) => setPf({ ...pf, displayName: e.target.value })} className="input w-full" maxLength={40} placeholder={en ? "Display name" : "昵称"} />
              <input value={pf.location} onChange={(e) => setPf({ ...pf, location: e.target.value })} className="input w-full" maxLength={40} placeholder={en ? "City" : "所在城市"} />
            </div>
            <textarea value={pf.bio} onChange={(e) => setPf({ ...pf, bio: e.target.value })} rows={2} maxLength={200} className="input w-full resize-y" placeholder={en ? "Short bio" : "个人简介"} />
            <input value={pf.website} onChange={(e) => setPf({ ...pf, website: e.target.value })} className="input w-full" placeholder={en ? "Website (https://…)" : "个人网站（https://…）"} />
            <div>
              <input
                value={pf.contact}
                onChange={(e) => setPf({ ...pf, contact: e.target.value })}
                className="input w-full"
                maxLength={200}
                placeholder={en ? "Contact (WeChat / Telegram / another email — optional)" : "联系方式（微信 / Telegram / 备用邮箱，可留空）"}
              />
              <span className="mt-1 block text-[11px] text-muted-foreground">
                {en
                  ? "Shown on your public profile so people can reach you; leave it empty to stay invisible. Your sign-in email is not involved — it is never shown anywhere."
                  : "会显示在你的公开主页上，方便别人联系你；留空即不展示。登录邮箱不在此列——它只用于登录，永不公开。"}
              </span>
            </div>
            {profileError && (
              <p className="rounded-[10px] bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">{profileError}</p>
            )}
            <div className="flex gap-2">
              <button onClick={() => void saveProfileEdit()} disabled={profileSaving} className="btn btn-accent btn-sm">
                {profileSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                {en ? "Save" : "保存"}
              </button>
              <button onClick={() => { setEditingProfile(false); setProfileError(null); }} className="btn btn-outline btn-sm">
                {en ? "Cancel" : "取消"}
              </button>
            </div>
          </div>
        )}

        {/* 公开资料卡（名片）：编辑资料都在这里；登录邮箱不参与公开资料，没有开关。
            账号安全（邮箱安全 / 改密码 / 注销）已独立到 /account/ 页面。 */}
      </div>

      {/* ---------- 内容 Tab：产品 / 关注 / 粉丝 / 收藏 ---------- */}
      <div className="mt-8 flex items-center gap-1 overflow-x-auto border-b border-border">
        {([
          { key: "products", label: en ? "Products" : "产品", count: products.length },
          { key: "following", label: en ? "Following" : "关注", count: world?.followingCount ?? 0 },
          { key: "followers", label: en ? "Followers" : "粉丝", count: world?.followerCount ?? 0 },
          { key: "favorites", label: en ? "Saved" : "收藏", count: favs.length },
        ] as const).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`-mb-px shrink-0 border-b-2 px-4 py-2.5 text-[13px] font-medium transition-colors ${
              tab === t.key ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
            <span className="ml-1 text-[11px] text-muted-foreground">{t.count}</span>
          </button>
        ))}
        <a href={p("/developers/", locale)} className="ml-auto shrink-0 px-2 text-[12px] text-accent hover:underline">
          {en ? "Developers →" : "进入开发者 →"}
        </a>
      </div>

      {actionError && (
        <p className="mt-3 rounded-[10px] bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">{actionError}</p>
      )}
      {notice && (
        <p className="mt-3 flex items-center gap-1.5 rounded-[10px] bg-success/10 px-3 py-2 text-xs text-success" role="status">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />{notice}
        </p>
      )}

      {/* 产品 */}
      {tab === "products" && (() => {
        const visibleCount = products.filter((x) => !x.hidden).length;
        const hiddenCount = products.length - visibleCount;
        const list = products.filter((x) => filter === "all" ? true : filter === "hidden" ? !!x.hidden : !x.hidden);
        return (
          <>
            <div className="mt-5 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-foreground">
                {en ? "My products" : "我的产品"}
              </h2>
              <a href={p("/submit/", locale)} className="btn btn-outline btn-sm">
                <PackagePlus className="h-3 w-3" /> {en ? "New submission" : "提交新产品"}
              </a>
            </div>
            {products.length > 0 && (
              <div className="mt-4">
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
              </div>
            )}
            {products.length === 0 ? (
              <div className="mt-4 rounded-[14px] border border-dashed border-border bg-secondary/30 py-14 text-center">
                <PackagePlus className="mx-auto h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-foreground/70">{en ? "No products yet" : "暂无提交的产品"}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {en
                    ? "Submit your product with an accessible link — it goes live instantly."
                    : "去提交产品吧：官网链接可正常打开即可自动收录上线。"}
                </p>
                <a href={p("/submit/", locale)} className="btn btn-accent mt-4">
                  {en ? "Submit a product" : "去提交产品"}
                </a>
              </div>
            ) : list.length === 0 ? (
              <div className="mt-4 rounded-[14px] border border-dashed border-border bg-secondary/30 py-14 text-center">
                <p className="text-sm font-medium text-foreground/70">
                  {en ? "No products here" : filter === "hidden" ? "没有隐藏的产品" : "暂无产品"}
                </p>
              </div>
            ) : (
              <ul className="mt-4 grid gap-4">
                {list.map((prod) => {
                  const editingThis = editingSlug === prod.slug;
                  const busy = savingSlug === prod.slug;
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
                                  title={en ? "Feature this product in the site-wide rail" : "投放为全站赞助卡（一周）"}
                                >
                                  <Megaphone className="h-3 w-3" /> {en ? "Sponsor" : "赞助投放"}
                                </a>
                              )}
                              <ProductBoost
                                locale={locale}
                                slug={prod.slug}
                                triggerClassName="btn btn-outline btn-xs"
                                triggerLabel={en ? "Boost" : "助推"}
                                iconClassName="h-3 w-3 text-accent"
                              />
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
          </>
        );
      })()}

      {/* 收藏：本地收藏的网站与工具，带站内搜索 */}
      {tab === "favorites" && (() => {
        const list = filterFavorites(favs, favQuery);
        return (
          <div className="mt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-foreground">
                {en ? "Saved" : "我的收藏"}
                <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{favs.length}</span>
              </h2>
              <a href={p("/launches/", locale)} className="btn btn-outline btn-sm">
                <Search className="h-3 w-3" /> {en ? "Discover more" : "去发现更多"}
              </a>
            </div>
            <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
              {en
                ? "Saved in this browser only — clearing site data removes them. Your saved products live here."
                : "收藏只保存在当前浏览器（清缓存会丢）。网站和在线工具都收在这一栏。"}
            </p>

            <SearchInput
              size="sm"
              className="mt-4"
              value={favQuery}
              onValueChange={setFavQuery}
              placeholder={en ? "Search saved items…" : "搜索收藏的名字、简介或分类"}
              ariaLabel={en ? "Search saved items" : "搜索收藏"}
              clearLabel={en ? "Clear search" : "清除搜索"}
            />

            {favs.length === 0 ? (
              <div className="mt-4 rounded-[14px] border border-dashed border-border bg-secondary/30 py-14 text-center">
                <Bookmark className="mx-auto h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-foreground/70">{en ? "Nothing saved yet" : "还没有收藏"}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {en
                    ? "Open any product or tool and hit Save — it shows up here."
                    : "打开任意产品页或工具页，点「收藏」就会出现在这里。"}
                </p>
                <a href={p("/launches/", locale)} className="btn btn-accent mt-4">
                  {en ? "Browse products" : "去逛逛产品"}
                </a>
              </div>
            ) : list.length === 0 ? (
              <p className="mt-6 py-10 text-center text-xs text-muted-foreground">
                {en ? "No saved item matches that keyword." : "没有匹配的收藏，换个关键词试试。"}
              </p>
            ) : (
              <ul className="mt-4 grid gap-3">
                {list.map((f) => (
                  <li key={f.kind + ":" + f.id} className="card flex items-start gap-3 p-4">
                    {f.icon ? (
                      <img
                        src={f.icon}
                        alt=""
                        loading="lazy" decoding="async"
                        className="h-11 w-11 shrink-0 rounded-[10px] border border-border bg-card object-cover"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary text-sm font-bold text-foreground/70">
                        {f.name.slice(0, 1)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={f.href} className="truncate text-sm font-bold text-foreground hover:text-accent">
                          {f.name}
                        </a>
                        <span className="badge shrink-0 border-border bg-secondary/60 text-muted-foreground">
                          {f.kind === "tool" ? (en ? "Tool" : "工具") : en ? "Website" : "网站"}
                        </span>
                        {f.meta && <span className="shrink-0 text-[11px] text-muted-foreground">{f.meta}</span>}
                      </div>
                      {f.desc && <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{f.desc}</p>}
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <a href={f.href} className="btn btn-outline btn-xs">
                          {en ? "Open" : "打开"} <ExternalLink className="h-3 w-3" />
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            removeFavorite(f.kind, f.id);
                            setFavs(readFavorites());
                          }}
                          className="btn btn-outline btn-xs text-destructive hover:bg-destructive/10"
                        >
                          <Trash2 className="h-3 w-3" /> {en ? "Remove" : "取消收藏"}
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })()}

      {/* 关注 / 粉丝 */}
      {(tab === "following" || tab === "followers") && (
        <div className="mt-5">
          <h2 className="font-display text-base font-bold text-foreground">
            {tab === "following" ? (en ? "Following" : "我关注的人") : (en ? "Followers" : "关注我的人")}
          </h2>
          {followLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {en ? "Loading…" : "加载中…"}
            </div>
          ) : followList.length === 0 ? (
            <div className="mt-4 rounded-[14px] border border-dashed border-border bg-secondary/30 py-14 text-center">
              <p className="text-sm font-medium text-foreground/70">
                {tab === "following"
                  ? (en ? "You're not following anyone yet" : "还没有关注任何人")
                  : (en ? "No followers yet" : "还没有粉丝")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {tab === "following"
                  ? (en ? "Find developers in the directory and follow them." : "去「开发者」里找到感兴趣的人，点关注即可。")
                  : (en ? "Submit a product to get discovered." : "提交产品，会有人找到你。")}
              </p>
              <a href={p("/developers/", locale)} className="btn btn-outline mt-4 px-5 text-xs">
                {en ? "Explore developers" : "逛逛开发者"}
              </a>
            </div>
          ) : (
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {followList.map((u) => (
                <li key={u.login} className="flex items-center gap-3 card px-4 py-3">
                  <Avatar
                    name={u.name || u.login}
                    src={u.avatar}
                    className="h-9 w-9 border border-border text-[13px]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-bold text-foreground">{u.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">@{u.login}</p>
                  </div>
                  <a href={p(`/developers/?u=${encodeURIComponent(u.login)}`, locale)} className="btn btn-outline btn-xs shrink-0 text-[11px]">
                    {en ? "View" : "查看"}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

    </div>
  );
}

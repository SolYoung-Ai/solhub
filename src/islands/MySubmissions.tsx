import { Component, useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AppWindow,
  Bookmark,
  Camera,
  Check,
  ExternalLink,
  Link as LinkIcon,
  Loader2,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  PackagePlus,
  Pencil,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  User,
  WifiOff,
} from "lucide-react";
import { p } from "@/lib/paths";
import { request } from "@/lib/net";
import { avatarOf, fetchMeState, logout, resizeImageToDataUrl, saveProfile, type AuthUser } from "@/lib/auth";
import { copyText, ensureHttps } from "@/lib/utils";
import { fetchFollowList, fetchProfile, type FollowUser, type PublicProfile } from "@/lib/world";
import GoldBadge from "@/components/GoldBadge";
import { base } from "@/lib/api-base";
import { COVER_PRESETS, DEFAULT_COVER, coverVars, normalizeCover } from "@/lib/covers";
import { filterFavorites, readFavorites, removeFavorite, subscribeFavorites, type FavItem } from "@/lib/favorites";
import type { Locale } from "@/i18n";

interface CommunityProduct {
  slug: string;
  name: string;
  shortDescription?: string;
  description?: string;
  websiteUrl?: string;
  category?: string;
  tags?: string[];
  developerName?: string;
  verificationStatus?: string;
  publishedAt?: string;
  /** true = 来自官方产品目录的认领项（不可在站内改/删） */
  claimed?: boolean;
}

/** 我上传的托管 HTML 工具（/hosted/mine 返回的元信息，不含 html 本体） */
interface HostedTool {
  id: string;
  name: string;
  description?: string;
  createdAt?: string;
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
          <button type="button" onClick={() => window.location.reload()} className="btn btn-outline mt-4 !h-9 px-4 text-xs">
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
  const en = locale === "en";
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [products, setProducts] = useState<CommunityProduct[]>([]);

  /* 资料编辑 */
  const [editingProfile, setEditingProfile] = useState(false);
  const [pf, setPf] = useState({ displayName: "", bio: "", location: "", website: "", avatar: "", handle: "", contact: "", emailPublic: false, cover: DEFAULT_COVER });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  /* 头部那一行的「公开 / 不公开」快捷开关 */
  const [publicBusy, setPublicBusy] = useState(false);
  const [publicError, setPublicError] = useState<string | null>(null);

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
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", shortDescription: "", description: "", websiteUrl: "", tags: "" });
  const [savingSlug, setSavingSlug] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  /* 创作者：我的产品 / 我的托管工具 / 关注 / 粉丝 */
  const [tab, setTab] = useState<"products" | "hosted" | "following" | "followers" | "favorites">("products");
  const [world, setWorld] = useState<PublicProfile | null>(null);
  const [followList, setFollowList] = useState<FollowUser[]>([]);
  const [followLoading, setFollowLoading] = useState(false);

  /* 收藏（本机 localStorage，未登录也能收藏，所以这里不依赖 user） */
  const [favs, setFavs] = useState<FavItem[]>([]);
  const [favQuery, setFavQuery] = useState("");

  /* 托管 HTML 工具 */
  const [hostedTools, setHostedTools] = useState<HostedTool[]>([]);
  const [hostedLoading, setHostedLoading] = useState(false);
  const [hostedBusy, setHostedBusy] = useState<string | null>(null);

  const loadHosted = useCallback(async () => {
    setHostedLoading(true);
    try {
      const res = await request(`${base()}/hosted/mine`, { cache: "no-store" }, { retries: 1 });
      if (res.ok) {
        const data = await res.json();
        setHostedTools(Array.isArray(data?.tools) ? data.tools : []);
      }
    } catch { /* 忽略，托管区显示空态 */ } finally {
      setHostedLoading(false);
    }
  }, []);

  const loadProducts = useCallback(async () => {
    try {
      const res = await request(`${base()}/my-products`, { cache: "no-store" }, { retries: 1 });
      if (res.ok) {
        const data = await res.json();
        setProducts(Array.isArray(data?.products) ? data.products : []);
      }
    } catch { /* 忽略，产品区显示空态 */ }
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
        emailPublic: !!me.emailPublic,
        cover: normalizeCover(me.cover),
      });
      await Promise.all([
        loadProducts(),
        loadHosted(),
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
  }, [loadProducts, loadHosted]);

  useEffect(() => {
    void load();
  }, [load]);

  /* 收藏：进页面读一次，之后跟着本地变化同步（详情页点了收藏，切回来就是最新的） */
  useEffect(() => {
    setFavs(readFavorites());
    return subscribeFavorites(setFavs);
  }, []);

  /* 支持 /my-submissions/?tab=hosted|favorites 直达对应标签 */
  useEffect(() => {
    try {
      const t = new URLSearchParams(window.location.search).get("tab");
      if (t === "hosted" || t === "favorites") setTab(t);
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
      /* 联系方式与「公开邮箱」是显式开关，每次保存都同步当前值 */
      contact: pf.contact.trim(),
      emailPublic: pf.emailPublic,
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

  /**
   * 头部那一行的「公开 / 不公开」快捷开关。
   * 服务端 PUT /profile 是整包覆盖（缺字段会被写成空串），所以这里把当前
   * 表单里的文本字段一起带上，只翻转 emailPublic 这一个值。
   */
  const toggleEmailPublic = async () => {
    if (!user || publicBusy) return;
    const next = !user.emailPublic;
    if (next && !user.emailVerified) {
      setPublicError(en ? "Verify your email first (see Account info)." : "请先完成邮箱验证（在「账号信息」页）。");
      return;
    }
    setPublicBusy(true);
    setPublicError(null);
    const result = await saveProfile({
      displayName: pf.displayName,
      bio: pf.bio,
      location: pf.location,
      website: ensureHttps(pf.website),
      contact: pf.contact.trim(),
      emailPublic: next,
      cover: normalizeCover(pf.cover),
    });
    setPublicBusy(false);
    if (!result.ok) {
      setPublicError(result.error || (en ? "Update failed." : "更新失败。"));
      return;
    }
    setPf((v) => ({ ...v, emailPublic: next }));
    setUser((u) => (u ? { ...u, emailPublic: next } : u));
  };

  const startEdit = (prod: CommunityProduct) => {
    setEditingSlug(prod.slug);
    setActionError(null);
    setEditForm({
      name: prod.name || "",
      shortDescription: prod.shortDescription || "",
      description: prod.description || "",
      websiteUrl: prod.websiteUrl || "",
      tags: (prod.tags || []).join(", "),
    });
  };

  const saveProduct = async (slug: string) => {
    setSavingSlug(slug);
    setActionError(null);
    try {
      const res = await request(`${base()}/my-products/${encodeURIComponent(slug)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editForm.name.trim(),
          shortDescription: editForm.shortDescription.trim(),
          description: editForm.description.trim(),
          websiteUrl: editForm.websiteUrl.trim(),
          tags: editForm.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || `保存失败（${res.status}）`);
        return;
      }
      setProducts((prev) =>
        prev.map((x) =>
          x.slug === slug
            ? { ...x, ...editForm, tags: editForm.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean) }
            : x,
        ),
      );
      setEditingSlug(null);
    } catch {
      setActionError(en ? "Network error. Please retry." : "网络错误，请稍后重试。");
    } finally {
      setSavingSlug(null);
    }
  };

  const deleteProduct = async (slug: string) => {
    if (!confirm(en ? "Delete this product? This cannot be undone." : "确定删除这个产品？删除后不可恢复。")) return;
    setSavingSlug(slug);
    setActionError(null);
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
    } catch {
      setActionError(en ? "Network error. Please retry." : "网络错误，请稍后重试。");
    } finally {
      setSavingSlug(null);
    }
  };

  const deleteHosted = async (tool: HostedTool) => {
    if (!confirm(en ? `Delete “${tool.name}”? Its hosted link will stop working. This cannot be undone.` : `确定删除「${tool.name}」？托管链接会立即失效，删除后不可恢复。`)) return;
    setHostedBusy(tool.id);
    setActionError(null);
    try {
      const res = await request(`${base()}/hosted/${encodeURIComponent(tool.id)}`, {
        method: "DELETE",
      }, { retries: 0 });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || `删除失败（${res.status}）`);
        return;
      }
      setHostedTools((prev) => prev.filter((x) => x.id !== tool.id));
    } catch {
      setActionError(en ? "Network error. Please retry." : "网络错误，请稍后重试。");
    } finally {
      setHostedBusy(null);
    }
  };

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
            className="btn btn-accent !h-10 px-5"
          >
            {en ? "Retry" : "重试"}
          </button>
          <a href={p("/login/?next=" + encodeURIComponent("/my-submissions/"), locale)} className="btn btn-outline !h-10 px-5">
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
            ? "Log in with email to view and manage your products and hosted tools."
            : "登录后即可查看和管理你提交的产品与托管工具。"}
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <a href={p("/login/?next=" + encodeURIComponent("/my-submissions/"), locale)} className="btn btn-accent !h-10 px-5">
            {en ? "Log in / Sign up" : "登录 / 注册"}
          </a>
          <a href={p("/submit/", locale)} className="btn btn-outline !h-10 px-5">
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
        <p className="mb-3 flex items-center gap-1.5 rounded-[8px] bg-secondary px-3 py-2 text-xs text-muted-foreground">
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {en
            ? "Network is unstable right now — showing your last known data."
            : "当前网络不稳定，以下为你上次同步的数据。"}
        </p>
      )}
      {/* ---------- X 风格个人主页头部 ---------- */}
      <div className="overflow-hidden rounded-[16px] border border-border bg-card">
        {/* 封面条：用户从预设里选，深浅色各一套渐变；非编辑态也可直接点开切换 */}
        <div
          className="profile-cover h-28 sm:h-36"
          style={coverVars(normalizeCover(pf.cover))}
          aria-hidden="true"
        />

        {!editingProfile ? (
          <div className="px-5 pb-5 sm:px-7 sm:pb-6">
            <div className="-mt-10 flex items-end justify-between sm:-mt-12">
              {avatar ? (
                <img src={avatar} alt="" className="h-20 w-20 rounded-full border-4 border-card bg-card object-cover sm:h-24 sm:w-24" />
              ) : (
                <span className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-card bg-secondary sm:h-24 sm:w-24">
                  <User className="h-9 w-9 text-muted-foreground" aria-hidden="true" />
                </span>
              )}
              {/* 窄屏用 flex-wrap + 短文案 + 收窄 padding：三个按钮放不下时换行而不是被裁掉 */}
              <div className="flex flex-wrap justify-end gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => void shareProfile()}
                  title={en ? "Copy your profile link" : "复制你的主页分享链接"}
                  className="btn btn-outline !h-8 gap-1.5 px-3 text-xs sm:px-4"
                >
                  {shared ? <Check className="h-3 w-3" /> : <Share2 className="h-3 w-3" />}
                  <span className="sm:hidden">{shared ? (en ? "Copied" : "已复制") : (en ? "Share" : "分享")}</span>
                  <span className="hidden sm:inline">{shared ? (en ? "Copied" : "已复制") : (en ? "Share" : "分享主页")}</span>
                </button>
                <button onClick={() => { setEditingProfile(true); setProfileError(null); }} className="btn btn-outline !h-8 gap-1.5 px-3 text-xs sm:px-4">
                  <Pencil className="h-3 w-3" />
                  <span className="sm:hidden">{en ? "Edit" : "编辑"}</span>
                  <span className="hidden sm:inline">{en ? "Edit profile" : "编辑资料"}</span>
                </button>
                <button
                  onClick={() => { void logout().then(() => window.location.reload()); }}
                  className="btn btn-outline !h-8 gap-1.5 px-3 text-xs text-muted-foreground hover:text-destructive sm:px-4"
                >
                  <LogOut className="h-3 w-3" />
                  <span className="sm:hidden">{en ? "Log out" : "退出"}</span>
                  <span className="hidden sm:inline">{en ? "Log out" : "退出登录"}</span>
                </button>
              </div>
            </div>

            <div className="mt-3">
              <h1 className="flex flex-wrap items-center gap-1.5 font-display text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
                {user.displayName || (en ? "Anonymous creator" : "匿名创作者")}
                {/* 黄V：与公开主页（/world/?u=）口径一致，读公开资料里的 verified */}
                {world?.user.verified && <GoldBadge className="h-[18px] w-[18px] shrink-0" />}
              </h1>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                <a
                  href={p(`/world/?u=${encodeURIComponent(user.handle || user.login)}`, locale)}
                  className="font-medium text-accent hover:underline"
                >
                  @{user.handle || user.login}
                </a>
                {user.email && (
                  <span className="inline-flex flex-wrap items-center gap-x-1 text-[11px] text-muted-foreground/80">
                    · {user.emailPublic
                      ? (en ? "public email" : "公开邮箱")
                      : (en ? "sign-in email (private)" : "登录邮箱（不公开）")}
                    <span>{user.email}</span>
                    <button
                      type="button"
                      onClick={() => void toggleEmailPublic()}
                      disabled={publicBusy || (!user.emailVerified && !user.emailPublic)}
                      title={
                        !user.emailVerified && !user.emailPublic
                          ? (en ? "Verify your email first" : "请先完成邮箱验证")
                          : (user.emailPublic
                              ? (en ? "Make this email private" : "把这个邮箱设为不公开")
                              : (en ? "Publish this email on your profile" : "把这个邮箱公开到主页上"))
                      }
                      className="rounded-[4px] px-1 py-px text-accent transition-colors hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground/60 disabled:no-underline"
                    >
                      {publicBusy
                        ? "…"
                        : user.emailPublic
                          ? (en ? "make private" : "设为不公开")
                          : (en ? "publish" : "公开")}
                    </button>
                  </span>
                )}
                {publicError && (
                  <span className="text-[11px] text-destructive">{publicError}</span>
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
                {user.emailPublic && user.email && (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="h-3 w-3" />{user.email}
                    {user.emailVerified && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-accent">
                        <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
                        {en ? "Verified" : "已验证"}
                      </span>
                    )}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <PackagePlus className="h-3 w-3" />
                  {en ? `${products.length} product${products.length === 1 ? "" : "s"}` : `${products.length} 个产品`}
                </span>
                <span className="inline-flex items-center gap-1">
                  <AppWindow className="h-3 w-3" />
                  {en ? `${hostedTools.length} tool${hostedTools.length === 1 ? "" : "s"}` : `${hostedTools.length} 个托管工具`}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* 编辑资料 */
          <div className="space-y-4 border-t border-border px-5 py-5 sm:px-7">
            <p className="text-sm font-bold text-foreground">{en ? "Edit profile" : "编辑资料"}</p>
            <div className="flex items-center gap-4">
              {pf.avatar ? (
                <img src={pf.avatar} alt="" className="h-16 w-16 rounded-full border border-border object-cover" />
              ) : (
                <span className="flex h-16 w-16 items-center justify-center rounded-full border border-border bg-secondary">
                  <User className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
                </span>
              )}
              <label className="btn btn-outline cursor-pointer !h-8 gap-1.5 px-4 text-xs">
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
                      <span className="profile-cover block h-full w-full rounded-[7px]" />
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
                  ? "Shown on your public profile so people can reach you. Leave it empty to stay invisible."
                  : "会显示在你的公开主页上，方便别人联系你；留空即不展示。"}
              </span>
            </div>
            <label className={`flex items-start gap-2.5 rounded-[16px] border border-border bg-secondary/40 px-3 py-2.5 ${user.emailVerified ? "cursor-pointer" : "opacity-60"}`}>
                <input
                  type="checkbox"
                  checked={pf.emailPublic}
                  disabled={!user.emailVerified}
                  onChange={(e) => setPf({ ...pf, emailPublic: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                />
                <span className="text-xs leading-5 text-muted-foreground">
                  {en ? "Show my registered email on my public profile" : "在公开主页上展示我的注册邮箱"}
                  <span className="mt-0.5 block text-[11px] opacity-80">
                    {user.emailVerified
                      ? (en
                          ? "Off by default. When on, the email appears on your profile page only — never in search results, posts or comments."
                          : "默认关闭。开启后邮箱只出现在你的主页上，不会出现在搜索结果、帖子或评论里。")
                      : (en
                          ? "Verify your email first (see Account info), then you can publish it with a Verified badge."
                          : "需要先完成邮箱验证（在「账号信息」页），验证后即可公开，并显示「已验证」标识。")}
                  </span>
                </span>
              </label>
            {profileError && (
              <p className="rounded-[8px] bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">{profileError}</p>
            )}
            <div className="flex gap-2">
              <button onClick={() => void saveProfileEdit()} disabled={profileSaving} className="btn btn-accent !h-8 gap-1.5 px-4 text-xs">
                {profileSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                {en ? "Save" : "保存"}
              </button>
              <button onClick={() => { setEditingProfile(false); setProfileError(null); }} className="btn btn-outline !h-8 px-4 text-xs">
                {en ? "Cancel" : "取消"}
              </button>
            </div>
          </div>
        )}

        {/* 公开资料卡（名片）：编辑、公开邮箱开关等都在这里；
            账号安全（邮箱安全 / 改密码 / 注销）已独立到 /account/ 页面。 */}
      </div>

      {/* ---------- 内容 Tab：产品 / 托管工具 / 关注 / 粉丝 ---------- */}
      <div className="mt-8 flex items-center gap-1 overflow-x-auto border-b border-border">
        {([
          { key: "products", label: en ? "Products" : "产品", count: products.length },
          { key: "hosted", label: en ? "Hosted tools" : "托管工具", count: hostedTools.length },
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
        <a href={p("/world/", locale)} className="ml-auto shrink-0 px-2 text-[12px] text-accent hover:underline">
          {en ? "Open Creators →" : "进入创作者 →"}
        </a>
      </div>

      {actionError && (
        <p className="mt-3 rounded-[8px] bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">{actionError}</p>
      )}

      {/* 产品 */}
      {tab === "products" && (
        <>
      <div className="mt-5 flex items-center justify-between">
        <h2 className="font-display text-base font-bold text-foreground">
          {en ? "My products" : "我的产品"}
        </h2>
        <a href={p("/submit/", locale)} className="btn btn-outline !h-8 gap-1.5 px-4 text-xs">
          <PackagePlus className="h-3 w-3" /> {en ? "New submission" : "提交新产品"}
        </a>
      </div>
      {products.length === 0 ? (
        <div className="mt-4 rounded-[16px] border border-dashed border-border bg-secondary/30 py-14 text-center">
          <PackagePlus className="mx-auto h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground/70">{en ? "No products yet" : "暂无提交的产品"}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {en
              ? "Submit your product with an accessible link — it goes live instantly."
              : "去提交产品吧：官网链接可正常打开即可自动收录上线。"}
          </p>
          <a href={p("/submit/", locale)} className="btn btn-accent mt-4 !h-9 px-5 text-xs">
            {en ? "Submit a product" : "去提交产品"}
          </a>
        </div>
      ) : (
        <ul className="mt-4 grid gap-4">
          {products.map((prod) => {
            const editingThis = editingSlug === prod.slug;
            if (editingThis) {
              return (
                <li key={prod.slug} className="card space-y-3 p-5">
                  <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="input w-full" placeholder={en ? "Name" : "名称"} maxLength={80} />
                  <input value={editForm.websiteUrl} onChange={(e) => setEditForm({ ...editForm, websiteUrl: e.target.value })} className="input w-full font-mono !text-[13px]" placeholder="https://example.com" />
                  <input value={editForm.shortDescription} onChange={(e) => setEditForm({ ...editForm, shortDescription: e.target.value })} className="input w-full" placeholder={en ? "One-line description" : "一句话介绍"} maxLength={120} />
                  <textarea value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} rows={4} className="input w-full resize-y" placeholder={en ? "Detailed description" : "详细描述"} maxLength={500} />
                  <input value={editForm.tags} onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })} className="input w-full" placeholder={en ? "Tags, comma-separated" : "标签，逗号分隔"} />
                  <p className="text-[11px] text-muted-foreground">
                    {en ? "If the website URL is changed, it must open correctly before saving." : "修改官网链接时，新链接必须可正常打开才能保存。"}
                  </p>
                  <div className="flex gap-2">
                    <button onClick={() => void saveProduct(prod.slug)} disabled={savingSlug === prod.slug} className="btn btn-accent !h-8 gap-1.5 px-4 text-xs">
                      {savingSlug === prod.slug ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                      {en ? "Save" : "保存"}
                    </button>
                    <button onClick={() => setEditingSlug(null)} className="btn btn-outline !h-8 px-4 text-xs">
                      {en ? "Cancel" : "取消"}
                    </button>
                  </div>
                </li>
              );
            }
            return (
              <li key={prod.slug} className="card p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <a href={ensureHttps(prod.websiteUrl || "")} target="_blank" rel="noopener noreferrer" className="truncate text-sm font-bold text-foreground hover:text-accent">
                        {prod.name}
                      </a>
                      <span
                        className={`shrink-0 rounded-sm px-1.5 py-0.5 text-[10px] uppercase ${
                          prod.verificationStatus === "verified"
                            ? "bg-success/10 text-success"
                            : "bg-warning/10 text-warning"
                        }`}
                      >
                        {prod.verificationStatus === "verified" ? (en ? "Live" : "已上线") : (en ? "Pending" : "待核验")}
                      </span>
                    </div>
                    {prod.shortDescription && (
                      <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{prod.shortDescription}</p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {prod.websiteUrl && (
                        <a href={ensureHttps(prod.websiteUrl)} target="_blank" rel="noopener noreferrer" className="btn btn-outline !h-7 gap-1.5 px-3 text-xs">
                          {en ? "Visit" : "访问"} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {prod.claimed ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-[11px] text-muted-foreground">
                          {en ? "From official catalog" : "来自官方目录"}
                        </span>
                      ) : (
                        <>
                          <button onClick={() => startEdit(prod)} className="btn btn-outline !h-7 gap-1.5 px-3 text-xs">
                            <Pencil className="h-3 w-3" /> {en ? "Edit" : "编辑"}
                          </button>
                          <button
                            onClick={() => void deleteProduct(prod.slug)}
                            className="btn btn-outline !h-7 gap-1.5 px-3 text-xs text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-3 w-3" /> {en ? "Delete" : "删除"}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
        </>
      )}

      {/* 我的托管工具：云端记录，含托管链接与删除 */}
      {tab === "hosted" && (
        <>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-foreground">
              {en ? "My hosted tools" : "我的托管工具"}
            </h2>
            <a href={p("/submit/?type=hosted", locale)} className="btn btn-accent !h-8 gap-1.5 px-3 text-xs">
              <AppWindow className="h-3 w-3" /> {en ? "Upload a tool" : "上传新工具"}
            </a>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
            {en
              ? "Self-contained HTML tools you uploaded. Each gets a sandboxed hosted link on solhub.work/tools/?id=… that you can share anywhere."
              : "你上传的自包含 HTML 工具。每个工具都有独立的沙箱托管链接（solhub.work/tools/?id=…），可以分享到任何地方。"}
          </p>
          {hostedLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {en ? "Loading…" : "加载中…"}
            </div>
          ) : hostedTools.length === 0 ? (
            <div className="mt-4 rounded-[16px] border border-dashed border-border bg-secondary/30 py-14 text-center">
              <AppWindow className="mx-auto h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-foreground/70">{en ? "No hosted tools yet" : "暂无托管工具"}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {en
                  ? "Upload a self-contained HTML file (≤1MB) and it goes live instantly in a sandboxed iframe."
                  : "上传一个自包含的 HTML 文件（≤1MB），即可立即在沙箱里上线运行。"}
              </p>
              <a href={p("/submit/?type=hosted", locale)} className="btn btn-accent mt-4 !h-9 px-5 text-xs">
                {en ? "Upload your first tool" : "去上传工具"}
              </a>
            </div>
          ) : (
            <ul className="mt-4 grid gap-4">
              {hostedTools.map((tool) => {
                const hostedUrl = `${window.location.origin}${p(`/tools/?id=${tool.id}`, locale)}`;
                return (
                  <li key={tool.id} className="card p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={hostedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="truncate text-sm font-bold text-foreground hover:text-accent"
                          >
                            {tool.name || tool.id}
                          </a>
                          <span className="shrink-0 rounded-sm bg-success/10 px-1.5 py-0.5 text-[10px] uppercase text-success">
                            {en ? "Live" : "已上线"}
                          </span>
                          {tool.createdAt && (
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              {new Date(tool.createdAt).toLocaleDateString(en ? "en-US" : "zh-CN")}
                            </span>
                          )}
                        </div>
                        {tool.description && (
                          <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{tool.description}</p>
                        )}
                        <div className="mt-3 flex min-w-0 items-center gap-2 rounded-[7px] border border-border bg-secondary/40 px-2.5 py-1.5">
                          <LinkIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground/80">{hostedUrl}</code>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <a href={hostedUrl} target="_blank" rel="noopener noreferrer" className="btn btn-outline !h-7 gap-1.5 px-3 text-xs">
                            {en ? "Open" : "打开"} <ExternalLink className="h-3 w-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              void copyText(hostedUrl).then((ok) => {
                                if (!ok) window.prompt(en ? "Copy this link:" : "复制下面的链接：", hostedUrl);
                              });
                            }}
                            className="btn btn-outline !h-7 gap-1.5 px-3 text-xs"
                          >
                            {en ? "Copy link" : "复制链接"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteHosted(tool)}
                            disabled={hostedBusy === tool.id}
                            className="btn btn-outline !h-7 gap-1.5 px-3 text-xs text-destructive hover:bg-destructive/10"
                          >
                            {hostedBusy === tool.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                            {en ? "Delete" : "删除"}
                          </button>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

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
              <a href={p("/launches/", locale)} className="btn btn-outline !h-8 gap-1.5 px-3 text-xs">
                <Search className="h-3 w-3" /> {en ? "Discover more" : "去发现更多"}
              </a>
            </div>
            <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
              {en
                ? "Saved in this browser only — clearing site data removes them. Products and hosted tools both live here."
                : "收藏只保存在当前浏览器（清缓存会丢）。网站和在线工具都收在这一栏。"}
            </p>

            <div className="mt-4 flex items-center gap-2 rounded-[10px] border border-border bg-card px-3 py-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                value={favQuery}
                onChange={(e) => setFavQuery(e.target.value)}
                placeholder={en ? "Search saved items…" : "搜索收藏的名字、简介或分类"}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
                aria-label={en ? "Search saved items" : "搜索收藏"}
              />
              {favQuery && (
                <button
                  type="button"
                  onClick={() => setFavQuery("")}
                  className="shrink-0 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  {en ? "Clear" : "清空"}
                </button>
              )}
            </div>

            {favs.length === 0 ? (
              <div className="mt-4 rounded-[16px] border border-dashed border-border bg-secondary/30 py-14 text-center">
                <Bookmark className="mx-auto h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-foreground/70">{en ? "Nothing saved yet" : "还没有收藏"}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {en
                    ? "Open any product or tool and hit Save — it shows up here."
                    : "打开任意产品页或工具页，点「收藏」就会出现在这里。"}
                </p>
                <a href={p("/launches/", locale)} className="btn btn-accent mt-4 !h-9 px-5 text-xs">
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
                        loading="lazy"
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
                        <span className="shrink-0 rounded-sm border border-border bg-secondary/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {f.kind === "tool" ? (en ? "Tool" : "工具") : en ? "Website" : "网站"}
                        </span>
                        {f.meta && <span className="shrink-0 text-[11px] text-muted-foreground">{f.meta}</span>}
                      </div>
                      {f.desc && <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{f.desc}</p>}
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <a href={f.href} className="btn btn-outline !h-7 gap-1.5 px-3 text-xs">
                          {en ? "Open" : "打开"} <ExternalLink className="h-3 w-3" />
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            removeFavorite(f.kind, f.id);
                            setFavs(readFavorites());
                          }}
                          className="btn btn-outline !h-7 gap-1.5 px-3 text-xs text-destructive hover:bg-destructive/10"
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
            <div className="mt-4 rounded-[16px] border border-dashed border-border bg-secondary/30 py-14 text-center">
              <p className="text-sm font-medium text-foreground/70">
                {tab === "following"
                  ? (en ? "You're not following anyone yet" : "还没有关注任何人")
                  : (en ? "No followers yet" : "还没有粉丝")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {tab === "following"
                  ? (en ? "Find creators in the directory and follow them." : "去「创作者」里找到感兴趣的人，点关注即可。")
                  : (en ? "Submit a product to get discovered." : "提交产品，会有人找到你。")}
              </p>
              <a href={p("/world/", locale)} className="btn btn-outline mt-4 !h-9 px-5 text-xs">
                {en ? "Explore creators" : "逛逛创作者"}
              </a>
            </div>
          ) : (
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {followList.map((u) => (
                <li key={u.login} className="flex items-center gap-3 rounded-[16px] border border-border bg-card px-4 py-3">
                  {u.avatar ? (
                    <img src={u.avatar} alt="" className="h-9 w-9 rounded-full border border-border object-cover" />
                  ) : (
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary font-display text-[13px] font-bold uppercase text-foreground">
                      {(u.name || u.login).slice(0, 1)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-bold text-foreground">{u.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">@{u.login}</p>
                  </div>
                  <a href={p(`/world/?u=${encodeURIComponent(u.login)}`, locale)} className="btn btn-outline !h-7 shrink-0 px-3 text-[11px]">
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

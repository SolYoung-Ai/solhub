import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  CalendarDays,
  ChevronsLeft,
  ChevronsRight,
  Compass,
  FileCode2,
  Flame,
  Info,
  Languages,
  LogOut,
  Moon,
  MoreHorizontal,
  Package,
  PlugZap,
  Plus,
  Search,
  ShieldCheck,
  Sun,
  Users,
  WandSparkles,
  Megaphone,
  UserCog,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import type { SearchIndexEntry } from "@/data/types";
import InstallApp from "@/components/InstallApp";
import { searchIndex } from "@/lib/search";
import { avatarOf, fetchMe, logout, type AuthUser } from "@/lib/auth";
import { cx } from "@/lib/utils";
import { p } from "@/lib/paths";
import { getDict, translate } from "@/i18n";
import type { Locale } from "@/i18n";

interface Props {
  currentRoute: string;
  searchIndex: SearchIndexEntry[];
  locale?: Locale;
  /** 这一页只有中文版：不渲染语言切换按钮（点了只会 404） */
  noEn?: boolean;
}

/**
 * 站点导航：桌面左右布局的左侧栏 + 手机端顶栏/底部标签栏。
 *
 * 桌面三档：
 *   ≥1280px  完整侧栏（图标 + 文字，244px），头顶右侧有「收起」按钮；
 *            收起后变 76px 图标栏，按钮翻成「展开」（状态记在 localStorage）
 *   1024–1279 默认就是图标栏（76px，仅图标，靠 title 提示）
 *   <1024px  顶栏（Logo/搜索/头像）+ 底部标签栏
 *
 * 设计语言沿用 SolHub：白底 + 暖灰描边 + 橙色激活态（不是 X 的黑白反色），
 * 这样侧栏只改变信息架构，不改变品牌观感。
 */
export default function HeaderApp({ currentRoute, searchIndex, locale = "zh", noEn = false }: Props) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  /* 手机底栏第 6 格「更多」：底栏只放得下 5 个主栏目，
     分析 / MCP / 文档 / 钱包 / 关于这些原先只在桌面侧栏里，手机完全没有入口。
     改成抽屉后所有栏目都能从手机到达，顶栏也才腾得下位置。 */
  const [moreOpen, setMoreOpen] = useState(false);
  const dict = getDict(locale);
  const en = locale === "en";

  /* 侧栏选中胶囊的几何：不用「每个行自己一个背景」，而是让一枚胶囊在行之间滑动。
     量取当前 [aria-current="page"] 行的 offsetTop / offsetHeight 写进 CSS 变量，
     胶囊只做 transform + height 过渡（合成层，不触发布局）。
     量到之前 nav 上不带 data-thumb，静态白胶囊照旧生效 —— 极端情况下（JS 挂了）
     选中态依然看得见，只是不滑。 */
  const navRef = useRef<HTMLElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const nav = navRef.current;
    const thumb = thumbRef.current;
    if (!nav || !thumb) return;

    let raf = 0;
    let first = true;
    const place = () => {
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
      /* 侧栏在 <1024px 是 display:none（hidden lg:flex），此时一切量出来都是 0。
         量不到高度就把胶囊收回、连 data-thumb 一起摘掉 —— 否则行自身的底色已被
         CSS 交出去，选中态会整块消失。变宽后 ResizeObserver 会再叫一次。 */
      const h = active ? active.offsetHeight : 0;
      if (!active || !h) {
        nav.removeAttribute("data-thumb");
        return;
      }
      if (first) {
        // 首帧直接落位，别让胶囊从 0 滑到选中行
        thumb.style.transition = "none";
        first = false;
      }
      thumb.style.setProperty("--thumb-y", `${active.offsetTop}px`);
      thumb.style.setProperty("--thumb-h", `${h}px`);
      nav.setAttribute("data-thumb", "ready");
      if (thumb.style.transition === "none") {
        requestAnimationFrame(() => {
          if (thumb) thumb.style.transition = "";
        });
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; place(); });
    };

    schedule();
    // 字体晚到会改变行高；侧栏展开/收起（html[data-nav]）会改变行宽与折行
    void document.fonts?.ready.then(schedule);
    const ro = new ResizeObserver(schedule);
    ro.observe(nav);
    const mo = new MutationObserver(schedule);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-nav"] });
    window.addEventListener("resize", schedule);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [currentRoute, locale]);

  useEffect(() => {
    void fetchMe().then(setUser);
  }, []);

  useEffect(() => {
    if (!userMenuOpen) return;
    const close = () => setUserMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [userMenuOpen]);

  /* 导航图标统一用「中性灰 → 橙色」这一套：不在每个栏目上挂一个彩色图标块。
     六个不同的饱和色（蓝/橙/粉/金/青/紫）是之前整站最显眼的「彩色」来源，
     和「白底 + 一个橙」的基调冲突；现在颜色只用来标记当前栏目，不承担装饰。 */
  const NAV: {
    label: string;
    path: string;
    icon: typeof Compass;
    match: (r: string) => boolean;
    bottom?: boolean;
  }[] = [
    { label: translate(dict, "nav.discover"), path: "/", icon: Compass, match: (r) => r === "/" },
    { label: translate(dict, "nav.launches"), path: "/launches/", icon: Package, match: (r) => r.startsWith("/launches/") },
    /* 热点占的是原来的赞助位。赞助墙 2026-11 已整体下线（页面、首页板块、
       页脚与账号菜单入口一并移除），恢复时把 src/pages/sponsors/ 一起还原。 */
    { label: translate(dict, "nav.hot"), path: "/hot/", icon: Flame, match: (r) => r.startsWith("/hot/") },
    { label: translate(dict, "nav.events"), path: "/events/", icon: CalendarDays, match: (r) => r.startsWith("/events/") },
    { label: translate(dict, "nav.world"), path: "/world/", icon: Users, match: (r) => r.startsWith("/world/") },
    /* AI 站点速读：给创作者用的填表助手，放在「创作者」下面；手机底栏只留五个主栏目，所以 bottom: false */
    { label: translate(dict, "nav.analyze"), path: "/analyze/", icon: WandSparkles, match: (r) => r.startsWith("/analyze/"), bottom: false },
    { label: translate(dict, "nav.mcp"), path: "/mcp/", icon: PlugZap, match: (r) => r.startsWith("/mcp/"), bottom: false },
    /* 「我」已从主导航移除（2026-11-26）：和侧栏底部的头像/账号菜单重复，
       个人中心改为只从账号菜单进入，主导航专注内容栏目。 */
  ];

  /* 手机底栏只放主栏目；滑块位置按「当前项在数组里的下标」算，
     交给 CSS 的 --tab-index / --tab-count，切换时用 transform 滑过去。 */
  const tabs = NAV.filter((item) => item.bottom !== false);
  const activeTab = tabs.findIndex((item) => item.match(currentRoute));

  useEffect(() => {
    const onOpen = () => setSearchOpen(true);
    window.addEventListener("solhub:open-search", onOpen);
    return () => window.removeEventListener("solhub:open-search", onOpen);
  }, []);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        setMoreOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!searchOpen && !moreOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [searchOpen, moreOpen]);

  const displayName = user ? user.displayName || user.login : "";
  const handle = user ? user.handle || user.login : "";

  /* 侧栏收起 / 展开：只把状态写到 <html data-nav>，宽度与文字显隐交给 CSS。
     这样不必为布局加 React 状态 —— 静态站每次跳页都是整页刷新，
     若靠状态驱动，首帧会先按默认宽度渲染再跳到用户选的那档，明显闪一下。 */
  const toggleNav = () => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const next = root.getAttribute("data-nav") === "rail" ? "full" : "rail";
    root.setAttribute("data-nav", next);
    try {
      localStorage.setItem("solhub:nav", next);
    } catch {
      /* 隐私模式 / 存储被禁：本次会话内仍然生效 */
    }
  };
  const navToggleLabel = en ? "Collapse / expand navigation" : "收起 / 展开导航栏";

  return (
    <>
      {/* ==================== 桌面：左侧固定栏 ==================== */}
      <aside
        className="app-sidebar sticky top-3 z-40 ml-3 hidden h-[calc(100vh-1.5rem)] shrink-0 flex-col overflow-hidden rounded-[18px] border lg:flex lg:w-[76px] xl:w-[244px]"
        aria-label={en ? "Main navigation" : "主导航"}
      >
        <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain px-3 py-5 xl:px-4">
          {/* 头部：Logo 与右侧的「收起导航」按钮同一行（与 logo 持平）；
              收起后 76px 放不下并排，CSS 会把 .side-head 改成竖排，
              按钮落到 logo 正下方再翻成「展开」 */}
          <div className="side-head flex shrink-0 items-center justify-between gap-1">
            <a
              href={p("/", locale)}
              className="flex items-center justify-center gap-2.5 rounded-[8px] px-1 py-1 xl:justify-start xl:px-2"
              aria-label="SolHub"
            >
              <img src="/solhub-mark.png" alt="" width={30} height={30} className="shrink-0" />
              <span className="side-label hidden font-display text-[19px] font-bold tracking-tight text-foreground xl:block">
                SolHub
              </span>
            </a>

            <button
              type="button"
              onClick={toggleNav}
              title={navToggleLabel}
              aria-label={navToggleLabel}
              className="nav-toggle hidden h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground xl:inline-flex"
            >
              <ChevronsLeft className="ico-collapse h-4 w-4" strokeWidth={2} />
              <ChevronsRight className="ico-expand h-4 w-4" strokeWidth={2} />
            </button>
          </div>

          {/* 主导航 */}
          <nav ref={navRef} className="side-nav relative mt-7 flex flex-col gap-1">
            {/* 滑动的选中胶囊：位置由上面的 effect 量出来 */}
            <span ref={thumbRef} className="side-thumb" aria-hidden="true" />
            {NAV.map((item) => {
              const on = item.match(currentRoute);
              const Icon = item.icon;
              return (
                <a
                  key={item.path}
                  href={p(item.path, locale)}
                  aria-current={on ? "page" : undefined}
                  title={item.label}
                  className={cx(
                    "side-row group flex items-center justify-center gap-2.5 rounded-[8px] border px-2 py-[7px] text-[14px] transition-colors xl:justify-start",
                    on
                      ? "border-transparent text-foreground"
                      : "border-transparent text-foreground/60 hover:text-foreground",
                  )}
                >
                  <span
                    className={cx(
                      "flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px] transition-colors",
                      on
                        ? "bg-accent/12 text-accent"
                        : "text-foreground/45 group-hover:text-foreground/70",
                    )}
                    aria-hidden="true"
                  >
                    <Icon className="h-[16px] w-[16px]" strokeWidth={on ? 2.1 : 1.8} />
                  </span>
                  <span className={cx("side-label hidden min-w-0 truncate xl:block", on && "font-semibold")}>{item.label}</span>
                </a>
              );
            })}
          </nav>

          {/* 搜索：与导航同构，点击打开全站搜索浮层 */}
          <div className="my-2 h-px bg-border" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            title={en ? "Search" : "搜索"}
            className="side-row group flex items-center justify-center gap-2.5 rounded-[8px] border border-transparent px-2 py-[7px] text-[14px] text-foreground/60 transition-colors hover:bg-secondary/70 hover:text-foreground xl:justify-start"
          >
            <span
              className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px] text-foreground/45 transition-colors group-hover:text-foreground/70"
              aria-hidden="true"
            >
              <Search className="h-[16px] w-[16px]" strokeWidth={1.8} />
            </span>
            <span className="side-label hidden min-w-0 truncate xl:block">{en ? "Search" : "搜索"}</span>
          </button>

          {/* 主行动：紧跟导航区（对应 X 的「发帖」大按钮位置），
              不压在最底部 —— 底部只留辅助控件和账号，视觉重量更轻 */}
          <div className="mt-4 flex flex-col gap-2">
            {/* 提交产品：主行动，整个侧栏唯一的实心色块 */}
            <a
              href={p("/submit/", locale)}
              title={translate(dict, "nav.submit")}
              className="side-cta flex h-10 items-center justify-center gap-2 rounded-[10px] bg-accent text-[13px] font-semibold text-accent-foreground transition-colors hover:brightness-95"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="side-label hidden xl:block">{translate(dict, "nav.submit")}</span>
            </a>
          </div>

          {/* 底部：辅助控件 → 账号 */}
          <div className="mt-auto flex flex-col gap-3 pt-6">
            <div className="side-tools flex flex-col items-center gap-1 xl:flex-row xl:gap-1">
              {!noEn && <LangButton locale={locale} currentRoute={currentRoute} />}
              <ThemeButton en={en} />
              {/* 装到桌面：与主题 / 语言同一排 32px 方块 */}
              <InstallApp locale={locale} />
            </div>

            {/* 账号 */}
            {user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setUserMenuOpen((v) => !v); }}
                  aria-expanded={userMenuOpen}
                  aria-label={displayName}
                  title={displayName}
                  className="side-row flex w-full items-center justify-center gap-2.5 rounded-[8px] p-1.5 transition-colors hover:bg-secondary xl:justify-start"
                >
                  <Avatar user={user} size={30} />
                  <span className="side-label hidden min-w-0 text-left xl:block">
                    <span className="block truncate text-[13px] font-medium leading-4 text-foreground">{displayName}</span>
                    <span className="block truncate text-[11px] leading-4 text-muted-foreground">@{handle}</span>
                  </span>
                </button>

                {userMenuOpen && (
                  <div
                    className="fixed bottom-[86px] left-3 z-50 w-[228px] glass-sheet overflow-hidden rounded-[20px] py-1 xl:bottom-[92px] xl:left-4 xl:w-[212px]"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <UserMenuItems user={user} locale={locale} en={en} onNavigate={() => setUserMenuOpen(false)} />
                  </div>
                )}
              </div>
            ) : (
              <a
                href={p("/login/", locale)}
                className="flex h-9 items-center justify-center gap-2 rounded-[8px] text-[13px] font-medium text-foreground/75 transition-colors hover:bg-secondary hover:text-foreground"
              >
                <UserRound className="h-4 w-4 shrink-0" />
                <span className="side-label hidden xl:block">{translate(dict, "nav.login")}</span>
              </a>
            )}
          </div>
        </div>
      </aside>

      {/* ==================== 手机：顶栏 ==================== */}
      <header className="app-topbar sticky top-0 z-40 flex h-[52px] items-center gap-2 px-3 lg:hidden">
        <a href={p("/", locale)} className="flex items-center gap-2" aria-label="SolHub">
          <img src="/solhub-mark.png" alt="" width={24} height={24} />
          <span className="font-display text-[17px] font-bold tracking-tight text-foreground">SolHub</span>
        </a>

        <div className="topbar-tools ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label={en ? "Search" : "搜索"}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground"
          >
            <Search className="h-3.5 w-3.5" />
          </button>

          {/* 深浅主题只留一个 32px 方块：手机顶栏原先挤了「搜索 / 主题 / 安装 /
              语言 / 头像」五个按钮，logo 被压到只剩一半宽度。安装与语言已移进
              底栏「更多」抽屉，顶栏回到 搜索 + 主题 + 头像 三个，390px 下也松快。 */}
          <ThemeButton en={en} />

          {user ? (
            <div className="relative flex h-8 w-8 shrink-0 items-center justify-center">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setUserMenuOpen((v) => !v); }}
                aria-label={displayName}
                aria-expanded={userMenuOpen}
                className="inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-border"
              >
                <Avatar user={user} size={32} />
              </button>
              {userMenuOpen && (
                <div
                  className="absolute right-0 top-10 z-50 w-[220px] glass-sheet overflow-hidden rounded-[20px] py-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  <UserMenuItems user={user} locale={locale} en={en} onNavigate={() => setUserMenuOpen(false)} />
                </div>
              )}
            </div>
          ) : (
            <a
              href={p("/login/", locale)}
              className="inline-flex h-8 items-center rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground/80"
            >
              {translate(dict, "nav.login")}
            </a>
          )}
        </div>
      </header>

      {/* ==================== 手机：底部标签栏 ==================== */}
      <nav
        className="app-tabbar fixed z-40 flex lg:hidden"
        aria-label={en ? "Main navigation" : "主导航"}
        /* 最后一格是「更多」按钮（不是链接），滑块等分时要把这一格算进去 */
        style={{ "--tab-count": String(tabs.length + 1) } as CSSProperties}
      >
        {activeTab >= 0 && (
          <span
            className="app-tabbar-thumb"
            style={{ "--tab-index": String(activeTab) } as CSSProperties}
            aria-hidden="true"
          />
        )}
        {tabs.map((item) => {
          const on = item.match(currentRoute);
          const Icon = item.icon;
          return (
            <a
              key={item.path}
              href={p(item.path, locale)}
              aria-current={on ? "page" : undefined}
              className={cx(
                "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 py-2 text-[10px] leading-none transition-colors",
                on ? "font-semibold text-accent" : "text-muted-foreground",
              )}
            >
              <Icon className="h-[19px] w-[19px] shrink-0" strokeWidth={on ? 2.1 : 1.7} />
              <span className="truncate">{item.label}</span>
            </a>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-label={en ? "More" : "更多"}
          aria-haspopup="dialog"
          className={cx(
            "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 py-2 text-[10px] leading-none transition-colors",
            moreOpen ? "font-semibold text-accent" : "text-muted-foreground",
          )}
        >
          <MoreHorizontal className="h-[19px] w-[19px] shrink-0" strokeWidth={moreOpen ? 2.1 : 1.7} />
          <span className="truncate">{en ? "More" : "更多"}</span>
        </button>
      </nav>

      {/* ==================== 手机：「更多」抽屉 ==================== */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={en ? "More" : "更多"}>
          <button
            type="button"
            aria-label={en ? "Close" : "关闭"}
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 h-full w-full bg-black/35 animate-fade-in"
          />
          <div className="absolute inset-x-0 bottom-0 max-h-[82dvh] overflow-y-auto rounded-t-[22px] border-t border-border bg-background px-4 pb-[calc(18px+env(safe-area-inset-bottom,0px))] pt-3 shadow-[0_-18px_44px_-20px_rgb(9_9_11/0.4)]">
            <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-foreground/15" aria-hidden="true" />
            <div className="mb-1 flex items-center justify-between px-1">
              <p className="font-display text-[15px] font-bold text-foreground">{en ? "All sections" : "全部栏目"}</p>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label={en ? "Close" : "关闭"}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <MoreSection
              title={en ? "Create" : "创作"}
              items={[
                { href: p("/analyze/", locale), icon: WandSparkles, label: en ? "Analyze a site" : "AI 站点速读" },
                { href: p("/submit/", locale), icon: Plus, label: translate(dict, "nav.submit") },
                { href: p("/my-products/", locale), icon: Package, label: en ? "My products" : "我的产品" },
                { href: p("/wallet/", locale), icon: Wallet, label: en ? "My wallet" : "我的钱包" },
              ]}
              onNavigate={() => setMoreOpen(false)}
            />

            <MoreSection
              title={en ? "Explore" : "更多"}
              items={[
                { href: p("/mcp/", locale), icon: PlugZap, label: "MCP" },
                { href: p("/docs/", locale), icon: FileCode2, label: en ? "Developer docs" : "开发者文档" },
                { href: p("/about/", locale), icon: Info, label: translate(dict, "footer.about") },
                { href: p("/help/", locale), icon: UserRound, label: en ? "Help & feedback" : "帮助与反馈" },
                { href: p("/privacy/", locale), icon: ShieldCheck, label: translate(dict, "footer.privacy") },
              ]}
              onNavigate={() => setMoreOpen(false)}
            />

            {/* 顶栏腾出来的两个控件放这里：语言切换（有英文版时才给）与安装到桌面。
                只放两个裸图标的话不知道是干什么的，加一行说明。 */}
            <div className="mt-4 flex items-center gap-2 border-t border-border pt-3">
              <span className="text-[12px] text-muted-foreground">{en ? "Language & install" : "语言与安装"}</span>
              <div className="ml-auto flex items-center gap-1.5">
                {!noEn && <LangButton locale={locale} currentRoute={currentRoute} />}
                <InstallApp locale={locale} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 全站搜索浮层 */}
      {searchOpen && <SearchDialog index={searchIndex} locale={locale} onClose={() => setSearchOpen(false)} />}
    </>
  );
}

/* ---------------- 「更多」抽屉里的一组入口 ---------------- */

function MoreSection({
  title, items, onNavigate,
}: {
  title: string;
  items: { href: string; icon: typeof Compass; label: string }[];
  onNavigate: () => void;
}) {
  return (
    <div className="mt-3">
      <p className="px-1 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        {title}
      </p>
      <div className="grid grid-cols-2 gap-1.5">
        {items.map(({ href, icon: Icon, label }) => (
          <a
            key={href}
            href={href}
            onClick={onNavigate}
            className="flex min-w-0 items-center gap-2 rounded-[10px] border border-border bg-card px-2.5 py-2.5 text-[13px] font-medium text-foreground/85 transition-colors active:bg-secondary"
          >
            <Icon className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
            <span className="truncate">{label}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

/* ---------------- 头像 ---------------- */

function Avatar({ user, size = 32 }: { user: AuthUser; size?: number }) {
  const src = avatarOf(user);
  if (src) {
    return <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />;
  }
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-secondary font-display text-[12px] font-bold uppercase text-foreground"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {(user.displayName || user.login).slice(0, 1)}
    </span>
  );
}

/* ---------------- 账号菜单（桌面侧栏 / 手机顶栏共用） ---------------- */

function UserMenuItems({
  user, locale, en, onNavigate,
}: {
  user: AuthUser; locale: Locale; en: boolean; onNavigate: () => void;
}) {
  return (
    <>
      <div className="border-b border-border px-3 py-2">
        <p className="truncate text-[13px] font-bold text-foreground">{user.displayName || user.login}</p>
        {user.email && <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>}
      </div>
      <a
        href={p("/my-submissions/", locale)}
        onClick={onNavigate}
        className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
      >
        <UserRound className="h-3.5 w-3.5" /> {en ? "My account" : "个人中心"}
      </a>
      <a
        href={p("/my-products/", locale)}
        onClick={onNavigate}
        className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
      >
        <Package className="h-3.5 w-3.5" /> {en ? "My products" : "我的产品"}
      </a>
      <a
        href={p("/wallet/", locale)}
        onClick={onNavigate}
        className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
      >
        <Wallet className="h-3.5 w-3.5" /> {en ? "My wallet" : "我的钱包"}
      </a>
      <a
        href={p("/ads/mine/", locale)}
        onClick={onNavigate}
        className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
      >
        <Megaphone className="h-3.5 w-3.5" /> {en ? "My slots" : "我的赞助"}
      </a>
      <a
        href={p("/events/mine/", locale)}
        onClick={onNavigate}
        className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
      >
        <CalendarDays className="h-3.5 w-3.5" /> {en ? "My events" : "我的活动"}
      </a>
      <a
        href={p("/account/", locale)}
        onClick={onNavigate}
        className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
      >
        <UserCog className="h-3.5 w-3.5" /> {translate(getDict(locale), "nav.account")}
      </a>
      {user.isAdmin && (
        <a
          href={p("/guanli/")}
          onClick={onNavigate}
          className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
        >
          <ShieldCheck className="h-3.5 w-3.5" /> {en ? "Admin" : "管理后台"}
        </a>
      )}
      <button
        type="button"
        onClick={() => { onNavigate(); void logout().then(() => window.location.reload()); }}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-foreground/80 hover:bg-secondary hover:text-destructive"
      >
        <LogOut className="h-3.5 w-3.5" /> {en ? "Log out" : "退出登录"}
      </button>
    </>
  );
}

/* ---------------- 侧栏底部辅助控件 ---------------- */

function IconButton({
  label, onClick, children, ariaPressed,
}: {
  label: string; onClick: () => void; children: React.ReactNode; ariaPressed?: boolean;
}) {
  return (
    <button
      type="button" onClick={onClick} aria-label={label} title={label}
      aria-pressed={ariaPressed}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-border bg-card text-foreground/70 transition-colors hover:border-foreground/30 hover:text-foreground"
    >
      {children}
    </button>
  );
}

function LangButton({ locale, currentRoute }: { locale: Locale; currentRoute: string }) {
  const other: Locale = locale === "zh" ? "en" : "zh";
  const target = p(currentRoute, other);
  return (
    <a
      href={target}
      onClick={() => { try { localStorage.setItem("solhub:lang", other); } catch {} }}
      aria-label={other === "en" ? "Switch to English" : "切换到中文"}
      title={other === "en" ? "Switch to English" : "切换到中文"}
      /* lang-btn：只有中文版的页面（<html data-no-en>）用 CSS 隐藏它，
         否则点一下就会跳到不存在的英文地址（404）。 */
      className="lang-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-border bg-card text-foreground/70 transition-colors hover:border-foreground/30 hover:text-foreground"
    >
      <Languages className="h-3.5 w-3.5" aria-hidden="true" />
    </a>
  );
}

function ThemeButton({ en = false }: { en?: boolean }) {
  const toggle = () => {
    const root = document.documentElement;
    /* 直接读 DOM 而不是 React state：桌面侧栏与手机顶栏是同一个按钮的两个实例，
       各自持 state 会不同步（切了手机那个，窗口拉宽后桌面那个还显示旧图标）。 */
    const next = !root.classList.contains("dark");

    const apply = () => {
      if (next) root.classList.add("dark"); else root.classList.remove("dark");
      /* glisse 组件按 data-theme 取配色，必须跟着一起切，否则玻璃控件不跟随主题 */
      root.setAttribute("data-theme", next ? "dark" : "light");
      try { localStorage.setItem("solhub:theme", next ? "dark" : "light"); } catch {}
      /* 手机地址栏/状态栏跟着切，否则深色页面顶上会挂一条白条 */
      const tc = document.querySelector('meta[name="theme-color"]');
      if (tc) tc.setAttribute("content", next ? "#0a0908" : "#ffffff");
    };

    /* 用 View Transition 给整页做「从左到右擦除」：CSS 里把新快照 clip-path 从
       inset(0 100% 0 0) 展开到 0。整页快照意味着渐变、伪元素、玻璃背景一起切，
       不会出现「内容变深了侧栏还是白的」这种不同步。
       Firefox 尚无 startViewTransition，退回逐元素 transition。 */
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const vt = (document as Document & {
      startViewTransition?: (cb: () => void) => { finished: Promise<void> };
    }).startViewTransition;
    if (vt && !reduce) {
      root.classList.add("theme-wipe", next ? "theme-wipe-to-dark" : "theme-wipe-to-light");
      const t = vt.call(document, apply);
      t.finished.finally(() => root.classList.remove("theme-wipe", "theme-wipe-to-dark", "theme-wipe-to-light"));
      return;
    }

    /* 降级路径：逐元素过渡（渐变/伪元素无法插值，但至少颜色是渐变的） */
    root.classList.add("theme-transition");
    apply();
    window.setTimeout(() => root.classList.remove("theme-transition"), 350);
  };
  /* 两个图标同时渲染，由 html.dark 的 CSS 决定显隐：
     首帧（含 island SSR / hydrate 之前）就是正确图标，不会闪一下月亮。 */
  return (
    <IconButton label={en ? "Toggle dark / light theme" : "切换深浅主题"} onClick={toggle}>
      <Sun className="theme-icon-sun h-3.5 w-3.5" aria-hidden="true" />
      <Moon className="theme-icon-moon h-3.5 w-3.5" aria-hidden="true" />
    </IconButton>
  );
}

/* ---------------- 搜索浮层 ---------------- */

function SearchDialog({
  index, locale, onClose,
}: {
  index: SearchIndexEntry[]; locale: Locale; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [results, setResults] = useState<SearchIndexEntry[]>([]);
  const dict = getDict(locale);
  const en = locale === "en";
  const hasQuery = query.trim().length > 0;
  /* 索引只有产品：没有命中时，回车直接去产品页带着关键词搜 */
  const fallbackHref = `${p("/launches/", locale)}?q=${encodeURIComponent(query.trim())}`;

  useEffect(() => { inputRef.current?.focus(); }, []);
  /* 底栏写着「Esc 关闭」，就必须真的能关。
     监听挂在 document 上：焦点可能在结果链接上，按键未必落在 input 里。 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    setResults(searchIndex(query, index, locale).slice(0, 24));
    setActive(0);
  }, [query, index, locale]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, Math.max(results.length - 1, 0))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const t = results[active];
      if (t) window.location.href = p(t.href, locale);
      else if (hasQuery) window.location.href = fallbackHref;
    }
  };

  return (
    <div className="fixed inset-0 z-50 animate-fade-in" role="dialog" aria-modal="true">
      <div className="absolute inset-0 glass-scrim" onClick={onClose} aria-hidden="true" />
      {/* app-search-layer：桌面端把浮层起点让到侧栏右侧，让搜索框在内容区居中，
          而不是相对整个视口居中（否则会明显偏左，像和侧栏抢位置） */}
      <div className="app-search-layer absolute inset-x-0 top-0 mx-auto w-full max-w-2xl px-4 pt-16 sm:pt-24">
        <div className="animate-dialog-in glass-sheet overflow-hidden rounded-[24px]">
          <div className="flex items-center gap-2 border-b border-border px-4">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={inputRef} value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown} type="text"
              placeholder={translate(dict, "search.placeholder")}
              /* 16px 防 iOS 聚焦放大；w-0 + min-w-0 + flex-1 让输入框宽度完全由 flex
                 分配，不会因为固有宽度把右侧清空按钮挤出容器 */
              className="h-12 w-0 min-w-0 flex-1 bg-transparent text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-[15px]"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-secondary">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="max-h-[60dvh] overflow-y-auto py-2">
            {!hasQuery && (
              <div className="px-4 py-7 text-center">
                <p className="text-sm text-muted-foreground">{translate(dict, "search.hint")}</p>
                <p className="mt-1.5 text-[11px] text-muted-foreground/70">{translate(dict, "search.hintTips")}</p>
              </div>
            )}
            {hasQuery && results.length === 0 && (
              <div className="px-4 py-7 text-center">
                <p className="text-sm text-muted-foreground">{translate(dict, "search.emptyTitle", { q: query.trim() })}</p>
                <a href={fallbackHref} className="mt-2 inline-block text-[12px] text-accent hover:underline">
                  {en ? "Search products with this keyword →" : "带着这个关键词去产品页搜 →"}
                </a>
              </div>
            )}
            {results.map((r, i) => (
              <a
                key={r.slug}
                href={p(r.href, locale)}
                onMouseEnter={() => setActive(i)}
                className={cx("mx-1.5 flex items-center justify-between gap-3 rounded-[6px] px-2.5 py-2", active === i ? "bg-secondary" : "hover:bg-secondary/50")}
              >
                <span className="min-w-0">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{r.name}</span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{r.description}</span>
                </span>
                {/* 320px 下分类名会把标题挤成「document-sk…」，竖屏先让位给名称 */}
                <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{r.categoryName}</span>
              </a>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
            <span>{translate(dict, "search.shortcut")}</span>
            <span className="flex items-center gap-2">
              <span className="hidden sm:inline">{translate(dict, "search.localNote")}</span>
              {hasQuery && (
                <a href={fallbackHref} className="text-accent hover:underline">
                  {en ? "See all results →" : "查看全部结果 →"}
                </a>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

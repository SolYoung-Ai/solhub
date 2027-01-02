import { useEffect, useRef, useState } from "react";
import type { ComponentType, FocusEvent as ReactFocusEvent, MouseEvent as ReactMouseEvent, SVGProps } from "react";
import {
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  CircleHelp,
  Globe,
  ListChecks,
  LogOut,
  Moon,
  MoreHorizontal,
  Search,
  ShieldCheck,
  Sun,
  Megaphone,
  UserCog,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import type { SearchIndexEntry } from "@/data/types";
import InstallApp from "@/components/InstallApp";
import {
  NavAssistant,
  NavBell,
  NavDiscover,
  NavEvents,
  NavMcp,
  NavPlus,
  NavProducts,
  NavSearch,
  NavUser,
} from "@/components/NavIcons";
import Avatar from "@/components/Avatar";
import { searchIndex } from "@/lib/search";
import { loadSearchIndex, prefetchSearchIndex } from "@/lib/search-data";
import { avatarOf, fetchMe, logout, readCachedMe, subscribeAuth, type AuthUser } from "@/lib/auth";
import { cx } from "@/lib/utils";
import { p } from "@/lib/paths";
import { fetchNotifications } from "@/lib/notifications";
import { LOCALES, getDict, localeMeta, tr, translate, usesEnglishCopy } from "@/i18n";
import type { Locale } from "@/i18n";

interface Props {
  currentRoute: string;
  locale?: Locale;
  /** 这一页只有中文版：不渲染语言切换按钮（点了只会 404） */
  noEn?: boolean;
}

/**
 * 站点导航：桌面左右布局的左侧栏 + 手机端顶栏/底部标签栏。
 *
 * 桌面三档：
 *   ≥1280px  完整侧栏（图标 + 文字，244px），头顶右侧有「收起」按钮；
 *            收起后变 76px 图标栏，按钮翻成「展开」（收起状态记在 localStorage；
 *            用户从图标栏展开是临时展开，鼠标离开侧栏后自动收回）
 *   1024–1279 默认就是图标栏（76px，仅图标，靠 title 提示）
 *   <1024px  顶栏（Logo/搜索/头像）+ 底部标签栏
 *
 * 设计语言沿用 SolHub：白底 + 暖灰描边 + 橙色激活态（不是 X 的黑白反色），
 * 这样侧栏只改变信息架构，不改变品牌观感。
 */
export default function HeaderApp({ currentRoute, locale = "zh", noEn = false }: Props) {
  const [searchOpen, setSearchOpen] = useState(false);
  /* 搜索索引不再走 props（以前每个页面的 island props 里都塞着 175KB 转义后的索引），
     改成打开搜索时按需拉 /search-index.<lang>.json；挂载后空闲预取，
     正常情况点开时已经就绪。null = 还在路上。 */
  const [searchData, setSearchData] = useState<SearchIndexEntry[] | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  /* 登录态确认中：先显示本地缓存用户，未确认前不渲染「登录」入口，
     避免已登录时顶栏同时闪出登录链接和头像。 */
  const [authReady, setAuthReady] = useState(false);
  /* 未读通知数：登录后定时刷新 + 回到标签页时刷新，给社区回访一个触发点 */
  const [unread, setUnread] = useState(0);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  /* 手机顶栏折叠菜单：通知 / 活动 / 任务收进「更多」，避免顶栏图标过挤 */
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  /* 手机底栏：按桌面侧栏的完整顺序铺开，放不下就整条横滑。
     滑块不再按「第几格 × 等分宽度」算 —— 横滑后每格固定宽，
     位置得实测，所以存一个 {x, w}。 */
  const tabbarRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  const dict = getDict(locale);
  /* 新手引导问号只在首页（route === "/"）显示，其它页面不占位 */
  const isHome = currentRoute === "/";
  const isTasks = currentRoute === "/tasks/" || currentRoute.startsWith("/tasks/");
  const en = usesEnglishCopy(locale);

  /* 搜索索引：挂载后空闲预取；真打开搜索时再兜底拉一次（预取可能还没回来） */
  useEffect(() => {
    prefetchSearchIndex(locale);
  }, [locale]);
  useEffect(() => {
    if (!searchOpen || searchData) return;
    let alive = true;
    loadSearchIndex(locale).then((list) => {
      if (alive) setSearchData(list);
    });
    return () => {
      alive = false;
    };
  }, [searchOpen, searchData, locale]);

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
    let alive = true;
    const apply = (u: AuthUser | null) => {
      setUser(u);
      /* 同步首屏预判属性：通知等 auth-only 入口由它控制显隐，避免每次换页都闪一下 */
      try {
        document.documentElement.setAttribute("data-auth", u ? "in" : "out");
      } catch {
        /* 忽略 */
      }
    };
    apply(readCachedMe());
    const load = () => {
      void fetchMe().then((u) => {
        if (!alive) return;
        apply(u);
        setAuthReady(true);
      });
    };
    load();
    const off = subscribeAuth(load);
    return () => {
      alive = false;
      off();
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setUnread(0);
      return;
    }
    let alive = true;
    const loadUnread = () => {
      void fetchNotifications(6000).then((r) => {
        if (alive && r.ok) setUnread(r.unread);
      });
    };
    loadUnread();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") loadUnread();
    }, 60000);
    const onVisible = () => {
      if (document.visibilityState === "visible") loadUnread();
    };
    const onRead = () => setUnread(0);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("solhub:notifications-read", onRead);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("solhub:notifications-read", onRead);
    };
  }, [user?.login]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const close = () => setUserMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [userMenuOpen]);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const close = () => setMobileMoreOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [mobileMoreOpen]);

  /* 导航图标统一用「中性灰 → 橙色」这一套：不在每个栏目上挂一个彩色图标块。
     六个不同的饱和色（蓝/橙/粉/金/青/紫）是之前整站最显眼的「彩色」来源，
     和「白底 + 一个橙」的基调冲突；现在颜色只用来标记当前栏目，不承担装饰。 */
  const NAV: {
    label: string;
    path: string;
    icon: ComponentType<SVGProps<SVGSVGElement>>;
    match: (r: string) => boolean;
  }[] = [
    { label: translate(dict, "nav.discover"), path: "/", icon: NavDiscover, match: (r) => r === "/" },
    { label: translate(dict, "nav.launches"), path: "/launches/", icon: NavProducts, match: (r) => r.startsWith("/launches/") },
    /* 热点占的是原来的赞助位。赞助墙 2026-11 已整体下线（页面、首页板块、
       页脚与账号菜单入口一并移除），恢复时把 src/pages/sponsors/ 一起还原。 */
    /* 官方活动不占主导航：收进搜索下方的工具区（通知按钮上方）。
       /events/ 作为完整活动列表与旧链接入口保留。 */
    /* 开发者：名录从社区里单拎出来成一级入口；任务中心是右上角小图标（/tasks/） */
    { label: translate(dict, "nav.developers"), path: "/developers/", icon: NavUser, match: (r) => r.startsWith("/developers/") },
    /* AI：分析和对话共用一格（2026-12-09 起加对话）。两栏在页内切换。 */
    { label: translate(dict, "nav.analyze"), path: "/chat/", icon: NavAssistant, match: (r) => r.startsWith("/chat/") || r.startsWith("/analyze/") },
    { label: translate(dict, "nav.mcp"), path: "/mcp/", icon: NavMcp, match: (r) => r.startsWith("/mcp/") },
    /* 「我」已从主导航移除（2026-11-26）：和侧栏底部的头像/账号菜单重复，
       个人中心改为只从账号菜单进入，主导航专注内容栏目。 */
  ];

  /* 手机底栏与桌面侧栏共用同一份 NAV：顺序完全一致、一个都不漏。
     更窄的屏可横滑。 */
  const tabs = NAV;
  const activeTab = tabs.findIndex((item) => item.match(currentRoute));

  /* 滑块位置实测：底栏是横滑容器，每格固定宽，不能用「百分比等分」算。
     同时把当前栏目滚进可视区 —— 从分享链接直接进 /chat/ 时，
     底栏能自己滑到那一格，而不是停在最左边。 */
  useEffect(() => {
    const bar = tabbarRef.current;
    const el = activeTab >= 0 ? tabRefs.current[activeTab] : null;
    if (!bar || !el) {
      setThumb(null);
      return;
    }
    const measure = () => {
      const b = bar.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      setThumb({ x: r.left - b.left + bar.scrollLeft, w: r.width });
    };
    measure();
    /* 把当前栏目带进可视区，并对齐到整格起点：直接按像素滚会让左边缘
       露出半格（第一个字被切一半，看着像排版坏了）。按格子宽度取整后，
       左边缘永远是一个完整的栏目。 */
    const barGeo = bar.getBoundingClientRect();
    const contentLeft = el.getBoundingClientRect().left - barGeo.left + bar.scrollLeft;
    const unit = el.offsetWidth || 1;
    const pad = 10;
    if (contentLeft < bar.scrollLeft + pad) {
      bar.scrollLeft = 0;
    } else if (contentLeft + unit > bar.scrollLeft + bar.clientWidth - pad) {
      const target = contentLeft + unit - bar.clientWidth + pad;
      bar.scrollLeft = Math.max(0, Math.ceil(target / unit) * unit);
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [activeTab, currentRoute]);

  useEffect(() => {
    const onOpen = () => setSearchOpen(true);
    window.addEventListener("solhub:open-search", onOpen);
    return () => window.removeEventListener("solhub:open-search", onOpen);
  }, []);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        setMobileMoreOpen(false);
        setUserMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [searchOpen]);

  const displayName = user ? user.displayName || user.login : "";
  const handle = user ? user.handle || user.login : "";

  /* 侧栏收起 / 展开：只把状态写到 <html data-nav>，宽度与文字显隐交给 CSS。
     这样不必为布局加 React 状态 —— 静态站每次跳页都是整页刷新，
     若靠状态驱动，首帧会先按默认宽度渲染再跳到用户选的那档，明显闪一下。
     手动展开是「临时展开」：不写完整态到 localStorage，等鼠标离开侧栏后自动收回图标栏。 */
  const navTempExpandedRef = useRef(false);
  const toggleNav = () => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    /* 带左赞助栏的页面在 1280–1699 会自动收起主导航（CSS 按 data-left-rail 判断），
       此时点击应先展开成 full；已手动展开过则点一下收回 rail。 */
    const autoCollapsed =
      root.hasAttribute("data-left-rail") &&
      root.getAttribute("data-nav") !== "full" &&
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1280px) and (max-width: 1699.98px)").matches;
    const currentlyRail = root.getAttribute("data-nav") === "rail" || autoCollapsed;
    if (currentlyRail) {
      root.setAttribute("data-nav", "full");
      navTempExpandedRef.current = true;
      try {
        /* 临时展开不持久化：刷新 / 跳页后回到收起态，避免整页一直撑着展开栏 */
        localStorage.setItem("solhub:nav", "rail");
      } catch {
        /* 隐私模式 / 存储被禁：本次会话内仍然生效 */
      }
      return;
    }
    root.setAttribute("data-nav", "rail");
    navTempExpandedRef.current = false;
    try {
      localStorage.setItem("solhub:nav", "rail");
    } catch {
      /* 隐私模式 / 存储被禁：本次会话内仍然生效 */
    }
  };

  /* 兼容旧版本留下的 localStorage="full"：带左栏的 1280–1699 页面里完整态本就是临时展开，
     鼠标离开侧栏时同样收回 rail。 */
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const root = document.documentElement;
    if (root.getAttribute("data-nav") !== "full") return;
    const autoRailWidth = window.matchMedia("(min-width: 1280px) and (max-width: 1699.98px)").matches;
    if (root.hasAttribute("data-left-rail") && autoRailWidth) {
      navTempExpandedRef.current = true;
      try {
        if (localStorage.getItem("solhub:nav") === "full") localStorage.setItem("solhub:nav", "rail");
      } catch {
        /* 忽略存储异常 */
      }
    }
  }, []);

  const navToggleLabel = en ? "Collapse / expand navigation" : "收起 / 展开导航栏";

  /* 收起成图标栏时（含 1024–1279、手动 rail、带左栏页面自动收起），
     鼠标悬停 / 键盘聚焦图标显示侧边小字提示；fixed 定位避免被侧栏 overflow 裁切。 */
  const [navTip, setNavTip] = useState<{ label: string; top: number; left: number } | null>(null);

  /* 鼠标离开侧栏时，把用户临时展开的完整栏收回图标栏 */
  const collapseTempNav = () => {
    if (!navTempExpandedRef.current || typeof document === "undefined") return;
    navTempExpandedRef.current = false;
    document.documentElement.setAttribute("data-nav", "rail");
    setNavTip(null);
  };
  const showNavTip = (el: HTMLElement, label: string) => {
    if (typeof window === "undefined" || !label) return;
    const root = document.documentElement;
    const w = window.innerWidth;
    const dataNav = root.getAttribute("data-nav");
    const autoRail =
      root.hasAttribute("data-left-rail") &&
      dataNav !== "full" &&
      w >= 1280 &&
      w <= 1699.98;
    const collapsed = dataNav === "rail" || autoRail || (w >= 1024 && w < 1280);
    if (!collapsed) {
      setNavTip(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    setNavTip({ label, top: Math.round(rect.top + rect.height / 2), left: rect.right + 10 });
  };
  const navTipProps = (label: string) => ({
    onMouseEnter: (e: ReactMouseEvent<HTMLElement>) => showNavTip(e.currentTarget, label),
    onMouseLeave: () => setNavTip(null),
    onFocus: (e: ReactFocusEvent<HTMLElement>) => showNavTip(e.currentTarget, label),
    onBlur: () => setNavTip(null),
  });

  useEffect(() => {
    if (!navTip) return;
    const clear = () => setNavTip(null);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    return () => {
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
    };
  }, [navTip]);

  return (
    <>
      {/* ==================== 桌面：左侧固定栏 ==================== */}
      <aside
        className="app-sidebar sticky top-3 z-40 ml-3 hidden h-[calc(100vh-1.5rem)] shrink-0 flex-col overflow-hidden rounded-[18px] border lg:flex lg:w-[76px] xl:w-[244px]"
        aria-label={en ? "Main navigation" : "主导航"}
        onMouseLeave={collapseTempNav}
      >
        {/* 不要加 overscroll-contain：侧栏是 h-full 的滚动容器，内容不满时
            也会把滚轮事件吞下来且不传给页面 —— 鼠标落在左侧导航上，整页就滚不动。 */}
        <div className="flex h-full min-h-0 flex-col overflow-y-auto px-3 py-5 xl:px-4">
          {/* 头部：Logo 与右侧的「收起导航」按钮同一行（与 logo 持平）；
              收起后 76px 放不下并排，CSS 会把 .side-head 改成竖排，
              按钮落到 logo 正下方再翻成「展开」 */}
          <div className="side-head flex shrink-0 items-center justify-between gap-1">
            <a
              href={p("/", locale)}
              className="group flex items-center justify-center gap-2.5 rounded-[10px] px-1 py-1 xl:justify-start xl:px-2"
              aria-label="SolHub"
            >
              <img src="/solhub-mark.png?v=3" alt="" width={32} height={32} className="logo-wiggle shrink-0" />
              <span className="side-label hidden font-display text-[20px] font-bold leading-none tracking-tight text-foreground xl:block">
                SolHub
              </span>
            </a>

            <button
              type="button"
              onClick={toggleNav}
              title={navToggleLabel}
              aria-label={navToggleLabel}
              className="nav-toggle hidden h-7 w-7 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground xl:inline-flex"
            >
              <ChevronsLeft className="ico-collapse h-4 w-4" strokeWidth={1.75} />
              <ChevronsRight className="ico-expand h-4 w-4" strokeWidth={1.75} />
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
                  {...navTipProps(item.label)}
                  className={cx(
                    "side-row group flex items-center justify-center gap-2.5 rounded-[10px] border px-2 py-[7px] text-[15px] transition-colors xl:justify-start",
                    on
                      ? "border-transparent text-foreground"
                      : "border-transparent text-foreground/60 hover:text-foreground",
                  )}
                >
                  <span
                    className={cx(
                      "flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[10px] transition-colors",
                      on
                        ? "bg-accent/12 text-accent"
                        : "text-foreground/45 group-hover:text-foreground/70",
                    )}
                    aria-hidden="true"
                  >
                    <Icon className="h-[18px] w-[18px]" />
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
            aria-label={en ? "Search" : "搜索"}
            {...navTipProps(en ? "Search" : "搜索")}
            className="side-row group flex items-center justify-center gap-2.5 rounded-[10px] border border-transparent px-2 py-[7px] text-[15px] text-foreground/60 transition-colors hover:bg-secondary/70 hover:text-foreground xl:justify-start"
          >
            <span
              className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[10px] text-foreground/45 transition-colors group-hover:text-foreground/70"
              aria-hidden="true"
            >
              <NavSearch className="h-[18px] w-[18px]" />
            </span>
            <span className="side-label hidden min-w-0 truncate xl:block">{en ? "Search" : "搜索"}</span>
          </button>
          {/* 官方活动：小图标放在通知按钮上方 */}
          <a
            href={p("/events/", locale)}
            aria-label={translate(dict, "nav.events")}
            {...navTipProps(translate(dict, "nav.events"))}
            className="side-row group flex items-center justify-center gap-2.5 rounded-[10px] border border-transparent px-2 py-[7px] text-[15px] text-foreground/60 transition-colors hover:bg-secondary/70 hover:text-foreground xl:justify-start"
          >
            <span
              className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[10px] text-foreground/45 transition-colors group-hover:text-foreground/70"
              aria-hidden="true"
            >
              <NavEvents className="h-[18px] w-[18px]" />
            </span>
            <span className="side-label hidden min-w-0 truncate xl:block">{translate(dict, "nav.events")}</span>
          </a>
          {/* 通知入口始终渲染、用 auth-only 按 html[data-auth] 控制显隐：
              已登录（本地有缓存）首屏直接显示，不等 JS 水合与 /me 返回；
              未登录时隐藏，水合后 /me 确认登录失效会同步把 data-auth 标成 out。 */}
          <a
            href={p("/notifications/", locale)}
            aria-label={en ? "Notifications" : "通知"}
            {...navTipProps(en ? "Notifications" : "通知")}
            className="auth-only side-row group flex items-center justify-center gap-2.5 rounded-[10px] border border-transparent px-2 py-[7px] text-[15px] text-foreground/60 transition-colors hover:bg-secondary/70 hover:text-foreground xl:justify-start"
          >
            <span
              className="relative flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[10px] text-foreground/45 transition-colors group-hover:text-foreground/70"
              aria-hidden="true"
            >
              <NavBell className="h-[18px] w-[18px]" />
              {unread > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[9px] font-bold leading-none text-white">
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </span>
            <span className="side-label hidden min-w-0 truncate xl:block">
              {en ? "Notifications" : "通知"}
              {unread > 0 && <span className="ml-1.5 text-[11px] font-semibold text-accent">{unread}</span>}
            </span>
          </a>

          {/* 主行动：紧跟导航区（对应 X 的「发帖」大按钮位置），
              不压在最底部 —— 底部只留辅助控件和账号，视觉重量更轻 */}
          <div className="mt-4 flex flex-col gap-2">
            {/* 提交产品：主行动，整个侧栏唯一的实心色块 */}
            <a
              href={p("/submit/", locale)}
              aria-label={translate(dict, "nav.submit")}
              {...navTipProps(translate(dict, "nav.submit"))}
              className="side-cta flex h-10 items-center justify-center gap-2 rounded-[10px] bg-accent text-[13px] font-semibold text-accent-foreground transition-colors hover:brightness-95"
            >
              <NavPlus className="h-[17px] w-[17px] shrink-0" />
              <span className="side-label hidden xl:block">{translate(dict, "nav.submit")}</span>
            </a>
          </div>

          {/* 底部：辅助控件 → 账号 */}
          <div className="mt-auto flex flex-col gap-3 pt-6">
            <div className="side-tools flex flex-col items-center gap-1 xl:flex-row xl:gap-1">
              {/* 新手引导不放这里：桌面改为视口右上角浮动入口（见 aside 之后），
                  同一功能不在同屏出现两次 */}
              {!noEn && <LangMenu locale={locale} currentRoute={currentRoute} placement="up" />}
              <ThemeButton en={en} />
              {/* 装到桌面：与主题 / 语言同一排 32px 方块 */}
              <InstallApp locale={locale} />
            </div>

            {/* 账号 */}
            {!authReady && !user ? (
              <span className="h-9" aria-hidden="true" />
            ) : user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setMobileMoreOpen(false); setUserMenuOpen((v) => !v); }}
                  aria-expanded={userMenuOpen}
                  aria-label={displayName}
                  {...navTipProps(displayName)}
                  className="side-row flex w-full items-center justify-center gap-2.5 rounded-[10px] p-1.5 transition-colors hover:bg-secondary xl:justify-start"
                >
                  <Avatar name={user.displayName || user.login} src={avatarOf(user)} className="h-[30px] w-[30px] text-[12px]" />
                  <span className="side-label hidden min-w-0 text-left xl:block">
                    <span className="block truncate text-[13px] font-medium leading-4 text-foreground">{displayName}</span>
                    <span className="block truncate text-[11px] leading-4 text-muted-foreground">@{handle}</span>
                  </span>
                </button>

                {userMenuOpen && (
                  <div
                    className="fixed bottom-[86px] left-3 z-50 w-[228px] glass-sheet overflow-hidden rounded-[18px] py-1 xl:bottom-[92px] xl:left-4 xl:w-[212px]"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <UserMenuItems user={user} locale={locale} en={en} onNavigate={() => setUserMenuOpen(false)} />
                  </div>
                )}
              </div>
            ) : (
              <a
                href={p("/login/", locale)}
                aria-label={translate(dict, "nav.login")}
                {...navTipProps(translate(dict, "nav.login"))}
                className="side-row flex h-9 w-full items-center justify-center gap-2.5 rounded-[10px] p-1.5 text-[13px] font-medium text-foreground/75 transition-colors hover:bg-secondary hover:text-foreground xl:justify-start"
              >
                <NavUser className="h-[17px] w-[17px] shrink-0" />
                <span className="side-label hidden min-w-0 truncate xl:block">{translate(dict, "nav.login")}</span>
              </a>
            )}
          </div>
        </div>
      </aside>

      {/* 桌面：视口右上角浮动入口（任务中心 + 首页的新手引导）。
          手机端顶栏各有一个，这里用 lg 断点二选一，避免同屏出现两份。 */}
      <div className="fixed right-5 top-5 z-40 hidden items-center gap-2 lg:flex">
        <TasksButton en={en} locale={locale} floating active={isTasks} />
        <GuideButton en={en} floating show={isHome} />
      </div>

      {/* ==================== 手机：顶栏 ==================== */}
      <header className="app-topbar sticky top-0 z-40 flex h-[52px] items-center gap-2 px-3 lg:hidden">
        <a href={p("/", locale)} className="group flex items-center gap-2" aria-label="SolHub">
          <img src="/solhub-mark.png?v=3" alt="" width={26} height={26} className="logo-wiggle shrink-0" />
          <span className="font-display text-[17px] font-bold leading-none tracking-tight text-foreground">SolHub</span>
        </a>

        <div className="topbar-tools ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label={en ? "Search" : "搜索"}
            className="icon-btn text-muted-foreground"
          >
            <NavSearch className="h-4 w-4" />
          </button>

          {/* 手机顶栏常驻：搜索 / 新手引导 / 主题 / 语言 / 更多（活动、任务、通知折叠其中） */}
          <GuideButton en={en} show={isHome} />
          <ThemeButton en={en} />
          {!noEn && <LangMenu locale={locale} currentRoute={currentRoute} placement="down" />}

          <div className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setUserMenuOpen(false);
                setMobileMoreOpen((v) => !v);
              }}
              aria-label={en ? "More" : "更多"}
              aria-expanded={mobileMoreOpen}
              aria-haspopup="menu"
              className={`icon-btn relative text-muted-foreground ${mobileMoreOpen ? "!border-border-strong !text-foreground" : ""}`}
            >
              <MoreHorizontal className="h-4 w-4" />
              {unread > 0 && (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent ring-2 ring-background" />
              )}
            </button>
            {mobileMoreOpen && (
              <div
                role="menu"
                className="absolute right-0 top-10 z-50 w-[176px] glass-sheet overflow-hidden rounded-[18px] py-1"
                onClick={(e) => e.stopPropagation()}
              >
                <a
                  href={p("/events/", locale)}
                  role="menuitem"
                  onClick={() => setMobileMoreOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
                >
                  <NavEvents className="h-3.5 w-3.5" aria-hidden="true" />
                  {translate(dict, "nav.events")}
                </a>
                <a
                  href={p("/tasks/", locale)}
                  role="menuitem"
                  onClick={() => setMobileMoreOpen(false)}
                  className={`flex items-center gap-2 px-3 py-2 text-[13px] hover:bg-secondary ${isTasks ? "font-semibold text-accent" : "text-foreground/80"}`}
                >
                  <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                  {en ? "Tasks" : "任务中心"}
                </a>
                <a
                  href={p("/notifications/", locale)}
                  role="menuitem"
                  onClick={() => setMobileMoreOpen(false)}
                  className="auth-only flex items-center justify-between gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
                >
                  <span className="flex items-center gap-2">
                    <NavBell className="h-3.5 w-3.5" aria-hidden="true" />
                    {en ? "Notifications" : "通知"}
                  </span>
                  {unread > 0 && <span className="text-[11px] font-semibold text-accent">{unread > 99 ? "99+" : unread}</span>}
                </a>
              </div>
            )}
          </div>

          {!authReady && !user ? (
            <span className="h-8 w-8 shrink-0" aria-hidden="true" />
          ) : user ? (
            <div className="relative flex h-8 w-8 shrink-0 items-center justify-center">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setMobileMoreOpen(false); setUserMenuOpen((v) => !v); }}
                aria-label={displayName}
                aria-expanded={userMenuOpen}
                className="inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-border"
              >
                <Avatar name={user.displayName || user.login} src={avatarOf(user)} className="h-8 w-8 text-[12px]" />
              </button>
              {userMenuOpen && (
                <div
                  className="absolute right-0 top-10 z-50 w-[220px] glass-sheet overflow-hidden rounded-[18px] py-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  <UserMenuItems user={user} locale={locale} en={en} onNavigate={() => setUserMenuOpen(false)} />
                </div>
              )}
            </div>
          ) : (
            <a
              href={p("/login/", locale)}
              className="icon-btn !w-auto gap-1.5 px-2.5 text-xs font-medium"
            >
              {translate(dict, "nav.login")}
            </a>
          )}
        </div>
      </header>

      {/* ==================== 手机：底部标签栏 ==================== */}
      {/* 与桌面侧栏同一份 NAV、同一个顺序（发现 → 产品 → 社区 → 活动 → 开发者 → 助理 → MCP）。
          7 格等分；当前栏目由上面的 effect 自动滚进可视区。 */}
      <nav
        ref={tabbarRef}
        className="app-tabbar fixed z-40 lg:hidden"
        aria-label={en ? "Main navigation" : "主导航"}
      >
        {thumb && (
          <span
            className="app-tabbar-thumb"
            style={{ left: thumb.x, width: thumb.w }}
            aria-hidden="true"
          />
        )}
        {tabs.map((item, i) => {
          const on = item.match(currentRoute);
          const Icon = item.icon;
          return (
            <a
              key={item.path}
              ref={(el) => { tabRefs.current[i] = el; }}
              href={p(item.path, locale)}
              aria-current={on ? "page" : undefined}
              className={cx(
                /* 等宽交给底栏的 grid（auto-columns: 1fr），这里不再写死 54px，
                   否则 6 格 × 54 在小屏会溢出、在大屏又留一条空 */
                "flex min-w-0 flex-col items-center justify-center gap-1 py-2 text-[11px] leading-none transition-colors",
                on ? "font-semibold text-accent" : "text-muted-foreground",
              )}
            >
              <Icon className="h-[21px] w-[21px] shrink-0" />
              <span className="max-w-full truncate">{item.label}</span>
            </a>
          );
        })}
      </nav>


      {/* 侧栏收起时的图标悬停小字 */}
      {navTip && (
        <div
          className="nav-tip"
          role="tooltip"
          style={{ top: navTip.top, left: navTip.left }}
        >
          {navTip.label}
        </div>
      )}

      {/* 全站搜索浮层 */}
      {searchOpen && (
        <SearchDialog
          index={searchData ?? []}
          loading={searchData === null}
          locale={locale}
          onClose={() => setSearchOpen(false)}
        />
      )}
    </>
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
        href={p("/wallet/", locale)}
        onClick={onNavigate}
        className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
      >
        <Wallet className="h-3.5 w-3.5" /> {en ? "My points" : "我的积分"}
      </a>
      <a
        href={p("/sponsor/mine/", locale)}
        onClick={onNavigate}
        className="flex items-center gap-2 px-3 py-2 text-[13px] text-foreground/80 hover:bg-secondary"
      >
        <Megaphone className="h-3.5 w-3.5" /> {en ? "My slots" : "我的赞助"}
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
      className="icon-btn"
    >
      {children}
    </button>
  );
}

/** 新手引导回看入口：发事件让全站的 WelcomeDialog 打开，不改 localStorage。
 *  floating=true 时是桌面视口右上角的悬浮圆钮（手机顶栏已有一个，lg 断点二选一）。 */
function GuideButton({ en = false, floating = false, show = true }: { en?: boolean; floating?: boolean; show?: boolean }) {
  if (!show) return null;
  const label = en ? "Quick guide" : "新手引导";
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event("solhub:open-onboarding"))}
      aria-label={label}
      title={label}
      className={
        floating
          ? "flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-foreground/70 shadow-[0_2px_12px_rgb(0_0_0/0.10)] transition-colors hover:border-foreground/30 hover:text-foreground"
          : "icon-btn"
      }
    >
      <CircleHelp className={floating ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden="true" />
    </button>
  );
}

/** 任务中心入口：与新手引导同款的小圆钮，放在它旁边。 */
function TasksButton({
  en = false,
  locale = "zh",
  floating = false,
  active = false,
}: {
  en?: boolean;
  locale?: Locale;
  floating?: boolean;
  active?: boolean;
}) {
  const label = en ? "Tasks" : "任务中心";
  return (
    <a
      href={p("/tasks/", locale)}
      aria-label={label}
      title={label}
      aria-current={active ? "page" : undefined}
      className={
        floating
          ? `flex h-9 w-9 items-center justify-center rounded-full border bg-card shadow-[0_2px_12px_rgb(0_0_0/0.10)] transition-colors ${
              active
                ? "border-accent/45 text-accent"
                : "border-border text-foreground/70 hover:border-foreground/30 hover:text-foreground"
            }`
          : `icon-btn ${active ? "text-accent" : "text-muted-foreground"}`
      }
    >
      <ListChecks className={floating ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden="true" />
    </a>
  );
}

/**
 * 语言切换：五语下拉，不是「中英互切」的二选一。
 *
 * 设计取舍（2026-12-18 改版）：
 * - 触发按钮换成「地球 + 当前语言母语简称 + 下拉箭头」的胶囊：
 *   地球是语言 / 地区入口的国际通用符号（Apple、Chrome、Wikipedia 的语言切换都用它），
 *   再并上当前语言的母语名称（中文 / EN / 日本語 / 한국어 / 繁體），
 *   任何国家的人都能一眼看懂「这是语言」以及「现在是什么语言」。
 *   之前单独一个「文A」在 14px 下像「丈A」，辨识度反而更低。
 * - 文字与箭头只在有空间时出现：手机 <640 只留地球（地球本身已足够辨认），
 *   640–1023 手机顶栏带文字；1024–1279 桌面侧栏折叠成图标栏时同样收成地球；
 *   ≥1280 侧栏展开才带文字与箭头 —— 宽度不会把工具栏顶乱。
 * - 菜单里每一行用**语言自称**（简体中文 / 繁體中文 / English / 日本語 / 한국어），
 *   用户只认得自己那行文字，写「日语」而不写「日本語」反而找不到。
 * - 当前语言打勾而不是高亮整行：高亮在浅色卡片上容易看成「悬停态」。
 * - 点击时把语言写进 localStorage，之后访问任何页面都会被 BaseLayout 的启动脚本
 *   带到对应语言版本（这就是「全局切换」的实现方式）。
 */
function LangMenu({
  locale,
  currentRoute,
  placement = "down",
}: {
  locale: Locale;
  currentRoute: string;
  /** up：桌面侧栏在页面底部，菜单向上展开；down：手机顶栏向下展开 */
  placement?: "up" | "down";
}) {
  const [open, setOpen] = useState(false);
  /* 侧栏菜单用 fixed 定位锚到按钮上方：.app-sidebar 是 overflow-hidden，
     absolute 菜单在收起态（76px 图标栏）会被裁掉大半；fixed 才能浮到栏外。
     与账号菜单（UserMenuItems）用的是同一套做法。 */
  const [anchor, setAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const current = localeMeta(locale);

  const measure = () => {
    const el = wrapRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    /* 侧栏收起成 76px 图标栏时，菜单要落在图标栏右侧（否则会盖住图标栏）；
       展开态直接对齐按钮左边缘，与侧栏左内边距对齐 */
    const sidebar = el.closest(".app-sidebar")?.getBoundingClientRect();
    const left = sidebar && sidebar.width < 120 ? sidebar.right + 8 : r.left;
    const menuWidth = 184;
    setAnchor({
      left: Math.max(8, Math.min(left, window.innerWidth - menuWidth - 8)),
      bottom: window.innerHeight - r.top + 6,
    });
  };

  useEffect(() => {
    if (!open || placement !== "up") return;
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open, placement]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const label = tr(
    locale,
    "切换语言",
    "Change language",
    "言語を切り替え",
    "언어 변경",
    "切換語言",
  );

  return (
    <div ref={wrapRef} className="lang-btn relative shrink-0">
      <button
        type="button"
        onClick={() => {
          if (!open && placement === "up") measure();
          setOpen((v) => !v);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label} · ${current.native}`}
        title={`${label} · ${current.native}`}
        className="icon-btn !w-auto min-w-8 justify-center gap-1.5 px-2 data-[open=true]:border-border-strong data-[open=true]:text-foreground sm:px-2.5 lg:px-2 xl:px-2.5"
        data-open={open}
      >
        <Globe className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span className="lang-label hidden text-[11.5px] font-medium leading-none tracking-wide sm:inline lg:hidden xl:inline">
          {current.short}
        </span>
        <ChevronDown
          className={cx(
            "lang-chevron hidden h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-200 sm:block lg:hidden xl:block",
            open && "rotate-180",
          )}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={label}
          style={placement === "up" && anchor ? { left: anchor.left, bottom: anchor.bottom } : undefined}
          className={cx(
            "z-50 w-[184px] overflow-hidden rounded-[12px] border border-border bg-card p-1 shadow-[0_12px_32px_-12px_rgb(9_9_11/0.28)]",
            /* 侧栏在底部：fixed 锚到按钮上方，不受侧栏 overflow 裁切；
               手机顶栏在上方：贴着按钮向下开 */
            placement === "up" ? "fixed" : "absolute right-0 top-[calc(100%+6px)]",
          )}
        >
          {/* 菜单抬头也放一枚地球：点开后第一眼就能确认这是语言选择，
              哪怕不认识当前语言也能靠图标判断 */}
          <p className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-1 text-[11px] font-medium text-muted-foreground">
            <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
            {label}
          </p>
          <div className="mb-0.5 h-px bg-border" aria-hidden="true" />
          {LOCALES.map((l) => {
            const active = l.code === locale;
            return (
              <a
                key={l.code}
                href={p(currentRoute, l.code)}
                role="menuitemradio"
                aria-checked={active}
                title={l.english}
                onClick={() => {
                  try {
                    localStorage.setItem("solhub:lang", l.code);
                  } catch {
                    /* 隐私模式下 localStorage 不可用，跳转本身仍然有效 */
                  }
                  setOpen(false);
                }}
                className={cx(
                  "flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[12.5px] transition-colors",
                  active
                    ? "font-semibold text-foreground"
                    : "text-foreground/75 hover:bg-secondary hover:text-foreground",
                )}
              >
                <span className="truncate">{l.native}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />}
              </a>
            );
          })}
        </div>
      )}
    </div>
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

    /* 普通深浅色切换：直接切换，不做过渡动画，避免中途出现低对比度的混色帧 */
    apply();
  };
  /* 两个图标同时渲染，由 html.dark 的 CSS 决定显隐：
     首帧（含 island SSR / hydrate 之前）就是正确图标，不会闪一下月亮。 */
  return (
    <IconButton label={en ? "Toggle dark / light theme" : "切换深浅主题"} onClick={toggle}>
      <Sun className="theme-icon-sun h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
      <Moon className="theme-icon-moon h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
    </IconButton>
  );
}

/* ---------------- 搜索浮层 ---------------- */

function SearchDialog({
  index, locale, onClose, loading = false,
}: {
  index: SearchIndexEntry[]; locale: Locale; onClose: () => void; loading?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [results, setResults] = useState<SearchIndexEntry[]>([]);
  const dict = getDict(locale);
  const en = usesEnglishCopy(locale);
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
        <div className="animate-dialog-in glass-sheet overflow-hidden rounded-[18px]">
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
              <button type="button" onClick={() => setQuery("")} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary">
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
            {/* 索引是按需加载的：还在路上时不能显示「没有匹配」，否则用户会以为真没结果 */}
            {hasQuery && loading && results.length === 0 && (
              <div className="px-4 py-7 text-center">
                <p className="text-sm text-muted-foreground">{en ? "Loading index…" : "正在加载索引…"}</p>
              </div>
            )}
            {hasQuery && !loading && results.length === 0 && (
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
                className={cx("mx-1.5 flex items-center justify-between gap-3 rounded-[10px] px-2.5 py-2", active === i ? "bg-secondary" : "hover:bg-secondary/50")}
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

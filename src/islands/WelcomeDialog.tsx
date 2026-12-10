import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Compass,
  Languages,
  Package,
  PlugZap,
  Sparkles,
  X,
} from "lucide-react";
import { p, stripBase } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 新手引导：六步轮播，每步只讲一件事 + 一个直达按钮。
 *
 * 2026-12-09 起**不再首次访问自动弹出**：弹窗会盖住首屏，老用户也觉得打扰，
 * 现在只从右上角问号（手机在顶栏）主动打开，事件 solhub:open-onboarding。
 * 频控键 localStorage["solhub:onboard:v1"] 仍保留（点开一次就记 done），
 * 但不再用于决定是否自动弹。
 */
const STORE_KEY = "solhub:onboard:v1";
const OPEN_EVENT = "solhub:open-onboarding";
/** 技术负责人邮箱：任何与站内相关的问题都可以直接发到这里（引导最后一步展示） */
const CONTACT_EMAIL = "solyoungwork@qq.com";

type Step = {
  icon: typeof Compass;
  zh: { title: string; body: string; chips: string[]; cta: string };
  en: { title: string; body: string; chips: string[]; cta: string };
  path: string;
};

const STEPS: Step[] = [
  {
    icon: Compass,
    zh: {
      title: "发现好产品与在线工具",
      body: "聚合独立开发者做的网站和工具，分类浏览、搜索、收藏，不用到处找。开发者与产品更新也在这里。",
      chips: ["100+ 产品", "在线工具箱", "开发者名录"],
      cta: "浏览产品",
    },
    en: {
      title: "Discover products and online tools",
      body: "Websites and tools built by independent developers, all in one place — browse by category, search and save. Live headlines and the community hub are here too.",
      chips: ["100+ products", "Online toolbox", "Live headlines"],
      cta: "Explore products",
    },
    path: "/launches/",
  },
  {
    icon: Package,
    zh: {
      title: "收录你的产品",
      body: "提交网站或在线工具，链接能打开就自动上线。验证邮箱并上架 1 个产品，开发者黄V自动点亮。",
      chips: ["提交即上线", "黄V认证", "可后台编辑"],
      cta: "提交产品",
    },
    en: {
      title: "List your product",
      body: "Submit a website or an online tool — if the link opens, it goes live. Verify your email and publish one product to light up your developer badge.",
      chips: ["Instant listing", "Developer badge", "Editable anytime"],
      cta: "Submit a product",
    },
    path: "/submit/",
  },
  {
    icon: Sparkles,
    zh: {
      title: "让更多人看到你",
      body: "SolHub 本身就是聚合站，访客会长期收藏回来逛。想提升曝光，可以用积分买赞助卡，全站右栏展示，每周 300 积分。",
      chips: ["自带流量", "赞助卡全站展示", "300 积分/周"],
      cta: "了解赞助卡",
    },
    en: {
      title: "Get seen by more people",
      body: "SolHub is a discovery hub people bookmark and come back to. For extra exposure, use points to put a sponsor card in the site-wide rail — 300 points per week.",
      chips: ["Built-in audience", "Site-wide rail", "300 pts / week"],
      cta: "See sponsor cards",
    },
    path: "/ads/",
  },
  {
    icon: Sparkles,
    zh: {
      title: "一个对话框解决运营问题",
      body: "助理是一个对话框：贴网址帮你看站点怎么定位，也能直接写出各平台文案，还能查站内规则和你的积分。每天 10 条免费。",
      chips: ["站点诊断", "多平台文案", "每天 10 条免费"],
      cta: "试试助理",
    },
    en: {
      title: "One chat for everything",
      body: "The Assistant is a single chat: paste a URL for a site review, get ready-to-post copy for each platform, or ask about site rules and your points. 10 free messages a day.",
      chips: ["Site review", "Multi-platform copy", "10 free daily"],
      cta: "Try the Assistant",
    },
    path: "/chat/",
  },
  {
    icon: CalendarDays,
    zh: {
      title: "连接开发者社区",
      body: "活动页有官方招募、比赛和线下聚会，你也可以自己发起一场，审核通过后公开报名。",
      chips: ["官方招募", "比赛与聚会", "自己发起活动"],
      cta: "看看活动",
    },
    en: {
      title: "Meet the developer community",
      body: "Official recruiting, contests and meetups — or start your own event and open sign-ups once it's approved.",
      chips: ["Recruiting", "Contests & meetups", "Host your own"],
      cta: "See events",
    },
    path: "/events/",
  },
  {
    icon: PlugZap,
    zh: {
      title: "更多玩法：接入 MCP",
      body: "官方 MCP 让 Claude、Cursor 等 AI 客户端直接搜产品库和开发者，登录后还能代你提交产品，不用打开网页。",
      chips: ["AI 客户端直连", "搜产品与开发者", "登录后代提交"],
      cta: "了解 MCP",
    },
    en: {
      title: "More: connect your AI tools",
      body: "Our official MCP lets Claude, Cursor and other AI clients search products, headlines and developers — and submit on your behalf once you're signed in. No browser needed.",
      chips: ["AI client access", "Search products & developers", "Submit from your client"],
      cta: "Learn about MCP",
    },
    path: "/mcp/",
  },
];

function ContactLine({ en }: { en: boolean }) {
  return (
    <p className="mb-4 rounded-[10px] border border-border bg-secondary/40 px-3.5 py-3 text-[12px] leading-6 text-muted-foreground">
      {en ? "Anything else on your mind? Email the maintainer — " : "还有什么想问的？直接发邮件给技术负责人 —— "}
      <a href={`mailto:${CONTACT_EMAIL}`} className="font-medium text-foreground underline decoration-accent/50 underline-offset-2">
        {CONTACT_EMAIL}
      </a>
      {en ? ". Product questions, listing issues, bugs or ideas are all welcome." : "。产品使用、收录问题、bug 或建议都可以问。"}
    </p>
  );
}

export default function WelcomeDialog({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  const finish = (markSeen = true) => {
    setOpen(false);
    if (markSeen) {
      try { localStorage.setItem(STORE_KEY, "done"); } catch { /* 隐私模式下不落盘也可 */ }
    }
  };

  useEffect(() => {
    /* 侧栏/顶栏的问号按钮通过事件打开；不再做首次访问自动弹出 */
    const onOpen = () => { setStep(0); setOpen(true); };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") finish(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const s = STEPS[step];
  const Icon = s.icon;
  const copy = en ? s.en : s.zh;
  const last = step === STEPS.length - 1;

  /**
   * 弹窗里的语言开关：首次打开站的可能是英语用户，不能让人先被中文劝退。
   * 跳到「另一种语言」的同一页（保留 query 与 hash），并记下 solhub:lang，
   * 与侧栏那个语言按钮行为一致。切换后新页面仍会再弹一次对应语言的引导。
   */
  const switchLang = () => {
    const other: Locale = en ? "zh" : "en";
    try { localStorage.setItem("solhub:lang", other); } catch { /* 隐私模式忽略 */ }
    let href = p("/", other);
    try {
      const route = stripBase(window.location.pathname) || "/";
      href = p(route + (window.location.search || ""), other) + (window.location.hash || "");
    } catch { /* 取不到路径就回首页 */ }
    window.location.href = href;
  };

  return (
    <div className="fixed inset-0 z-[60] animate-fade-in" role="dialog" aria-modal="true" aria-label={en ? "Welcome guide" : "新手引导"}>
      <div className="glass-scrim absolute inset-0 backdrop-blur-[3px]" onClick={() => finish(false)} aria-hidden="true" />
      <div className="absolute inset-0 overflow-y-auto overscroll-contain">
        <div className="flex min-h-full items-center justify-center px-4 py-6">
          <div className="animate-dialog-in relative w-full max-w-[600px] rounded-[18px] border border-border bg-card p-6 shadow-2xl sm:p-8">
            {/* 右上角：语言切换 + 页码 + 关闭。三者排成一行，
                不再用 absolute 定位关闭按钮（会压住页码）。 */}
            <div className="mb-5 flex items-center justify-between gap-3">
              <span className="min-w-0 truncate font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-accent">
                SolHub · {en ? "Quick guide" : "新手引导"}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={switchLang}
                  aria-label={en ? "切换到中文" : "Switch to English"}
                  title={en ? "切换到中文" : "Switch to English"}
                  className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-card px-2 text-[11px] font-medium text-foreground/70 transition-colors hover:border-foreground/30 hover:text-foreground"
                >
                  <Languages className="h-3 w-3" aria-hidden="true" />
                  {en ? "中文" : "EN"}
                </button>
                <span className="text-[11px] tabular-nums text-muted-foreground">{step + 1} / {STEPS.length}</span>
                <button
                  type="button"
                  onClick={() => finish(false)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  aria-label={en ? "Close" : "关闭"}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mb-6 flex gap-1.5" aria-hidden="true">
              {STEPS.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setStep(i)}
                  className={`h-[4px] flex-1 rounded-full transition-colors ${i <= step ? "bg-accent" : "bg-border"}`}
                  tabIndex={-1}
                />
              ))}
            </div>

            <div className="mb-6 flex items-start gap-4">
              <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-accent/10 text-accent">
                <Icon className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-[21px] font-bold leading-7 text-foreground">{copy.title}</h2>
                <p className="mt-2 text-[15px] leading-[1.75] text-foreground/75">{copy.body}</p>
              </div>
            </div>

            {/* 最后一步换成联系方式：问号点开的人多半是带着问题来的 */}
            {last ? (
              <ContactLine en={en} />
            ) : (
              <div className="mb-6 flex flex-wrap gap-2">
                {copy.chips.map((chip) => (
                  <span key={chip} className="rounded-full border border-border bg-secondary/50 px-3 py-1.5 text-[12px] text-muted-foreground">
                    {chip}
                  </span>
                ))}
              </div>
            )}

            <a
              href={p(s.path, locale)}
              onClick={() => finish(true)}
              className="btn btn-accent flex h-12 w-full items-center justify-center gap-2 text-[15px]"
            >
              {copy.cta}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>

            <div className="mt-4 flex items-center justify-between border-t border-border pt-4">
              <button
                type="button"
                onClick={() => finish(true)}
                className="text-[13px] text-muted-foreground hover:text-foreground"
              >
                {en ? "Skip for now" : "跳过"}
              </button>
              <div className="flex items-center gap-1.5">
                {step > 0 && (
                  <button
                    type="button"
                    onClick={() => setStep((v) => Math.max(0, v - 1))}
                    className="inline-flex h-9 items-center gap-1 rounded-[10px] px-2.5 text-[13px] text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    {en ? "Back" : "上一步"}
                  </button>
                )}
                {!last && (
                  <button
                    type="button"
                    onClick={() => setStep((v) => Math.min(STEPS.length - 1, v + 1))}
                    className="inline-flex h-9 items-center gap-1 rounded-[10px] border border-border bg-card px-3.5 text-[13px] font-medium text-foreground transition-colors hover:border-foreground/25"
                  >
                    {en ? "Next" : "下一步"}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export { OPEN_EVENT };

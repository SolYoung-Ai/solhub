import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Compass,
  Globe,
  Package,
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { p, stripBase } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { brandName, usesEnglishCopy } from "@/i18n";

/**
 * 新手引导：六步向导，每步只讲一件事 + 一个直达入口。
 *
 * 2026-12-09 起**不再首次访问自动弹出**：弹窗会盖住首屏，老用户也觉得打扰，
 * 现在只从右上角问号（手机在顶栏）主动打开，事件 solhub:open-onboarding。
 * 频控键 localStorage["solhub:onboard:v1"] 仍保留（点开一次就记 done），
 * 但不再用于决定是否自动弹。
 *
 * 2026-12-19 改版：内容跟上「任务 / 助推 / 官方活动」这一批更新；
 * 结构从「单列卡片 + 顶部细进度条」换成「左栏步骤地图 + 右栏内容」——
 * 一屏能看到整条路线，而不是只知道现在是第几步。
 */
const STORE_KEY = "solhub:onboard:v1";
const OPEN_EVENT = "solhub:open-onboarding";
/** 技术负责人邮箱：任何与站内相关的问题都可以直接发到这里（引导最后一步展示） */
const CONTACT_EMAIL = "solhub@agent.qq.com";

type Step = {
  icon: typeof Compass;
  zh: { title: string; body: string; points: string[]; cta: string };
  en: { title: string; body: string; points: string[]; cta: string };
  path: string;
};

const STEPS: Step[] = [
  {
    icon: Compass,
    zh: {
      title: "发现产品与在线工具",
      body: "聚合独立开发者做的网站、在线工具和托管小应用，按分类浏览、关键词搜索、点收藏留着自己用。列表按点击量与编辑精选排序，不是随机铺开。",
      points: ["220+ 产品与工具", "分类浏览与站内搜索", "点收藏，回访时还能找到"],
      cta: "浏览产品",
    },
    en: {
      title: "Discover products and tools",
      body: "Websites, online tools and hosted mini-apps built by independent developers — browse by category, search, and save what you like. Listings are ordered by clicks and editorial picks, not randomly.",
      points: ["220+ products and tools", "Categories and site search", "Save to come back later"],
      cta: "Explore products",
    },
    path: "/launches/",
  },
  {
    icon: Package,
    zh: {
      title: "收录你的产品",
      body: "提交网站或在线工具，链接能打开就自动上线，不需要等审核。验证邮箱并上架 1 个产品，开发者黄 V 自动点亮；之后随时能在后台改标题、简介和图标。",
      points: ["链接可访问即上线", "验证邮箱点亮开发者黄 V", "后台随时可编辑"],
      cta: "提交产品",
    },
    en: {
      title: "List your product",
      body: "Submit a website or an online tool — if the link opens, it goes live, no queue. Verify your email and publish one product to light up your developer badge, then edit the title, summary or icon anytime.",
      points: ["Live as soon as the link works", "Email verification unlocks the badge", "Edit anytime from the dashboard"],
      cta: "Submit a product",
    },
    path: "/submit/",
  },
  {
    icon: Globe,
    zh: {
      title: "官方活动",
      body: "SolHub 官方发起的招募、比赛、工作坊与线下聚会都在活动页；点左侧栏「搜索」下方、通知上方的小图标就能直达并报名参与。想立刻被看见，也可以在产品库工具条点「助推我的产品」。",
      points: ["官方招募与比赛", "侧栏小图标直达", "活动详情内报名", "产品库助推"],
      cta: "查看官方活动",
    },
    en: {
      title: "Official events",
      body: "Official SolHub open calls, contests, workshops and meetups live on the Events page — open it from the small icon above Notifications in the sidebar, with sign-up on each event page. Want attention right now? Tap “Boost my product” in the product directory toolbar.",
      points: ["Official open calls and contests", "One tap from the sidebar icon", "Sign up inside each event", "Boost from the directory"],
      cta: "See official events",
    },
    path: "/events/",
  },
  {
    icon: Sparkles,
    zh: {
      title: "AI助理：一个对话框搞定运营",
      body: "贴一个网址，它帮你看站点定位和文案；也能直接写出各平台的发布稿，回答站内规则、积分怎么花这类问题。它会读站内手册和你自己的产品，所以答案能具体到你的数据。",
      points: ["站点诊断与定位", "多平台文案一次生成", "每天 10 条免费，之后 10 积分/条"],
      cta: "试试AI助理",
    },
    en: {
      title: "AI Assistant: one chat for the whole job",
      body: "Paste a URL for a positioning and copy review, generate ready-to-post text per platform, or ask how rules and points work. It reads the site manual and your own listings, so answers refer to your actual data.",
      points: ["Site review and positioning", "Multi-platform copy in one go", "10 free daily, then 10 pts each"],
      cta: "Try the AI Assistant",
    },
    path: "/chat/",
  },
  {
    icon: Wallet,
    zh: {
      title: "积分怎么赚、怎么花",
      body: "积分来自免费工具、活动奖励和钱包充值；点右上角任务图标进任务中心，完成真实行为还能免费领积分。积分可直接花在第 4 个起的产品上架（每个 200 积分）、赞助位（价格与规则见 /sponsor/）、产品助推与AI助理对话超免费额度后的部分。",
      points: ["第 4 个起上架 200 积分/个", "助推 24 小时", "赞助位（/sponsor/）", "做任务赚积分"],
      cta: "去任务中心赚积分",
    },
    en: {
      title: "How points work",
      body: "Points come from free tools, events and wallet top-ups — and completing tasks from the Tasks icon in the top-right corner earns extra points for free. Spend points on listings after your first 3 (200 points each), sponsor slots (pricing and rules on /sponsor/), product boosts, or assistant replies past the free quota.",
      points: ["200 points per listing after the first 3", "24-hour product boost", "Sponsor slots (/sponsor/)", "Earn points from tasks"],
      cta: "Open Tasks to earn points",
    },
    path: "/tasks/",
  },
  {
    icon: Users,
    zh: {
      title: "官方活动与 AI 客户端",
      body: "官方招募、比赛和线下聚会都在活动页（左侧栏通知上方的小图标直达），可以直接报名参与。装了我们的 MCP 之后，Claude、Cursor 这类客户端能直接搜产品库，登录后还能代你提交。",
      points: ["官方招募与比赛", "侧栏小图标直达", "MCP 让 AI 客户端直连"],
      cta: "看看活动",
    },
    en: {
      title: "Official events and AI clients",
      body: "Official open calls, contests and meetups live on the Events page — reachable from the small icon above Notifications in the sidebar, with direct sign-up. With our MCP, Claude, Cursor and other clients can search the catalog directly, and even submit on your behalf once signed in.",
      points: ["Official open calls and contests", "One tap from the sidebar icon", "MCP for AI clients"],
      cta: "See events",
    },
    path: "/events/",
  },
];

function ContactLine({ en }: { en: boolean }) {
  return (
    <p className="mt-5 rounded-[12px] border border-border bg-secondary/40 px-3.5 py-3 text-[12px] leading-6 text-muted-foreground">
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
  const cardRef = useRef<HTMLDivElement>(null);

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
    cardRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(false);
      /* ← → 翻页：向导一屏一个主题，键盘翻比找按钮快 */
      else if (e.key === "ArrowRight") setStep((v) => Math.min(STEPS.length - 1, v + 1));
      else if (e.key === "ArrowLeft") setStep((v) => Math.max(0, v - 1));
    };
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
        <div className="flex min-h-full items-center justify-center p-4 sm:p-6">
          <div
            ref={cardRef}
            tabIndex={-1}
            className="animate-dialog-in relative w-full max-w-[860px] overflow-hidden rounded-[20px] border border-border bg-card shadow-2xl outline-none sm:grid sm:grid-cols-[250px_1fr]"
          >
            {/* 左栏：整条路线的地图。桌面常显，手机退化成顶部的 1 / 6 与细进度条 ——
                向导最容易「迷路」的地方就是不知道一共有几站、自己停在第几站。 */}
            <aside className="hidden flex-col justify-between border-r border-border bg-secondary/30 p-5 sm:flex">
              <div>
                <div className="flex items-center gap-2">
                  <img src={p("/solhub-mark.png?v=3")} alt="" width={24} height={24} className="h-6 w-6" />
                  <span className="font-display text-[13px] font-bold text-foreground">{brandName(locale)}</span>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">{en ? "Quick tour" : "新手引导"}</p>
                <nav className="mt-5 space-y-0.5" aria-label={en ? "Guide steps" : "引导步骤"}>
                  {STEPS.map((item, i) => {
                    const active = i === step;
                    const done = i < step;
                    return (
                      <button
                        key={item.path}
                        type="button"
                        onClick={() => setStep(i)}
                        aria-current={active ? "step" : undefined}
                        className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-2 text-left text-[12.5px] transition-colors ${
                          active
                            ? "bg-card font-medium text-foreground shadow-[0_1px_2px_rgb(9_9_11/0.05)]"
                            : "text-muted-foreground hover:bg-card/60 hover:text-foreground"
                        }`}
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] tabular-nums ${
                            active
                              ? "border-accent bg-accent text-accent-foreground"
                              : done
                                ? "border-accent/30 text-accent"
                                : "border-border text-muted-foreground/70"
                          }`}
                        >
                          {done ? <Check className="h-3 w-3" aria-hidden="true" /> : i + 1}
                        </span>
                        <span className="truncate">{en ? item.en.title : item.zh.title}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
              <p className="pt-4 text-[10px] leading-4 text-muted-foreground/60">
                {en ? "Use ← → to move between steps" : "可用 ← → 键切换步骤"}
              </p>
            </aside>

            {/* 右栏：一步一个主题 */}
            <section className="flex min-h-[440px] flex-col p-5 sm:min-h-[520px] sm:p-7">
              <div className="flex items-center gap-2">
                {/* 手机端补上位置感（桌面由左栏承担） */}
                <div className="flex-1 sm:hidden">
                  <p className="text-[11px] tabular-nums text-muted-foreground">
                    {step + 1} / {STEPS.length}
                  </p>
                  <div className="mt-1.5 flex gap-1" aria-hidden="true">
                    {STEPS.map((_, i) => (
                      <span
                        key={i}
                        className={`h-[3px] flex-1 rounded-full transition-colors ${i <= step ? "bg-accent" : "bg-border"}`}
                      />
                    ))}
                  </div>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={switchLang}
                    aria-label={en ? "切换到中文" : "Switch to English"}
                    title={en ? "语言：切换到中文" : "Language: switch to English"}
                    className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border px-2.5 text-[12px] font-medium text-foreground/75 transition-colors hover:border-border-strong hover:text-foreground"
                  >
                    {/* 与侧栏 / 顶栏的语言按钮统一用地球图标：国际通用的「语言 / 地区」符号 */}
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    {en ? "中文" : "English"}
                  </button>
                  <button
                    type="button"
                    onClick={() => finish(false)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[10px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    aria-label={en ? "Close" : "关闭"}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* key={step} 让每一步重新挂载，切换时有一次轻微上浮 */}
              <div key={step} className="animate-rise mt-6 flex flex-1 flex-col">
                <span
                  aria-hidden="true"
                  className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-accent/20 bg-accent/10 text-accent"
                >
                  <Icon className="h-5 w-5" />
                </span>
                <h2 className="mt-4 font-display text-[22px] font-bold leading-8 tracking-tight text-foreground sm:text-[24px]">
                  {copy.title}
                </h2>
                <p className="mt-2.5 text-[14px] leading-[1.8] text-foreground/75">{copy.body}</p>

                {/* 要点清单：比一排胶囊好扫，也说明「这一步能得到什么」 */}
                <ul className="mt-4 space-y-2">
                  {copy.points.map((point) => (
                    <li key={point} className="flex items-start gap-2 text-[13px] leading-6 text-muted-foreground">
                      <Check className="mt-[5px] h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>

                {last ? <ContactLine en={en} /> : null}

                {/* 想直接去试的人不用一路点「下一步」 */}
                <a
                  href={p(s.path, locale)}
                  onClick={() => finish(true)}
                  className="mt-5 inline-flex items-center gap-1 self-start text-[13px] font-medium text-accent underline-offset-4 hover:underline"
                >
                  {copy.cta}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => finish(true)}
                  className="text-[13px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  {en ? "Skip" : "跳过"}
                </button>
                <div className="flex items-center gap-1.5">
                  {step > 0 && (
                    <button type="button" onClick={() => setStep((v) => Math.max(0, v - 1))} className="btn btn-ghost btn-sm">
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      {en ? "Back" : "上一步"}
                    </button>
                  )}
                  {last ? (
                    <button type="button" onClick={() => finish(true)} className="btn btn-accent btn-sm">
                      {en ? "Done" : "完成"}
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : (
                    <button type="button" onClick={() => setStep((v) => v + 1)} className="btn btn-accent btn-sm">
                      {en ? "Next" : "下一步"}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

export { OPEN_EVENT };

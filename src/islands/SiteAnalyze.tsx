import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe2,
  Loader2,
  RefreshCw,
  Sparkles,
  Tag,
  WandSparkles,
} from "lucide-react";
import { fetchMe, type AuthUser } from "@/lib/auth";
import { p } from "@/lib/paths";
import { copyText } from "@/lib/utils";
import { productCategories } from "@/data/product-categories";
import { productCategoryNameLocalized } from "@/i18n/data";
import { analyzeSite, stashBrief, type SiteBrief } from "@/lib/site-brief";
import type { Locale } from "@/i18n";

/**
 * AI 站点速读。
 *
 * 流程刻意做成「填网址 → 出结果 → 你自己改 / 自己复制」：
 *   - 分析结果只是草稿，不写库、不上架；
 *   - 「带去提交产品」把结果塞进 sessionStorage，提交页读出来预填，用户仍可编辑；
 *   - 同一网址后端有 7 天缓存，重复点不重复花钱，所以这里不拦重复点击。
 */

const STEPS = [
  { zh: "正在打开你的网站…", en: "Opening your site…" },
  { zh: "正在读页面内容…", en: "Reading the page…" },
  { zh: "正在写介绍和文案…", en: "Writing the copy…" },
];

const PRICING_LABEL: Record<SiteBrief["pricing"], { zh: string; en: string }> = {
  free: { zh: "免费", en: "Free" },
  freemium: { zh: "免费+付费", en: "Freemium" },
  paid: { zh: "付费", en: "Paid" },
  unknown: { zh: "未说明", en: "Unknown" },
};

export default function SiteAnalyze({ locale = "zh" }: { locale?: Locale }) {
  const en = locale === "en";
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [brief, setBrief] = useState<SiteBrief | null>(null);
  const [cached, setCached] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [me, setMe] = useState<AuthUser | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<"zh" | "en">("zh");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    void fetchMe()
      .then(setMe)
      .catch(() => setMe(null))
      .finally(() => setLoaded(true));
  }, []);

  /* 分步文案只是给等待一点反馈：3 秒左右的等待没有进度就像卡死 */
  useEffect(() => {
    if (!busy) return;
    setStep(0);
    const id = window.setInterval(() => setStep((s) => (s + 1) % STEPS.length), 1400);
    return () => window.clearInterval(id);
  }, [busy]);

  const run = async (raw?: string) => {
    const target = (raw ?? url).trim();
    if (!target || busy) return;
    setBusy(true);
    setErr(null);
    const res = await analyzeSite(target, en ? "en" : "zh");
    setBusy(false);
    if (!res.ok) {
      setErr(res.error);
      if (typeof res.remaining === "number") setRemaining(res.remaining);
      return;
    }
    setBrief(res.data);
    setCached(res.cached);
    setRemaining(res.remaining);
    setTab(en ? "en" : "zh");
    setUrl(res.data.url || target);
  };

  const copy = async (text: string, mark: string) => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(mark);
    window.setTimeout(() => setCopied(""), 1600);
  };

  const toSubmit = () => {
    if (!brief) return;
    stashBrief(brief);
    window.location.href = p("/submit/?type=product", locale);
  };

  const catName = brief
    ? productCategoryNameLocalized(
        brief.category,
        productCategories.find((c) => c.slug === brief.category)?.name ?? brief.category,
        locale,
      )
    : "";

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* ==================== 左栏：输入 + 结果 ==================== */}
      <div className="min-w-0">
        <section className="rounded-[20px] border border-border bg-card p-4 sm:p-5">
          <label htmlFor="site-url" className="text-[12.5px] font-semibold text-foreground">
            {en ? "Your website" : "你的网站"}
          </label>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Globe2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                id="site-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void run();
                }}
                placeholder="https://yoursite.com"
                inputMode="url"
                autoComplete="off"
                className="w-full rounded-[10px] border border-border bg-secondary/40 py-2.5 pl-9 pr-3 text-[13.5px] outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
              />
            </div>
            <button
              type="button"
              onClick={() => void run()}
              disabled={busy || !url.trim()}
              className="btn btn-accent !h-10 shrink-0 gap-1.5 px-4 text-[13px]"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
              {busy ? (en ? "Analyzing…" : "分析中…") : en ? "Analyze" : "开始分析"}
            </button>
          </div>

          <p className="mt-2 text-[11.5px] leading-5 text-muted-foreground">
            {en
              ? "We read the page once, then write a description, category, tags and three posts for you. Nothing is published — you review everything first."
              : "抓一次首页，帮你写出介绍、分类、标签和三条推广文案。不会自动发布，全部要你自己确认。"}
          </p>

          {busy && (
            <div className="mt-3 flex items-center gap-2 rounded-[10px] bg-secondary/50 px-3 py-2 text-[12px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
              {STEPS[step][en ? "en" : "zh"]}
            </div>
          )}
          {err && (
            <div className="mt-3 rounded-[10px] border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] leading-5 text-destructive">
              {err}
              {!me && (
                <a href={p("/login/?next=" + encodeURIComponent("/analyze/"), locale)} className="ml-1 font-medium underline">
                  {en ? "Sign in" : "去登录"}
                </a>
              )}
            </div>
          )}
        </section>

        {brief && (
          <>
            {/* 概览 */}
            <section className="mt-4 overflow-hidden rounded-[20px] border border-border bg-card">
              <div className="flex items-start gap-2 border-b border-border px-5 py-3.5">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                <div className="min-w-0">
                  <h2 className="font-display text-[15px] font-bold text-foreground">
                    {en ? "What this site is" : "这个站点是做什么的"}
                  </h2>
                  <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                    {cached
                      ? en
                        ? "Cached result for this URL (7 days)"
                        : "这个是同一网址的缓存结果（7 天内有效）"
                      : en
                        ? "Generated from your homepage"
                        : "根据你的首页生成"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void run(brief.url)}
                  className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11.5px] text-accent hover:underline"
                >
                  <RefreshCw className="h-3 w-3" /> {en ? "Redo" : "重新分析"}
                </button>
              </div>

              <div className="px-5 py-4">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <h3 className="font-display text-[18px] font-extrabold text-foreground">{brief.name}</h3>
                  <a
                    href={brief.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-0.5 text-[11.5px] text-muted-foreground hover:text-accent"
                  >
                    {en ? "Open" : "打开"} <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <p className="mt-1 text-[13.5px] leading-6 text-foreground/85">{brief.tagline}</p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                    {catName}
                  </span>
                  <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                    {PRICING_LABEL[brief.pricing][en ? "en" : "zh"]}
                  </span>
                  {brief.audience && (
                    <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                      {en ? "For " : "面向 "}
                      {brief.audience}
                    </span>
                  )}
                </div>

                {brief.highlights.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {brief.highlights.map((h) => (
                      <li key={h} className="flex items-start gap-1.5 text-[12.5px] leading-5 text-foreground/80">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {brief.tags.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <Tag className="h-3 w-3 text-muted-foreground" />
                    {brief.tags.map((t) => (
                      <span key={t} className="rounded-[6px] bg-secondary px-1.5 py-0.5 text-[11px] text-foreground/75">
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                {brief.fetched?.title && (
                  <p className="mt-3 border-t border-border pt-2.5 text-[11px] leading-5 text-muted-foreground">
                    {en ? "Read page: " : "实际读取的页面："}
                    {brief.fetched.title}
                  </p>
                )}
              </div>
            </section>

            {/* 详细描述 */}
            <section className="mt-4 overflow-hidden rounded-[20px] border border-border bg-card">
              <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
                <h2 className="font-display text-[15px] font-bold text-foreground">
                  {en ? "Long description" : "详细描述"}
                </h2>
                <button
                  type="button"
                  onClick={() => void copy(brief.description, "desc")}
                  className="ml-auto inline-flex items-center gap-1 text-[11.5px] text-accent hover:underline"
                >
                  {copied === "desc" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copied === "desc" ? (en ? "Copied" : "已复制") : en ? "Copy" : "复制"}
                </button>
              </div>
              <p className="px-5 py-4 text-[13px] leading-7 text-foreground/85">{brief.description}</p>
            </section>

            {/* 推广文案 */}
            <section className="mt-4 overflow-hidden rounded-[20px] border border-border bg-card">
              <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
                <h2 className="font-display text-[15px] font-bold text-foreground">
                  {en ? "Ready-to-post copy" : "推广文案"}
                </h2>
                <div className="ml-auto flex items-center gap-1">
                  {(["zh", "en"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setTab(k)}
                      className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                        tab === k ? "bg-accent/10 text-accent" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {k === "zh" ? "中文" : "English"}
                    </button>
                  ))}
                </div>
              </div>
              <ul className="divide-y divide-border">
                {(tab === "zh" ? brief.tweets.zh : brief.tweets.en).map((t, i) => (
                  <li key={t} className="px-5 py-3.5">
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-foreground">
                        {i + 1}
                      </span>
                      <p className="min-w-0 flex-1 whitespace-pre-wrap text-[13px] leading-6 text-foreground/85">{t}</p>
                      <button
                        type="button"
                        onClick={() => void copy(t, `${tab}${i}`)}
                        className="shrink-0 text-muted-foreground transition-colors hover:text-accent"
                        aria-label={en ? "Copy post" : "复制这条文案"}
                      >
                        {copied === `${tab}${i}` ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="border-t border-border px-5 py-2.5 text-[11px] leading-5 text-muted-foreground">
                {en
                  ? "Three angles: plain value, the story behind it, and a highlight list. Add your link before posting."
                  : "三条各换一个角度：直给价值 / 开发故事 / 亮点清单。发之前记得自己补上链接。"}
              </p>
            </section>

            {/* 带去提交页 */}
            <div className="mt-4 flex flex-col items-start gap-2 rounded-[20px] border border-accent/25 bg-accent/[0.04] px-5 py-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-foreground">
                  {en ? "Send this to the submit form" : "把这份结果打进提交表单"}
                </p>
                <p className="mt-0.5 text-[11.5px] leading-5 text-muted-foreground">
                  {en
                    ? "Name, description, category, tags and icon get pre-filled. You can edit every field before submitting."
                    : "名称、介绍、分类、标签、图标会自动填好，提交前每一项都还能改。"}
                </p>
              </div>
              <button type="button" onClick={toSubmit} className="btn btn-accent !h-9 shrink-0 gap-1.5 px-4 text-xs">
                {en ? "Continue to submit" : "去提交产品"} <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* ==================== 右栏：说明 ==================== */}
      <aside className="lg:sticky lg:top-6">
        <section className="rounded-[16px] border border-border bg-card p-4">
          <p className="text-[12.5px] font-semibold text-foreground">{en ? "What you get" : "会给你什么"}</p>
          <ul className="mt-2 space-y-1.5 text-[11.5px] leading-5 text-muted-foreground">
            <li>{en ? "• One-line intro and long description" : "· 一句话介绍 + 详细描述"}</li>
            <li>{en ? "• Best-fit category and tags" : "· 最贴的分类和标签"}</li>
            <li>{en ? "• Audience, pricing and 3 highlights" : "· 目标用户、定价判断、3 条亮点"}</li>
            <li>{en ? "• 3 Chinese + 3 English posts" : "· 3 条中文 + 3 条英文推文"}</li>
          </ul>
          <p className="mt-3 border-t border-border pt-2.5 text-[11px] leading-5 text-muted-foreground">
            {en
              ? "AI only reads public page content. Double-check numbers and prices before publishing."
              : "AI 只读公开页面内容，价格、数量这类事实请自己核对后再提交。"}
          </p>
        </section>

        {loaded && !me && (
          <section className="mt-3 rounded-[16px] border border-border bg-card p-4">
            <p className="text-[12.5px] font-semibold text-foreground">{en ? "Sign in first" : "需要登录"}</p>
            <p className="mt-1 text-[11.5px] leading-5 text-muted-foreground">
              {en ? "Analysis requires an account so we can cap daily usage." : "分析需要登录，主要是为了限制每天次数、避免被刷。"}
            </p>
            <a
              href={p("/login/?next=" + encodeURIComponent("/analyze/"), locale)}
              className="btn btn-outline mt-2.5 !h-8 w-full text-xs"
            >
              {en ? "Sign in" : "去登录"}
            </a>
          </section>
        )}

        {remaining !== null && (
          <p className="mt-3 px-1 text-[11px] text-muted-foreground">
            {en ? `Analyses left today: ${remaining}` : `今天还能分析 ${remaining} 次`}
          </p>
        )}
      </aside>
    </div>
  );
}

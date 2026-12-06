import { useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Languages,
  Lightbulb,
  RefreshCw,
  Sparkles,
  Tag,
} from "lucide-react";
import { productCategories } from "@/data/product-categories";
import { productCategoryNameLocalized } from "@/i18n/data";
import type { Locale } from "@/i18n";
import { platformMap, platformName } from "@/data/platforms";
import type { SiteBrief } from "@/lib/site-brief";

const PRICING_LABEL: Record<SiteBrief["pricing"], { zh: string; en: string }> = {
  free: { zh: "免费", en: "Free" },
  freemium: { zh: "免费+付费", en: "Freemium" },
  paid: { zh: "付费", en: "Paid" },
  unknown: { zh: "未说明", en: "Unknown" },
};

/**
 * 分析结果报告。纯展示，不自己发请求：
 * 重新生成、复制、带去提交都由外层 SiteAnalyze 处理，
 * 这样「我的分析」里打开的历史结果能复用同一个渲染。
 */
export default function AnalysisReport({
  brief,
  en,
  locale,
  cached,
  charged,
  price,
  copied,
  onCopy,
  onRegenerate,
  busy,
  onToSubmit,
  onCollapse,
}: {
  brief: SiteBrief;
  en: boolean;
  locale: Locale;
  cached: boolean;
  charged: number;
  price: number;
  copied: string;
  onCopy: (text: string, mark: string) => void;
  onRegenerate: () => void;
  busy: boolean;
  onToSubmit: () => void;
  /** 只有从「我的分析」打开的历史结果才给收起入口：新建分析的报告收起来就没地方再展开了 */
  onCollapse?: () => void;
}) {
  const [twLang, setTwLang] = useState<"zh" | "en">(en ? "en" : "zh");
  /* 英文文案下面挂中文对照，默认展开：看不懂英文就不敢照着发 */
  const [showZh, setShowZh] = useState(true);
  const plans = brief.plans ?? [];
  const tweets = brief.tweets ?? { zh: [], en: [] };
  const hasTweets = tweets.zh.length > 0 || tweets.en.length > 0;
  const catName = productCategoryNameLocalized(
    brief.category,
    productCategories.find((c) => c.slug === brief.category)?.name ?? brief.category,
    locale,
  );

  const copyBtn = (text: string, mark: string) => (
    <button
      type="button"
      onClick={() => onCopy(text, mark)}
      className="inline-flex shrink-0 items-center gap-1 rounded-[6px] px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-accent"
    >
      {copied === mark ? <Check className="h-3 w-3 text-accent" /> : <Copy className="h-3 w-3" />}
      {copied === mark ? (en ? "Copied" : "已复制") : en ? "Copy" : "复制"}
    </button>
  );

  return (
    <div>
      {/* ==================== 概览 ==================== */}
      <section className="overflow-hidden rounded-[20px] border border-border bg-card">
        <div className="flex items-start gap-3 border-b border-border px-5 py-3.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-border bg-secondary text-[13px] font-bold text-muted-foreground">
            {brief.icon ? (
              <img src={brief.icon} alt="" className="h-full w-full object-cover" loading="lazy" />
            ) : (
              (brief.name || "?").slice(0, 1)
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <h2 className="font-display text-[16px] font-extrabold text-foreground">{brief.name}</h2>
              <a
                href={brief.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-0.5 text-[11.5px] text-muted-foreground hover:text-accent"
              >
                {en ? "Open" : "打开"} <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {cached
                ? en
                  ? "Saved result · re-running the same URL costs nothing"
                  : "已保存的结果 · 同一网址重复查看不再消耗次数"
                : charged > 0
                  ? en
                    ? `Generated just now · ${charged} points used`
                    : `刚刚生成 · 消耗 ${charged} 积分`
                  : en
                    ? "Generated just now · free run"
                    : "刚刚生成 · 用掉一次免费额度"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onCollapse && (
              <button
                type="button"
                onClick={onCollapse}
                disabled={busy}
                aria-label={en ? "Collapse" : "收起"}
                title={en ? "Collapse" : "收起"}
                className="inline-flex items-center gap-1 rounded-[8px] border border-border px-2 py-1 text-[11.5px] text-muted-foreground transition-colors hover:border-accent/50 hover:text-accent disabled:opacity-50"
              >
                <ChevronUp className="h-3 w-3" />
                <span className="hidden sm:inline">{en ? "Collapse" : "收起"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRegenerate}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-[8px] border border-border px-2 py-1 text-[11.5px] text-muted-foreground transition-colors hover:border-accent/50 hover:text-accent disabled:opacity-50"
              title={en ? `${price} points per run` : `每次 ${price} 积分`}
            >
              <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">{en ? "Redo" : "重新生成"}</span>
            </button>
          </div>
        </div>

        <div className="px-5 py-4">
          <p className="text-[13.5px] leading-6 text-foreground/85">{brief.tagline}</p>

          <div className="mt-3 flex flex-wrap gap-1.5">
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{catName}</span>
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
              {brief.highlights.map((h, i) => (
                <li key={`${h}-${i}`} className="flex items-start gap-1.5 text-[12.5px] leading-5 text-foreground/80">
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

          {brief.extra && (
            <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
              {en ? "Your note: " : "你补充的："}
              {brief.extra}
            </p>
          )}

          {brief.fetched?.title && (
            <p className="mt-3 border-t border-border pt-2.5 text-[11px] leading-5 text-muted-foreground">
              {en ? "Read page: " : "实际读取的页面："}
              {brief.fetched.title}
            </p>
          )}
        </div>
      </section>

      {/* ==================== 平台方案 ==================== */}
      {plans.length > 0 && (
        <div className="mt-4 space-y-3">
          <div className="flex items-center gap-2 px-1">
            <Sparkles className="h-4 w-4 text-accent" />
            <h2 className="font-display text-[15px] font-bold text-foreground">
              {en ? `Playbook for ${plans.length} platform${plans.length > 1 ? "s" : ""}` : `${plans.length} 个平台的打法`}
            </h2>
          </div>

          {plans.map((plan, pi) => {
            const meta = platformMap[plan.platform];
            const zhList = plan.copiesZh ?? [];
            return (
              <section key={plan.platform} className="overflow-hidden rounded-[20px] border border-border bg-card">
                <div className="flex items-center gap-2 border-b border-border px-5 py-3">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${meta ? meta.dot : "bg-muted-foreground"}`} aria-hidden="true" />
                  <h3 className="text-[13.5px] font-bold text-foreground">{platformName(plan.platform, en)}</h3>
                  <span className="text-[11px] text-muted-foreground">
                    {en ? `Playbook ${pi + 1}/${plans.length}` : `方案 ${pi + 1}/${plans.length}`}
                  </span>
                </div>

                {plan.why && (
                  <p className="border-b border-border bg-secondary/40 px-5 py-2.5 text-[12px] leading-5 text-foreground/75">
                    {plan.why}
                  </p>
                )}

                {plan.steps.length > 0 && (
                  <ol className="space-y-2 px-5 py-3.5">
                    {plan.steps.map((s, i) => (
                      <li key={`${s}-${i}`} className="flex items-start gap-2">
                        <span className="mt-[1px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-accent/10 text-[10.5px] font-bold text-accent">
                          {i + 1}
                        </span>
                        <span className="text-[12.5px] leading-5 text-foreground/85">{s}</span>
                      </li>
                    ))}
                  </ol>
                )}

                {plan.copies.length > 0 && (
                  <div className="border-t border-border">
                    <div className="flex items-center gap-2 px-5 pb-1 pt-3">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                        {en ? "Ready to post" : "现成文案"}
                      </p>
                      {zhList.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowZh((v) => !v)}
                          aria-pressed={showZh}
                          className="ml-auto inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:border-accent/40 hover:text-accent"
                        >
                          <Languages className="h-3 w-3" />
                          {showZh ? (en ? "Hide Chinese" : "隐藏中文") : en ? "Show Chinese" : "显示中文"}
                        </button>
                      )}
                    </div>
                    <ul className="divide-y divide-border">
                      {plan.copies.map((c, i) => (
                        <li key={`${plan.platform}-${i}`} className="px-5 py-3">
                          <div className="flex items-start gap-2">
                            <p className="min-w-0 flex-1 whitespace-pre-wrap text-[12.5px] leading-6 text-foreground/85">{c}</p>
                            {copyBtn(c, `${plan.platform}${i}`)}
                          </div>
                          {showZh && zhList[i] && (
                            <div className="mt-2 flex items-start gap-1.5 rounded-[8px] bg-secondary/60 px-2.5 py-2">
                              <span className="mt-[1px] shrink-0 rounded-[4px] bg-background px-1 text-[10px] font-semibold leading-4 text-muted-foreground">
                                中
                              </span>
                              <p className="min-w-0 flex-1 whitespace-pre-wrap text-[11.5px] leading-5 text-muted-foreground">
                                {zhList[i]}
                              </p>
                              {copyBtn(zhList[i], `${plan.platform}${i}zh`)}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {plan.tip && (
                  <p className="flex items-start gap-1.5 border-t border-border px-5 py-2.5 text-[11px] leading-5 text-muted-foreground">
                    <Lightbulb className="mt-0.5 h-3 w-3 shrink-0" />
                    {plan.tip}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* ==================== 详细描述 ==================== */}
      <section className="mt-4 overflow-hidden rounded-[20px] border border-border bg-card">
        <div className="flex items-center gap-2 border-b border-border px-5 py-3">
          <h2 className="font-display text-[14px] font-bold text-foreground">{en ? "Long description" : "详细描述"}</h2>
          <div className="ml-auto">{copyBtn(brief.description, "desc")}</div>
        </div>
        <p className="px-5 py-4 text-[13px] leading-7 text-foreground/85">{brief.description}</p>
      </section>

      {/* ==================== 通用文案（没选平台时） ==================== */}
      {hasTweets && plans.length === 0 && (
        <section className="mt-4 overflow-hidden rounded-[20px] border border-border bg-card">
          <div className="flex items-center gap-2 border-b border-border px-5 py-3">
            <h2 className="font-display text-[14px] font-bold text-foreground">{en ? "Ready-to-post copy" : "推广文案"}</h2>
            <div className="ml-auto flex items-center gap-1">
              {(["zh", "en"] as const).map((k) => {
                const usable = k === "zh" ? tweets.zh.length > 0 : tweets.en.length > 0;
                if (!usable) return null;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTwLang(k)}
                    className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      twLang === k ? "bg-accent/10 text-accent" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {k === "zh" ? "中文" : "English"}
                  </button>
                );
              })}
            </div>
          </div>
          <ul className="divide-y divide-border">
            {(twLang === "en" && tweets.en.length > 0 ? tweets.en : tweets.zh).map((t, i) => (
              <li key={`${t}-${i}`} className="flex items-start gap-2 px-5 py-3">
                <span className="mt-0.5 shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-foreground">
                  {i + 1}
                </span>
                <p className="min-w-0 flex-1 whitespace-pre-wrap text-[12.5px] leading-6 text-foreground/85">{t}</p>
                {copyBtn(t, `tw${i}`)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ==================== 下一步 ==================== */}
      <div className="mt-4 flex flex-col items-start gap-3 rounded-[20px] border border-border bg-secondary/40 px-5 py-4 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
            {en ? "Saved to My analyses" : "已存进「我的分析」"}
          </p>
          <p className="mt-0.5 text-[11.5px] leading-5 text-muted-foreground">
            {en
              ? "Come back anytime to re-read it or regenerate the copy. Publishing still needs your own confirm."
              : "随时可以回来重看、重新生成文案。上线前每一步都由你自己确认。"}
          </p>
        </div>
        <button type="button" onClick={onToSubmit} className="btn btn-accent !h-9 shrink-0 gap-1.5 px-4 text-xs">
          {en ? "Fill the submit form" : "带去提交产品"}
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Coins,
  Globe2,
  Loader2,
  LogIn,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { fetchMe, type AuthUser } from "@/lib/auth";
import { p } from "@/lib/paths";
import { copyText } from "@/lib/utils";
import AnalysisReport from "@/islands/analyze/AnalysisReport";
import MyAnalyses from "@/islands/analyze/MyAnalyses";
import PlatformPicker from "@/islands/analyze/PlatformPicker";
import {
  analyzeSite,
  deleteAnalysis,
  fetchAnalysis,
  listAnalyses,
  stashBrief,
  type AnalysisRow,
  type SiteBrief,
} from "@/lib/site-brief";
import type { Locale } from "@/i18n";

/**
 * AI 分析。
 *
 * 流程：贴网址 → 弹窗问「发在哪些平台」→ 出报告（概览 + 每个平台的打法与现成文案）。
 *   - 结果不自动发布，带去提交页只是预填，用户仍要自己确认；
 *   - 成功后后端自动存进「我的分析」（同一网址覆盖），随时可回来重看或重新生成；
 *   - 每天前 N 次免费，之后每次扣积分；命中缓存不计数也不扣分。
 */

const STEPS = {
  plain: [
    { zh: "正在打开你的网站…", en: "Opening your site…" },
    { zh: "正在读页面内容…", en: "Reading the page…" },
    { zh: "正在写介绍和文案…", en: "Writing the copy…" },
  ],
  platforms: [
    { zh: "正在打开你的网站…", en: "Opening your site…" },
    { zh: "正在读页面内容…", en: "Reading the page…" },
    { zh: "正在按平台拆打法…", en: "Building per-platform playbooks…" },
    { zh: "正在写现成文案…", en: "Writing ready-to-post copy…" },
  ],
};

export default function SiteAnalyze({ locale = "zh" }: { locale?: Locale }) {
  const en = locale === "en";

  const [tab, setTab] = useState<"new" | "mine">("new");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [busyPlatforms, setBusyPlatforms] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [errCode, setErrCode] = useState<string | undefined>();

  const [brief, setBrief] = useState<SiteBrief | null>(null);
  const [meta, setMeta] = useState<{ id: string | null; cached: boolean; charged: number }>({
    id: null,
    cached: false,
    charged: 0,
  });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [copied, setCopied] = useState("");

  const [me, setMe] = useState<AuthUser | null>(null);
  const [loaded, setLoaded] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [extra, setExtra] = useState("");

  const [items, setItems] = useState<AnalysisRow[]>([]);
  const [mineLoading, setMineLoading] = useState(false);
  const [mineError, setMineError] = useState<string | undefined>(undefined);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const [quota, setQuota] = useState({ freeLeft: 3, freeLimit: 3, price: 50, balance: 0 });
  const reportRef = useRef<HTMLDivElement | null>(null);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const [urlHint, setUrlHint] = useState<string | null>(null);

  /* 上次分析过的网址：重开页面直接填好，省得每次都要去翻链接。
     放进 localStorage 而不是后端，删了链接等于删了记录。 */
  useEffect(() => {
    try {
      const last = localStorage.getItem("solhub:analyze:url");
      if (last) setUrl((cur) => cur || last);
    } catch {
      /* 隐私模式下写不了，忽略 */
    }
  }, []);

  useEffect(() => {
    void fetchMe()
      .then(async (u) => {
        setMe(u);
        if (u) await refreshMine();
      })
      .catch(() => setMe(null))
      .finally(() => setLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 分步文案只是给等待一点反馈：模型思考十几秒没有进度就像卡死 */
  useEffect(() => {
    if (!busy) return;
    setStep(0);
    const list = busyPlatforms > 0 ? STEPS.platforms : STEPS.plain;
    const id = window.setInterval(() => setStep((s) => Math.min(s + 1, list.length - 1)), 2200);
    return () => window.clearInterval(id);
  }, [busy, busyPlatforms]);

  const refreshMine = async () => {
    setMineLoading(true);
    const res = await listAnalyses();
    setMineLoading(false);
    if (!res.ok) {
      setMineError(res.error);
      return;
    }
    setMineError(undefined);
    setItems(res.items);
    setQuota({ freeLeft: res.freeLeft, freeLimit: res.freeLimit, price: res.price, balance: res.balance });
  };

  const run = async (target: string, opts: { platforms?: string[]; extra?: string; force?: boolean } = {}) => {
    const t = target.trim();
    if (!t || busy) return;
    setBusy(true);
    setBusyPlatforms(opts.platforms?.length ?? 0);
    setErr(null);
    setErrCode(undefined);

    const res = await analyzeSite(t, en ? "en" : "zh", opts);
    setBusy(false);
    setBusyPlatforms(0);

    if (!res.ok) {
      setErr(res.error);
      setErrCode(res.code);
      if (typeof res.balance === "number") {
        setQuota((q) => ({ ...q, balance: res.balance as number, freeLeft: res.freeLeft ?? q.freeLeft }));
      }
      return;
    }

    setBrief(res.data);
    setMeta({ id: res.id, cached: res.cached, charged: res.charged });
    setActiveId(res.id);
    setQuota((q) => ({
      ...q,
      freeLeft: res.freeLeft,
      price: res.price,
      balance: res.balance ?? q.balance,
    }));
    setUrl(res.data.url || t);
    try {
      localStorage.setItem("solhub:analyze:url", res.data.url || t);
    } catch {
      /* 同上，隐私模式下存不了不关键 */
    }
    void refreshMine();
    window.setTimeout(() => reportRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };

  /* 收起已展开的历史结果：只清本地展示，不动账号里的记录 */
  const collapse = () => {
    setActiveId(null);
    setBrief(null);
  };

  const openSaved = async (id: string) => {
    if (busy) return;
    setErr(null);
    setErrCode(undefined);
    const res = await fetchAnalysis(id);
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    setBrief(res.row.data);
    setMeta({ id: res.row.id, cached: true, charged: 0 });
    setActiveId(res.row.id);
    setUrl(res.row.url);
    window.setTimeout(() => reportRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };

  const removeSaved = async (id: string) => {
    const ok = await deleteAnalysis(id);
    setConfirmId(null);
    if (!ok) {
      setErr(en ? "Delete failed, try again." : "删除失败，稍后再试。");
      return;
    }
    setItems((cur) => cur.filter((x) => x.id !== id));
    if (activeId === id) {
      setActiveId(null);
      setBrief(null);
    }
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

  const start = () => {
    if (busy) return;
    /* 网址为空时按钮以前是 disabled，点下去毫无反应，看起来像坏了。
       现在照常可点：聚焦输入框 + 说清楚缺什么。 */
    if (!url.trim()) {
      setUrlHint(en ? "Paste your site URL first — e.g. https://yoursite.com" : "先把官网地址贴进来，例如 https://yoursite.com");
      urlRef.current?.focus();
      return;
    }
    setUrlHint(null);
    if (!me) {
      setErr(en ? "Sign in first — analysis needs an account so we can cap daily usage." : "先登录一下：分析要登录，主要是为了算每天的免费次数。");
      setErrCode("login");
      return;
    }
    setErr(null);
    setErrCode(undefined);
    setPickerOpen(true);
  };

  const steps = busyPlatforms > 0 ? STEPS.platforms : STEPS.plain;
  const loginHref = p("/login/?next=" + encodeURIComponent("/analyze/"), locale);
  const outOfFree = quota.freeLeft <= 0;

  return (
    <>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          {/* ==================== Tab ==================== */}
          <div className="mb-4 flex items-center gap-3">
            <div role="tablist" className="seg grid grid-cols-2 gap-1 rounded-[12px] p-1">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "new"}
                onClick={() => setTab("new")}
                className={`rounded-[9px] px-3 py-1.5 text-[12.5px] font-medium transition-all duration-200 ${
                  tab === "new" ? "seg-thumb text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {en ? "Analyze" : "新建分析"}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "mine"}
                onClick={() => {
                  setTab("mine");
                  if (me) void refreshMine();
                }}
                className={`rounded-[9px] px-3 py-1.5 text-[12.5px] font-medium transition-all duration-200 ${
                  tab === "mine" ? "seg-thumb text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {en ? "My analyses" : "我的分析"}
                {items.length > 0 && <span className="ml-1 text-[11px] text-muted-foreground">{items.length}</span>}
              </button>
            </div>
            <p className="hidden text-[11.5px] text-muted-foreground sm:block">
              {outOfFree
                ? en
                  ? `Free quota used up · ${quota.price} points per run`
                  : `今日免费额度已用完 · 每次 ${quota.price} 积分`
                : en
                  ? `${quota.freeLeft}/${quota.freeLimit} free today`
                  : `今日免费 ${quota.freeLeft}/${quota.freeLimit}`}
            </p>
          </div>

          {tab === "new" ? (
            <section className="rounded-[20px] border border-border bg-card p-4 sm:p-5">
              <label htmlFor="site-url" className="text-[12.5px] font-semibold text-foreground">
                {en ? "Your website" : "你的网站"}
              </label>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <div className="relative min-w-0 flex-1">
                  <Globe2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    id="site-url"
                    ref={urlRef}
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      if (urlHint) setUrlHint(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") start();
                    }}
                    placeholder="https://yoursite.com"
                    inputMode="url"
                    autoComplete="off"
                    aria-invalid={!!urlHint}
                    className={`w-full rounded-[10px] border bg-secondary/40 py-2.5 pl-9 pr-3 text-[13.5px] outline-none transition-colors placeholder:text-muted-foreground focus:border-accent ${
                      urlHint ? "border-destructive/50" : "border-border"
                    }`}
                  />
                </div>
                <button
                  type="button"
                  onClick={start}
                  disabled={busy}
                  className="btn btn-accent !h-10 shrink-0 gap-1.5 px-4 text-[13px]"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
                  {busy
                    ? en
                      ? "Analyzing…"
                      : "分析中…"
                    : outOfFree
                      ? en
                        ? `Analyze · ${quota.price} points`
                        : `开始分析 · ${quota.price} 积分`
                      : en
                        ? "Analyze"
                        : "开始分析"}
                </button>
              </div>

              {urlHint && (
                <p className="mt-2 text-[11.5px] text-destructive" role="alert">
                  {urlHint}
                </p>
              )}

              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] leading-5 text-muted-foreground">
                <span>{en ? "Reads the page once, then writes your intro, category and a playbook per platform." : "读一次首页，写出介绍、分类，再按平台给打法步骤和现成文案。"}</span>
                <span className="inline-flex items-center gap-1 text-[11px]">
                  <Coins className="h-3 w-3" />
                  {en ? `${quota.freeLimit} free/day, then ${quota.price} points` : `每天免费 ${quota.freeLimit} 次，之后 ${quota.price} 积分/次`}
                </span>
              </p>

              {busy && (
                <div className="mt-3 flex items-center gap-2 rounded-[10px] bg-secondary/50 px-3 py-2 text-[12px] text-muted-foreground" role="status" aria-live="polite">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                  {steps[step][en ? "en" : "zh"]}
                  <span className="ml-auto text-[11px]">{en ? "usually 20-40s" : "通常 20-40 秒"}</span>
                </div>
              )}
            </section>
          ) : me ? (
            <MyAnalyses
              en={en}
              items={items}
              loading={mineLoading}
              error={mineError}
              activeId={activeId}
              onOpen={(id) => void openSaved(id)}
              onCollapse={collapse}
              onDelete={(id) => void removeSaved(id)}
              onNew={() => {
                setTab("new");
                setBrief(null);
                setActiveId(null);
                setErr(null);
              }}
              confirmId={confirmId}
              onAskDelete={setConfirmId}
            />
          ) : (
            <section className="rounded-[20px] border border-border bg-card p-5">
              <p className="text-[13px] font-semibold text-foreground">{en ? "Sign in to see your analyses" : "登录后才能看到「我的分析」"}</p>
              <p className="mt-1 text-[11.5px] leading-5 text-muted-foreground">
                {en ? "Results are stored on your account — one entry per site." : "分析结果存在你的账号下，同一个网址只保留一条。"}
              </p>
              <a href={loginHref} className="btn btn-outline mt-3 !h-8 gap-1.5 px-3 text-xs">
                <LogIn className="h-3.5 w-3.5" />
                {en ? "Sign in" : "去登录"}
              </a>
            </section>
          )}

          {err && (
            <div className="mt-3 rounded-[12px] border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-[12px] leading-5 text-destructive">
              {err}
              {errCode === "login" && (
                <a href={loginHref} className="ml-2 font-medium underline">
                  {en ? "Sign in" : "去登录"}
                </a>
              )}
              {errCode === "insufficient_points" && (
                <a href={p("/wallet/", locale)} className="ml-2 font-medium underline">
                  {en ? "Top up points" : "去充值积分"}
                </a>
              )}
            </div>
          )}

          {/* ==================== 报告 ==================== */}
          <div ref={reportRef} className="scroll-mt-24">
            {brief && (
              <div className="mt-4">
                <AnalysisReport
                  brief={brief}
                  en={en}
                  locale={locale}
                  cached={meta.cached}
                  charged={meta.charged}
                  price={quota.price}
                  copied={copied}
                  onCopy={(t, m) => void copy(t, m)}
                  onRegenerate={() =>
                    void run(brief.url, { platforms: brief.platforms ?? [], extra: brief.extra ?? "", force: true })
                  }
                  busy={busy}
                  onToSubmit={toSubmit}
                  onCollapse={tab === "mine" ? collapse : undefined}
                />
              </div>
            )}
          </div>
        </div>

        {/* ==================== 右栏 ==================== */}
        <aside className="lg:sticky lg:top-6">
          <section className="rounded-[16px] border border-border bg-card p-4">
            <p className="text-[12.5px] font-semibold text-foreground">{en ? "Quota" : "额度"}</p>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-display text-[22px] font-extrabold text-foreground">{quota.freeLeft}</span>
              <span className="text-[12px] text-muted-foreground">{en ? `/ ${quota.freeLimit} runs` : `/ ${quota.freeLimit} 次`}</span>
            </div>
            <p className="text-[11px] text-muted-foreground">{en ? "free runs left today (resets 00:00 GMT+8)" : "今日剩余免费次数（北京时间 0 点重置）"}</p>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              {me
                ? en
                  ? `${quota.balance} points · ${quota.price} per extra run`
                  : `${quota.balance} 积分 · 超出后 ${quota.price} 积分/次`
                : en
                  ? `${quota.price} points per run after that`
                  : `超出后 ${quota.price} 积分/次`}
            </p>
            <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-500"
                style={{ width: `${Math.min(100, (quota.freeLeft / Math.max(1, quota.freeLimit)) * 100)}%` }}
              />
            </div>
            <p className="mt-2.5 border-t border-border pt-2.5 text-[11px] leading-5 text-muted-foreground">
              {en
                ? "Re-opening a saved result is free. Regenerating the copy counts as a new run."
                : "重看已保存的结果免费；「重新生成」会用掉一次额度或积分。"}
            </p>
            {outOfFree && (
              <a href={p("/wallet/", locale)} className="btn btn-outline mt-2.5 !h-8 w-full gap-1.5 text-xs">
                <Coins className="h-3.5 w-3.5" />
                {en ? "Top up points" : "充值积分"}
              </a>
            )}
          </section>

          <section className="mt-3 rounded-[16px] border border-border bg-card p-4">
            <p className="text-[12.5px] font-semibold text-foreground">{en ? "What you get" : "会给你什么"}</p>
            <ul className="mt-2 space-y-1.5 text-[11.5px] leading-5 text-muted-foreground">
              <li>{en ? "· One-line intro and long description" : "· 一句话介绍 + 详细描述"}</li>
              <li>{en ? "· Best-fit category, tags, audience, pricing read" : "· 分类、标签、目标用户、定价判断"}</li>
              <li>{en ? "· Per platform: 3 steps + 2 ready-to-post copies" : "· 每个平台：3 步打法 + 2 条现成文案"}</li>
              <li>{en ? "· Everything saved under My analyses" : "· 结果自动存进「我的分析」"}</li>
            </ul>
            <p className="mt-3 border-t border-border pt-2.5 text-[11px] leading-5 text-muted-foreground">
              {en
                ? "AI only reads public page content. Check numbers and prices before publishing — nothing goes live without you."
                : "AI 只读公开页面内容；价格、数量自己核对。任何内容都不会自动发布。"}
            </p>
          </section>

          {loaded && !me && (
            <section className="mt-3 rounded-[16px] border border-border bg-card p-4">
              <p className="text-[12.5px] font-semibold text-foreground">{en ? "Sign in first" : "需要登录"}</p>
              <p className="mt-1 text-[11.5px] leading-5 text-muted-foreground">
                {en ? "Analysis requires an account so we can cap daily free runs." : "分析需要登录，主要用来记每天的免费次数和保存结果。"}
              </p>
              <a href={loginHref} className="btn btn-outline mt-2.5 !h-8 w-full gap-1.5 text-xs">
                <LogIn className="h-3.5 w-3.5" />
                {en ? "Sign in" : "去登录"}
              </a>
            </section>
          )}

          {me && (
            <p className="mt-3 flex items-center gap-1 px-1 text-[11px] text-muted-foreground">
              <Check className="h-3 w-3 text-accent" />
              {en ? "Signed in — results are saved automatically" : "已登录，结果会自动保存"}
            </p>
          )}
          <p className="mt-2 flex items-center gap-1 px-1 text-[11px] text-muted-foreground">
            <Sparkles className="h-3 w-3" />
            {en ? "Export: use “Fill the submit form” to pre-fill a listing" : "满意就点「带去提交产品」，字段会自动预填"}
          </p>
        </aside>
      </div>

      <PlatformPicker
        en={en}
        open={pickerOpen}
        initial={picked}
        initialExtra={extra}
        onClose={() => setPickerOpen(false)}
        onConfirm={(list, note) => {
          setPicked(list);
          setExtra(note);
          setPickerOpen(false);
          void run(url, { platforms: list, extra: note });
        }}
        onSkip={() => {
          setPickerOpen(false);
          setPicked([]);
          void run(url, { platforms: [] });
        }}
      />
    </>
  );
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CheckCircle2,
  Coins,
  ExternalLink,
  FileCode2,
  ImagePlus,
  Loader2,
  MailWarning,
  Package,
  UploadCloud,
  WandSparkles,
  X,
} from "lucide-react";
import { productCategories } from "@/data/product-categories";
import { productCategoryNameLocalized } from "@/i18n/data";
import { p } from "@/lib/paths";
import { base } from "@/lib/api-base";
import { isValidHttpUrl } from "@/lib/utils";
import { request } from "@/lib/net";
import { openTopUp } from "@/lib/topup";
import { fetchMe, type AuthUser } from "@/lib/auth";
import { Message } from "@/components/tool-ui";
import { analyzeSite, takeBrief, type SiteBrief } from "@/lib/site-brief";
import { shrinkImage } from "@/lib/image";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 提交表单的两种互不冲突的类型：
 *   product  —— 网站 / SaaS / 在线工具（外链），登录后走 /publish 自动收录到产品目录
 *   hosted   —— 自包含 HTML 工具，登录后页面上传 HTML，存后端并立即生成托管链接
 *
 * 两者都会自动出现在「产品」页的同一个列表里（不再分网站 / 在线工具）。
 */
type SubmitKind = "product" | "hosted";

interface FormState {
  kind: SubmitKind;
  name: string;
  websiteUrl: string;
  shortDescription: string;
  description: string;
  category: string;
  tags: string;
  iconUrl: string;
  developerName: string;
}

const initial: FormState = {
  kind: "product",
  name: "",
  websiteUrl: "",
  shortDescription: "",
  description: "",
  category: "ai-chat",
  tags: "",
  iconUrl: "",
  developerName: "",
};

type Errors = Partial<Record<keyof FormState, string>> & { htmlFile?: string };

const HOSTED_HTML_MAX = 1024 * 1024; /* 与后端 /hosted/submit 的上限一致 */
/** 草稿键：登录会整页跳走再回来，表单存在这里才不会白填一遍 */
const DRAFT_KEY = "solhub:submit-draft";

interface SubmitResult {
  kind: SubmitKind;
  message: string;
  via: "publish" | "hosted";
  /** hosted 上传成功后的托管页路径，如 /tools/?id=xxxx */
  path?: string;
  /** 本次实际扣除的积分（超额上架时 >0） */
  charged?: number;
  /** 积分不足：引导去钱包 */
  insufficient?: boolean;
}

interface QuotaInfo {
  owned: number;
  freeQuota: number;
  freeLeft: number;
  price: number;
  balance: number;
  /** 黄V进度：邮箱验证 + 名下作品满 badgeWorks 个 */
  verified?: boolean;
  emailVerified?: boolean;
  works?: number;
  badgeWorks?: number;
}

export default function SubmitForm({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [form, setForm] = useState<FormState>(() => {
    /* ?kind=hosted 直接落在「托管 HTML 工具」那一栏：
       工具列表的空态按钮、个人中心的「去上传工具」都指向这里，
       否则点进去看到的是「提交产品」表单，用户会以为自己走错了。 */
    try {
      const params = new URLSearchParams(window.location.search);
      /* 两个参数名历史上都出现过（?type=hosted 在「我的提交」空态里，
         ?kind=hosted 给工具列表空态用），都认 */
      const kind = params.get("kind") || params.get("type");
      if (kind === "hosted") return { ...initial, kind: "hosted" as SubmitKind };
    } catch {
      /* 取不到参数就用默认值 */
    }
    return initial;
  });
  const [errors, setErrors] = useState<Errors>({});
  const [showPreview, setShowPreview] = useState(false);
  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [me, setMe] = useState<AuthUser | null>(null);
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const htmlInputRef = useRef<HTMLInputElement>(null);
  const [htmlMeta, setHtmlMeta] = useState<{ name: string; size: number } | null>(null);
  const [htmlContent, setHtmlContent] = useState("");
  /* AI 分析：只补空白字段，用户已经写过的内容一律不动 */
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  /* 两步式提交：第一步只问网址（落地页），分析完或用户主动跳过才进第二步的完整表单。
     为什么不是「一上来就把整张表铺开」——表单一长，用户先看到的是十几行要填的东西，
     还没试就被劝退。先让他填一个网址、看到 AI 把内容填满，再进入「确认/修改」的心态。 */
  const [step, setStep] = useState<"url" | "form">("url");
  /* 图标：本机读成 data URL 先出预览，提交时才上传换短链接 */
  const [iconBusy, setIconBusy] = useState(false);
  const [iconErr, setIconErr] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  const pickIcon = async (file: File | undefined) => {
    if (!file) return;
    setIconErr(null);
    if (!/^image\//i.test(file.type)) {
      setIconErr(en ? "Please choose an image file." : "请选择图片文件（PNG / JPG / WebP / GIF）。");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setIconErr(en ? "Image is larger than 8MB." : "图片超过 8MB，请换一张。");
      return;
    }
    try {
      set("iconUrl", await shrinkImage(file));
    } catch {
      setIconErr(en ? "Could not read that image." : "图片读取失败，请换一张。");
    }
  };

  /** 提交前把本地图片换成 /icon/<id> 短链接；上传失败就原样退回 data URL，
      由 /publish 自己转存（两条路都能出图，不会再有「传了没图」）。 */
  const resolveIcon = async (): Promise<string> => {
    const raw = form.iconUrl.trim();
    if (!raw || !raw.startsWith("data:")) return raw;
    setIconBusy(true);
    try {
      const res = await request(`${base()}/icon`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl: raw }),
      }, { retries: 0 });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) return String(data.url);
    } catch {
      /* 网络失败：交给后端兜底 */
    } finally {
      setIconBusy(false);
    }
    return raw;
  };

  /** 把分析结果填进来。已有内容的字段跳过，避免覆盖用户手写的东西。 */
  const applyBrief = (brief: SiteBrief) => {
    let filled = 0;
    const next = { ...form };
    const put = (key: keyof FormState, val: string) => {
      if (val && !String(next[key] || "").trim()) {
        (next[key] as string) = val;
        filled += 1;
      }
    };
    put("name", brief.name);
    put("websiteUrl", brief.url);
    put("shortDescription", brief.tagline);
    put("description", brief.description);
    put("tags", brief.tags.join(", "));
    put("iconUrl", brief.icon);
    /* 分类是下拉框，空不了：只在用户没动过（还是默认值）时才换成 AI 的判断 */
    if (brief.category && next.category === initial.category) {
      next.category = brief.category;
      filled += 1;
    }
    setForm(next);
    setErrors({});
    setAiMsg({
      tone: "ok",
      text:
        filled > 0
          ? en
            ? `Filled ${filled} fields from AI — edit anything you like.`
            : `已用 AI 结果填入 ${filled} 个字段，都可以自己改。`
          : en
            ? "Those fields are already filled, so nothing was overwritten."
            : "这些字段你已经填过，没有覆盖任何内容。",
    });
  };

  const runAi = async () => {
    const target = form.websiteUrl.trim();
    if (!target || aiBusy) return;
    setAiBusy(true);
    setAiMsg(null);
    const res = await analyzeSite(target, locale);
    setAiBusy(false);
    if (!res.ok) {
      /* 分析失败不把人卡在第一步：提示原因，但仍然让 ta 手动填 —— 否则想提交的人直接走不通 */
      setAiMsg({ tone: "warn", text: res.error });
      setStep("form");
      return;
    }
    applyBrief(res.data);
    setStep("form");
  };

  useEffect(() => {
    /* 先恢复草稿：从登录页跳回来时，用户刚填的内容应该还在 */
    try {
      const raw = window.sessionStorage.getItem(DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { form?: Partial<FormState>; step?: "url" | "form" };
        if (parsed?.form && typeof parsed.form === "object") {
          setForm((f) => ({ ...f, ...parsed.form }));
          if (parsed.step === "form") setStep("form");
        }
      }
    } catch {
      /* 坏数据或隐私模式：当作没有草稿 */
    }

    void fetchMe().then((u) => {
      setMe(u);
      if (u) {
        void request(`${base()}/quota`, {}, { retries: 0 })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => { if (d && d.ok) setQuota(d as QuotaInfo); })
          .catch(() => { /* 配额拉取失败不影响表单使用 */ });
      }
    });
    /* 静态站读不到 query，只能在 island 挂载后从地址栏取 */
    try {
      const type = new URLSearchParams(window.location.search).get("type");
      if (type === "hosted" || type === "product") {
        setForm((f) => ({ ...f, kind: type }));
        /* 托管工具没有「分析官网」这一步（它是要传 HTML 文件），直接进表单 */
        if (type === "hosted") setStep("form");
      }
    } catch {
      /* 地址栏解析失败时保持默认选项卡 */
    }
    /* 从「AI 分析」页带过来的结果：预填空白字段，读完即删。
       带了结果就不用再问一遍网址——用户刚在分析页填过，直接进第二步。 */
    const carried = takeBrief();
    if (carried) {
      applyBrief(carried);
      setStep("form");
    }
  }, []);

  /* 每次改动都落一次草稿；提交成功后清掉，免得下次回来又是旧内容 */
  useEffect(() => {
    try {
      if (status === "success") window.sessionStorage.removeItem(DRAFT_KEY);
      else window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ form, step }));
    } catch {
      /* 写不进去就退回「不存草稿」，不影响提交 */
    }
  }, [form, step, status]);

  const isHosted = form.kind === "hosted";
  const needsUrl = !isHosted;

  const categoryLabel = useMemo(() => {
    const c = productCategories.find((x) => x.slug === form.category);
    return productCategoryNameLocalized(form.category, c?.name ?? form.category, locale);
  }, [form.category, locale]);

  const set = (key: keyof FormState, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
    setStatus("idle");
  };

  const setKind = (kind: SubmitKind) => {
    setForm((f) => ({ ...f, kind, category: "ai-chat" }));
    setErrors({});
    setStatus("idle");
    setShowPreview(false);
    setResult(null);
  };

  /** 读取用户选择的 HTML 文件（前端先做类型/大小校验，后端还有一道） */
  const handleHtmlFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; /* 允许重选同一个文件 */
    if (!file) return;
    if (!/\.html?$/i.test(file.name)) {
      setErrors((er) => ({ ...er, htmlFile: en ? "Please choose an .html file." : "请选择 .html 文件。" }));
      return;
    }
    if (file.size > HOSTED_HTML_MAX) {
      setErrors((er) => ({ ...er, htmlFile: en ? "File is over the 1MB limit." : "文件超过 1MB 上限，请精简后重试。" }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setHtmlContent(String(reader.result || ""));
      setHtmlMeta({ name: file.name, size: file.size });
      setErrors((er) => ({ ...er, htmlFile: undefined }));
      setStatus("idle");
    };
    reader.onerror = () => {
      setErrors((er) => ({ ...er, htmlFile: en ? "Failed to read the file." : "文件读取失败，请重试。" }));
    };
    reader.readAsText(file);
  };

  const clearHtmlFile = () => {
    setHtmlContent("");
    setHtmlMeta(null);
    if (htmlInputRef.current) htmlInputRef.current.value = "";
  };

  const validate = (): Errors => {
    const e: Errors = {};
    if (!form.name.trim()) e.name = en ? "Please enter a name." : "请输入名称。";
    else if (form.name.trim().length > 80) e.name = en ? "Name must be under 80 characters." : "名称请控制在 80 字以内。";

    if (needsUrl) {
      if (!form.websiteUrl.trim()) {
        e.websiteUrl = en ? "Please enter the product website URL." : "请输入产品官网 URL。";
      } else if (!isValidHttpUrl(form.websiteUrl.trim())) {
        e.websiteUrl = en ? "URL must start with http:// or https://." : "URL 需以 http:// 或 https:// 开头。";
      }
    } else if (form.websiteUrl.trim() && !isValidHttpUrl(form.websiteUrl.trim())) {
      e.websiteUrl = en ? "URL must start with http:// or https://." : "URL 需以 http:// 或 https:// 开头。";
    }

    if (!form.shortDescription.trim()) e.shortDescription = en ? "Please enter a one-line description." : "请输入一句话介绍。";
    else if (form.shortDescription.trim().length > 200) e.shortDescription = en ? "One-line description must be under 200 characters." : "一句话介绍请控制在 200 字以内。";
    if (!form.description.trim()) e.description = en ? "Please enter a detailed description." : "请输入详细描述。";
    else if (form.description.trim().length > 2000) e.description = en ? "Detailed description must be under 2000 characters." : "详细描述请控制在 2000 字以内。";

    const tagCount = form.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean).length;
    if (tagCount === 0) e.tags = en ? "Add at least one tag (comma-separated)." : "至少填写一个标签（用逗号分隔）。";
    else if (tagCount > 8) e.tags = en ? "At most 8 tags." : "标签最多 8 个。";
    if (form.iconUrl.trim() && !isValidHttpUrl(form.iconUrl.trim()) && !form.iconUrl.startsWith("data:")) {
      e.iconUrl = en ? "Icon URL must start with http:// or https://." : "图标 URL 需以 http:// 或 https:// 开头。";
    }
    if (!form.developerName.trim()) e.developerName = en ? "Please enter the author or team name." : "请输入作者 / 团队名称。";
    else if (form.developerName.trim().length > 80) e.developerName = en ? "Name must be under 80 characters." : "名称请控制在 80 字以内。";
    return e;
  };

  const handlePreview = () => {
    const e = validate();
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;
    setShowPreview(true);
  };

  const handleSubmit = async () => {
    /* 只接受登录提交：产品必须挂在自己账号下，才能后续修改或下架。
       以前未登录会拼一封 mailto 邮件，2026-12-12 起取消，邮件地址也一并撤掉。 */
    if (!me) {
      setStatus("error");
      setResult({
        kind: form.kind,
        via: "publish",
        message: en
          ? "Log in to submit. Every listing is tied to the account that published it, so you can edit or remove it later."
          : "请先登录再提交：每条收录都挂在提交它的账号名下，之后可以自己修改或下架。",
      });
      return;
    }

    const e = validate();
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;

    /* 产品 + 已登录：自动收录到产品目录（链接可达性由后端检测） */
    if (form.kind === "product" && me) {
      setStatus("submitting");
      try {
        const iconUrl = await resolveIcon();
        const res = await request(`${base()}/publish`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.name.trim(),
            shortDescription: form.shortDescription.trim(),
            description: form.description.trim(),
            websiteUrl: form.websiteUrl.trim(),
            category: form.category,
            tags: form.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
            iconUrl: iconUrl || undefined,
            developerName: form.developerName.trim(),
          }),
        }, { retries: 0 });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setStatus("error");
          setResult({
            kind: "product",
            via: "publish",
            message: data.error || `提交失败（${res.status}）`,
            insufficient: data.code === "insufficient_points",
          });
          if (data.code === "insufficient_points" && quota) {
            setQuota({ ...quota, balance: typeof data.balance === "number" ? data.balance : quota.balance });
            openTopUp({
              need: typeof data.need === "number" ? data.need : quota.price || 100,
              have: typeof data.balance === "number" ? data.balance : quota.balance,
              reason: en ? "Listing a product" : "发布产品",
              locale,
            });
          }
          return;
        }
        if (quota) {
          setQuota({
            ...quota,
            owned: quota.owned + 1,
            freeLeft: Math.max(0, quota.freeLeft - 1),
            balance: typeof data.balanceAfter === "number" ? data.balanceAfter : quota.balance,
          });
        }
        const charged = typeof data.charged === "number" ? data.charged : 0;
        const baseMessage = data.verifiedGranted
          ? (en
            ? "Published! Your product is live, and your developer badge is on (verified email + a live product) — check it on your profile."
            : "发布成功！产品已收录上线，邮箱已验证，黄V已自动点亮——去个人主页看看吧。")
          : (en
            ? "Published! Your product is live on the community list (site rebuilds within ~2 minutes). Manage it anytime in My Account."
            : "发布成功！产品已自动收录上线（网站约 2 分钟内刷新展示）。可以在「个人中心」随时编辑或删除。");
        setStatus("success");
        setResult({
          kind: "product",
          via: "publish",
          charged,
          message: charged > 0
            ? `${baseMessage} ${en ? `${charged} points were deducted for this listing.` : `本次上架已扣除 ${charged} 积分。`}`
            : baseMessage,
        });
        return;
      } catch {
        setStatus("error");
        setResult({ kind: "product", via: "publish", message: en ? "Network error. Please retry." : "网络错误，请稍后重试。" });
        return;
      }
    }

    /* 托管工具：登录后直接上传 HTML，后端存储并立即生成托管链接。 */
    if (isHosted) {
      if (!me) {
        setStatus("error");
        setResult({
          kind: "hosted",
          via: "hosted",
          message: en
            ? "Please log in first — hosted tools belong to your account so you can manage or delete them."
            : "请先登录再上传托管工具：工具会归属到你的账号，方便后续管理或删除。",
        });
        return;
      }
      if (!htmlContent.trim()) {
        setErrors((er) => ({ ...er, htmlFile: en ? "Choose an .html file first." : "请先选择 .html 文件。" }));
        return;
      }
      setStatus("submitting");
      try {
        const iconUrl = await resolveIcon();
        const res = await request(`${base()}/hosted/submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.name.trim(),
            description: form.shortDescription.trim(),
            category: form.category,
            tags: form.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
            websiteUrl: form.websiteUrl.trim(),
            icon: iconUrl || "",
            html: htmlContent,
          }),
        }, { retries: 0 });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setStatus("error");
          setResult({
            kind: "hosted",
            via: "hosted",
            message: data.error || data.message || `上传失败（${res.status}）`,
            insufficient: data.code === "insufficient_points",
          });
          if (data.code === "insufficient_points") {
            openTopUp({
              need: typeof data.need === "number" ? data.need : quota?.price || 100,
              have: typeof data.balance === "number" ? data.balance : quota?.balance,
              reason: en ? "Uploading a hosted tool" : "上传托管工具",
              locale,
            });
          }
          return;
        }
        clearHtmlFile();
        setStatus("success");
        setResult({
          kind: "hosted",
          via: "hosted",
          path: data.path || `/tools/?id=${data.id}`,
          message: en
            ? "Hosted! Your tool is live and now listed under Products → Online tools. The sandboxed link works immediately and can be shared anywhere."
            : "托管成功！工具已立即上线，并出现在「产品」列表里；沙箱链接可以随时打开和分享。",
        });
        return;
      } catch {
        setStatus("error");
        setResult({ kind: "hosted", via: "hosted", message: en ? "Network error. Please retry." : "网络错误，请稍后重试。" });
        return;
      }
    }

    /* 兜底：上面的登录判断已经拦过一次，这里只防状态竞态 */
    setStatus("error");
    setResult({
      kind: "product",
      via: "publish",
      message: en
        ? "Please log in first — products are published under your own account."
        : "请先登录再提交：产品会归到你自己的账号名下。",
    });
  };

  /* 登录后跳回的地址：托管与产品分别回到各自的提交页 */
  const nextPath = isHosted ? "/submit/?type=hosted" : "/submit/";

  return (
    <div className="space-y-4">
      {/* 只接受登录提交：先把「要登录」讲在第一步之前，别让人填完一整页才被拦 */}
      {!me && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-border bg-secondary/40 px-4 py-3">
          <p className="text-[12px] leading-5 text-foreground/80">
            {isHosted
              ? (en
                  ? "Log in to upload — the tool is tied to your account."
                  : "登录后才能上传托管工具，工具会归到你账号名下。")
              : (en
                  ? "Log in to submit — every listing is tied to your account, so you can edit or remove it later."
                  : "提交前需要先登录：收录会挂在你自己的账号名下，之后可以自己修改或下架。")}
          </p>
          <a
            href={p(`/login/?next=${encodeURIComponent(nextPath)}`, locale)}
            className="btn btn-accent shrink-0 !h-8 px-3.5 text-xs"
          >
            {en ? "Log in" : "登录"}
          </a>
        </div>
      )}
      {/* ---------- 第一步：只问网址 ---------- */}
      {step === "url" && !isHosted && (
        <div className="py-2 sm:py-6">
          <h2 className="font-display text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
            {en ? "Submit your product" : "添加你的产品"}
          </h2>
          <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
            {en
              ? "Paste the URL. We read the page for you."
              : "贴上官网地址，剩下的交给我们。"}
          </p>

          <label htmlFor="submit-url" className="mt-6 block text-[12px] font-semibold text-foreground">
            {en ? "Product website" : "产品网址"}
            <span className="ml-1 text-accent">*</span>
          </label>
          <input
            id="submit-url"
            type="url"
            value={form.websiteUrl}
            onChange={(e) => set("websiteUrl", e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void runAi();
              }
            }}
            placeholder="example.com"
            autoComplete="url"
            autoFocus
            className="input mt-1.5 h-11 w-full max-w-md font-mono !text-[13px]"
          />

          <button
            type="button"
            onClick={() => void runAi()}
            disabled={aiBusy || !form.websiteUrl.trim()}
            className="btn btn-accent mt-4 !h-10 w-full max-w-md gap-2 px-4 text-[13px] disabled:opacity-50"
          >
            {aiBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {aiBusy ? (en ? "Reading the site…" : "正在读取该网站…") : en ? "Continue" : "继续"}
          </button>

          <button
            type="button"
            onClick={() => setStep("form")}
            className="mt-3 block text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {en ? "Fill in manually instead" : "我自己填"}
          </button>
        </div>
      )}

      {step === "form" && (
        <>
      {/* AI 速填：表单第一屏就是它 */}
      {!isHosted && (
        <div className="rounded-[10px] border border-accent/35 bg-accent/[0.06] p-4">
          <div className="flex items-start gap-2.5">
            <WandSparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-foreground">{en ? "Let AI fill the form" : "让 AI 替你填表"}</p>
              <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                {en
                  ? "Paste your URL — AI reads the site and fills name, intro, category, tags and logo. Anything you typed yourself stays untouched."
                  : "粘贴官网链接，自动读出名称、介绍、分类、标签和图标；你手写过的内容不会被覆盖。"}
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              value={form.websiteUrl}
              onChange={(e) => set("websiteUrl", e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void runAi();
                }
              }}
              placeholder="https://your-product.com"
              className="input h-10 flex-1 font-mono !text-[13px]"
              aria-label={en ? "Product website URL" : "产品官网链接"}
            />
            <button
              type="button"
              onClick={() => void runAi()}
              disabled={aiBusy || !form.websiteUrl.trim()}
              className="btn btn-accent !h-10 shrink-0 px-4"
            >
              {aiBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <WandSparkles className="h-4 w-4" aria-hidden="true" />
              )}
              {aiBusy ? (en ? "Reading…" : "正在读…") : en ? "Fill with AI" : "AI 填写"}
            </button>
          </div>
          {aiMsg ? (
            <p className={`mt-2 text-[12px] leading-5 ${aiMsg.tone === "ok" ? "text-success" : "text-destructive"}`}>
              {aiMsg.text}
              {aiMsg.tone === "warn" && (
                <>
                  {" "}
                  <a href={p("/chat/", locale)} className="font-medium underline">
                    {en ? "Ask the Assistant" : "去问助理"}
                  </a>
                </>
              )}
            </p>
          ) : (
            <p className="mt-2 text-[12px] leading-5 text-muted-foreground/80">
              {en ? "Only the URL is required — everything below stays editable." : "只填网址就够了，下面的内容都能改。"}
            </p>
          )}
        </div>
      )}

      {/* 额度：一行，不是一整块 */}
      {me && quota && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[12px] text-muted-foreground">
          <Coins className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span>
            {en
              ? `${quota.owned} live · ${quota.freeLeft} free slot${quota.freeLeft === 1 ? "" : "s"} left · ${quota.balance} pts`
              : `在架 ${quota.owned} 个 · 免费名额剩 ${quota.freeLeft} 个 · 余额 ${quota.balance} 积分`}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {quota.verified
              ? (en ? "yellow badge on" : "黄V已点亮")
              : en
                ? `badge ${quota.works ?? 0}/${quota.badgeWorks ?? 1}${quota.emailVerified ? "" : " · email unverified"}`
                : `黄V ${quota.works ?? 0}/${quota.badgeWorks ?? 1}${quota.emailVerified ? "" : " · 邮箱未验证"}`}
          </span>
          {quota.freeLeft <= 0 && (
            <>
              <span aria-hidden="true">·</span>
              <a href={p("/wallet/", locale)} className="font-medium text-accent hover:underline">
                {en ? "top up points" : "去充积分"}
              </a>
            </>
          )}
        </div>
      )}

      {/* 邮箱没验证：直接拦住提交，别让人填完一整页才被服务端退回来 */}
      {me && quota && quota.emailVerified === false && (
        <div className="flex items-start gap-2 rounded-[10px] border border-amber-400/35 bg-amber-400/10 px-3 py-2.5 text-[12px] leading-5 text-amber-900 dark:text-amber-200">
          <MailWarning className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {en ? "Verify your email before publishing. Open " : "提交前需要先验证邮箱：打开 "}
            <a href={p("/account/", locale)} className="font-semibold underline decoration-amber-500/60 underline-offset-2">
              {en ? "Account → Security" : "个人中心 → 账号安全"}
            </a>
            {en
              ? " to send the verification email, then click the link in it and come back here."
              : " 发送验证邮件，点开邮件里的链接后再回来提交。"}
          </span>
        </div>
      )}

      {/* 类型切换 */}
      <div role="tablist" aria-label={en ? "Submission type" : "提交类型"} className="grid gap-2 sm:grid-cols-2">
        <TypeTab
          active={form.kind === "product"}
          onClick={() => setKind("product")}
          icon={<Package className="h-4 w-4" aria-hidden="true" />}
          title={en ? "Website / online tool" : "网站 / 在线工具"}
          desc={en ? "External link, live once it opens" : "外链产品，能打开就上线"}
        />
        <TypeTab
          active={isHosted}
          onClick={() => setKind("hosted")}
          icon={<FileCode2 className="h-4 w-4" aria-hidden="true" />}
          title={en ? "Hosted HTML tool" : "托管 HTML 工具"}
          desc={en ? "Upload one file, runs in sandbox" : "上传单个文件，沙箱运行"}
        />
      </div>

      <div ref={formRef} className="scroll-mt-6">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
          }}
          noValidate
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={form.kind === "product" ? (en ? "Product name" : "产品名称") : (en ? "Tool name" : "工具名称")}
              required
              error={errors.name}
            >
              <input
                type="text"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder={form.kind === "product" ? (en ? "e.g. SolHub" : "例如：SolHub") : (en ? "e.g. Markdown editor" : "例如：Markdown 编辑器")}
                className="input"
                aria-required="true"
              />
            </Field>
            <Field
              label={needsUrl ? (en ? "Website URL" : "官网链接") : (en ? "Tool homepage (optional)" : "工具主页（可选）")}
              required={needsUrl}
              error={errors.websiteUrl}
            >
              <input
                type="url"
                value={form.websiteUrl}
                onChange={(e) => set("websiteUrl", e.target.value)}
                placeholder="https://example.com"
                className="input font-mono sm:!text-[13px]"
                aria-required={needsUrl}
              />
            </Field>
          </div>

          {isHosted && (
            <Field
              label={en ? "HTML file" : "HTML 文件"}
              required
              error={errors.htmlFile}
              hint={en ? "≤1MB, self-contained" : "≤1MB，样式与脚本内联"}
            >
              <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-dashed border-border-strong bg-secondary/40 p-3.5">
                <label className="btn btn-outline shrink-0 cursor-pointer !h-9">
                  <UploadCloud className="h-4 w-4" aria-hidden="true" />
                  {htmlMeta ? (en ? "Replace file" : "重新选择") : en ? "Choose .html" : "选择 .html"}
                  <input
                    ref={htmlInputRef}
                    type="file"
                    accept=".html,.htm,text/html"
                    className="hidden"
                    onChange={handleHtmlFile}
                  />
                </label>
                {htmlMeta ? (
                  <div className="min-w-0 flex-1 text-[13px]">
                    <p className="truncate font-medium text-foreground">{htmlMeta.name}</p>
                    <p className="text-muted-foreground">{(htmlMeta.size / 1024).toFixed(1)} KB</p>
                  </div>
                ) : (
                  <p className="min-w-0 flex-1 text-[12px] leading-5 text-muted-foreground">
                    {en ? "Runs in a sandboxed iframe — no access to SolHub cookies." : "在沙箱 iframe 内运行，访问不到 SolHub 的 Cookie。"}
                  </p>
                )}
                {htmlMeta && (
                  <button type="button" onClick={clearHtmlFile} className="btn btn-outline shrink-0 !h-8 px-3 text-xs">
                    {en ? "Remove" : "移除"}
                  </button>
                )}
              </div>
            </Field>
          )}

          <Field
            label={en ? "One-line intro" : "一句话介绍"}
            required
            error={errors.shortDescription}
            hint={`${form.shortDescription.length}/200`}
          >
            <textarea
              value={form.shortDescription}
              onChange={(e) => set("shortDescription", e.target.value)}
              rows={2}
              placeholder={en ? "e.g. A free JSON formatter that runs entirely in your browser." : "例如：免费的在线 JSON 格式化工具，纯浏览器运行，不用登录。"}
              className="input resize-y"
              aria-required="true"
            />
          </Field>

          <Field
            label={en ? "Detailed description" : "详细描述"}
            required
            error={errors.description}
            hint={`${form.description.length}/2000`}
          >
            <textarea
              value={form.description}
              onChange={(e) => set("description", e.target.value)}
              rows={5}
              placeholder={en
                ? "What it is · who it's for · what makes it different"
                : "它是什么 · 给谁用 · 有什么不一样"}
              className="input resize-y"
              aria-required="true"
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={en ? "Category" : "分类"} required>
              <select value={form.category} onChange={(e) => set("category", e.target.value)} className="input select" aria-required="true">
                {productCategories.map((c) => (
                  <option key={c.slug} value={c.slug}>{productCategoryNameLocalized(c.slug, c.name, locale)}</option>
                ))}
              </select>
            </Field>
            <Field label={en ? "Tags" : "标签"} required error={errors.tags} hint={en ? "comma-separated, max 8" : "逗号分隔，最多 8 个"}>
              <input
                type="text"
                value={form.tags}
                onChange={(e) => set("tags", e.target.value)}
                placeholder="video, ai, free"
                className="input"
                aria-required="true"
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={en ? "Logo" : "图标"} error={errors.iconUrl || iconErr || undefined} hint={en ? "auto-resized" : "自动压缩"}>
              <div className="flex items-center gap-2.5">
                <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-[10px] border border-border bg-card">
                  {form.iconUrl ? (
                    <img src={form.iconUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <ImagePlus className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  )}
                </span>
                <label className="btn btn-outline shrink-0 cursor-pointer !h-9 px-3 text-xs">
                  {form.iconUrl ? (en ? "Replace" : "换一张") : en ? "Upload" : "上传图片"}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void pickIcon(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
                {form.iconUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      set("iconUrl", "");
                      setIconErr(null);
                    }}
                    className="btn btn-outline !h-9 !w-9 !px-0"
                    aria-label={en ? "Remove logo" : "移除图标"}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <input
                type="url"
                value={form.iconUrl.startsWith("data:") ? "" : form.iconUrl}
                onChange={(e) => set("iconUrl", e.target.value)}
                placeholder={en ? "or paste an image URL" : "或粘贴图片链接"}
                className="input mt-2 h-9 font-mono !text-[12px]"
              />
            </Field>
            <Field label={en ? "Developer / team" : "开发者 / 团队"} required error={errors.developerName}>
              <input
                type="text"
                value={form.developerName}
                onChange={(e) => set("developerName", e.target.value)}
                placeholder={en ? "Your name or team name" : "你的名字或团队名"}
                className="input"
                aria-required="true"
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
            {!me ? (
              <a href={p(`/login/?next=${encodeURIComponent(nextPath)}`, locale)} className="btn btn-accent !h-10 px-6">
                {isHosted ? (en ? "Log in to upload" : "登录后上传") : (en ? "Log in to submit" : "登录后提交")}
              </a>
            ) : (
              <button type="submit" disabled={status === "submitting" || iconBusy || (!!quota && quota.emailVerified === false)} className="btn btn-accent !h-10 px-6">
                {status === "submitting" || iconBusy ? (
                  <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {iconBusy ? (en ? "Uploading logo…" : "正在上传图标…") : en ? "Submitting…" : "提交中…"}</>
                ) : isHosted ? (
                  <>{en ? "Upload & host" : "上传并托管"}</>
                ) : (
                  <>{en ? "Publish now" : "提交并上线"}</>
                )}
              </button>
            )}
            <button type="button" onClick={handlePreview} className="text-[12px] font-medium text-muted-foreground hover:text-foreground">
              {en ? "Preview first" : "先预览一下"}
            </button>
            <span className="ml-auto text-[12px] leading-4 text-muted-foreground/80">
              {en ? "Live once the link opens · illegal content removed" : "链接能打开就上线 · 违规内容会下架"}
            </span>
          </div>
        </form>
      </div>

      {/* 预览 */}
      {showPreview && Object.values(errors).every((v) => !v) && (
        <div className="card border-accent/30 p-4">
          <p className="mb-2.5 flex items-center gap-2 text-[13px] font-bold text-foreground">
            <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
            {en ? "Preview" : "预览"}
          </p>
          <dl className="grid gap-x-6 gap-y-2 text-[12px] sm:grid-cols-2">
            <PreviewRow label={en ? "Name" : "名称"} value={form.name} />
            <PreviewRow label="URL" value={form.websiteUrl || (isHosted ? (en ? "(hosted here)" : "（本站托管）") : "")} />
            <PreviewRow label={en ? "Category" : "分类"} value={categoryLabel} />
            <PreviewRow label={en ? "Tags" : "标签"} value={form.tags} />
            <PreviewRow label={en ? "Developer" : "开发者"} value={form.developerName} />
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">{en ? "One-line intro" : "一句话介绍"}</dt>
              <dd className="mt-0.5 text-foreground">{form.shortDescription}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">{en ? "Detailed description" : "详细描述"}</dt>
              <dd className="mt-0.5 whitespace-pre-line text-foreground">{form.description}</dd>
            </div>
          </dl>
        </div>
      )}

      {/* 结果反馈 */}
      {status === "success" && result && (
        <div className="card border-success/30 bg-success/5 p-4">
          <p className="flex items-center gap-2 text-[13px] font-bold text-success">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            {en ? "Done" : "提交完成"}
          </p>
          <p className="mt-1.5 text-[12px] leading-6 text-foreground/75">{result.message}</p>
          {typeof result.charged === "number" && result.charged > 0 && (
            <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-2.5 py-1 text-[12px] font-medium text-accent">
              <Coins className="h-3 w-3" aria-hidden="true" />
              {en ? `-${result.charged} pts` : `已扣 ${result.charged} 积分`}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {result.via === "hosted" && result.path ? (
              <>
                <a href={p(result.path, locale)} className="btn btn-accent !h-8 px-3 text-xs">
                  {en ? "Open your tool" : "打开托管页"} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <a href={p("/launches/?kind=tool", locale)} className="btn btn-outline !h-8 px-3 text-xs">
                  {en ? "See it under Tools" : "在产品页看工具"}
                </a>
              </>
            ) : (
              <a href={p("/launches/", locale)} className="btn btn-accent !h-8 px-3 text-xs">
                {en ? "View products" : "查看产品"} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
            {result.via === "publish" && me && (
              <a href={p("/my-submissions/", locale)} className="btn btn-outline !h-8 px-3 text-xs">
                {en ? "My account" : "个人中心"}
              </a>
            )}
          </div>
        </div>
      )}

      {status === "error" && result && (
        <div className="space-y-2.5">
          <Message tone="error">{result.message}</Message>
          {result.insufficient && (
            <button
              type="button"
              onClick={() => openTopUp({ need: 100, have: quota?.balance, reason: en ? "Listing a product" : "发布产品", locale })}
              className="btn btn-accent !h-9 px-4 text-xs"
            >
              {en ? "Top up points" : "充值积分"}
            </button>
          )}
        </div>
      )}
        </>
      )}
    </div>
  );
}

function TypeTab({
  active,
  onClick,
  icon,
  title,
  desc,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex flex-col items-start gap-1 rounded-[10px] border p-3.5 text-left transition-colors ${
        active
          ? "border-accent/50 bg-accent/5"
          : "border-border bg-card hover:border-border-strong"
      }`}
    >
      <span className={`flex items-center gap-2 text-sm font-bold ${active ? "text-accent" : "text-foreground"}`}>
        {icon}
        {title}
      </span>
      <span className="text-xs text-muted-foreground">{desc}</span>
    </button>
  );
}

function Field({
  label,
  required,
  error,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label className="label !mb-0">
          {label}
          {required && <span className="ml-0.5 text-destructive" aria-hidden="true">*</span>}
        </label>
        {hint && <span className="shrink-0 text-[11px] text-muted-foreground">{hint}</span>}
      </div>
      {children}
      {error && (
        <p className="mt-1.5 text-xs text-destructive" role="alert">{error}</p>
      )}
    </div>
  );
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-all text-foreground">{value || "—"}</dd>
    </div>
  );
}

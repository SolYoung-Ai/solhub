import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { usesEnglishCopy } from "@/i18n";
import { ArrowLeft, GripVertical, ImagePlus, Loader2, Plus, Sparkles, Trash2, X } from "lucide-react";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { fetchMe, type AuthUser } from "@/lib/auth";
import { openTopUp } from "@/lib/topup";
import { fetchRewards, type RewardCard } from "@/lib/rewards";
import { fetchWallet } from "@/lib/wallet";
import {
  aiDraftEvent,
  createEvent,
  editEvent,
  EVENT_CATEGORIES,
  EVENT_PLANS,
  getEvent,
  uploadEventCover,
  type EventAiDraft,
  type EventField,
  type EventPayload,
} from "@/lib/events";

/** 活动封面统一比例：2:1（1200×600），与活动列表卡片一致 */
const COVER_ASPECT = 2 / 1;
const COVER_OUT_W = 1200;
const COVER_OUT_H = 600;

const DEFAULT_FIELDS: EventField[] = [
  { key: "intro", label: "报名原因", type: "textarea", required: true, placeholder: "用一段话说清你为什么想参加" },
  { key: "contact", label: "联系方式", type: "text", required: true, placeholder: "微信 / Telegram / 手机号" },
  { key: "work", label: "产品或链接", type: "url", required: false, placeholder: "https://" },
];

const FIELD_TYPES: { value: EventField["type"]; label: string }[] = [
  { value: "text", label: "单行文本" },
  { value: "textarea", label: "多行文本" },
  { value: "url", label: "链接" },
  { value: "email", label: "邮箱" },
  { value: "tel", label: "电话" },
  { value: "number", label: "数字" },
  { value: "product", label: "选择产品" },
];

function newFieldKey() {
  return "f" + Math.random().toString(36).slice(2, 7);
}

/**
 * 创建 / 编辑活动。
 * 编辑模式由 ?id= 触发：已发布的活动只锁定时间与名额，其余仍可改。
 */
export default function EventForm({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [eventId, setEventId] = useState("");
  const [locked, setLocked] = useState(false);
  const [published, setPublished] = useState(false);

  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [cover, setCover] = useState("");
  const [coverErr, setCoverErr] = useState("");
  const [cropSrc, setCropSrc] = useState("");
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState("other");
  const [tags, setTags] = useState("");
  const [days, setDays] = useState(7);
  const [balance, setBalance] = useState<number | null>(null);
  const [capacity, setCapacity] = useState("");
  const [mode, setMode] = useState<"open" | "approval">("open");
  const [location, setLocation] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [audience, setAudience] = useState("");
  const [customText, setCustomText] = useState("");
  const [requireProduct, setRequireProduct] = useState(false);
  const [fields, setFields] = useState<EventField[]>(DEFAULT_FIELDS);
  function pickCoverFile(file: File | undefined) {
    if (!file) return;
    setCoverErr("");
    if (!/^image\//i.test(file.type)) {
      setCoverErr(en ? "Please choose an image file (PNG / JPG / WebP)." : "请选择图片文件（PNG / JPG / WebP）。");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setCoverErr(en ? "Image must be under 8MB." : "图片超过 8MB，请换一张。");
      return;
    }
    if (cropSrc) URL.revokeObjectURL(cropSrc);
    setCropSrc(URL.createObjectURL(file));
    if (coverInputRef.current) coverInputRef.current.value = "";
  }

  function closeCrop() {
    if (cropSrc) URL.revokeObjectURL(cropSrc);
    setCropSrc("");
  }

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const dragFromRef = useRef<number | null>(null);
  const dragToRef = useRef<number | null>(null);

  /** 拖动左侧手柄调整报名字段顺序（鼠标与触屏通用） */
  function moveField(from: number, to: number) {
    setFields((prev) => {
      if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) return prev;
      const next = prev.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  function startFieldDrag(e: ReactPointerEvent<HTMLSpanElement>, index: number) {
    if (fields.length < 2) return;
    e.preventDefault();
    dragFromRef.current = index;
    dragToRef.current = index;
    setDragIndex(index);
    setOverIndex(index);
  }

  useEffect(() => {
    if (dragIndex === null) return;
    const findIndexAt = (x: number, y: number): number | null => {
      const el = document.elementFromPoint(x, y);
      const row = el && (el as HTMLElement).closest("[data-field-index]");
      if (!row) return null;
      const idx = Number(row.getAttribute("data-field-index"));
      return Number.isInteger(idx) ? idx : null;
    };
    const onMove = (ev: PointerEvent) => {
      ev.preventDefault();
      const idx = findIndexAt(ev.clientX, ev.clientY);
      if (idx !== null && idx !== dragToRef.current) {
        dragToRef.current = idx;
        setOverIndex(idx);
      }
    };
    const finish = () => {
      const from = dragFromRef.current;
      const to = dragToRef.current;
      if (from !== null && to !== null && from !== to) moveField(from, to);
      dragFromRef.current = null;
      dragToRef.current = null;
      setDragIndex(null);
      setOverIndex(null);
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragIndex]);

  /* AI 起草：用户几句口语 → 填进空字段，已有内容不覆盖（除非他点「覆盖」） */
  const [brief, setBrief] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [launchCards, setLaunchCards] = useState<RewardCard[]>([]);
  const [useLaunchCard, setUseLaunchCard] = useState(false);
  const [aiErr, setAiErr] = useState("");
  const [aiDraft, setAiDraft] = useState<EventAiDraft | null>(null);
  const [aiMeta, setAiMeta] = useState("");
  const [aiSkipped, setAiSkipped] = useState<string[]>([]);

  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    const id = qs.get("id") || "";
    setEventId(id);
    void fetchMe().then(async (u) => {
      setUser(u);
      void fetchWallet().then((r) => {
        if (r.ok && r.data) setBalance(r.data.balance);
      });
      if (!id) {
        if (u?.email) setContactEmail(u.email);
        setChecking(false);
        return;
      }
      const res = await getEvent(id);
      if (res.ok && res.data) {
        const e = res.data.event;
        if (!res.data.canManage) {
          setError(en ? "You can only edit your own events." : "只能编辑自己发起的活动。");
          setChecking(false);
          return;
        }
        setTitle(e.title);
        setSummary(e.summary || "");
        setDescription(e.description || "");
        setCover(e.cover || "");
        setCategory(e.category || "other");
        setTags((e.tags || []).join(", "));
        setDays(e.durationDays || 7);
        setCapacity(e.capacity ? String(e.capacity) : "");
        setMode(e.registrationMode);
        setLocation(e.location || "");
        setContactEmail(e.contactEmail || "");
        setAudience(e.audience || "");
        setCustomText(e.eligibility?.customText || "");
        setRequireProduct(!!e.eligibility?.requireProduct);
        if (Array.isArray(e.formFields) && e.formFields.length) setFields(e.formFields);
        setLocked(e.status === "published");
        setPublished(e.status === "published");
      } else {
        setError(res.error || "加载失败");
      }
      setChecking(false);
    });
  }, [en]);

  async function submit(asDraft: boolean) {
    setError("");
    if (title.trim().length < 4) return setError(en ? "Title needs at least 4 characters" : "标题至少 4 个字");
    const plan = EVENT_PLANS.find((p) => p.days === days);
    if (!plan) return setError(en ? "Choose a duration" : "请选择活动时长");
    const pickedCard = launchCards.find((c) => c.item === "event");
    const cardOff = !eventId && !user?.isAdmin && plan.price > 0 && useLaunchCard && pickedCard ? 1000 : 0;
    const due = Math.max(0, plan.price - cardOff);
    if (!eventId && !user?.isAdmin && balance !== null && balance < due) {
      setError(
        en
          ? `Not enough points: ${plan.price} needed, ${balance} available.`
          : `积分不够：${plan.days} 天的活动需要 ${plan.price} 积分，当前 ${balance}。`,
      );
      openTopUp({ need: plan.price, have: balance, reason: en ? "Publishing an event" : "发布活动", locale });
      return;
    }
    const bad = fields.find((f) => !f.label.trim());
    if (bad) return setError(en ? "Every form field needs a label" : "每个报名字段都要有名称");

    setBusy(true);
    /* 封面：裁切结果是本地 data URL，保存前先上传成 /icon 短链，避免把大图塞进活动记录 */
    let coverUrl = cover.trim();
    if (coverUrl.startsWith("data:")) {
      const up = await uploadEventCover(coverUrl);
      if (!up.ok || !up.url) {
        setBusy(false);
        setError(up.error || (en ? "Cover upload failed, please retry." : "封面上传失败，请重试。"));
        return;
      }
      coverUrl = up.url;
    }

    const payload: EventPayload = {
      title: title.trim(),
      summary: summary.trim(),
      description: description.trim(),
      cover: coverUrl,
      category,
      tags: tags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean).slice(0, 6),
      durationDays: days,
      audience: audience.trim(),
      eligibility: { requireEmailVerified: true, requireProduct, customText: customText.trim() },
      capacity: Number(capacity) || 0,
      registrationMode: mode,
      formFields: fields.map((f) => ({ ...f, label: f.label.trim() })),
      location: location.trim(),
      contactEmail: contactEmail.trim(),
      submit: !asDraft,
      ...(!eventId && cardOff > 0 && pickedCard ? { cardId: pickedCard.id } : {}),
    };

    const res = eventId ? await editEvent(eventId, payload) : await createEvent(payload);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || (en ? "Save failed" : "保存失败"));
      return;
    }
    const slug = "slug" in (res.data || {}) ? (res.data as { slug: string }).slug : "";
    window.location.href = p(`/events/detail/?slug=${encodeURIComponent(slug || eventId)}`, locale);
  }

  /** 把 AI 草稿写进表单：默认只填空字段，overwrite=true 才整段覆盖用户已写的内容 */
  function applyDraft(d: EventAiDraft, overwrite: boolean) {
    const skipped: string[] = [];
    const put = (label: string, current: string, value: string, set: (v: string) => void) => {
      if (!value) return;
      if (overwrite || !current.trim()) set(value);
      else if (current.trim() !== value.trim()) skipped.push(label);
    };
    put(en ? "title" : "标题", title, d.title, setTitle);
    put(en ? "summary" : "一句话简介", summary, d.summary, setSummary);
    put(en ? "details" : "活动介绍", description, d.description, setDescription);
    put(en ? "audience" : "适合人群", audience, d.audience, setAudience);

    /* 分类还停在默认「其他」时跟着 AI 走，用户自己选过的就不动 */
    if (d.category && d.category !== category) {
      if (overwrite || category === "other") setCategory(d.category);
      else skipped.push(en ? "category" : "分类");
    }

    /* 标签是自由文本：用户已有时不覆盖，只补到 6 个为止 */
    if (d.tags.length) {
      const cur = tags.trim();
      if (overwrite || !cur) setTags(d.tags.join(", "));
      else {
        const have = cur.split(/[,，\s]+/).filter(Boolean);
        const extra = d.tags.filter((t) => !have.includes(t)).slice(0, Math.max(0, 6 - have.length));
        if (extra.length) setTags([...have, ...extra].join(", "));
        else skipped.push(en ? "tags" : "标签");
      }
    }
    setAiSkipped(skipped);
  }

  useEffect(() => {
    if (eventId) return;
    fetchRewards()
      .then((d) => setLaunchCards((d.inventory?.cards || []).filter((c) => c.item === "event" && !c.used)))
      .catch(() => {});
  }, [eventId]);

  async function draftWithAi(overwrite = false) {
    setAiErr("");
    if (brief.replace(/\s/g, "").length < 8) {
      setAiErr(
        en
          ? "Add a bit more: what this event is, who it is for, and what you want out of it."
          : "再多写两句：这场活动是什么、给谁办、想达到什么目的。",
      );
      return;
    }
    setAiBusy(true);
    const res = await aiDraftEvent(brief.trim(), en ? "en" : "zh");
    setAiBusy(false);
    if (!res.ok) {
      setAiErr(res.error);
      return;
    }
    setAiDraft(res.data);
    applyDraft(res.data, overwrite);
    setAiMeta(
      res.charged > 0
        ? en
          ? `Used ${res.charged} points.`
          : `已扣 ${res.charged} 积分。`
        : res.cached
          ? en
            ? "Cached result — not counted."
            : "命中缓存，未计数。"
          : en
            ? `${res.freeLeft} free runs left today.`
            : `今天还剩 ${res.freeLeft} 次免费。`,
    );
  }

  if (checking) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {en ? "Loading…" : "加载中…"}
      </div>
    );
  }

  if (!user) {
    return (
      <div className="container-page py-20 text-center">
        <p className="text-[15px] font-medium text-foreground">{en ? "Log in to create an event" : "登录后才能发起活动"}</p>
        <a href={p("/login/", locale)} className="btn btn-accent mt-4 px-4 text-xs">
          {en ? "Log in" : "去登录"}
        </a>
      </div>
    );
  }

  if (error && eventId && !title) {
    return (
      <div className="container-page py-20 text-center">
        <p className="text-[15px] font-medium text-foreground">{error}</p>
        <a href={p("/events/mine/", locale)} className="btn btn-outline btn-sm mt-4">
          {en ? "My events" : "我的活动"}
        </a>
      </div>
    );
  }

  const input =
    "h-9 w-full rounded-[10px] border border-border bg-background px-2.5 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus:border-accent/60 disabled:opacity-60";

  return (
    <div className="container-page max-w-3xl py-8">
      <a
        href={p(eventId ? "/events/mine/" : "/events/", locale)}
        className="mb-4 inline-flex items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {eventId ? (en ? "My events" : "我的活动") : en ? "All events" : "全部活动"}
      </a>

      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">
        {eventId ? (en ? "Edit event" : "编辑活动") : en ? "Create an event" : "发起活动"}
      </h1>
      <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
        {user.isAdmin
          ? en
            ? "As an admin this is published immediately as an official event."
            : "你是管理员：创建后会直接作为官方活动发布。"
          : eventId
            ? en
              ? "Changes to a published event go live right away."
              : "已发布的活动保存后立即生效。"
            : en
              ? "Submitted events are reviewed before they appear in the list."
              : "提交后需要审核，通过后会出现在活动列表。"}
      </p>

      {locked && (
        <p className="mt-3 rounded-[10px] bg-amber-400/12 px-3 py-2 text-[12px] leading-5 text-amber-800">
          {en
            ? "Duration, capacity and signup mode are locked because the event is already published."
            : "活动已发布：时长、名额和报名方式已锁定，其余内容可以继续修改。"}
        </p>
      )}

      {/* AI 起草：整页最上面，先帮他起个稿，下面的表单再去改 */}
      <div className="mt-6 rounded-[14px] border border-accent/25 bg-accent/[0.055] p-5 sm:p-6">
        <div className="flex items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-accent/15 text-accent">
            <Sparkles className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-foreground">{en ? "Draft it with AI" : "AI 帮你写"}</p>
            <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
              {en
                ? "Describe the event in a couple of sentences — what it is, who it is for, what you want out of it. AI writes the title, summary and details into the fields below; you edit from there."
                : "用几句口语说清这场活动：是什么、给谁办、想达到什么目的。AI 会写出标题、简介和活动介绍填进下面的表单，你再改。"}
            </p>
          </div>
        </div>

        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={3}
          maxLength={600}
          className="mt-3 w-full resize-y rounded-[10px] border border-border bg-background px-2.5 py-2 text-[13px] leading-6 text-foreground outline-none placeholder:text-muted-foreground focus:border-accent/60"
          placeholder={
            en
              ? "e.g. A small online session for indie devs about shipping solo — how to scope, build and launch without a team."
              : "例如：想办一场线上分享，面向独立开发者，聊怎么一个人把产品做上线，希望来的人能带走一份能照着做的清单。"
          }
        />

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] leading-5 text-muted-foreground">
            {en
              ? "Shares the daily free quota with AI analysis; 10 points per run after that."
              : "与「AI 分析」共用每日免费次数，超出后 10 积分/次。"}
          </span>
          <button
            type="button"
            onClick={() => draftWithAi(false)}
            disabled={aiBusy}
            className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-accent px-3 text-[12px] font-semibold text-accent-foreground disabled:opacity-60"
          >
            {aiBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {aiBusy ? (en ? "Writing…" : "生成中…") : aiDraft ? (en ? "Regenerate" : "重新生成") : en ? "Generate draft" : "生成草稿"}
          </button>
        </div>

        {aiErr && <p className="mt-2 rounded-[10px] bg-destructive/10 px-2.5 py-1.5 text-[12px] leading-5 text-destructive">{aiErr}</p>}

        {!aiErr && (aiMeta || aiSkipped.length > 0) && (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-5 text-muted-foreground">
            <span>
              {aiSkipped.length > 0
                ? en
                  ? `Filled the empty fields. ${aiSkipped.join(", ")} already had text and was left alone.`
                  : `已填入空字段；${aiSkipped.join("、")}原本就有内容，没有覆盖。`
                : en
                  ? "Filled in below — edit anything you like."
                  : "已填进下面的表单，哪里不对直接改。"}
            </span>
            {aiMeta && <span className="opacity-70">{aiMeta}</span>}
            {aiSkipped.length > 0 && aiDraft && (
              <button
                type="button"
                onClick={() => draftWithAi(true)}
                disabled={aiBusy}
                className="rounded-[10px] border border-border bg-card px-2 py-0.5 text-[11px] text-foreground/80 hover:border-foreground/25 disabled:opacity-50"
              >
                {en ? "Overwrite anyway" : "覆盖已有内容"}
              </button>
            )}
          </p>
        )}
      </div>

      <div className="mt-6 space-y-5 card p-5 sm:p-6">
        <Field label={en ? "Title" : "活动标题"} required>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={input} placeholder={en ? "e.g. Community meetup" : "例如：开发者线下聚会"} />
        </Field>

        <Field label={en ? "One-line summary" : "一句话简介"} hint={en ? "Shown on cards" : "列表卡片上显示"}>
          <input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={120} className={input} />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={en ? "Category" : "分类"}>
            <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={locked} className={input}>
              {EVENT_CATEGORIES.map((c) => (
                <option key={c.key} value={c.key}>
                  {en ? c.en : c.zh}
                </option>
              ))}
            </select>
          </Field>
          <Field label={en ? "Tags" : "标签"} hint={en ? "Comma separated, max 6" : "逗号分隔，最多 6 个"}>
            <input value={tags} onChange={(e) => setTags(e.target.value)} className={input} placeholder="AI, 创作, 远程" />
          </Field>
        </div>

        {/* 时长即价格：起止日期由系统按审核通过时间生成，用户只选档位 */}
        <div>
          <p className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[12px] font-medium text-foreground/80">
            {en ? "Duration" : "活动时长"}
            <span className="text-[11px] font-normal text-muted-foreground">
              {en ? "Starts when approved. Signup closes at the end." : "审核通过后开始计时，报名截止与结束时间一致。"}
            </span>
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {EVENT_PLANS.map((plan) => {
              const active = days === plan.days;
              return (
                <button
                  key={plan.days}
                  type="button"
                  disabled={locked}
                  onClick={() => setDays(plan.days)}
                  className={
                    active
                      ? "rounded-[10px] border border-accent bg-accent/8 px-3 py-2.5 text-left disabled:opacity-60"
                      : "rounded-[10px] border border-border bg-background px-3 py-2.5 text-left transition-colors hover:border-foreground/25 disabled:opacity-60"
                  }
                >
                  <span className="block font-display text-[15px] font-bold text-foreground">
                    {plan.days} {en ? "days" : "天"}
                  </span>
                  <span className={active ? "block text-[12px] font-medium text-accent" : "block text-[12px] text-muted-foreground"}>
                    {user?.isAdmin
                      ? en ? "Free (admin)" : "官方免费"
                      : plan.price === 0
                        ? en ? "Free for now" : "冷启动期免费"
                        : `${plan.price} ${en ? "pts" : "积分"}`}
                  </span>
                </button>
              );
            })}
          </div>
          {(EVENT_PLANS.find((p) => p.days === days)?.price || 0) === 0 && (
            <p className="mt-2 text-[12px] text-muted-foreground">
              {en ? "Events are free to publish during our cold-start period." : "冷启动期活动发布免费，审核通过后开始计时。"}
            </p>
          )}
          {!user?.isAdmin && (
            <p className="mt-2 text-[12px] text-muted-foreground">
              {en ? "Balance " : "当前余额 "}
              <span className="font-semibold tabular-nums text-foreground">{balance ?? "—"}</span>
              {en ? " pts" : " 积分"}
              {balance !== null && balance < (EVENT_PLANS.find((x) => x.days === days)?.price || 0) && (
                <>
                  <span className="mx-1.5 opacity-40">·</span>
                  <button
                    type="button"
                    onClick={() => openTopUp({ need: EVENT_PLANS.find((x) => x.days === days)?.price || 0, have: balance, reason: en ? "Publishing an event" : "发布活动", locale })}
                    className="text-accent hover:underline"
                  >
                    {en ? "Top up points" : "充值积分"}
                  </button>
                </>
              )}
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={en ? "Location" : "地点"} hint={en ? "Online / city / address" : "线上 / 城市 / 地址"}>
            <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} className={input} />
          </Field>
          <Field label={en ? "Contact email" : "联系邮箱"}>
            <input value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className={input} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={en ? "Capacity" : "名额"} hint={en ? "0 = unlimited" : "0 表示不限"}>
            <input type="number" min={0} max={10000} value={capacity} onChange={(e) => setCapacity(e.target.value)} disabled={locked} className={input} placeholder="0" />
          </Field>
          <Field label={en ? "Signup mode" : "报名方式"}>
            <select value={mode} onChange={(e) => setMode(e.target.value as "open" | "approval")} disabled={locked} className={input}>
              <option value="open">{en ? "Instant" : "直接通过"}</option>
              <option value="approval">{en ? "Needs approval" : "需要审核"}</option>
            </select>
          </Field>
        </div>

        {/* 活动封面：上传图片 + 2:1 裁切，不再让用户贴外链 */}
        <div>
          <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[12px] font-medium text-foreground/80">
              {en ? "Cover image" : "活动封面"}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {en ? "2:1 ratio · 1200×600 · optional" : "固定比例 2:1（1200×600）· 选填"}
            </span>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <div className="relative aspect-[2/1] w-full max-w-[280px] shrink-0 overflow-hidden rounded-[12px] border border-border bg-secondary/40">
              {cover ? (
                <img src={cover} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-center text-muted-foreground">
                  <ImagePlus className="h-5 w-5" aria-hidden="true" />
                  <span className="text-[11px] leading-4">{en ? "No cover yet" : "暂无封面"}</span>
                </div>
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[10px] border border-border bg-card px-3 text-[12px] font-medium text-foreground/80 transition-colors hover:border-foreground/25">
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                  {cover ? (en ? "Replace cover" : "更换封面") : en ? "Upload cover" : "上传封面"}
                  <input
                    ref={coverInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => pickCoverFile(e.target.files?.[0])}
                  />
                </label>
                {cover && (
                  <button
                    type="button"
                    onClick={() => {
                      setCover("");
                      setCoverErr("");
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[12px] text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {en ? "Remove" : "移除"}
                  </button>
                )}
              </div>
              <p className="text-[11px] leading-5 text-muted-foreground">
                {en
                  ? "Pick an image and crop it to 2:1 — drag to reposition and zoom. Shown on event cards and the detail page."
                  : "上传图片后会打开裁切框，按 2:1 拖动位置、滑动缩放，确认后才生效；活动卡片和详情页都会按这个比例展示。"}
              </p>
              {coverErr && <p className="text-[12px] text-destructive">{coverErr}</p>}
            </div>
          </div>
        </div>

        <Field label={en ? "Who it is for" : "适合人群"}>
          <input value={audience} onChange={(e) => setAudience(e.target.value)} maxLength={120} className={input} placeholder={en ? "Designers, indie hackers…" : "设计师、独立开发者…"} />
        </Field>

        {/* 报名表单 */}
        <div className="rounded-[10px] border border-border bg-secondary/30 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[12px] font-semibold text-foreground">{en ? "Signup form" : "报名表单"}</p>
              <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                {en
                  ? "Fields shown to every applicant. Add, remove, mark required, or drag the left handle to reorder."
                  : "报名者要填的内容，可增删、可设必填，拖动左侧手柄可调整顺序。邮箱验证由系统强制要求。"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFields((prev) => [...prev, { key: newFieldKey(), label: "", type: "text", required: false, placeholder: "" }])}
              disabled={fields.length >= 8}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[10px] border border-border bg-card px-2.5 text-[12px] text-foreground/80 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {en ? "Add field" : "添加字段"}
            </button>
          </div>

          <div className={`mt-3 space-y-2 ${dragIndex !== null ? "select-none" : ""}`}>
            {fields.map((f, i) => (
              <div
                key={f.key}
                data-field-index={i}
                className={`rounded-[14px] border bg-card p-2.5 transition-colors ${
                  dragIndex === i
                    ? "border-accent/50 opacity-60"
                    : dragIndex !== null && overIndex === i
                      ? "border-accent bg-accent/[0.04]"
                      : "border-border"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    role="button"
                    tabIndex={-1}
                    onPointerDown={(e) => startFieldDrag(e, i)}
                    title={fields.length > 1 ? (en ? "Drag to reorder" : "拖动调整顺序") : undefined}
                    aria-label={en ? "Drag to reorder" : "拖动调整顺序"}
                    className={`inline-flex h-8 w-5 shrink-0 items-center justify-center rounded-[8px] text-muted-foreground/50 transition-colors ${
                      fields.length > 1 ? "cursor-grab touch-none hover:bg-secondary hover:text-foreground/80 active:cursor-grabbing" : ""
                    }`}
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                  </span>
                  <input
                    value={f.label}
                    onChange={(e) => setFields((prev) => prev.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                    maxLength={40}
                    placeholder={en ? "Field name, e.g. Contact" : "字段名称，如 联系方式"}
                    className="h-8 min-w-0 flex-1 rounded-[10px] border border-border bg-background px-2 text-[12px] outline-none focus:border-accent/60"
                  />
                  <select
                    value={f.type}
                    onChange={(e) => setFields((prev) => prev.map((x, j) => (j === i ? { ...x, type: e.target.value as EventField["type"] } : x)))}
                    className="h-8 shrink-0 rounded-[10px] border border-border bg-background px-1.5 text-[12px] text-foreground outline-none"
                  >
                    {FIELD_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {en ? t.value : t.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setFields((prev) => prev.filter((_, j) => j !== i))}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    aria-label={en ? "Remove field" : "删除字段"}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1.5 flex items-center gap-2 pl-5">
                  <input
                    value={f.placeholder || ""}
                    onChange={(e) => setFields((prev) => prev.map((x, j) => (j === i ? { ...x, placeholder: e.target.value } : x)))}
                    maxLength={60}
                    placeholder={en ? "Placeholder (optional)" : "输入提示（可选）"}
                    className="h-7 min-w-0 flex-1 rounded-[10px] border border-border bg-background px-2 text-[12px] outline-none focus:border-accent/60"
                  />
                  <label className="inline-flex shrink-0 items-center gap-1 text-[12px] text-foreground/70">
                    <input
                      type="checkbox"
                      checked={f.required}
                      onChange={(e) => setFields((prev) => prev.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)))}
                    />
                    {en ? "Required" : "必填"}
                  </label>
                </div>
              </div>
            ))}
            {fields.length === 0 && (
              <p className="rounded-[10px] bg-card px-3 py-4 text-center text-[12px] text-muted-foreground">
                {en ? "No fields — applicants just click sign up." : "没有字段：报名者点一下就算报名。"}
              </p>
            )}
          </div>
        </div>

        <div>
          <p className="mb-2 text-[12px] font-medium text-foreground/80">{en ? "Requirements" : "参加条件"}</p>
          <div className="flex flex-wrap gap-4 text-[12px] text-foreground/75">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <input type="checkbox" checked disabled />
              {en ? "Verified email (always)" : "邮箱验证（固定要求）"}
            </span>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={requireProduct} onChange={(e) => setRequireProduct(e.target.checked)} />
              {en ? "At least one product" : "需要上传过产品"}
            </label>
          </div>
          <input
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            maxLength={200}
            className={`${input} mt-2`}
            placeholder={en ? "Any extra requirement (optional)" : "补充说明（可选）"}
          />
        </div>

        <Field label={en ? "Details" : "活动介绍"} required>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={8}
            maxLength={8000}
            className="w-full resize-y rounded-[10px] border border-border bg-background px-2.5 py-2 text-[13px] leading-6 text-foreground outline-none placeholder:text-muted-foreground focus:border-accent/60"
            placeholder={en ? "What happens, who should join, how it works…" : "活动内容、参与方式、你能得到什么…"}
          />
        </Field>

        {!eventId && !user?.isAdmin && launchCards.length > 0 && (EVENT_PLANS.find((p) => p.days === days)?.price || 0) > 0 && (
          <label className="flex cursor-pointer items-start gap-2 rounded-[10px] border border-accent/40 bg-accent/[0.05] px-3 py-2 text-[12px]">
            <input
              type="checkbox"
              checked={useLaunchCard}
              onChange={(e) => setUseLaunchCard(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span className="min-w-0">
              <span className="block font-semibold text-foreground">
{en
                  ? `Use an Event pass (you have ${launchCards.length})`
                  : `使用活动发布卡（你有 ${launchCards.length} 张，抵 1000 积分）`}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {en ? "Offsets up to 1000 pts of the event fee — a 15-day event is free." : "抵扣活动发布费 1000 积分，15 天档活动免费发布；更长档位补差价。"} · <a className="text-accent hover:underline" href="/wallet/#benefits">{en ? "My benefits" : "我的权益"}</a>
              </span>
            </span>
          </label>
        )}

        {error && <p className="rounded-[10px] bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error}</p>}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          {!eventId && !user.isAdmin && (
            <button type="button" onClick={() => submit(true)} disabled={busy} className="btn btn-outline disabled:opacity-60">
              {en ? "Save draft" : "保存草稿"}
            </button>
          )}
          <button
            type="button"
            onClick={() => submit(false)}
            disabled={busy}
            className="flex h-9 items-center gap-1.5 rounded-[10px] bg-accent px-4 text-xs font-semibold text-accent-foreground disabled:opacity-60"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {eventId
              ? en
                ? "Save changes"
                : "保存修改"
              : user.isAdmin
                ? en
                  ? "Publish"
                  : "直接发布"
                : en
                  ? "Submit for review"
                  : "提交审核"}
          </button>
        </div>
        {published && (
          <p className="text-right text-[11px] text-muted-foreground">
            {en ? "Edits are visible immediately." : "保存后立即对访客生效。"}
          </p>
        )}
      </div>

      {cropSrc && (
        <CoverCropModal
          src={cropSrc}
          en={en}
          onCancel={closeCrop}
          onConfirm={(dataUrl) => {
            setCover(dataUrl);
            setCoverErr("");
            closeCrop();
          }}
        />
      )}
    </div>
  );
}

function Field({
  label,
  children,
  hint,
  required,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-baseline gap-1 text-[12px] font-medium text-foreground/80">
        {label}
        {required && <span className="text-accent">*</span>}
        {hint && <span className="ml-auto text-[11px] font-normal text-muted-foreground">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

/** 活动封面裁切弹窗：固定 2:1 比例，拖动定位 + 滑块缩放，确认后导出 1200×600 JPEG */
function CoverCropModal({
  src,
  en,
  onCancel,
  onConfirm,
}: {
  src: string;
  en: boolean;
  onCancel: () => void;
  onConfirm: (dataUrl: string) => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [img, setImg] = useState<{ el: HTMLImageElement; w: number; h: number } | null>(null);
  const [boxW, setBoxW] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ sx: number; sy: number; px: number; py: number; maxX: number; maxY: number } | null>(null);

  useEffect(() => {
    let alive = true;
    const el = new Image();
    el.onload = () => {
      if (!alive) return;
      setImg({ el, w: el.naturalWidth || 1, h: el.naturalHeight || 1 });
      setZoom(1);
      setPos({ x: 0, y: 0 });
    };
    el.onerror = () => {
      if (alive) setImg(null);
    };
    el.src = src;
    return () => {
      alive = false;
    };
  }, [src]);

  useEffect(() => {
    const measure = () => setBoxW(viewportRef.current?.clientWidth || 0);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const boxH = boxW / COVER_ASPECT;
  const baseScale = img && boxW ? Math.max(boxW / img.w, boxH / img.h) : 1;
  const scale = baseScale * zoom;
  const dispW = img ? img.w * scale : 0;
  const dispH = img ? img.h * scale : 0;
  const maxX = Math.max(0, (dispW - boxW) / 2);
  const maxY = Math.max(0, (dispH - boxH) / 2);
  const tx = pos.x * maxX;
  const ty = pos.y * maxY;

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!img) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { sx: e.clientX, sy: e.clientY, px: pos.x, py: pos.y, maxX, maxY };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const nx = d.maxX > 0 ? clamp(d.px + (e.clientX - d.sx) / d.maxX, -1, 1) : 0;
    const ny = d.maxY > 0 ? clamp(d.py + (e.clientY - d.sy) / d.maxY, -1, 1) : 0;
    setPos({ x: nx, y: ny });
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 已释放 */
    }
  };

  function exportDataUrl(): string {
    if (!img) return "";
    const out = document.createElement("canvas");
    out.width = COVER_OUT_W;
    out.height = COVER_OUT_H;
    const ctx = out.getContext("2d");
    if (!ctx) return "";
    const sx = clamp((dispW - boxW) / 2 - tx, 0, img.w) / scale;
    const sy = clamp((dispH - boxH) / 2 - ty, 0, img.h) / scale;
    const sw = clamp(boxW / scale, 0, img.w - sx);
    const sh = clamp(boxH / scale, 0, img.h - sy);
    if (sw <= 0 || sh <= 0) return "";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, COVER_OUT_W, COVER_OUT_H);
    ctx.drawImage(img.el, sx, sy, sw, sh, 0, 0, COVER_OUT_W, COVER_OUT_H);
    const limit = 640 * 1024;
    let dataUrl = "";
    for (const q of [0.86, 0.78, 0.7]) {
      dataUrl = out.toDataURL("image/jpeg", q);
      if (dataUrl.length <= limit) break;
    }
    if (dataUrl.length > limit) {
      const small = document.createElement("canvas");
      small.width = 960;
      small.height = 480;
      const c2 = small.getContext("2d");
      if (c2) {
        c2.fillStyle = "#ffffff";
        c2.fillRect(0, 0, 960, 480);
        c2.drawImage(out, 0, 0, 960, 480);
        for (const q of [0.82, 0.72, 0.64]) {
          dataUrl = small.toDataURL("image/jpeg", q);
          if (dataUrl.length <= limit) break;
        }
      }
    }
    return dataUrl;
  }

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={en ? "Crop cover" : "裁切封面"}
      onClick={onCancel}
    >
      <div className="card w-full max-w-[600px] p-4 sm:p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-display text-[15px] font-bold text-foreground">
              {en ? "Crop cover (2:1)" : "裁切封面（2:1）"}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {en ? "Drag to reposition, slide to zoom." : "拖动图片调整位置，滑动滑块缩放。"}
            </p>
          </div>
          <button type="button" onClick={onCancel} aria-label={en ? "Close" : "关闭"} className="icon-btn text-muted-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          ref={viewportRef}
          className="relative mx-auto mt-4 aspect-[2/1] w-full max-w-[540px] touch-none select-none overflow-hidden rounded-[12px] border border-border bg-secondary/50 cursor-grab active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {img && boxW > 0 ? (
            <img
              src={src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
              style={{
                width: Math.round(dispW),
                height: Math.round(dispH),
                transform: `translate(-50%, -50%) translate(${Math.round(tx)}px, ${Math.round(ty)}px)`,
              }}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[12px] text-muted-foreground">
              {en ? "Loading image…" : "图片加载中…"}
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 rounded-[12px] ring-1 ring-inset ring-white/40" />
        </div>

        <div className="mx-auto mt-4 flex max-w-[540px] items-center gap-3">
          <span className="shrink-0 text-[11px] text-muted-foreground">{en ? "Zoom" : "缩放"}</span>
          <input
            type="range"
            min={1}
            max={3}
            step={0.01}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="h-1.5 min-w-0 flex-1 accent-[var(--accent)]"
            aria-label={en ? "Zoom" : "缩放"}
          />
        </div>

        <div className="mt-4 flex items-center justify-end gap-2 border-t border-border pt-4">
          <button type="button" onClick={onCancel} className="btn btn-outline btn-sm">
            {en ? "Cancel" : "取消"}
          </button>
          <button
            type="button"
            onClick={() => {
              const dataUrl = exportDataUrl();
              if (dataUrl) onConfirm(dataUrl);
            }}
            disabled={!img}
            className="btn btn-accent btn-sm disabled:opacity-50"
          >
            {en ? "Use this cover" : "使用这张封面"}
          </button>
        </div>
      </div>
    </div>
  );
}

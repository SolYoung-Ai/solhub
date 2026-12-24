import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUp,
  BadgeDollarSign,
  CalendarDays,
  Check,
  ChevronDown,
  Coins,
  Copy,
  History,
  ListChecks,
  Loader2,
  LogIn,
  Megaphone,
  MessageSquare,
  Package,
  PenLine,
  Plus,
  Radar,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { fetchMe, type AuthUser } from "@/lib/auth";
import { openTopUp } from "@/lib/topup";
import { p } from "@/lib/paths";
import { copyText } from "@/lib/utils";
import {
  executeAssistantAction,
  fetchChatQuota,
  splitAssistantAction,
  streamChat,
  type AssistantAction,
  type ChatProduct,
  type ChatTurn,
} from "@/lib/chat";
import { EVENT_CATEGORIES, EVENT_PLANS } from "@/lib/events";
import { productCategories } from "@/data/product-categories";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 站内对话。
 *
 * 定位是「SolHub 站内助理」，不是通用聊天：
 *   - 系统提示里塞了《站内手册》（由 help 页生成）+ 用户自己的数据（积分、在架产品）；
 *   - 只能回答站内相关的问题；可以起草待确认动作（上架产品 / 创建活动 / 发悬赏），
 *     但必须用户点确认卡片后才会真正调用站内接口并扣积分；
 *   - 消息留在浏览器本地（localStorage），服务端只记每天用了几条用于计费。
 *
 * 流式：每收到一段就追加到最后一个气泡，不整屏刷新，也不打断用户往上翻（贴底才自动跟随）。
 */

interface Msg {
  id: string;
  role: "user" | "assistant";
  content: string;
}

/** 技能弹窗里的一项输入 */
interface SkillField {
  key: string;
  label: string;
  placeholder?: string;
  required: boolean;
  type: "text" | "url" | "chips" | "product";
  options?: string[];
}
/** 一条技能：点功能 chip 打开弹窗收集参数，确认后组装成提问发给助理 */
interface SkillDef {
  id: string;
  label: string;
  icon: typeof Radar;
  desc: string;
  fields: SkillField[];
  build: (v: Record<string, string>) => string;
}

/** 落盘的形态（不带 id，恢复时重新生成，避免 key 冲突） */
type StoredTurn = { role: "user" | "assistant"; content: string };

/** 一条对话。多条并存，靠「历史」切换——「新对话」不再清空旧的那条 */
interface Conv {
  id: string;
  title: string;
  focus: string;
  turns: StoredTurn[];
  at: number;
}

const STORE_KEY = "solhub:chat:v2";
/** 旧的单会话键：第一次打开新版本时迁移成一条记录，然后删掉 */
const LEGACY_KEY = "solhub:chat:v1";
const MAX_CONVS = 20;      // 本地最多留 20 条对话
const MAX_TURNS = 20;      // 单条对话最多留 20 轮消息（10 问 10 答）

const uid = () => Math.random().toString(36).slice(2, 10);

/** 过滤脏数据：只收 user/assistant、有正文的，超长截断到最近 MAX_TURNS 条 */
function cleanTurns(raw: unknown): StoredTurn[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredTurn[] = [];
  for (const m of raw) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
    const content = typeof m.content === "string" ? m.content : "";
    if (!content.trim()) continue;
    out.push({ role: m.role, content });
  }
  return out.slice(-MAX_TURNS);
}

const toMsgs = (raw: StoredTurn[]): Msg[] => raw.map((m) => ({ id: uid(), role: m.role, content: m.content }));

/** 标题取第一条用户消息，够认出来就行；没有用户消息时留空，界面用「新对话」兜底 */
function titleOf(raw: StoredTurn[]): string {
  const first = raw.find((m) => m.role === "user");
  if (!first) return "";
  const t = first.content.replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length > 22 ? `${t.slice(0, 22)}…` : t;
}

/** 今天显示时分，更早显示月/日——列表里够用，不引日期库 */
function stamp(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d.toDateString() === now.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 粗体 / 行内代码：模型爱用 **xx**，不处理会原样显示星号 */
function emphasis(text: string, key: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter((s) => s !== "");
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={`${key}-${i}`} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={`${key}-${i}`} className="rounded bg-secondary px-1 py-0.5 font-mono text-[12px] text-foreground">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${key}-${i}`}>{part}</span>;
  });
}

/** 只认列表和标题这两种结构，够用且不会把正文误伤成乱码 */
function RichText({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    if (bullet) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*[-*•]\s+(.*)$/);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      const k = key++;
      out.push(
        <ul key={`ul${k}`} className="my-1.5 list-disc space-y-1 pl-5">
          {items.map((t, j) => (
            <li key={j}>{emphasis(t, `ul${k}-${j}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ordered) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*\d+[.)]\s+(.*)$/);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      const k = key++;
      out.push(
        <ol key={`ol${k}`} className="my-1.5 list-decimal space-y-1 pl-5">
          {items.map((t, j) => (
            <li key={j}>{emphasis(t, `ol${k}-${j}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const head = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (head) {
      const k = key++;
      out.push(
        <p key={`h${k}`} className="mt-2 font-semibold text-foreground">
          {emphasis(head[1], `h${k}`)}
        </p>,
      );
      i += 1;
      continue;
    }

    /* > 引用：模型常用它放「可以直接用的那一版」，要按引用画出来才好复制辨识 */
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*>\s?(.*)$/);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      const k = key++;
      out.push(
        <blockquote
          key={`q${k}`}
          className="my-2 border-l-2 border-accent/40 bg-secondary/30 py-1.5 pl-3 pr-2 text-foreground/90"
        >
          {items.map((t, j) => (
            <p key={j} className="my-0.5">
              {emphasis(t, `q${k}-${j}`)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    const para: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*#{1,6}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i])
    ) {
      para.push(lines[i]);
      i += 1;
    }
    const k = key++;
    out.push(
      <p key={`p${k}`} className="my-1">
        {emphasis(para.join(" "), `p${k}`)}
      </p>,
    );
  }

  return <div className="text-[13px] leading-[1.75] text-foreground">{out}</div>;
}

/**
 * 助理准备的动作确认卡片。
 * 卡片只展示将要提交的内容与费用；真正执行必须用户点确认，
 * 取消或成功后卡片会从消息里移除并留下结果说明，刷新后不会重复弹。
 */
function ActionCard({
  action,
  en,
  locale,
  balance,
  onDone,
}: {
  action: AssistantAction;
  en: boolean;
  locale: Locale;
  balance: number;
  onDone: (note: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [need, setNeed] = useState<number | null>(null);

  const fee =
    action.type === "create_event"
      ? action.data.submit
        ? (EVENT_PLANS.find((p) => p.days === action.data.durationDays)?.price ?? 0)
        : 0
      : action.type === "create_bounty"
        ? action.data.unit * action.data.slots
        : 0;

  const rows: { k: string; v: string; long?: boolean }[] = [];
  let title = "";
  let actionLabel = "";
  let confirmText = "";
  let costNote = "";
  let Icon = Package;

  if (action.type === "submit_product") {
    const cat = productCategories.find((c) => c.slug === action.data.category);
    Icon = Package;
    title = action.data.name;
    actionLabel = en ? "Publish product" : "提交产品上架";
    confirmText = en ? "Confirm & publish" : "确认提交上架";
    rows.push({ k: en ? "Website" : "官网", v: action.data.websiteUrl });
    if (action.data.shortDescription) rows.push({ k: en ? "One-liner" : "一句话介绍", v: action.data.shortDescription });
    if (action.data.description) rows.push({ k: en ? "Details" : "详细介绍", v: action.data.description, long: true });
    rows.push({ k: en ? "Category" : "分类", v: cat ? (en ? cat.nameEn : cat.name) : action.data.category });
    if (action.data.tags.length) rows.push({ k: en ? "Tags" : "标签", v: action.data.tags.join(" / ") });
    costNote = en
      ? "Listing fee: the first 3 products are free, 200 pts each after that (settled by the server on confirm)."
      : "上架费用：前 3 个产品免费，第 4 个起每个 200 积分（确认后由服务端结算）。";
  } else if (action.type === "create_event") {
    const cat = EVENT_CATEGORIES.find((c) => c.key === action.data.category);
    Icon = CalendarDays;
    title = action.data.title;
    actionLabel = action.data.submit
      ? en
        ? "Create event & submit for review"
        : "创建活动并提交审核"
      : en
        ? "Save event draft"
        : "保存活动草稿";
    confirmText = action.data.submit
      ? en
        ? `Confirm & pay ${fee} pts`
        : `确认提交并扣 ${fee} 积分`
      : en
        ? "Confirm & save draft"
        : "确认保存草稿";
    rows.push({ k: en ? "Duration" : "时长", v: `${action.data.durationDays} ${en ? "days" : "天"}` });
    rows.push({ k: en ? "Category" : "分类", v: cat ? (en ? cat.en : cat.zh) : action.data.category });
    if (action.data.summary) rows.push({ k: en ? "Summary" : "一句话简介", v: action.data.summary });
    if (action.data.description) rows.push({ k: en ? "Details" : "活动介绍", v: action.data.description, long: true });
    if (action.data.audience) rows.push({ k: en ? "Audience" : "适合人群", v: action.data.audience });
    if (action.data.tags.length) rows.push({ k: en ? "Tags" : "标签", v: action.data.tags.join(" / ") });
    costNote = action.data.submit
      ? en
        ? `${action.data.durationDays}-day event costs ${fee} pts; it is submitted for review and the fee is charged on confirm.`
        : `${action.data.durationDays} 天活动需 ${fee} 积分，确认后提交审核并扣费。`
      : en
        ? "Saved as a draft — no points charged."
        : "仅保存为草稿，不扣积分。";
  } else {
    Icon = MessageSquare;
    title = action.data.title;
    actionLabel = en ? "Post bounty" : "发布悬赏";
    confirmText = en ? `Confirm & escrow ${fee} pts` : `确认发布并托管 ${fee} 积分`;
    rows.push({
      k: en ? "Reward" : "悬赏",
      v: `${action.data.unit} ${en ? "pts" : "积分"} × ${action.data.slots} ${en ? "slot(s)" : "个名额"} = ${fee} ${en ? "pts" : "积分"}`,
    });
    rows.push({ k: en ? "What you want" : "需求说明", v: action.data.desc, long: true });
    if (action.data.productSlug) rows.push({ k: en ? "Linked product" : "关联产品", v: action.data.productSlug });
    costNote = en
      ? `Escrow total ${fee} pts is deducted on confirm; unaccepted slots are refunded automatically after 14 days.`
      : `托管总额 ${fee} 积分，确认后从余额扣除；14 天后未被采纳的名额自动退回。`;
  }

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNeed(null);
    const r = await executeAssistantAction(action, en ? "en" : "zh");
    setBusy(false);
    if (!r.ok) {
      setError(r.error || (en ? "Action failed. Try again." : "执行失败，请稍后重试。"));
      setNeed(typeof r.need === "number" ? r.need : null);
      return;
    }
    let note = "";
    if (action.type === "submit_product") {
      const paid =
        r.charged && r.charged > 0
          ? en
            ? ` ${r.charged} pts were deducted.`
            : ` 已扣除 ${r.charged} 积分。`
          : r.usedCard
            ? en
              ? " Publish pass used."
              : " 已用发布卡抵扣。"
            : "";
      note = en
        ? `✅ Published "${action.data.name}" to SolHub — it shows on the site within ~2 minutes.${paid} Manage it at /my-products/.`
        : `✅ 已提交产品「${action.data.name}」上架，约 2 分钟后在站内展示。${paid}可以在 /my-products/ 管理。`;
    } else if (action.type === "create_event") {
      if (action.data.submit) {
        const paid = r.charged && r.charged > 0 ? (en ? ` ${r.charged} pts deducted.` : ` 已扣除 ${r.charged} 积分。`) : "";
        note = en
          ? `✅ Event "${action.data.title}" was submitted for review.${paid} Track it at /events/mine/.`
          : `✅ 活动「${action.data.title}」已提交审核。${paid}可以在 /events/mine/ 查看进度。`;
      } else {
        note = en
          ? `✅ Event draft "${action.data.title}" saved. Edit it at /events/create/?id=${r.id}.`
          : `✅ 活动草稿「${action.data.title}」已保存，可到 /events/create/?id=${r.id} 继续编辑。`;
      }
    } else {
      note = r.usedCard
        ? en
          ? `✅ Bounty "${action.data.title}" is live — your bounty card covered the escrow.`
          : `✅ 悬赏「${action.data.title}」已发布，已使用悬赏次卡抵扣。`
        : en
          ? `✅ Bounty "${action.data.title}" is live — ${fee} pts escrowed. Check replies at /world/?tab=bounty.`
          : `✅ 悬赏「${action.data.title}」已发布，已托管 ${fee} 积分，可在 /world/?tab=bounty 查看反馈。`;
    }
    onDone(note);
  };

  const canTopUp = !!error && ((need !== null && need > 0) || /积分不够|积分不足|not enough/i.test(error));

  return (
    <div className="mt-2 rounded-[14px] border border-accent/35 bg-accent/[0.04] p-3">
      <div className="flex items-start gap-2.5">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] border border-accent/30 bg-card text-accent">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-accent">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            {en ? "Needs your confirmation" : "待你确认"}
          </p>
          <p className="mt-0.5 break-words text-[13px] font-bold text-foreground">
            {actionLabel}
            {title ? `：${title}` : ""}
          </p>
          <dl className="mt-2 space-y-1 text-[11.5px] leading-5">
            {rows.map((r) => (
              <div key={r.k} className="flex gap-2">
                <dt className="w-[68px] shrink-0 text-muted-foreground">{r.k}</dt>
                <dd
                  className={`min-w-0 flex-1 break-words text-foreground/90 ${
                    r.long
                      ? "max-h-36 overflow-y-auto whitespace-pre-wrap rounded-[8px] bg-secondary/40 px-2 py-1"
                      : ""
                  }`}
                >
                  {r.v}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[11px] leading-5 text-muted-foreground">{costNote}</p>
          {fee > 0 && balance < fee && !error && (
            <p className="mt-1.5 flex items-start gap-1 text-[11px] leading-5 text-destructive">
              <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              {en
                ? `Your balance is ${balance} pts — not enough. Top up first if needed.`
                : `当前余额 ${balance} 积分，可能不够，可以先充值再确认。`}
            </p>
          )}
          {error && (
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-destructive/30 bg-destructive/[0.06] px-2.5 py-1.5 text-[11.5px] leading-5 text-destructive">
              <span className="inline-flex items-start gap-1">
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                {error}
              </span>
              {canTopUp && (
                <button
                  type="button"
                  onClick={() =>
                    openTopUp({
                      need: need ?? fee,
                      have: balance,
                      reason: en ? "AI Assistant action" : "AI助理代发布",
                      locale,
                    })
                  }
                  className="font-semibold underline underline-offset-2"
                >
                  {en ? "Top up points" : "充值积分"}
                </button>
              )}
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDone(en ? "Cancelled — nothing was submitted." : "已取消，本次没有提交。")}
          className="inline-flex h-8 items-center rounded-[10px] border border-border bg-card px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
        >
          {en ? "Cancel" : "取消"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run()}
          className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-accent px-3 text-[12px] font-semibold text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          {busy ? (en ? "Submitting…" : "提交中…") : confirmText}
        </button>
      </div>
    </div>
  );
}

export default function ChatBot({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);

  const [me, setMe] = useState<AuthUser | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [turns, setTurns] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [errCode, setErrCode] = useState<string | undefined>();
  const [copied, setCopied] = useState("");
  const [focus, setFocus] = useState("");
  const [products, setProducts] = useState<ChatProduct[]>([]);
  const [quota, setQuota] = useState({ freeLeft: 0, freeLimit: 10, price: 10, balance: 0, ai10Left: 0 });
  /* 多条对话：convs 是全部（含当前），convId 是当前这条 */
  const [convs, setConvs] = useState<Conv[]>([]);
  const [convId, setConvId] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  /* 技能弹窗：null 关闭；否则是当前技能 id */
  const [skillId, setSkillId] = useState<string | null>(null);
  const [skillVals, setSkillVals] = useState<Record<string, string>>({});

  const listRef = useRef<HTMLDivElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const stickRef = useRef(true);
  const stopRef = useRef(false);
  /* 模型是逐字吐的：一条消息能到几百个 delta，直接 setState 会让 React 卡死。
     先攒 60ms 再刷一次，肉眼还是逐字出现，但渲染次数降到十几分之一。 */
  const pendingRef = useRef("");
  const flushTimerRef = useRef(0);
  /* convs 的镜像：切换/新建/删除要同步读最新列表，不能等 setState 生效 */
  const convsRef = useRef<Conv[]>([]);
  const hydratedRef = useRef(false);

  /* 首次挂载：读回全部对话 + 当前那条；老版本的单会话顺手迁移成一条记录 */
  useEffect(() => {
    let list: Conv[] = [];
    let curId = "";
    try {
      const rawV2 = localStorage.getItem(STORE_KEY);
      if (rawV2) {
        const saved = JSON.parse(rawV2) as { currentId?: string; convs?: Conv[] };
        list = (Array.isArray(saved.convs) ? saved.convs : [])
          .filter((c) => c && typeof c.id === "string")
          .map((c) => ({
            id: c.id,
            title: typeof c.title === "string" ? c.title : "",
            focus: typeof c.focus === "string" ? c.focus : "",
            turns: cleanTurns(c.turns),
            at: Number(c.at) || Date.now(),
          }))
          .slice(0, MAX_CONVS);
        curId = typeof saved.currentId === "string" ? saved.currentId : "";
      } else {
        const rawV1 = localStorage.getItem(LEGACY_KEY);
        if (rawV1) {
          const saved = JSON.parse(rawV1) as { turns?: StoredTurn[]; focus?: string };
          const turns0 = cleanTurns(saved.turns);
          if (turns0.length) {
            list = [{ id: uid(), title: "", focus: typeof saved.focus === "string" ? saved.focus : "", turns: turns0, at: Date.now() }];
            curId = list[0].id;
          }
          localStorage.removeItem(LEGACY_KEY);
        }
      }
    } catch {
      /* 隐私模式下读不到，忽略 */
    }
    if (!list.length) {
      list = [{ id: uid(), title: "", focus: "", turns: [], at: Date.now() }];
      curId = list[0].id;
    }
    if (!list.some((c) => c.id === curId)) curId = list[0].id;

    const cur = list.find((c) => c.id === curId)!;
    convsRef.current = list;
    hydratedRef.current = true;
    setConvs(list);
    setConvId(curId);
    if (cur.turns.length) setTurns(toMsgs(cur.turns));
    if (cur.focus) setFocus(cur.focus);
  }, []);

  useEffect(() => {
    void fetchMe()
      .then(async (u) => {
        setMe(u);
        if (!u) return;
        const q = await fetchChatQuota();
        if (!q || !q.signedIn) return;
        setQuota({ freeLeft: q.freeLeft, freeLimit: q.freeLimit, price: q.price, balance: q.balance, ai10Left: Number(q.ai10Left) || 0 });
        setProducts(q.products);
      })
      .catch(() => setMe(null))
      .finally(() => setLoaded(true));
  }, []);

  /**
   * 把某条对话的最新内容写回列表并落盘。
   * 用函数而不是纯 effect：切换对话时得先把旧的存住，否则流式期间切走会丢。
   */
  const commit = (id: string, rawTurns: Msg[], rawFocus: string) => {
    const turns0 = cleanTurns(rawTurns.map(({ role, content }) => ({ role, content })));
    const prev = convsRef.current.find((c) => c.id === id);
    const conv: Conv = {
      id,
      title: titleOf(turns0) || prev?.title || "",
      focus: rawFocus,
      turns: turns0,
      at: Date.now(),
    };
    const next = [conv, ...convsRef.current.filter((c) => c.id !== id)].slice(0, MAX_CONVS);
    convsRef.current = next;
    setConvs(next);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ currentId: id, convs: next }));
    } catch {
      /* 存不下就算了，不影响当前会话 */
    }
    return next;
  };

  /* 消息变了就存，但攒 450ms 再写：流式时每个 delta 都写会把主线程拖住 */
  useEffect(() => {
    if (!hydratedRef.current || !convId) return;
    const t = window.setTimeout(() => commit(convId, turns, focus), 450);
    return () => window.clearTimeout(t);
    // commit 依赖 ref，不需要进依赖数组
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, focus, convId, en]);

  useEffect(() => {
    if (!stickRef.current) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns]);

  /* 输入框跟着内容长高，最多 6 行，再长就内部滚动 */
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(150, el.scrollHeight)}px`;
  }, [draft]);

  const loginHref = p("/login/?next=" + encodeURIComponent("/chat/"), locale);
  const outOfFree = quota.freeLeft <= 0;

  const send = async (raw?: string) => {
    const text = (raw ?? draft).trim();
    if (!text || busy) return;
    if (!me) {
      setErr(en ? "Sign in to chat." : "先登录一下才能对话。");
      setErrCode("login");
      return;
    }

    setDraft("");
    setErr(null);
    setErrCode(undefined);
    stopRef.current = false;

    const userMsg: Msg = { id: uid(), role: "user", content: text };
    const history = [...turns, userMsg];
    const aid = uid();
    setTurns([...history, { id: aid, role: "assistant", content: "" }]);
    setBusy(true);
    stickRef.current = true;

    const payload: ChatTurn[] = history.map(({ role, content }) => ({ role, content }));
    const flush = (id: string) => {
      if (flushTimerRef.current) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = 0;
      }
      const chunk = pendingRef.current;
      pendingRef.current = "";
      if (!chunk) return;
      setTurns((cur) => cur.map((m) => (m.id === id ? { ...m, content: m.content + chunk } : m)));
    };

    const res = await streamChat({
      messages: payload,
      focus,
      locale: en ? "en" : "zh",
      aborted: () => stopRef.current,
      onDelta: (d) => {
        pendingRef.current += d;
        if (flushTimerRef.current) return;
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = 0;
          flush(aid);
        }, 60);
      },
    });

    flush(aid);

    setBusy(false);
    setQuota((q) => ({
      ...q,
      freeLeft: typeof res.freeLeft === "number" ? res.freeLeft : q.freeLeft,
      ai10Left: (res as { usedCard?: boolean }).usedCard
        ? Math.max(0, (q.ai10Left || 0) - 1)
        : q.ai10Left || 0,
      price: typeof res.price === "number" ? res.price : q.price,
      balance: typeof res.balance === "number" ? res.balance : q.balance,
    }));

    if (!res.ok) {
      /* 一个字都没出来的失败：删掉空气泡，把用户那条留着方便重发 */
      setTurns((cur) => cur.filter((m) => !(m.id === aid && !m.content)));
      setErr(res.error || (en ? "Something went wrong. Try again." : "没成功，再试一次。"));
      setErrCode(res.code);
      if (res.code === "insufficient_points") {
        openTopUp({ need: 10, have: quota.balance, reason: en ? "AI Assistant reply" : "AI助理对话", locale });
      }
    }
  };

  const copy = async (text: string, id: string) => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(id);
    window.setTimeout(() => setCopied(""), 1600);
  };

  /** 动作卡片确认或取消后：把动作块从消息里移除并写入结果，同时刷新余额与产品列表 */
  const resolveAction = (msgId: string, note: string) => {
    setTurns((cur) =>
      cur.map((m) => {
        if (m.id !== msgId) return m;
        const body = splitAssistantAction(m.content).text;
        return { ...m, content: body ? `${body}\n\n${note}` : note };
      }),
    );
    void fetchChatQuota()
      .then((q) => {
        if (!q || !q.signedIn) return;
        setQuota({
          freeLeft: q.freeLeft,
          freeLimit: q.freeLimit,
          price: q.price,
          balance: q.balance,
          ai10Left: Number(q.ai10Left) || 0,
        });
        setProducts(q.products);
      })
      .catch(() => {});
  };

  /* 「新对话」不再清空旧的：当前这条先落盘，再开一条空的挂到最前面 */
  const newConv = () => {
    if (busy) return;
    setHistoryOpen(false);
    setErr(null);
    setErrCode(undefined);

    const hasContent = turns.some((m) => m.content);
    if (hasContent) commit(convId, turns, focus);

    /* 当前这条本来就是空的：直接复用，免得点两下攒出一堆空记录 */
    const cur = convsRef.current.find((c) => c.id === convId);
    if (!hasContent && cur && !cur.turns.length) {
      taRef.current?.focus();
      return;
    }

    const id = uid();
    const conv: Conv = { id, title: "", focus: "", turns: [], at: Date.now() };
    const next = [conv, ...convsRef.current].slice(0, MAX_CONVS);
    convsRef.current = next;
    setConvs(next);
    setConvId(id);
    setTurns([]);
    setFocus("");
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ currentId: id, convs: next }));
    } catch {
      /* 忽略 */
    }
    taRef.current?.focus();
  };

  const openConv = (id: string) => {
    setHistoryOpen(false);
    if (busy || id === convId) return;
    const target = convsRef.current.find((c) => c.id === id);
    if (!target) return;
    commit(convId, turns, focus); // 先把当前这条存住
    setConvId(id);
    setTurns(toMsgs(target.turns));
    setFocus(target.focus);
    setErr(null);
    setErrCode(undefined);
    stickRef.current = true;
  };

  const removeConv = (id: string) => {
    if (busy) return;
    let next = convsRef.current.filter((c) => c.id !== id);
    /* 全删光时留一条空的，界面才不会是「没有对话」的状态 */
    if (!next.length) next = [{ id: uid(), title: "", focus: "", turns: [], at: Date.now() }];

    const wasCurrent = id === convId;
    convsRef.current = next;
    setConvs(next);
    if (wasCurrent) {
      const target = next[0];
      setConvId(target.id);
      setTurns(toMsgs(target.turns));
      setFocus(target.focus);
      setErr(null);
      setErrCode(undefined);
    }
    try {
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({ currentId: wasCurrent ? next[0].id : convId, convs: next }),
      );
    } catch {
      /* 忽略 */
    }
  };

  /* 预设问题：第一次进来对着空框不知道问什么，给四条最常见的 */
  /* 推荐问题按「助理能做什么」分四类铺开：站内问答 / 网站分析 / 营销文案 / 产品建议。
     有产品的用户，第一条直接拿他自己的产品开刀，比空泛的示例更有用。 */
  const suggestions = products.length
    ? [
        {
          t: en ? `Review “${products[0].name}” — what should I fix first?` : `帮我看看《${products[0].name}》，先改什么？`,
          slug: products[0].slug,
        },
        { t: en ? "Write 3 one-liners for my product" : "给我想 3 条一句话介绍", slug: products[0].slug },
        { t: en ? "How many points do I have and what can they pay for?" : "我还有多少积分？能用来做什么？", slug: "" },
        { t: en ? "How do sponsored slots work?" : "赞助位怎么买？值不值？", slug: "" },
      ]
    : [
        { t: en ? "Paste a URL and tell me what this product is" : "贴个网址，帮我看看这产品怎么样", slug: "" },
        { t: en ? "What can I do on SolHub?" : "SolHub 都能做什么？", slug: "" },
        { t: en ? "How do I list my product?" : "怎么把我的产品上架？", slug: "" },
        { t: en ? "How do points and quotas work?" : "积分和额度是怎么算的？", slug: "" },
      ];

  /* 技能（豆包式功能 chips 的进化版）：点击先弹窗收集参数，确认后再发给助理。
     每条技能都有自己的必填输入；用户可以补一句再发。所有提问都是站内真实可做的事。 */
  const SKILLS: SkillDef[] = en
    ? [
        {
          id: "site-review",
          label: "AI site review",
          icon: Radar,
          desc: "Paste a URL and get a positioning, clarity and conversion review.",
          fields: [
            { key: "url", label: "Website URL", placeholder: "https://your.site", required: true, type: "url" },
            { key: "goal", label: "What do you want fixed first? (optional)", placeholder: "e.g. hero copy, pricing clarity…", required: false, type: "text" },
          ],
          build: (v) => `Review this site: ${v.url}${v.goal ? `\nFocus on: ${v.goal}` : ""}`,
        },
        {
          id: "marketing-copy",
          label: "AI marketing copy",
          icon: Megaphone,
          desc: "Ready-to-post copy for X, Product Hunt, Reddit or your newsletter.",
          fields: [
            { key: "product", label: "Product name", placeholder: "e.g. MyOS", required: true, type: "text" },
            { key: "oneLiner", label: "What it does (one line)", placeholder: "e.g. a tiny privacy-first habit tracker", required: true, type: "text" },
            { key: "channel", label: "Channel", placeholder: "X / Product Hunt / Reddit / newsletter", required: false, type: "chips", options: ["X", "Product Hunt", "Reddit", "Newsletter"] },
          ],
          build: (v) =>
            `Write a ${v.channel || "X"} launch post for "${v.product}" — ${v.oneLiner}. Keep it punchy, include a hook, 3 benefits and a CTA.`,
        },
        {
          id: "copywriting",
          label: "Copywriting",
          icon: PenLine,
          desc: "One-liner, short description and tagline options for your product.",
          fields: [
            { key: "product", label: "Product name", placeholder: "e.g. MyOS", required: true, type: "text" },
            { key: "what", label: "What does it do?", placeholder: "one sentence is enough", required: true, type: "text" },
            { key: "tone", label: "Tone (optional)", placeholder: "e.g. calm, playful, technical", required: false, type: "text" },
          ],
          build: (v) =>
            `Write copy for "${v.product}": ${v.what}.${v.tone ? ` Tone: ${v.tone}.` : ""} Give 3 one-liners + a 40-word description.`,
        },
        {
          id: "publish-product",
          label: "Publish product",
          icon: Package,
          desc: "Send your product URL — I prepare the listing, and you confirm to publish.",
          fields: [
            { key: "url", label: "Product URL", placeholder: "https://your.site", required: true, type: "url" },
            { key: "name", label: "Product name (optional)", placeholder: "leave empty to let me read it from the site", required: false, type: "text" },
          ],
          build: (v) =>
            `Publish this product on SolHub: ${v.url}${v.name ? ` (name: ${v.name})` : ""}. Read the site, prepare name, one-liner, description, category and tags, then output the submit_product action for me to confirm.`,
        },
        {
          id: "event",
          label: "Host an event",
          icon: CalendarDays,
          desc: "Plan a meetup, contest or recruitment and prepare it for review.",
          fields: [
            { key: "topic", label: "Event topic", placeholder: "e.g. AI 独立开发线上分享", required: true, type: "text" },
            { key: "format", label: "Format", placeholder: "online / offline / hybrid", required: false, type: "chips", options: ["Online", "Offline", "Hybrid"] },
          ],
          build: (v) =>
            `Create a SolHub event: "${v.topic}"${v.format ? ` (${v.format})` : ""}. Prepare a complete 7-day event for review (title, summary, full description, category, audience) and output the create_event action for me to confirm.`,
        },
        {
          id: "publish-bounty",
          label: "Post bounty",
          icon: MessageSquare,
          desc: "Tell me what feedback you want — I draft the bounty, you confirm the escrowed points.",
          fields: [
            { key: "goal", label: "What feedback do you want?", placeholder: "e.g. review my landing page copy", required: true, type: "text" },
            { key: "product", label: "Product (optional)", placeholder: "pick one of your products", required: false, type: "product" },
            { key: "budget", label: "Reward per reply", placeholder: "100 / 200 / 400", required: false, type: "chips", options: ["100", "200", "400"] },
          ],
          build: (v) =>
            `Post a bounty on SolHub: ${v.goal}${v.product ? ` (product slug: ${v.product})` : ""}. Reward ${v.budget || "100"} pts per accepted reply, 1 slot. Draft title and desc, then output the create_bounty action for me to confirm.`,
        },
        {
          id: "points",
          label: "Points & rules",
          icon: Coins,
          desc: "How points work, what they pay for and how many you have.",
          fields: [
            { key: "question", label: "What do you want to know?", placeholder: "e.g. how many points do I have?", required: false, type: "text" },
          ],
          build: (v) => v.question || "How do points and quotas work? How many points do I have?",
        },
        {
          id: "product-advice",
          label: "Product advice",
          icon: Sparkles,
          desc: "Ask for positioning, pricing or a feature roadmap for your product.",
          fields: [
            { key: "product", label: "Product (pick one)", placeholder: "pick from your products", required: false, type: "product" },
            { key: "question", label: "What do you want to figure out?", placeholder: "e.g. positioning, pricing, what to ship next", required: true, type: "text" },
          ],
          build: (v) =>
            `Give me product advice${v.product ? ` for ${v.product}` : ""}: ${v.question}. Be specific and practical.`,
        },
        {
          id: "seo",
          label: "SEO & keywords",
          icon: Search,
          desc: "Title, meta description and keywords for your product page.",
          fields: [
            { key: "product", label: "Product name", placeholder: "e.g. MyOS", required: true, type: "text" },
            { key: "what", label: "What it does", placeholder: "short sentence", required: true, type: "text" },
          ],
          build: (v) => `Write SEO title (≤60 chars), meta description (≤155 chars) and 8 keywords for "${v.product}" — ${v.what}.`,
        },
        {
          id: "launch-checklist",
          label: "Launch checklist",
          icon: ListChecks,
          desc: "A step-by-step checklist to get your product listed and promoted.",
          fields: [
            { key: "product", label: "Product name", placeholder: "e.g. MyOS", required: true, type: "text" },
            { key: "stage", label: "Current stage", placeholder: "not listed yet / listed, want traffic", required: false, type: "chips", options: ["Not listed", "Listed, need traffic", "Growing"] },
          ],
          build: (v) =>
            `Give me a launch checklist for "${v.product}"${v.stage ? ` (stage: ${v.stage})` : ""} on SolHub: listing, verification, sponsor slot, events, posts.`,
        },
        {
          id: "competitor",
          label: "Competitor scan",
          icon: TrendingUp,
          desc: "Compare your product with 2–3 competitors and suggest differentiation.",
          fields: [
            { key: "product", label: "Your product", placeholder: "e.g. MyOS", required: true, type: "text" },
            { key: "competitors", label: "Competitors (optional)", placeholder: "e.g. A, B", required: false, type: "text" },
          ],
          build: (v) => `Compare "${v.product}"${v.competitors ? ` with ${v.competitors}` : ""} and suggest 3 ways to differentiate.`,
        },
        {
          id: "pricing",
          label: "Pricing help",
          icon: BadgeDollarSign,
          desc: "Sanity-check your pricing tiers and packaging.",
          fields: [
            { key: "product", label: "Product name", placeholder: "e.g. MyOS", required: true, type: "text" },
            { key: "current", label: "Current pricing (optional)", placeholder: "e.g. $9/mo, free tier, $49 lifetime", required: false, type: "text" },
          ],
          build: (v) => `Review pricing for "${v.product}"${v.current ? ` — currently: ${v.current}` : ""}. Suggest tiers and what to include.`,
        },
      ]
    : [
        {
          id: "site-review",
          label: "AI 分析网站",
          icon: Radar,
          desc: "输入网址，给你定位、表达和转化上的具体建议。",
          fields: [
            { key: "url", label: "网站网址", placeholder: "https://你的网站", required: true, type: "url" },
            { key: "goal", label: "最想先改什么？（可选）", placeholder: "例如：首屏文案、定价表达…", required: false, type: "text" },
          ],
          build: (v) => `帮我分析这个网站：${v.url}${v.goal ? `\n重点看：${v.goal}` : ""}`,
        },
        {
          id: "marketing-copy",
          label: "AI 营销文案",
          icon: Megaphone,
          desc: "生成可直接发在 X、Product Hunt、小红书等平台的推广文案。",
          fields: [
            { key: "product", label: "产品名称", placeholder: "例如：MyOS", required: true, type: "text" },
            { key: "oneLiner", label: "一句话说明它是什么", placeholder: "例如：一个隐私优先的小习惯打卡工具", required: true, type: "text" },
            { key: "channel", label: "发在哪（可选）", placeholder: "选一个平台", required: false, type: "chips", options: ["X", "Product Hunt", "小红书", "公众号"] },
          ],
          build: (v) =>
            `帮我写一条发在${v.channel || "X"}的推广文案，产品是「${v.product}」——${v.oneLiner}。要有钩子、3 个卖点和一句行动号召。`,
        },
        {
          id: "copywriting",
          label: "帮我写作",
          icon: PenLine,
          desc: "一句话介绍、产品简介、Tagline，一次给多个版本。",
          fields: [
            { key: "product", label: "产品名称", placeholder: "例如：MyOS", required: true, type: "text" },
            { key: "what", label: "它是做什么的", placeholder: "一句话就行", required: true, type: "text" },
            { key: "tone", label: "想要的语气（可选）", placeholder: "例如：克制、有趣、技术感", required: false, type: "text" },
          ],
          build: (v) =>
            `帮我给「${v.product}」写文案：${v.what}。${v.tone ? `语气：${v.tone}。` : ""}给我 3 条一句话介绍 + 一段 40 字左右的简介。`,
        },
        {
          id: "publish-product",
          label: "自动上架产品",
          icon: Package,
          desc: "发来产品官网，我整理好资料，你确认后提交上架。",
          fields: [
            { key: "url", label: "产品官网", placeholder: "https://你的网站", required: true, type: "url" },
            { key: "name", label: "产品名称（可选）", placeholder: "不填就从网站里读", required: false, type: "text" },
          ],
          build: (v) =>
            `帮我在 SolHub 上架这个产品：${v.url}${v.name ? `，名称是「${v.name}」` : ""}。请读取网站内容，整理名称、一句话介绍、详细介绍、分类和标签，然后输出 submit_product 动作让我确认。`,
        },
        {
          id: "event",
          label: "发活动",
          icon: CalendarDays,
          desc: "策划一场招募、比赛或分享会，确认后直接提交审核。",
          fields: [
            { key: "topic", label: "活动主题", placeholder: "例如：AI 独立开发线上分享", required: true, type: "text" },
            { key: "format", label: "活动形式（可选）", placeholder: "选一个", required: false, type: "chips", options: ["线上", "线下", "线上+线下"] },
          ],
          build: (v) =>
            `帮我在 SolHub 创建一场活动：「${v.topic}」${v.format ? `（${v.format}）` : ""}。按 7 天、提交审核准备完整内容（标题、简介、正文、分类、适合人群），并输出 create_event 动作让我确认。`,
        },
        {
          id: "publish-bounty",
          label: "自动发悬赏",
          icon: MessageSquare,
          desc: "说清想收集什么反馈，我写好悬赏，你确认后托管积分发布。",
          fields: [
            { key: "goal", label: "想收集什么反馈？", placeholder: "例如：帮我看看落地页文案", required: true, type: "text" },
            { key: "product", label: "关联产品（可选）", placeholder: "从我的产品里选", required: false, type: "product" },
            { key: "budget", label: "每条反馈悬赏", placeholder: "选一个档位", required: false, type: "chips", options: ["100", "200", "400"] },
          ],
          build: (v) =>
            `帮我在 SolHub 发布一条悬赏：${v.goal}${v.product ? `（关联产品 slug：${v.product}）` : ""}。每条反馈 ${v.budget || "100"} 积分，名额 1 个。请整理标题和说明，并输出 create_bounty 动作让我确认。`,
        },
        {
          id: "points",
          label: "积分规则",
          icon: Coins,
          desc: "积分怎么算、能干嘛、我现在有多少。",
          fields: [
            { key: "question", label: "你想问什么？（可选）", placeholder: "例如：我现在有多少积分？", required: false, type: "text" },
          ],
          build: (v) => v.question || "积分和额度是怎么算的？我现在有多少积分？",
        },
        {
          id: "product-advice",
          label: "产品诊断",
          icon: Sparkles,
          desc: "定位、定价、下一步做什么，针对你自己的产品给建议。",
          fields: [
            { key: "product", label: "选一个产品（可选）", placeholder: "从我的产品里选", required: false, type: "product" },
            { key: "question", label: "你最想解决什么？", placeholder: "例如：定位、定价、下一步做什么", required: true, type: "text" },
          ],
          build: (v) => `帮我做产品诊断${v.product ? `：${v.product}` : ""}。问题：${v.question}。请给具体可执行的建议。`,
        },
        {
          id: "seo",
          label: "SEO 关键词",
          icon: Search,
          desc: "给产品页写标题、描述和关键词。",
          fields: [
            { key: "product", label: "产品名称", placeholder: "例如：MyOS", required: true, type: "text" },
            { key: "what", label: "它是做什么的", placeholder: "一句话", required: true, type: "text" },
          ],
          build: (v) => `帮「${v.product}」写 SEO 标题（≤60 字）、描述（≤155 字）和 8 个关键词。它是什么：${v.what}。`,
        },
        {
          id: "launch-checklist",
          label: "上架清单",
          icon: ListChecks,
          desc: "从收录到推广的一步步操作清单。",
          fields: [
            { key: "product", label: "产品名称", placeholder: "例如：MyOS", required: true, type: "text" },
            { key: "stage", label: "目前阶段（可选）", placeholder: "选一个", required: false, type: "chips", options: ["还没上架", "已上架缺流量", "正在增长"] },
          ],
          build: (v) => `给「${v.product}」一份 SolHub 上架与推广清单${v.stage ? `（目前${v.stage}）` : ""}：收录、认证、赞助位、活动、发帖。`,
        },
        {
          id: "competitor",
          label: "竞品对比",
          icon: TrendingUp,
          desc: "和竞品比一比，找出差异化方向。",
          fields: [
            { key: "product", label: "你的产品", placeholder: "例如：MyOS", required: true, type: "text" },
            { key: "competitors", label: "竞品（可选）", placeholder: "例如：A、B", required: false, type: "text" },
          ],
          build: (v) => `帮我对比「${v.product}」${v.competitors ? `和 ${v.competitors}` : ""}，给出 3 个差异化方向。`,
        },
        {
          id: "pricing",
          label: "定价参考",
          icon: BadgeDollarSign,
          desc: "看看你的定价档位和包装是否合理。",
          fields: [
            { key: "product", label: "产品名称", placeholder: "例如：MyOS", required: true, type: "text" },
            { key: "current", label: "现在的定价（可选）", placeholder: "例如：$9/月、免费版、$49 买断", required: false, type: "text" },
          ],
          build: (v) => `帮我评估「${v.product}」的定价${v.current ? `（现在：${v.current}）` : ""}，建议档位和每档包含什么。`,
        },
      ];

  const skillInsert = (sk: SkillDef, value: Record<string, string>) => {
    if (sk.fields.some((f) => f.type === "product") && value.product) setFocus(value.product);
    const text = sk.build(value);
    void send(text);
  };

  const activeSkill = skillId ? SKILLS.find((x) => x.id === skillId) : null;

  /* 技能弹窗：在对话页内渲染，收集参数后调用 skillInsert 发送 */
  const skillDialog = activeSkill ? (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label={activeSkill.label}
      onClick={() => setSkillId(null)}
    >
      <div
        className="w-full max-w-[420px] overflow-hidden rounded-[18px] border border-border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-start gap-2">
            <activeSkill.icon className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-display text-[14px] font-bold text-foreground">{activeSkill.label}</p>
              <p className="mt-0.5 text-[11.5px] leading-4 text-muted-foreground">{activeSkill.desc}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSkillId(null)}
            aria-label={en ? "Close" : "关闭"}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto px-4 py-3.5">
          <div className="space-y-3">
            {activeSkill.fields.map((f) => {
              const val = skillVals[f.key] || "";
              const missing = f.required && !val.trim();
              return (
                <div key={f.key}>
                  <label className="mb-1 flex items-center gap-1 text-[12px] font-medium text-foreground">
                    {f.label}
                    {f.required && <span className="text-accent">*</span>}
                  </label>
                  {f.type === "chips" && f.options ? (
                    <div className="flex flex-wrap gap-1.5">
                      {f.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setSkillVals((v) => ({ ...v, [f.key]: v[f.key] === opt ? "" : opt }))}
                          className={`rounded-full border px-3 py-1 text-[11.5px] transition-colors ${
                            val === opt
                              ? "border-accent bg-accent/10 text-accent"
                              : "border-border bg-secondary/40 text-muted-foreground hover:border-accent/40 hover:text-foreground"
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  ) : f.type === "product" && products.length ? (
                    <div className="relative">
                      <select
                        value={val}
                        onChange={(e) => setSkillVals((v) => ({ ...v, [f.key]: e.target.value }))}
                        className="input h-9 w-full text-[12.5px]"
                      >
                        <option value="">{en ? "No product attached" : "不指定产品"}</option>
                        {products.map((x) => (
                          <option key={x.slug} value={x.slug}>{x.name}</option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <input
                      type={f.type === "url" ? "url" : "text"}
                      value={val}
                      onChange={(e) => setSkillVals((v) => ({ ...v, [f.key]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          const need = activeSkill.fields.find((x) => x.required && !(skillVals[x.key] || "").trim());
                          if (need) return;
                          setSkillId(null);
                          skillInsert(activeSkill, skillVals);
                        }
                      }}
                      placeholder={f.placeholder}
                      autoFocus={f.required}
                      className={`input h-9 w-full text-[12.5px] ${missing ? "" : ""}`}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          <p className="text-[11px] leading-4 text-muted-foreground">
            {en ? "Fill in and the assistant will handle the rest." : "填好后点发送，助理会直接处理。"}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSkillId(null)}
              className="inline-flex h-9 items-center rounded-[10px] px-3 text-[12px] text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              {en ? "Cancel" : "取消"}
            </button>
            <button
              type="button"
              onClick={() => {
                const need = activeSkill.fields.find((x) => x.required && !(skillVals[x.key] || "").trim());
                if (need) return;
                setSkillId(null);
                skillInsert(activeSkill, skillVals);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-foreground px-3.5 text-[12px] font-medium text-background disabled:opacity-40"
            >
              {en ? "Send" : "发送"}
            </button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  if (!loaded) {
    return (
      <div className="flex min-h-[420px] flex-1 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!me) {
    return (
      <section className="p-6 sm:p-8">
        <img src={p("/solhub-mark.png?v=3")} alt="" width={40} height={40} className="h-10 w-10" />
        <h2 className="mt-3 font-display text-[17px] font-bold text-foreground">
          {en ? "Sign in to start a conversation" : "登录后就能开始对话"}
        </h2>
        <p className="mt-1.5 max-w-xl text-[13px] leading-6 text-muted-foreground">
          {en
            ? "It knows this site inside out — how listing works, what points pay for, what your own products look like — so it can answer with your numbers instead of guessing."
            : "它知道站内所有规则（怎么上架、积分怎么花、活动怎么报名），也能看到你自己名下的产品，所以回答能具体到你那几个产品，而不是泛泛而谈。"}
        </p>
        <p className="mt-2 max-w-xl text-[12px] leading-6 text-muted-foreground">
          {en
            ? `First ${quota.freeLimit} messages each day are free, then ${quota.price} points each.`
            : `每天前 ${quota.freeLimit} 条免费，之后每条 ${quota.price} 积分。`}
        </p>
        <a href={loginHref} className="btn btn-accent mt-4 gap-1.5 px-4 text-[13px]">
          <LogIn className="h-4 w-4" aria-hidden="true" />
          {en ? "Sign in" : "去登录"}
        </a>
      </section>
    );
  }

  /* 豆包式对话页：整屏居中窄列，空态大标题 + 纵向推荐问题胶囊，底部大圆角输入卡片。
     不描边、不圆角大卡片，保证内容直接铺在页面上，视觉面积最大。 */
  return (
    <div className="chat-card flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 会话头部：左侧上下文选择器，右侧历史 / 新对话。
          做成一条用发丝线与消息流分开的固定工具行 —— 原来是几枚漂在页面上的胶囊，
          没有边界，看起来像「一个卡片里塞了三个控件」。 */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border pb-2.5">
        <div className="relative inline-flex min-w-0 items-center">
          <select
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            disabled={busy || !products.length}
            aria-label={en ? "Talk about a product" : "选一个产品来聊"}
            className="h-8 max-w-[240px] appearance-none rounded-full border border-border bg-card py-0 pl-3 pr-7 text-[12px] text-foreground outline-none transition-colors hover:border-border-strong focus:border-accent/50 disabled:opacity-60"
          >
            <option value="">{en ? "No product attached" : "不指定产品"}</option>
            {products.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.name}
                {x.hidden ? (en ? " (hidden)" : "（已隐藏）") : ""}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        </div>

        <div className="relative ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            aria-expanded={historyOpen}
            aria-haspopup="menu"
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{en ? "History" : "历史"}</span>
            <span className="tabular-nums text-muted-foreground/70">{convs.length}</span>
          </button>

          <button
            type="button"
            onClick={newConv}
            disabled={busy || !turns.some((m) => m.content)}
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {en ? "New" : "新对话"}
          </button>

          {historyOpen && (
            <>
              {/* 点面板外面任意处收起；面板本身 z 更高，不会误触 */}
              <div className="fixed inset-0 z-20" onClick={() => setHistoryOpen(false)} aria-hidden="true" />
              <div className="absolute right-0 top-full z-30 mt-1.5 w-[min(84vw,272px)] overflow-hidden card shadow-[0_18px_40px_-16px_rgb(0_0_0/0.35)]">
                <p className="border-b border-border px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                  {en ? "Recent chats · saved in this browser" : "最近的对话 · 只存在这台设备"}
                </p>
                <div className="max-h-[min(46vh,320px)] overflow-y-auto overscroll-contain p-1">
                  {convs.map((c) => {
                    const active = c.id === convId;
                    const count = c.turns.filter((m) => m.role === "user").length;
                    return (
                      <div
                        key={c.id}
                        className={`group flex items-center gap-1 rounded-[10px] pl-2 pr-1 ${
                          active ? "bg-secondary/70" : "hover:bg-secondary/50"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openConv(c.id)}
                          className="min-w-0 flex-1 py-1.5 text-left"
                        >
                          <span className="block truncate text-[12px] leading-5 text-foreground">
                            {c.title || (en ? "New chat" : "新对话")}
                          </span>
                          <span className="block text-[11px] leading-4 text-muted-foreground">
                            {stamp(c.at)}
                            {count ? ` · ${count} ${en ? "asked" : "条提问"}` : ""}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeConv(c.id)}
                          aria-label={en ? "Delete chat" : "删除这条对话"}
                          className="shrink-0 rounded p-1 text-muted-foreground opacity-60 transition-opacity hover:text-destructive focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* 消息区：居中窄列。上方留出一点空气，避免对话贴顶 */}
      <div
        ref={listRef}
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6 pt-5 sm:pt-6"
      >
        <div className="mx-auto flex w-full max-w-[760px] flex-col">
          {!turns.length ? (
            /* 空态：大标题居中，下面推荐问题（豆包式） */
            <div className="flex flex-1 flex-col items-center justify-center px-2 pb-4 pt-10 text-center sm:pt-16">
              <img src={p("/solhub-mark.png?v=3")} alt="" width={40} height={40} className="h-10 w-10" />
              <p className="mt-4 font-display text-[22px] font-bold tracking-tight text-foreground sm:text-[26px]">
                {en ? "What can I help you with?" : "有什么我能帮你的吗？"}
              </p>
              <p className="mt-2 max-w-md text-[12px] leading-6 text-muted-foreground">
                {en
                  ? "Review your site, write your copy, explain the rules and check your points — or have me prepare a product, event or bounty for you to confirm."
                  : "看站点、写文案、查规则、算积分，还能帮你起草产品、活动与悬赏——确认后自动提交。"}
              </p>
            </div>
          ) : (
            <div className="space-y-7">
              {turns.map((m) => {
                if (m.role === "user") {
                  return (
                    <div key={m.id} className="flex justify-end animate-rise">
                      <div className="max-w-[78%] whitespace-pre-wrap break-words rounded-[16px] rounded-br-[6px] bg-secondary px-3.5 py-2.5 text-[13.5px] leading-[1.75] text-foreground">
                        {m.content}
                      </div>
                    </div>
                  );
                }
                const parsed = splitAssistantAction(m.content);
                const bodyText = parsed.text;
                return (
                  <div key={m.id} className="flex gap-3 animate-rise">
                    {/* 助手的身份标记做成「圆角方块 + 发丝边」，与站内图标容器同一套形状语言；
                        原来是 26px 圆形且 opacity 80%，在长回答旁边几乎看不见。 */}
                    <img
                      src={p("/solhub-mark.png?v=3")}
                      alt=""
                      width={28}
                      height={28}
                      className="mt-0.5 h-7 w-7 shrink-0 rounded-[8px] border border-border bg-card object-contain p-1"
                    />
                    <div className="min-w-0 flex-1 text-[13.5px] leading-[1.75] text-foreground">
                      {bodyText ? (
                        <RichText text={bodyText} />
                      ) : parsed.action ? null : (
                        /* 等待回复：三点脉冲，比转圈更接近「它在打字」的感觉 */
                        <span className="inline-flex items-center gap-2 py-1 text-[12px] text-muted-foreground">
                          <span className="inline-flex gap-1">
                            <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground/50" />
                            <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground/50 [animation-delay:150ms]" />
                            <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground/50 [animation-delay:300ms]" />
                          </span>
                          {en ? "Thinking" : "思考中"}
                        </span>
                      )}
                      {parsed.action && (
                        <ActionCard
                          action={parsed.action}
                          en={en}
                          locale={locale}
                          balance={quota.balance}
                          onDone={(note) => resolveAction(m.id, note)}
                        />
                      )}
                      {!!bodyText && !busy && (
                        /* 操作条常显但压得很淡：纯 hover 才出现在触屏上等于没有 */
                        <div className="mt-1.5 flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void copy(bodyText, m.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground/60 transition-colors hover:bg-secondary hover:text-foreground"
                          >
                            {copied === m.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            {copied === m.id ? (en ? "Copied" : "已复制") : en ? "Copy" : "复制"}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 底部 dock：上方一层向上渐隐，把消息流压在下面，输入区自成一块工作面，
          而不是和对话内容挤在同一张白纸上。mt-auto 让整块贴底。 */}
      <div className="relative mx-auto mt-auto w-full max-w-[760px]">
        <div
          className="pointer-events-none absolute inset-x-0 -top-12 h-12 bg-gradient-to-t from-background to-transparent"
          aria-hidden="true"
        />
        {!turns.length && (
          <div className="mb-3">
            <p className="mb-2 text-[11px] text-muted-foreground/80">{en ? "Try asking" : "试着问问"}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {suggestions.map((s) => (
                <button
                  key={s.t}
                  type="button"
                  onClick={() => {
                    if (s.slug) setFocus(s.slug);
                    void send(s.t);
                  }}
                  className="rounded-[14px] border border-border bg-card px-3.5 py-2.5 text-left text-[12.5px] leading-5 text-foreground/90 transition-colors hover:border-accent/40 hover:bg-secondary/40"
                >
                  <span className="line-clamp-2">{s.t}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {err && (
          <div className="mb-2 rounded-[14px] border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] leading-5 text-destructive">
            {err}
            {errCode === "login" && (
              <a href={loginHref} className="ml-2 font-medium underline">
                {en ? "Sign in" : "去登录"}
              </a>
            )}
            {errCode === "insufficient_points" && (
              <button
                type="button"
                onClick={() => openTopUp({ need: 10, have: quota.balance, reason: en ? "AI Assistant reply" : "AI助理对话", locale })}
                className="ml-2 font-medium underline"
              >
                {en ? "Top up points" : "充值积分"}
              </button>
            )}
          </div>
        )}

        {/* 输入卡片：20px 圆角 + 发丝边 + 中性柔和落影（原来是偏蓝的硬阴影 + ring-black，
            暗色主题下几乎不可见，也与站内「白纸 + 发丝边」的表面语言不一致） */}
        <div className="rounded-[20px] border border-border bg-card p-2.5 shadow-card transition-colors focus-within:border-border-strong">
          <textarea
            ref={taRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            rows={1}
            placeholder={
              en
                ? "Message or ask anything — site rules, your copy…"
                : "发消息，或问点什么……"
            }
            className="max-h-[150px] min-h-[40px] w-full resize-none bg-transparent px-2.5 py-2 text-[13.5px] leading-6 text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          <div className="mt-1 flex items-center justify-end gap-2 px-1.5 pb-0.5">
            <div className="flex shrink-0 items-center gap-1.5">
              {busy ? (
                <button
                  type="button"
                  onClick={() => {
                    stopRef.current = true;
                    setBusy(false);
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-full border border-border bg-card px-3 text-[12px] text-foreground transition-colors hover:border-accent/40"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  {en ? "Stop" : "停止"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void send()}
                  disabled={!draft.trim()}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90 disabled:opacity-25"
                  aria-label={en ? "Send" : "发送"}
                >
                  <ArrowUp className="h-[18px] w-[18px]" strokeWidth={2.6} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 功能 chips：收进输入框正下方一行，颜色更淡 —— 它是「不知道问什么」时的兜底，
            不该和输入框抢主次（原来 11.5px + 满色，看起来像第二排主按钮） */}
        <div className="chips-scroll mt-2 flex items-center gap-1 overflow-x-auto px-1 pb-0.5 [&>*]:shrink-0">
          {SKILLS.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => {
                setSkillId(q.id);
                setSkillVals({});
                setErr(null);
                setErrCode(undefined);
              }}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] text-muted-foreground/80 transition-colors hover:bg-secondary hover:text-foreground"
            >
              <q.icon className="h-3.5 w-3.5" aria-hidden="true" />
              {q.label}
            </button>
          ))}
        </div>

        {/* 额度说明：放到最底部、极小极淡，存在感最低 */}
        <p className="mt-3 text-center text-[10px] leading-4 text-muted-foreground/50">
          {quota.ai10Left > 0
            ? en
              ? `AI chat card: ${quota.ai10Left} replies left${quota.freeLeft > 0 ? ` · ${quota.freeLeft} free left today` : ""}`
              : `AI 对话卡还剩 ${quota.ai10Left} 次${quota.freeLeft > 0 ? ` · 今日免费 ${quota.freeLeft} 条` : ""}`
            : outOfFree
              ? en
                ? `Free quota used up · ${quota.price} pts/message`
                : `今日免费额度已用完 · ${quota.price} 积分/条`
              : en
                ? `${quota.freeLeft} free left today, then ${quota.price} pts/message`
                : `今日还剩 ${quota.freeLeft} 条免费 · 之后 ${quota.price} 积分/条`}
        </p>
      </div>
      {skillDialog}
    </div>
  );
}

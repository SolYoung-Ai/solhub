import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  CalendarDays,
  Check,
  ChevronDown,
  Coins,
  Copy,
  History,
  Loader2,
  LogIn,
  Megaphone,
  MessageSquare,
  PenLine,
  Plus,
  Radar,
  Square,
  Trash2,
} from "lucide-react";
import { fetchMe, type AuthUser } from "@/lib/auth";
import { openTopUp } from "@/lib/topup";
import { p } from "@/lib/paths";
import { copyText } from "@/lib/utils";
import { fetchChatQuota, streamChat, type ChatProduct, type ChatTurn } from "@/lib/chat";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 站内对话。
 *
 * 定位是「SolHub 站内助理」，不是通用聊天：
 *   - 系统提示里塞了《站内手册》（由 help 页生成）+ 用户自己的数据（积分、在架产品）；
 *   - 只能回答站内相关的问题，且不能替用户做任何写操作；
 *   - 消息留在浏览器本地（localStorage），服务端只记每天用了几条用于计费。
 *
 * 流式：每收到一段就追加到最后一个气泡，不整屏刷新，也不打断用户往上翻（贴底才自动跟随）。
 */

interface Msg {
  id: string;
  role: "user" | "assistant";
  content: string;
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
  const [quota, setQuota] = useState({ freeLeft: 0, freeLimit: 10, price: 10, balance: 0 });
  /* 多条对话：convs 是全部（含当前），convId 是当前这条 */
  const [convs, setConvs] = useState<Conv[]>([]);
  const [convId, setConvId] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);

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
        setQuota({ freeLeft: q.freeLeft, freeLimit: q.freeLimit, price: q.price, balance: q.balance });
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
      price: typeof res.price === "number" ? res.price : q.price,
      balance: typeof res.balance === "number" ? res.balance : q.balance,
    }));

    if (!res.ok) {
      /* 一个字都没出来的失败：删掉空气泡，把用户那条留着方便重发 */
      setTurns((cur) => cur.filter((m) => !(m.id === aid && !m.content)));
      setErr(res.error || (en ? "Something went wrong. Try again." : "没成功，再试一次。"));
      setErrCode(res.code);
      if (res.code === "insufficient_points") {
        openTopUp({ need: 10, have: quota.balance, reason: en ? "Assistant reply" : "助理对话", locale });
      }
    }
  };

  const copy = async (text: string, id: string) => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(id);
    window.setTimeout(() => setCopied(""), 1600);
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

  /* 功能 chips：豆包底部「视频生成 / 图片生成 / 帮我写作…」的对应物，
     每条都映射到助理真正能做的一件事，点了直接发对应提问。 */
  const quickActions = en
    ? [
        { label: "Site review", icon: Radar, prompt: "Review my site — what should I fix first?" },
        { label: "Marketing copy", icon: Megaphone, prompt: "Write marketing copy for my product for X and Product Hunt." },
        { label: "Copywriting", icon: PenLine, prompt: "Help me write a one-line intro and a short product description." },
        { label: "Points & rules", icon: Coins, prompt: "How do points and quotas work? How many do I have?" },
        { label: "Events", icon: CalendarDays, prompt: "How do I host an event on SolHub?" },
      ]
    : [
        { label: "AI 分析网站", icon: Radar, prompt: "贴一个网址，帮我看看这个产品怎么样" },
        { label: "AI 营销文案", icon: Megaphone, prompt: "帮我写一条适合发在 X 和 Product Hunt 的推广文案" },
        { label: "帮我写作", icon: PenLine, prompt: "帮我写一句话介绍和一段产品简介" },
        { label: "积分规则", icon: Coins, prompt: "积分和额度是怎么算的？我还有多少积分？" },
        { label: "发活动", icon: CalendarDays, prompt: "怎么在 SolHub 发起一场活动？" },
      ];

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
        <img src={p("/solhub-mark-neutral.png")} alt="" width={40} height={40} className="h-10 w-10" />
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
        <a href={loginHref} className="btn btn-accent mt-4 !h-9 gap-1.5 px-4 text-[13px]">
          <LogIn className="h-4 w-4" aria-hidden="true" />
          {en ? "Sign in" : "去登录"}
        </a>
      </section>
    );
  }

  /* 豆包式对话页：整屏居中窄列，空态大标题 + 纵向推荐问题胶囊，底部大圆角输入卡片。
     不描边、不圆角大卡片，保证内容直接铺在页面上，视觉面积最大。 */
  return (
    <div className="chat-card flex min-h-[420px] flex-1 flex-col overflow-hidden">
      {/* 头部工具条：产品上下文 + 历史 / 新对话（轻量，不带重边框） */}
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <div className="relative inline-flex min-w-0 items-center">
          <select
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            disabled={busy || !products.length}
            aria-label={en ? "Talk about a product" : "选一个产品来聊"}
            className="h-8 max-w-[240px] appearance-none rounded-full bg-secondary/60 py-0 pl-3 pr-7 text-[12px] text-foreground outline-none transition-colors focus:bg-secondary disabled:opacity-60"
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
            className="inline-flex h-8 items-center gap-1 rounded-full bg-secondary/60 px-3 text-[12px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{en ? "History" : "历史"}</span>
            <span className="tabular-nums text-muted-foreground/70">{convs.length}</span>
          </button>

          <button
            type="button"
            onClick={newConv}
            disabled={busy || !turns.some((m) => m.content)}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-secondary/60 px-3 text-[12px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {en ? "New" : "新对话"}
          </button>

          {historyOpen && (
            <>
              {/* 点面板外面任意处收起；面板本身 z 更高，不会误触 */}
              <div className="fixed inset-0 z-20" onClick={() => setHistoryOpen(false)} aria-hidden="true" />
              <div className="absolute right-0 top-full z-30 mt-1.5 w-[min(84vw,272px)] overflow-hidden rounded-[14px] border border-border bg-card shadow-[0_18px_40px_-16px_rgb(0_0_0/0.35)]">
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

      {/* 消息区：居中窄列 */}
      <div
        ref={listRef}
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2"
      >
        <div className="mx-auto flex w-full max-w-[760px] flex-col">
          {!turns.length ? (
            /* 空态：大标题居中，下面推荐问题（豆包式） */
            <div className="flex flex-1 flex-col items-center justify-center px-2 pb-4 pt-10 text-center sm:pt-16">
              <img src={p("/solhub-mark.png")} alt="" width={40} height={40} className="h-10 w-10" />
              <p className="mt-4 font-display text-[22px] font-bold tracking-tight text-foreground sm:text-[26px]">
                {en ? "What can I help you with?" : "有什么我能帮你的吗？"}
              </p>
              <p className="mt-2 max-w-md text-[12px] leading-6 text-muted-foreground">
                {en
                  ? "Review your site, write your copy, explain the rules and check your points — just ask."
                  : "看站点、写文案、查规则、算积分——直接说，我来帮你。"}
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {turns.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[82%] whitespace-pre-wrap break-words rounded-[18px] bg-secondary px-4 py-2.5 text-[13px] leading-[1.7] text-foreground">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="flex gap-3">
                    <img
                      src={p("/solhub-mark-neutral.png")}
                      alt=""
                      width={26}
                      height={26}
                      className="mt-0.5 h-[26px] w-[26px] shrink-0 rounded-full opacity-80"
                    />
                    <div className="min-w-0 flex-1">
                      {m.content ? (
                        <RichText text={m.content} />
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          {en ? "Thinking…" : "思考中…"}
                        </span>
                      )}
                      {!!m.content && !busy && (
                        <button
                          type="button"
                          onClick={() => void copy(m.content, m.id)}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-full px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                        >
                          {copied === m.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          {copied === m.id ? (en ? "Copied" : "已复制") : en ? "Copy" : "复制"}
                        </button>
                      )}
                    </div>
                  </div>
                ),
              )}
            </div>
          )}
        </div>
      </div>

      {/* 底部：推荐问题胶囊 + 大圆角输入卡片（豆包式） */}
      <div className="mx-auto w-full max-w-[760px] pb-1">
        {!turns.length && (
          <div className="mb-3">
            <p className="mb-2 text-[11px] text-muted-foreground/80">{en ? "Try asking" : "试着问问"}</p>
            <div className="flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <button
                  key={s.t}
                  type="button"
                  onClick={() => {
                    if (s.slug) setFocus(s.slug);
                    void send(s.t);
                  }}
                  className="max-w-full truncate rounded-full border border-border bg-card px-3.5 py-1.5 text-left text-[12px] leading-5 text-foreground/90 transition-colors hover:border-accent/40 hover:bg-secondary/50"
                >
                  {s.t}
                </button>
              ))}
            </div>
          </div>
        )}

        {err && (
          <div className="mb-2 rounded-[12px] border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] leading-5 text-destructive">
            {err}
            {errCode === "login" && (
              <a href={loginHref} className="ml-2 font-medium underline">
                {en ? "Sign in" : "去登录"}
              </a>
            )}
            {errCode === "insufficient_points" && (
              <button
                type="button"
                onClick={() => openTopUp({ need: 10, have: quota.balance, reason: en ? "Assistant reply" : "助理对话", locale })}
                className="ml-2 font-medium underline"
              >
                {en ? "Top up points" : "充值积分"}
              </button>
            )}
          </div>
        )}

        {/* 输入卡片：大圆角 + 柔和投影；textarea 在上，发送按钮在右下 */}
        <div className="rounded-[26px] bg-card p-2.5 shadow-[0_6px_28px_-16px_rgb(15_23_42/0.18),0_1px_2px_rgb(15_23_42/0.04)] ring-1 ring-black/[0.04] transition-shadow focus-within:shadow-[0_8px_32px_-14px_rgb(15_23_42/0.22),0_1px_2px_rgb(15_23_42/0.05)] focus-within:ring-black/[0.07]">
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
          <div className="mt-1 flex items-center justify-between gap-2 px-1.5 pb-0.5">
            <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] text-muted-foreground">
              <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {en
                  ? `Docs & site rules only · can't publish for you`
                  : `只读站内手册与你的数据 · 不能替你发布`}
              </span>
            </span>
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

        {/* 功能 chips：豆包式一行快捷入口，映射为站内真实可用的功能 */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-1">
          {quickActions.map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => void send(q.prompt)}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <q.icon className="h-3.5 w-3.5" aria-hidden="true" />
              {q.label}
            </button>
          ))}
        </div>

        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[11px] leading-5 text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Coins className="h-3 w-3" aria-hidden="true" />
            {outOfFree
              ? en
                ? `Free quota used up · ${quota.price} points per message`
                : `免费额度已用完 · 每条 ${quota.price} 积分`
              : en
                ? `${quota.freeLeft} free left today, then ${quota.price} points`
                : `今天还剩 ${quota.freeLeft} 条免费，之后 ${quota.price} 积分/条`}
          </span>
          <span className="text-muted-foreground/70">
            {en ? "It cannot publish or edit anything for you." : "它不能替你发布或修改任何内容。"}
          </span>
        </p>
      </div>
    </div>
  );
}

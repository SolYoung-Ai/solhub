import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Coins,
  Copy,
  Loader2,
  LogIn,
  Plus,
  Square,
} from "lucide-react";
import { fetchMe, type AuthUser } from "@/lib/auth";
import { p } from "@/lib/paths";
import { copyText } from "@/lib/utils";
import { buyChatPass, fetchChatQuota, streamChat, type ChatProduct, type ChatTurn } from "@/lib/chat";
import type { Locale } from "@/i18n";

/**
 * 站内对话。
 *
 * 定位是「SolHub 站内助手」，不是通用聊天：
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

const STORE_KEY = "solhub:chat:v1";

const uid = () => Math.random().toString(36).slice(2, 10);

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

  return <div className="text-[13.5px] leading-[1.75] text-foreground">{out}</div>;
}

export default function ChatBot({ locale = "zh" }: { locale?: Locale }) {
  const en = locale === "en";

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
  const [quota, setQuota] = useState({
    freeLeft: 0,
    freeLimit: 10,
    dayPoints: 100,
    pass: false,
    passUsed: 0,
    passMax: 300,
    balance: 0,
  });
  const [buying, setBuying] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const stickRef = useRef(true);
  const stopRef = useRef(false);
  /* 模型是逐字吐的：一条消息能到几百个 delta，直接 setState 会让 React 卡死。
     先攒 60ms 再刷一次，肉眼还是逐字出现，但渲染次数降到十几分之一。 */
  const pendingRef = useRef("");
  const flushTimerRef = useRef(0);

  /* 本地恢复上次的对话：刷新页面不该把聊到一半的内容扔掉 */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as { turns?: Msg[]; focus?: string };
        if (Array.isArray(saved.turns)) {
          setTurns(
            saved.turns
              .filter((m) => m && (m.role === "user" || m.role === "assistant") && m.content)
              .slice(-16)
              .map((m) => ({ id: uid(), role: m.role, content: m.content })),
          );
        }
        if (saved.focus) setFocus(saved.focus);
      }
    } catch {
      /* 隐私模式下读不到，忽略 */
    }
  }, []);

  useEffect(() => {
    void fetchMe()
      .then(async (u) => {
        setMe(u);
        if (!u) return;
        const q = await fetchChatQuota();
        if (!q || !q.signedIn) return;
        setQuota({
          freeLeft: q.freeLeft,
          freeLimit: q.freeLimit,
          dayPoints: q.dayPoints,
          pass: q.pass,
          passUsed: q.passUsed,
          passMax: q.passMax,
          balance: q.balance,
        });
        setProducts(q.products);
      })
      .catch(() => setMe(null))
      .finally(() => setLoaded(true));
  }, []);

  /* 只存内容，不存 id —— 每次恢复重新生成，避免 key 冲突 */
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({ turns: turns.map(({ role, content }) => ({ role, content })).slice(-16), focus }),
      );
    } catch {
      /* 存不下就算了，不影响当前会话 */
    }
  }, [turns, focus, loaded]);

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
  const passLeft = Math.max(0, quota.passMax - quota.passUsed);
  const outOfFree = !quota.pass && quota.freeLeft <= 0;

  /* 开通今日畅聊：显式点击，不自动扣 100 积分 */
  const buyPass = async () => {
    if (buying) return;
    setBuying(true);
    setErr(null);
    setErrCode(undefined);
    const r = await buyChatPass();
    setBuying(false);
    if (!r.ok) {
      setErr(r.error || (en ? "Could not unlock. Try again." : "开通失败，再试一次。"));
      setErrCode(r.code);
      return;
    }
    setQuota((q) => ({
      ...q,
      pass: true,
      passUsed: typeof r.passUsed === "number" ? r.passUsed : q.passUsed,
      passMax: typeof r.passMax === "number" ? r.passMax : q.passMax,
      balance: typeof r.balance === "number" ? r.balance : q.balance,
    }));
    taRef.current?.focus();
  };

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
      dayPoints: typeof res.dayPoints === "number" ? res.dayPoints : q.dayPoints,
      pass: typeof res.pass === "boolean" ? res.pass : q.pass,
      passUsed: typeof res.passUsed === "number" ? res.passUsed : q.passUsed,
      passMax: typeof res.passMax === "number" ? res.passMax : q.passMax,
      balance: typeof res.balance === "number" ? res.balance : q.balance,
    }));

    if (!res.ok) {
      /* 一个字都没出来的失败：删掉空气泡，把用户那条留着方便重发 */
      setTurns((cur) => cur.filter((m) => !(m.id === aid && !m.content)));
      /* 免费额度用完：这条也收回输入框，开通畅聊后再发，免得出现两条一样的气泡 */
      if (res.code === "need_pass") {
        setTurns((cur) => cur.filter((m) => m.id !== userMsg.id));
        setDraft(text);
      }
      setErr(res.error || (en ? "Something went wrong. Try again." : "没成功，再试一次。"));
      setErrCode(res.code);
    }
  };

  const copy = async (text: string, id: string) => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(id);
    window.setTimeout(() => setCopied(""), 1600);
  };

  const reset = () => {
    if (busy) return;
    setTurns([]);
    setErr(null);
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      /* 忽略 */
    }
    taRef.current?.focus();
  };

  /* 预设问题：第一次进来对着空框不知道问什么，给四条最常见的 */
  const suggestions = products.length
    ? [
        {
          t: en ? `Review my listing “${products[0].name}”` : `帮我看看《${products[0].name}》的介绍`,
          slug: products[0].slug,
        },
        { t: en ? "How do sponsored slots work?" : "赞助位怎么买，值不值得？", slug: "" },
        { t: en ? "Plan a launch event for me" : "帮我策划一个发布活动", slug: "" },
        { t: en ? "How many free AI runs do I get?" : "AI 分析每天能免费用几次？", slug: "" },
      ]
    : [
        { t: en ? "What can I do on SolHub?" : "SolHub 都能做什么？", slug: "" },
        { t: en ? "How do I list my product?" : "怎么把我的产品上架？", slug: "" },
        { t: en ? "How do points work?" : "积分怎么赚、怎么花？", slug: "" },
        { t: en ? "How do sponsored slots work?" : "赞助位怎么买？", slug: "" },
      ];

  if (!loaded) {
    return (
      <div className="flex h-[420px] items-center justify-center rounded-[18px] border border-border bg-card">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!me) {
    return (
      <section className="rounded-[18px] border border-border bg-card p-6 sm:p-8">
        <img src={p("/solhub-mark.png", locale)} alt="" width={40} height={40} className="h-10 w-10" />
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
            ? `First ${quota.freeLimit} messages each day are free; after that ${quota.dayPoints} points unlocks unlimited chatting for the rest of the day.`
            : `每天前 ${quota.freeLimit} 条免费；之后 ${quota.dayPoints} 积分可开通「今日畅聊」，当天不再按条计费。`}
        </p>
        <a href={loginHref} className="btn btn-accent mt-4 !h-9 gap-1.5 px-4 text-[13px]">
          <LogIn className="h-4 w-4" aria-hidden="true" />
          {en ? "Sign in" : "去登录"}
        </a>
      </section>
    );
  }

  return (
    <div className="flex h-[min(76dvh,720px)] min-h-[440px] flex-col overflow-hidden rounded-[18px] border border-border bg-card">
      {/* 顶部：产品上下文 + 新对话。手机上换行但都在一屏内 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5 sm:px-4">
        <div className="relative inline-flex min-w-0 items-center">
          <select
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            disabled={busy || !products.length}
            aria-label={en ? "Talk about a product" : "选一个产品来聊"}
            className="h-8 max-w-[240px] appearance-none rounded-[9px] border border-border bg-secondary/40 py-0 pl-2.5 pr-7 text-[12px] text-foreground outline-none transition-colors focus:border-accent disabled:opacity-60"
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

        <button
          type="button"
          onClick={reset}
          disabled={busy || !turns.length}
          className="btn btn-outline ml-auto !h-8 gap-1 px-2.5 text-[11.5px] disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {en ? "New" : "新对话"}
        </button>
      </div>

      {/* 消息区 */}
      <div
        ref={listRef}
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5"
      >
        {!turns.length ? (
          <div className="flex h-full flex-col items-center justify-center px-2 text-center">
            <img src={p("/solhub-mark.png", locale)} alt="" width={44} height={44} className="h-11 w-11" />
            <p className="mt-3 font-display text-[15px] font-bold text-foreground">
              {en ? "What do you want to work on?" : "想聊点什么？"}
            </p>
            <p className="mt-1 max-w-sm text-[12px] leading-6 text-muted-foreground">
              {en
                ? "Site rules, your listing's copy, where to post it, how to run an event — ask in plain words."
                : "站内规则、产品介绍怎么写、发到哪、活动怎么办——用大白话问就行。"}
            </p>
            <div className="mt-4 grid w-full max-w-md gap-2 sm:grid-cols-2">
              {suggestions.map((s) => (
                <button
                  key={s.t}
                  type="button"
                  onClick={() => {
                    if (s.slug) setFocus(s.slug);
                    void send(s.t);
                  }}
                  className="rounded-[11px] border border-border bg-secondary/30 px-3 py-2.5 text-left text-[12px] leading-5 text-foreground/90 transition-colors hover:border-accent/40 hover:bg-secondary/60"
                >
                  {s.t}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {turns.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[14px] rounded-br-[6px] bg-accent px-3.5 py-2.5 text-[13.5px] leading-[1.7] text-white">
                    {m.content}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex gap-2.5">
                  <img
                    src={p("/solhub-mark.png", locale)}
                    alt=""
                    width={24}
                    height={24}
                    className="mt-0.5 h-6 w-6 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    {m.content ? (
                      <RichText text={m.content} />
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {en ? "Thinking…" : "思考中…"}
                      </span>
                    )}
                    {!!m.content && !busy && (
                      <button
                        type="button"
                        onClick={() => void copy(m.content, m.id)}
                        className="mt-1 inline-flex items-center gap-1 rounded-[7px] px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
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

      {/* 输入区 */}
      <div className="border-t border-border px-3 py-2.5 sm:px-4 sm:py-3">
        {err && (
          <div className="mb-2 rounded-[10px] border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] leading-5 text-destructive">
            {err}
            {errCode === "login" && (
              <a href={loginHref} className="ml-2 font-medium underline">
                {en ? "Sign in" : "去登录"}
              </a>
            )}
            {errCode === "need_pass" && (
              <button
                type="button"
                onClick={() => void buyPass()}
                disabled={buying}
                className="ml-2 font-medium underline disabled:opacity-60"
              >
                {buying
                  ? en
                    ? "Unlocking…"
                    : "开通中…"
                  : en
                    ? `Unlock today · ${quota.dayPoints} points`
                    : `开通今日畅聊 · ${quota.dayPoints} 积分`}
              </button>
            )}
            {errCode === "insufficient_points" && (
              <a href={p("/wallet/", locale)} className="ml-2 font-medium underline">
                {en ? "Top up points" : "去充值积分"}
              </a>
            )}
          </div>
        )}

        <div className="flex items-end gap-2">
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
                ? "Ask about the site, or paste your copy…"
                : "问站内问题，或把文案贴进来…"
            }
            className="max-h-[150px] min-h-[46px] w-full resize-none rounded-[11px] border border-border bg-secondary/40 px-3 py-2.5 text-[13.5px] leading-6 outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => {
                stopRef.current = true;
                setBusy(false);
              }}
              className="btn btn-outline !h-10 shrink-0 gap-1 px-3 text-[12.5px]"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              {en ? "Stop" : "停止"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void send()}
              disabled={!draft.trim()}
              className="btn btn-accent !h-11 !w-11 shrink-0 disabled:opacity-40"
              aria-label={en ? "Send" : "发送"}
            >
              <ArrowUp className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
            </button>
          )}
        </div>

        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-5 text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Coins className="h-3 w-3" aria-hidden="true" />
            {quota.pass
              ? en
                ? `Unlimited today · ${passLeft} messages left`
                : `今日畅聊已开通 · 今天还可发 ${passLeft} 条`
              : quota.freeLeft > 0
                ? en
                  ? `${quota.freeLeft} free left today · then ${quota.dayPoints} points for unlimited today`
                  : `今天还剩 ${quota.freeLeft} 条免费 · 之后 ${quota.dayPoints} 积分全天不限次`
                : en
                  ? "Free messages used up for today"
                  : "今天的免费条数用完了"}
          </span>
          {outOfFree && (
            <button
              type="button"
              onClick={() => void buyPass()}
              disabled={buying}
              className="btn btn-accent !h-7 gap-1 px-2.5 text-[11px] disabled:opacity-50"
            >
              {buying ? <Loader2 className="h-3 w-3 animate-spin" /> : <Coins className="h-3 w-3" />}
              {en ? `Unlock today · ${quota.dayPoints} pts` : `开通今日畅聊 · ${quota.dayPoints} 积分`}
            </button>
          )}
          <span className="text-muted-foreground/70">
            {en ? "It cannot publish or edit anything for you." : "它不能替你发布或修改任何内容。"}
          </span>
        </p>
      </div>
    </div>
  );
}

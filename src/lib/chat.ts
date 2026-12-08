/**
 * 站内对话（浏览器侧）
 *
 * 后端 POST /ai/chat 走 SSE：逐段回 `{delta}`，收尾回 `{done}`（带额度与扣费），
 * 出错回 `{error}`。这里只负责把流读成字符串，界面怎么画归 ChatBot。
 *
 * 与 /ai/site-brief 的分工：
 *   - 分析是「一次任务」，结果要存库、可回看；
 *   - 对话是「多轮聊天」，只读不写，消息本身不上服务端存储（留在浏览器本地），
 *     服务端只记每天用了几条（`chat:quota:<sid>:<day>`）。
 */

import { request, NET_ERROR } from "@/lib/net";
import { base } from "@/lib/api-base";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatProduct {
  slug: string;
  name: string;
  hidden: boolean;
}

export interface ChatQuota {
  signedIn: boolean;
  freeLimit: number;
  freeLeft: number;
  /** 免费额度用完后开通「今日畅聊」的积分（默认 100） */
  dayPoints: number;
  /** 今天是否已开通畅聊（当天不再按条计费） */
  pass: boolean;
  /** 畅聊当天已发条数 */
  passUsed: number;
  /** 畅聊当天条数上限（防滥用） */
  passMax: number;
  balance: number;
  products: ChatProduct[];
}

export interface StreamResult {
  ok: boolean;
  error?: string;
  /** 后端给的业务码：login_required / need_pass / insufficient_points / pass_limit / site_limit */
  code?: string;
  freeLeft?: number;
  dayPoints?: number;
  pass?: boolean;
  passUsed?: number;
  passMax?: number;
  balance?: number | null;
}

export interface PassResult {
  ok: boolean;
  error?: string;
  code?: string;
  already?: boolean;
  passUsed?: number;
  passMax?: number;
  balance?: number;
}

/** 额度 + 我的产品清单（产品清单给「选一条产品来聊」用，省一次 /my-products） */
export async function fetchChatQuota(): Promise<ChatQuota | null> {
  try {
    const res = await request(`${base()}/ai/chat/quota`, {}, { retries: 1, timeoutMs: 12000 });
    const data = (await res.json().catch(() => null)) as
      | (Partial<ChatQuota> & { ok?: boolean; error?: string })
      | null;
    if (!res.ok || !data || !data.ok) return null;
    return {
      signedIn: !!data.signedIn,
      freeLimit: Number(data.freeLimit) || 0,
      freeLeft: Number(data.freeLeft) || 0,
      dayPoints: Number(data.dayPoints) || 0,
      pass: !!data.pass,
      passUsed: Number(data.passUsed) || 0,
      passMax: Number(data.passMax) || 0,
      balance: Number(data.balance) || 0,
      products: Array.isArray(data.products) ? data.products : [],
    };
  } catch {
    return null;
  }
}

/**
 * 开通「今日畅聊」：100 积分，当天不再按条计费。
 *
 * 不自动扣——100 积分必须用户自己点。后端按天存键，次日零点自然失效；
 * 重复调用是幂等的（已开通会返回 already，不再扣分）。
 */
export async function buyChatPass(): Promise<PassResult> {
  try {
    const res = await request(`${base()}/ai/chat/pass`, { method: "POST" }, { retries: 0, timeoutMs: 15000 });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || data.ok !== true) {
      return {
        ok: false,
        error: typeof data.error === "string" ? data.error : `开通失败（${res.status}）`,
        code: typeof data.code === "string" ? data.code : undefined,
      };
    }
    return {
      ok: true,
      already: data.already === true,
      passUsed: typeof data.passUsed === "number" ? data.passUsed : undefined,
      passMax: typeof data.passMax === "number" ? data.passMax : undefined,
      balance: typeof data.balance === "number" ? data.balance : undefined,
    };
  } catch {
    return { ok: false, error: NET_ERROR };
  }
}

/**
 * 发一条消息并读流。
 *
 * onDelta 每收到一段就调一次；返回值里带最终额度，界面据此更新「还剩几条」。
 * 中断：调用方拿 reader 不方便，所以只提供「不再追加」——服务端侧会因为断流停掉模型。
 */
export async function streamChat(opts: {
  messages: ChatTurn[];
  focus?: string;
  locale: "zh" | "en";
  onDelta: (delta: string) => void;
  /** 中止信号：用户点「停止」时置 true，之后收到的段全部丢弃 */
  aborted?: () => boolean;
}): Promise<StreamResult> {
  let res: Response;
  try {
    res = await request(
      `${base()}/ai/chat`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
          messages: opts.messages,
          focus: opts.focus || "",
          locale: opts.locale,
        }),
      },
      /* 只等响应头：跨境首字节通常 1-3 秒，给 30 秒足够；正文走流不受这个超时影响 */
      { retries: 0, timeoutMs: 30000 },
    );
  } catch {
    return { ok: false, error: NET_ERROR };
  }

  const type = res.headers.get("content-type") || "";
  if (!type.includes("text/event-stream")) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      ok: false,
      error: typeof data.error === "string" ? data.error : `请求失败（${res.status}）`,
      code: typeof data.code === "string" ? data.code : undefined,
      freeLeft: typeof data.freeLeft === "number" ? data.freeLeft : undefined,
      dayPoints: typeof data.dayPoints === "number" ? data.dayPoints : undefined,
      pass: typeof data.pass === "boolean" ? data.pass : undefined,
      passUsed: typeof data.passUsed === "number" ? data.passUsed : undefined,
      passMax: typeof data.passMax === "number" ? data.passMax : undefined,
      balance: typeof data.balance === "number" ? data.balance : null,
    };
  }

  const reader = res.body?.getReader();
  if (!reader) return { ok: false, error: NET_ERROR };

  const decoder = new TextDecoder();
  let buffer = "";
  let result: StreamResult = { ok: true };
  let sawContent = false;
  let streamError = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let nl: number;
      while ((nl = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;

        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          continue;
        }

        if (typeof evt.delta === "string" && evt.delta) {
          sawContent = true;
          if (!opts.aborted || !opts.aborted()) opts.onDelta(evt.delta);
        }
        if (typeof evt.error === "string" && evt.error) streamError = evt.error;
        if (evt.done) {
          result = {
            ok: !streamError || sawContent,
            error: streamError || undefined,
            freeLeft: typeof evt.freeLeft === "number" ? evt.freeLeft : undefined,
            dayPoints: typeof evt.dayPoints === "number" ? evt.dayPoints : undefined,
            pass: typeof evt.pass === "boolean" ? evt.pass : undefined,
            passUsed: typeof evt.passUsed === "number" ? evt.passUsed : undefined,
            passMax: typeof evt.passMax === "number" ? evt.passMax : undefined,
            balance: typeof evt.balance === "number" ? evt.balance : null,
          };
        }
      }
    }
  } catch {
    /* 读流中断（断网 / 用户停止）：保留已经收到的内容 */
    try {
      await reader.cancel();
    } catch {
      /* 已经关了，忽略 */
    }
    return sawContent
      ? { ok: true, error: streamError || undefined, ...result }
      : { ok: false, error: NET_ERROR };
  }

  if (!sawContent && streamError) return { ok: false, error: streamError, ...result };
  return result;
}

/**
 * 站内对话（浏览器侧）
 *
 * 后端 POST /ai/chat 走 SSE：逐段回 `{delta}`，收尾回 `{done}`（带额度与扣费），
 * 出错回 `{error}`。这里只负责把流读成字符串，界面怎么画归 ChatBot。
 *
 * 与 /ai/site-brief 的分工：
 *   - 分析是「一次任务」，结果要存库、可回看；
 *   - 对话是「多轮聊天」，消息本身不上服务端存储（留在浏览器本地），
 *     服务端只记每天用了几条（`chat:quota:<sid>:<day>`）；
 *   - 助理可以输出待确认动作，用户点确认后才调用 /publish、/events、/bounties/create。
 */

import { request, NET_ERROR } from "@/lib/net";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";
import { base } from "@/lib/api-base";
import { EVENT_CATEGORIES, EVENT_PLANS } from "@/lib/events";
import { productCategories } from "@/data/product-categories";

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
  /** 免费额度用完后每条多少积分（默认 10） */
  price: number;
  balance: number;
  /** AI 对话 10 次卡剩余次数（付费前先用它） */
  ai10Left?: number;
  products: ChatProduct[];
}

export interface StreamResult {
  ok: boolean;
  error?: string;
  /** 后端给的业务码：login_required / insufficient_points / site_limit */
  code?: string;
  freeLeft?: number;
  price?: number;
  charged?: number;
  balance?: number | null;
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
      price: Number(data.price) || 0,
      balance: Number(data.balance) || 0,
      ai10Left: Number((data as { ai10Left?: number }).ai10Left) || 0,
      products: Array.isArray(data.products) ? data.products : [],
    };
  } catch {
    return null;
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
  locale: Locale;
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
      price: typeof data.price === "number" ? data.price : undefined,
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
            price: typeof evt.price === "number" ? evt.price : undefined,
            charged: typeof evt.charged === "number" ? evt.charged : undefined,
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
      ? { ...result, ok: true, error: streamError || undefined }
      : { ok: false, error: NET_ERROR };
  }

  if (!sawContent && streamError) return { ...result, ok: false, error: streamError };
  return result;
}

/* ---------------- 助理可执行动作（模型输出 → 用户确认 → 调现有接口） ----------------
   模型只在回答末尾输出一个 <solhub_action>{...}</solhub_action> 块；
   这里负责把它从正文里拆出来、校验字段，并渲染成确认卡片。
   真正的提交必须等用户点确认，复用 /publish、/events、/bounties/create，
   校验、限流、积分扣费与网页端完全同一条路径。 */

export type AssistantAction =
  | {
      type: "submit_product";
      data: {
        name: string;
        websiteUrl: string;
        shortDescription: string;
        description: string;
        category: string;
        tags: string[];
      };
    }
  | {
      type: "create_event";
      data: {
        title: string;
        summary: string;
        description: string;
        category: string;
        durationDays: 7 | 15 | 30 | 60;
        tags: string[];
        audience: string;
        submit: boolean;
        location: string;
        contactEmail: string;
      };
    }
  | {
      type: "create_bounty";
      data: {
        title: string;
        desc: string;
        unit: number;
        slots: number;
        productSlug: string;
      };
    };

const ACTION_OPEN = "<solhub_action>";
const ACTION_RE = /<solhub_action>([\s\S]*?)<\/solhub_action>/i;
const BOUNTY_UNITS = [100, 200, 400];

function asText(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function asTags(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((t) => (typeof t === "string" ? t.trim() : ""))
    .filter(Boolean)
    .slice(0, max);
}

function normalizeAssistantAction(jsonText: string): AssistantAction | null {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { type?: unknown; data?: unknown };
  const d = (obj.data && typeof obj.data === "object" ? obj.data : {}) as Record<string, unknown>;

  if (obj.type === "submit_product") {
    const name = asText(d.name, 80);
    const websiteUrl = asText(d.websiteUrl, 400);
    if (!name || !/^https?:\/\//i.test(websiteUrl)) return null;
    const cat = asText(d.category, 40);
    const category = productCategories.some((c) => c.slug === cat) ? cat : "other";
    return {
      type: "submit_product",
      data: {
        name,
        websiteUrl,
        shortDescription: asText(d.shortDescription, 200),
        description: asText(d.description, 2000),
        category,
        tags: asTags(d.tags, 8),
      },
    };
  }

  if (obj.type === "create_event") {
    const title = asText(d.title, 80);
    if (title.length < 4) return null;
    const daysRaw = Number(d.durationDays);
    const durationDays = (EVENT_PLANS.some((p) => p.days === daysRaw) ? daysRaw : 7) as 7 | 15 | 30 | 60;
    const cat = asText(d.category, 20);
    const category = EVENT_CATEGORIES.some((c) => c.key === cat) ? cat : "other";
    return {
      type: "create_event",
      data: {
        title,
        summary: asText(d.summary, 120),
        description: asText(d.description, 8000),
        category,
        durationDays,
        tags: asTags(d.tags, 6),
        audience: asText(d.audience, 120),
        submit: d.submit !== false,
        location: asText(d.location, 120),
        contactEmail: asText(d.contactEmail, 160),
      },
    };
  }

  if (obj.type === "create_bounty") {
    const title = asText(d.title, 60);
    const desc = asText(d.desc, 500);
    if (title.length < 4 || desc.length < 10) return null;
    const unitRaw = Number(d.unit);
    const unit = BOUNTY_UNITS.includes(unitRaw) ? unitRaw : 100;
    const slotsRaw = Math.floor(Number(d.slots));
    const slots = slotsRaw >= 1 && slotsRaw <= 5 ? slotsRaw : 1;
    return {
      type: "create_bounty",
      data: { title, desc, unit, slots, productSlug: asText(d.productSlug, 80) },
    };
  }

  return null;
}

/**
 * 把助手消息拆成「正文 + 待确认动作」。
 * 流式输出时动作块还没闭合：正文先截到开标签之前，避免把 JSON 显示给用户。
 */
export function splitAssistantAction(raw: string): { text: string; action: AssistantAction | null } {
  const src = String(raw || "");
  const m = ACTION_RE.exec(src);
  if (m) {
    const text = (src.slice(0, m.index) + src.slice(m.index + m[0].length)).trim();
    return { text, action: normalizeAssistantAction(m[1]) };
  }
  const open = src.indexOf(ACTION_OPEN);
  if (open >= 0) return { text: src.slice(0, open).trimEnd(), action: null };
  /* 末尾可能是刚吐出的半个开标签：「<solhub_act」 */
  const tail = src.match(/<[A-Za-z_]*$/);
  if (tail && ACTION_OPEN.startsWith(tail[0].toLowerCase())) {
    return { text: src.slice(0, -tail[0].length).trimEnd(), action: null };
  }
  return { text: src, action: null };
}

export interface ActionRunResult {
  ok: boolean;
  error?: string;
  code?: string;
  need?: number;
  balance?: number;
  slug?: string;
  id?: string;
  status?: string;
  price?: number;
  charged?: number;
  usedCard?: boolean;
}

/** 用户点确认后真正执行；所有校验与积分扣费都在服务端做 */
export async function executeAssistantAction(
  action: AssistantAction,
  locale: Locale = "zh",
): Promise<ActionRunResult> {
  const en = usesEnglishCopy(locale);
  let path = "";
  let payload: Record<string, unknown> = {};
  if (action.type === "submit_product") {
    path = "/publish";
    payload = { ...action.data };
  } else if (action.type === "create_event") {
    path = "/events";
    payload = {
      title: action.data.title,
      summary: action.data.summary,
      description: action.data.description,
      cover: "",
      category: action.data.category,
      tags: action.data.tags,
      durationDays: action.data.durationDays,
      audience: action.data.audience,
      eligibility: { requireEmailVerified: true, requireProduct: false, customText: "" },
      capacity: 0,
      registrationMode: "open",
      formFields: [],
      location: action.data.location,
      contactEmail: action.data.contactEmail,
      submit: action.data.submit,
    };
  } else {
    path = "/bounties/create";
    payload = {
      title: action.data.title,
      desc: action.data.desc,
      unit: action.data.unit,
      slots: action.data.slots,
      ...(action.data.productSlug ? { productSlug: action.data.productSlug } : {}),
    };
  }

  try {
    const res = await request(
      `${base()}${path}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      { retries: 0, timeoutMs: 30000 },
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok || data.ok === false) {
      return {
        ok: false,
        error: typeof data.error === "string" ? data.error : en ? `Request failed (${res.status})` : `请求失败（${res.status}）`,
        code: typeof data.code === "string" ? data.code : undefined,
        need: typeof data.need === "number" ? data.need : undefined,
        balance: typeof data.balance === "number" ? data.balance : undefined,
      };
    }
    if (action.type === "submit_product") {
      return {
        ok: true,
        slug: String(data.product?.slug || ""),
        charged: Number(data.charged) || 0,
        balance: typeof data.balanceAfter === "number" ? data.balanceAfter : undefined,
        usedCard: !!data.usedCard,
      };
    }
    if (action.type === "create_event") {
      return {
        ok: true,
        slug: String(data.slug || ""),
        id: String(data.id || ""),
        status: String(data.status || ""),
        price: Number(data.price) || 0,
        charged: typeof data.paid === "number" ? data.paid : undefined,
        balance: typeof data.balance === "number" ? data.balance : undefined,
      };
    }
    return {
      ok: true,
      id: String(data.bounty?.id || ""),
      balance: typeof data.balance === "number" ? data.balance : undefined,
      usedCard: !!data.usedCard,
    };
  } catch {
    return { ok: false, error: NET_ERROR };
  }
}

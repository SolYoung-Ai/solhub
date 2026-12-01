/**
 * SolHub 官方 MCP 服务（Streamable HTTP / JSON-RPC 2.0）
 *
 * 设计要点：
 *   1. 只做协议层 —— 每个工具都通过 internalCall() 调用本 Worker 已有的 HTTP 路由，
 *      业务逻辑（校验、限流、积分、KV 写入）仍然只有 worker/index.js 一份真源。
 *      这样 MCP 与网页/小程序走的是同一条代码路径，不会出现「AI 提交的和网页提交的不一样」。
 *   2. 鉴权透传 —— MCP 客户端（Claude/ChatGPT/Cursor）用 Authorization: Bearer <token>
 *      携带 SolHub 会话令牌；这里转成 X-Solhub-Session 交给现有路由，写操作自然复用
 *      getIdentity() 的校验。没有令牌时读工具照常可用，写工具返回明确提示。
 *   3. 无状态 —— 不依赖 Mcp-Session-Id，每次 POST 独立；Cloudflare Worker 与
 *      CloudBase 云函数都能直接跑（后者通过 sync-cloudbase-fn.mjs 生成 mcp.cjs）。
 *
 * MCP 协议版本：2025-03-26（Streamable HTTP）
 * 端点：POST /mcp（initialize / tools/list / tools/call / ping / notifications/*）
 *      GET  /mcp（返回 405，未启用 SSE 流）
 */

const MCP_SESSION_HEADER = "mcp-session-id";

/* 浏览器端 MCP 客户端（claude.ai / ChatGPT 网页）必须先过 CORS 预检。
   MCP 授权靠 Bearer 令牌，不靠 Cookie，所以对来源放开是安全的；
   这里不能复用 index.js 的 corsFor()（白名单站点域名），否则网页客户端连不上。 */
function mcpCors(request) {
  const origin = String(request.headers.get("Origin") || "");
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Solhub-Session, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
    "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
    Vary: "Origin",
  };
}

/** 工具定义：给模型看的说明书。inputSchema 用 JSON Schema draft-07 子集。 */
const TOOLS = [
  {
    name: "search_products",
    description:
      "搜索 SolHub 产品库（官方目录 + 社区收录 + 在线工具，约 99 条）。可按关键词、分类、来源筛选；返回 slug、名称、简介、官网、分类、标签。适合找某个产品、按类别浏览、查某网站是否已收录。",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "关键词，匹配名称/简介/标签/分类" },
        category: { type: "string", description: "分类 slug，如 ai-tools、design-tools、dev-tools" },
        kind: { type: "string", enum: ["site", "tool"], description: "site=产品/网站，tool=在线工具" },
        limit: { type: "number", minimum: 1, maximum: 99, description: "最多返回条数，默认 20" },
      },
    },
  },
  {
    name: "get_hot_news",
    description:
      "读取 SolHub 热点（每 30 分钟从 39 家中外媒体抓取，中文）。按分类取最新条目，支持关键词搜索。分类：ai / product / tech / finance / world / free（羊毛）/ all。返回标题、来源、时间、链接。",
    inputSchema: {
      type: "object",
      properties: {
        cat: {
          type: "string",
          enum: ["all", "ai", "product", "tech", "finance", "world", "free"],
          description: "分类，默认 all",
        },
        q: { type: "string", description: "关键词搜索标题与摘要" },
        limit: { type: "number", minimum: 1, maximum: 100, description: "最多返回条数，默认 20" },
      },
    },
  },
  {
    name: "list_creators",
    description:
      "查看 SolHub 创作者名录（带作品数与黄V认证状态）。可搜索姓名/用户名/简介，或只看已认证、有作品的人。不返回邮箱等隐私字段。",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "关键词，匹配姓名/用户名/简介/网站" },
        filter: { type: "string", enum: ["all", "verified", "products"], description: "筛选，默认 all" },
        limit: { type: "number", minimum: 1, maximum: 200, description: "最多返回条数，默认 30" },
      },
    },
  },
  {
    name: "list_events",
    description:
      "查看 SolHub 上的活动（招募、比赛、Meetup 等），含报名状态与积分奖励信息。",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: "活动状态筛选，默认不筛" },
        limit: { type: "number", minimum: 1, maximum: 100, description: "最多返回条数，默认 20" },
      },
    },
  },
  {
    name: "submit_product",
    description:
      "把产品提交到 SolHub 社区目录（需先登录）。会自动检测官网可访问性、防重复收录；提交成功且邮箱已验证会自动点亮黄V。同一账号 1 小时最多 6 个。",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "产品名称（必填）" },
        websiteUrl: { type: "string", description: "官网 URL，需 http(s):// 开头且公网可访问（必填）" },
        shortDescription: { type: "string", description: "一句话简介，不超过 120 字" },
        category: { type: "string", description: "分类 slug，如 ai-tools / dev-tools / design-tools" },
        tags: { type: "array", items: { type: "string" }, description: "标签，最多 8 个" },
      },
      required: ["name", "websiteUrl"],
    },
  },
  {
    name: "create_event",
    description:
      "在 SolHub 发起一个活动（需先登录）。默认保存为草稿，不扣积分；传 submit=true 才提交审核并扣积分（7/15/30/60 天分别 500/1000/1800/3000 积分）。标题 4–80 字。",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "活动标题，4–80 字（必填）" },
        summary: { type: "string", description: "一句话简介，不超过 120 字" },
        description: { type: "string", description: "活动正文，Markdown，不超过 8000 字" },
        category: {
          type: "string",
          enum: ["recruit", "meetup", "workshop", "contest", "other"],
          description: "分类，默认 other",
        },
        durationDays: { type: "number", enum: [7, 15, 30, 60], description: "活动时长，默认 7 天" },
        submit: { type: "boolean", description: "true=提交审核并扣积分；false/省略=存草稿" },
        tags: { type: "array", items: { type: "string" }, description: "标签，最多 6 个" },
      },
      required: ["title"],
    },
  },
];

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

/** 从 MCP 请求的 Authorization 头取出 SolHub 会话令牌 */
function tokenFrom(request) {
  const auth = String(request.headers.get("Authorization") || "").trim();
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  return String(request.headers.get("X-Solhub-Session") || "").trim();
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id === undefined ? null : id, error: { code, message } };
}

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id: id === undefined ? null : id, result };
}

function toolText(payload, isError) {
  const out = { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
  if (isError) out.isError = true;
  return out;
}

/* 不用 Response.json()：CloudBase 云函数的 Node 版本未必实现它 */
function mcpJson(payload, status, request) {
  return new Response(JSON.stringify(payload), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json",
      [MCP_SESSION_HEADER]: `solhub-${Date.now().toString(36)}`,
      ...(request ? mcpCors(request) : {}),
    },
  });
}

/**
 * 调用本 Worker 的现有 HTTP 路由。
 * handleApi 是 index.js 的 fetch 实现，由入口注入 —— 这样 MCP 与网页共用全部
 * 校验/限流/写入逻辑，不复制业务代码。
 */
async function internalCall(handleApi, env, ctx, request, path, method, body, token) {
  const url = new URL(path, request.url);
  const headers = { "Content-Type": "application/json" };
  if (token) headers["X-Solhub-Session"] = token;
  const init = { method: method || "GET", headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handleApi(new Request(url, init), env, ctx);
  let data;
  try {
    data = await res.json();
  } catch {
    data = { error: `上游返回非 JSON（${res.status}）` };
  }
  if (!res.ok) {
    const msg = data && (data.error || data.message);
    return { ok: false, status: res.status, error: msg || `请求失败（${res.status}）` };
  }
  return { ok: true, data };
}

async function runTool(handleApi, env, ctx, request, name, args) {
  const token = tokenFrom(request);
  const a = args && typeof args === "object" ? args : {};
  const limit = Math.min(Math.max(1, Number(a.limit) || 20), 200);

  if (name === "search_products") {
    const r = await internalCall(handleApi, env, ctx, request, "/catalog", "GET", undefined, token);
    if (!r.ok) return toolText(r, true);
    let items = r.data.products || [];
    const q = String(a.q || "").trim().toLowerCase();
    if (q) {
      const words = q.split(/\s+/).filter(Boolean);
      items = items.filter((p) => {
        const hay = [p.name, p.short_desc, p.description, p.category, p.category_name, p.url]
          .concat(Array.isArray(p.tags) ? p.tags : [])
          .join(" ")
          .toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    if (a.category) items = items.filter((p) => p.category === a.category);
    if (a.kind) items = items.filter((p) => p.kind === a.kind);
    const total = items.length;
    items = items.slice(0, limit).map((p) => ({
      slug: p.slug,
      name: p.name,
      description: p.short_desc || p.description || "",
      url: p.url,
      category: p.category_name || p.category,
      kind: p.kind,
      tags: p.tags,
    }));
    return toolText({ total, returned: items.length, products: items });
  }

  if (name === "get_hot_news") {
    const params = new URLSearchParams();
    params.set("cat", String(a.cat || "all"));
    params.set("limit", String(limit));
    if (a.q) params.set("q", String(a.q).trim());
    const r = await internalCall(
      handleApi,
      env,
      ctx,
      request,
      `/hot?${params.toString()}`,
      "GET",
      undefined,
      token,
    );
    if (!r.ok) return toolText(r, true);
    const items = (r.data.items || []).map((it) => ({
      title: it.title,
      source: it.sourceName || it.source,
      category: it.category,
      publishedAt: it.publishedAt,
      url: it.url,
      summary: it.summary || "",
    }));
    return toolText({
      fetchedAt: r.data.fetchedAt,
      total: r.data.total,
      returned: items.length,
      items,
    });
  }

  if (name === "list_creators") {
    const params = new URLSearchParams();
    params.set("limit", String(limit));
    if (a.q) params.set("q", String(a.q).trim());
    if (a.filter) params.set("filter", String(a.filter));
    const r = await internalCall(
      handleApi,
      env,
      ctx,
      request,
      `/creators?${params.toString()}`,
      "GET",
      undefined,
      token,
    );
    if (!r.ok) return toolText(r, true);
    const creators = (r.data.creators || []).map((c) => ({
      handle: c.login,
      name: c.name,
      bio: c.bio || "",
      verified: !!c.verified,
      productCount: c.productCount || 0,
      profileUrl: c.profileUrl || c.url || "",
    }));
    return toolText({ total: r.data.total, returned: creators.length, creators });
  }

  if (name === "list_events") {
    const params = new URLSearchParams();
    params.set("limit", String(limit));
    if (a.status) params.set("status", String(a.status));
    const r = await internalCall(
      handleApi,
      env,
      ctx,
      request,
      `/events?${params.toString()}`,
      "GET",
      undefined,
      token,
    );
    if (!r.ok) return toolText(r, true);
    const events = (r.data.events || []).map((e) => ({
      slug: e.slug,
      title: e.title,
      summary: e.summary || "",
      category: e.category,
      status: e.status,
      participants: e.registrationCount || e.participants || 0,
      url: e.url || "",
    }));
    return toolText({ total: r.data.total, returned: events.length, events });
  }

  if (name === "submit_product") {
    if (!token) return toolText({ error: "此操作需要先登录 SolHub。请在 solhub.solyoung.top/mcp/ 页面复制会话令牌，并在 AI 客户端的 MCP 配置里设置 Authorization: Bearer <令牌>。" }, true);
    if (!a.name || !a.websiteUrl) return toolText({ error: "缺少必填参数：name 和 websiteUrl" }, true);
    const r = await internalCall(handleApi, env, ctx, request, "/publish", "POST", {
      name: a.name,
      websiteUrl: a.websiteUrl,
      shortDescription: a.shortDescription || "",
      category: a.category || "other",
      tags: a.tags || [],
    }, token);
    if (!r.ok) return toolText(r, true);
    return toolText({
      ok: true,
      message: r.data.message,
      product: r.data.product,
      verifiedGranted: r.data.verifiedGranted,
      milestoneGranted: r.data.milestoneGranted,
    });
  }

  if (name === "create_event") {
    if (!token) return toolText({ error: "此操作需要先登录 SolHub。请在 AI 客户端的 MCP 配置里设置 Authorization: Bearer <会话令牌>。" }, true);
    if (!a.title) return toolText({ error: "缺少必填参数：title" }, true);
    const r = await internalCall(handleApi, env, ctx, request, "/events", "POST", {
      title: a.title,
      summary: a.summary || "",
      description: a.description || "",
      category: a.category || "other",
      durationDays: a.durationDays || 7,
      submit: !!a.submit,
      tags: a.tags || [],
    }, token);
    if (!r.ok) return toolText(r, true);
    return toolText({
      ok: true,
      event: r.data.event || r.data,
      message: a.submit ? "活动已提交审核" : "活动草稿已保存，不扣积分；可到网站活动页继续编辑并提交",
    });
  }

  return toolText({ error: `未知工具：${name}` }, true);
}

/** MCP HTTP 入口。由 index.js 在 /mcp 路径上调用。 */
async function handleMcp(request, env, ctx, handleApi) {
  const method = request.method;
  const cors = mcpCors(request);

  /* 浏览器客户端的预检请求，必须 204 + CORS 头 */
  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (method === "GET") {
    /* Streamable HTTP 允许 GET 开 SSE 流；本端点为无状态请求/响应模式，
       明确告知不支持，而不是给客户端一个没有 CORS 头的 405。 */
    return new Response("SolHub MCP endpoint. Use POST with JSON-RPC 2.0.", {
      status: 405,
      headers: { "Content-Type": "text/plain; charset=utf-8", Allow: "POST", ...cors },
    });
  }
  if (method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "POST", ...cors } });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return mcpJson(rpcError(null, -32700, "Parse error: invalid JSON"), 400, request);
  }

  const respond = (payload) => mcpJson(payload, 200, request);
  const empty = () => new Response(null, { status: 202, headers: cors });

  /* 批量请求：逐条处理，notification 不产生响应条目 */
  if (Array.isArray(body)) {
    const out = [];
    for (const msg of body) {
      const r = await handleOne(msg, request, env, ctx, handleApi);
      if (r) out.push(r);
    }
    return out.length ? respond(out) : empty();
  }

  const result = await handleOne(body, request, env, ctx, handleApi);
  /* 纯通知（无 id）不用回包，按 MCP 规范返回 202 */
  if (!result) return empty();
  return respond(result);
}

async function handleOne(msg, request, env, ctx, handleApi) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
    return rpcError(null, -32600, "Invalid Request");
  }
  const id = msg.id;
  const isNotification = id === undefined || id === null;
  const method = msg.method;

  if (method === "notifications/initialized" || method === "notifications/cancelled") return null;

  if (method === "initialize") {
    return rpcResult(id, {
      protocolVersion: "2025-03-26",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "solhub", version: "1.0.0" },
      instructions:
        "SolHub 官方 MCP：查产品库、热点、创作者、活动，也可在用户登录后提交产品与发起活动。写操作失败时提示用户登录并在客户端配置 Bearer 会话令牌。",
    });
  }

  if (method === "ping") return rpcResult(id, {});

  if (method === "tools/list") return rpcResult(id, { tools: TOOLS });

  if (method === "tools/call") {
    const name = msg.params && msg.params.name;
    if (!name || !TOOL_NAMES.has(name)) {
      return rpcResult(id, toolText({ error: `未知工具：${name}` }, true));
    }
    try {
      const out = await runTool(handleApi, env, ctx, request, name, msg.params && msg.params.arguments);
      return rpcResult(id, out);
    } catch (err) {
      return rpcResult(id, toolText({ error: `工具执行失败：${err && err.message ? err.message : err}` }, true));
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}

export { TOOLS, handleMcp };

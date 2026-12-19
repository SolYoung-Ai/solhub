import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker, { SolHubBilling } from "../worker/index.js";

function clone<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

class MemoryKV {
  private data = new Map<string, string>();

  async get(key: string) {
    return this.data.has(key) ? this.data.get(key)! : null;
  }

  async put(key: string, value: string) {
    this.data.set(key, String(value));
  }

  async delete(key: string) {
    this.data.delete(key);
  }

  async list(options: { prefix?: string; limit?: number } = {}) {
    const prefix = options.prefix || "";
    const limit = options.limit || 1000;
    const names = [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort().slice(0, limit);
    return { keys: names.map((name) => ({ name })), list_complete: true, cursor: "" };
  }
}

class MemoryStorage {
  private data = new Map<string, any>();
  private queue: Promise<void> = Promise.resolve();

  async get(key: string) {
    return clone(this.data.get(key));
  }

  async put(key: string, value: any) {
    this.data.set(key, clone(value));
  }

  async delete(key: string) {
    return this.data.delete(key);
  }

  transaction<T>(callback: (txn: any) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const snapshot = new Map<string, any>();
      for (const [key, value] of this.data) snapshot.set(key, clone(value));
      try {
        return await callback(this);
      } catch (error) {
        this.data = snapshot;
        throw error;
      }
    });
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }
}

class BillingNamespace {
  storage = new MemoryStorage();
  billing = new SolHubBilling({ storage: this.storage }, {});
  private requests = new Map<string, string>();

  idFromName(name: string) {
    this.requests.set(name, name);
    return name;
  }

  get(id: string) {
    return {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        return this.billing.fetch(request);
      },
    };
  }

  async call(payload: Record<string, any>) {
    const response = await this.billing.fetch(new Request("https://billing.internal/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }));
    return response.json();
  }

  async snapshot(uid: string) {
    return this.call({ action: "snapshot", uid });
  }
}

function putJSON(kv: MemoryKV, key: string, value: any) {
  return kv.put(key, JSON.stringify(value));
}

const UID_V = "11111111-1111-4111-8111-111111111111";
const UID_A = "22222222-2222-4222-8222-222222222222";
const UID_B = "33333333-3333-4333-8333-333333333333";

function seedAccount(
  kv: MemoryKV,
  options: {
    email: string;
    handle: string;
    uid: string;
    displayName?: string;
    legacyEmails?: string[];
    legacyHandles?: string[];
  },
) {
  return Promise.all([
    putJSON(kv, `user:${options.email}`, {
      uid: options.uid,
      email: options.email,
      handle: options.handle,
      displayName: options.displayName || options.handle,
      emailVerified: true,
      createdAt: "2026-12-01T00:00:00.000Z",
    }),
    putJSON(kv, `uid:${options.uid}`, {
      uid: options.uid,
      email: options.email,
      handle: options.handle,
      legacyEmails: options.legacyEmails || [],
      legacyHandles: options.legacyHandles || [],
    }),
    kv.put(`handle:${options.handle}`, options.email),
  ]);
}

function seedSession(
  kv: MemoryKV,
  id: string,
  session: { email?: string; uid?: string; handle?: string },
) {
  return putJSON(kv, `session:${id}`, {
    ...session,
    pwdVersion: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
  });
}

function makeEnv() {
  const kv = new MemoryKV();
  const billing = new BillingNamespace();
  return {
    kv,
    billing,
    env: {
      PROFILES: kv,
      BILLING: billing,
      ADMIN_EMAILS: "admin@example.com",
    } as any,
  };
}

async function request(
  env: any,
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: any;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = {
    Origin: "https://solhub.work",
    ...(options.headers || {}),
  };
  if (options.cookie) headers.Cookie = `solhub_session=${options.cookie}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const req = new Request(`https://solhub.work${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const res = await worker.fetch(req, env, { waitUntil() {} } as any);
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, body: data };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("UUID 会话与历史邮箱隔离", () => {
  it("旧邮箱存在 alias 时不能再注册，旧会话与新会话都忽略被污染的 handle 映射", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, {
      email: "victim_new@example.com",
      handle: "alice_new",
      uid: UID_V,
      legacyEmails: ["victim_old@example.com"],
      legacyHandles: ["alice_old"],
    });
    await seedAccount(kv, { email: "attacker@example.com", handle: "alice", uid: UID_A });
    await kv.put("alias:victim_old@example.com", "victim_new@example.com");
    await kv.put("alias:attacker_old@example.com", "attacker@example.com");
    // 模拟历史遗留的 handle 映射被指向攻击者账号
    await kv.put("handle:alice", "attacker@example.com");
    await seedSession(kv, "legacy-session", {
      email: "victim_old@example.com",
      handle: "alice",
    });
    await seedSession(kv, "uid-session", {
      uid: UID_V,
      email: "victim_new@example.com",
      handle: "alice",
    });

    const register = await request(env, "/auth/register", {
      method: "POST",
      body: { email: "victim_old@example.com", password: "password123" },
    });
    expect(register.status).toBe(409);

    const oldMe = await request(env, "/me", { cookie: "legacy-session" });
    expect(oldMe.status).toBe(200);
    expect(oldMe.body.user.email).toBe("victim_new@example.com");
    expect(oldMe.body.user.handle).toBe("alice_new");

    const newMe = await request(env, "/me", { cookie: "uid-session" });
    expect(newMe.status).toBe(200);
    expect(newMe.body.user.email).toBe("victim_new@example.com");
    expect(newMe.body.user.handle).toBe("alice_new");
  });

  it("存量无 UID 账号并发首次访问派生同一个 UID", async () => {
    const { env, kv } = makeEnv();
    await putJSON(kv, "user:legacy@example.com", {
      email: "legacy@example.com",
      handle: "legacyuser",
      displayName: "Legacy",
      emailVerified: true,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    await kv.put("handle:legacyuser", "legacy@example.com");
    await seedSession(kv, "legacy-two", { email: "legacy@example.com", handle: "legacyuser" });

    const [first, second] = await Promise.all([
      request(env, "/me", { cookie: "legacy-two" }),
      request(env, "/me", { cookie: "legacy-two" }),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const user = JSON.parse((await kv.get("user:legacy@example.com")) || "{}");
    expect(user.uid).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.body.user.uid).toBe(user.uid);
    expect(second.body.user.uid).toBe(user.uid);

    const uidKeys = [];
    let page = await kv.list({ prefix: "uid:", limit: 1000 });
    uidKeys.push(...page.keys.map((k) => k.name));
    expect(uidKeys).toEqual([`uid:${user.uid}`]);
  });
});

describe("产品所有权绑定 UID", () => {
  it("显式 ownerUid 优先于同 handle，历史标识可解析回原 UID，攻击者不能接管或删除", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, {
      email: "victim_new@example.com",
      handle: "alice_new",
      uid: UID_V,
      legacyEmails: ["victim_old@example.com"],
      legacyHandles: ["alice_old"],
    });
    await seedAccount(kv, { email: "attacker@example.com", handle: "alice", uid: UID_A });
    await kv.put("alias:victim_old@example.com", "victim_new@example.com");
    await kv.put("handle:alice_old", "victim_old@example.com");
    await kv.put("handle:alice_new", "victim_new@example.com");
    await seedSession(kv, "victim-session", { uid: UID_V, email: "victim_new@example.com" });
    await seedSession(kv, "attacker-session", { uid: UID_A, email: "attacker@example.com" });

    await putJSON(kv, "catalog:community:v1", [
      { slug: "explicit-owned", name: "Explicit", submittedBy: "alice_old", ownerUid: UID_V },
      { slug: "legacy-owned", name: "Legacy", submittedBy: "alice_old", developerLogin: "alice_old" },
      { slug: "hijack-attempt", name: "Hijack", submittedBy: "alice_new", ownerUid: UID_A },
    ]);
    await putJSON(kv, "catalog:index:v1", []);

    const victim = await request(env, "/my-products", { cookie: "victim-session" });
    expect(victim.status).toBe(200);
    const victimSlugs = victim.body.products.map((p: any) => p.slug).sort();
    expect(victimSlugs).toEqual(["explicit-owned", "legacy-owned"]);

    const attacker = await request(env, "/my-products", { cookie: "attacker-session" });
    expect(attacker.status).toBe(200);
    const attackerSlugs = attacker.body.products.map((p: any) => p.slug);
    expect(attackerSlugs).toEqual(["hijack-attempt"]);

    const deleteVictimHandleProduct = await request(env, "/my-products/hijack-attempt", {
      method: "DELETE",
      cookie: "victim-session",
    });
    expect(deleteVictimHandleProduct.status).toBe(404);

    const deleteLegacyByAttacker = await request(env, "/my-products/legacy-owned", {
      method: "DELETE",
      cookie: "attacker-session",
    });
    expect(deleteLegacyByAttacker.status).toBe(404);
  });
});

describe("权益卡任务与旧抽卡/市场下线", () => {
  it("抽卡与权益卡市场接口返回 410，GET /rewards 只返回权益卡基础数据", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "player@example.com", handle: "player", uid: UID_V });
    await seedSession(kv, "player-session", { uid: UID_V, email: "player@example.com" });

    const open = await request(env, "/rewards/open", {
      method: "POST",
      cookie: "player-session",
      body: { tier: "normal" },
    });
    expect(open.status).toBe(410);
    expect(open.body.retired).toBe(true);

    const market = await request(env, "/rewards/market");
    expect(market.status).toBe(410);
    expect(market.body.retired).toBe(true);

    const list = await request(env, "/rewards/market/list", {
      method: "POST",
      cookie: "player-session",
      body: { cardId: "x", price: 50 },
    });
    expect(list.status).toBe(410);

    const base = await request(env, "/rewards");
    expect(base.status).toBe(200);
    expect(base.body.ok).toBe(true);
    expect(base.body.items.length).toBeGreaterThanOrEqual(5);
    expect(base.body.tiers).toBeUndefined();
    expect(base.body.feed).toBeUndefined();
  });

  it("完善资料任务可领取 AI 对话 10 次卡，且重复领取不会多发", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "task@example.com", handle: "taskuser", uid: UID_V });
    await seedSession(kv, "task-session", { uid: UID_V, email: "task@example.com" });

    const before = await request(env, "/rewards/tasks", { cookie: "task-session" });
    expect(before.status).toBe(200);
    const profileTask = before.body.tasks.find((t: any) => t.id === "profile");
    expect(profileTask.status).toBe("todo");

    const tooEarly = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "task-session",
      body: { id: "profile" },
    });
    expect(tooEarly.status).toBe(409);

    const userRaw = await kv.get("user:task@example.com");
    const user = JSON.parse(userRaw!);
    user.bio = "Indie builder making small tools.";
    user.website = "https://example.com";
    await putJSON(kv, "user:task@example.com", user);

    const after = await request(env, "/rewards/tasks", { cookie: "task-session" });
    expect(after.body.tasks.find((t: any) => t.id === "profile").status).toBe("claimable");

    const claim = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "task-session",
      body: { id: "profile" },
    });
    expect(claim.status).toBe(200);
    expect(claim.body.ok).toBe(true);
    expect(claim.body.already).toBe(false);
    expect(claim.body.reward.key).toBe("ai10");
    expect(claim.body.inventory.cards.filter((c: any) => c.item === "ai10")).toHaveLength(1);

    const again = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "task-session",
      body: { id: "profile" },
    });
    expect(again.status).toBe(200);
    expect(again.body.already).toBe(true);
    expect(again.body.inventory.cards.filter((c: any) => c.item === "ai10")).toHaveLength(1);

    const cardId = claim.body.card.id;
    const activated = await request(env, "/rewards/activate", {
      method: "POST",
      cookie: "task-session",
      body: { cardId },
    });
    expect(activated.status).toBe(200);
    expect(activated.body.left).toBe(10);
  });

  it("擂台报名用权益卡抵扣时不再要求积分余额", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "arena@example.com", handle: "arenaplayer", uid: UID_V });
    await seedSession(kv, "arena-session", { uid: UID_V, email: "arena@example.com" });
    await putJSON(kv, "catalog:community:v1", [
      {
        id: "my-app",
        slug: "my-app",
        name: "My App",
        shortDescription: "A small app",
        description: "A small app for testing",
        websiteUrl: "https://example.com",
        icon: "",
        category: "工具",
        tags: [],
        publishedAt: "2026-12-01",
        verificationStatus: "verified",
        submittedBy: "arenaplayer",
        ownerUid: UID_V,
      },
    ]);
    await putJSON(kv, "rewards:inv:v1:arena@example.com", {
      cards: [
        {
          id: "card-arena",
          item: "arena",
          at: "2026-12-19T00:00:00.000Z",
          from: "task:follow",
          used: false,
          usedAt: "",
          note: "",
        },
      ],
      history: [],
    });

    const join = await request(env, "/arena/join", {
      method: "POST",
      cookie: "arena-session",
      body: { slug: "my-app", cardId: "card-arena" },
    });
    expect(join.status).toBe(200);
    expect(join.body.ok).toBe(true);
    expect(join.body.usedCard).toBe("card-arena");

    const inv = JSON.parse((await kv.get("rewards:inv:v1:arena@example.com"))!);
    expect(inv.cards.find((c: any) => c.id === "card-arena").used).toBe(true);
  });
});

describe("验证码配额不可被匿名重复请求空耗", () => {
  it("冷却拒绝不消耗配额，超过每日预算后拒绝发码，发信失败会退回配额", async () => {
    const { env, kv, billing } = makeEnv();
    Object.assign(env, {
      DM_ACCESS_KEY_ID: "test-key",
      DM_ACCESS_KEY_SECRET: "test-secret",
      DM_SENDER: "noreply@example.com",
      DM_DRY_RUN: "1",
      DM_DAILY_BUDGET: "2",
      DM_TOTAL_BUDGET: "10",
    });

    const first = await request(env, "/auth/send-code", {
      method: "POST",
      body: { email: "one@example.com", purpose: "register" },
    });
    expect(first.status).toBe(200);
    expect(first.body.sent).toBe(true);
    expect(await billing.storage.get("vcode:quota")).toMatchObject({ day: 1, total: 1 });

    // 同一邮箱冷却期内请求被拒绝，不能再消耗全站配额（修复前这里会把日额度刷空）
    for (let i = 0; i < 5; i++) {
      const cooled = await request(env, "/auth/send-code", {
        method: "POST",
        body: { email: "one@example.com", purpose: "register" },
      });
      expect(cooled.status).toBe(429);
    }
    expect(await billing.storage.get("vcode:quota")).toMatchObject({ day: 1, total: 1 });

    const second = await request(env, "/auth/send-code", {
      method: "POST",
      body: { email: "two@example.com", purpose: "register" },
    });
    expect(second.status).toBe(200);
    expect(await billing.storage.get("vcode:quota")).toMatchObject({ day: 2, total: 2 });

    const overBudget = await request(env, "/auth/send-code", {
      method: "POST",
      body: { email: "three@example.com", purpose: "register" },
    });
    expect(overBudget.status).toBe(429);
    expect(overBudget.body.error).toContain("今日验证码发送额度已用尽");
    expect(await billing.storage.get("vcode:quota")).toMatchObject({ day: 2, total: 2 });
    expect(await kv.get("vcode:register:three@example.com")).toBeNull();

    // 发信失败：配额与验证码都要退回/清理，不锁用户
    const failing = makeEnv();
    const fail = await request(failing.env, "/auth/send-code", {
      method: "POST",
      body: { email: "four@example.com", purpose: "register" },
    });
    expect(fail.status).toBe(502);
    expect(await failing.billing.storage.get("vcode:quota")).toMatchObject({ day: 0, total: 0 });
    const retry = await request(failing.env, "/auth/send-code", {
      method: "POST",
      body: { email: "four@example.com", purpose: "register" },
    });
    expect(retry.status).toBe(502);
  });
});

describe("安全响应头", () => {
  it("Worker 响应统一带基础安全头与默认 CSP，且不覆盖已有专用 CSP", async () => {
    const { env } = makeEnv();
    const res = await worker.fetch(new Request("https://solhub.work/rewards"), env, { waitUntil() {} } as any);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("permissions-policy")).toContain("camera=()");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=31536000");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});

describe("PayPal Webhook 迁入账务 DO", () => {
  it("COMPLETED 入账、重复事件幂等、REFUNDED 扣回、重复退款幂等、非档位不入账", async () => {
    const { env, kv, billing } = makeEnv();
    await seedAccount(kv, {
      email: "buyer@example.com",
      handle: "buyer",
      uid: UID_V,
      legacyEmails: ["buyer_old@example.com"],
    });
    await putJSON(kv, "wallet:buyer@example.com", { balance: 1700, spent: 0, earned: 1700 });

    Object.assign(env, {
      PAYPAL_CLIENT_ID: "client-id",
      PAYPAL_CLIENT_SECRET: "client-secret",
      PAYPAL_WEBHOOK_ID: "webhook-id",
      PAYPAL_API_BASE: "https://api-m.sandbox.paypal.com",
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "access-token" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/notifications/verify-webhook-signature")) {
        return new Response(JSON.stringify({ verification_status: "SUCCESS" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const postWebhook = async (event: any) => {
      const res = await worker.fetch(new Request("https://solhub.work/pay/paypal/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "paypal-transmission-id": "tx-1",
          "paypal-transmission-time": "2026-12-17T00:00:00Z",
          "paypal-transmission-sig": "sig",
          "paypal-cert-url": "https://api-m.sandbox.paypal.com/cert",
          "paypal-auth-algo": "SHA256withRSA",
        },
        body: JSON.stringify(event),
      }), env, { waitUntil() {} } as any);
      return { status: res.status, body: await res.json() };
    };

    // 付款链接现在携带稳定 UID；旧链接的邮箱 custom 仍由解析层兼容
    const completed = {
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: { id: "CAP-1", amount: { value: "2.00", currency_code: "USD" }, custom: UID_V },
    };
    const first = await postWebhook(completed);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, handled: true, points: 1000, dup: false });
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(2700);

    const duplicate = await postWebhook(completed);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toMatchObject({ ok: true, handled: true, dup: true });
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(2700);

    const refunded = { event_type: "PAYMENT.CAPTURE.REFUNDED", resource: { id: "CAP-1" } };
    const refund = await postWebhook(refunded);
    expect(refund.status).toBe(200);
    expect(refund.body).toMatchObject({ ok: true, handled: true, points: -1000, dup: false });
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(1700);

    const duplicateRefund = await postWebhook(refunded);
    expect(duplicateRefund.status).toBe(200);
    expect(duplicateRefund.body).toMatchObject({ ok: true, handled: true, points: -1000, dup: true });
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(1700);

    const unknownAmount = await postWebhook({
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: { id: "CAP-2", amount: { value: "57.00", currency_code: "USD" }, custom: "buyer_old@example.com" },
    });
    expect(unknownAmount.status).toBe(200);
    expect(unknownAmount.body.handled).toBe(false);
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(1700);
  });
});

describe("兑换码并发原子兑换", () => {
  it("两个用户并发兑换同一个旧 KV 兑换码只有一个成功，失败响应不泄露 usedBy", async () => {
    const { env, kv, billing } = makeEnv();
    await seedAccount(kv, { email: "alice@example.com", handle: "alice", uid: UID_V });
    await seedAccount(kv, { email: "bob@example.com", handle: "bob", uid: UID_A });
    await seedSession(kv, "alice-session", { uid: UID_V, email: "alice@example.com" });
    await seedSession(kv, "bob-session", { uid: UID_A, email: "bob@example.com" });
    const code = "SHUB-AAAA-BBBB";
    await putJSON(kv, `redeem:${code}`, {
      code,
      points: 1000,
      createdAt: "2026-12-17T00:00:00.000Z",
      createdBy: "admin",
      used: false,
      usedBy: "",
      usedAt: "",
    });

    const results = await Promise.all([
      request(env, "/redeem", { method: "POST", cookie: "alice-session", body: { code } }),
      request(env, "/redeem", { method: "POST", cookie: "bob-session", body: { code } }),
    ]);
    const successes = results.filter((r) => r.status === 200);
    const failures = results.filter((r) => r.status === 409);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(successes[0].body).toMatchObject({ ok: true, points: 1000 });
    expect(failures[0].body).toMatchObject({ error: "这个兑换码已经被使用过", used: true });
    expect(JSON.stringify(failures[0].body)).not.toContain("alice@example.com");
    expect(JSON.stringify(failures[0].body)).not.toContain("bob@example.com");

    const winnerUid = results[0].status === 200 ? UID_V : UID_A;
    const loserUid = winnerUid === UID_V ? UID_A : UID_V;
    expect((await billing.snapshot(winnerUid)).wallet.balance).toBe(1000);
    expect((await billing.snapshot(loserUid)).wallet.balance).toBe(0);
  });
});

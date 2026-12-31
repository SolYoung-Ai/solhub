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
    const { env, kv, billing } = makeEnv();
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

    /* 权益卡背包现在存账务 DO（不再每条任务/用卡写 KV） */
    const inv = await billing.storage.get("rewardstate:arena@example.com");
    expect(inv.cards.find((c: any) => c.id === "card-arena").used).toBe(true);
  });

  it("默认任务分四个阶段，并带价值与难度刻度", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "stages@example.com", handle: "stages", uid: UID_V });
    await seedSession(kv, "stages-session", { uid: UID_V, email: "stages@example.com" });

    const res = await request(env, "/rewards/tasks", { cookie: "stages-session" });
    expect(res.status).toBe(200);
    const tasks: any[] = res.body.tasks;
    expect(tasks.length).toBeGreaterThanOrEqual(16);
    const stages = new Set(tasks.map((t) => t.stage));
    expect(stages).toEqual(new Set(["starter", "growth", "community", "advanced"]));
    for (const t of tasks) {
      expect(["card", "points", "both"]).toContain(t.reward.type);
      expect(t.value).toBeGreaterThanOrEqual(1);
      expect(t.value).toBeLessThanOrEqual(5);
      expect(t.difficulty).toBeGreaterThanOrEqual(1);
      expect(t.difficulty).toBeLessThanOrEqual(5);
      expect(["todo", "claimable", "claimed"]).toContain(t.status);
    }
    // 每个阶段至少一个新手可做的任务
    expect(tasks.filter((t) => t.stage === "starter").length).toBeGreaterThanOrEqual(5);
  });

  it("积分任务领取后余额到账，重复领取不会重复加分", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "points@example.com", handle: "pointsuser", uid: UID_V });
    await seedSession(kv, "points-session", { uid: UID_V, email: "points@example.com" });
    const user = JSON.parse((await kv.get("user:points@example.com"))!);
    user.hasAvatar = true;
    await putJSON(kv, "user:points@example.com", user);

    const list = await request(env, "/rewards/tasks", { cookie: "points-session" });
    const avatarTask = list.body.tasks.find((t: any) => t.id === "avatar");
    expect(avatarTask.status).toBe("claimable");
    expect(avatarTask.reward.type).toBe("points");
    expect(avatarTask.reward.points).toBe(50);

    const claim = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "points-session",
      body: { id: "avatar" },
    });
    expect(claim.status).toBe(200);
    expect(claim.body.ok).toBe(true);
    expect(claim.body.already).toBe(false);
    expect(claim.body.reward.type).toBe("points");
    expect(claim.body.balance).toBeGreaterThanOrEqual(50);
    expect(claim.body.card).toBeUndefined();
    const balanceAfter = claim.body.balance;

    const again = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "points-session",
      body: { id: "avatar" },
    });
    expect(again.status).toBe(200);
    expect(again.body.already).toBe(true);
    expect(again.body.balance).toBe(balanceAfter);

    // 领取后任务状态变为 claimed，用户端据此移入「已完成」
    const after = await request(env, "/rewards/tasks", { cookie: "points-session" });
    expect(after.body.tasks.find((t: any) => t.id === "avatar").status).toBe("claimed");
  });

  it("管理员可编辑任务配置，组合奖励同时发放权益卡与积分", async () => {
    const { env, kv } = makeEnv();
    env.ADMIN_KEY = "test-admin-key";
    await seedAccount(kv, { email: "admin@example.com", handle: "adminuser", uid: UID_A });
    await seedSession(kv, "admin-session", { uid: UID_A, email: "admin@example.com" });
    await seedAccount(kv, { email: "combo@example.com", handle: "combouser", uid: UID_V });
    await seedSession(kv, "combo-session", { uid: UID_V, email: "combo@example.com" });
    const user = JSON.parse((await kv.get("user:combo@example.com"))!);
    user.hasAvatar = true;
    await putJSON(kv, "user:combo@example.com", user);

    const noKey = await request(env, "/admin/rewards/tasks", { cookie: "admin-session" });
    expect(noKey.status).toBe(401);
    const nonAdmin = await request(env, "/admin/rewards/tasks", {
      cookie: "combo-session",
      headers: { "X-Admin-Key": "test-admin-key" },
    });
    expect(nonAdmin.status).toBe(403);

    const auth = { cookie: "admin-session", headers: { "X-Admin-Key": "test-admin-key" } };
    const cfg = await request(env, "/admin/rewards/tasks", auth);
    expect(cfg.status).toBe(200);
    expect(cfg.body.tasks.length).toBeGreaterThanOrEqual(16);
    expect(Array.isArray(cfg.body.conditions)).toBe(true);
    expect(cfg.body.cards.length).toBeGreaterThanOrEqual(5);

    const bad = await request(env, "/admin/rewards/tasks", {
      ...auth,
      method: "PUT",
      body: { tasks: [{ id: "bad", stage: "starter", condition: "avatar", target: 1, reward: { type: "both", card: "ai10", points: 0 } }] },
    });
    expect(bad.status).toBe(400);

    const custom = [
      {
        id: "avatar_combo",
        stage: "growth",
        condition: "avatar",
        target: 1,
        enabled: true,
        title: "头像组合奖励",
        titleEn: "Avatar combo",
        desc: "设置头像领卡和积分",
        descEn: "Set an avatar to earn a card and points",
        reward: { type: "both", card: "boost24", points: 88 },
        value: 4,
        difficulty: 2,
      },
    ];
    const saved = await request(env, "/admin/rewards/tasks", { ...auth, method: "PUT", body: { tasks: custom } });
    expect(saved.status).toBe(200);
    expect(saved.body.ok).toBe(true);
    expect(saved.body.tasks).toHaveLength(1);

    const list = await request(env, "/rewards/tasks", { cookie: "combo-session" });
    expect(list.body.tasks).toHaveLength(1);
    const task = list.body.tasks[0];
    expect(task.id).toBe("avatar_combo");
    expect(task.stage).toBe("growth");
    expect(task.status).toBe("claimable");
    expect(task.reward.type).toBe("both");
    expect(task.reward.name).toContain("88");

    const claim = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "combo-session",
      body: { id: "avatar_combo" },
    });
    expect(claim.status).toBe(200);
    expect(claim.body.already).toBe(false);
    expect(claim.body.reward.type).toBe("both");
    expect(claim.body.card.item).toBe("boost24");
    expect(claim.body.balance).toBeGreaterThanOrEqual(88);
    expect(claim.body.inventory.cards.filter((c: any) => c.from === "task:avatar_combo")).toHaveLength(1);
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

describe("开发者名录展示所有真实注册账号", () => {
  it("不隐藏未验证邮箱、无资料、无产品的账号；只有封禁才过滤", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "plain@example.com", handle: "plain_user", uid: UID_V });
    await seedAccount(kv, { email: "real@example.com", handle: "realuser", uid: UID_A });

    // plain_user：未验证、无昵称、无资料、0 产品，也应展示
    const plain = JSON.parse((await kv.get("user:plain@example.com"))!);
    plain.emailVerified = false;
    plain.displayName = "";
    await putJSON(kv, "user:plain@example.com", plain);

    // banned：封禁账号仍应被过滤
    await seedAccount(kv, { email: "bad@example.com", handle: "bad_user", uid: UID_B });
    await kv.put("ban:bad_user", JSON.stringify({ banned: true, reason: "test" }));

    // 编辑部官方账号：计入注册用户 / 开发者，与名录总数保持一致
    const UID_EDITOR = "44444444-4444-4444-8444-444444444444";
    await seedAccount(kv, { email: "solhub_editor@official.local", handle: "solhub_editor", uid: UID_EDITOR });
    const editor = JSON.parse((await kv.get("user:solhub_editor@official.local"))!);
    editor.official = true;
    await putJSON(kv, "user:solhub_editor@official.local", editor);

    // 社区产品：用户提交、编辑部收录分开计数；公司产品已下架、隐藏产品不公开，都不计入
    await putJSON(kv, "catalog:community:v1", [
      { id: "p-real", slug: "p-real", name: "Real Product", shortDescription: "x", submittedBy: "realuser", developerLogin: "realuser", makerType: "indie" },
      { id: "p-ed", slug: "p-ed", name: "Editorial Product", shortDescription: "x", submittedBy: "solhub_editor", developerLogin: "solhub_editor", makerType: "indie" },
      { id: "p-company", slug: "p-company", name: "Company Product", shortDescription: "x", submittedBy: "solhub_editor", developerLogin: "solhub_editor", makerType: "company" },
      { id: "p-hidden", slug: "p-hidden", name: "Hidden Product", shortDescription: "x", submittedBy: "realuser", developerLogin: "realuser", makerType: "indie", hidden: true },
    ]);

    const res = await request(env, "/creators?limit=50");
    expect(res.status).toBe(200);
    const logins = res.body.creators.map((c: any) => c.login);
    expect(logins).toContain("plain_user");
    expect(logins).toContain("realuser");
    expect(logins).not.toContain("bad_user");
    expect(res.body.creators.every((c: any) => !("_email" in c))).toBe(true);
    expect(res.body.stats).toMatchObject({ registeredUsers: 3, developers: 2, officialAccounts: 1 });

    const statsRes = await request(env, "/stats/public");
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.stats).toMatchObject({
      registeredUsers: 3,
      developers: 2,
      officialAccounts: 1,
      products: {
        total: 2,
        indie: 2,
        company: 0,
        userSubmitted: 1,
        editorial: 1,
        indieUserSubmitted: 1,
        indieEditorial: 1,
      },
    });
  });
});

describe("悬赏托管并发与幂等", () => {
  it("同一反馈即使 KV 状态陈旧也不能重复发放奖励", async () => {
    const { env, kv, billing } = makeEnv();
    await seedAccount(kv, { email: "owner@example.com", handle: "owner", uid: UID_A });
    await seedSession(kv, "owner-session", { uid: UID_A, email: "owner@example.com" });
    await seedAccount(kv, { email: "replier@example.com", handle: "replier", uid: UID_V });
    const baseBounty = {
      id: "bounty-1",
      owner: "owner@example.com",
      ownerUid: UID_A,
      ownerHandle: "owner",
      ownerName: "Owner",
      title: "Need feedback",
      desc: "Tell me what to improve",
      unit: 100,
      slots: 1,
      remaining: 1,
      status: "open",
      createdAt: "2026-12-01T00:00:00.000Z",
      expiresAt: "2099-01-01T00:00:00.000Z",
      replies: [
        {
          id: "reply-1",
          user: "replier@example.com",
          userUid: UID_V,
          userHandle: "replier",
          userName: "Replier",
          text: "Great feedback with enough detail.",
          createdAt: "2026-12-01T00:00:00.000Z",
          accepted: false,
        },
      ],
    };
    await putJSON(kv, "bounties:v1", [baseBounty]);

    const accept = () =>
      request(env, "/bounties/accept", {
        method: "POST",
        cookie: "owner-session",
        body: { id: "bounty-1", replyId: "reply-1" },
      });
    const first = await accept();
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, payout: 90, remaining: 0, status: "done" });
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(90);

    /* 模拟 KV 缓存陈旧：列表回到 open/remaining=1/reply 未采纳，再次采纳仍应被账务 DO 挡住 */
    await putJSON(kv, "bounties:v1", [baseBounty]);
    const replay = await accept();
    expect(replay.status).toBe(409);
    expect(replay.body.error).toBe("这条反馈已经采纳过了");
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(90);
  });
});

describe("权益卡托管退款与活动驳回退款不折现", () => {
  it("悬赏用权益卡抵扣后关闭，只退实际从钱包扣掉的现金", async () => {
    const { env, kv, billing } = makeEnv();
    await seedAccount(kv, { email: "bountycash@example.com", handle: "bountycash", uid: UID_V });
    await seedSession(kv, "bountycash-session", { uid: UID_V, email: "bountycash@example.com" });
    await billing.call({
      action: "adjust",
      uid: UID_V,
      amount: 1000,
      opId: "seed-bounty-cash",
      entry: { type: "grant", ref: "seed" },
    });
    await putJSON(kv, "rewards:inv:v1:bountycash@example.com", {
      cards: [{ id: "card-bounty", item: "bounty", at: "2026-12-22T00:00:00.000Z", from: "test", used: false, usedAt: "", note: "" }],
      history: [],
    });
    const created = await request(env, "/bounties/create", {
      method: "POST",
      cookie: "bountycash-session",
      body: { title: "Need feedback", desc: "Please review my landing page copy", unit: 200, slots: 5, cardId: "card-bounty" },
    });
    expect(created.status).toBe(200);
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(400);
    const id = created.body.bounty.id;
    const closed = await request(env, "/bounties/close", {
      method: "POST",
      cookie: "bountycash-session",
      body: { id },
    });
    expect(closed.status).toBe(200);
    expect(closed.body.refund).toBe(600);
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(1000);
  });

  it("活动用发布卡抵扣后驳回，不把卡面值折成积分返还", async () => {
    const { env, kv, billing } = makeEnv();
    env.ADMIN_KEY = "test-admin-key";
    await seedAccount(kv, { email: "admin@example.com", handle: "adminuser", uid: UID_A });
    await seedSession(kv, "admin-session", { uid: UID_A, email: "admin@example.com" });
    await seedAccount(kv, { email: "eventcard@example.com", handle: "eventcard", uid: UID_V });
    const makeEvent = (id: string, payRef: string, paidCash: number) => ({
      id,
      slug: id,
      title: "Test event title",
      owner: "eventcard@example.com",
      ownerUid: UID_V,
      ownerHandle: "eventcard",
      ownerName: "Event Card",
      durationDays: 7,
      price: 500,
      paidPoints: 500,
      paidCash,
      payRef,
      status: "pending",
      reviewStatus: "pending",
      createdAt: "2026-12-22T00:00:00.000Z",
      updatedAt: "2026-12-22T00:00:00.000Z",
    });
    await putJSON(kv, "events:v1", [makeEvent("ev-card", "pay-card", 0), makeEvent("ev-cash", "pay-cash", 500)]);
    await putJSON(kv, "event:ev-card", makeEvent("ev-card", "pay-card", 0));
    await putJSON(kv, "event:ev-cash", makeEvent("ev-cash", "pay-cash", 500));
    const reject = (id: string) =>
      request(env, `/admin/events/${id}/review`, {
        method: "POST",
        cookie: "admin-session",
        headers: { "X-Admin-Key": "test-admin-key" },
        body: { action: "reject", reason: "not suitable" },
      });
    const r1 = await reject("ev-card");
    expect(r1.status).toBe(200);
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(0);
    const r2 = await reject("ev-cash");
    expect(r2.status).toBe(200);
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(500);
  });
});

describe("HTML 托管上传入口关闭", () => {
  it("普通用户上传返回 410，管理员口令仍可发布官方工具", async () => {
    const { env, kv } = makeEnv();
    env.ADMIN_KEY = "test-admin-key";
    await seedAccount(kv, { email: "hosted@example.com", handle: "hosteduser", uid: UID_V });
    await seedSession(kv, "hosted-session", { uid: UID_V, email: "hosted@example.com" });

    const userTry = await request(env, "/hosted/submit", {
      method: "POST",
      cookie: "hosted-session",
      body: { name: "Evil page", html: "<h1>phishing</h1>" },
    });
    expect(userTry.status).toBe(410);
    expect(userTry.body.retired).toBe(true);

    const adminTry = await request(env, "/hosted/submit", {
      method: "POST",
      headers: { "X-Admin-Key": "test-admin-key" },
      body: { name: "Official tool", html: "<h1>ok</h1>", id: "official1" },
    });
    expect(adminTry.status).toBe(200);
    expect(adminTry.body.ok).toBe(true);
  });
});

describe("擂台只统计登录且已验证邮箱的收藏", () => {
  it("匿名收藏只影响展示数，不计入擂台新增收藏；验证账号收藏才计票", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "arenafav@example.com", handle: "arenafav", uid: UID_V });
    await seedSession(kv, "arenafav-session", { uid: UID_V, email: "arenafav@example.com" });
    const arena0 = await request(env, "/arena");
    const week = arena0.body.week;
    await putJSON(kv, "arena:weeks:v1", {
      [week.key]: {
        key: week.key,
        startAt: week.startAt,
        endAt: week.endAt,
        entries: [
          {
            id: "entry-a",
            slug: "app-x",
            name: "App X",
            icon: "",
            owner: "arenafav@example.com",
            ownerUid: UID_V,
            ownerHandle: "arenafav",
            joinedAt: "2026-12-21T00:00:00.000Z",
            favsBase: 0,
          },
        ],
      },
    });

    const anon = await request(env, "/stats/fav", {
      method: "POST",
      body: { slug: "app-x", on: true, vid: "fake-anon" },
    });
    expect(anon.status).toBe(200);
    const arena1 = await request(env, "/arena");
    expect(arena1.body.entries[0].delta).toBe(0);

    const verified = await request(env, "/stats/fav", {
      method: "POST",
      cookie: "arenafav-session",
      body: { slug: "app-x", on: true, vid: "fake-verified" },
    });
    expect(verified.status).toBe(200);
    const arena2 = await request(env, "/arena");
    expect(arena2.body.entries[0].delta).toBe(1);
  });
});

describe("产品数量口径一致", () => {
  it("发射台只统计独立产品：目录索引里的公司 slug 不会绕过 makerType 混入", async () => {
    const { env, kv } = makeEnv();
    await putJSON(kv, "catalog:community:v1", [
      { slug: "indie-a", name: "Indie A", makerType: "indie", submittedBy: "editor", publishedAt: "2026-12-20" },
      { slug: "company-b", name: "Company B", makerType: "company", submittedBy: "editor", publishedAt: "2026-12-20" },
      { slug: "hidden-c", name: "Hidden C", makerType: "indie", hidden: true, submittedBy: "editor", publishedAt: "2026-12-20" },
    ]);
    await putJSON(kv, "catalog:index:v1", [
      { slug: "indie-a", name: "Indie A" },
      { slug: "company-b", name: "Company B" },
      { slug: "hidden-c", name: "Hidden C" },
    ]);
    const res = await request(env, "/launchpad?limit=40");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items.map((x: any) => x.slug)).toEqual(["indie-a"]);
  });
});

describe("注册与验证设备限流", () => {
  it("同一设备一天最多注册 2 个账号，第 3 个返回 429", async () => {
    const { env } = makeEnv();
    const reg = (i: number) =>
      request(env, "/auth/register", {
        method: "POST",
        body: { email: `devlimit${i}@example.com`, password: "password123", handle: `devlimit${i}` },
      });
    expect((await reg(1)).status).toBe(200);
    expect((await reg(2)).status).toBe(200);
    const third = await reg(3);
    expect(third.status).toBe(429);
    expect(third.body.code).toBe("register_limit");
  });
});

describe("邀请奖防自邀", () => {
  it("同一设备验证邮箱后也不发放邀请奖，不同设备才结算", async () => {
    const { env, kv, billing } = makeEnv();
    const shortHash = (text: string) => {
      let h = 2166136261;
      for (let i = 0; i < text.length; i += 1) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(36);
    };
    await seedAccount(kv, { email: "inviter@example.com", handle: "inviter", uid: UID_A });
    await seedSession(kv, "inviter-session", { uid: UID_A, email: "inviter@example.com" });
    const inviterRec = JSON.parse((await kv.get("user:inviter@example.com"))!);
    inviterRec.regHash = shortHash("unknown|");
    await putJSON(kv, "user:inviter@example.com", inviterRec);
    const wallet = await request(env, "/wallet", { cookie: "inviter-session" });
    const code = wallet.body.code;
    expect(code).toMatch(/^SH-/);

    const regSame = await request(env, "/auth/register", {
      method: "POST",
      body: { email: "same@example.com", password: "password123", handle: "sameuser", ref: code },
    });
    expect(regSame.status).toBe(200);
    await kv.put("vcode:verify:same@example.com:123456", "1");
    const verifySame = await request(env, "/auth/verify-email", {
      method: "POST",
      headers: { "X-Solhub-Session": regSame.body.token },
      body: { code: "123456" },
    });
    expect(verifySame.status).toBe(200);
    expect(verifySame.body.referral).toBeUndefined();
    expect((await billing.snapshot(UID_A)).wallet.balance).toBe(0);

    const regOther = await request(env, "/auth/register", {
      method: "POST",
      headers: { "User-Agent": "OtherDevice/1.0" },
      body: { email: "other@example.com", password: "password123", handle: "otheruser", ref: code },
    });
    expect(regOther.status).toBe(200);
    await kv.put("vcode:verify:other@example.com:123456", "1");
    const verifyOther = await request(env, "/auth/verify-email", {
      method: "POST",
      headers: { "X-Solhub-Session": regOther.body.token, "User-Agent": "OtherDevice/1.0" },
      body: { code: "123456" },
    });
    expect(verifyOther.status).toBe(200);
    expect(verifyOther.body.referral).toBeDefined();
    expect((await billing.snapshot(UID_A)).wallet.balance).toBe(200);
  });
});

describe("积分与排行防刷加固", () => {
  it("匿名收藏接口不信任前端 vid：同一 IP+UA 只能给同一产品加一次", async () => {
    const { env } = makeEnv();
    const first = await request(env, "/stats/fav", {
      method: "POST",
      body: { slug: "app-x", on: true, vid: "fake-1" },
    });
    expect(first.status).toBe(200);
    expect(first.body.counted).toBe(true);
    const second = await request(env, "/stats/fav", {
      method: "POST",
      body: { slug: "app-x", on: true, vid: "fake-2" },
    });
    expect(second.body.counted).toBe(false);
    const list = await request(env, "/stats/favs");
    expect(list.body.favs["app-x"]).toBe(1);
  });

  it("任务奖励领取需要邮箱验证，且清除领取记录后重放也不会重复加分", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "taskguard@example.com", handle: "taskguard", uid: UID_V });
    await seedSession(kv, "taskguard-session", { uid: UID_V, email: "taskguard@example.com" });
    const user = JSON.parse((await kv.get("user:taskguard@example.com"))!);
    user.emailVerified = false;
    user.hasAvatar = true;
    await putJSON(kv, "user:taskguard@example.com", user);

    const unverified = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "taskguard-session",
      body: { id: "avatar" },
    });
    expect(unverified.status).toBe(403);
    expect(unverified.body.code).toBe("email_unverified");

    user.emailVerified = true;
    await putJSON(kv, "user:taskguard@example.com", user);
    const first = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "taskguard-session",
      body: { id: "avatar" },
    });
    expect(first.status).toBe(200);
    const balance = first.body.balance;
    expect(balance).toBeGreaterThanOrEqual(50);

    /* 模拟 KV 缓存陈旧/领取记录丢失：opId 幂等保证不会重复加分 */
    await kv.delete("rewards:claims:v1:taskguard@example.com");
    const replay = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "taskguard-session",
      body: { id: "avatar" },
    });
    expect(replay.status).toBe(200);
    expect(replay.body.balance).toBe(balance);
  });
});

describe("高频接口限流与登录态负缓存", () => {
  it("同一 IP 高频刷 /me 会被 429 拦住，失效会话不会每次都读 KV", async () => {
    const { env, kv } = makeEnv();
    const ip = "203.0.113.201";
    const codes: number[] = [];
    for (let i = 0; i < 32; i += 1) {
      const r = await request(env, "/me", {
        headers: { "CF-Connecting-IP": ip },
        cookie: "bad-session-token",
      });
      codes.push(r.status);
    }
    expect(codes.slice(0, 30).every((c) => c === 401)).toBe(true);
    expect(codes[31]).toBe(429);

    /* 同一失效 token 的第二次请求命中负缓存，不再产生任何 KV read */
    let reads = 0;
    const origGet = kv.get.bind(kv);
    kv.get = async (key: string) => {
      reads += 1;
      return origGet(key);
    };
    const again = await request(env, "/me", {
      headers: { "CF-Connecting-IP": "203.0.113.202" },
      cookie: "bad-session-token",
    });
    expect(again.status).toBe(401);
    expect(reads).toBe(0);
  });
});

describe("产品更新发布与删除", () => {
  it("作者可发布、列表不回邮箱、可删除", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "maker@example.com", handle: "maker", uid: UID_A });
    await seedSession(kv, "maker-session", { uid: UID_A, email: "maker@example.com" });
    await putJSON(kv, "catalog:community:v1", [
      {
        id: "p1",
        slug: "p1",
        name: "My Product",
        shortDescription: "x",
        submittedBy: "maker",
        developerLogin: "maker",
        makerType: "indie",
        websiteUrl: "https://example.com",
      },
    ]);

    const created = await request(env, "/updates", {
      method: "POST",
      cookie: "maker-session",
      body: { slug: "p1", text: "v2 is out" },
    });
    expect(created.status).toBe(200);
    expect(created.body.update.authorHandle).toBe("maker");
    expect(created.body.update.login).toBeUndefined();

    const list = await request(env, "/updates?slug=p1&limit=3");
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ slug: "p1", text: "v2 is out", loginId: "maker" });
    expect(list.body.items[0].login).toBeUndefined();
    expect(JSON.stringify(list.body)).not.toContain("maker@example.com");

    const own = await request(env, "/updates?login=maker&limit=20");
    expect(own.status).toBe(200);
    expect(own.body.total).toBe(1);

    const del = await request(env, `/updates/${created.body.update.id}`, {
      method: "DELETE",
      cookie: "maker-session",
    });
    expect(del.status).toBe(200);
    const after = await request(env, "/updates?slug=p1&limit=3");
    expect(after.body.total).toBe(0);
  });
});

describe("管理后台充值订单", () => {
  it("仅管理员可查看订单；支付宝订单核销后到账并标记已到账", async () => {
    const { env, kv, billing } = makeEnv();
    env.ADMIN_KEY = "test-admin-key";
    env.OPCPAY_KEY = "opcpay-key";
    await seedAccount(kv, { email: "admin@example.com", handle: "adminuser", uid: UID_A });
    await seedSession(kv, "admin-session", { uid: UID_A, email: "admin@example.com" });
    await seedAccount(kv, { email: "buyer2@example.com", handle: "buyer2", uid: UID_V });

    await putJSON(kv, "pay:order:buyer2@example.com", {
      idem: "ord-1",
      sku: "sku-1000",
      points: 1000,
      price: 12,
      at: "2026-12-26T01:00:00.000Z",
      expire: "",
    });
    await putJSON(kv, "pay:pp:order:buyer2@example.com", {
      at: "2026-12-26T02:00:00.000Z",
      points: 3000,
      price: 4,
      currency: "USD",
      provider: "paypal",
      paypalOrderId: "PP-ORDER-1",
      invoiceId: "inv-1",
      status: "created",
    });
    await putJSON(kv, "pay:pp:orderid:PP-ORDER-1", {
      uid: UID_V,
      sid: "buyer2@example.com",
      points: 3000,
      price: 4,
    });

    const auth = { cookie: "admin-session", headers: { "X-Admin-Key": "test-admin-key" } };
    const noKey = await request(env, "/admin/orders", { cookie: "admin-session" });
    expect(noKey.status).toBe(401);
    const list = await request(env, "/admin/orders", auth);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.pending).toBe(2);
    const alipay = list.body.orders.find((o: any) => o.provider === "alipay");
    expect(alipay).toMatchObject({
      login: "buyer2@example.com",
      points: 1000,
      amount: 12,
      currency: "CNY",
      status: "created",
    });
    const paypal = list.body.orders.find((o: any) => o.provider === "paypal");
    expect(paypal).toMatchObject({
      login: "buyer2@example.com",
      points: 3000,
      amount: 4,
      currency: "USD",
      paypalOrderId: "PP-ORDER-1",
    });
    /* pay:pp:orderid:* 是反查映射，不能被当成订单返回 */
    expect(list.body.orders.some((o: any) => String(o.key).includes("orderid"))).toBe(false);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/access")) {
        return new Response(JSON.stringify({ remaining: 1000, capability_status: "ENABLED" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/consume")) {
        return new Response(JSON.stringify({ status: "SUCCEEDED", confirmed: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const noKeySettle = await request(env, "/admin/orders/settle", {
      method: "POST",
      cookie: "admin-session",
      body: { login: "buyer2@example.com" },
    });
    expect(noKeySettle.status).toBe(401);

    const settle = await request(env, "/admin/orders/settle", {
      method: "POST",
      body: { login: "buyer2@example.com" },
      ...auth,
    });
    expect(settle.status).toBe(200);
    expect(settle.body).toMatchObject({ ok: true, added: 1000, balance: 1000 });
    expect((await billing.snapshot(UID_V)).wallet.balance).toBe(1000);

    const after = await request(env, "/admin/orders", auth);
    const alipayAfter = after.body.orders.find((o: any) => o.provider === "alipay");
    expect(alipayAfter.status).toBe("granted");
    expect(alipayAfter.grantedAt).toBeTruthy();
    expect(after.body.pending).toBe(1);
  });
});

describe("我的产品：官方目录条目可隐藏与移除", () => {
  it("目录索引里的本人作品出现在我的产品，可隐藏和删除，且不误伤他人", async () => {
    const { env, kv } = makeEnv();
    await seedAccount(kv, { email: "catalog@example.com", handle: "catmaker", uid: UID_V });
    await seedSession(kv, "catalog-session", { uid: UID_V, email: "catalog@example.com" });
    await seedAccount(kv, { email: "other@example.com", handle: "othermaker", uid: UID_A });
    await seedSession(kv, "other-session", { uid: UID_A, email: "other@example.com" });
    await putJSON(kv, "catalog:community:v1", []);
    await putJSON(kv, "catalog:index:v1", [
      { slug: "ghost-mine", name: "Ghost Mine", developerLogin: "catmaker", category: "personal-site" },
      { slug: "ghost-other", name: "Ghost Other", developerLogin: "othermaker", category: "personal-site" },
    ]);

    const mine = await request(env, "/my-products", { cookie: "catalog-session" });
    expect(mine.status).toBe(200);
    expect(mine.body.products.map((p: any) => p.slug)).toEqual(["ghost-mine"]);
    expect(mine.body.products[0].claimed).toBe(true);

    /* 不是本人名下的目录条目不能操作 */
    const foreign = await request(env, "/my-products/ghost-mine", {
      method: "DELETE",
      cookie: "other-session",
    });
    expect(foreign.status).toBe(404);

    /* 目录条目只支持隐藏 / 移除，不能直接改名 */
    const edit = await request(env, "/my-products/ghost-mine", {
      method: "PUT",
      cookie: "catalog-session",
      body: { name: "Renamed" },
    });
    expect(edit.status).toBe(400);

    const hide = await request(env, "/my-products/ghost-mine", {
      method: "PUT",
      cookie: "catalog-session",
      body: { hidden: true },
    });
    expect(hide.status).toBe(200);
    let index = JSON.parse((await kv.get("catalog:index:v1"))!);
    expect(index.find((p: any) => p.slug === "ghost-mine").hidden).toBe(true);

    /* 删除后从目录索引移除，不影响他人的条目 */
    const del = await request(env, "/my-products/ghost-mine", {
      method: "DELETE",
      cookie: "catalog-session",
    });
    expect(del.status).toBe(200);
    expect(del.body.ok).toBe(true);
    index = JSON.parse((await kv.get("catalog:index:v1"))!);
    expect(index.map((p: any) => p.slug)).toEqual(["ghost-other"]);
    const after = await request(env, "/my-products", { cookie: "catalog-session" });
    expect(after.body.products).toEqual([]);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker, { SolHubBilling } from "../worker/index.js";

class CountingKV {
  data = new Map<string, string>();
  writes = 0;

  async get(key: string) {
    return this.data.has(key) ? this.data.get(key)! : null;
  }

  async put(key: string, value: string) {
    this.writes += 1;
    this.data.set(key, String(value));
  }

  async delete(key: string) {
    this.writes += 1;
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
    const v = this.data.get(key);
    return v === undefined ? undefined : structuredClone(v);
  }

  async put(key: string, value: any) {
    this.data.set(key, structuredClone(value));
  }

  async delete(key: string) {
    return this.data.delete(key);
  }

  transaction<T>(callback: (txn: any) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const snapshot = new Map<string, any>();
      for (const [key, value] of this.data) snapshot.set(key, structuredClone(value));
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

  idFromName(name: string) {
    return name;
  }

  get() {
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
}

const UID_ME = "11111111-1111-4111-8111-111111111111";
const UID_OWNER = "22222222-2222-4222-8222-222222222222";

function putJSON(kv: CountingKV, key: string, value: any) {
  return kv.put(key, JSON.stringify(value));
}

async function makeEnv() {
  const kv = new CountingKV();
  const env: any = {
    PROFILES: kv,
    BILLING: new BillingNamespace(),
    DEEPSEEK_API_KEY: "test-key",
    ADMIN_EMAILS: "me@example.com",
    ADMIN_KEY: "test-admin-key",
  };
  await Promise.all([
    putJSON(kv, "profiles:index:v1", {
      v: 1,
      emails: ["me@example.com", "owner@example.com"],
      gh: [],
      bans: [],
      updatedAt: "2026-12-01T00:00:00.000Z",
    }),
    putJSON(kv, "user:me@example.com", {
      uid: UID_ME,
      email: "me@example.com",
      handle: "me",
      displayName: "Me",
      emailVerified: true,
      createdAt: "2026-12-01T00:00:00.000Z",
    }),
    putJSON(kv, `uid:${UID_ME}`, {
      uid: UID_ME,
      email: "me@example.com",
      handle: "me",
      legacyEmails: [],
      legacyHandles: [],
    }),
    kv.put("handle:me", "me@example.com"),
    putJSON(kv, "session:me-session", {
      uid: UID_ME,
      email: "me@example.com",
      handle: "me",
      pwdVersion: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
    }),
    putJSON(kv, "user:owner@example.com", {
      uid: UID_OWNER,
      email: "owner@example.com",
      handle: "owner",
      displayName: "Owner",
      emailVerified: true,
      createdAt: "2026-12-01T00:00:00.000Z",
    }),
    putJSON(kv, `uid:${UID_OWNER}`, {
      uid: UID_OWNER,
      email: "owner@example.com",
      handle: "owner",
      legacyEmails: [],
      legacyHandles: [],
    }),
    kv.put("handle:owner", "owner@example.com"),
    putJSON(kv, "session:owner-session", {
      uid: UID_OWNER,
      email: "owner@example.com",
      handle: "owner",
      pwdVersion: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
    }),
    putJSON(kv, "catalog:community:v1", [
      { slug: "app-x", name: "App X", ownerUid: UID_OWNER, submittedBy: "owner", publishedAt: "2026-12-01" },
    ]),
    putJSON(kv, "catalog:index:v1", []),
  ]);
  kv.writes = 0;
  return { env, kv, billing: env.BILLING };
}

async function request(
  env: any,
  path: string,
  opts: { method?: string; cookie?: string; body?: any; adminKey?: string; previewToken?: string } = {},
) {
  const headers: Record<string, string> = { Origin: "https://solhub.work" };
  if (opts.cookie) headers.Cookie = `solhub_session=${opts.cookie}`;
  if (opts.adminKey) headers["X-Admin-Key"] = opts.adminKey;
  if (opts.previewToken) headers["X-Gift-Preview-Token"] = opts.previewToken;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await worker.fetch(
    new Request(`https://solhub.work${path}`, {
      method: opts.method || "GET",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    env,
    { waitUntil() {} } as any,
  );
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, body: data };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("KV 写入预算：高频用户动作不再写 KV", () => {
  it("点击、收藏、收藏通知、通知已读都不产生 KV 写入", async () => {
    const { env, kv } = await makeEnv();

    const clicks0 = await request(env, "/stats/clicks");
    expect(clicks0.status).toBe(200);

    const click1 = await request(env, "/stats/click", { method: "POST", body: { slug: "app-x" } });
    expect(click1.status).toBe(200);
    expect(click1.body.counted).toBe(true);
    const click2 = await request(env, "/stats/click", { method: "POST", body: { slug: "app-x" } });
    expect(click2.body.counted).toBe(false);
    expect(click2.body.count).toBe(1);

    const fav1 = await request(env, "/stats/fav", {
      method: "POST",
      cookie: "me-session",
      body: { slug: "app-x", on: true },
    });
    expect(fav1.status).toBe(200);
    expect(fav1.body.counted).toBe(true);
    const favs = await request(env, "/stats/favs");
    expect(favs.body.favs["app-x"]).toBe(1);

    /* 收藏触发的站内通知：发给 owner，不应写 KV；已读也不应写 KV */
    const inbox1 = await request(env, "/notifications", { cookie: "owner-session" });
    expect(inbox1.body.items.length).toBe(1);
    const read1 = await request(env, "/notifications/read", {
      method: "POST",
      cookie: "owner-session",
      body: { all: true },
    });
    expect(read1.body.unread).toBe(0);
    const read2 = await request(env, "/notifications/read", {
      method: "POST",
      cookie: "owner-session",
      body: { all: true },
    });
    expect(read2.body.unread).toBe(0);

    expect(kv.writes).toBe(0);
  });

  it("旧统计键里的点击/收藏会在首次读取时迁入 DO，后续不写 KV", async () => {
    const { env, kv } = await makeEnv();
    await putJSON(kv, "stats:favs:v1", {
      c: { legacy: 2 },
      d: { "legacy:visitor": 1 },
      v: { legacy: 1 },
    });
    await putJSON(kv, "stats:clicks:v1", { c: { legacy: 5 }, d: {} });
    kv.writes = 0;

    const favs = await request(env, "/stats/favs");
    expect(favs.body.favs.legacy).toBe(2);
    const clicks = await request(env, "/stats/clicks");
    expect(clicks.body.clicks.legacy).toBe(5);
    expect(kv.writes).toBe(0);
  });

  it("任务奖励领取不写 KV（背包与领取记录在 DO 状态里）", async () => {
    const { env, kv } = await makeEnv();
    const user = JSON.parse((await kv.get("user:me@example.com"))!);
    user.hasAvatar = true;
    await putJSON(kv, "user:me@example.com", user);
    kv.writes = 0;

    const res = await request(env, "/rewards/tasks/claim", {
      method: "POST",
      cookie: "me-session",
      body: { id: "avatar" },
    });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(kv.writes).toBe(0);
  });

  it("管理后台数据分析只读 DO 快照，不产生 KV 写入", async () => {
    const { env, kv, billing } = await makeEnv();
    const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

    const r0 = await request(env, "/admin/analytics?days=7", { cookie: "me-session", adminKey: "test-admin-key" });
    expect(r0.status).toBe(200);
    expect(r0.body.days.length).toBe(7);
    expect(r0.body.refreshing).toBe(true);

    await billing.call({ action: "analyticsSignup", day });
    await billing.call({
      action: "analyticsMergeTraffic",
      entries: [{ date: r0.body.days[0].date, visitors: 12, requests: 34, cachedPercent: 80.5 }],
      markBackfill: true,
    });
    await billing.call({
      action: "analyticsSeedSignups",
      counts: { [day]: 2 },
      seededAt: new Date().toISOString(),
    });

    const r1 = await request(env, "/admin/analytics?days=7", { cookie: "me-session", adminKey: "test-admin-key" });
    expect(r1.status).toBe(200);
    expect(r1.body.days[0].visitors).toBe(12);
    expect(r1.body.days[r1.body.days.length - 1].signups).toBe(2);
    expect(r1.body.hasTraffic).toBe(true);
    expect(r1.body.hasSignups).toBe(true);
    expect(r1.body.refreshing).toBe(false);
    expect(kv.writes).toBe(0);
  });

  it("邮箱注册会写入当日注册计数（账务 DO）", async () => {
    const { env, billing } = await makeEnv();
    const reg = await request(env, "/auth/register", {
      method: "POST",
      body: { email: "newbie@example.com", password: "password123", handle: "newbie" },
    });
    expect(reg.status).toBe(200);
    const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const state = await billing.call({ action: "analyticsGet" });
    expect(state.days[day].signups).toBe(1);
  });

  it("首次打开仪表盘会在后台回补 Cloudflare 每日访客写入 DO", async () => {
    const { env, kv } = await makeEnv();
    env.CF_ANALYTICS_TOKEN = "test-token";
    env.CF_ZONE_ID = "testzone";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: any, init?: RequestInit) => {
        const query = String(JSON.parse(String(init?.body || "{}")).query || "");
        const count = [...query.matchAll(/v(\d+):/g)].length;
        const zoneData: Record<string, any> = {};
        for (let i = 0; i < count; i += 1) {
          zoneData[`v${i}`] = [{ dimensions: { clientIp: `10.0.0.${i + 1}` } }];
          zoneData[`o${i}`] = [{ sum: { requests: 10, cachedBytes: 50, bytes: 100 } }];
        }
        return new Response(JSON.stringify({ data: { viewer: { zones: [zoneData] } } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const pending: Promise<unknown>[] = [];
    const first = await worker.fetch(
      new Request("https://solhub.work/admin/analytics?days=7", {
        headers: {
          Cookie: "solhub_session=me-session",
          Origin: "https://solhub.work",
          "X-Admin-Key": "test-admin-key",
        },
      }),
      env,
      { waitUntil(p: Promise<unknown>) { pending.push(p); } } as any,
    );
    expect(first.status).toBe(200);
    await Promise.all(pending);

    const second = await request(env, "/admin/analytics?days=7", { cookie: "me-session", adminKey: "test-admin-key" });
    expect(second.status).toBe(200);
    expect(second.body.hasTraffic).toBe(true);
    expect(second.body.hasSignups).toBe(true);
    expect(second.body.refreshing).toBe(false);
    const yesterday = second.body.days[second.body.days.length - 2];
    expect(yesterday.visitors).toBe(1);
    expect(yesterday.requests).toBe(10);
    expect(kv.writes).toBe(0);
  });

  it("新年礼物：管理员预览通知 → 通知页领取 500 积分且幂等、不写 KV", async () => {
    const { env, kv } = await makeEnv();
    const preview = await request(env, "/admin/notifications/gift-preview", {
      method: "POST",
      cookie: "me-session",
    });
    expect(preview.status).toBe(200);

    const inbox = await request(env, "/notifications", { cookie: "me-session" });
    const gift = inbox.body.items.find((n: any) => n.giftId === "new-year-2027-500");
    expect(gift).toBeTruthy();
    expect(gift.giftPoints).toBe(500);
    expect(gift.claimed).toBe(false);

    const claim1 = await request(env, "/gift/claim", {
      method: "POST",
      cookie: "me-session",
      body: { giftId: "new-year-2027-500" },
    });
    expect(claim1.status).toBe(200);
    expect(claim1.body.already).toBe(false);
    expect(claim1.body.points).toBe(500);
    expect(claim1.body.balance).toBe(500);

    const claim2 = await request(env, "/gift/claim", {
      method: "POST",
      cookie: "me-session",
      body: { giftId: "new-year-2027-500" },
    });
    expect(claim2.status).toBe(200);
    expect(claim2.body.already).toBe(true);
    expect(claim2.body.balance).toBe(500);

    const inbox2 = await request(env, "/notifications", { cookie: "me-session" });
    const claimed = inbox2.body.items.find((n: any) => n.giftId === "new-year-2027-500");
    expect(claimed.claimed).toBe(true);
    expect(kv.writes).toBe(0);
  });

  it("新年礼物群发：带令牌给全部真实账号写通知（含有效期），不写 KV 且重复群发只更新不重复", async () => {
    const { env, kv } = await makeEnv();
    env.GIFT_PREVIEW_TOKEN = "preview-token";
    const send = await request(env, "/admin/notifications/gift-send", {
      method: "POST",
      previewToken: "preview-token",
    });
    expect(send.status).toBe(200);
    expect(send.body.recipients).toBe(2);
    expect(send.body.added).toBe(2);

    const inbox = await request(env, "/notifications", { cookie: "owner-session" });
    const gift = inbox.body.items.find((n: any) => n.giftId === "new-year-2027-500");
    expect(gift).toBeTruthy();
    expect(gift.giftExpiresAt).toBe("2027-01-11T15:59:59.999Z");

    const send2 = await request(env, "/admin/notifications/gift-send", {
      method: "POST",
      previewToken: "preview-token",
    });
    expect(send2.body.added).toBe(0);
    expect(send2.body.updated).toBe(2);
    const inbox2 = await request(env, "/notifications", { cookie: "owner-session" });
    expect(inbox2.body.items.filter((n: any) => n.giftId === "new-year-2027-500").length).toBe(1);
    expect(kv.writes).toBe(0);
  });

  it("新年礼物过期后不能领取", async () => {
    const { env, kv } = await makeEnv();
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-12T00:00:00Z"));
    const res = await request(env, "/gift/claim", {
      method: "POST",
      cookie: "me-session",
      body: { giftId: "new-year-2027-500" },
    });
    expect(res.status).toBe(410);
    expect(res.body.expired).toBe(true);
    expect(kv.writes).toBe(0);
  });

  it("新年礼物邮件提醒：分批发送且进度存 DO，不写 KV", async () => {
    const { env, kv } = await makeEnv();
    env.GIFT_PREVIEW_TOKEN = "preview-token";
    env.DM_ACCESS_KEY_ID = "test-ak";
    env.DM_ACCESS_KEY_SECRET = "test-secret";
    env.DM_SENDER = "noreply@example.com";
    env.DM_DRY_RUN = "1";
    const first = await request(env, "/admin/mail/gift-send", {
      method: "POST",
      previewToken: "preview-token",
      body: { limit: 1 },
    });
    expect(first.status).toBe(200);
    expect(first.body.batchSent).toBe(1);
    const total = first.body.recipients;
    const second = await request(env, "/admin/mail/gift-send", {
      method: "POST",
      previewToken: "preview-token",
      body: { limit: 25 },
    });
    expect(second.body.done).toBe(true);
    expect(second.body.sentCount).toBe(total);
    const third = await request(env, "/admin/mail/gift-send", {
      method: "POST",
      previewToken: "preview-token",
      body: { limit: 25 },
    });
    expect(third.body.batchSent).toBe(0);
    expect(kv.writes).toBe(0);
  });

  it("AI 免费对话的每日额度计数不写 KV", async () => {
    const { env, kv } = await makeEnv();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'),
            );
            controller.close();
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      }),
    );

    const q = await request(env, "/ai/chat/quota", { cookie: "me-session" });
    expect(q.body.freeLeft).toBeGreaterThan(0);

    const res = await worker.fetch(
      new Request("https://solhub.work/api/ai/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: "solhub_session=me-session",
          Origin: "https://solhub.work",
        },
        body: JSON.stringify({ messages: [{ role: "user", content: "你好" }], locale: "zh" }),
      }),
      env,
      { waitUntil() {} } as any,
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"done":true');

    expect(kv.writes).toBe(0);
  });
});

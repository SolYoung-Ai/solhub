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
}

const UID_ME = "11111111-1111-4111-8111-111111111111";
const UID_OWNER = "22222222-2222-4222-8222-222222222222";

function putJSON(kv: CountingKV, key: string, value: any) {
  return kv.put(key, JSON.stringify(value));
}

async function makeEnv() {
  const kv = new CountingKV();
  const env: any = { PROFILES: kv, BILLING: new BillingNamespace(), DEEPSEEK_API_KEY: "test-key" };
  await Promise.all([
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

async function request(env: any, path: string, opts: { method?: string; cookie?: string; body?: any } = {}) {
  const headers: Record<string, string> = { Origin: "https://solhub.work" };
  if (opts.cookie) headers.Cookie = `solhub_session=${opts.cookie}`;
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

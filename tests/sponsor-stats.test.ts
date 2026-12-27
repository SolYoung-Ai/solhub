import { describe, expect, it } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker from "../worker/index.js";
// @ts-ignore 使用真实账务 DO 存储赞助位统计，验证完整链路。
import { SolHubBilling } from "../worker/billing.js";

/** 赞助位曝光 / 点击埋点：去重、归属、汇总到我的赞助与管理员接口。 */

class MemoryKV {
  data = new Map<string, string>();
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
    const names = [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit);
    return { keys: names.map((name) => ({ name })), list_complete: true, cursor: "" };
  }
}

class MemoryStorage {
  private data = new Map<string, any>();
  private queue: Promise<void> = Promise.resolve();
  async get(key: string) {
    const value = this.data.get(key);
    return value === undefined ? value : structuredClone(value);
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

const putJSON = (kv: MemoryKV, key: string, value: any) => kv.put(key, JSON.stringify(value));

const UID_ME = "11111111-1111-4111-8111-111111111111";
const UID_OTHER = "22222222-2222-4222-8222-222222222222";

function makeEnv() {
  const kv = new MemoryKV();
  const storage = new MemoryStorage();
  const billingInstance = new SolHubBilling({ storage }, {});
  const BILLING = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (url: string, init?: any) => billingInstance.fetch(new Request(url, init)),
    }),
  };
  return {
    kv,
    env: {
      PROFILES: kv,
      BILLING,
      ADMIN_EMAILS: "me@example.com",
      ADMIN_KEY: "test-admin-key",
    } as any,
  };
}

async function seed(kv: MemoryKV) {
  await putJSON(kv, "user:me@example.com", {
    uid: UID_ME,
    email: "me@example.com",
    handle: "me",
    displayName: "Me",
    emailVerified: true,
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  await putJSON(kv, `uid:${UID_ME}`, {
    uid: UID_ME,
    email: "me@example.com",
    handle: "me",
    legacyEmails: [],
    legacyHandles: [],
  });
  await kv.put("handle:me", "me@example.com");
  await putJSON(kv, "session:test-session", {
    email: "me@example.com",
    uid: UID_ME,
    handle: "me",
    pwdVersion: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  const now = Date.now();
  await putJSON(kv, "ads:slots:v1", [
    {
      id: "adtest123",
      targetType: "product",
      slug: "my-product",
      name: "My Product",
      desc: "My product",
      icon: "",
      url: "https://solhub.work/products/my-product/",
      owner: "me@example.com",
      ownerUid: UID_ME,
      ownerHandle: "me",
      side: "right",
      days: 7,
      price: 1800,
      startAt: new Date(now - 86400000).toISOString(),
      endAt: new Date(now + 6 * 86400000).toISOString(),
      createdAt: new Date(now - 86400000).toISOString(),
    },
    {
      id: "adother123",
      targetType: "product",
      slug: "other-product",
      name: "Other Product",
      desc: "Other product",
      icon: "",
      url: "https://solhub.work/products/other-product/",
      owner: "other@example.com",
      ownerUid: UID_OTHER,
      ownerHandle: "other",
      side: "left",
      days: 7,
      price: 1800,
      startAt: new Date(now - 86400000).toISOString(),
      endAt: new Date(now + 6 * 86400000).toISOString(),
      createdAt: new Date(now - 86400000).toISOString(),
    },
  ]);
}

async function call(
  env: any,
  path: string,
  init: { method?: string; body?: any; cookie?: string; ip?: string; adminKey?: string } = {},
) {
  const headers: Record<string, string> = {
    Origin: "https://solhub.work",
    "User-Agent": "vitest-browser",
    "CF-Connecting-IP": init.ip || "203.0.113.10",
  };
  if (init.cookie) headers.Cookie = `solhub_session=${init.cookie}`;
  if (init.adminKey) headers["X-Admin-Key"] = init.adminKey;
  if (init.body) headers["content-type"] = "application/json";
  const res = await worker.fetch(
    new Request(`https://solhub.work${path}`, {
      method: init.method || "GET",
      headers,
      body: init.body ? JSON.stringify(init.body) : undefined,
    }),
    env,
    { waitUntil() {} } as any,
  );
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

describe("赞助位曝光 / 点击统计", () => {
  it("曝光批量上报，按访客+页面 10 分钟去重，未知 adId 忽略", async () => {
    const { env, kv } = makeEnv();
    await seed(kv);

    const first = await call(env, "/api/stats/sponsor/impression", {
      method: "POST",
      ip: "1.1.1.1",
      body: { ids: ["adtest123", "adother123", "unknown999"], page: "/" },
    });
    expect(first.status).toBe(200);
    expect(first.body.counted).toBe(2);

    const dup = await call(env, "/api/stats/sponsor/impression", {
      method: "POST",
      ip: "1.1.1.1",
      body: { ids: ["adtest123", "adother123"], page: "/" },
    });
    expect(dup.body.counted).toBe(0);

    const otherPage = await call(env, "/api/stats/sponsor/impression", {
      method: "POST",
      ip: "1.1.1.1",
      body: { ids: ["adtest123"], page: "/products/" },
    });
    expect(otherPage.body.counted).toBe(1);

    const otherVisitor = await call(env, "/api/stats/sponsor/impression", {
      method: "POST",
      ip: "2.2.2.2",
      body: { ids: ["adtest123"], page: "/" },
    });
    expect(otherVisitor.body.counted).toBe(1);

    const mine = await call(env, "/api/sponsor/mine", { cookie: "test-session" });
    expect(mine.status).toBe(200);
    expect(mine.body.stats).toEqual({ impressions: 3, clicks: 0, ctr: 0 });
    const slot = (mine.body.ads || []).find((a: any) => a.id === "adtest123");
    expect(slot.stats).toEqual({ impressions: 3, clicks: 0, ctr: 0 });
    expect((mine.body.ads || []).some((a: any) => a.id === "adother123")).toBe(false);
  });

  it("点击按访客去重，汇总到我的赞助与管理后台", async () => {
    const { env, kv } = makeEnv();
    await seed(kv);

    await call(env, "/api/stats/sponsor/impression", {
      method: "POST",
      ip: "1.1.1.1",
      body: { ids: ["adtest123"], page: "/" },
    });
    await call(env, "/api/stats/sponsor/impression", {
      method: "POST",
      ip: "2.2.2.2",
      body: { ids: ["adtest123"], page: "/" },
    });

    const c1 = await call(env, "/api/stats/sponsor/click", {
      method: "POST",
      ip: "1.1.1.1",
      body: { id: "adtest123" },
    });
    expect(c1.body.counted).toBe(1);

    const dup = await call(env, "/api/stats/sponsor/click", {
      method: "POST",
      ip: "1.1.1.1",
      body: { id: "adtest123" },
    });
    expect(dup.body.counted).toBe(0);

    const c2 = await call(env, "/api/stats/sponsor/click", {
      method: "POST",
      ip: "2.2.2.2",
      body: { id: "adtest123" },
    });
    expect(c2.body.counted).toBe(1);

    const unknown = await call(env, "/api/stats/sponsor/click", {
      method: "POST",
      ip: "3.3.3.3",
      body: { id: "unknown999" },
    });
    expect(unknown.body.counted).toBe(0);

    const mine = await call(env, "/api/sponsor/mine", { cookie: "test-session" });
    expect(mine.body.stats).toEqual({ impressions: 2, clicks: 2, ctr: 100 });
    const slot = (mine.body.ads || []).find((a: any) => a.id === "adtest123");
    expect(slot.stats).toEqual({ impressions: 2, clicks: 2, ctr: 100 });

    const admin = await call(env, "/api/admin/sponsors/stats", {
      cookie: "test-session",
      adminKey: "test-admin-key",
    });
    expect(admin.status).toBe(200);
    expect(admin.body.stats).toEqual({ impressions: 2, clicks: 2, ctr: 100 });
    const row = (admin.body.ads || []).find((a: any) => a.id === "adtest123");
    expect(row.stats).toEqual({ impressions: 2, clicks: 2, ctr: 100 });
    expect(row.ownerHandle).toBe("me");
  });
});

import { describe, expect, it } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker from "../worker/index.js";

/** 赞助卡可投放三类内容：产品 / 开发者主页 / 活动（仅自己名下，活动须已通过且未结束）。 */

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

const putJSON = (kv: MemoryKV, key: string, value: any) => kv.put(key, JSON.stringify(value));

const UID_ME = "11111111-1111-4111-8111-111111111111";
const UID_OTHER = "22222222-2222-4222-8222-222222222222";

function makeEnv() {
  const kv = new MemoryKV();
  const billing = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async () =>
        new Response(JSON.stringify({ ok: true, wallet: { balance: 99999, spent: 0, earned: 0 }, ledger: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    }),
  };
  return { kv, env: { PROFILES: kv, BILLING: billing } as any };
}

async function seed(kv: MemoryKV) {
  await putJSON(kv, "user:me@example.com", {
    uid: UID_ME,
    email: "me@example.com",
    handle: "me",
    displayName: "Me",
    bio: "Building small tools",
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
  const upcoming = new Date(now + 3 * 86400000).toISOString();
  const ended = new Date(now - 86400000).toISOString();
  await putJSON(kv, "events:v1", [
    {
      id: "ev-ok",
      slug: "my-event-1",
      title: "My Event",
      summary: "Come join",
      cover: "/icons/event.png",
      ownerUid: UID_ME,
      ownerHandle: "me",
      status: "published",
      startAt: new Date(now + 86400000).toISOString(),
      endAt: upcoming,
      signupDeadline: upcoming,
    },
    {
      id: "ev-other",
      slug: "other-event",
      title: "Other Event",
      summary: "Not mine",
      ownerUid: UID_OTHER,
      ownerHandle: "other",
      status: "published",
      startAt: new Date(now + 86400000).toISOString(),
      endAt: upcoming,
      signupDeadline: upcoming,
    },
    {
      id: "ev-ended",
      slug: "ended-event",
      title: "Ended Event",
      summary: "Over",
      ownerUid: UID_ME,
      ownerHandle: "me",
      status: "published",
      startAt: ended,
      endAt: ended,
      signupDeadline: ended,
    },
    {
      id: "ev-pending",
      slug: "pending-event",
      title: "Pending Event",
      summary: "Waiting",
      ownerUid: UID_ME,
      ownerHandle: "me",
      status: "pending",
      startAt: new Date(now + 86400000).toISOString(),
      endAt: upcoming,
      signupDeadline: upcoming,
    },
  ]);
  await putJSON(kv, "bounties:v1", [
    {
      id: "b-open",
      ownerUid: UID_ME,
      owner: "me@example.com",
      ownerHandle: "me",
      title: "Test bounty",
      desc: "Need real feedback",
      productIcon: "/icons/test.png",
      unit: 100,
      slots: 2,
      remaining: 2,
      status: "open",
      expiresAt: upcoming,
      createdAt: new Date(now - 3600000).toISOString(),
      replies: [],
    },
    {
      id: "b-other",
      ownerUid: UID_OTHER,
      ownerHandle: "other",
      title: "Other bounty",
      desc: "Not mine",
      unit: 100,
      slots: 1,
      remaining: 1,
      status: "open",
      expiresAt: upcoming,
      createdAt: new Date(now - 3600000).toISOString(),
      replies: [],
    },
    {
      id: "b-expired",
      ownerUid: UID_ME,
      ownerHandle: "me",
      title: "Expired bounty",
      desc: "Too late",
      unit: 100,
      slots: 1,
      remaining: 1,
      status: "open",
      expiresAt: ended,
      createdAt: new Date(now - 86400000).toISOString(),
      replies: [],
    },
    {
      id: "b-full",
      ownerUid: UID_ME,
      ownerHandle: "me",
      title: "Full bounty",
      desc: "No slots left",
      unit: 100,
      slots: 1,
      remaining: 0,
      status: "open",
      expiresAt: upcoming,
      createdAt: new Date(now - 3600000).toISOString(),
      replies: [],
    },
    {
      id: "b-closed",
      ownerUid: UID_ME,
      ownerHandle: "me",
      title: "Closed bounty",
      desc: "Closed already",
      unit: 100,
      slots: 1,
      remaining: 1,
      status: "closed",
      expiresAt: upcoming,
      createdAt: new Date(now - 3600000).toISOString(),
      replies: [],
    },
  ]);
}

async function call(env: any, path: string, init: { method?: string; body?: any; cookie?: string } = {}) {
  const headers: Record<string, string> = { Origin: "https://solhub.work" };
  if (init.cookie) headers.Cookie = `solhub_session=${init.cookie}`;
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

describe("赞助位投放内容类型", () => {
  it("/sponsor/mine 返回自己的产品 / 开发者主页 / 已通过且未结束的活动", async () => {
    const { env, kv } = makeEnv();
    await seed(kv);
    const res = await call(env, "/api/sponsor/mine", { cookie: "test-session" });
    expect(res.status).toBe(200);
    const options = res.body.options || [];
    const types = options.map((o: any) => `${o.type}:${o.slug}`);
    expect(types).toContain("developer:me");
    expect(types).toContain("event:my-event-1");
    expect(types).toContain("bounty:b-open");
    expect(types).not.toContain("event:other-event");
    expect(types).not.toContain("event:ended-event");
    expect(types).not.toContain("event:pending-event");
    expect(types).not.toContain("bounty:b-other");
    expect(types).not.toContain("bounty:b-expired");
    expect(types).not.toContain("bounty:b-full");
    expect(types).not.toContain("bounty:b-closed");
    const dev = options.find((o: any) => o.type === "developer");
    expect(dev.url).toContain("/developers/?u=me");
  });

  it("开发者主页 / 活动可以正常购买，且按类型校验归属与状态", async () => {
    const { env, kv } = makeEnv();
    await seed(kv);

    const dev = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "left", days: 7 },
    });
    expect(dev.status).toBe(200);
    expect(dev.body.slot.targetType).toBe("developer");
    expect(dev.body.slot.url).toContain("/developers/?u=me");

    const ev = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "event", slug: "my-event-1", side: "right", days: 15 },
    });
    expect(ev.status).toBe(200);
    expect(ev.body.slot.targetType).toBe("event");
    expect(ev.body.slot.url).toContain("/events/detail/?slug=my-event-1");

    const other = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "event", slug: "other-event", side: "right", days: 7 },
    });
    expect(other.status).toBe(403);

    const wrongDev = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "someone-else", side: "right", days: 7 },
    });
    expect(wrongDev.status).toBe(403);

    const pending = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "event", slug: "pending-event", side: "right", days: 7 },
    });
    expect(pending.status).toBe(400);

    const ended = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "event", slug: "ended-event", side: "right", days: 7 },
    });
    expect(ended.status).toBe(400);

    const bounty = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "bounty", slug: "b-open", side: "right", days: 7 },
    });
    expect(bounty.status).toBe(200);
    expect(bounty.body.slot.targetType).toBe("bounty");
    expect(bounty.body.slot.url).toContain("/world/?tab=bounty");
    expect(bounty.body.slot.desc).toContain("100 积分/条");

    const otherBounty = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "bounty", slug: "b-other", side: "right", days: 7 },
    });
    expect(otherBounty.status).toBe(403);

    for (const bad of ["b-expired", "b-full", "b-closed"]) {
      const res = await call(env, "/api/sponsor/buy", {
        method: "POST",
        cookie: "test-session",
        body: { targetType: "bounty", slug: bad, side: "right", days: 7 },
      });
      expect(res.status).toBe(400);
    }

    const active = await call(env, "/api/sponsor/active");
    expect(active.status).toBe(200);
    const types = (active.body.ads || []).map((a: any) => `${a.side}:${a.targetType}:${a.name}`);
    expect(types).toContain("left:developer:Me");
    expect(types).toContain("right:event:My Event");
    expect(types).toContain("right:bounty:Test bounty");
  });
});

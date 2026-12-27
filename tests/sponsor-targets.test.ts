import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker from "../worker/index.js";

/* 固定到活动开始前，避免测试结果随真实日期（活动期间/结束后）变化 */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T00:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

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

  it("位置固定且分档定价：顶部 1800 起、靠前 1500 起、标准 1200 起，同位置不可重复售卖", async () => {
    const { env, kv } = makeEnv();
    await seed(kv);

   /* 三档报价由服务端下发：顶部 1800/3200/5600、靠前 1500/2700/4800、标准 1200/2200/3900 */
    const mine = await call(env, "/api/sponsor/mine", { cookie: "test-session" });
    expect(mine.status).toBe(200);
    const tierByKey = Object.fromEntries((mine.body.tiers || []).map((t: any) => [t.key, t]));
    expect(tierByKey.top.packages.map((p: any) => p.price)).toEqual([1800, 3200, 5600]);
    expect(tierByKey.front.packages.map((p: any) => p.price)).toEqual([1500, 2700, 4800]);
    expect(tierByKey.standard.packages.map((p: any) => p.price)).toEqual([1200, 2200, 3900]);

    const top = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "right", pos: 1, days: 7 },
    });
    expect(top.status).toBe(200);
    expect(top.body.slot.pos).toBe(1);
    expect(top.body.slot.tier).toBe("top");
    expect(top.body.slot.price).toBe(1800);

    /* 同一栏同一个位置已经被占用，不能重复收钱 */
    const dup = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "right", pos: 1, days: 7 },
    });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("ads_pos_taken");

    const front = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "left", pos: 2, days: 15 },
    });
    expect(front.status).toBe(200);
    expect(front.body.slot.pos).toBe(2);
    expect(front.body.slot.tier).toBe("front");
    expect(front.body.slot.price).toBe(2700);

    const standard = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "right", pos: 4, days: 30 },
    });
    expect(standard.status).toBe(200);
    expect(standard.body.slot.pos).toBe(4);
    expect(standard.body.slot.tier).toBe("standard");
    expect(standard.body.slot.price).toBe(3900);

    const badPos = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "right", pos: 7, days: 7 },
    });
    expect(badPos.status).toBe(400);

    const active = await call(env, "/api/sponsor/active");
    const rightPos = (active.body.ads || []).filter((a: any) => a.side === "right").map((a: any) => a.pos);
    const leftPos = (active.body.ads || []).filter((a: any) => a.side === "left").map((a: any) => a.pos);
    expect(rightPos).toEqual([1, 4]);
    expect(leftPos).toEqual([2]); /* 空位不自动上移：左侧只有第 2 位被占 */

    const mineAfter = await call(env, "/api/sponsor/mine", { cookie: "test-session" });
    const myPos = (mineAfter.body.ads || []).map((a: any) => `${a.side}:${a.pos}`).sort();
    expect(myPos).toEqual(["left:2", "right:1", "right:4"]);
  });

  it("新年首投季：首投 7 天 5 折限一次，买 15 送 5、买 30 送 12，名额与时间正确", async () => {
    const { env, kv } = makeEnv();
    await seed(kv);

    const before = await call(env, "/api/sponsor/campaign", { cookie: "test-session" });
    expect(before.status).toBe(200);
    expect(before.body.campaign.active).toBe(false);
    expect(before.body.campaign.first50.eligible).toBe(false);

    const start = new Date("2026-12-30T00:00:00.000Z");
    vi.setSystemTime(start);

    const info0 = await call(env, "/api/sponsor/campaign", { cookie: "test-session" });
    expect(info0.body.campaign.active).toBe(true);
    expect(info0.body.campaign.first50.remaining).toBe(12);
    expect(info0.body.campaign.first50.eligible).toBe(true);

    /* 顶部首位 7 天首投 5 折：1800 → 900，展示 7 天 */
    const first = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "right", pos: 1, days: 7 },
    });
    expect(first.status).toBe(200);
    expect(first.body.slot.price).toBe(900);
    expect(first.body.slot.originalPrice).toBe(1800);
    expect(first.body.slot.promo).toBe("first50");
    expect(first.body.slot.bonusDays).toBeUndefined();
    expect(Math.round((Date.parse(first.body.slot.endAt) - start.getTime()) / 86400000)).toBe(7);

    /* 同一账号再次 7 天投放不再半价 */
    const second = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "right", pos: 2, days: 7 },
    });
    expect(second.status).toBe(200);
    expect(second.body.slot.price).toBe(1500);
    expect(second.body.slot.promo).toBeUndefined();

    /* 15 天原价 3200 + 送 5 天 = 展示 20 天 */
    const third = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "left", pos: 1, days: 15 },
    });
    expect(third.status).toBe(200);
    expect(third.body.slot.price).toBe(3200);
    expect(third.body.slot.bonusDays).toBe(5);
    expect(Math.round((Date.parse(third.body.slot.endAt) - start.getTime()) / 86400000)).toBe(20);

    /* 30 天标准位 3900 + 送 12 天 = 展示 42 天 */
    const fourth = await call(env, "/api/sponsor/buy", {
      method: "POST",
      cookie: "test-session",
      body: { targetType: "developer", slug: "me", side: "left", pos: 4, days: 30 },
    });
    expect(fourth.status).toBe(200);
    expect(fourth.body.slot.price).toBe(3900);
    expect(fourth.body.slot.bonusDays).toBe(12);
    expect(Math.round((Date.parse(fourth.body.slot.endAt) - start.getTime()) / 86400000)).toBe(42);

    const info1 = await call(env, "/api/sponsor/campaign", { cookie: "test-session" });
    expect(info1.body.campaign.first50.used).toBe(1);
    expect(info1.body.campaign.first50.remaining).toBe(11);
    expect(info1.body.campaign.first50.eligible).toBe(false);
  });
});

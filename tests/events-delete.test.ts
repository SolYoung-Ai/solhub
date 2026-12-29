import { describe, expect, it } from "vitest";
// @ts-ignore Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker from "../worker/index.js";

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

const UID = "11111111-1111-4111-8111-111111111111";

async function setup(status: string) {
  const kv = new MemoryKV();
  await kv.put(
    "user:me@example.com",
    JSON.stringify({
      uid: UID,
      email: "me@example.com",
      handle: "me",
      displayName: "Me",
      emailVerified: true,
      createdAt: "2026-12-01T00:00:00.000Z",
    }),
  );
  await kv.put(
    `uid:${UID}`,
    JSON.stringify({ uid: UID, email: "me@example.com", handle: "me", legacyEmails: [], legacyHandles: [] }),
  );
  await kv.put("handle:me", "me@example.com");
  await kv.put(
    "session:test-session",
    JSON.stringify({ email: "me@example.com", uid: UID, handle: "me", pwdVersion: 0 }),
  );
  const now = Date.now();
  const event = {
    id: "evt1",
    slug: "my-event-1",
    title: "My Event",
    summary: "Test",
    description: "Test",
    category: "other",
    tags: [],
    ownerType: "user",
    owner: "me@example.com",
    ownerUid: UID,
    ownerHandle: "me",
    ownerName: "Me",
    status,
    reviewStatus: status === "offline" ? "approved" : "pending",
    used: 0,
    regCount: 1,
    capacity: 10,
    registrationMode: "open",
    durationDays: 7,
    price: 0,
    startAt: new Date(now - 3600000).toISOString(),
    endAt: new Date(now + 86400000).toISOString(),
    signupDeadline: new Date(now + 86400000).toISOString(),
    createdAt: new Date(now - 7200000).toISOString(),
  };
  await kv.put("events:v1", JSON.stringify([event]));
  await kv.put("event:evt1", JSON.stringify(event));
  await kv.put("eventreg:evt1", JSON.stringify([{ id: "reg1", sid: "x@example.com", status: "approved" }]));
  return { kv, event };
}

async function call(env: any, path: string, method = "POST") {
  const res = await worker.fetch(
    new Request(`https://solhub.work${path}`, {
      method,
      headers: {
        Origin: "https://solhub.work",
        "User-Agent": "vitest-browser",
        "CF-Connecting-IP": "203.0.113.10",
        Cookie: "solhub_session=test-session",
        "content-type": "application/json",
      },
      body: method === "POST" ? "{}" : undefined,
    }),
    env,
    { waitUntil() {} } as any,
  );
  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: res.status, body };
}

describe("活动删除", () => {
  it("已下架活动可删除，同时移除索引、正文与报名记录", async () => {
    const { kv } = await setup("offline");
    const env: any = { PROFILES: kv };
    const res = await call(env, "/api/events/evt1/delete");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(await kv.get("event:evt1")).toBeNull();
    expect(await kv.get("eventreg:evt1")).toBeNull();
    expect(JSON.parse((await kv.get("events:v1")) || "[]")).toEqual([]);
  });

  it("已发布活动不能直接删除", async () => {
    const { kv } = await setup("published");
    const env: any = { PROFILES: kv };
    const res = await call(env, "/api/events/evt1/delete");
    expect(res.status).toBe(400);
    expect(await kv.get("event:evt1")).not.toBeNull();
    expect(JSON.parse((await kv.get("events:v1")) || "[]")).toHaveLength(1);
  });
});

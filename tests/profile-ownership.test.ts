import { describe, expect, it, vi, afterEach } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker from "../worker/index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * 回归：个人主页 / 我的产品遍历大量产品时不能把 KV 子请求打爆。
 *
 * 线上事故（2026-12-18）：/users/<login> 与 /my-products 会对 223 个社区产品 +
 * 192 个目录产品逐个做归属判断，每个历史 handle/邮箱解析要 4~6 次 KV get。
 * 没有请求内缓存时一通请求发出数千次子请求，超过 Workers 单次调用上限，接口
 * 503 → 个人主页空白、我的产品消失。这里用带计数的 KV 复现同样规模数据，
 * 断言接口能正常返回且单次请求的 KV 读取次数保持线性低量级。
 */

class CountingKV {
  data = new Map<string, string>();
  gets = 0;
  puts = 0;

  async get(key: string) {
    this.gets += 1;
    return this.data.has(key) ? this.data.get(key)! : null;
  }

  async put(key: string, value: string) {
    this.puts += 1;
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

function putJSON(kv: CountingKV, key: string, value: any) {
  return kv.put(key, JSON.stringify(value));
}

const UID_ME = "11111111-1111-4111-8111-111111111111";

function makeEnv() {
  const kv = new CountingKV();
  /* 账务 DO 桩：只返回一个固定余额，够 /ads/mine 等读接口使用 */
  const billing = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async () =>
        new Response(JSON.stringify({ ok: true, wallet: { balance: 100, spent: 0, earned: 100 }, ledger: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    }),
  };
  return { kv, env: { PROFILES: kv, BILLING: billing } as any };
}

async function seedCatalogScale(kv: CountingKV) {
  await putJSON(kv, "user:me@example.com", {
    uid: UID_ME,
    email: "me@example.com",
    handle: "me",
    displayName: "Me",
    emailVerified: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    verified: true,
  });
  await putJSON(kv, `uid:${UID_ME}`, {
    uid: UID_ME,
    email: "me@example.com",
    handle: "me",
    legacyEmails: [],
    legacyHandles: [],
  });
  await kv.put("handle:me", "me@example.com");

  /* 30 个其它历史 handle（每个都要通过 handle: → 邮箱 → uid 解析） */
  const others: string[] = [];
  for (let i = 0; i < 30; i += 1) {
    const handle = `dev${i}`;
    const email = `${handle}@example.com`;
    others.push(handle);
    await putJSON(kv, `user:${email}`, {
      uid: `22222222-2222-4222-8222-2222222222${String(i).padStart(2, "0")}`,
      email,
      handle,
      displayName: handle,
      emailVerified: true,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    await kv.put(`handle:${handle}`, email);
  }

  /* 223 个社区产品：与线上一致，全部走历史 submittedBy 归属 */
  const community: any[] = [];
  for (let i = 0; i < 223; i += 1) {
    const mine = i < 3;
    community.push({
      id: `p${i}`,
      slug: `prod-${i}`,
      name: `Product ${i}`,
      icon: "",
      submittedBy: mine ? "me" : others[i % others.length],
      category: "dev-code",
      tags: [],
      publishedAt: "2026-12-01",
      verificationStatus: "unverified",
      isDemo: false,
    });
  }
  await putJSON(kv, "catalog:community:v1", community);

  /* 192 个目录条目：同样用历史 developerLogin 做归属 */
  const index: any[] = [];
  for (let i = 0; i < 192; i += 1) {
    index.push({
      slug: `idx-${i}`,
      name: `Index ${i}`,
      developerLogin: others[i % others.length],
      category: "dev-code",
      tags: [],
      publishedAt: "2026-12-01",
    });
  }
  await putJSON(kv, "catalog:index:v1", index);
}

async function request(env: any, path: string, cookie?: string) {
  const headers: Record<string, string> = { Origin: "https://solhub.work" };
  if (cookie) headers.Cookie = `solhub_session=${cookie}`;
  const res = await worker.fetch(new Request(`https://solhub.work${path}`, { headers }), env, { waitUntil() {} } as any);
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

describe("个人主页 / 我的产品的子请求预算", () => {
  it("/users/<handle> 遍历 223+192 个产品时不会把 KV 子请求打爆", async () => {
    const { env, kv } = makeEnv();
    await seedCatalogScale(kv);
    kv.gets = 0;

    const res = await request(env, "/api/users/me");
    expect(res.status).toBe(200);
    expect(res.body.ok).not.toBe(false);
    expect(res.body.user.login).toBe("me");
    expect(res.body.user.avatar === "" || typeof res.body.user.avatar === "string").toBe(true);
    /* 3 个社区产品 + 可能包含目录条目里归属自己的产品 */
    expect(res.body.products.length).toBeGreaterThanOrEqual(3);
    expect(res.body.productCount).toBe(res.body.products.length);

    /* 30 个历史 handle 各解析一次（每个约 5~7 次 get），远小于 Workers 1000 子请求上限；
       修复前这里是 30 × 223 级别的重复解析，会到数千次 */
    expect(kv.gets).toBeLessThan(120);
  });

  it("/my-products 登录态能正常返回自己的产品，且 KV 读取次数同样受控", async () => {
    const { env, kv } = makeEnv();
    await seedCatalogScale(kv);
    await putJSON(kv, "session:test-session", {
      email: "me@example.com",
      uid: UID_ME,
      handle: "me",
      pwdVersion: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    kv.gets = 0;

    const res = await request(env, "/api/my-products", "test-session");
    expect(res.status).toBe(200);
    const slugs = (res.body.products || []).map((p: any) => p.slug);
    expect(slugs).toContain("prod-0");
    expect(slugs).toContain("prod-1");
    expect(slugs).toContain("prod-2");
    expect(kv.gets).toBeLessThan(120);
  });

  it("/ai/chat 构建用户上下文时子请求同样受控，并正常返回 SSE", async () => {
    const { env, kv } = makeEnv();
    await seedCatalogScale(kv);
    await putJSON(kv, "session:test-session", {
      email: "me@example.com",
      uid: UID_ME,
      handle: "me",
      pwdVersion: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    env.DEEPSEEK_API_KEY = "test-key";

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

    kv.gets = 0;
    const res = await worker.fetch(
      new Request("https://solhub.work/api/ai/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: "solhub_session=test-session",
          Origin: "https://solhub.work",
        },
        body: JSON.stringify({
          messages: [
            { role: "user", content: "你好" },
            { role: "assistant", content: "你好" },
            { role: "user", content: "给我一份上架与推广清单" },
          ],
          locale: "zh",
          focus: "prod-0",
        }),
      }),
      env,
      { waitUntil() {} } as any,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") || "").toContain("text/event-stream");
    const text = await res.text();
    expect(text).toContain('"delta":"ok"');
    expect(text).toContain('"done":true');
    /* 修复前这里会数千次 KV 读取，超过 Workers 单次调用上限直接 503 */
    expect(kv.gets).toBeLessThan(120);
  });

  it("世界页 /arena 与 /bounties 登录态不会重复解析全站归属（KV 读取保持低量级）", async () => {
    for (const path of ["/api/arena", "/api/bounties"]) {
      const { env, kv } = makeEnv();
      await seedCatalogScale(kv);
      await putJSON(kv, "session:test-session", {
        email: "me@example.com",
        uid: UID_ME,
        handle: "me",
        pwdVersion: 0,
        createdAt: "2026-12-01T00:00:00.000Z",
      });
      kv.gets = 0;

      const res = await request(env, path, "test-session");
      expect(res.status).toBe(200);
      expect(res.body.me).toBeTruthy();
      expect(res.body.me.balance).toBe(100);
      expect((res.body.me.products || []).map((p: any) => p.slug)).toContain("prod-0");
      /* 会话/资料/密码 + 目录 + 账务快照，总共十几次读取；修复前是每条产品都重新解析 */
      expect(kv.gets).toBeLessThan(40);
    }
  });

  it("/ads/mine 也能在遍历全站产品时正常返回", async () => {
    const { env, kv } = makeEnv();
    await seedCatalogScale(kv);
    await putJSON(kv, "session:test-session", {
      email: "me@example.com",
      uid: UID_ME,
      handle: "me",
      pwdVersion: 0,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    kv.gets = 0;
    const res = await request(env, "/api/ads/mine", "test-session");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.ads)).toBe(true);
    expect(Array.isArray(res.body.options)).toBe(true);
    expect(res.body.options.map((o: any) => o.slug)).toContain("prod-0");
    expect(kv.gets).toBeLessThan(120);
  });
});

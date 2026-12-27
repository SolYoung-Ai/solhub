import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker from "../worker/index.js";

/** 首页全站流量数据溯源接口（/stats/site）：读 KV 快照，过期时才调 Cloudflare 官方统计。 */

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

const TRACE_KEY = "site:traffic:v1";

function makeEnv(kv: MemoryKV, extra: Record<string, any> = {}) {
  return { PROFILES: kv, CF_ZONE_ID: "zone-test", CF_ANALYTICS_TOKEN: "cf-token", ...extra } as any;
}

async function getSite(env: any) {
  const res = await worker.fetch(
    new Request("https://solhub.work/api/stats/site", {
      headers: { Origin: "https://solhub.work", "User-Agent": "vitest" },
    }),
    env,
    { waitUntil() {} } as any,
  );
  return { status: res.status, body: await res.json() };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("首页全站流量数据溯源（/stats/site）", () => {
  it("快照未过期时直接返回 KV 数据，不请求 Cloudflare", async () => {
    const kv = new MemoryKV();
    const snap = {
      visitors: 17051,
      requests: 255780,
      cachedPercent: 28.9,
      windowDays: 30,
      source: "Cloudflare",
      updatedAt: new Date().toISOString(),
    };
    await kv.put(TRACE_KEY, JSON.stringify(snap));
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await getSite(makeEnv(kv));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, stats: snap });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("没有快照时调用 Cloudflare GraphQL，按 IP 去重并把聚合结果写回 KV", async () => {
    const kv = new MemoryKV();
    const fetchSpy = vi.fn(async (_url: string, init?: any) => {
      const reqBody = JSON.parse(String(init?.body || "{}"));
      expect(String(init?.headers?.Authorization || "")).toBe("Bearer cf-token");
      expect(String(reqBody.query || "")).toContain('zoneTag: "zone-test"');
      return new Response(
        JSON.stringify({
          data: {
            viewer: {
              zones: [
                {
                  c0: [{ dimensions: { clientIp: "1.1.1.1" } }, { dimensions: { clientIp: "2.2.2.2" } }],
                  c1: [{ dimensions: { clientIp: "2.2.2.2" } }, { dimensions: { clientIp: "3.3.3.3" } }],
                  ov: [{ sum: { requests: 12345, bytes: 1000, cachedBytes: 250 } }],
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchSpy);

    const res = await getSite(makeEnv(kv));
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(res.body.ok).toBe(true);
    expect(res.body.stats.visitors).toBe(3);
    expect(res.body.stats.requests).toBe(12345);
    expect(res.body.stats.cachedPercent).toBe(25);
    expect(res.body.stats.windowDays).toBe(30);
    expect(res.body.stats.source).toBe("Cloudflare");
    expect(res.body.stats.history).toHaveLength(1);
    expect(res.body.stats.history[0].visitors).toBe(3);
    expect(res.body.stats.history[0].requests).toBe(12345);
    expect(res.body.stats.history[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const stored = JSON.parse((await kv.get(TRACE_KEY)) || "{}");
    expect(stored.visitors).toBe(3);
    expect(stored.requests).toBe(12345);
    expect(stored.history).toHaveLength(1);
  });

  it("缺少 Cloudflare 令牌或接口失败时返回空统计而不报错", async () => {
    const kv = new MemoryKV();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad gateway", { status: 502 })));

    const res = await getSite(makeEnv(kv, { CF_ANALYTICS_TOKEN: "" }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, stats: null });
  });
});

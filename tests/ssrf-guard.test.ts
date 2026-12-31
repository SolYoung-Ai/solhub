import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker, { lastUserUrls } from "../worker/index.js";

/**
 * SSRF 回归：抓取外部网页时必须逐跳校验重定向。
 *
 * 历史实现用 fetch(redirect: "follow")，首次 URL 校验通过后，302 的落点
 * 不再经过内网判定 —— 一个公网地址可以把 Worker 引到 127.0.0.1 或云元数据
 * 地址上。这里用假 fetch 复现两种跳法，断言内网地址一次都没被请求。
 */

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

const SESSION_ID = "ssrf-session";
const EMAIL = "attacker@example.com";

function makeEnv() {
  const kv = new MemoryKV();
  return {
    kv,
    env: {
      PROFILES: kv,
      ADMIN_EMAILS: "",
    } as any,
  };
}

async function seedSession(kv: MemoryKV) {
  await kv.put(`session:${SESSION_ID}`, JSON.stringify({
    email: EMAIL,
    pwdVersion: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
  }));
  await kv.put(`user:${EMAIL}`, JSON.stringify({
    email: EMAIL,
    handle: "attacker",
    displayName: "Attacker",
    emailVerified: true,
    createdAt: "2026-12-01T00:00:00.000Z",
  }));
  await kv.put(`handle:attacker`, EMAIL);
}

async function postSiteBrief(env: any, payload: Record<string, unknown>) {
  const req = new Request("https://solhub.work/ai/site-brief", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://solhub.work",
      Cookie: `solhub_session=${SESSION_ID}`,
    },
    body: JSON.stringify(payload),
  });
  const res = await worker.fetch(req, env, { waitUntil() {} } as any);
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("抓取网页的 SSRF 防护", () => {
  it("拒绝内网 / 云元数据地址，且不会发出抓取请求", async () => {
    const { kv, env } = makeEnv();
    await seedSession(kv);
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any) => {
      seen.push(String(input?.url || input));
      return new Response("should not be fetched", { status: 200 });
    }));

    const { status, body } = await postSiteBrief(env, { url: "http://169.254.169.254/latest/meta-data/" });
    expect(status).toBe(400);
    expect(String(body.error)).toContain("内网");
    expect(seen).toHaveLength(0);
  });

  it("公网地址 302 到云元数据地址时不跟随", async () => {
    const { kv, env } = makeEnv();
    await seedSession(kv);
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any) => {
      const href = String(input?.url || input);
      seen.push(href);
      if (href.startsWith("https://evil.example/")) {
        return new Response(null, {
          status: 302,
          headers: { Location: "http://169.254.169.254/latest/meta-data/iam/" },
        });
      }
      return new Response("<html><body>metadata</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }));

    const { status, body } = await postSiteBrief(env, { url: "https://evil.example/" });
    expect(status).toBe(422);
    expect(String(body.error)).toContain("内网");
    expect(seen.some((u) => u.includes("169.254.169.254"))).toBe(false);
  });

  it("公网地址多重跳转后落到 127.0.0.1 时同样被挡", async () => {
    const { kv, env } = makeEnv();
    await seedSession(kv);
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any) => {
      const href = String(input?.url || input);
      seen.push(href);
      if (href === "https://evil.example/a") {
        return new Response(null, { status: 301, headers: { Location: "https://evil.example/b" } });
      }
      if (href === "https://evil.example/b") {
        return new Response(null, { status: 307, headers: { Location: "http://127.0.0.1:8080/admin" } });
      }
      return new Response("<html>ok</html>", { status: 200, headers: { "content-type": "text/html" } });
    }));

    const { status } = await postSiteBrief(env, { url: "https://evil.example/a" });
    expect(status).toBe(422);
    expect(seen).not.toContain("http://127.0.0.1:8080/admin");
  });

  it("聊天里的裸域名能识别并自动补 https://", () => {
    expect(lastUserUrls([{ role: "user", content: "帮我分析这个网站：lunasol.work" }])).toEqual([
      "https://lunasol.work",
    ]);
    expect(
      lastUserUrls([{ role: "user", content: "看看 https://foo.com/a 和 bar.dev/x，顺便看 index.html" }]),
    ).toEqual(["https://foo.com/a", "https://bar.dev/x"]);
    expect(lastUserUrls([{ role: "user", content: "这个 index.html 打不开" }])).toEqual([]);
  });

  it("AI 分析接口接受不带协议的裸域名", async () => {
    const { kv, env } = makeEnv();
    await seedSession(kv);
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any) => {
      seen.push(String(input?.url || input));
      return new Response("forbidden", { status: 403 });
    }));

    const { status } = await postSiteBrief(env, { url: "evil.example" });
    expect(status).toBe(422);
    expect(seen[0]).toBe("https://evil.example/");
  });

  it("重定向环不会无限跟随", async () => {
    const { kv, env } = makeEnv();
    await seedSession(kv);
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any) => {
      const href = String(input?.url || input);
      seen.push(href);
      return new Response(null, { status: 302, headers: { Location: "https://evil.example/loop" } });
    }));

    const { status, body } = await postSiteBrief(env, { url: "https://evil.example/loop" });
    expect(status).toBe(422);
    expect(String(body.error)).toContain("重定向次数过多");
    expect(seen.length).toBeLessThanOrEqual(6);
  });
});

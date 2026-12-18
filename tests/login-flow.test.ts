import { describe, expect, it } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker from "../worker/index.js";

/**
 * 回归：未注册邮箱登录不能 500。
 *
 * 线上事故（2026-12-18）：PBKDF2 迭代数曾被提到 60 万，超过 Workers 运行时
 * 100000 的硬上限，导致「不存在账号的等时占位哈希」与新凭据校验全部抛
 * NotSupportedError → 登录接口 500（前端显示「服务端异常」）。同时未注册
 * 邮箱应直接引导到注册（404 + code=account_not_found），而不是报密码错误。
 */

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

function makeEnv() {
  return { PROFILES: new MemoryKV() } as any;
}

async function login(env: any, email: string, password: string) {
  const res = await worker.fetch(
    new Request("https://solhub.work/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://solhub.work" },
      body: JSON.stringify({ email, password }),
    }),
    env,
    { waitUntil() {} } as any,
  );
  return { status: res.status, body: await res.json() };
}

async function pbkdf2(password: string, saltB64: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", iterations: 100000, salt: Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0)) },
    key,
    256,
  );
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

describe("登录：未注册邮箱与老账号", () => {
  it("未注册邮箱返回 account_not_found，而不是 500", async () => {
    const env = makeEnv();
    const res = await login(env, "ghost-12345@example.com", "Abcd123456");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("account_not_found");
    expect(String(res.body.error)).toContain("尚未注册");
  });

  it("老账号（user:* 内 10 万次哈希）密码正确能登录，密码错误返回 bad_credentials", async () => {
    const env = makeEnv();
    const salt = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
    const hash = await pbkdf2("Abcd123456", salt);
    await env.PROFILES.put(
      "user:old@example.com",
      JSON.stringify({
        uid: "33333333-3333-4333-8333-333333333333",
        email: "old@example.com",
        handle: "old",
        displayName: "Old",
        passSalt: salt,
        passHash: hash,
        pwdVersion: 0,
        createdAt: "2026-12-01T00:00:00.000Z",
      }),
    );

    const bad = await login(env, "old@example.com", "WrongPass123");
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe("bad_credentials");

    const ok = await login(env, "old@example.com", "Abcd123456");
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
    expect(typeof ok.body.token).toBe("string");
  });
});

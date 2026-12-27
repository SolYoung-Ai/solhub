import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import worker from "../worker/index.js";

/** 新年活动群发邮件：到点前不发、分批不超额、跳过 *.local 占位地址、已完成不重复。 */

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

const STATE_KEY = "mail:broadcast:new-year-2027:v1";

async function runCron(env: any, cron: string) {
  const waits: Promise<any>[] = [];
  await worker.scheduled({ cron }, env, { waitUntil(p: Promise<any>) { waits.push(p); } } as any);
  await Promise.all(waits);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("新年活动群发邮件（定时分批）", () => {
  it("到点前不发；到点后每批 30 封，跳过 .local，发完标记完成且不重复", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-27T23:00:00.000Z")); // 北京时间 12-28 07:00
    const kv = new MemoryKV();
    const emails = Array.from({ length: 65 }, (_, i) => `user${i + 1}@example.com`);
    emails.push("solhub@official.local");
    await kv.put("profiles:index:v1", JSON.stringify({ v: 1, emails, gh: [], bans: [] }));
    const env: any = {
      PROFILES: kv,
      DM_ACCESS_KEY_ID: "test-id",
      DM_ACCESS_KEY_SECRET: "test-secret",
      DM_SENDER: "noreply@test.local",
      DM_DRY_RUN: "1",
    };

    await runCron(env, "2,4,6,8 0 * * *");
    expect(await kv.get(STATE_KEY)).toBeNull();

    vi.setSystemTime(new Date("2026-12-28T00:01:00.000Z")); // 北京时间 08:01，窗口内
    await runCron(env, "2,4,6,8 0 * * *");
    let state = JSON.parse((await kv.get(STATE_KEY)) || "{}");
    expect(Object.keys(state.sent || {})).toHaveLength(30);
    expect(state.doneAt).toBeUndefined();

    await runCron(env, "2,4,6,8 0 * * *");
    state = JSON.parse((await kv.get(STATE_KEY)) || "{}");
    expect(Object.keys(state.sent || {})).toHaveLength(60);

    await runCron(env, "2,4,6,8 0 * * *");
    state = JSON.parse((await kv.get(STATE_KEY)) || "{}");
    expect(Object.keys(state.sent || {})).toHaveLength(65);
    expect(state.doneAt).toBeTruthy();
    expect(state.sent["solhub@official.local"]).toBeUndefined();
    expect(state.recipients).toBe(65);

    /* 已完成后再跑不会重复发送 */
    const snapshot = JSON.stringify(state.sent);
    await runCron(env, "2,4,6,8 0 * * *");
    state = JSON.parse((await kv.get(STATE_KEY)) || "{}");
    expect(JSON.stringify(state.sent)).toBe(snapshot);
  });
});

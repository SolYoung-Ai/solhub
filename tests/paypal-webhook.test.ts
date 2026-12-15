
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(__dirname, "..", "worker", "index.js"), "utf8");

function extractFn(name: string): any {
  const start = src.indexOf(`function ${name}(`);
  if (start === -1) throw new Error("function not found: " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) break;
    }
  }
  const body = src.slice(start, i + 1);
  return new Function("PAY_TIER_POINTS", "PAYPAL_USD", `${body}; return ${name};`)(PAY_TIER_POINTS, PAYPAL_USD);
}

const PAY_TIER_POINTS = [1000, 3000, 5000];
const PAYPAL_USD: Record<number, number> = { 1000: 2, 3000: 4, 5000: 6 };
const paypalPayerLogin = extractFn("paypalPayerLogin");
const paypalPointsByAmount = extractFn("paypalPointsByAmount");

describe("PayPal webhook 自动入账映射", () => {
  it("金额对应积分档位", () => {
    expect(paypalPointsByAmount("2.00", "USD")).toBe(1000);
    expect(paypalPointsByAmount("4.00", "USD")).toBe(3000);
    expect(paypalPointsByAmount("6.00", "USD")).toBe(5000);
  });
  it("非档位金额与非 USD 不入账", () => {
    expect(paypalPointsByAmount("57.00", "USD")).toBe(0);
    expect(paypalPointsByAmount("2.00", "EUR")).toBe(0);
  });
  it("custom / invoice / payer 邮箱解析", () => {
    expect(paypalPayerLogin({ resource: { custom: "solyoungwork@gmail.com" } })).toBe("solyoungwork@gmail.com");
    expect(paypalPayerLogin({ resource: { invoice_id: "solhub-solyoungwork@gmail.com" } })).toBe("solyoungwork@gmail.com");
    expect(paypalPayerLogin({ resource: { payer: { email_address: "Buyer@Example.com" } } })).toBe("buyer@example.com");
    expect(paypalPayerLogin({ resource: { custom: "" } })).toBe("");
  });
  it("PAYMENT.CAPTURE.COMPLETED 事件能对应用户与积分", () => {
    const ev = {
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: { id: "CAP-123", amount: { value: "2.00", currency_code: "USD" }, custom: "solyoungwork@gmail.com" },
    };
    expect(paypalPayerLogin(ev)).toBe("solyoungwork@gmail.com");
    expect(paypalPointsByAmount(ev.resource.amount.value, ev.resource.amount.currency_code)).toBe(1000);
    expect(PAY_TIER_POINTS).toContain(1000);
    expect(PAYPAL_USD[1000]).toBe(2);
  });
});


describe("PayPal webhook 端到端入账/幂等/退款（内存 KV）", () => {
  it("COMPLETED → 入账 → 重复幂等 → 退款扣回 → 非档位不入账", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "..", "worker", "index.js"), "utf8");
    function fn(name: string): any {
      const start = src.indexOf(`async function ${name}(`) !== -1 ? src.indexOf(`async function ${name}(`) : src.indexOf(`function ${name}(`);
      let i = src.indexOf("{", start), depth = 0;
      for (; i < src.length; i++) { if (src[i] === "{") depth++; else if (src[i] === "}") { depth--; if (!depth) break; } }
      const body = src.slice(start, i + 1);
      return new Function("kvGetJSON","kvPutJSON","walletSnapshot","addPoints","PAY_TIER_POINTS","PAYPAL_USD", `${body}; return ${name};`)(kvGetJSON, kvPutJSON, walletSnapshot, addPoints, [1000,3000,5000], {1000:2,3000:4,5000:6});
    }
    const store = new Map<string, any>();
    const get = (k: string, d: any = null) => JSON.parse(JSON.stringify(store.get(k) ?? d));
    const put = (k: string, v: any) => store.set(k, JSON.parse(JSON.stringify(v)));
    const env: any = { PROFILES: { get: async (k: string) => (store.has(k) ? JSON.stringify(store.get(k)) : null), delete: async (k: string) => store.delete(k) } };
    async function kvGetJSON(_e: any, k: string, d: any) { return get(k, d); }
    async function kvPutJSON(_e: any, k: string, v: any) { put(k, v); }
    async function walletSnapshot(_e: any, sid: string) { return { balance: get(`wallet:${sid}`, { balance: 0 }).balance }; }
    async function addPoints(_e: any, sid: string, amount: number, entry: any) {
      const w = get(`wallet:${sid}`, { balance: 0 }); w.balance += amount; put(`wallet:${sid}`, w);
      const l = get(`wallet:ledger:${sid}`, []); l.unshift({ id: "x" + l.length, amount, ...entry }); put(`wallet:ledger:${sid}`, l);
      return w;
    }
    const helpers = ["paypalPayerLogin", "paypalPointsByAmount", "paypalGrant", "paypalHandleEvent"];
    const srcAll = helpers.map(fn).join("\n");
    const api = new Function("kvGetJSON","kvPutJSON","walletSnapshot","addPoints","PAY_TIER_POINTS","PAYPAL_USD", `${srcAll}; return { paypalHandleEvent };`)(kvGetJSON, kvPutJSON, walletSnapshot, addPoints, [1000,3000,5000], {1000:2,3000:4,5000:6});
    const paypalHandleEvent = api.paypalHandleEvent;
    put("wallet:u@example.com", { balance: 1700 });
    const done = { event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAP-1", amount: { value: "2.00", currency_code: "USD" }, custom: "u@example.com" } };
    const r1 = await paypalHandleEvent(env, done);
    expect(r1.handled).toBe(true);
    expect(get("wallet:u@example.com").balance).toBe(2700);
    expect(get("wallet:ledger:u@example.com")[0].note).toBe("PayPal 充值 1000 积分");
    const r2 = await paypalHandleEvent(env, done);
    expect(r2.dup).toBe(true);
    expect(get("wallet:u@example.com").balance).toBe(2700);
    const r3 = await paypalHandleEvent(env, { event_type: "PAYMENT.CAPTURE.REFUNDED", resource: { id: "CAP-1" } });
    expect(r3.handled).toBe(true);
    expect(get("wallet:u@example.com").balance).toBe(1700);
    const r4 = await paypalHandleEvent(env, { event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAP-2", amount: { value: "57.00", currency_code: "USD" }, custom: "u@example.com" } });
    expect(r4.handled).toBe(false);
  });
});

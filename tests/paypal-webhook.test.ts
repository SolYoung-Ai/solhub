import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(__dirname, "..", "worker", "index.js"), "utf8");

function extractFn(name: string, params: string[], args: any[]): any {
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
  return new Function(...params, `${body}; return ${name};`)(...args);
}

const PAY_TIER_POINTS = [1000, 3000, 5000];
const PAYPAL_USD: Record<number, number> = { 1000: 2, 3000: 4, 5000: 6 };
const UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUid = (value: any) => UID_RE.test(String(value || "").trim());

const paypalPayerLogin = extractFn(
  "paypalPayerLogin",
  ["isUid"],
  [isUid],
);
const paypalPointsByAmount = extractFn(
  "paypalPointsByAmount",
  ["PAY_TIER_POINTS", "PAYPAL_USD"],
  [PAY_TIER_POINTS, PAYPAL_USD],
);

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

  it("custom / invoice / payer 邮箱解析，并支持稳定 UID", () => {
    expect(paypalPayerLogin({ resource: { custom: "solyoungwork@gmail.com" } })).toBe("solyoungwork@gmail.com");
    expect(paypalPayerLogin({ resource: { invoice_id: "solhub-solyoungwork@gmail.com" } })).toBe("solyoungwork@gmail.com");
    expect(paypalPayerLogin({ resource: { payer: { email_address: "Buyer@Example.com" } } })).toBe("buyer@example.com");
    expect(paypalPayerLogin({ resource: { custom: "11111111-1111-4111-8111-111111111111" } })).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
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

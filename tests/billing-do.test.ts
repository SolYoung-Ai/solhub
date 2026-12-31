import { describe, expect, it } from "vitest";
// @ts-ignore 被测 Worker 模块保持纯 JavaScript，Vitest 直接转译导入。
import { SolHubBilling } from "../worker/billing.js";

function clone<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

class MemoryStorage {
  private data = new Map<string, any>();
  private queue: Promise<void> = Promise.resolve();
  failPutKey = "";

  async get(key: string) {
    return clone(this.data.get(key));
  }

  async put(key: string, value: any) {
    if (key === this.failPutKey) throw new Error("injected storage failure");
    this.data.set(key, clone(value));
  }

  async delete(key: string) {
    return this.data.delete(key);
  }

  transaction<T>(callback: (txn: any) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const snapshot = new Map<string, any>();
      for (const [key, value] of this.data) snapshot.set(key, clone(value));
      try {
        return await callback(this);
      } catch (error) {
        this.data = snapshot;
        throw error;
      }
    });
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }
}

function setup() {
  const storage = new MemoryStorage();
  const billing = new SolHubBilling({ storage }, {});
  return { billing, storage };
}

async function call(billing: any, payload: Record<string, any>) {
  const response = await billing.fetch(new Request("https://billing.internal/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }));
  return { status: response.status, body: await response.json() };
}

async function ok(billing: any, payload: Record<string, any>) {
  const result = await call(billing, payload);
  expect(result.status).toBe(200);
  expect(result.body.ok).toBe(true);
  return result.body;
}

function redeemRecord(code: string, points = 100) {
  return {
    code,
    points,
    createdAt: "2026-12-17T00:00:00.000Z",
    createdBy: "admin",
    used: false,
    usedBy: "",
    usedAt: "",
  };
}

describe("SolHubBilling adjust", () => {
  it("永久幂等、参数冲突、余额不足与 clamp 重试", async () => {
    const { billing, storage } = await setup();
    const seed = {
      action: "adjust",
      uid: "u1",
      amount: 100,
      opId: "seed",
      entry: { type: "grant", ref: "welcome", note: "初始积分" },
    };
    const first = await ok(billing, seed);
    expect(first).toMatchObject({ applied: 100, dup: false, wallet: { balance: 100, earned: 100 } });

    const duplicate = await ok(billing, seed);
    expect(duplicate).toMatchObject({ applied: 100, dup: true, wallet: first.wallet });

    const conflict = await call(billing, {
      ...seed,
      entry: { type: "grant", ref: "another-order", note: "初始积分" },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ ok: false, code: "OP_CONFLICT" });

    const insufficient = await call(billing, {
      action: "adjust",
      uid: "u1",
      amount: -101,
      opId: "too-much",
      entry: { type: "spend", ref: "order-1" },
    });
    expect(insufficient.status).toBe(402);
    expect(insufficient.body.code).toBe("INSUFFICIENT_POINTS");

    const clampPayload = {
      action: "adjust",
      uid: "u1",
      amount: -150,
      opId: "clamped-debit",
      clamp: true,
      entry: { type: "spend", ref: "order-2" },
    };
    const clamped = await ok(billing, clampPayload);
    expect(clamped).toMatchObject({ applied: -100, dup: false, wallet: { balance: 0, spent: 100 } });
    const clampedRetry = await ok(billing, clampPayload);
    expect(clampedRetry).toMatchObject({ applied: -100, dup: true, wallet: clamped.wallet });

    const snapshot = await ok(billing, { action: "snapshot", uid: "u1" });
    expect(snapshot.wallet.balance).toBe(0);
    expect(snapshot.ledger).toHaveLength(2);
    expect(await storage.get("op:u1:too-much")).toBeUndefined();
  });
});

describe("SolHubBilling PayPal", () => {
  it("walletList 只读返回指定钱包余额，不创建缺失账户", async () => {
    const { billing, storage } = await setup();
    await ok(billing, {
      action: "adjust",
      uid: "u-list",
      amount: 321,
      opId: "list-seed",
      entry: { type: "grant", ref: "seed" },
    });
    const res = await ok(billing, { action: "walletList", uids: ["u-list", "u-missing"] });
    expect(res.wallets).toEqual({ "u-list": 321, "u-missing": 0 });
    expect(await storage.get("wallet:u-missing")).toBeUndefined();
  });

  it("入账、重复入账、交易冲突与重复退款均不会重复改余额", async () => {
    const { billing, storage } = await setup();
    const grant = {
      action: "paypalGrant",
      uid: "buyer",
      points: 1000,
      txn: "CAP-1",
      note: "PayPal 充值",
    };
    const granted = await ok(billing, grant);
    expect(granted).toMatchObject({ dup: false, wallet: { balance: 1000, earned: 1000 } });

    await ok(billing, {
      action: "adjust",
      uid: "buyer",
      amount: -600,
      opId: "purchase",
      entry: { type: "spend", ref: "product-1" },
    });
    const duplicateGrant = await ok(billing, grant);
    expect(duplicateGrant).toMatchObject({ dup: true, wallet: { balance: 400 } });

    const conflict = await call(billing, { ...grant, uid: "someone-else" });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("PAYMENT_CONFLICT");

    const refunded = await ok(billing, { action: "paypalRefund", captureId: "CAP-1" });
    expect(refunded).toMatchObject({
      handled: true,
      uid: "buyer",
      points: -400,
      txn: "CAP-1",
      dup: false,
      wallet: { balance: 0, spent: 600 },
    });

    await ok(billing, {
      action: "adjust",
      uid: "buyer",
      amount: 200,
      opId: "after-refund",
      entry: { type: "grant", ref: "admin" },
    });
    const duplicateRefund = await ok(billing, { action: "paypalRefund", captureId: "CAP-1" });
    expect(duplicateRefund).toMatchObject({
      handled: true,
      points: -400,
      dup: true,
      wallet: { balance: 200 },
    });

    const ledger = await storage.get("ledger:buyer");
    expect(ledger.filter((entry: any) => entry.ref === "paypal:refund:CAP-1")).toHaveLength(1);
  });
});

describe("SolHubBilling OPCPay", () => {
  it("交付重试幂等，旧流水防重，且没有 pending 也能交付", async () => {
    const { billing } = await setup();
    const begun = await ok(billing, {
      action: "opcpayBegin",
      uid: "u1",
      idem: "consume-1",
      amount: 500,
    });
    expect(begun).toMatchObject({
      created: true,
      pending: { stage: "consume", idem: "consume-1", amount: 500 },
    });

    const existing = await ok(billing, {
      action: "opcpayBegin",
      uid: "u1",
      idem: "consume-new",
      amount: 900,
    });
    expect(existing).toMatchObject({ created: false, pending: begun.pending });

    const delivered = await ok(billing, {
      action: "opcpayDeliver",
      uid: "u1",
      idem: "consume-1",
      amount: 500,
    });
    expect(delivered).toMatchObject({ added: 500, dup: false, wallet: { balance: 500 } });
    const retry = await ok(billing, {
      action: "opcpayDeliver",
      uid: "u1",
      idem: "consume-1",
      amount: 500,
    });
    expect(retry).toMatchObject({ added: 500, dup: true, wallet: { balance: 500 } });
    expect((await ok(billing, { action: "opcpayState", uid: "u1" })).pending).toBeNull();

    const withoutPending = await ok(billing, {
      action: "opcpayDeliver",
      uid: "u1",
      idem: "consume-2",
      amount: 200,
    });
    expect(withoutPending).toMatchObject({ added: 200, dup: false, wallet: { balance: 700 } });

    const legacy = {
      sources: [{
        sid: "legacy-user",
        wallet: { balance: 40, spent: 0, earned: 40 },
        ledger: [{
          id: "old-delivery",
          at: "2026-12-01T00:00:00.000Z",
          amount: 300,
          type: "recharge",
          ref: "opcpay:old-consume",
        }],
      }],
    };
    const oldDelivery = await ok(billing, {
      action: "opcpayDeliver",
      uid: "legacy-user",
      idem: "old-consume",
      amount: 300,
      legacy,
    });
    expect(oldDelivery).toMatchObject({ added: 300, dup: true, wallet: { balance: 40 } });
    const oldSnapshot = await ok(billing, { action: "snapshot", uid: "legacy-user" });
    expect(oldSnapshot.ledger).toHaveLength(1);
  });
});

describe("SolHubBilling redeem", () => {
  it("两个用户并发兑换同码仅一个成功，错误不泄露 usedBy", async () => {
    const { billing, storage } = await setup();
    const code = "SHUB-AAAA-BBBB";
    await ok(billing, { action: "redeemCreate", records: [redeemRecord(code)] });

    const results = await Promise.all([
      call(billing, { action: "redeem", uid: "alice", code }),
      call(billing, { action: "redeem", uid: "bob", code }),
    ]);
    const successes = results.filter((result) => result.status === 200);
    const failures = results.filter((result) => result.status === 409);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(successes[0].body).toMatchObject({ ok: true, points: 100, code, wallet: { balance: 100 } });
    expect(failures[0].body).toMatchObject({ ok: false, code: "REDEEM_USED", used: true });
    expect(failures[0].body.usedBy).toBeUndefined();

    const winner = results[0].status === 200 ? "alice" : "bob";
    expect(JSON.stringify(failures[0].body)).not.toContain(winner);
    expect((await storage.get(`redeem:${code}`)).usedBy).toBe(winner);
    expect((await ok(billing, { action: "snapshot", uid: winner })).wallet.balance).toBe(100);
    const loser = winner === "alice" ? "bob" : "alice";
    expect((await ok(billing, { action: "snapshot", uid: loser })).wallet.balance).toBe(0);
  });

  it("兑换写 op 失败时回滚兑换码、索引、钱包与流水", async () => {
    const { billing, storage } = await setup();
    const code = "SHUB-CCCC-DDDD";
    await ok(billing, { action: "redeemCreate", records: [redeemRecord(code)] });
    await ok(billing, { action: "snapshot", uid: "alice" });
    const beforeWallet = await storage.get("wallet:alice");
    const beforeLedger = await storage.get("ledger:alice");

    storage.failPutKey = `op:alice:redeem:${code}`;
    const failed = await call(billing, { action: "redeem", uid: "alice", code });
    expect(failed.status).toBe(500);
    expect(failed.body).toMatchObject({ ok: false, code: "INTERNAL_ERROR" });
    storage.failPutKey = "";

    expect((await storage.get(`redeem:${code}`)).used).toBe(false);
    expect((await storage.get("redeem:index"))[0].used).toBe(false);
    expect(await storage.get("wallet:alice")).toEqual(beforeWallet);
    expect(await storage.get("ledger:alice")).toEqual(beforeLedger);
    expect(await storage.get(`op:alice:redeem:${code}`)).toBeUndefined();

    const retry = await ok(billing, { action: "redeem", uid: "alice", code });
    expect(retry).toMatchObject({ points: 100, wallet: { balance: 100 } });
    expect((await storage.get(`redeem:${code}`)).used).toBe(true);
  });
});

describe("SolHubBilling 迁移边界与冲突校验", () => {
  it("legacyGrant 参数不一致时拒绝，合法旧交易只导入不发分且不能再改归属", async () => {
    const { billing, storage } = await setup();
    const legacy = { sources: [{ sid: "old-u1", wallet: { balance: 40, spent: 0, earned: 40 }, ledger: [] }] };
    const mismatch = await call(billing, {
      action: "paypalGrant",
      uid: "u1",
      points: 100,
      txn: "T1",
      legacy,
      legacyGrant: { uid: "someone-else", sid: "someone-else", points: 100, txn: "T1" },
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.code).toBe("PAYMENT_CONFLICT");
    expect(await storage.get("pp:grant:T1")).toBeUndefined();
    expect(await storage.get("wallet:u1")).toBeUndefined();

    const imported = await ok(billing, {
      action: "paypalGrant",
      uid: "u1",
      points: 100,
      txn: "T1",
      legacy,
      legacyGrant: { uid: "u1", sid: "u1", points: 100, txn: "T1" },
    });
    expect(imported).toMatchObject({ dup: true, wallet: { balance: 40 } });
    const retry = await ok(billing, { action: "paypalGrant", uid: "u1", points: 100, txn: "T1", legacy });
    expect(retry).toMatchObject({ dup: true, wallet: { balance: 40 } });

    const otherState = await call(billing, { action: "paypalState", uid: "u2", txn: "T1" });
    expect(otherState.status).toBe(409);
    expect(otherState.body.code).toBe("PAYMENT_CONFLICT");
  });

  it("余额为 0 的退款只落退款幂等标记，不写 0 流水", async () => {
    const { billing, storage } = await setup();
    await ok(billing, { action: "paypalGrant", uid: "u1", points: 100, txn: "T2" });
    await ok(billing, {
      action: "adjust",
      uid: "u1",
      amount: -100,
      opId: "spent",
      entry: { type: "spend", ref: "item" },
    });
    const refunded = await ok(billing, { action: "paypalRefund", captureId: "T2" });
    expect(refunded).toMatchObject({ handled: true, points: 0, dup: false, wallet: { balance: 0 } });
    expect(await storage.get("pp:refund:T2")).toMatchObject({ uid: "u1", points: 0 });
    const ledger = await storage.get("ledger:u1");
    expect(ledger.some((entry: any) => entry.ref === "paypal:refund:T2")).toBe(false);
    const again = await ok(billing, { action: "paypalRefund", captureId: "T2" });
    expect(again).toMatchObject({ handled: true, points: 0, dup: true, wallet: { balance: 0 } });
  });

  it("旧 OPCPay pending 首次导入为消费状态，交付后不再被旧值重新导入", async () => {
    const { billing } = await setup();
    const legacyPending = { stage: "consume", idem: "legacy-opc-1", amount: 300 };
    const first = await ok(billing, { action: "opcpayState", uid: "u1", legacyPending });
    expect(first.pending).toEqual(legacyPending);
    const delivered = await ok(billing, { action: "opcpayDeliver", uid: "u1", idem: "legacy-opc-1", amount: 300 });
    expect(delivered).toMatchObject({ added: 300, dup: false, wallet: { balance: 300 } });
    const after = await ok(billing, { action: "opcpayState", uid: "u1", legacyPending });
    expect(after.pending).toBeNull();
  });
});

describe("SolHubBilling taskClaims", () => {
  it("任务领取记录可以写入、读取与清除", async () => {
    const { billing } = await setup();
    const claims = { avatar: { at: "2026-12-19T00:00:00.000Z", points: 50 } };
    await ok(billing, { action: "taskClaimsSet", sid: "u1", claims });
    const got = await ok(billing, { action: "taskClaimsGet", sid: "u1" });
    expect(got).toMatchObject({ migrated: true, claims });
    await ok(billing, { action: "taskClaimsClear", sid: "u1" });
    const cleared = await ok(billing, { action: "taskClaimsGet", sid: "u1" });
    expect(cleared).toMatchObject({ migrated: false, claims: {} });
  });
});

describe("SolHubBilling bounty escrow", () => {
  it("同一反馈只发一次奖，名额扣完即止，关闭退款也只退一次", async () => {
    const { billing } = await setup();
    await ok(billing, {
      action: "adjust",
      uid: "owner",
      amount: 1000,
      opId: "seed-owner",
      entry: { type: "grant", ref: "seed" },
    });
    const claim = {
      action: "bountyClaim",
      uid: "reply1",
      bountyId: "b1",
      replyId: "r1",
      slots: 1,
      remaining: 1,
      acceptedReplies: [],
      payout: 90,
      note: "悬赏反馈被采纳",
    };
    const first = await ok(billing, claim);
    expect(first).toMatchObject({ payout: 90, remaining: 0, wallet: { balance: 90 } });
    const dup = await call(billing, claim);
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("BOUNTY_ALREADY_PAID");

    const noSlot = await call(billing, { ...claim, uid: "reply2", replyId: "r2" });
    expect(noSlot.status).toBe(409);
    expect(noSlot.body.code).toBe("BOUNTY_NO_SLOTS");

    const close = {
      action: "bountyClose",
      uid: "owner",
      bountyId: "b1",
      slots: 1,
      remaining: 1,
      acceptedReplies: ["r1"],
      unit: 100,
      note: "关闭悬赏退回",
    };
    const closed = await ok(billing, close);
    expect(closed).toMatchObject({ refund: 0, dup: false });
    const again = await ok(billing, close);
    expect(again).toMatchObject({ refund: 0, dup: true });
  });

  it("托管退款只退实际支付且尚未赔付的积分", async () => {
    const { billing } = await setup();
    await ok(billing, {
      action: "adjust",
      uid: "owner-paid",
      amount: 600,
      opId: "seed-paid-owner",
      entry: { type: "grant", ref: "seed" },
    });
    /* 5 × 200 = 1000，实际支付 600；关闭只应退 600 */
    const closed = await ok(billing, {
      action: "bountyClose",
      uid: "owner-paid",
      bountyId: "b-paid",
      slots: 5,
      remaining: 5,
      acceptedReplies: [],
      unit: 200,
      walletPaid: 600,
      paidOut: 0,
      note: "close",
    });
    expect(closed).toMatchObject({ refund: 600, wallet: { balance: 1200 } });
  });

  it("先采纳再关闭时不会把已赔付积分重复退给发布者", async () => {
    const { billing } = await setup();
    await ok(billing, {
      action: "adjust",
      uid: "owner-part",
      amount: 600,
      opId: "seed-part-owner",
      entry: { type: "grant", ref: "seed" },
    });
    const claim = await ok(billing, {
      action: "bountyClaim",
      uid: "worker1",
      bountyId: "b-part",
      replyId: "r1",
      slots: 5,
      remaining: 5,
      acceptedReplies: [],
      unit: 200,
      walletPaid: 600,
      paidOut: 0,
      payout: 180,
      note: "accept",
    });
    expect(claim).toMatchObject({ payout: 180, remaining: 4 });
    const closed = await ok(billing, {
      action: "bountyClose",
      uid: "owner-part",
      bountyId: "b-part",
      slots: 5,
      remaining: 5,
      acceptedReplies: [],
      unit: 200,
      walletPaid: 600,
      paidOut: 0,
      note: "close",
    });
    /* 现金 600 − 已赔 180 = 420，不能退 800 或 1000 */
    expect(closed).toMatchObject({ refund: 420, wallet: { balance: 1020 } });
  });

  it("关闭时按剩余名额退托管积分，重复关闭不再退款", async () => {
    const { billing } = await setup();
    await ok(billing, {
      action: "adjust",
      uid: "owner2",
      amount: 500,
      opId: "seed-owner2",
      entry: { type: "grant", ref: "seed" },
    });
    const close = {
      action: "bountyClose",
      uid: "owner2",
      bountyId: "b2",
      slots: 3,
      remaining: 2,
      acceptedReplies: [],
      unit: 200,
      note: "关闭悬赏退回",
    };
    const closed = await ok(billing, close);
    expect(closed).toMatchObject({ refund: 400, dup: false, wallet: { balance: 900 } });
    const again = await ok(billing, close);
    expect(again).toMatchObject({ refund: 0, dup: true });
    const snap = await ok(billing, { action: "snapshot", uid: "owner2" });
    expect(snap.wallet.balance).toBe(900);
  });
});

describe("SolHubBilling budget", () => {
  it("同一桶达到上限后拒绝，不同桶互不影响", async () => {
    const { billing } = await setup();
    const hit = (key: string) => ok(billing, { action: "budget", key, windowSec: 3600, max: 2 });
    expect(await hit("reg:dev:a")).toMatchObject({ allowed: true });
    expect(await hit("reg:dev:a")).toMatchObject({ allowed: true });
    const blocked = await hit("reg:dev:a");
    expect(blocked).toMatchObject({ allowed: false });
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(await hit("reg:dev:b")).toMatchObject({ allowed: true });
  });
});

describe("SolHubBilling loginAttempt", () => {
  it("账号连续失败达到上限后被挡，登录成功会重置账号计数", async () => {
    const { billing } = await setup();
    const attempt = (email: string, ip = "1.2.3.4") =>
      ok(billing, { action: "loginAttempt", email, ip, acctMax: 3, ipMax: 10, windowSec: 900 });
    await attempt("u@example.com");
    await attempt("u@example.com");
    const third = await attempt("u@example.com");
    expect(third).toMatchObject({ blocked: false });
    const fourth = await ok(billing, { action: "loginAttempt", email: "u@example.com", ip: "1.2.3.4", acctMax: 3, ipMax: 10, windowSec: 900 });
    expect(fourth).toMatchObject({ blocked: true, scope: "account" });
    await ok(billing, { action: "loginSuccess", email: "u@example.com", ip: "1.2.3.4" });
    const afterWin = await ok(billing, { action: "loginAttempt", email: "u@example.com", ip: "1.2.3.4", acctMax: 3, ipMax: 10, windowSec: 900 });
    expect(afterWin).toMatchObject({ blocked: false });
  });

  it("单 IP 多次尝试会被全局限流", async () => {
    const { billing } = await setup();
    for (let i = 0; i < 3; i += 1) {
      const r = await ok(billing, { action: "loginAttempt", email: `x${i}@example.com`, ip: "9.9.9.9", acctMax: 50, ipMax: 3, windowSec: 900 });
      expect(r.blocked).toBe(false);
    }
    const blocked = await ok(billing, { action: "loginAttempt", email: "x9@example.com", ip: "9.9.9.9", acctMax: 50, ipMax: 3, windowSec: 900 });
    expect(blocked).toMatchObject({ blocked: true, scope: "ip" });
  });
});

describe("SolHubBilling purgeAccount", () => {
  it("注销时清掉钱包与流水", async () => {
    const { billing, storage } = await setup();
    await ok(billing, {
      action: "adjust",
      uid: "u-purge",
      amount: 300,
      opId: "seed",
      entry: { type: "grant", ref: "seed" },
    });
    expect((await storage.get("wallet:u-purge")).balance).toBe(300);
    await ok(billing, { action: "purgeAccount", uid: "u-purge" });
    expect(await storage.get("wallet:u-purge")).toBeUndefined();
    expect(await storage.get("ledger:u-purge")).toBeUndefined();
    const snap = await ok(billing, { action: "snapshot", uid: "u-purge" });
    expect(snap.wallet.balance).toBe(0);
  });
});

describe("SolHubBilling vcode quota", () => {
  it("并发抢占不会超发，跨天重置，失败退回后可再次占用", async () => {
    const { billing, storage } = await setup();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call(billing, {
        action: "vcodeClaim",
        day: "2026-12-17",
        dailyBudget: 3,
        totalBudget: 10,
      })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(3);
    expect(results.filter((r) => r.status === 429 && r.body.code === "VCODE_DAILY_LIMIT")).toHaveLength(3);
    expect(await storage.get("vcode:quota")).toMatchObject({ d: "2026-12-17", day: 3, total: 3 });

    const released = await ok(billing, { action: "vcodeRelease", day: "2026-12-17" });
    expect(await storage.get("vcode:quota")).toMatchObject({ day: 2, total: 2 });
    expect(released.ok).toBe(true);

    const nextDay = await ok(billing, {
      action: "vcodeClaim",
      day: "2026-12-18",
      dailyBudget: 3,
      totalBudget: 10,
    });
    expect(nextDay).toMatchObject({ day: 1, total: 3 });

    const totalLimited = await call(billing, {
      action: "vcodeClaim",
      day: "2026-12-19",
      dailyBudget: 100,
      totalBudget: 3,
    });
    expect(totalLimited.status).toBe(429);
    expect(totalLimited.body.code).toBe("VCODE_TOTAL_LIMIT");
  });
});

describe("SolHubBilling legacy wallet migration", () => {
  it("旧钱包冲突时 409 且不写入；一致钱包只求同不求和并按 id/内容去重流水", async () => {
    const { billing, storage } = await setup();
    const conflicting = {
      sources: [
        { sid: "old-a", wallet: { balance: 10, spent: 2, earned: 12 }, ledger: [] },
        { sid: "old-b", wallet: { balance: 20, spent: 2, earned: 22 }, ledger: [] },
      ],
    };
    const conflict = await call(billing, { action: "snapshot", uid: "u1", legacy: conflicting });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("WALLET_CONFLICT");
    expect(await storage.get("wallet:u1")).toBeUndefined();
    expect(await storage.get("ledger:u1")).toBeUndefined();

    const duplicateByContent = { at: "2026-12-01T00:00:00.000Z", amount: 20, type: "grant" };
    const consistent = {
      sources: [
        {
          sid: "old-a",
          wallet: { balance: 30, spent: 2, earned: 32 },
          ledger: [
            { id: "same-id", at: "2026-12-02T00:00:00.000Z", amount: 10, type: "grant" },
            duplicateByContent,
          ],
        },
        {
          sid: "old-b",
          wallet: { balance: 30, spent: 2, earned: 32 },
          ledger: [
            { id: "same-id", at: "2026-11-01T00:00:00.000Z", amount: 999, type: "grant" },
            duplicateByContent,
          ],
        },
      ],
    };
    const snapshot = await ok(billing, { action: "snapshot", uid: "u1", legacy: consistent });
    expect(snapshot.wallet).toMatchObject({ balance: 30, spent: 2, earned: 32 });
    expect(snapshot.ledger).toHaveLength(2);
    expect(snapshot.ledger[0]).toMatchObject({ id: "same-id", amount: 10 });
    expect(snapshot.ledger[1]).toEqual(duplicateByContent);
  });
});

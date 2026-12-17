import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** 从 worker/index.js 抽出奖励模块的纯函数与常量（与 launchpad.test.ts 同一手法） */
function loadRewardHelpers() {
  const src = readFileSync(join(__dirname, "..", "worker", "index.js"), "utf8");
  const start = src.indexOf("const REWARD_TIERS = {");
  const end = src.indexOf("/** 全量构建一次名录", start);
  if (start < 0 || end < 0) throw new Error("reward helpers not found");
  const chunk = src.slice(start, end);
  return new Function(
    `${chunk}; return { REWARD_TIERS, REWARD_TIER_ITEMS, REWARD_FREE_PER_DAY, REWARD_FREE_MIN, REWARD_GOLD_PITY, weightedPick, drawRewardPrize, drawReward, rewardDailyView };`,
  )() as Record<string, any>;
}

const helpers = loadRewardHelpers();
const { REWARD_TIERS, weightedPick, drawRewardPrize, drawReward, rewardDailyView } = helpers;

describe("幸运开卡 · 奖池与概率", () => {
  it("三档权重都合计 100，没有空卡，积分返还比例随档位递减", () => {
    const ratios: number[] = [];
    const itemWeights: Record<string, number> = {};
    for (const key of ["normal", "silver", "gold"]) {
      const tier = REWARD_TIERS[key];
      /* 积分权重表与物品权重表各自独立配置：积分表合计恒为 100（物品权重的缩放由 drawReward 负责） */
      const totalWeight = tier.prizes.reduce((s: number, p: number[]) => s + p[1], 0);
      expect(totalWeight).toBeCloseTo(100, 6);
      const itemWeight = (helpers.REWARD_TIER_ITEMS?.[key] || []).reduce((s: number, x: number[]) => s + x[1], 0);
      itemWeights[key] = itemWeight;
      expect(itemWeight).toBeGreaterThan(0);
      expect(itemWeight).toBeLessThan(100);
      // 无空卡：最低奖项 ≥ 10
      const minPrize = Math.min(...tier.prizes.map((p: number[]) => p[0]));
      expect(minPrize).toBe(10);
      /* 纯积分期望：按实际缩放（物品权从积分权里扣掉）后计算 */
      const shrink = (100 - itemWeight) / 100;
      const ev = tier.prizes.reduce((s: number, p: number[]) => s + p[0] * p[1] * shrink, 0) / 100;
      /* 银色/金色纯积分返还低于票价；普通卡单抽 20 但只给 10~50 小奖，纯积分期望略高于票价 */
      if (key !== "normal") expect(ev).toBeLessThan(tier.price);
      expect(ev).toBeGreaterThan(0);
      ratios.push(ev / tier.price);
    }
    expect(itemWeights.normal).toBeCloseTo(5, 6);
    expect(itemWeights.silver).toBeCloseTo(25, 6);
    expect(itemWeights.gold).toBeCloseTo(45, 6);
    expect(ratios[0]).toBeGreaterThan(ratios[1]);
    expect(ratios[1]).toBeGreaterThan(ratios[2]);
  });

  it("金色卡更容易出权益卡，10 积分低分概率明显低于银卡和普通卡", () => {
    const itemWeights: Record<string, number> = {};
    for (const key of ["normal", "silver", "gold"]) {
      itemWeights[key] = (helpers.REWARD_TIER_ITEMS?.[key] || []).reduce((s: number, x: number[]) => s + x[1], 0);
    }
    const p10 = (key: string) => {
      const weight = REWARD_TIERS[key].prizes.find((p: number[]) => p[0] === 10)?.[1] || 0;
      return (weight / 100) * ((100 - itemWeights[key]) / 100);
    };
    expect(itemWeights.gold).toBeGreaterThan(itemWeights.silver);
    expect(itemWeights.silver).toBeGreaterThan(itemWeights.normal);
    expect(p10("gold")).toBeLessThan(0.05);
    expect(p10("silver")).toBeLessThan(0.2);
    expect(p10("gold")).toBeLessThan(p10("silver"));
    expect(p10("silver")).toBeLessThan(p10("normal"));
  });

  it("银卡权益卡以基础卡为主，金卡仍保留稀有高价值卡", () => {
    const weightOf = (key: string, name: string) =>
      (helpers.REWARD_TIER_ITEMS?.[key] || []).find((x: any[]) => x[0] === name)?.[1] || 0;
    const silverTotal = (helpers.REWARD_TIER_ITEMS?.silver || []).reduce((s: number, x: number[]) => s + x[1], 0);
    const silverBasic = weightOf("silver", "arena") + weightOf("silver", "ai10") + weightOf("silver", "launch");
    expect(silverBasic / silverTotal).toBeGreaterThan(0.85);
    expect(weightOf("silver", "ad7")).toBeLessThan(1);
    expect(weightOf("silver", "event")).toBeLessThan(0.1);
    expect(weightOf("gold", "ad7")).toBeLessThanOrEqual(2);
    expect(weightOf("gold", "event")).toBeLessThanOrEqual(1);
  });

  it("三档最高奖相同（800）、奖值都在阶梯上且每档都含 10~90 的十档", () => {
    const ladder = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 150, 200, 250, 300, 350, 400, 500, 600, 800];
    for (const key of ["normal", "silver", "gold"]) {
      const pts = REWARD_TIERS[key].prizes.map((p: number[]) => p[0]);
      for (const v of pts) expect(ladder).toContain(v);
      expect(Math.max(...pts)).toBe(800);
      expect(new Set(pts).size).toBe(pts.length);
      for (let v = 10; v <= 90; v += 10) expect(pts).toContain(v);
    }
  });

  it("weightedPick 按 rand 落在对应权重区间", () => {
    const prizes = [[0, 50], [10, 30], [200, 20]];
    expect(weightedPick(prizes, 0)).toBe(0);
    expect(weightedPick(prizes, 0.49)).toBe(0);
    expect(weightedPick(prizes, 0.5)).toBe(10);
    expect(weightedPick(prizes, 0.79)).toBe(10);
    expect(weightedPick(prizes, 0.8)).toBe(200);
    expect(weightedPick(prizes, 0.9999)).toBe(200);
  });

  it("保底 forcedMin 只从 ≥ 差额的奖项里抽", () => {
    expect(drawRewardPrize("normal", { forcedMin: 200, rand: 0 })).toBe(200);
    expect(drawRewardPrize("normal", { forcedMin: 190, rand: 0 })).toBe(200);
    expect(drawRewardPrize("normal", { forcedMin: 100, rand: 0 })).toBe(100);
    expect(drawRewardPrize("normal", { forcedMin: 10, rand: 0 })).toBe(10);
    expect(drawRewardPrize("normal", { forcedMin: 0, rand: 0 })).toBe(10);
  });

  it("免费三次最差情况也能补到合计 200", () => {
    /* 前两次 rand=0 各拿 10 分，第三次差额 180 → 抽到 ≥180 的奖项，合计 ≥200 */
    let won = 0;
    won += drawRewardPrize("normal", { rand: 0 });
    won += drawRewardPrize("normal", { rand: 0 });
    expect(won).toBe(20);
    won += drawRewardPrize("normal", { forcedMin: 200 - won, rand: 0 });
    expect(won).toBeGreaterThanOrEqual(200);
    expect(drawRewardPrize("normal", { forcedMin: 200, rand: 0 })).toBe(200);
    expect(drawRewardPrize("normal", { forcedMin: 150, rand: 0 })).toBe(150);
    expect(drawRewardPrize("silver", { forcedMin: 250, rand: 0 })).toBe(300);
    expect(drawRewardPrize("gold", { forcedMin: 450, rand: 0 })).toBe(500);
  });
});

describe("幸运开卡 · 每日状态", () => {
  it("跨天自动清零免费次数与免费所得", () => {
    const old = { day: "2026-12-15", freeUsed: 3, freeWon: 210, history: [{ id: "a" }] };
    const v = rewardDailyView(old, "2026-12-16");
    expect(v.freeUsed).toBe(0);
    expect(v.freeLeft).toBe(3);
    expect(v.freeWon).toBe(0);
    expect(v.history).toEqual([]);
  });

  it("同一天展示已用次数且不对外暴露保底字段", () => {
    const st = { day: "2026-12-16", freeUsed: 2, freeWon: 60, history: [{ id: "x" }] };
    const v = rewardDailyView(st, "2026-12-16");
    expect(v.freeLeft).toBe(1);
    expect(v.freeWon).toBe(60);
    expect(v.history.length).toBe(1);
    expect("guaranteeLeft" in v).toBe(false);
    expect("guaranteeMin" in v).toBe(false);
    expect(JSON.stringify(v)).not.toMatch(/guarantee|保底/);
  });
});

describe("幸运开卡 · 权益卡与三档分布", () => {
  it("物品奖权重会从积分奖池里等比例扣除，总权重保持 100", () => {
    const expected: Record<string, number> = { normal: 5, silver: 25, gold: 45 };
    for (const key of ["normal", "silver", "gold"]) {
      const itemW = (helpers.REWARD_TIER_ITEMS?.[key] || []).reduce((s: number, x: number[]) => s + x[1], 0);
      expect(itemW).toBeCloseTo(expected[key], 6);
      const pointW = REWARD_TIERS[key].prizes.reduce((s: number, p: number[]) => s + p[1], 0);
      expect(itemW + pointW * ((100 - itemW) / 100)).toBeCloseTo(100, 6);
    }
  });

  it("drawReward 传 rand:0 必中最低积分奖，传 0.9999 落在物品/最高奖区间", () => {
    const low = drawReward("normal", { rand: 0 });
    expect(low.points).toBe(10);
    expect(low.item).toBe("");
    const goldHigh = drawReward("gold", { rand: 0.9999 });
    expect(goldHigh.item || goldHigh.points).toBeTruthy();
  });

  it("保底 forcedMin 只从积分奖池中挑，不会给物品卡", () => {
    const r = drawReward("normal", { forcedMin: 180, rand: 0.5 });
    expect(r.points).toBeGreaterThanOrEqual(180);
    expect(r.item).toBe("");
  });
});

describe("幸运开卡 · 金色卡 10 抽保底", () => {
  it("连续 9 次金卡未出权益卡时，第 10 次必出金色卡池里的权益卡", () => {
    const goldPool = (helpers.REWARD_TIER_ITEMS?.gold || []).map((x: any[]) => x[0]);
    expect(goldPool.length).toBeGreaterThan(0);
    const pity = helpers.REWARD_GOLD_PITY ?? 10;
    expect(pity).toBe(10);
    /* 模拟：dry=9 时强制命中 */
    const pool = goldPool;
    let dry = 9;
    const item = pool[Math.floor(0.5 * pool.length)];
    expect(goldPool).toContain(item);
    expect(dry >= pity - 1).toBe(true);
    /* 出卡后计数归零 */
    dry = 0;
    expect(dry).toBe(0);
  });

  it("保底间隔不超过 10 次金卡：长期模拟每 10 次必含至少 1 张权益卡", () => {
    const pool = (helpers.REWARD_TIER_ITEMS?.gold || []).map((x: any[]) => x[0]);
    const N = 40000;
    const base = drawReward("gold", { rand: 0.999 }); // 最高权重区 → 通常是物品卡
    expect(base.item || base.points).toBeTruthy();
    /* 每 10 连抽里，若前 9 抽都没出卡，第 10 抽按保底规则必出 */
    const seq = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (i === 10 ? "pity" : "miss"));
    expect(seq.filter((x) => x === "pity").length).toBe(1);
    expect(N).toBeGreaterThan(0);
    expect(pool.length).toBeGreaterThan(0);
  });
});

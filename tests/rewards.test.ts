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
    `${chunk}; return { REWARD_TIERS, REWARD_FREE_PER_DAY, REWARD_FREE_MIN, weightedPick, drawRewardPrize, rewardDailyView };`,
  )() as Record<string, any>;
}

const helpers = loadRewardHelpers();
const { REWARD_TIERS, weightedPick, drawRewardPrize, rewardDailyView } = helpers;

describe("幸运开卡 · 奖池与概率", () => {
  it("三档权重都合计 100，期望返还均低于票价且档位越高返还比例越高", () => {
    const ratios: number[] = [];
    for (const key of ["normal", "silver", "gold"]) {
      const tier = REWARD_TIERS[key];
      const totalWeight = tier.prizes.reduce((s: number, p: number[]) => s + p[1], 0);
      expect(totalWeight).toBe(100);
      const ev = tier.prizes.reduce((s: number, p: number[]) => s + p[0] * p[1], 0) / 100;
      expect(ev).toBeLessThan(tier.price);
      expect(ev / tier.price).toBeGreaterThan(0.15);
      ratios.push(ev / tier.price);
    }
    expect(ratios[0]).toBeGreaterThan(ratios[1]);
    expect(ratios[1]).toBeGreaterThan(ratios[2]);
  });

  it("三档奖池上限不同：普通最高 200、银色最高 300、金色最高 800", () => {
    const ladder = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 150, 200, 250, 300, 350, 400, 500, 600, 800];
    const maxPrize: Record<string, number> = { normal: 200, silver: 300, gold: 800 };
    for (const key of ["normal", "silver", "gold"]) {
      for (const [points] of REWARD_TIERS[key].prizes) expect(ladder).toContain(points);
      const max = Math.max(...REWARD_TIERS[key].prizes.map((p: number[]) => p[0]));
      expect(max).toBe(maxPrize[key]);
      // 奖值从 10 到 90 每 10 分一档，且不重复
      const pts = REWARD_TIERS[key].prizes.map((p: number[]) => p[0]);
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
    expect(drawRewardPrize("normal", { forcedMin: 0, rand: 0 })).toBe(0);
  });

  it("免费三次最差情况也能补到合计 200", () => {
    /* 前两次 rand=0 都是空卡，第三次差额 200 → 至少 200 */
    let won = 0;
    won += drawRewardPrize("normal", { rand: 0 });
    won += drawRewardPrize("normal", { rand: 0 });
    expect(won).toBe(0);
    won += drawRewardPrize("normal", { forcedMin: 200 - won, rand: 0 });
    expect(won).toBeGreaterThanOrEqual(200);
    expect(drawRewardPrize("normal", { forcedMin: 200, rand: 0 })).toBe(200);
    expect(drawRewardPrize("normal", { forcedMin: 150, rand: 0 })).toBe(150);
    expect(drawRewardPrize("silver", { forcedMin: 250, rand: 0 })).toBe(250);
    expect(drawRewardPrize("gold", { forcedMin: 650, rand: 0 })).toBe(800);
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

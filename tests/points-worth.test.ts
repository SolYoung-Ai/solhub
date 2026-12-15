
import { describe, it, expect } from "vitest";
import { pointsWorth, POINT_COSTS } from "../src/lib/points-worth";

describe("积分价值换算（档位卡底部说明）", () => {
  it("1000 积分", () => {
    expect(pointsWorth(1000)).toEqual({ aiAnalyze: 20, listing: 10, chat: 100, adWeeks: 1, eventWeeks: 2 });
  });
  it("3000 积分", () => {
    expect(pointsWorth(3000)).toEqual({ aiAnalyze: 60, listing: 30, chat: 300, adWeeks: 5, eventWeeks: 6 });
  });
  it("5000 积分", () => {
    expect(pointsWorth(5000)).toEqual({ aiAnalyze: 100, listing: 50, chat: 500, adWeeks: 8, eventWeeks: 10 });
  });
  it("价格口径与后端一致", () => {
    expect(POINT_COSTS).toEqual({ listing: 100, aiAnalyze: 50, chatMsg: 10, adWeek: 600, eventWeek: 500 });
  });
  it("非法输入返回 0", () => {
    expect(pointsWorth(-5)).toEqual({ aiAnalyze: 0, listing: 0, chat: 0, adWeeks: 0, eventWeeks: 0 });
    expect(pointsWorth(0)).toEqual({ aiAnalyze: 0, listing: 0, chat: 0, adWeeks: 0, eventWeeks: 0 });
  });
});

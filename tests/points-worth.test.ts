
import { describe, it, expect } from "vitest";
import { pointsWorth, POINT_COSTS } from "../src/lib/points-worth";

describe("积分价值换算（档位卡底部说明）", () => {
  it("1000 积分", () => {
    expect(pointsWorth(1000)).toEqual({ aiAnalyze: 100, listing: 5, chat: 100, adWeeks: 0, eventWeeks: 2 });
  });
  it("3000 积分", () => {
    expect(pointsWorth(3000)).toEqual({ aiAnalyze: 300, listing: 15, chat: 300, adWeeks: 1, eventWeeks: 6 });
  });
  it("5000 积分", () => {
    expect(pointsWorth(5000)).toEqual({ aiAnalyze: 500, listing: 25, chat: 500, adWeeks: 2, eventWeeks: 10 });
  });
  it("价格口径与后端一致", () => {
    expect(POINT_COSTS).toEqual({ listing: 200, aiAnalyze: 10, chatMsg: 10, adWeek: 1800, eventWeek: 500 });
  });
  it("非法输入返回 0", () => {
    expect(pointsWorth(-5)).toEqual({ aiAnalyze: 0, listing: 0, chat: 0, adWeeks: 0, eventWeeks: 0 });
    expect(pointsWorth(0)).toEqual({ aiAnalyze: 0, listing: 0, chat: 0, adWeeks: 0, eventWeeks: 0 });
  });
});

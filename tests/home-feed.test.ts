import { describe, expect, it } from "vitest";
import {
  selectRecentProducts,
  relativeDayLabel,
  pickWeeklyIssue,
  shanghaiToday,
} from "@/lib/home-feed";
import { weeklyIssues } from "@/data/weekly-picks";
import { products } from "@/data/products";

const item = (slug: string, publishedAt: string) => ({ slug, publishedAt });

describe("home feed helpers", () => {
  it("formats relative day labels in all locales", () => {
    expect(relativeDayLabel("2027-01-01", "2027-01-01", "zh")).toBe("今天");
    expect(relativeDayLabel("2026-12-31", "2027-01-01", "zh")).toBe("昨天");
    expect(relativeDayLabel("2026-12-30", "2027-01-01", "zh")).toBe("2 天前");
    expect(relativeDayLabel("2026-12-31", "2027-01-01", "en")).toBe("Yesterday");
    expect(relativeDayLabel("2026-12-30", "2027-01-01", "en")).toBe("2 days ago");
    expect(relativeDayLabel("2026-12-31", "2027-01-01", "ja")).toBe("昨日");
    expect(relativeDayLabel("2026-12-31", "2027-01-01", "ko")).toBe("어제");
    expect(relativeDayLabel("2026-12-31", "2027-01-01", "zh-tw")).toBe("昨天");
  });

  it("shows today's items when present", () => {
    const list = [
      item("a", "2027-01-01"),
      item("b", "2027-01-01"),
      item("c", "2026-12-31"),
    ];
    const out = selectRecentProducts(list, "2027-01-01", 8);
    expect(out.mode).toBe("today");
    expect(out.todayCount).toBe(2);
    expect(out.items.map((x) => x.slug)).toEqual(["a", "b", "c"]);
  });

  it("falls back to the latest two dates when today has none", () => {
    const list = [
      item("new1", "2026-12-31"),
      item("new2", "2026-12-31"),
      item("mid1", "2026-12-30"),
      item("mid2", "2026-12-30"),
      item("old", "2026-12-29"),
    ];
    const out = selectRecentProducts(list, "2027-01-01", 3);
    expect(out.mode).toBe("recent");
    expect(out.todayCount).toBe(0);
    expect(out.windowDates).toEqual(["2026-12-31", "2026-12-30"]);
    expect(out.items.map((x) => x.slug)).toEqual(["new1", "new2", "mid1"]);
  });

  it("mixes both of the latest two days when the newest day has plenty", () => {
    const list = [
      ...Array.from({ length: 8 }, (_, i) => item(`new${i}`, "2026-12-31")),
      ...Array.from({ length: 8 }, (_, i) => item(`mid${i}`, "2026-12-30")),
      item("old", "2026-12-29"),
    ];
    const out = selectRecentProducts(list, "2027-01-01", 8);
    expect(out.mode).toBe("recent");
    expect(out.items).toHaveLength(8);
    expect(out.items.slice(0, 4).map((x) => x.publishedAt)).toEqual([
      "2026-12-31",
      "2026-12-31",
      "2026-12-31",
      "2026-12-31",
    ]);
    expect(out.items.slice(4).map((x) => x.publishedAt)).toEqual([
      "2026-12-30",
      "2026-12-30",
      "2026-12-30",
      "2026-12-30",
    ]);
    expect(out.items.some((x) => x.slug === "old")).toBe(false);
  });

  it("picks the issue covering today, otherwise the latest past issue", () => {
    const issues = [
      { weekStart: "2026-12-28", weekEnd: "2027-01-03", id: "w1" },
      { weekStart: "2026-12-21", weekEnd: "2026-12-27", id: "w2" },
    ];
    const current = pickWeeklyIssue(issues, "2027-01-01");
    expect(current?.issue.id).toBe("w1");
    expect(current?.isCurrent).toBe(true);
    const after = pickWeeklyIssue(issues, "2027-01-05");
    expect(after?.issue.id).toBe("w1");
    expect(after?.isCurrent).toBe(false);
  });

  it("weekly picks reference 5-8 real verified products published in the issue week", () => {
    const bySlug = new Map(products.map((p) => [p.slug, p]));
    expect(weeklyIssues.length).toBeGreaterThanOrEqual(2);
    for (const issue of weeklyIssues) {
      expect(issue.weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(issue.weekEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(issue.weekStart < issue.weekEnd).toBe(true);
      expect(issue.picks.length).toBeGreaterThanOrEqual(5);
      expect(issue.picks.length).toBeLessThanOrEqual(8);
      expect(new Set(issue.picks).size).toBe(issue.picks.length);
      for (const slug of issue.picks) {
        const p = bySlug.get(slug);
        expect(p, `${issue.weekStart} pick ${slug} should exist`).toBeTruthy();
        expect(p?.verificationStatus).toBe("verified");
        const date = (p?.publishedAt || "").slice(0, 10);
        expect(
          date >= issue.weekStart && date <= issue.weekEnd,
          `${slug} should be published within ${issue.weekStart}..${issue.weekEnd}`,
        ).toBe(true);
      }
    }
  });

  it("shanghaiToday returns a YYYY-MM-DD date", () => {
    expect(shanghaiToday(new Date("2026-12-31T16:30:00Z"))).toBe("2027-01-01");
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** 从 worker/index.js 抽出纯函数做测试（与 paypal-webhook.test.ts 同一手法） */
function loadWorkerHelpers(names: string[]) {
  const src = readFileSync(join(__dirname, "..", "worker", "index.js"), "utf8");
  const chunks = names.map((name) => {
    const start = src.indexOf(`function ${name}(`) !== -1 ? src.indexOf(`function ${name}(`) : src.indexOf(`const ${name} =`);
    if (start < 0) throw new Error(`not found: ${name}`);
    let i = src.indexOf("{", start);
    if (src.slice(start, i).includes("=>")) {
      /* 箭头函数：截到分号 */
      const end = src.indexOf(";", start);
      return src.slice(start, end + 1);
    }
    let depth = 0;
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") {
        depth--;
        if (!depth) break;
      }
    }
    return src.slice(start, i + 1);
  });
  const body = chunks.join("\n");
  return new Function(
    "ARENA_TZ_OFFSET",
    "ARENA_WEEK_MS",
    "BOUNTY_FEE_RATE",
    `${body}; return { ${names.join(", ")} };`,
  )(8 * 3600 * 1000, 7 * 24 * 3600 * 1000, 0.1) as Record<string, any>;
}

const { arenaWeekOf, bountyPayout, sortLaunchItems } = loadWorkerHelpers([
  "arenaWeekOf",
  "bountyPayout",
  "sortLaunchItems",
]);

describe("arenaWeekOf · 北京时间周一切周", () => {
  it("周三落在本周一 00:00（+08）开始的那期", () => {
    const w = arenaWeekOf(Date.parse("2026-12-16T01:08:00+08:00"));
    expect(w.key).toBe("2026-12-14");
    expect(w.startAt).toBe("2026-12-13T16:00:00.000Z");
    expect(w.endAt).toBe("2026-12-20T16:00:00.000Z");
    expect(w.endMs - w.startMs).toBe(7 * 24 * 3600 * 1000);
  });

  it("周一 00:00 整点进入新一期", () => {
    expect(arenaWeekOf(Date.parse("2026-12-21T00:00:00+08:00")).key).toBe("2026-12-21");
  });

  it("周日 23:59:59.999 仍属于上一期", () => {
    expect(arenaWeekOf(Date.parse("2026-12-20T23:59:59.999+08:00")).key).toBe("2026-12-14");
  });
});

describe("bountyPayout · 反馈者到手 90%", () => {
  it("50 / 100 / 200 分别到手 45 / 90 / 180", () => {
    expect(bountyPayout(50)).toBe(45);
    expect(bountyPayout(100)).toBe(90);
    expect(bountyPayout(200)).toBe(180);
  });
  it("非法金额不产生负数", () => {
    expect(bountyPayout(0)).toBe(0);
    expect(bountyPayout(undefined)).toBe(0);
  });
});

describe("sortLaunchItems · 发射台排序", () => {
  it("助推中排最前（新买的靠前），其余按收录时间新到旧，同日按加入顺序倒序", () => {
    const items = [
      { slug: "old", publishedAt: "2026-12-01", order: 0, boost: null },
      { slug: "new", publishedAt: "2026-12-11", order: 1, boost: null },
      { slug: "sameA", publishedAt: "2026-12-11", order: 2, boost: null },
      {
        slug: "boostA",
        publishedAt: "2026-11-01",
        order: 3,
        boost: { hours: 12, startAt: "2026-12-15T10:00:00Z", endAt: "2026-12-16T10:00:00Z" },
      },
      {
        slug: "boostB",
        publishedAt: "2026-11-02",
        order: 4,
        boost: { hours: 48, startAt: "2026-12-15T12:00:00Z", endAt: "2026-12-17T12:00:00Z" },
      },
    ];
    expect(sortLaunchItems(items).map((x: any) => x.slug)).toEqual([
      "boostB",
      "boostA",
      "sameA",
      "new",
      "old",
    ]);
  });
});

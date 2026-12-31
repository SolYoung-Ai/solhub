/**
 * 首页「本周精选」编辑精选配置。
 *
 * 第一版用构建期静态数据，不写 KV、不接赞助、不改产品页自然排名：
 * - 每期按自然周（周一至周日，北京时间）归档，最新的期放最前面；
 * - picks 的顺序就是展示排名，编辑按主题代表性、信息完整度与可访问性人工排序；
 * - 产品卡片上的图标、核验状态、一句话介绍、分类与标签都从现有产品数据读取。
 */
export interface WeeklyIssue {
  /** 周一，YYYY-MM-DD */
  weekStart: string;
  /** 周日，YYYY-MM-DD */
  weekEnd: string;
  /** 按排名从高到低的产品 slug，每期 5–8 个 */
  picks: string[];
}

export const weeklyIssues: WeeklyIssue[] = [
  {
    weekStart: "2026-12-28",
    weekEnd: "2027-01-03",
    picks: [
      "noto-sans-markdown",
      "norisynth",
      "tower-of-hn",
      "dither",
      "fairway",
      "callgeist",
    ],
  },
  {
    weekStart: "2026-12-21",
    weekEnd: "2026-12-27",
    picks: [
      "nyc-overworld",
      "solidcraft",
      "flynote",
      "turtle-noir",
      "zr",
      "hey-mint",
    ],
  },
  {
    weekStart: "2026-12-14",
    weekEnd: "2026-12-20",
    picks: [
      "wisdom-table",
      "tabretake",
      "eva-type",
      "google-maps-driving-simulator",
      "math-3-0",
      "femto",
    ],
  },
];

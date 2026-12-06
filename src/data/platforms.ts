/**
 * AI 分析可选的投放平台。
 *
 * key 必须与后端 worker/index.js 的 AI_PLATFORMS 完全一致：
 * 后端只认白名单，前端多写一个会被静默丢掉，用户就会看到「明明选了却没方案」。
 */

export interface PlatformMeta {
  id: string;
  zh: string;
  en: string;
  /** 选平台时的一句话提示：这个平台适合发什么 */
  hintZh: string;
  hintEn: string;
  /** 结果卡片标题前的小圆点颜色（纯静态 class，避免运行时拼字符串被 purge） */
  dot: string;
}

export const platforms: PlatformMeta[] = [
  {
    id: "xiaohongshu",
    zh: "小红书",
    en: "Xiaohongshu",
    hintZh: "体验分享、场景种草",
    hintEn: "Lifestyle notes, first-person",
    dot: "bg-[#ff2e4d]",
  },
  {
    id: "x",
    zh: "X / Twitter",
    en: "X / Twitter",
    hintZh: "英文圈、独立开发者聚集",
    hintEn: "Indie hackers, English audience",
    dot: "bg-foreground",
  },
  {
    id: "jike",
    zh: "即刻",
    en: "Jike",
    hintZh: "产品圈、口语化短帖",
    hintEn: "Product crowd, casual posts",
    dot: "bg-[#ffe411]",
  },
  {
    id: "weibo",
    zh: "微博",
    en: "Weibo",
    hintZh: "热点话题、短平快",
    hintEn: "Trending topics, short",
    dot: "bg-[#e6162d]",
  },
  {
    id: "douyin",
    zh: "抖音",
    en: "Douyin",
    hintZh: "30 秒口播脚本",
    hintEn: "30s spoken script",
    dot: "bg-[#161823]",
  },
  {
    id: "bilibili",
    zh: "B 站",
    en: "Bilibili",
    hintZh: "视频标题 + 简介",
    hintEn: "Video title + description",
    dot: "bg-[#fb7299]",
  },
  {
    id: "linkedin",
    zh: "LinkedIn",
    en: "LinkedIn",
    hintZh: "英文职场、B 端客户",
    hintEn: "B2B and professional",
    dot: "bg-[#0a66c2]",
  },
  {
    id: "producthunt",
    zh: "Product Hunt",
    en: "Product Hunt",
    hintZh: "英文发布日、拿首批用户",
    hintEn: "Launch day, first users",
    dot: "bg-[#da552f]",
  },
  {
    id: "instagram",
    zh: "Instagram",
    en: "Instagram",
    hintZh: "视觉产品、英文 caption",
    hintEn: "Visual products, captions",
    dot: "bg-[#c13584]",
  },
];

export const platformMap: Record<string, PlatformMeta> = Object.fromEntries(
  platforms.map((p) => [p.id, p]),
);

/** 最多同时选几个：后端也限 3，多选会让单次模型输出被截断 */
export const PLATFORM_LIMIT = 3;

export function platformName(id: string, en: boolean): string {
  const p = platformMap[id];
  if (!p) return id;
  return en ? p.en : p.zh;
}

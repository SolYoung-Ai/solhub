/**
 * 产品分类（两级）
 * =================
 *
 * 2026-12-10 重做。原来 16 个一级分类混着三种维度，筛了等于没筛：
 *  - 有的是「用途」（效率工具 / AI 工具）
 *  - 有的是「受众」（创作者工具）
 *  - 有的是「素材形态」（设计素材 / 模板与组件 / 动效与着色器 / AI 设计素材），
 *    本质都是设计资源，却被拆成四个并列项
 *  - 还有 7 个分类只有 1~4 个产品（网页档案 2 个、AI 设计素材 1 个、服务 1 个），
 *    点进去基本就是空页面
 *
 * 现在统一按「它是做什么用的」分一级，一级之下再分二级。一级只保证方向一致，
 * 二级才是真正拿来点的粒度。2026-12-24 再精简为 7 个一级 × 24 个二级
 *（做图工具并入在线工具，个人主页并入设计，增长营销并入效率，「娱乐」改「趣味」），
 * 最小的一类也有 2 个产品，不会再出现「点进去只有一个」的分类。
 *
 * 为什么不设「SaaS」这个分类：SaaS 是收费模式（Notion 是 SaaS，ChatGPT 也是），
 * 不是用途。把订阅制产品堆在一起，对「我想找什么」这个问题没有帮助。
 * 需要区分形态时用列表页顶部的「网站 / 工具」筛选，那才是正交的维度。
 */

export interface ProductCategory {
  slug: string;
  /** 一级分类 slug，对应 productGroups */
  group: string;
  name: string;
  nameEn: string;
  description: string;
}

export interface ProductGroup {
  slug: string;
  name: string;
  nameEn: string;
  description: string;
}

/** 一级分类：按「做什么用」切，顺序即筛选条的展示顺序 */
export const productGroups: ProductGroup[] = [
  { slug: "ai", name: "AI", nameEn: "AI", description: "对话、智能体、AI 生成与提示词工具。" },
  { slug: "design", name: "设计", nameEn: "Design", description: "灵感、组件、素材与动效。" },
  { slug: "create", name: "创作", nameEn: "Create", description: "影像、音频与练习工具。" },
  { slug: "dev", name: "开发", nameEn: "Dev", description: "环境托管与代码质量。" },
  { slug: "work", name: "效率", nameEn: "Productivity", description: "文档、写作、协作与增长营销。" },
  { slug: "utility", name: "在线工具", nameEn: "Utilities", description: "网络、计算、账号清理与做图这类在线小工具。" },
  { slug: "fun", name: "趣味", nameEn: "Fun", description: "探索、游戏与测试。" },
];

export const productCategories: ProductCategory[] = [
  /* ---------- AI ---------- */
  { slug: "ai-chat", group: "ai", name: "AI 对话与搜索", nameEn: "AI chat & search", description: "问答、联网搜索与结构化计算，打开就能问。" },
  { slug: "ai-agent", group: "ai", name: "AI 智能体", nameEn: "AI agents", description: "让 AI 自己执行任务：给它一台机器、一套工作流，或检测你的站对它友不友好。" },
  { slug: "ai-create", group: "ai", name: "AI 生成", nameEn: "AI generation", description: "用一句话生成游戏、界面或素材。" },
  { slug: "ai-tools", group: "ai", name: "AI 效率与提示词", nameEn: "AI efficiency & prompts", description: "提示词、图像分析与通用 AI 小工具。" },

  /* ---------- 设计 ---------- */
  { slug: "design-inspiration", group: "design", name: "灵感与画廊", nameEn: "Inspiration", description: "真实网站、界面与页脚的灵感画廊，找方向用。" },
  { slug: "design-ui", group: "design", name: "组件与模板", nameEn: "UI kits & templates", description: "能直接拿来做项目的组件库、网站模板与页面区块。" },
  { slug: "design-assets", group: "design", name: "素材与图标", nameEn: "Assets & icons", description: "图片、图标、背景、渐变与字体。" },
  { slug: "design-motion", group: "design", name: "动效与着色器", nameEn: "Motion & shaders", description: "滚动动效、WebGL 着色器与逐帧录制的交互灵感。" },

  /* ---------- 创作 ---------- */
  { slug: "create-video", group: "create", name: "视频与影像", nameEn: "Video & image", description: "剪辑、动效视频、上架图与影像参数。" },
  { slug: "create-audio", group: "create", name: "音频与音乐", nameEn: "Audio & music", description: "采样、音色、练习与合成器。" },
  { slug: "create-practice", group: "create", name: "练习与参考", nameEn: "Practice", description: "给手练习用的参考素材与模拟器。" },

  /* ---------- 开发 ---------- */
  { slug: "dev-env", group: "dev", name: "环境与托管", nameEn: "Env & hosting", description: "代码托管、在线运行、域名与部署。" },
  { slug: "dev-code", group: "dev", name: "代码与质量", nameEn: "Code & quality", description: "正则、命令行、代码影响分析与数据查询。" },

  /* ---------- 效率 ---------- */
  { slug: "work-docs", group: "work", name: "文档与文件", nameEn: "Docs & files", description: "压缩、转换、签名与版本比对这类处理文件的工具。" },
  { slug: "work-write", group: "work", name: "写作与翻译", nameEn: "Writing & translation", description: "翻译、语法检查、润色与写作辅助。" },
  { slug: "work-flow", group: "work", name: "协作与个人管理", nameEn: "Workflow", description: "笔记、看板、白板与把生活和工作管起来的系统。" },

  /* ---------- 在线工具 ---------- */
  { slug: "design-tool", group: "utility", name: "做图工具", nameEn: "Design tools", description: "在线出图、配色、抠图与排版辅助。" },
  { slug: "util-net", group: "utility", name: "网络与安全", nameEn: "Network & security", description: "测速、查泄露、扫毒、看服务是否挂掉、临时邮箱。" },
  { slug: "util-calc", group: "utility", name: "计算器", nameEn: "Calculators", description: "面向具体行业的换算与估算工具。" },
  { slug: "util-social", group: "utility", name: "社交账号工具", nameEn: "Social tools", description: "导出、清理与批量删除自己的社交内容。" },

  /* ---------- 趣味 ---------- */
  { slug: "fun-explore", group: "fun", name: "趣味探索", nameEn: "Explore", description: "地球、火星、老网页与别人的窗外。" },
  { slug: "fun-play", group: "fun", name: "游戏与互动", nameEn: "Games", description: "打开就能玩的小游戏与互动玩具。" },
  { slug: "fun-test", group: "fun", name: "测试与测评", nameEn: "Quizzes", description: "心理、人格与自我评估。" },

  /* ---------- 个人主页 / 增长营销（原「个人与增长」并入设计 / 效率） ---------- */
  { slug: "personal-site", group: "design", name: "个人主页", nameEn: "Personal sites", description: "个人数字空间、作品集与个人宣言。" },
  { slug: "personal-growth", group: "work", name: "增长与营销", nameEn: "Growth", description: "账号数据、市场情报与面向投资人的材料。" },
];

/** 历史分类别名合并：category=ai 与旧版 ai-tools 统一归到「AI 效率与提示词」 */
const CATEGORY_ALIASES: Record<string, string> = {
  ai: "ai-tools",
  "ai-tools": "ai-tools",
};
export function normalizeCategory(slug: string): string {
  return CATEGORY_ALIASES[slug] || slug;
}

export function productCategoryName(slug: string): string {
  return productCategories.find((c) => c.slug === slug)?.name ?? slug;
}

/** 某个一级分类下的二级分类，按定义顺序返回 */
export function categoriesOfGroup(group: string): ProductCategory[] {
  return productCategories.filter((c) => c.group === group);
}

/** 二级分类 → 一级分类；未知 slug 返回 undefined，由调用方兜底 */
export function groupOfCategory(slug: string): string | undefined {
  return productCategories.find((c) => c.slug === slug)?.group;
}

/**
 * 产品分类（区别于工具分类：产品分类描述「产品属于什么领域」，
 * 工具分类描述「工具属于什么用途」）。与 products.ts 的 category 字段对应。
 */
export const productCategories: { slug: string; name: string; description: string }[] = [
  { slug: "creator-space", name: "个人数字空间", description: "个人网站、作品集与数字档案。" },
  { slug: "services", name: "设计与服务", description: "网站搭建、品牌与商业合作等服务。" },
  { slug: "ai-tools", name: "AI 工具", description: "借助 AI 能力的产品与工具。" },
  { slug: "productivity", name: "效率工具", description: "帮助更高效完成工作的产品。" },
  { slug: "creator-tools", name: "创作者工具", description: "面向影像、设计与内容创作者的装备。" },
  { slug: "fun-tools", name: "趣味工具", description: "测试、娱乐与轻量交互产品。" },
  { slug: "growth-marketing", name: "增长营销", description: "获客、推广与增长相关产品。" },
  { slug: "design-tools", name: "设计工具", description: "视觉与设计相关产品。" },
  { slug: "ui-galleries", name: "界面灵感库", description: "收集真实产品界面、CTA 与页脚的灵感画廊。" },
  { slug: "motion-effects", name: "动效与着色器", description: "滚动动效、WebGL 着色器与可复用的动态素材。" },
  { slug: "ai-design", name: "AI 设计素材", description: "喂给 AI 的设计参考、提示词与规范文件。" },
  { slug: "ui-kits", name: "模板与组件", description: "可直接复用的网站模板、React 组件与页面区块。" },
  { slug: "design-assets", name: "设计素材", description: "背景、渐变、纹理与图标等视觉素材。" },
  { slug: "dev-tools", name: "开发工具", description: "代码托管、在线编程与调试类工具。" },
  { slug: "web-utilities", name: "在线工具", description: "检测、安全、临时邮箱与文本分享等实用工具。" },
  { slug: "web-archives", name: "网页档案", description: "归档与回看互联网历史内容的站点。" },
];

export function productCategoryName(slug: string): string {
  return productCategories.find((c) => c.slug === slug)?.name ?? slug;
}

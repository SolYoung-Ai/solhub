import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";

// 部署路径适配：
// - 自定义域名根路径部署（如 https://solyoung.top/）：BASE_PATH=/ 或不设置
// - GitHub Pages 项目站点（如 https://SolYoung-work.github.io/solhub/）：BASE_PATH=/solhub/
// GitHub Actions 工作流会自动计算 BASE_PATH，本地开发默认 "/"
const SITE = process.env.ASTRO_SITE ?? "https://solhub.work";
const BASE = process.env.BASE_PATH ?? "/";

/* 不进 sitemap 的页面：后台、登录/注册、个人中心、表单页。
 * 这些页面在 <meta robots> 里已经标了 noindex，若同时又出现在 sitemap 里，
 * 等于一边告诉搜索引擎「别收录」、一边主动提交地址，是自相矛盾的信号；
 * 后台地址（/guanli/）更不该出现在公开的 sitemap 中。 */
const SITEMAP_EXCLUDE = [
  "/admin/",
  "/guanli/",
  "/account/",
  "/login/",
  "/forgot-password/",
  "/my-submissions/",
  "/submit/",
  "/u/",
];

const sitemapFilter = (page) => {
  try {
    const path = new URL(page).pathname;
    /* 去掉 base 前缀与语言前缀后再比对，/en/login/ 与 /login/ 一并排除 */
    const rest = BASE !== "/" && path.startsWith(BASE) ? path.slice(BASE.length - 1) : path;
    const normalized = rest.replace(/^\/en(?=\/|$)/, "") || "/";
    const withSlash = normalized.endsWith("/") ? normalized : `${normalized}/`;
    return !SITEMAP_EXCLUDE.includes(withSlash);
  } catch {
    return true;
  }
};

export default defineConfig({
  site: SITE,
  base: BASE,
  output: "static",
  trailingSlash: "always",
  compressHTML: true,
  /* 样式走外链 /_astro/*.css，不再逐页内联。
   *
   * 当初内联是为了绕开 GitHub Pages：国内没有边缘节点，一个 20KB 的
   * global.css 实测要 2.8–3.1s 才返回首字节，HTML 到了样式没到，浏览器一直白屏。
   *
   * 现在站已经迁到 Cloudflare Pages，CSS 和 HTML 从同一个边缘节点出，且
   * /_astro/* 带内容哈希、走 _headers 里的 immutable 一年缓存 ——
   * 外链反而更划算：首次渲染只多一次同源往返（几十毫秒），之后每个页面
   * 都命中本地缓存，白屏换成了「样式复用」。省下的是每页 23KB gzip 的
   * 重复传输：首页 HTML 从 60KB 降到 37KB 左右，国内移动网络下的差别很明显。 */
  build: { inlineStylesheets: "auto" },
  integrations: [react(), sitemap({ filter: sitemapFilter })],
  vite: {
    plugins: [tailwindcss()],
  },
});

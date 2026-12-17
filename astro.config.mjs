import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs/promises";
import path from "node:path";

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

/**
 * 给首屏 island 的组件 JS 补 modulepreload。
 *
 * Astro 的 island 是「浏览器执行 client.js（或 astro-island 自定义元素）后，
 * 才按 component-url 动态 import 组件」。国内到 Cloudflare 边缘的 RTT 是 200ms 起，
 * 这条「先发现、再下载」的串行链等于白付 1–2 个 RTT。
 *
 * 这里在构建完成后，把 client="load"（首屏必定水合）的 island 脚本
 * 提前写成 <link rel="modulepreload">，让浏览器解析到 <head> 就开始下载；
 * client:idle / client:visible 的 island 不 preload —— 它们本来就该晚点来，
 * 提前抢带宽反而拖慢首屏。
 */
function islandPreload() {
  return {
    name: "solhub:island-preload",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        let pages = 0;
        let links = 0;
        const walk = async (d) => {
          for (const entry of await fs.readdir(d, { withFileTypes: true })) {
            const full = path.join(d, entry.name);
            if (entry.isDirectory()) {
              await walk(full);
              continue;
            }
            if (!entry.name.endsWith(".html")) continue;
            const html = await fs.readFile(full, "utf8");
            const urls = [
              ...new Set(
                [...html.matchAll(/<astro-island[^>]*>/g)]
                  .map((m) => m[0])
                  .filter((tag) => /client="load"/.test(tag))
                  .map((tag) => tag.match(/component-url="([^"]+\.js)"/)?.[1])
                  .filter(Boolean),
              ),
            ];
            const missing = urls.filter((u) => !html.includes(`rel="modulepreload" href="${u}"`));
            if (!missing.length) continue;
            const tags = missing.map((u) => `<link rel="modulepreload" href="${u}">`).join("");
            await fs.writeFile(full, html.replace("</head>", `${tags}</head>`));
            pages += 1;
            links += missing.length;
          }
        };
        await walk(dir.pathname);
        logger.info(`island-preload：${pages} 个页面补了 ${links} 条 modulepreload`);
      },
    },
  };
}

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
  integrations: [react(), islandPreload(), sitemap({ filter: sitemapFilter })],
  vite: {
    plugins: [tailwindcss()],
  },
});

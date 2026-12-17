import type { APIRoute } from "astro";
import { products } from "@/data/products";
import { buildSearchIndex } from "@/lib/search";

/* 中文搜索索引：构建期生成静态 JSON，供顶栏搜索与首页 Hero 搜索按需加载。
 * 以前这份数据作为 island props 塞进每个页面（转义后 175KB / gzip 51KB）。 */
export const prerender = true;

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildSearchIndex(products, "zh")), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });

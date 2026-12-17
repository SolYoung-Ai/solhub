import type { APIRoute } from "astro";
import { products } from "@/data/products";
import { buildSearchIndex } from "@/lib/search";

/* 英文搜索索引：日/韩站共用这一份（usesEnglishCopy 的语言都走英文文案）。 */
export const prerender = true;

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildSearchIndex(products, "en")), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });

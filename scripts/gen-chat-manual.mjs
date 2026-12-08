/**
 * 从帮助页生成对话用的《站内手册》
 *
 * 为什么生成而不是手写：站内规则（免费额度、积分价格、冷却时间）只写在
 * src/pages/help.astro 里，对话模型如果拿一份手抄的副本，规则一改就会开始
 * 说旧数字 —— 那种错误比答不上来更糟。这里每次构建前重新抽一遍，保证对齐。
 *
 * 输出：worker/manual.js（CHAT_MANUAL.zh / CHAT_MANUAL.en）
 * 用法：node scripts/gen-chat-manual.mjs
 *
 * 改完帮助页要重新跑一次并重新 deploy worker（手册是 worker 侧的常量，
 * 前端 push 不会更新它）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 取出 `const faqs = [ ... ];` 里的 q / a 对（其余字段是链接，模型用不上） */
function extractFaqs(file) {
  const src = readFileSync(resolve(root, file), "utf8");
  const start = src.indexOf("const faqs = [");
  if (start === -1) throw new Error(`${file}: 找不到 faqs 数组`);
  const end = src.indexOf("\n];", start);
  const body = src.slice(start, end === -1 ? undefined : end);

  const out = [];
  const re = /\{\s*q:\s*"((?:[^"\\]|\\.)*)"\s*,\s*a:\s*"((?:[^"\\]|\\.)*)"/gs;
  let m;
  while ((m = re.exec(body))) {
    const unq = (s) => JSON.parse(`"${s}"`);
    out.push({ q: unq(m[1]), a: unq(m[2]) });
  }
  if (!out.length) throw new Error(`${file}: 一条 FAQ 都没抽到，检查格式`);
  return out;
}

function toManual(faqs, lang) {
  const head =
    lang === "en"
      ? "SolHub site manual (single source of truth for anything about how this site works):"
      : "SolHub 站内手册（凡是关于本站规则的回答，以此为准）：";
  return (
    `${head}\n` +
    faqs
      .map((f, i) => `${i + 1}. Q: ${f.q}\n   A: ${f.a}`)
      .join("\n")
  );
}

const zh = extractFaqs("src/pages/help.astro");
const en = extractFaqs("src/pages/en/help.astro");

const file = `/* 自动生成，请勿手改 —— 改 src/pages/help.astro 后跑 node scripts/gen-chat-manual.mjs */
export const CHAT_MANUAL = {
  zh: ${JSON.stringify(toManual(zh, "zh"))},
  en: ${JSON.stringify(toManual(en, "en"))},
};
`;

writeFileSync(resolve(root, "worker/manual.js"), file);
console.log(`worker/manual.js 已生成：zh ${zh.length} 条 / en ${en.length} 条`);

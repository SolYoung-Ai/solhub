#!/usr/bin/env node
/**
 * 产品图标生成 WebP 缩略图
 * ========================
 *
 * 背景：public/icons/ 里的 190 张 PNG 平均 15.6KB（多为 256×256），
 * 而卡片里只按 44×44 CSS px 显示（2x 也就 88px）。首页一次要拉 106 张，
 * 国内网络（GitHub Pages 无边缘节点、单连接约 40KB/s）光图标就要几十秒。
 *
 * 做法：等比缩到 96×96 内、转 WebP 质量 82，输出到 public/icons/w/。
 * 路径映射在 src/data/products.ts 的 withThumb()，原 PNG 保留兜底。
 *
 *   node scripts/make-icon-webp.mjs            # 只补缺失的
 *   node scripts/make-icon-webp.mjs --force    # 全部重做
 *
 * 依赖 python3 + Pillow（本机已有）。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const srcDir = path.join(root, "public/icons");
const outDir = path.join(root, "public/icons/w");
const force = process.argv.includes("--force");

fs.mkdirSync(outDir, { recursive: true });

const pngs = fs.readdirSync(srcDir).filter((f) => f.toLowerCase().endsWith(".png"));
if (!pngs.length) {
  console.error("public/icons 下没有 PNG");
  process.exit(1);
}

const todo = force
  ? pngs
  : pngs.filter((f) => !fs.existsSync(path.join(outDir, f.replace(/\.png$/i, ".webp"))));

if (!todo.length) {
  console.log(`已是最新（${pngs.length} 张全部有 webp）`);
} else {
  console.log(`生成 ${todo.length} / ${pngs.length} 张…`);
  // 一次进程处理完，避免逐张起 python 的开销
  const py = `
import os, sys
from PIL import Image
src, out = sys.argv[1], sys.argv[2]
names = sys.argv[3:]
fail = []
for n in names:
    try:
        im = Image.open(os.path.join(src, n))
        if im.mode not in ("RGB", "RGBA"):
            im = im.convert("RGBA")
        im.thumbnail((96, 96), Image.LANCZOS)
        dst = os.path.join(out, os.path.splitext(n)[0] + ".webp")
        im.save(dst, "WEBP", quality=82, method=6)
    except Exception as e:
        fail.append(f"{n}: {e}")
for f in fail:
    print("FAIL " + f)
print("done")
`;
  const res = execFileSync("python3", ["-c", py, srcDir, outDir, ...todo], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const fails = res.split("\n").filter((l) => l.startsWith("FAIL "));
  if (fails.length) {
    console.error(fails.join("\n"));
    process.exit(1);
  }
}

/* 体积报告 + 缺件校验：products.ts 会把 /icons/x.png 指向 /icons/w/x.webp，
   少了任何一张就是硬 404，这里必须卡住。 */
let before = 0;
let after = 0;
const missing = [];
for (const f of pngs) {
  const png = path.join(srcDir, f);
  const webp = path.join(outDir, f.replace(/\.png$/i, ".webp"));
  before += fs.statSync(png).size;
  if (!fs.existsSync(webp)) {
    missing.push(f);
  } else {
    after += fs.statSync(webp).size;
  }
}

const kb = (n) => (n / 1024).toFixed(1);
console.log(`PNG 合计 ${kb(before)} KB → WebP 合计 ${kb(after)} KB（省 ${((1 - after / before) * 100).toFixed(0)}%）`);
if (missing.length) {
  console.error(`缺失 webp ${missing.length} 张：${missing.slice(0, 10).join(", ")}`);
  process.exit(1);
}

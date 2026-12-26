# SolHub — Discover. Build. Share.

[![AllMCPs Verified](https://allmcps.com/api/badge/solhub)](https://allmcps.com/mcp/solhub?verify=da972f85-486f-4c78-86b3-aa7f62081fb4)
[![Featured on Twelve Tools](https://twelve.tools/badge0-white.svg)](https://twelve.tools)
[![Featured on SaaSLineup](https://saaslineup.com/badge/solhub.svg)](https://saaslineup.com/product/solhub?ref=badge)
[![Featured on TheSaaSDir](https://thesaasdir.com/badge/solhub.svg)](https://thesaasdir.com/product/solhub?ref=badge)
[![Featured on DeepLaunch.io](https://deeplaunch.io/badge/badge_transparent.svg)](https://deeplaunch.io)

**SolHub** 是一个独立产品发现平台与在线工具箱：探索独立开发者正在创造的产品，使用简单、实用、免费的在线工具。

- 静态生成，优先适配 GitHub Pages
- 设计语言统一（米色背景、墨色文字、橙色强调、Archivo/Noto 字体）
- 不包含随机分数，也不允许购买排名

## 技术栈

- [Astro](https://astro.build)（静态生成，`output: "static"`）
- TypeScript
- React 19 交互组件（`@astrojs/react`，islands 架构）
- Tailwind CSS v4（`@tailwindcss/vite`，设计令牌集中在 `src/styles/global.css` 的 `@theme`）
- `@astrojs/sitemap`（自动生成 sitemap）、`lucide-react`（统一图标）、`qrcode`、`marked + dompurify`

## 本地开发

```bash
npm install
npm run dev          # 本地开发，默认 http://localhost:4321
npm run build        # 构建到 dist/
npm run preview      # 预览构建产物
npm run check        # astro check 类型与模板检查
npm test             # vitest 单元测试（工具纯逻辑）
```

## 目录结构

```
├── src/
│   ├── data/            # 统一数据源：products / tools / categories / site
│   ├── lib/             # 纯逻辑：ranking 排序、search 搜索、submission 提交适配层
│   ├── components/      # Astro 组件（Logo / Header 骨架 / Footer / 卡片）
│   ├── islands/         # React 交互组件
│   ├── layouts/         # BaseLayout（SEO head + 导航 + 页脚）
│   ├── pages/           # 路由
│   └── styles/global.css
├── tests/               # vitest 单元测试
└── public/              # 静态资源
```

## 页面

| 路由 | 说明 |
| --- | --- |
| `/` | 首页：本期精选 + 分类入口 + 新收录 |
| `/launches/` | 产品列表：分类筛选 / 关键词搜索 / 排序 / 加载更多 |
| `/products/[slug]/` | 产品详情：介绍、官网、核验状态与核验方法、相关产品 |
| `/submit/` | 提交产品 |
| `/about/` | 关于、核验机制、排序规则 |
| `/privacy/` | 隐私说明 |
| `/help/` | 常见问题 |

内容为静态数据源。新收录的产品会先出现在列表，详情页在下一次构建后生成。

## 数据维护

内容数据在 `src/data/` 下的 TypeScript 文件中：

- `products.ts`：产品列表。`isDemo=true` 的条目是演示数据（不会获得核验状态）；
  `verificationStatus="verified"` 仅授予已实际核验的产品（人工访问官网核对）。
- `tools.ts`：工具注册表。
- `categories.ts` / `product-categories.ts`：分类。

**排序规则**（`src/lib/ranking.ts`）与数据分离：核验优先 → 演示数据垫底 → 人工精选顺序 → 收录时间倒序。

## 测试

`npm test` 覆盖：JSON 格式化/校验、文本统计、URL/Base64 编解码、UUID、密码生成、时间戳转换、
UTM 构建、宽高比计算、颜色转换、robots.txt、llms.txt、JSON-LD、搜索与排序。

## 已知限制

- 自动域名核验（Meta Tag / DNS TXT / 文件验证）尚未启用，当前为人工核验。
- OG 分享图目前使用 SVG，部分平台可能不渲染。

## 安全

发现安全问题请发邮件到 `solyoungwork@qq.com`，不要开公开 Issue，也不要对线上数据做破坏性测试。

## 许可

本项目为个人项目，版权归 SolYoung（宋杨）所有。禁止未经许可的商业使用。

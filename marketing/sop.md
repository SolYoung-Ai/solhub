# SolHub 每日零预算推广 SOP

目标：每天找**新的海外可免费提交网站的平台**（产品目录 / 聚合站 / MCP 目录 / launch 目录），能免登录直接提交的直接提交，把 solhub.work 与 SolHub MCP 持续铺出去。
约束：**零付费**（不买广告、不买 featured、不买加速、不买号/刷量）；只投相关目录，不往链接农场灌链接；遇登录 / 验证码 / 付费 / 反爬就记录跳过，不硬闯。

> 方向（2026-12-20 起）：不做 X / 即刻 / 小红书等社媒平台，也不写社媒排班；只做「直接把网站提交到海外目录/聚合站」。

## 一、每日流水线（09:30 起执行）

1. **生成素材**：运行 `node scripts/marketing-daily.mjs`，读取 `marketing/daily/<日期>.md`（用于确认今日产品数、精选产品，必要时作为英文/中文简介素材；社媒文案部分可忽略）。
2. **找新渠道（每天 5–8 个）**：从以下公开数据源 + WebSearch 找还没提交过的免费目录 / 聚合站 / MCP 目录：
   - `https://github.com/launchwren/launch-directories`（173 条目录数据：DR、免费档、是否需登录、等待时间）
   - `https://get100users.app/free-launch-directories/`
   - `https://ajlaunch.com/blog/free-directory-submission-sites`
   - `https://favors.dev/startup-launch-directories`
   - WebSearch：`free MCP directory submit` / `free product directory no login submit` / `submit your website free directory 2026` 等
   - 逐个打开提交页核对：**是否仍免费、是否免登录、是否要求挂 badge / 回链、是否暂停收稿、是否反爬**。
3. **能自动的直接提交（目标每天至少 2–3 个成功）**：用浏览器打开免登录表单，自动填写并提交：
   - 产品目录：名称 `SolHub`、网址 `https://solhub.work/`、邮箱 `solhub@agent.qq.com`、分类优先 Search / Productivity / Developer Tools / Internet & Web、英文描述（见下方标准文案）。
   - MCP 目录：仓库 `https://github.com/SolYoung-Ai/solhub`、主页/文档 `https://solhub.work/mcp/`、Remote 端点 `https://mcp.solhub.work/mcp`、认证 API Key/Token（只读工具免登录）、pricing Free。
   - 提交后**立即验证**：是否出现成功提示 / 生成了 listing 链接 / 是否要求点邮件确认。
4. **不能自动的记录并跳过**：付费 → `skip_paid`；需登录（Google / GitHub / 邮箱 magic link）→ `blocked_login`；验证码 / 反爬 → `blocked_captcha`；要求站内挂 badge/回链 → `needs_badge`（等用户决定，不擅自改站）；提交暂停 → `blocked_paused`；文件上传等自动化搞不定 → `blocked_upload`；已收录 → `already_listed`。
5. **更新 `marketing/directories.csv`**：新增今日渠道行，写 `status`、`submitted_at`、`result`、`notes`（原因、链接、字段）。
6. **写日报 `marketing/reports/<日期>.md`**：今日提交成功清单（含链接）、排查未提交清单、需要用户处理的清单（点确认邮件 / 手动提交 / 是否挂 badge / 登录 GitHub）、明日可继续的渠道。
7. **给用户一段简短摘要**。

## 二、标准英文文案

- 一句话：`A human-verified directory of 260+ indie products and free online tools.`
- 产品目录描述：
  `SolHub is a human-verified directory of 260+ indie products and free online tools. Every listing is manually opened and checked before going live. Browse free in-browser tools, an indie developer directory and community launch wall, or connect Claude, Cursor, Codex, Copilot and 20+ AI clients via the official MCP server.`
- MCP 目录描述：
  `SolHub is a human-verified directory of 260+ indie products and free online tools. This remote MCP server (https://mcp.solhub.work/mcp) lets AI agents search products and tools, browse indie developers, and check community events. Read-only tools work without login; submitting products or hosting events uses a SolHub session token (Bearer).`
- 联系邮箱：`solhub@agent.qq.com`
- **聚合站 / 目录提交 Logo（2026-12-24 用户要求：必须用新橙子 Logo）**：
  - 表单的 logo / icon / avatar 字段统一填：`https://solhub.work/solhub-mark.png`（192×192 新橙子标志，透明底）
  - 需要更大尺寸时可填：`https://solhub.work/favicon.png`（256×256）或 `https://solhub.work/apple-touch-icon.png`（180×180）
  - 需要横版字标（banner / hero）时：深色底用 `https://solhub.work/solhub-logo.png`（白字横版 1384×512），浅色底用 `https://solhub.work/solhub-logo-horizontal-dark.png`
  - 禁止再用旧 Logo 或站点截图里的旧标；上传本地文件时用 `public/solhub-mark.png`

## 三、红线

- 不付任何费用；付费 / 强推付费的直接跳过并标记 `skip_paid`。
- 不投明显不相关的泛目录 / 链接农场（只为数量乱投会伤 SEO 和品牌）。
- 不买加速 / 不买号 / 不刷数据 / 不群发。
- 遇到登录、验证码、反爬、风控：停止该渠道，记录到 CSV 与日报，不反复重试。
- 不在任务中擅自修改 solhub.work 站点加 badge / 回链；这类目录只登记到 `needs_badge`，等用户决定（例外见下方「邮件认领自动化」：用户已于 2026-12-24 授权在页脚加小徽章）。

## 邮件认领自动化（2026-12-24 起）

每天由既有定时任务「每日邮件处理与回复草稿审核」（6a4bb780）读 `solhub@agent.qq.com` 收件箱（agently-cli，需 `HTTPS_PROXY/HTTP_PROXY=http://127.0.0.1:12450`、非沙箱），顺便自动处理聚合站邮件，不另建定时任务；规则：

- 聚合站/目录自动邮件（认领 claim、邮箱确认、审核/上线、验证徽章、免费排队、magic link/验证码登录）：**免费（$0）就自动处理**，绝不付费；付费墙 → `skip_paid`；验证码/反爬不硬闯 → `blocked_captcha`。
- 真实个人/合作方来信：只起草回复（附中文翻译）给用户审核，不自动发送；不删除/移动邮件。
- 站点徽章：免费收录或 dofollow 需要时可在全站页脚加对方徽章，**必须很小（高度 16px / Tailwind `h-4`，行内紧凑排列、不换行堆高；用户 2026-12-24 二次要求再小）**，保留已有徽章；改 `src/components/Footer.astro`（README 徽章同步改 `README.md`）→ `npm test` + `BASE_PATH=/ npm run build` → commit/push → `worker/` 下 `wrangler pages deploy ../dist --project-name solhub --branch main --commit-dirty=true` → curl 验证 `https://solhub.work/`。不得改动站点其他功能。
- 处理结果写入 `directories.csv` 与 `reports/<日期>.md`。

## 四、相关文件

- `marketing/directories.csv`：渠道清单与状态
- `marketing/reports/`：每日执行报告
- `marketing/daily/`：每日产品素材
- `marketing/queue/`：需要用户手动处理的草稿（如首发类文案）

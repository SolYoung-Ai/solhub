# SolHub 每日零预算宣传 SOP

目标：每天用 40–60 分钟自动化 + 少量社区动作，把 solhub.work 持续曝光给独立开发者 / 工具控 / AI 客户端用户。
约束：**零付费**（不买广告、不买加速通道、不买号/刷量）；不群发垃圾私信；尊重各社区版规。

## 一、能力边界

### A 类：不依赖第三方账号，100% 可自动
1. 每天跑 `node scripts/marketing-daily.mjs`，生成 `marketing/daily/<日期>.md`（今日新增产品、中文短帖、小红书图文、X 英文帖、长文选题、各渠道 UTM 链接）。
2. 调研并维护 `marketing/directories.csv`：每日新增 2–5 个可免费提交的目录 / MCP 目录，核对提交入口与是否要求登录/验证码。
3. 对免登录的目录提交表单，用浏览器自动填写提交（仅限明确支持免费提交、不要求登录的）。
4. 每天用 WebSearch 找 3 个高意向讨论串（求工具、求独立产品目录、讨论独立开发推广），写一条有信息量的回复草稿存 `marketing/reports/<日期>.md` 的「明日待发」。
5. 写日报：`marketing/reports/<日期>.md`，记录已发布内容、提交结果、失败原因、待办。

### B 类：在任务浏览器里登录一次后可尽量自动发
- 海外：X、Reddit、Hacker News（Show HN 仅在里程碑）、Indie Hackers、dev.to（免费 API token，本地已配置时用）
- 国内：小红书、即刻、V2EX、知乎、掘金、少数派 Matrix
- GitHub：`awesome-mcp-servers` 等 awesome 列表 PR（需 GitHub 连接器或浏览器已登录 GitHub）

登录态失效 / 出现验证码 / 风控 → **立即停止该渠道**，把草稿与待办写进日报，不反复试。

### C 类：必须人工确认 / 不自动化
- Product Hunt 发布、HN Show HN 首发、少数派投稿长文：提前一天把定稿放 `marketing/queue/`，等用户确认后再发。
- 批量私信、刷赞、假账号：一律不做。

## 二、每日流水线（建议 09:30 起执行）

1. **生成素材**：运行 `node scripts/marketing-daily.mjs`，读取 `marketing/daily/<日期>.md`。
2. **渠道发布**：按 `marketing/channels.md` 的每周排班表，从当天素材里选对应语言内容发布。
   - 同一段文案不要原样发到多个社区；至少改开头、顺序、措辞。
   - 小红书正文尽量不写裸链接，用「主页/评论区」引导；X/Reddit 按社区规则附 UTM 链接。
3. **目录 / MCP 收录**：从 `marketing/directories.csv` 取 `status=todo` 的前 2 个：
   - 先核对提交页是否仍然免费；付费优先/强制付费的标记 `skip_paid` 跳过。
   - 免登录且可自动填写的：提交并记录结果；需要登录/验证码的：写入日报「需要你登录」清单。
   - 提交后更新 CSV：`status=submitted` / `blocked_login` / `blocked_captcha` / `skip_paid`、`submitted_at`、`result`。
4. **线索与互动**：WebSearch 搜当天 / 近 3 天高意向讨论，挑 3 条写回复草稿；已登录且版规允许的渠道最多自动回 1–2 条，其余留在日报给用户。
5. **写日报**：更新 `marketing/reports/<日期>.md`，并给用户推送摘要（今日发布链接、提交状态、新线索、明日待发）。

## 三、内容角度（优先用差异化的，不硬广）
- SolHub 官方 MCP 服务器：200+ 产品/在线工具、开发者名录、活动，支持 21 款 AI 客户端，登录后可代提交产品/发起活动 —— 适合 HN、Reddit r/mcp、dev.to、V2EX 技术版
- 人工核验的独立产品目录：每个产品收录前打开验证，核验状态透明
- 免费在线工具 + 独立开发者名录 + 世界页（发射台 / 擂台 / 悬赏 / 积分玩法）
- 每日新收录产品速递（长尾 SEO + 社区日常内容）

## 四、红线
- 不付任何费用；遇到付费通道直接跳过并标记。
- 不刷数据、不重复发链接、不在同一天跨版刷屏；社区首发类内容严格按版规。
- 不确定是否违规时，只出草稿，不直接发。

## 五、相关文件
- `marketing/channels.md`：渠道与每周排班
- `marketing/directories.csv`：免费目录 / MCP 目录提交清单
- `marketing/templates.md`：文案规范与模板
- `marketing/daily/`：每日素材（脚本生成）
- `marketing/reports/`：每日执行报告
- `marketing/queue/`：待你确认或需手动发布的草稿

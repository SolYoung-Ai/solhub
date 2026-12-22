# 推广渠道：海外免费目录 / 聚合站 / MCP 目录

> 原则：只做**海外可免费提交网站**的平台。零付费；免登录表单直接提交；需要登录 / 验证码 / 付费 / 挂 badge 的只记录不硬闯。不做 X、即刻、小红书等社媒平台。

## 渠道分类

| 类型 | 说明 | 代表渠道 |
| --- | --- | --- |
| MCP 目录（优先） | 提交 SolHub MCP server（远程 HTTP 端点 + 仓库 + 描述） | MCPServers.org（已提交）、AllMCPs（已提交）、AgentNDX（已提交）、MCP Catalog、PulseMCP、Glama、mcp.so、Protodex、MCPHubz、Smithery、Official MCP Registry、TheMCPDir |
| 产品目录 / 聚合站 | 提交 solhub.work 网站（名称 + URL + 英文描述 + 邮箱） | TechTools.cz Launchpad（已上线）、DevElif（已收录）、SaaSLineup、TheSaaSDir、Twelve Tools、Neeed、Launching Next、Uneed、Fazier、Microlaunch、BetaList、Peerlist、SaaSHub、AlternativeTo、StartupBase、DevHunt、SideProjectors、ProductNest、Startup Buffer |
| Launch / 创业目录 | 免费队列可接受长等待；不做付费加速 | Awesome Indie、Firsto、FridayHunt、OpenAlternative、StartupRanking、F6S、Product Watch、LaunchPact 等 |

## 每日动作

1. 从 `marketing/directories.csv` 取 `status=todo` 的渠道，以及新调研到的目录，逐个打开提交页核对现状（免费？免登录？要 badge？暂停？）。
2. 免登录且免费的直接用浏览器填写提交，提交后验证成功并更新 CSV（`submitted` + 日期 + listing 链接）。
3. 不能自动的按原因标记：`blocked_login` / `blocked_captcha` / `blocked_paused` / `blocked_upload` / `skip_paid` / `needs_badge` / `already_listed`，写进日报。
4. 每天新增 5–8 个渠道线索，目标成功提交 2–3 个新目录。

## 常用新渠道数据源

- LaunchWren 173 个启动目录数据：https://github.com/launchwren/launch-directories
- Get100Users 免费 launch 目录实测（31 个）：https://get100users.app/free-launch-directories/
- AjLaunch 免费目录清单：https://ajlaunch.com/blog/free-directory-submission-sites
- Favors.dev 启动目录 Atlas（标注 open form / 账号 / 免费）：https://favors.dev/startup-launch-directories

## 提交信息（固定）

- 名称：`SolHub`
- 网站：`https://solhub.work/`
- MCP 文档页：`https://solhub.work/mcp/`
- MCP 端点：`https://mcp.solhub.work/mcp`
- 源码仓库：`https://github.com/SolYoung-Ai/solhub`
- 邮箱：`solhub@agent.qq.com`
- 默认分类：Search / Productivity / Developer Tools / Internet & Web / Aggregators
- 描述文案见 `marketing/sop.md` 第二节。

## 待用户决策 / 手动项

- **挂 badge / 回链换免费 dofollow**：Twelve Tools、SaaSLineup、TheSaaSDir、Neeed 等要求把对方 badge 放到 solhub.work 页脚或单独页面；未经确认不改站。
- **需要登录的渠道**：Glama、Protodex、Official MCP Registry、awesome-mcp-servers（GitHub）；ProductNest（Google）；Awesome Indie / Firsto / FridayHunt / DevPages（账号或邮箱登录）；mcp.so / PulseMCP 等付费或暂停。
- **反爬拦截**：Launching Next、MCP Catalog 需用户手动提交。
- **截图上传**：Startup Buffer 需手动上传截图。

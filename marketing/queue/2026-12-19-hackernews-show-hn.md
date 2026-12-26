# Hacker News Show HN 草稿 · 待用户确认

状态：**未发布**。Show HN 属于一次性首发渠道，必须由用户确认后手动提交（需要 HN 账号）。

## 提交信息

- **Title**（≤80 字符）: `Show HN: SolHub – Human-verified directory of indie products and tools`
- **URL**: `https://solhub.work/?utm_source=hackernews&utm_medium=social&utm_campaign=daily-20261219`
  - 若担心 HN 对 UTM 敏感，可直接提交 `https://solhub.work/`（站内仍可识别来源）；二选一，不要两边重复提交。
- **Text**（留空即可；说明放下方首评）

## 首评（提交后立刻作为第一条评论发出）

```text
Hi HN, I built SolHub (https://solhub.work/).

It's a directory of indie products and free online tools where every listing is manually opened and checked before it goes live — the verification status is shown on each page. Right now there are 260+ listings and about 20 new ones per day.

A few things that might be interesting here:

1. Free in-browser tools run on the page (e.g. a PDF page picker/reorderer, picker wheels) instead of behind a signup wall.
2. Official MCP server at https://mcp.solhub.work/mcp — works with Claude, Cursor, Codex, Copilot and 20+ AI clients. Read-only tools (search products/tools, list devs, list events) work without login; write tools (submit a product, host an event) need a SolHub session token passed as a Bearer token.
3. Community hub with a launch wall, weekly arena, bounties and points for indie devs.

It's free to browse and free to be listed. I'd love feedback on the verification bar (what should disqualify a listing), the MCP tool surface, and what categories are missing.

Stack: Astro + React islands on Cloudflare Pages, Hono-style worker on Cloudflare Workers, KV/D1 backing, same-origin /api to avoid an extra cross-border handshake.
```

## HN 规则提醒

- Show HN 只适用于「你自己做的、别人能直接上手试的东西」——不要反复提交同一链接；这次作为一次性首发。
- 最好选美西周二–周四早上 6–10 点（PT）提交，提交后守在评论区回复。
- 不要在帖子里请求 upvote，不要拉群；回答要具体，避免营销腔。
- 首评里不要塞满链接，正文已含主站和 MCP 两个即可。

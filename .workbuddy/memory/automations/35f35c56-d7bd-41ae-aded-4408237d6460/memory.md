# 收录自动化执行记录

## 2026-12-05
- 来源：Show HN / Product Hunt / DailyLaunch / SideProjectors / 名翠网 / Dujoor，2026-12-01～04 的新品。
- 收录 6 个（宁缺毋滥，未凑满 10）：drawdy、visualci、coderot、refine-tools、reckon、reckoner。
- 全部逐一实测 HTTP 200、免费依据、署名核验，community.json 98→104。
- 淘汰：All Done（all-done.xyz，67 个通用工具疑似 SEO 模板站）、Pillowfort（Google 大厂）、Savepoint（纯 GitHub 工具非网站）、Offreel（iOS App）、VisualCI 一度犹豫（有 25k credits/月免费层后确认收录）、Ourcommonknowledge（PDF 资源非工具站）。
- KV：先读 catalog:community:v1（98 条）→ 备份 backup:catalog:community:v1:2026-12-05 → 合并写回（104）。注意：wrangler put 成功后 get 立即读回可能是旧的（边缘缓存滞后），用线上 /catalog 接口验证才准。
- 构建 build-product-index.mjs + npm run build → git push（直连成功，未走 gh api fallback）→ GitHub Action 部署 → 线上验证：6 个 /products/<slug>/ 与 /icons/<slug>.png 全 200，/catalog count 117。
- 踩坑：python 写 community.json 时 `open(p,'w').write(...)` 参数表达式报错导致文件被截断清空，靠 git checkout 恢复。教训：先构建完整字符串再一次性写入，或写入前先备份。

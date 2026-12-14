# KV 备份与恢复

站点的用户、产品、积分、会话全部存在一个 Cloudflare KV namespace 里，**只有一份**。
误删、批量写错、或者哪天真出事故，没有第二份就等于站没了。
这个流程就是那份第二份。

## 先说一条红线

导出的归档里有用户邮箱、密码哈希、会话记录，是全站最敏感的数据。
**这个仓库是 public 的，所以绝不能把备份接进本仓库的 GitHub Actions** ——
public 仓库的 artifact 与 Release 附件任何人都能下载。
备份只能落在本机磁盘或你自己的私有存储里。

## 一次性准备

1. Cloudflare 后台 → My Profile → API Tokens → Create Token
2. 用 **Custom token**，权限给：
   - `Account` → `Workers KV Storage` → `Read`（只备份）
   - 需要恢复时再加 `Edit`
   - Account Resources 限定到 SolHub 那个账号
3. 把 token 存到本机，不要写进仓库：

```bash
mkdir -p ~/.config/solhub
printf 'CLOUDFLARE_API_TOKEN=%s\n' '你的token' > ~/.config/solhub/kv.env
chmod 600 ~/.config/solhub/kv.env
```

`account_id` 与 namespace id 会自动从 `worker/wrangler.toml` 读，不用另外填。

## 手动跑一次

```bash
cd ~/WorkBuddy/2026-10-29-00-47-53/solhub
set -a; . ~/.config/solhub/kv.env; set +a
node scripts/backup-kv.mjs
```

输出在 `backup/kv/`（已在 `.gitignore` 里）：

```
kv-2026-12-15T03-17-00.json          全部键值
kv-2026-12-15T03-17-00.json.sha256   校验和
```

同样的数据每次导出的字节序一致，所以校验和可比对 —— 用来判断「今天的数据是不是真的变了」。

## 定时（macOS）

用 launchd 比 cron 可靠（休眠唤醒后会补跑）。存成
`~/Library/LaunchAgents/top.solhub.kvbackup.plist`：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>top.solhub.kvbackup</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>-lc</string>
    <string>set -a; . ~/.config/solhub/kv.env; set +a; cd ~/WorkBuddy/2026-10-29-00-47-53/solhub &amp;&amp; node scripts/backup-kv.mjs &gt;&gt; ~/Library/Logs/solhub-kvbackup.log 2&gt;&amp;1</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>11</integer><key>Minute</key><integer>17</integer></dict>
  <key>RunAtLoad</key><false/>
</dict>
</plist>
```

```bash
launchctl load ~/Library/LaunchAgents/top.solhub.kvbackup.plist
```

每天 11:17 跑一次（北京时间）。日志在 `~/Library/Logs/solhub-kvbackup.log`。

要保留多久自己定，一个简单的清理（保留最近 30 份）：

```bash
ls -t backup/kv/*.json | tail -n +31 | xargs -r rm --
```

## 恢复

**默认只预演，不会写入任何东西。** 先看清楚要动哪些键：

```bash
set -a; . ~/.config/solhub/kv.env; set +a
node scripts/restore-kv.mjs backup/kv/kv-2026-12-15T03-17-00.json
```

确认无误再真写：

```bash
# 整份恢复（会覆盖同名键）
node scripts/restore-kv.mjs backup/kv/kv-....json --write --verify-sha <sha256>

# 只恢复某一类数据，比如只恢复账号
node scripts/restore-kv.mjs backup/kv/kv-....json --write --only user:
```

`--verify-sha` 会先核对归档校验和，防止把被截断的文件写回去。

恢复写完后 KV 是最终一致的，**其它机房最多 60 秒才能读到新值**，
别在这期间就判断「恢复没生效」。会话键（`session:`）可以不恢复 —— 恢复旧会话等于
把已经失效的登录态重新放出来，除非你确实需要。

## 键名前缀速查

恢复时经常要按前缀挑，列一下各类数据的键：

| 前缀 | 内容 |
| --- | --- |
| `user:` | 账号资料（含历史遗留的 passHash 字段） |
| `pw:` / `pwnew:` | 密码凭据（盐、哈希、版本号、迭代数） |
| `handle:` | handle → 邮箱 映射 |
| `alias:` | 改邮箱后的旧邮箱 → 新邮箱 |
| `profile:` | GitHub 账号的公开资料 |
| `session:` | 登录会话（临时，通常不用恢复） |
| `usess:` | 会话索引（按邮箱前缀，供设备列表用） |
| `wallet:` | 积分余额与流水 |
| `community:v1` | 社区产品目录（整条数组） |
| `updates:v1` | 产品更新 |
| `picon:` | 用户上传的图标（data URL） |
| `eventreg:` | 活动报名 |
| `vcode:` | 邮箱验证码（临时） |
| `ban:` | 封禁记录 |
| `stats:` | 点击、收藏等统计 |

## 备份之外还想更稳

备份解决「数据被删」，不解决「账号被接管」。两件事分开做：

- Cloudflare 账号与 GitHub 账号都开两步验证（这比任何代码层防护都关键）
- Worker 里的 `GH_PAT` 只给最小权限（只读+写内容，不要给 admin）
- 定期抽一次备份，在本地起个 wrangler dev 用 `--persist-to` 挂上去验证能不能读出来
  —— 没验证过的备份不算备份

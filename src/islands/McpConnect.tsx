import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, KeyRound, LogIn, Search, Send, ShieldCheck, Users } from "lucide-react";
import { getAuthToken } from "@/lib/session";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";

interface Props {
  locale: Locale;
  endpoint: string;
}

type Block = { label: string; text: (url: string, token: string) => string };
type Client = {
  id: string;
  name: string;
  badge: string;
  color: string;
  logo?: string;
  logoFull?: boolean;
  blocks: Block[];
  steps: string[];
  note?: string;
};

/** 命令/配置一律按各客户端真实语法拼装；token 存在时直接内联，复制即可用。 */
function clients(locale: Locale): Client[] {
  const zh = locale === "zh";
  const bearer = (t: string) => `--header "Authorization: Bearer ${t}"`;
  const hdr = (t: string) => (t ? `\n      "headers": { "Authorization": "Bearer ${t}" }` : "");
  const tokHint = zh
    ? "登录后自动填入你的会话令牌；未登录时只能调用只读工具。"
    : "Your session token is filled in after sign-in. Without it, only read tools work.";

  return [
    {
      id: "claude-code",
      name: "Claude Code",
      badge: "CC",
      color: "#D97757",
      logo: "/icons/mcp/claude.svg",
      blocks: [
        {
          label: zh ? "终端" : "Terminal",
          text: (u, t) =>
            `claude mcp add --transport http --scope user solhub ${u}${t ? " \\\n  " + bearer(t) : ""}`,
        },
      ],
      steps: zh
        ? ["在终端运行上面的命令。", "启动 Claude Code，输入「SolHub 上有什么新产品？」确认工具已加载。"]
        : ["Run the command in your terminal.", "Start Claude Code and ask “What new products are on SolHub?” to confirm."],
      note: tokHint,
    },
    {
      id: "codex",
      name: "Codex",
      badge: "CX",
      color: "#10A37F",
      logo: "/icons/mcp/openai.svg",
      blocks: [
        { label: zh ? "终端" : "Terminal", text: (u) => `codex mcp add solhub --url ${u}` },
        {
          label: "~/.codex/config.toml",
          text: (u, t) =>
            `[mcp_servers.solhub]\nurl = "${u}"${t ? `\nhttp_headers = { Authorization = "Bearer ${t}" }` : ""}`,
        },
      ],
      steps: zh
        ? ["用命令添加服务器，或把配置写进 config.toml。", "重启 Codex，运行 /mcp 查看 solhub 工具。"]
        : ["Add via the command or paste the config into config.toml.", "Restart Codex and run /mcp to see the solhub tools."],
      note: zh
        ? "写操作需在 config.toml 里带 Authorization 头；部分旧版 Codex 不支持该字段，请升级到最新版。"
        : "Writes need the Authorization header in config.toml; older Codex builds may not support it — upgrade first.",
    },
    {
      id: "gemini-cli",
      name: "Gemini CLI",
      badge: "G",
      color: "#4285F4",
      logo: "/icons/mcp/gemini.svg",
      blocks: [
        {
          label: zh ? "终端" : "Terminal",
          text: (u, t) => `gemini mcp add --transport http --scope user${t ? " " + bearer(t) : ""} solhub ${u}`,
        },
        {
          label: "~/.gemini/settings.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "httpUrl": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["运行命令，或把配置写进 settings.json。", "重启 Gemini CLI，运行 /mcp 确认连接。"]
        : ["Run the command or paste the config into settings.json.", "Restart Gemini CLI and run /mcp to confirm."],
      note: tokHint,
    },
    {
      id: "vscode",
      name: "VS Code",
      badge: "VS",
      color: "#007ACC",
      logo: "/icons/mcp/vscode.svg",
      blocks: [
        {
          label: ".vscode/mcp.json",
          text: (u, t) =>
            `{\n  "servers": {\n    "solhub": {\n      "type": "http",\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
        {
          label: zh ? "终端（可选）" : "Terminal (optional)",
          text: (u) => `code --add-mcp '{"name":"solhub","type":"http","url":"${u}"}'`,
        },
      ],
      steps: zh
        ? ["把配置存到项目根目录的 .vscode/mcp.json。", "打开 MCP 视图启动 solhub，确认工具列表出现。"]
        : ["Save the config as .vscode/mcp.json in your project root.", "Open the MCP view, start solhub, and check the tool list."],
      note: tokHint,
    },
    {
      id: "cursor",
      name: "Cursor",
      badge: "CU",
      color: "#6C5CE7",
      logo: "/icons/mcp/cursor.svg",
      blocks: [
        {
          label: "~/.cursor/mcp.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["把配置写进 Cursor 的 MCP 设置文件。", "打开 Customize → MCP，确认 solhub 已连接。"]
        : ["Add the config to your Cursor MCP settings.", "Open Customize → MCP and confirm solhub is connected."],
      note: tokHint,
    },
    {
      id: "claude",
      name: "Claude",
      badge: "✳",
      color: "#D97757",
      logo: "/icons/mcp/claude.svg",
      blocks: [{ label: zh ? "服务器地址" : "Server URL", text: (u) => u }],
      steps: zh
        ? ["打开 Claude 的 Customize → Connectors → Add → Custom → Web。", "命名为 SolHub，粘贴上面的服务器地址并保存。"]
        : ["Open Customize → Connectors → Add → Custom → Web in Claude.", "Name it SolHub, paste the server URL, and save."],
      note: zh
        ? "Claude 网页端只支持静态请求头，只读工具开箱即用；写操作请改用 Claude Code。"
        : "Claude on the web only supports static headers; read tools work out of the box. Use Claude Code for writes.",
    },
    {
      id: "workbuddy",
      name: "WorkBuddy",
      badge: "W",
      color: "#F59E0B",
      logo: "/icons/mcp/workbuddy.svg",
      logoFull: true,
      blocks: [
        {
          label: "mcp.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "type": "http",\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["在 WorkBuddy 的自定义连接器里新建 MCP 服务器，粘贴上面的 JSON。", "保存后让助理列一下 SolHub 的产品，确认工具已加载。"]
        : ["Create a custom MCP connector in WorkBuddy and paste the JSON above.", "Ask the assistant to list SolHub products to confirm."],
      note: tokHint,
    },
    {
      id: "trae",
      name: "Trae",
      badge: "T",
      color: "#00B96B",
      blocks: [
        {
          label: ".trae/mcp.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["把配置存到项目根目录的 .trae/mcp.json。", "首次使用在「设置 → MCP」打开项目级开关，之后让助理列一下 SolHub 的产品确认加载。"]
        : ["Save the config as .trae/mcp.json in your project root.", "Turn on project-level MCP in Settings → MCP the first time, then ask the assistant to list SolHub products."],
      note: tokHint,
    },
  ];
}

/** 示例问题只列当前工具真正能完成的事（查产品 / 开发者 / 活动 / 提交与发起） */
const EXAMPLES = (locale: Locale) => {
  const zh = locale === "zh";
  return zh
    ? [
        {
          icon: Search,
          title: "研究与比较",
          desc: "在产品库里找产品、读简介、看分类和标签，快速比较同类替代品。",
          prompts: [
            "找几个和 Calendly 类似的日程工具，比较一下它们的定位。",
            "SolHub 上收录了哪些适合独立开发者的 AI 产品？",
            "查一下 Libraries.dev 是做什么的，属于哪个分类。",
          ],
        },
        {
          icon: Users,
          title: "看开发者",
          desc: "浏览独立开发者名录，按方向或认证状态找到对的人。",
          prompts: [
            "列一下做设计工具的开发者。",
            "有哪些已认证的 AI 方向开发者？",
            "搜一下开发者 solyoung 的资料和作品。",
          ],
        },
        {
          icon: Send,
          title: "发布与参与",
          desc: "登录后让 AI 代你提交产品、查看或起草活动，写操作与网页共用同一套校验和积分规则。",
          prompts: [
            "把这个网站提交到 SolHub 产品库：https://example.com",
            "帮我看看 SolHub 现在有哪些活动可以报名。",
            "创建一个开发者聚会活动草稿，标题叫「周末见面会」。",
          ],
        },
      ]
    : [
        {
          icon: Search,
          title: "Research and compare",
          desc: "Find products, read summaries, categories and tags, and compare alternatives in the catalog.",
          prompts: [
            "Find alternatives to Calendly on SolHub and compare their positioning.",
            "Which AI products for indie developers are in the catalog?",
            "Tell me about Libraries.dev and its category.",
          ],
        },
        {
          icon: Users,
          title: "Meet the builders",
          desc: "Browse the developer directory by focus or verification status and see what they build.",
          prompts: [
            "List developers building design tools.",
            "Which verified developers focus on AI?",
            "Look up the developer solyoung.",
          ],
        },
        {
          icon: Send,
          title: "Publish and participate",
          desc: "After sign-in, let AI submit a product, check events or draft one — same validation and points rules as the web app.",
          prompts: [
            "Submit this site to SolHub: https://example.com",
            "What events can I join on SolHub right now?",
            "Draft a meetup event titled “Weekend Gathering”.",
          ],
        },
      ];
};

export default function McpConnect({ locale, endpoint }: Props) {
  const zh = locale === "zh";
  const [token, setToken] = useState("");
  const [copied, setCopied] = useState("");
  const [selected, setSelected] = useState("claude-code");
  const list = clients(locale);
  const client = list.find((c) => c.id === selected) || list[0];
  const examples = EXAMPLES(locale);

  useEffect(() => {
    setToken(getAuthToken()?.token || "");
  }, []);

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied(""), 1800);
    } catch {
      setCopied("");
    }
  }

  const ClientLogo = ({ c, large }: { c: Client; large?: boolean }) => {
    const box = large ? "h-8 w-8 rounded-[10px]" : "h-9 w-9 rounded-[14px]";
    if (!c.logo) {
      return (
        <span
          className={`flex ${box} shrink-0 items-center justify-center font-mono text-sm font-bold`}
          style={{ backgroundColor: `${c.color}1a`, color: c.color }}
          aria-hidden
        >
          {c.badge}
        </span>
      );
    }
    if (c.logoFull) {
      return <img src={c.logo} alt="" aria-hidden className={`${box} shrink-0 object-contain`} />;
    }
    return (
      <span className={`flex ${box} shrink-0 items-center justify-center bg-white ring-1 ring-black/5`}>
        <img src={c.logo} alt="" aria-hidden className="h-[62%] w-[62%] object-contain" />
      </span>
    );
  };

  const CopyBtn = ({ text, id }: { text: string; id: string }) => (
    <button
      type="button"
      onClick={() => copy(text, id)}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-[9px] border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground transition hover:border-border-strong hover:opacity-90"
    >
      {copied === id ? <Check size={12} /> : <Copy size={12} />}
      {copied === id ? (zh ? "已复制" : "Copied") : zh ? "复制" : "Copy"}
    </button>
  );

  return (
    <div className="space-y-14 sm:space-y-16">
      {/* ---------- 你可以做什么 ---------- */}
      <section id="use-cases">
        <h2 className="font-display text-[22px] font-extrabold tracking-tight text-foreground sm:text-2xl">
          {zh ? "你可以做什么" : "What you can do"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {zh ? "用大白话提问，助理会自动选对工具。点击任意问题即可复制。" : "Ask in plain language — your assistant picks the right tool. Click any prompt to copy it."}
        </p>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {examples.map((group) => {
            const Icon = group.icon;
            return (
              <div key={group.title} className="card p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
                    <Icon size={15} aria-hidden />
                  </span>
                  <h3 className="text-sm font-bold text-foreground">{group.title}</h3>
                </div>
                <p className="mt-2.5 min-h-[2.5rem] text-xs leading-relaxed text-muted-foreground">{group.desc}</p>
                <div className="mt-3.5 space-y-2">
                  {group.prompts.map((prompt) => {
                    const key = `ex-${prompt}`;
                    return (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => copy(prompt, key)}
                        title={zh ? "点击复制" : "Click to copy"}
                        className="flex w-full items-start justify-between gap-2 rounded-[12px] border border-border bg-secondary/30 px-3 py-2.5 text-left text-[12px] leading-relaxed text-foreground/85 transition hover:border-accent/50 hover:bg-card"
                      >
                        <span>“{prompt}”</span>
                        {copied === key ? (
                          <Check size={13} className="mt-0.5 shrink-0 text-accent" />
                        ) : (
                          <Copy size={13} className="mt-0.5 shrink-0 text-muted-foreground" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ---------- 安装 ---------- */}
      <section id="install">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-[22px] font-extrabold tracking-tight text-foreground sm:text-2xl">
              {zh ? "安装" : "Install"}
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {zh ? "选一个 AI 工具。登录后命令会自动带上你的令牌。" : "Pick your AI tool. Signed-in commands include your token automatically."}
            </p>
          </div>
          {!token && (
            <a
              href={p("/login/", locale)}
              className="btn btn-outline btn-sm"
            >
              <LogIn size={14} aria-hidden />
              {zh ? "登录以解锁写操作" : "Sign in to unlock writes"}
            </a>
          )}
        </div>

        <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {list.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelected(c.id)}
              aria-pressed={selected === c.id}
              className={`relative flex flex-col items-center gap-2 rounded-[18px] border px-2 py-4 text-center transition ${
                selected === c.id
                  ? "border-accent/60 bg-card shadow-sm ring-1 ring-accent/20"
                  : "border-border bg-card/60 hover:border-border-strong hover:bg-card"
              }`}
            >
              {selected === c.id && (
                <span className="absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white">
                  <Check size={10} strokeWidth={3} aria-hidden />
                </span>
              )}
              <ClientLogo c={c} />
              <span className="text-xs font-semibold text-foreground">{c.name}</span>
            </button>
          ))}
        </div>

        <div className="card mt-5 p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <ClientLogo c={client} large />
            <div>
              <h3 className="text-base font-bold text-foreground">{client.name}</h3>
              <p className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
                {zh ? "Streamable HTTP · 远程 MCP" : "Streamable HTTP · remote MCP"}
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-3">
            {client.blocks.map((block) => {
              const text = block.text(endpoint, token);
              const key = `${client.id}-${block.label}`;
              return (
                <div key={block.label} className="overflow-hidden rounded-[14px] border border-border bg-secondary/35">
                  <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
                    <span className="font-mono text-[11px] text-muted-foreground">{block.label}</span>
                    <CopyBtn text={text} id={key} />
                  </div>
                  <pre className="max-h-60 overflow-auto p-3.5 font-mono text-[11.5px] leading-relaxed text-foreground">
                    {text}
                  </pre>
                </div>
              );
            })}
          </div>

          <ol className="mt-5 space-y-2.5 text-xs leading-relaxed text-muted-foreground">
            {client.steps.map((step, i) => (
              <li key={step} className="flex gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-[10px] font-bold text-foreground/70">
                  {i + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>

          {client.note && (
            <p className="mt-4 flex items-start gap-2 rounded-[12px] border border-border bg-secondary/30 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
              <KeyRound size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden />
              {client.note}
            </p>
          )}
        </div>
      </section>

      {/* ---------- 令牌说明 ---------- */}
      <section id="auth" className="card overflow-hidden">
        <div className="grid gap-6 p-5 sm:grid-cols-[1.25fr_0.75fr] sm:p-7">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck size={18} className="text-accent" aria-hidden />
              <h2 className="text-base font-bold text-foreground">{zh ? "关于登录令牌" : "About the session token"}</h2>
            </div>
            <p className="mt-3 text-xs leading-6 text-muted-foreground">
              {zh
                ? "SolHub 用网站登录态鉴权，不发放独立 API Key。登录后本页会读取你的会话令牌并自动写进上面的安装命令；令牌等同于你的登录态，不要分享给别人。退出登录或改密码后令牌失效，重新登录复制新的即可。"
                : "SolHub uses your website session, not a separate API key. Once signed in, this page reads your session token and fills it into the commands above. The token is equivalent to your login — never share it. Signing out or changing your password invalidates it; sign in again for a new one."}
            </p>
            <div className="mt-4 flex flex-wrap gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 text-foreground/80">
                <Check size={14} className="text-accent" aria-hidden />
                {token
                  ? zh
                    ? "只读 + 写入全部可用"
                    : "Read + write enabled"
                  : zh
                    ? "只读工具无需令牌"
                    : "Read tools need no token"}
              </span>
              <a href={p("/my-submissions/", locale)} className="inline-flex items-center gap-1.5 text-accent hover:underline">
                {zh ? "账号与安全设置" : "Account settings"} <ExternalLink size={12} aria-hidden />
              </a>
            </div>
          </div>

          <div className="flex flex-col justify-center rounded-[16px] border border-border bg-secondary/30 p-4">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${token ? "bg-success" : "bg-muted-foreground/50"}`}></span>
              <span className="text-[13px] font-semibold text-foreground">
                {token ? (zh ? "已登录 · 读写全开" : "Signed in · read + write") : zh ? "未登录 · 仅只读" : "Not signed in · read only"}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
              {token
                ? zh
                  ? "安装命令已自动带上你的会话令牌，复制上面的命令即可。"
                  : "The commands above already include your session token — just copy and run."
                : zh
                  ? "登录 SolHub 后回到本页，安装命令会自动带上令牌。"
                  : "Sign in to SolHub and come back — the install commands will include your token."}
            </p>
            {!token && (
              <a href={p("/login/", locale)} className="btn btn-primary btn-sm mt-3 self-start">
                <LogIn size={14} aria-hidden />
                {zh ? "登录 SolHub" : "Sign in"}
              </a>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

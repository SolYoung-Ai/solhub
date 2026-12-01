import { useEffect, useState } from "react";
import { Braces, Check, Copy, ExternalLink, KeyRound, LogIn } from "lucide-react";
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
  unavailable?: boolean;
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
      id: "chatgpt",
      name: "ChatGPT",
      badge: "GPT",
      color: "#10A37F",
      logo: "/icons/mcp/openai.svg",
      blocks: [{ label: zh ? "服务器地址" : "Server URL", text: (u) => u }],
      steps: zh
        ? ["ChatGPT 自定义 MCP 要求 OAuth 登录，而 SolHub 目前用会话令牌鉴权。", "写操作请用 Claude Code / Cursor / WorkBuddy；其他客户端可直接做只读查询。"]
        : ["ChatGPT custom MCP requires OAuth; SolHub currently uses session tokens.", "Use Claude Code / Cursor / WorkBuddy for writes; read-only queries work elsewhere."],
      note: zh ? "暂不支持 OAuth，因此不提供误导性的「一键添加」。" : "No OAuth support yet — no misleading one-click button here.",
      unavailable: true,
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
        ? ["在 WorkBuddy 的自定义连接器里新建 MCP 服务器，粘贴上面的 JSON。", "保存后让助手列一下 SolHub 的产品，确认工具已加载。"]
        : ["Create a custom MCP connector in WorkBuddy and paste the JSON above.", "Ask the assistant to list SolHub products to confirm."],
      note: tokHint,
    },
    {
      id: "other",
      name: zh ? "其他" : "Other",
      badge: "{}",
      color: "#8B8B8B",
      blocks: [
        {
          label: "mcp.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "type": "http",\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["任何支持 Streamable HTTP 的 AI 工具都可以用上面的地址连接。", "若客户端支持自定义请求头，登录后把令牌填进 Authorization 即可解锁写操作。"]
        : ["Any AI tool with Streamable HTTP support can connect using the URL above.", "If it supports custom headers, paste the signed-in token into Authorization to unlock writes."],
      note: zh ? "验证方式：问一句「SolHub 上有哪些产品？」" : "Check it works: ask “What products are on SolHub?”",
    },
  ];
}

const EXAMPLES = (locale: Locale) => {
  const zh = locale === "zh";
  return zh
    ? [
        {
          title: "研究与比较",
          desc: "在产品库里找值得看的站点，读简介、看分类和标签，找到同类替代品。",
          prompts: [
            "找几个和 Calendly 类似的日程工具，比较一下它们的定位。",
            "SolHub 上有哪些适合独立开发者的 AI 工具？",
            "查一下 Libraries.dev 是做什么的，属于哪个分类。",
          ],
        },
        {
          title: "追踪热点",
          desc: "按分类读当天热点，或按关键词搜某个话题的最新消息。",
          prompts: [
            "今天 AI 类有什么值得看的新闻？给我 5 条。",
            "搜一下最近关于「开源」的热点。",
            "这周的羊毛/免费资源有哪些？",
          ],
        },
        {
          title: "发布与参与",
          desc: "登录后让 AI 帮你提交产品、发起活动，操作前会先给你预览。",
          prompts: [
            "把这个网站提交到 SolHub 产品库：https://example.com",
            "帮我看看 SolHub 现在有哪些活动可以报名。",
            "创建一个创作者聚会活动草稿，标题叫「周末见面会」。",
          ],
        },
      ]
    : [
        {
          title: "Research and compare",
          desc: "Find products worth a look, read their summaries, categories and tags, and discover alternatives.",
          prompts: [
            "Find alternatives to Calendly on SolHub and compare them.",
            "What AI tools for indie developers are in the catalog?",
            "Tell me about Libraries.dev and its category.",
          ],
        },
        {
          title: "Discover what's new",
          desc: "Read today's headlines by category or search a topic across the hot feed.",
          prompts: [
            "Show me the top 5 AI stories today.",
            "Search the hot feed for “open source”.",
            "What freebies are trending this week?",
          ],
        },
        {
          title: "Publish and participate",
          desc: "After sign-in, let AI submit a product or draft an event — always previewed first.",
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
    const box = large ? "h-8 w-8 rounded-lg" : "h-9 w-9 rounded-xl";
    if (!c.logo) {
      return (
        <span
          className={`flex ${box} shrink-0 items-center justify-center bg-secondary text-muted-foreground`}
        >
          <Braces size={large ? 15 : 17} />
        </span>
      );
    }
    if (c.logoFull) {
      return <img src={c.logo} alt="" aria-hidden className={`${box} shrink-0 object-contain`} />;
    }
    return (
      <span className={`flex ${box} shrink-0 items-center justify-center bg-white`}>
        <img src={c.logo} alt="" aria-hidden className="h-[62%] w-[62%] object-contain" />
      </span>
    );
  };

  const CopyBtn = ({ text, id }: { text: string; id: string }) => (
    <button
      type="button"
      onClick={() => copy(text, id)}
      className="seg-thumb inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold text-foreground transition hover:opacity-80"
    >
      {copied === id ? <Check size={13} /> : <Copy size={13} />}
      {copied === id ? (zh ? "已复制" : "Copied") : zh ? "复制" : "Copy"}
    </button>
  );

  return (
    <div className="space-y-16">
      {/* ---------- 你可以做什么 ---------- */}
      <section id="use-cases">
        <h2 className="text-2xl font-extrabold tracking-tight text-foreground">
          {zh ? "你可以做什么" : "What you can do"}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {zh ? "用大白话提问，助手会自动选对工具。" : "Ask in plain language. Your assistant picks the right tool."}
        </p>
        <div className="mt-7 grid gap-5 md:grid-cols-3">
          {examples.map((group) => (
            <div key={group.title} className="glass-panel rounded-2xl p-5">
              <h3 className="text-sm font-bold text-foreground">{group.title}</h3>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{group.desc}</p>
              <div className="mt-4 space-y-2">
                {group.prompts.map((prompt) => {
                  const key = `ex-${prompt}`;
                  return (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => copy(prompt, key)}
                      title={zh ? "点击复制" : "Click to copy"}
                      className="flex w-full items-start justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-left text-xs leading-relaxed text-foreground/80 transition hover:border-accent/50"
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
          ))}
        </div>
      </section>

      {/* ---------- 安装 ---------- */}
      <section id="install">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight text-foreground">{zh ? "安装" : "Install"}</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {zh ? "选一个 AI 工具。登录后命令会自动带上你的令牌。" : "Pick your AI tool. Signed-in commands include your token automatically."}
            </p>
          </div>
          {!token && (
            <a
              href={p("/login/", locale)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground transition hover:opacity-80"
            >
              <LogIn size={14} />
              {zh ? "登录以解锁写操作" : "Sign in to unlock writes"}
            </a>
          )}
        </div>

        <div className="mt-6 grid grid-cols-3 gap-2.5 sm:grid-cols-5">
          {list.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelected(c.id)}
              className={`flex flex-col items-center gap-2 rounded-2xl border px-2 py-4 text-center transition ${
                selected === c.id ? "border-accent bg-card shadow-sm" : "border-border bg-card/60 hover:border-accent/40"
              }`}
            >
              <ClientLogo c={c} />
              <span className="text-xs font-semibold text-foreground">{c.name}</span>
              {c.unavailable && (
                <span className="text-[10px] text-muted-foreground">{zh ? "暂不支持" : "Limited"}</span>
              )}
            </button>
          ))}
        </div>

        <div className="glass-panel mt-5 rounded-2xl p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <ClientLogo c={client} large />
            <h3 className="text-base font-bold text-foreground">{client.name}</h3>
          </div>

          <div className="mt-5 space-y-4">
            {client.blocks.map((block) => {
              const text = block.text(endpoint, token);
              const key = `${client.id}-${block.label}`;
              return (
                <div key={block.label}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground">{block.label}</span>
                    <CopyBtn text={text} id={key} />
                  </div>
                  <pre className="max-h-56 overflow-auto rounded-xl border border-border bg-secondary/40 p-3.5 font-mono text-[11px] leading-relaxed text-foreground">
                    {text}
                  </pre>
                </div>
              );
            })}
          </div>

          <ol className="mt-5 space-y-2 text-xs leading-relaxed text-muted-foreground">
            {client.steps.map((step, i) => (
              <li key={step} className="flex gap-2">
                <span className="font-mono font-bold text-accent">{i + 1}.</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>

          {client.note && (
            <p className="mt-4 flex items-start gap-2 rounded-xl border border-border bg-secondary/30 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
              <KeyRound size={13} className="mt-0.5 shrink-0 text-accent" />
              {client.note}
            </p>
          )}
        </div>
      </section>

      {/* ---------- 令牌说明 ---------- */}
      <section id="auth" className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <KeyRound size={18} className="text-accent" />
          <h2 className="text-base font-bold text-foreground">{zh ? "关于登录令牌" : "About the session token"}</h2>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          {zh
            ? "SolHub 用网站登录态鉴权，不发放独立 API Key。登录后本页会读取你的会话令牌并自动写进上面的安装命令；令牌等同于你的登录态，不要分享给别人。退出登录或改密码后令牌失效，重新登录复制新的即可。"
            : "SolHub uses your website session, not a separate API key. Once signed in, this page reads your session token and fills it into the commands above. The token is equivalent to your login — never share it. Signing out or changing your password invalidates it; sign in again for a new one."}
        </p>
        <div className="mt-4 flex flex-wrap gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-foreground/80">
            <Check size={14} className="text-accent" />
            {token
              ? zh
                ? "已登录 · 读写全开"
                : "Signed in · read + write"
              : zh
                ? "未登录 · 只读工具可用"
                : "Not signed in · read tools work"}
          </span>
          <a href={p("/my-submissions/", locale)} className="inline-flex items-center gap-1.5 text-accent hover:underline">
            {zh ? "账号与安全设置" : "Account settings"} <ExternalLink size={12} />
          </a>
        </div>
      </section>
    </div>
  );
}

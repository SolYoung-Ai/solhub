import { useEffect, useState } from "react";
import { Check, ChevronDown, Copy, KeyRound, LogIn } from "lucide-react";
import { getAuthToken, subscribeAuth } from "@/lib/session";
import { fetchMe } from "@/lib/auth";
import { p } from "@/lib/paths";
import { MCP_CLIENTS } from "@/data/mcp-clients";
import type { Locale } from "@/i18n";

interface Props {
  locale: Locale;
  endpoint: string;
}

type Block = { label: string; text: (url: string, token: string) => string };
type ClientSpec = { blocks: Block[]; steps: string[]; note?: string };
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
  const hdr = (t: string) => (t ? `,\n      "headers": { "Authorization": "Bearer ${t}" }` : "");
  const tokHint = zh
    ? "登录后自动填入你的会话令牌；未登录时只能调用只读工具。"
    : "Your session token is filled in after sign-in. Without it, only read tools work.";

  const specs: Record<string, ClientSpec> = {
    "claude-code": {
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
    claude: {
      blocks: [{ label: zh ? "服务器地址" : "Server URL", text: (u) => u }],
      steps: zh
        ? ["打开 Claude 的 Customize → Connectors → Add → Custom → Web。", "命名为 SolHub，粘贴上面的服务器地址并保存。"]
        : ["Open Customize → Connectors → Add → Custom → Web in Claude.", "Name it SolHub, paste the server URL, and save."],
      note: zh
        ? "Claude 网页端只支持静态请求头，只读工具开箱即用；写操作请改用 Claude Code。"
        : "Claude on the web only supports static headers; read tools work out of the box. Use Claude Code for writes.",
    },
    codex: {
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
    "gemini-cli": {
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
    antigravity: {
      blocks: [
        {
          label: "mcp_config.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "serverUrl": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? [
            "把配置写进全局 ~/.gemini/config/mcp_config.json，或项目内 .agents/mcp_config.json。",
            "在 Agent 面板的 MCP 管理里刷新/重载，确认 solhub 工具出现。",
          ]
        : [
            "Add it to the global ~/.gemini/config/mcp_config.json or a workspace .agents/mcp_config.json.",
            "Reload from the agent's MCP panel and confirm the solhub tools show up.",
          ],
      note: tokHint,
    },
    vscode: {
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
    "copilot-cli": {
      blocks: [
        {
          label: zh ? "终端" : "Terminal",
          text: (u, t) => `copilot mcp add --transport http${t ? " \\\n  " + bearer(t) : ""} solhub ${u}`,
        },
        {
          label: "~/.copilot/mcp-config.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "type": "http",\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["用上面的命令添加，或把配置并入 ~/.copilot/mcp-config.json。", "重启 Copilot CLI，输入 /mcp 确认 solhub 工具已加载。"]
        : ["Add it with the command above or merge the JSON into ~/.copilot/mcp-config.json.", "Restart Copilot CLI and check /mcp for the solhub tools."],
      note: tokHint,
    },
    cursor: {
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
    windsurf: {
      blocks: [
        {
          label: "~/.codeium/windsurf/mcp_config.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "serverUrl": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["打开 Cascade → MCP → View raw config，或直接编辑上面的文件。", "保存后点 Refresh，确认 solhub 工具出现在列表里。"]
        : ["Open Cascade → MCP → View raw config, or edit the file above.", "Save, hit Refresh, and confirm the solhub tools appear."],
      note: tokHint,
    },
    cline: {
      blocks: [
        {
          label: "cline_mcp_settings.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "type": "streamableHttp",\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["Cline 面板 → MCP Servers → Configure MCP Servers（或用 Remote Servers 直接添加）。", "保存后确认 solhub 显示已连接、工具已列出。"]
        : ["Open MCP Servers → Configure MCP Servers in Cline (or add a remote server directly).", "Save and confirm solhub is connected with its tools listed."],
      note: tokHint,
    },
    "roo-code": {
      blocks: [
        {
          label: ".roo/mcp.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "type": "streamable-http",\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["在 Roo Code 的 MCP 设置里编辑配置，或写入项目根目录的 .roo/mcp.json。", "保存后确认 solhub 状态为已连接。"]
        : ["Edit the MCP settings in Roo Code, or save the config as .roo/mcp.json in your project root.", "Save and confirm solhub shows as connected."],
      note: tokHint,
    },
    opencode: {
      blocks: [
        {
          label: "opencode.json",
          text: (u, t) =>
            `{\n  "$schema": "https://opencode.ai/config.json",\n  "mcp": {\n    "solhub": {\n      "type": "remote",\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["把配置写进项目或全局的 opencode.json（~/.config/opencode/opencode.json）。", "重启 OpenCode，运行 /mcp 或直接提问确认工具加载。"]
        : ["Paste it into your project or global opencode.json (~/.config/opencode/opencode.json).", "Restart OpenCode and check /mcp or just ask a question."],
      note: tokHint,
    },
    zed: {
      blocks: [
        {
          label: "~/.config/zed/settings.json",
          text: (u, t) =>
            `{\n  "context_servers": {\n    "solhub": {\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["打开 Zed 设置 → AI → MCP Servers → Add Remote Server，或把配置并入 settings.json。", "确认 solhub 已连接，工具出现在 Agent 面板里。"]
        : ["Open Settings → AI → MCP Servers → Add Remote Server in Zed, or merge the JSON into settings.json.", "Confirm solhub is connected and its tools show in the Agent panel."],
      note: tokHint,
    },
    continue: {
      blocks: [
        {
          label: "~/.continue/config.yaml",
          text: (u, t) =>
            `mcpServers:\n  - name: solhub\n    type: streamable-http\n    url: ${u}${t ? `\n    requestOptions:\n      headers:\n        Authorization: "Bearer ${t}"` : ""}`,
        },
      ],
      steps: zh
        ? ["把上面的 YAML 并入 ~/.continue/config.yaml（或放进 .continue/mcpServers/ 目录）。", "重载 Continue，确认 solhub 工具可用。"]
        : ["Merge the YAML into ~/.continue/config.yaml (or drop it into .continue/mcpServers/).", "Reload Continue and confirm the solhub tools are available."],
      note: tokHint,
    },
    amp: {
      blocks: [
        {
          label: "~/.config/amp/settings.json",
          text: (u, t) =>
            `{\n  "amp.mcpServers": {\n    "solhub": {\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["运行 amp config edit 打开设置文件，或直接编辑 ~/.config/amp/settings.json。", "保存后重启 Amp，让助理查一下 SolHub 产品确认加载。"]
        : ["Run amp config edit, or edit ~/.config/amp/settings.json directly.", "Restart Amp and ask the assistant to list SolHub products to confirm."],
      note: tokHint,
    },
    warp: {
      blocks: [
        {
          label: ".warp/.mcp.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["在 Warp Drive → MCP Servers → + Add 添加，或写入项目 .warp/.mcp.json（用户级 ~/.warp/.mcp.json）。", "启动 solhub 服务，确认工具列表出现。"]
        : ["Add it from Warp Drive → MCP Servers → + Add, or save it as .warp/.mcp.json (~/.warp/.mcp.json for user level).", "Start the solhub server and confirm its tools appear."],
      note: zh
        ? "老版本 Warp 的界面只填 URL：写操作需要在配置文件里带 Authorization 头，建议升级到最新版。"
        : "Older Warp builds only take a URL in the UI; writes need the Authorization header in the config file — upgrade if needed.",
    },
    jetbrains: {
      blocks: [
        {
          label: ".junie/mcp/mcp.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "url": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["在 JetBrains AI Assistant / Junie 的 MCP 设置里添加，或写入项目 .junie/mcp/mcp.json（用户级 ~/.junie/mcp/mcp.json）。", "保存后在对话里让助理列一下 SolHub 产品，确认工具加载。"]
        : ["Add it in JetBrains AI Assistant / Junie MCP settings, or save it as .junie/mcp/mcp.json (~/.junie/mcp/mcp.json for user level).", "Ask the assistant to list SolHub products to confirm."],
      note: tokHint,
    },
    "qwen-code": {
      blocks: [
        {
          label: zh ? "终端" : "Terminal",
          text: (u, t) => `qwen mcp add --transport http solhub ${u}${t ? " \\\n  " + bearer(t) : ""}`,
        },
        {
          label: "~/.qwen/settings.json",
          text: (u, t) =>
            `{\n  "mcpServers": {\n    "solhub": {\n      "httpUrl": "${u}"${hdr(t)}\n    }\n  }\n}`,
        },
      ],
      steps: zh
        ? ["运行命令添加服务器，或把配置写进 ~/.qwen/settings.json。", "重启 Qwen Code，运行 /mcp 确认连接。"]
        : ["Run the command or paste the config into ~/.qwen/settings.json.", "Restart Qwen Code and run /mcp to confirm."],
      note: tokHint,
    },
    "kimi-cli": {
      blocks: [
        {
          label: zh ? "终端" : "Terminal",
          text: (u, t) => `kimi mcp add --transport http solhub ${u}${t ? " \\\n  " + bearer(t) : ""}`,
        },
      ],
      steps: zh
        ? ["在终端运行上面的命令。", "启动 Kimi CLI，运行 /mcp 或直接提问确认工具已加载。"]
        : ["Run the command in your terminal.", "Start Kimi CLI and run /mcp or ask a question to confirm."],
      note: tokHint,
    },
    trae: {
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
    workbuddy: {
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
  };

  return MCP_CLIENTS.map((meta) => {
    const spec = specs[meta.id] || { blocks: [], steps: [] };
    return {
      id: meta.id,
      name: meta.name,
      badge: meta.letter,
      color: meta.color,
      logo: meta.logo,
      logoFull: meta.logoFull,
      blocks: spec.blocks,
      steps: spec.steps,
      note: spec.note,
    };
  });
}

export default function McpConnect({ locale, endpoint }: Props) {
  const zh = locale === "zh";
  const [token, setToken] = useState("");
  /* 登录态确认中：避免已登录时先闪一下「未登录 · 仅只读」 */
  const [tokenReady, setTokenReady] = useState(false);
  const [copied, setCopied] = useState("");
  const [selected, setSelected] = useState("claude-code");
  const [showMore, setShowMore] = useState(false);
  const list = clients(locale);
  const client = list.find((c) => c.id === selected) || list[0];
  const PRIMARY_IDS = ["claude-code", "cursor", "codex", "vscode", "windsurf", "gemini-cli"];
  const primaryClients = PRIMARY_IDS.map((id) => list.find((c) => c.id === id)).filter(Boolean) as Client[];
  const moreClients = list.filter((c) => !PRIMARY_IDS.includes(c.id));

  useEffect(() => {
    let alive = true;
    const load = () => {
      setToken(getAuthToken()?.token || "");
      /* 本地可能只有 HttpOnly Cookie 会话：通过 /me 回填令牌后再读 */
      void fetchMe().then(() => {
        if (!alive) return;
        setToken(getAuthToken()?.token || "");
        setTokenReady(true);
      });
    };
    load();
    const off = subscribeAuth(load);
    return () => {
      alive = false;
      off();
    };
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

  const ClientLogo = ({ c, size = "md" }: { c: Client; size?: "sm" | "md" | "lg" }) => {
    const box = size === "lg" ? "h-8 w-8 rounded-[10px]" : size === "sm" ? "h-4 w-4 rounded-[5px]" : "h-7 w-7 rounded-[8px]";
    if (!c.logo) {
      return (
        <span
          className={`flex ${box} shrink-0 items-center justify-center font-mono ${size === "sm" ? "text-[6px]" : "text-[10px]"} font-bold tracking-tight`}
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
    <div className="mx-auto max-w-4xl">
      {/* ---------- 安装 ---------- */}
      <section id="install">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-[22px] font-extrabold tracking-tight text-foreground sm:text-2xl">
              {zh ? "选择你的 AI 客户端" : "Pick your AI client"}
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
              {zh
                ? `已适配 ${list.length} 款，选好直接复制配置。登录后命令会自动带入令牌。`
                : `${list.length} clients supported — pick one and copy the config. Signed-in commands include your token automatically.`}
            </p>
          </div>
          {tokenReady && token ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-success/30 bg-success/10 px-3 py-1 text-[11.5px] font-medium text-success">
              <span className="h-1.5 w-1.5 rounded-full bg-success"></span>
              {zh ? "已登录 · 写操作可用" : "Signed in · writes enabled"}
            </span>
          ) : tokenReady ? (
            <a href={p("/login/", locale)} className="btn btn-outline btn-sm">
              <LogIn size={14} aria-hidden />
              {zh ? "登录以解锁写操作" : "Sign in to unlock writes"}
            </a>
          ) : (
            <span className="text-[11.5px] text-muted-foreground">{zh ? "正在确认登录状态…" : "Checking sign-in…"}</span>
          )}
        </div>

        <div className="mt-5">
          <div className="flex flex-wrap gap-2">
            {primaryClients.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelected(c.id)}
                aria-pressed={selected === c.id}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  selected === c.id
                    ? "border-accent/60 bg-accent/5 text-foreground ring-1 ring-accent/20"
                    : "border-border bg-card text-foreground/75 hover:border-border-strong hover:text-foreground"
                }`}
              >
                <ClientLogo c={c} size="sm" />
                {c.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              aria-expanded={showMore}
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:border-border-strong hover:text-foreground"
            >
              {zh ? `更多客户端（${moreClients.length}）` : `More clients (${moreClients.length})`}
              <ChevronDown size={13} className={`transition-transform ${showMore ? "rotate-180" : ""}`} aria-hidden />
            </button>
          </div>
          {showMore && (
            <div className="mt-2.5 flex flex-wrap gap-2 rounded-[14px] border border-border bg-card p-3">
              {moreClients.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelected(c.id);
                    setShowMore(false);
                  }}
                  aria-pressed={selected === c.id}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition ${
                    selected === c.id
                      ? "border-accent/60 bg-accent/5 text-foreground"
                      : "border-border bg-card text-foreground/75 hover:border-border-strong hover:text-foreground"
                  }`}
                >
                  <ClientLogo c={c} size="sm" />
                  {c.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card mt-4 p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <ClientLogo c={client} size="lg" />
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

        <p className="mt-3 text-[11.5px] leading-5 text-muted-foreground">
          {zh
            ? "列表里没有你的工具？任何支持 Streamable HTTP 的 MCP 客户端都能接入：填入端点地址，写操作再带上 Authorization: Bearer <会话令牌> 即可。"
            : "Using something else? Any client that speaks Streamable HTTP works: point it at the endpoint and add Authorization: Bearer <token> for writes."}
        </p>
      </section>

      <p className="mt-3 text-[11.5px] leading-5 text-muted-foreground">
        {zh
          ? "本页使用你的 SolHub 登录态作为会话令牌，等同于登录态，请勿分享；退出登录或修改密码后会立即失效。"
          : "This page uses your SolHub session token — never share it. Signing out or changing your password revokes it immediately."}
      </p>
    </div>
  );
}

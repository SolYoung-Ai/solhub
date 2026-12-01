import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, LogIn } from "lucide-react";
import { getAuthToken } from "@/lib/session";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";

interface Props {
  locale: Locale;
  endpoint: string;
}

const COPY = {
  zh: {
    title: "你的连接信息",
    tokenLabel: "会话令牌（写操作需要）",
    tokenHint: "登录后才能拿到令牌。令牌等同于你的登录态，不要发给别人。",
    login: "去登录",
    copy: "复制",
    copied: "已复制",
    noToken: "未登录 · 只读工具无需令牌",
    endpointLabel: "MCP Server URL",
    configTitle: "AI 客户端配置",
    configHint: "把下面这段填进 Claude Desktop / Cursor / ChatGPT / WorkBuddy 的 MCP 配置；把 <令牌> 换成上面复制的内容。只需要查数据的话，删掉 headers 整段即可。",
    note: "令牌随登录会话签发，30 天有效；退出登录或改密码后失效，重新登录复制新的即可。",
  },
  en: {
    title: "Your connection details",
    tokenLabel: "Session token (needed for writes)",
    tokenHint: "Sign in to get a token. It is equivalent to your login session — never share it.",
    login: "Sign in",
    copy: "Copy",
    copied: "Copied",
    noToken: "Not signed in · read-only tools need no token",
    endpointLabel: "MCP Server URL",
    configTitle: "AI client configuration",
    configHint: "Paste this into your MCP config in Claude Desktop / Cursor / ChatGPT / WorkBuddy, replacing <TOKEN> with the copied value. For read-only use, drop the headers block entirely.",
    note: "Tokens are issued with your login session and last 30 days. Signing out or changing your password invalidates them — just sign in again and copy the new one.",
  },
};

export default function McpConnect({ locale, endpoint }: Props) {
  const c = COPY[locale];
  const [token, setToken] = useState("");
  const [copied, setCopied] = useState<"token" | "url" | "config" | "">("");

  useEffect(() => {
    setToken(getAuthToken()?.token || "");
  }, []);

  const config = JSON.stringify(
    {
      mcpServers: {
        solhub: {
          url: endpoint,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        },
      },
    },
    null,
    2,
  );

  async function copy(text: string, which: "token" | "url" | "config") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      window.setTimeout(() => setCopied(""), 1800);
    } catch {
      setCopied("");
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-2">
          <KeyRound size={18} className="text-accent" />
          <h2 className="text-base font-bold text-foreground">{c.title}</h2>
        </div>

        <label className="mt-5 block text-xs font-semibold text-muted-foreground">{c.endpointLabel}</label>
        <div className="mt-2 flex items-stretch gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-secondary/40 px-3 py-2.5 font-mono text-xs text-foreground">
            {endpoint}
          </code>
          <button
            type="button"
            onClick={() => copy(endpoint, "url")}
            className="seg-thumb inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground transition hover:opacity-80"
          >
            {copied === "url" ? <Check size={14} /> : <Copy size={14} />}
            {copied === "url" ? c.copied : c.copy}
          </button>
        </div>

        <label className="mt-5 block text-xs font-semibold text-muted-foreground">{c.tokenLabel}</label>
        {token ? (
          <div className="mt-2 flex items-stretch gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-secondary/40 px-3 py-2.5 font-mono text-xs text-foreground">
              {token}
            </code>
            <button
              type="button"
              onClick={() => copy(token, "token")}
              className="seg-thumb inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground transition hover:opacity-80"
            >
              {copied === "token" ? <Check size={14} /> : <Copy size={14} />}
              {copied === "token" ? c.copied : c.copy}
            </button>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-secondary/30 px-3 py-3">
            <span className="text-xs text-muted-foreground">{c.noToken}</span>
            <a
              href={p("/login/", locale)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition hover:opacity-80"
            >
              <LogIn size={13} />
              {c.login}
            </a>
          </div>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{c.tokenHint}</p>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <h2 className="text-base font-bold text-foreground">{c.configTitle}</h2>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{c.configHint}</p>
        <div className="relative mt-3">
          <pre className="max-h-72 overflow-auto rounded-xl border border-border bg-secondary/40 p-4 font-mono text-[11px] leading-relaxed text-foreground">{config}</pre>
          <button
            type="button"
            onClick={() => copy(config, "config")}
            className="seg-thumb absolute right-2 top-2 inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground transition hover:opacity-80"
          >
            {copied === "config" ? <Check size={13} /> : <Copy size={13} />}
            {copied === "config" ? c.copied : c.copy}
          </button>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">{c.note}</p>
      </div>
    </div>
  );
}

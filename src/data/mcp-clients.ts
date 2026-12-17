/**
 * 可接入 SolHub MCP 的客户端 / Agent 清单（首屏「已适配」与安装选择器共用）。
 *
 * 图标放 public/icons/mcp/；没有官方图标的用品牌色字母徽标兜底。
 * 增删客户端时同步 src/islands/McpConnect.tsx 里的配置模板与 steps。
 */
export interface McpClientMeta {
  id: string;
  name: string;
  logo?: string;
  logoFull?: boolean;
  letter: string;
  color: string;
}

export const MCP_CLIENTS: McpClientMeta[] = [
  { id: "claude-code", name: "Claude Code", logo: "/icons/mcp/claude.svg", letter: "CC", color: "#D97757" },
  { id: "claude", name: "Claude", logo: "/icons/mcp/claude.svg", letter: "CL", color: "#D97757" },
  { id: "codex", name: "Codex", logo: "/icons/mcp/openai.svg", letter: "CX", color: "#10A37F" },
  { id: "gemini-cli", name: "Gemini CLI", logo: "/icons/mcp/gemini.svg", letter: "GM", color: "#4285F4" },
  { id: "antigravity", name: "Antigravity", letter: "AG", color: "#4285F4" },
  { id: "vscode", name: "VS Code", logo: "/icons/mcp/vscode.svg", letter: "VS", color: "#007ACC" },
  { id: "copilot-cli", name: "Copilot CLI", logo: "/icons/mcp/githubcopilot.svg", letter: "GH", color: "#24292F" },
  { id: "cursor", name: "Cursor", logo: "/icons/mcp/cursor.svg", letter: "CU", color: "#111827" },
  { id: "windsurf", name: "Windsurf", logo: "/icons/mcp/windsurf.svg", letter: "WS", color: "#0EA5A4" },
  { id: "cline", name: "Cline", logo: "/icons/mcp/cline.svg", letter: "CL", color: "#2563EB" },
  { id: "roo-code", name: "Roo Code", letter: "RC", color: "#7C3AED" },
  { id: "opencode", name: "OpenCode", logo: "/icons/mcp/opencode.svg", letter: "OC", color: "#111827" },
  { id: "zed", name: "Zed", logo: "/icons/mcp/zedindustries.svg", letter: "ZD", color: "#111827" },
  { id: "continue", name: "Continue", letter: "CT", color: "#0D9488" },
  { id: "amp", name: "Amp", logo: "/icons/mcp/amp.svg", letter: "AM", color: "#111827" },
  { id: "warp", name: "Warp", logo: "/icons/mcp/warp.svg", letter: "WP", color: "#111827" },
  { id: "jetbrains", name: "JetBrains AI", logo: "/icons/mcp/jetbrains.svg", letter: "JB", color: "#111827" },
  { id: "qwen-code", name: "Qwen Code", logo: "/icons/mcp/qwen.svg", letter: "QW", color: "#615CED" },
  { id: "kimi-cli", name: "Kimi CLI", logo: "/icons/mcp/kimi.svg", letter: "KM", color: "#111827" },
  { id: "trae", name: "Trae", logo: "/icons/mcp/trae.svg", letter: "TR", color: "#00B96B" },
  { id: "workbuddy", name: "WorkBuddy", logo: "/icons/mcp/workbuddy.svg", logoFull: true, letter: "WB", color: "#F59E0B" },
];

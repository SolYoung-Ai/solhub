/**
 * 前端持有的会话令牌（Bearer transport）。
 *
 * 背景：认证 API 部署在 solhub-auth.solyoung.top，站点是 solhub.work，
 * 属于跨站。iOS Safari 的 ITP（防跨站跟踪）会直接拦截这个第三方 Cookie，
 * 导致 /me 这类带凭证的请求被浏览器掐掉（报「连不上认证服务」）。
 *
 * 解决：邮箱登录成功后，后端额外回传一个令牌，前端保存后用
 * X-Solhub-Session 头带上去。这是「跨域请求 + 自定义头」，ITP 不会拦。
 *
 * 存储：localStorage（跨标签页、刷新后仍在），不可用时回退 sessionStorage。
 * 以前只存 sessionStorage，新开标签页/重开浏览器就掉登录，表现为「浏览中途掉登录」。
 * 每次变更都会广播 solhub:auth-changed，让导航、提交页、MCP 页同步刷新。
 *
 * 注意：令牌存在本地（非 HttpOnly），理论上比 Cookie 更怕 XSS；
 * 权衡之后选择这种方案是因为它能让移动端真正可用，且只对已登录会话有效、
 * 站点本身又是静态站、风险可控。桌面端仍保留 HttpOnly Cookie 作为兜底。
 */

export type AuthTokenType = "email";

export interface AuthToken {
  type: AuthTokenType;
  token: string;
}

const KEY = "solhub:auth";
export const AUTH_EVENT = "solhub:auth-changed";

function readRaw(): string | null {
  try {
    const local = localStorage.getItem(KEY);
    if (local) return local;
  } catch {
    /* 隐私模式禁用 localStorage */
  }
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** 同步本地存储变更（同页组件订阅）；跨标签页由 storage 事件通知。 */
export function emitAuthChange(): void {
  try {
    window.dispatchEvent(new Event(AUTH_EVENT));
  } catch {
    /* 非浏览器环境 */
  }
}

export function getAuthToken(): AuthToken | null {
  try {
    const raw = readRaw();
    if (!raw) return null;
    const t = JSON.parse(raw) as AuthToken;
    /* 只认邮箱会话：GitHub 通道已下线，旧的 github 令牌一律当作未登录。 */
    if (t && t.type === "email" && typeof t.token === "string" && t.token) {
      return t;
    }
    return null;
  } catch {
    return null;
  }
}

export function setAuthToken(t: AuthToken | null): void {
  const prev = getAuthToken();
  const next = t && t.token ? t : null;
  const prevRaw = prev ? JSON.stringify(prev) : "";
  const nextRaw = next ? JSON.stringify(next) : "";
  if (prevRaw === nextRaw) {
    /* 历史会话可能还只在 sessionStorage：顺手落到 localStorage 并清掉旧值 */
    if (nextRaw) {
      try {
        localStorage.setItem(KEY, nextRaw);
      } catch { /* ignore */ }
      try {
        sessionStorage.removeItem(KEY);
      } catch { /* ignore */ }
    }
    return;
  }
  try {
    if (nextRaw) localStorage.setItem(KEY, nextRaw);
    else localStorage.removeItem(KEY);
  } catch {
    /* 隐私模式 / 配额不足时回退 sessionStorage */
  }
  try {
    if (nextRaw) sessionStorage.setItem(KEY, nextRaw);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* 隐私模式 / 配额不足时忽略 */
  }
  emitAuthChange();
}

export function clearAuthToken(): void {
  setAuthToken(null);
}

/** 订阅登录态变化：同页自定义事件 + 跨标签页 storage 事件。返回取消订阅函数。 */
export function subscribeAuth(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === "solhub:me") cb();
  };
  window.addEventListener(AUTH_EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(AUTH_EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

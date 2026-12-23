import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  AtSign,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Pencil,
  ShieldCheck,
  Ticket,
  User,
  UserPlus,
  Zap,
} from "lucide-react";
import { loginEmail, registerEmail } from "@/lib/auth";
import VerifyCodeField from "@/components/VerifyCodeField";
import PasswordMeter from "@/components/PasswordMeter";
import { passwordProblem } from "@/lib/password";
import { p, safeNextPath } from "@/lib/paths";
import { REF_STORE_KEY, resolveInviter } from "@/lib/wallet";
import type { Locale } from "@/i18n";
import { SegmentedControl } from "glisse";
import "glisse/styles.css";
import { usesEnglishCopy, tr } from "@/i18n";

/**
 * 独立登录 / 注册页面（替代小弹窗）。
 * 左侧：登录后能做什么；右侧：邮箱 + 密码表单（登录 / 注册双 Tab）。
 * 支持 ?next= 相对路径登录后回跳。
 */
export default function AuthPage({ locale = "zh", next = "" }: { locale?: Locale; next?: string }) {
  const en = usesEnglishCopy(locale);
  const [mode, setMode] = useState<"login" | "register">("login");
  /* 邀请码：URL 上带的优先，其次用浏览时存下的（先逛后注册也不丢） */
  const [inviteRef, setInviteRef] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviter, setInviter] = useState<{ login: string; name: string } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [code, setCode] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* 未注册邮箱登录后切到注册的提示（正向引导，不用红色报错样式） */
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    /* 支持 /login/?mode=register 直接打开注册态（未注册登录跳转后会写进地址栏） */
    if (new URLSearchParams(window.location.search).get("mode") === "register") {
      setMode("register");
    }
    const q = new URLSearchParams(window.location.search).get("next");
    if (q) {
      const safe = safeNextPath(q, locale, window.location.origin);
      if (safe !== p("/my-submissions/", locale)) {
        window.sessionStorage.setItem("solhub:next", safe);
      }
      const url = new URL(window.location.href);
      url.searchParams.delete("next");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }, []);

  /**
   * 登录后的回跳地址：统一交给 safeNextPath 做同源校验，
   * 兼容不带/带语言前缀的写法，并保留合法查询参数与锚点。
   */
  const safeNext = (): string => {
    try {
      const raw = (window.sessionStorage.getItem("solhub:next") || next || "").trim();
      window.sessionStorage.removeItem("solhub:next");
      return safeNextPath(raw, locale, window.location.origin);
    } catch { /* ignore */ }
    return p("/my-submissions/", locale);
  };

  const validate = (): string | null => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return en ? "Please enter a valid email address." : "请输入正确的邮箱地址。";
    }
    /* 注册走统一门槛（与服务端一致）；登录只拦空值 —— 对已有密码讲强度没有意义 */
    if (mode === "register") {
      const problem = passwordProblem(password, en);
      if (problem) return problem;
    } else if (!password) {
      return en ? "Please enter your password." : "请输入密码。";
    }
    if (mode === "register" && handle.trim() && !/^[a-z][a-z0-9_]{2,19}$/.test(handle.trim())) {
      return en
        ? "Username must be 3–20 characters: start with a letter, then letters, digits or underscore."
        : "用户名需 3–20 位，字母开头，只能是小写字母、数字或下划线。";
    }
    if (mode === "register" && code.trim().length > 0 && !/^\d{6}$/.test(code.trim())) {
      return en ? "Please enter the full 6-digit code, or clear the field to skip verification." : "请输入完整的 6 位验证码，或清空该栏跳过验证。";
    }
    if (mode === "register" && !agreed) {
      return en
        ? "Please read and agree to the Terms of Service and Privacy Policy before creating an account."
        : "请先阅读并同意《用户协议》和《隐私政策》后再注册。";
    }
    return null;
  };

  useEffect(() => {
    const fromUrl = (new URLSearchParams(window.location.search).get("ref") || "").trim().toUpperCase();
    let stored = "";
    try {
      stored = (localStorage.getItem(REF_STORE_KEY) || "").trim().toUpperCase();
    } catch {
      /* 私密模式 */
    }
    const code = fromUrl || stored;
    if (!code) return;
    setInviteRef(code);
    void resolveInviter(code).then((who) => {
      if (who) setInviter({ login: who.login, name: who.name });
    });
  }, []);

  const submit = async () => {
    const v = validate();
    if (v) { setError(v); return; }
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = mode === "login"
      ? await loginEmail(email.trim(), password)
      : await registerEmail(email.trim(), password, displayName.trim(), handle.trim(), code.trim(), inviteRef);
    setBusy(false);
    if (!result.ok) {
      /* 邮箱还没注册：不报「服务端异常 / 密码错误」，直接切到注册并保留已填的邮箱和密码 */
      if (result.code === "account_not_found") {
        setMode("register");
        setNotice(
          en
            ? "This email isn’t registered yet — switched to Sign up. Verify your email to create the account."
            : "该邮箱还没有注册，已为你切换到注册；验证邮箱后即可创建账号。",
        );
        try {
          const url = new URL(window.location.href);
          url.searchParams.set("mode", "register");
          window.history.replaceState(null, "", url);
        } catch { /* 忽略地址栏更新失败 */ }
        return;
      }
      if (result.movedTo) setEmail(result.movedTo);
      setError(result.error || (en ? "Something went wrong." : "操作失败，请重试。"));
      return;
    }
    try {
      if (inviteRef) localStorage.removeItem(REF_STORE_KEY);
    } catch {
      /* 忽略 */
    }
    window.location.href = safeNext();
  };

  const benefits: { icon: ReactNode; title: string; desc: string }[] = [
    {
      icon: <Zap className="h-4 w-4" aria-hidden="true" />,
      title: en ? "One-click publishing" : "提交即上线",
      desc: en
        ? "Submit while logged in — if your link opens, the product goes live on the community list instantly."
        : "登录后提交，官网链接可正常打开即自动收录上线，无需等待审核。",
    },
    {
      icon: <Pencil className="h-4 w-4" aria-hidden="true" />,
      title: en ? "Manage anytime" : "随时管理",
      desc: en
        ? "Edit or delete your published products whenever you want from Account → Security."
        : "在「个人中心」随时编辑或删除已收录的产品与工具。",
    },
    {
      icon: <ShieldCheck className="h-4 w-4" aria-hidden="true" />,
      title: en ? "Auto reachability check" : "自动可达性检查",
      desc: en
        ? "At submit time we run an automated HTTP reachability check (HTTP status only) so accessible links go live right away; manual verification is separate."
        : "提交时自动做可达性检查（仅 HTTP 状态），链接可访问即可上线；人工核验另行标注。",
    },
    {
      icon: <CheckCircle2 className="h-4 w-4" aria-hidden="true" />,
      title: en ? "Your developer profile" : "个人开发者主页",
      desc: en
        ? "Set a display name, bio and website so users know who built the product."
        : "设置昵称、简介与个人网站，让用户了解产品背后的开发者。",
    },
  ];

  return (
    <div className="container-page py-10 sm:py-16">
      <div className="mx-auto grid w-full max-w-4xl items-stretch gap-8 lg:grid-cols-[1fr_400px] lg:gap-12">
        {/* 左侧：登录后能做什么 */}
        <div className="order-2 lg:order-1">
          {/* text-balance：这行中文在 1440 宽下会把「一切」拆成 一 / 切 两行，
              末尾落一个孤字；balance 让两行长度接近，看着才不别扭 */}
          <h1 className="mt-2 text-balance font-display text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            {en ? "One account, everything managed" : "一个账号，管理你在 SolHub 的一切"}
          </h1>
          <ul className="mt-6 space-y-5">
            {benefits.map((b) => (
              <li key={b.title} className="flex gap-3">
                <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-border bg-card text-accent shadow-sm">
                  {b.icon}
                </span>
                <div>
                  <p className="text-sm font-bold text-foreground">{b.title}</p>
                  <p className="mt-0.5 text-[13px] leading-6 text-muted-foreground">{b.desc}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-8 card p-4 text-xs leading-6 text-muted-foreground">
            {en
              ? "Sessions are stored in secure HttpOnly cookies; passwords are hashed with PBKDF2 (600k iterations). We can never see your password."
              : "会话保存在安全的 HttpOnly Cookie 中；密码经 PBKDF2（10 万次迭代）加盐哈希存储，任何人（包括我们）都无法查看原文。"}
          </p>
        </div>

        {/* 右侧：表单卡片 —— 厚玻璃面板，边缘高光 + 大范围落影，浮在页面色场之上 */}
        <div className="order-1 lg:order-2">
          <div className="glass-panel rounded-[18px] p-6 sm:p-8">
            <div className="mb-5 flex flex-col items-center gap-2">
              <img src={p("/solhub-mark.png?v=2")} alt="SolHub" width={52} height={52} className="block h-[52px] w-[52px]" />
              <p className="font-display text-[15px] font-extrabold tracking-tight text-foreground">
                {locale === "zh" ? "SolHub-初创玩家" : locale === "zh-tw" ? "SolHub-初創玩家" : "SolHub"}
              </p>
              <p className="font-display text-[12px] font-semibold tracking-tight text-muted-foreground">
                {tr(
                  locale,
                  "想法，在这里长成果实。",
                  "Ideas grow into fruit here.",
                  "アイデアはここで実になる。",
                  "아이디어가 여기서 열매가 됩니다.",
                  "想法，在這裡長成果實。",
                )}
              </p>
            </div>
            {/* Tab 切换：iOS 分段控件（凹槽 + 浮起的玻璃滑块）
                glisse 的每段是定宽（--lg-tab-width），滑块和标签层都按这个值算
                位移；传 w-full 只会让两段各占 84px 挤在左边、右边空一截。
                这里按内容宽度居中，尺寸/字号在 global.css 的 .auth-tabs 里放大
                一档（36px 高、14px 标签），和 44px 的输入框、主按钮对齐。 */}
            <div className="mb-6 flex justify-center">
              <SegmentedControl
                size="md"
                className="auth-tabs"
                aria-label={en ? "Account action" : "账号操作"}
              items={[
                {
                  value: "login",
                  label: (
                    /* 图标 + 文字是自拼的 inline-flex 标签：glisse 的字冠裁剪对它
                       不适用，居中交给 global.css 里的覆盖（见 .lg-tab-text:has） */
                    <span className="inline-flex items-center gap-1.5">
                      <UserPlus className="h-4 w-4" aria-hidden="true" />
                      {en ? "Log in" : "登录"}
                    </span>
                  ),
                },
                {
                  value: "register",
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <User className="h-4 w-4" aria-hidden="true" />
                      {en ? "Sign up" : "注册"}
                    </span>
                  ),
                },
              ]}
              value={mode}
              onValueChange={(v) => {
                const nextMode = v as "login" | "register";
                setMode(nextMode);
                setError(null);
                setNotice(null);
                try {
                  const url = new URL(window.location.href);
                  if (nextMode === "register") url.searchParams.set("mode", "register");
                  else url.searchParams.delete("mode");
                  window.history.replaceState(null, "", url);
                } catch { /* 忽略 */ }
              }}
            />
            </div>

            {/* 带着邀请码来的：只提一句谁邀请，不再用「送积分」做卖点 */}
            {mode === "register" && inviteRef && (
              <div id="invite-banner" className="flex items-start gap-2 rounded-[10px] border border-border bg-secondary/40 px-3 py-2.5 text-[12px] leading-5 text-muted-foreground">
                <span className="text-accent" aria-hidden="true">✦</span>
                <span>
                  {inviter
                    ? en
                      ? `Invited by ${inviter.name} (@${inviter.login}).`
                      : `${inviter.name}（@${inviter.login}）邀请你加入。`
                    : en
                      ? `Invite code ${inviteRef} applied.`
                      : `已带入邀请码 ${inviteRef}。`}
                </span>
              </div>
            )}

            <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
              {mode === "register" && (
                <label className="block">
                  <span className="label">{en ? "Display name (optional)" : "昵称（可选）"}</span>
                  <div className="relative mt-1.5">
                    <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      maxLength={40}
                      placeholder={en ? "Your name" : "你的名字"}
                      className="input !h-11 !pl-9"
                    />
                  </div>
                </label>
              )}

              {mode === "register" && (
                <label className="block">
                  <span className="label">
                    {en ? "Username (optional)" : "用户名（可选）"}
                  </span>
                  <div className="relative mt-1.5">
                    <AtSign className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <input
                      type="text"
                      value={handle}
                      onChange={(e) => { setHandle(e.target.value.toLowerCase()); setError(null); }}
                      maxLength={20}
                      placeholder={en ? "yourname" : "你的用户名"}
                      autoComplete="username"
                      className="input !h-11 !pl-9"
                    />
                  </div>
                  <span className="mt-1 block text-[11px] text-muted-foreground">
                    {en
                      ? "Your public page is /@username. Leave blank and we'll pick one from your email."
                      : "它就是你主页地址里的名字（/@用户名），留空则自动按邮箱生成。"}
                  </span>
                </label>
              )}

              <label className="block">
                <span className="label">{en ? "Email" : "邮箱"}</span>
                <div className="relative mt-1.5">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => { setEmail(e.target.value); setError(null); setNotice(null); setCode(""); }}
                    placeholder="you@example.com"
                    autoComplete="email"
                    autoFocus
                    className="input !h-11 !pl-9"
                    required
                  />
                </div>
              </label>

              {mode === "register" && (
                <VerifyCodeField
                  email={email}
                  purpose="register"
                  code={code}
                  onCodeChange={setCode}
                  onError={setError}
                  locale={locale}
                  optional
                />
              )}

              {/* 邀请码：手填或从 ?ref= 带入。留空表示不填，不影响注册。 */}
              {mode === "register" && !inviteRef && (
                <button
                  type="button"
                  onClick={() => setInviteOpen(true)}
                  className="flex items-center gap-1 text-[12px] text-muted-foreground transition-colors hover:text-accent"
                >
                  <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
                  {en ? "Have an invite code?" : "有邀请码？"}
                </button>
              )}
              {mode === "register" && inviteOpen && (
                <label className="block">
                  <span className="label">{en ? "Invite code (optional)" : "邀请码（可选）"}</span>
                  <div className="relative mt-1.5">
                    <Ticket className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <input
                      type="text"
                      value={inviteRef}
                      onChange={(e) => { setInviteRef(e.target.value.toUpperCase()); setError(null); }}
                      placeholder={en ? "e.g. ABCD2345" : "例如 ABCD2345"}
                      maxLength={12}
                      className="input !h-11 !pl-9 uppercase tracking-wide"
                    />
                  </div>
                </label>
              )}

              <label className="block">
                <span className="label">{en ? "Password" : "密码"}</span>
                <div className="relative mt-1.5">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <input
                    type={showPwd ? "text" : "password"}
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); setError(null); setNotice(null); }}
                    placeholder={en ? "At least 8 characters" : "至少 8 位"}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    className="input !h-11 !pl-9 !pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    aria-label={showPwd ? (en ? "Hide password" : "隐藏密码") : (en ? "Show password" : "显示密码")}
                  >
                    {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {/* 只有注册才给强度反馈：登录时对已有密码评头论足没有任何意义 */}
                {mode !== "login" && <PasswordMeter value={password} en={en} />}
              </label>

              {mode === "login" && (
                <p className="text-right text-xs">
                  <a
                    href={p("/forgot-password/", locale)}
                    className="text-muted-foreground underline-offset-4 transition-colors hover:text-accent hover:underline"
                  >
                    {en ? "Forgot password?" : "忘记密码？"}
                  </a>
                </p>
              )}

              {mode === "register" && (
                <label className="flex items-start gap-2 text-[12px] leading-5 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={agreed}
                    onChange={(e) => {
                      setAgreed(e.target.checked);
                      setError(null);
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                    required
                  />
                  <span>
                    {en ? (
                      <>
                        I have read and agree to the{" "}
                        <a href={p("/terms/", locale)} target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-2 hover:text-accent">
                          Terms of Service
                        </a>{" "}
                        and{" "}
                        <a href={p("/privacy/", locale)} target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-2 hover:text-accent">
                          Privacy Policy
                        </a>
                        .
                      </>
                    ) : (
                      <>
                        我已阅读并同意{" "}
                        <a href={p("/terms/", locale)} target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-2 hover:text-accent">
                          《用户协议》
                        </a>{" "}
                        和{" "}
                        <a href={p("/privacy/", locale)} target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-2 hover:text-accent">
                          《隐私政策》
                        </a>
                        。
                      </>
                    )}
                  </span>
                </label>
              )}

              {notice && (
                <p className="rounded-[10px] bg-accent/10 px-3 py-2.5 text-[13px] leading-5 text-accent" role="status">
                  {notice}
                </p>
              )}

              {error && (
                <p className="rounded-[10px] bg-destructive/10 px-3 py-2.5 text-[13px] text-destructive" role="alert">{error}</p>
              )}

              <button type="submit" disabled={busy} className="btn btn-accent btn-lg w-full justify-center !text-sm">
                {busy ? (
                  <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {en ? "Working…" : "处理中…"}</>
                ) : mode === "login" ? (
                  <>{en ? "Log in" : "登录"} <ArrowRight className="h-4 w-4" aria-hidden="true" /></>
                ) : (
                  <>{en ? "Create account" : "创建账号"} <ArrowRight className="h-4 w-4" aria-hidden="true" /></>
                )}
              </button>

              <p className="text-center text-xs leading-6 text-muted-foreground">
                {mode === "login" ? (
                  en
                    ? "No account yet? Switch to Sign up above — it takes 10 seconds."
                    : "还没有账号？切换到上方「注册」，10 秒即可创建。"
                ) : (
                  en
                    ? "Already have an account? Switch to Log in above."
                    : "已有账号？切换到上方「登录」即可。"
                )}
              </p>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

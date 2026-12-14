import { useEffect, useState } from "react";
import { ArrowRight, Check, Gift, Loader2, Lock, Mail, User } from "lucide-react";
import { loginEmail, registerEmail } from "@/lib/auth";
import PasswordMeter from "@/components/PasswordMeter";
import { passwordProblem } from "@/lib/password";
import { REF_STORE_KEY, resolveInviter } from "@/lib/wallet";
import { NET_ERROR } from "@/lib/net";
import type { Locale } from "@/i18n";
import { usesEnglishCopy } from "@/i18n";

/**
 * 邀请落地页的注册卡
 * ------------------
 * 被邀请人从 ?ref= 进来，这里只做两件事：
 * 1. 用一块显眼的奖励区讲清「谁邀请你 + 你得到什么」（注册即 100 积分）；
 * 2. 让注册路径尽量短，成功后直接落到 /wallet/，积分余额就摆在眼前。
 */

interface Props {
  locale?: Locale;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HANDLE_RE = /^[a-z][a-z0-9_]{2,19}$/;

export default function JoinSignup({ locale = "zh" }: Props) {
  const en = usesEnglishCopy(locale);
  const [mode, setMode] = useState<"register" | "login">("register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [inviteRef, setInviteRef] = useState("");
  const [inviter, setInviter] = useState<{ login: string; name: string; avatar?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      if (who) setInviter({ login: who.login, name: who.name, avatar: who.avatar });
    });
  }, []);

  const submit = async () => {
    const mail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(mail)) {
      setError(en ? "Enter a valid email." : "请输入正确的邮箱。");
      return;
    }
    if (mode === "register") {
      const problem = passwordProblem(password, en);
      if (problem) {
        setError(problem);
        return;
      }
    } else if (!password) {
      setError(en ? "Enter your password." : "请输入密码。");
      return;
    }
    if (mode === "register" && handle.trim() && !HANDLE_RE.test(handle.trim())) {
      setError(
        en
          ? "Username: 3–20 chars, starts with a letter, lowercase/numbers/underscore."
          : "用户名 3–20 位，字母开头，只能小写字母、数字或下划线。",
      );
      return;
    }
    setBusy(true);
    setError(null);
    const result =
      mode === "login"
        ? await loginEmail(mail, password)
        : await registerEmail(mail, password, displayName.trim(), handle.trim(), "", inviteRef);
    setBusy(false);
    if (!result.ok) {
      setError(result.error || NET_ERROR);
      return;
    }
    try {
      if (inviteRef) localStorage.removeItem(REF_STORE_KEY);
    } catch {
      /* 忽略 */
    }
    window.location.href = "/wallet/";
  };

  /* 邀请人称呼：标题只放一个名字（避免一行塞两种标识被截断），@handle 放小字 */
  const inviterName = inviter ? inviter.name || `@${inviter.login}` : "";
  const inviterHandle = inviter && inviter.name && inviter.name !== inviter.login ? `@${inviter.login}` : "";

  return (
    <div className="rounded-[18px] border border-border bg-card p-4 shadow-[0_18px_40px_-32px_rgba(60,30,10,.55)] sm:p-5">
      {/* 奖励区：这块要一眼看完「谁邀请我 + 我能拿多少」 */}
      {mode === "register" ? (
        <div className="rounded-[14px] border border-accent/25 bg-accent/[0.07] p-3">
          <div className="flex items-start gap-3">
            {inviter ? (
              inviter.avatar ? (
                <img
                  src={inviter.avatar}
                  alt=""
                  width={34}
                  height={34}
                  className="h-[34px] w-[34px] shrink-0 rounded-full border border-border object-cover"
                />
              ) : (
                <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-accent/15 font-display text-[13px] font-bold text-accent">
                  {(inviter.name || inviter.login).slice(0, 1).toUpperCase()}
                </span>
              )
            ) : (
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
                <Gift className="h-4 w-4" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold leading-snug text-foreground">
                {inviter
                  ? en
                    ? `${inviterName} invited you to SolHub`
                    : `${inviterName} 邀请你加入 SolHub`
                  : en
                    ? "New here? Start with 100 points"
                    : "新用户注册，先拿 100 积分"}
              </p>
              <p className="mt-1 text-[11px] leading-[1.6] text-muted-foreground">
                {inviter
                  ? en
                    ? `${inviterHandle ? inviterHandle + " · " : ""}Sign up and you both get 100 points.`
                    : `${inviterHandle ? inviterHandle + " · " : ""}注册成功，你俩各得 100 积分。`
                  : en
                    ? "Credited to your balance the moment the account is created."
                    : "账号建好自动到账，可直接用来上架产品。"}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <span className="font-display text-[19px] font-extrabold leading-none text-accent">+100</span>
              <span className="mt-0.5 block text-[11px] font-medium text-accent/75">{en ? "points" : "积分"}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-[14px] border border-border bg-secondary/40 px-3 py-2.5">
          <p className="text-[12px] font-semibold text-foreground">{en ? "Welcome back" : "欢迎回来"}</p>
          <p className="mt-0.5 text-[11px] leading-[1.6] text-muted-foreground">
            {en ? "Your points, products and invite link are all inside." : "积分余额、邀请链接、产品管理都在里面。"}
          </p>
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-1 rounded-[10px] bg-secondary/70 p-1">
        {(["register", "login"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setMode(m);
              setError(null);
            }}
            className={`rounded-[10px] py-1.5 text-[12px] font-medium transition-colors ${
              mode === m ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {m === "register" ? (en ? "Sign up" : "注册") : en ? "Sign in" : "登录"}
          </button>
        ))}
      </div>

      <form
        className="mt-3.5 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <label className="block">
          <span className="label mb-1 block">{en ? "Email" : "邮箱"}</span>
          <span className="relative block">
            <Mail
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input !h-10 !pl-9"
              placeholder="you@example.com"
              autoComplete="email"
            />
          </span>
        </label>

        <label className="block">
          <span className="label mb-1 block">{en ? "Password" : "密码"}</span>
          <span className="relative block">
            <Lock
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input !h-10 !pl-9"
              placeholder={en ? "At least 8 characters" : "至少 8 位"}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
            />
          </span>
          {mode === "register" && <PasswordMeter value={password} en={en} />}
        </label>

        {mode === "register" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label mb-1 block">{en ? "Name (optional)" : "昵称（可选）"}</span>
              <span className="relative block">
                <User
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={40}
                  className="input !h-10 !pl-9"
                />
              </span>
            </label>
            <label className="block">
              <span className="label mb-1 block">{en ? "Username (optional)" : "用户名（可选）"}</span>
              <span className="relative block">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-muted-foreground">
                  @
                </span>
                <input
                  type="text"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value.toLowerCase())}
                  maxLength={20}
                  className="input !h-10 !pl-8"
                  placeholder="handle"
                />
              </span>
            </label>
          </div>
        )}

        {error && <p className="rounded-[10px] bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error}</p>}

        <button type="submit" disabled={busy} className="btn btn-accent !h-11 w-full gap-1.5 text-sm disabled:opacity-60">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {mode === "register"
            ? en
              ? "Sign up and claim 100 points"
              : "注册并领取 100 积分"
            : en
              ? "Sign in"
              : "登录"}
          {!busy && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
        </button>
      </form>

      {mode === "register" && (
        <ul className="mt-3 space-y-1">
          {[en ? "Points land before you post anything" : "不用先发布，积分直接到账", en ? "First 5 products are free" : "前 5 个产品免费上架"].map(
            (t) => (
              <li key={t} className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Check className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />
                {t}
              </li>
            ),
          )}
          <li className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Check className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />
            {en ? "Verify your email to publish — takes one click" : "验证邮箱后才能提交产品，邮件里点一下即可"}
          </li>
        </ul>
      )}

      <p className="mt-3 border-t border-border pt-2.5 text-center text-[11px] leading-[1.7] text-muted-foreground">
        {en
          ? "No credit card, one email is enough. Signing up means you agree to the site terms."
          : "不需要信用卡，一个邮箱即可。注册即表示同意站点条款。"}
      </p>
    </div>
  );
}

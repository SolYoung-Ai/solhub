import { useCallback, useEffect, useState } from "react";
import type { Locale } from "@/i18n";
import {
  BadgeCheck,
  Ban,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  Package,
  Search,
  ShieldCheck,
  Ticket,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";
import { p } from "@/lib/paths";
import GoldBadge from "@/components/GoldBadge";
import Avatar from "@/components/Avatar";
import { copyText } from "@/lib/utils";
import {
  adminBan,
  adminDeleteUser,
  adminProducts,
  adminRedeemCreate,
  adminRedeemList,
  adminResetPassword,
  adminStats,
  adminUsers,
  adminVerifyProduct,
  adminVerifyUser,
  adminWalletAdjust,
  adminPaypalConfirm,
  setAdminKey,
  unlockAdmin,
  type AdminRedeemCode,
  type AdminProduct,
  type AdminStats,
  type AdminUser,
} from "@/lib/admin";

function Tag({ tone, children }: { tone: "accent" | "gold" | "danger" | "muted" | "warn"; children: React.ReactNode }) {
  const cls =
    tone === "gold"
      ? "bg-[#fdf3d3] text-[#9a6b00]"
      : tone === "danger"
        ? "bg-destructive/10 text-destructive"
        : tone === "accent"
          ? "bg-accent/10 text-accent"
          : tone === "warn"
            ? "bg-amber-400/15 text-amber-700"
            : "bg-secondary text-muted-foreground";
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${cls}`}>
      {children}
    </span>
  );
}

export default function AdminConsole({ locale = "zh" }: { locale?: Locale }) {
  const [gate, setGate] = useState<"loading" | "unauthorized" | "forbidden" | "locked" | "ok">("loading");
  const [pass, setPass] = useState("");
  const [passBusy, setPassBusy] = useState(false);
  const [passErr, setPassErr] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [tab, setTab] = useState<"users" | "products" | "redeem">("users");
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  /* 兑换码生成 */
  const [redeemPoints, setRedeemPoints] = useState(1000);
  const [redeemCount, setRedeemCount] = useState(1);
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemCodes, setRedeemCodes] = useState<AdminRedeemCode[]>([]);
  const [freshCodes, setFreshCodes] = useState<AdminRedeemCode[]>([]);
  /* 手动调整积分（退款扣回 / 事故补偿） */
  const [adjLogin, setAdjLogin] = useState("");
  const [adjAmount, setAdjAmount] = useState(-1000);
  const [adjNote, setAdjNote] = useState("");
  const [ppLogin, setPpLogin] = useState("");
  const [ppPoints, setPpPoints] = useState(1000);
  const [ppTxn, setPpTxn] = useState("");
  const [ppBusy, setPpBusy] = useState(false);
  const [ppNotice, setPpNotice] = useState("");
  const [adjBusy, setAdjBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 4000);
  };

  const loadRedeem = useCallback(async () => {
    const res = await adminRedeemList();
    if (res.status !== "ok" || !res.data) {
      setError(res.error || "兑换码列表加载失败");
      return;
    }
    setRedeemCodes(res.data.codes || []);
  }, []);

  const createRedeem = async () => {
    setRedeemBusy(true);
    setError(null);
    const res = await adminRedeemCreate(redeemPoints, redeemCount);
    setRedeemBusy(false);
    if (res.status !== "ok" || !res.data) {
      setError(res.error || "生成失败");
      return;
    }
    setFreshCodes(res.data.codes || []);
    flash(`已生成 ${(res.data.codes || []).length} 张 ${redeemPoints} 积分兑换码`);
    void loadRedeem();
  };

  /** 手动调整积分：负数扣回（支付宝退款），正数补偿；扣减最多扣到 0 */
  const adjustPoints = async () => {
    setAdjBusy(true);
    setError(null);
    const res = await adminWalletAdjust(adjLogin.trim(), adjAmount, adjNote.trim());
    setAdjBusy(false);
    if (res.status !== "ok" || !res.data) {
      setError(res.error || "调整失败");
      return;
    }
    const d = res.data;
    flash(
      `${adjLogin.trim()} 余额 ${d.before} → ${d.balance}（${d.applied > 0 ? "+" : ""}${d.applied}）` +
        (d.clamped ? "，余额不足已扣到 0" : ""),
    );
    setAdjNote("");
  };
  const confirmPaypal = async () => {
    if (ppBusy) return;
    const login = ppLogin.trim().toLowerCase();
    const txn = ppTxn.trim();
    if (!login || !ppPoints || !txn) {
      setPpNotice("请填写用户邮箱、积分档位和 PayPal 交易号");
      return;
    }
    setPpBusy(true);
    setPpNotice("");
    try {
      const res = await adminPaypalConfirm(login, ppPoints, txn);
      if (res.status !== "ok" || !res.data) {
        setPpNotice(res.error || "确认失败");
        return;
      }
      setPpNotice(`已确认 ${login} +${ppPoints} 积分（${res.data.dup ? "重复交易号，已幂等" : "新入账"}），余额 ${res.data.balance}`);
      setPpTxn("");
    } finally {
      setPpBusy(false);
    }
  };


  /** 导出兑换码为 CSV（带 BOM，Excel 直接打开不乱码） */
  const downloadCsv = (rows: AdminRedeemCode[], filename: string) => {
    if (rows.length === 0) return;
    const header = "code,points,createdAt,used,usedBy,usedAt\n";
    const body = rows
      .map((c) => `${c.code},${c.points},${c.createdAt},${c.used ? 1 : 0},${c.usedBy || ""},${c.usedAt || ""}`)
      .join("\n");
    const blob = new Blob(["\ufeff" + header + body], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    flash(`已导出 ${rows.length} 张兑换码`);
  };

  const loadStats = useCallback(async () => {
    const res = await adminStats();
    if (res.status === "unauthorized") return setGate("unauthorized");
    if (res.status === "forbidden") return setGate("forbidden");
    if (res.status === "locked") return setGate("locked");
    if (res.status !== "ok" || !res.data) {
      setGate("ok");
      setError(res.error || "加载失败");
      return;
    }
    setStats(res.data);
    setGate("ok");
  }, []);

  const unlock = async () => {
    const key = pass.trim();
    if (!key) return;
    setPassBusy(true);
    setPassErr(null);
    const res = await unlockAdmin(key);
    setPassBusy(false);
    if (res.status === "ok" && res.data) {
      setStats(res.data);
      setPass("");
      setError(null);
      setGate("ok");
      return;
    }
    if (res.status === "unauthorized") return setGate("unauthorized");
    if (res.status === "forbidden") return setGate("forbidden");
    setPassErr(res.status === "locked" ? "口令不正确，请重试。" : res.error || "校验失败，请重试。");
  };

  const lockNow = () => {
    setAdminKey("");
    setStats(null);
    setUsers([]);
    setProducts([]);
    setPass("");
    setPassErr(null);
    setGate("locked");
  };

  const loadUsers = useCallback(async (term: string) => {
    setBusy(true);
    const res = await adminUsers(term);
    setBusy(false);
    if (res.status === "ok" && res.data) setUsers(res.data.users);
    else if (res.status === "locked") setGate("locked");
    else setError(res.error || "加载失败");
  }, []);

  const loadProducts = useCallback(async () => {
    setBusy(true);
    const res = await adminProducts();
    setBusy(false);
    if (res.status === "ok" && res.data) setProducts(res.data.products);
    else if (res.status === "locked") setGate("locked");
    else setError(res.error || "加载失败");
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (gate !== "ok") return;
    if (tab === "users") void loadUsers(q);
    if (tab === "products") void loadProducts();
    if (tab === "redeem") void loadRedeem();
  }, [gate, tab, q, loadUsers, loadProducts]);

  const run = async (fn: () => Promise<{ status: string; error?: string }>, okMsg: string, after?: () => void) => {
    setBusy(true);
    const res = await fn();
    setBusy(false);
    if (res.status !== "ok") {
      if (res.status === "locked") {
        setGate("locked");
        return;
      }
      setError(res.error || "操作失败");
      return;
    }
    setError(null);
    flash(okMsg);
    after?.();
  };

  if (gate === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> 校验管理员身份…
      </div>
    );
  }

  if (gate === "locked") {
    return (
      <div className="mx-auto max-w-sm py-20">
        <div className="text-center">
          <Lock className="mx-auto h-9 w-9 text-muted-foreground/50" />
          <h1 className="mt-4 font-display text-xl font-bold text-foreground">管理后台已锁定</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            请输入管理口令以继续。口令只在本次浏览器会话中记住。
          </p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void unlock();
          }}
          className="mt-6 space-y-3"
        >
          <div className="relative">
            <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="password"
              value={pass}
              onChange={(e) => {
                setPass(e.target.value);
                setPassErr(null);
              }}
              autoFocus
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="管理口令"
              className="w-full rounded-full border border-border bg-secondary/40 py-2.5 pl-9 pr-3 text-center text-[15px] tracking-widest outline-none transition-colors placeholder:tracking-normal placeholder:text-muted-foreground focus:border-accent"
            />
          </div>
          {passErr && <p className="text-center text-[13px] text-destructive">{passErr}</p>}
          <button type="submit" disabled={passBusy || !pass.trim()} className="btn btn-accent w-full">
            {passBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LockOpen className="h-4 w-4" />}
            {passBusy ? "校验中…" : "解锁"}
          </button>
        </form>
        <p className="mt-6 text-center text-[12px] text-muted-foreground">
          口令输入时会自动规整（忽略全角/不可见字符）。如需更换口令，在后端云函数环境变量里更新{" "}
          <code className="rounded bg-secondary px-1 py-0.5">ADMIN_KEY</code>。
        </p>
      </div>
    );
  }

  if (gate !== "ok") {
    return (
      <div className="mx-auto max-w-md py-24 text-center">
        <ShieldCheck className="mx-auto h-9 w-9 text-muted-foreground/50" />
        <h1 className="mt-4 font-display text-xl font-bold text-foreground">管理后台</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {gate === "unauthorized" ? "请先用管理员账号登录。" : "当前账号没有管理权限。"}
        </p>
        <a href={p("/login/?next=" + encodeURIComponent("/guanli/"), locale)} className="btn btn-accent mt-6 inline-flex">
          {gate === "unauthorized" ? "去登录" : "换个账号登录"}
        </a>
      </div>
    );
  }

  const TABS = [
    { key: "users" as const, label: "用户", icon: UserRound },
    { key: "products" as const, label: "产品", icon: Package },
    { key: "redeem" as const, label: "积分", icon: Ticket },
  ];

  return (
    <div className="mx-auto w-full max-w-3xl">
      {/* 顶部 */}
      <div className="border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-accent" />
          <h1 className="font-display text-xl font-bold text-foreground">管理后台</h1>
          <Tag tone="muted">仅管理员可见</Tag>
          <button
            type="button"
            onClick={lockNow}
            className="ml-auto inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:border-accent hover:text-accent"
            title="清除口令，重新上锁"
          >
            <Lock className="h-3 w-3" /> 锁定
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-[12px]">
          <span className="rounded-full border border-border px-2.5 py-1 text-muted-foreground">
            注册用户 <b className="text-foreground">{stats?.users ?? "-"}</b>
          </span>
          <span className="rounded-full border border-border px-2.5 py-1 text-muted-foreground">
            已封禁 <b className="text-foreground">{stats?.banned ?? "-"}</b>
          </span>
          <span className="rounded-full border border-border px-2.5 py-1 text-muted-foreground">
            我 <b className="text-foreground">{stats?.me ?? "-"}</b>
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-stretch border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => { setTab(t.key); setQ(""); }}
            className={`flex flex-1 items-center justify-center gap-1.5 py-3 text-[13px] font-semibold transition-colors ${
              tab === t.key
                ? "border-b-2 border-accent text-foreground"
                : "border-b-2 border-transparent text-muted-foreground hover:bg-secondary/40 hover:text-foreground"
            }`}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      {/* 搜索（用户） */}
      {tab !== "products" && tab !== "redeem" && (
        <div className="py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索昵称 / 邮箱 / 简介"
              className="w-full rounded-full border border-border bg-secondary/40 py-2 pl-9 pr-3 text-[15px] outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
            />
          </div>
        </div>
      )}

      {error && (
        <div className="my-3 rounded-[10px] border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="my-3 rounded-[10px] border border-success/30 bg-success/5 px-3 py-2 text-[13px] text-success">
          {notice}
        </div>
      )}

      {/* 用户列表 */}
      {tab === "users" && (
        <ul className="divide-y divide-border border-t border-border">
          {busy && users.length === 0 && (
            <li className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
            </li>
          )}
          {!busy && users.length === 0 && (
            <li className="py-14 text-center text-sm text-muted-foreground">没有匹配的用户</li>
          )}
          {users.map((u) => (
            <li key={u.login} className="flex items-start gap-3 py-4">
              <Avatar name={u.name} src={u.avatar} className="h-10 w-10 border border-border text-[13px]" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-bold text-foreground">{u.name}</span>
                  {u.verified && <GoldBadge />}
                  {u.isAdmin && <Tag tone="accent">管理员</Tag>}
                  {u.banned && <Tag tone="danger">已封禁</Tag>}
                  {u.emailVerified === true && <Tag tone="muted">邮箱已验证</Tag>}
                  {u.emailVerified === false && <Tag tone="warn">邮箱未验证</Tag>}
                </div>
                <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                  {u.handle && u.handle !== u.login ? <span className="text-foreground">@{u.handle}</span> : null}
                  {u.handle && u.handle !== u.login ? " · " : ""}
                  {u.login} · {u.type === "email" ? "邮箱账号" : "GitHub"} · 注册 {u.createdAt ? u.createdAt.slice(0, 10) : "未知"}
                </div>
                {u.bio && <div className="mt-1 line-clamp-1 text-[13px] text-foreground/70">{u.bio}</div>}
                {u.banned && u.banReason && (
                  <div className="mt-1 text-[12px] text-destructive">封禁原因：{u.banReason}</div>
                )}
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => adminVerifyUser(u.login, !u.verified),
                        u.verified ? `已取消 ${u.name} 的 Verified` : `已给 ${u.name} 加上 Verified`,
                        () => void loadUsers(q),
                      )
                    }
                    className="btn btn-outline !h-7 gap-1.5 px-3 text-xs"
                  >
                    <BadgeCheck className="h-3.5 w-3.5" /> {u.verified ? "取消 Verified" : "加 Verified"}
                  </button>
                  <button
                    type="button"
                    disabled={busy || u.isAdmin}
                    onClick={() => {
                      if (u.banned) {
                        void run(() => adminBan(u.login, false), `已解封 ${u.name}`, () => void loadUsers(q));
                        return;
                      }
                      const reason = window.prompt(`封禁 ${u.name} 的原因（可留空）`, "");
                      if (reason === null) return;
                      void run(() => adminBan(u.login, true, reason), `已封禁 ${u.name}`, () => void loadUsers(q));
                    }}
                    className={`btn btn-outline !h-7 gap-1.5 px-3 text-xs ${u.banned ? "text-success" : "text-destructive"}`}
                  >
                    <Ban className="h-3.5 w-3.5" /> {u.banned ? "解封" : "封禁"}
                  </button>
                  <button
                    type="button"
                    disabled={busy || u.type !== "email"}
                    onClick={() => {
                      if (!window.confirm(`重置 ${u.name} 的密码？将生成一个临时密码。`)) return;
                      void (async () => {
                        setBusy(true);
                        const res = await adminResetPassword(u.login);
                        setBusy(false);
                        if (res.status !== "ok" || !res.data) {
                          setError(res.error || "重置失败");
                          return;
                        }
                        flash(`新密码：${res.data.password}（请转告该用户，登录后尽快修改）`);
                      })();
                    }}
                    className="btn btn-outline !h-7 gap-1.5 px-3 text-xs"
                    title={u.type === "email" ? "" : "GitHub 账号不支持改密码"}
                  >
                    <KeyRound className="h-3.5 w-3.5" /> 重置密码
                  </button>
                  <button
                    type="button"
                    disabled={busy || u.isAdmin}
                    onClick={() => {
                      if (!window.confirm(`删除 ${u.name}（${u.login}）？其资料、关注关系会一并清除，不可恢复。`)) return;
                      void run(() => adminDeleteUser(u.login), `已删除 ${u.name}`, () => void loadUsers(q));
                    }}
                    className="btn btn-outline !h-7 gap-1.5 px-3 text-xs text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> 删除
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* 产品列表 */}
      {/* 兑换码 */}
      {tab === "redeem" && (
        <div className="border-t border-border pt-4">
          <div className="rounded-[14px] border border-border bg-card p-4">
            <p className="text-[13px] font-semibold text-foreground">生成积分兑换码</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              选额度 → 生成 → 复制发给用户。每张码只能用一次，用户兑换后自动进钱包明细。
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {[1000, 3000, 5000].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setRedeemPoints(v)}
                  className={`rounded-full border px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
                    redeemPoints === v
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border text-muted-foreground hover:border-accent/40 hover:text-foreground"
                  }`}
                >
                  {v} 积分
                </button>
              ))}
              <span className="ml-1 text-[12px] text-muted-foreground">数量</span>
              <input
                type="number"
                min={1}
                max={100}
                value={redeemCount}
                onChange={(e) => setRedeemCount(Math.min(100, Math.max(1, Number(e.target.value) || 1)))}
                className="w-16 rounded-[10px] border border-border bg-secondary/40 px-2 py-1.5 text-center text-[12px] outline-none focus:border-accent"
              />
              <button type="button" onClick={() => void createRedeem()} disabled={redeemBusy} className="btn btn-accent !h-8 gap-1.5 px-4 text-xs">
                {redeemBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ticket className="h-3.5 w-3.5" />}
                {redeemBusy ? "生成中…" : "生成"}
              </button>
            </div>

            {freshCodes.length > 0 && (
              <div className="mt-4 rounded-[10px] border border-success/30 bg-success/5 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-semibold text-success">刚生成的 {freshCodes.length} 张（{freshCodes[0].points} 积分 / 张）</p>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void copyText(freshCodes.map((c) => c.code).join("\n")).then((ok) => ok && flash("已复制全部兑换码"))}
                      className="btn btn-outline !h-7 gap-1 px-2.5 text-[11px]"
                    >
                      <Copy className="h-3 w-3" /> 复制全部
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(freshCodes, `solhub-redeem-${freshCodes[0].points}-${new Date().toISOString().slice(0, 10)}.csv`)
                      }
                      className="btn btn-outline !h-7 gap-1 px-2.5 text-[11px]"
                    >
                      <Download className="h-3 w-3" /> CSV
                    </button>
                  </div>
                </div>
                <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                  {freshCodes.map((c) => (
                    <li key={c.code} className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-card px-2.5 py-1.5">
                      <code className="font-mono text-[12px] tracking-wide text-foreground">{c.code}</code>
                      <button
                        type="button"
                        onClick={() => void copyText(c.code).then((ok) => ok && flash("已复制 " + c.code))}
                        className="text-muted-foreground hover:text-accent"
                        aria-label="复制兑换码"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="mt-4 rounded-[14px] border border-border bg-card p-4">
            <p className="text-[13px] font-semibold text-foreground">手动调整积分</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              支付宝侧退款 / 冲正后，用负数把这笔积分扣回；事故补偿用正数。扣减最多扣到 0，不会出现负余额。
            </p>

            <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_110px]">
              <input
                value={adjLogin}
                onChange={(e) => setAdjLogin(e.target.value)}
                placeholder="用户邮箱（登录账号）"
                className="rounded-[10px] border border-border bg-secondary/40 px-2.5 py-2 text-[12px] outline-none placeholder:text-muted-foreground focus:border-accent"
              />
              <input
                type="number"
                value={adjAmount}
                onChange={(e) => setAdjAmount(Math.trunc(Number(e.target.value) || 0))}
                placeholder="±积分"
                className="rounded-[10px] border border-border bg-secondary/40 px-2.5 py-2 text-center text-[12px] outline-none focus:border-accent"
              />
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              {[-1000, -3000, -5000, 1000].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setAdjAmount(v)}
                  className={`rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    adjAmount === v
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border text-muted-foreground hover:border-accent/40 hover:text-foreground"
                  }`}
                >
                  {v > 0 ? `补 ${v}` : `扣 ${-v}`}
                </button>
              ))}
              <input
                value={adjNote}
                onChange={(e) => setAdjNote(e.target.value)}
                placeholder="备注（可选，写进用户积分明细）"
                className="min-w-0 flex-1 rounded-[10px] border border-border bg-secondary/40 px-2.5 py-1.5 text-[12px] outline-none placeholder:text-muted-foreground focus:border-accent"
              />
            </div>

            <div className="mt-2.5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => void adjustPoints()}
                disabled={adjBusy || !adjLogin.trim() || !adjAmount}
                className="btn btn-accent !h-8 gap-1.5 px-4 text-xs"
              >
                {adjBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wallet className="h-3.5 w-3.5" />}
                {adjBusy ? "提交中…" : adjAmount < 0 ? "扣回积分" : "发放积分"}
              </button>
              <span className="text-[12px] text-muted-foreground">操作人记在明细 ref 里（admin:邮箱）</span>
            </div>
          </div>

          <div className="mt-4 rounded-[14px] border border-border bg-card p-4">
            <p className="text-[13px] font-semibold text-foreground">确认 PayPal 充值到账</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              用户在钱包页点「我已付款」后会登记一笔待确认订单；你在 PayPal 交易记录里核对金额与备注后，在这里按交易号确认入账（同一交易号不会重复加分）。
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_110px_minmax(0,1fr)]">
              <input
                value={ppLogin}
                onChange={(e) => setPpLogin(e.target.value)}
                placeholder="用户邮箱（登录账号）"
                className="rounded-[10px] border border-border bg-secondary/40 px-2.5 py-2 text-[12px] outline-none placeholder:text-muted-foreground focus:border-accent"
              />
              <select
                value={ppPoints}
                onChange={(e) => setPpPoints(Number(e.target.value) || 1000)}
                className="rounded-[10px] border border-border bg-secondary/40 px-2.5 py-2 text-[12px] outline-none focus:border-accent"
              >
                <option value={1000}>$2 → 1000 积分</option>
                <option value={3000}>$4 → 3000 积分</option>
                <option value={5000}>$6 → 5000 积分</option>
              </select>
              <input
                value={ppTxn}
                onChange={(e) => setPpTxn(e.target.value)}
                placeholder="PayPal 交易号（Transaction ID）"
                className="rounded-[10px] border border-border bg-secondary/40 px-2.5 py-2 font-mono text-[12px] outline-none placeholder:text-muted-foreground focus:border-accent"
              />
            </div>
            <div className="mt-2.5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => void confirmPaypal()}
                disabled={ppBusy}
                className="btn btn-accent !h-8 gap-1.5 px-4 text-xs"
              >
                {ppBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wallet className="h-3.5 w-3.5" />}
                {ppBusy ? "确认中…" : "确认到账并发放积分"}
              </button>
              {ppNotice && <span className="text-[12px] text-muted-foreground">{ppNotice}</span>}
            </div>
          </div>

          <div className="mt-4">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-semibold text-foreground">最近生成</p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => downloadCsv(redeemCodes.filter((c) => !c.used), `solhub-redeem-unused-${new Date().toISOString().slice(0, 10)}.csv`)}
                  className="text-[12px] text-accent hover:underline"
                >
                  导出未使用 CSV
                </button>
                <button type="button" onClick={() => void loadRedeem()} className="text-[12px] text-accent hover:underline">
                  刷新
                </button>
              </div>
            </div>
            {redeemCodes.length === 0 ? (
              <p className="py-10 text-center text-[12px] text-muted-foreground">还没有生成过兑换码</p>
            ) : (
              <ul className="mt-2 divide-y divide-border border-y border-border">
                {redeemCodes.map((c) => (
                  <li key={c.code} className="flex items-center gap-3 py-2.5">
                    <code className="shrink-0 font-mono text-[12px] tracking-wide text-foreground">{c.code}</code>
                    <span className="shrink-0 rounded-full bg-accent/10 px-1.5 py-0.5 text-[11px] text-accent">{c.points}</span>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
                      {c.used ? `已使用 · @${c.usedBy.split("@")[0]}` : "未使用"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText(c.code).then((ok) => ok && flash("已复制 " + c.code))}
                      className="shrink-0 text-muted-foreground hover:text-accent"
                      aria-label="复制兑换码"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === "products" && (
        <ul className="divide-y divide-border border-t border-border">
          {busy && products.length === 0 && (
            <li className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
            </li>
          )}
          {products.map((prod) => (
            <li key={prod.slug} className="flex items-start gap-3 py-4">
              {prod.icon ? (
                <img src={prod.icon} alt="" className="h-10 w-10 shrink-0 rounded-[10px] border border-border object-cover" />
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border bg-secondary">
                  <Package className="h-4 w-4 text-muted-foreground" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-bold text-foreground">{prod.name}</span>
                  {prod.verified ? <Tag tone="gold">Verified</Tag> : <Tag tone="muted">未 Verified</Tag>}
                  <Tag tone="muted">{prod.source === "catalog" ? "官方目录" : "用户上传"}</Tag>
                </div>
                <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                  {prod.slug}
                  {prod.submittedBy ? ` · 提交者 ${prod.submittedBy}` : ""}
                </div>
                <div className="mt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => adminVerifyProduct(prod.slug, !prod.verified),
                        prod.verified ? `已取消 ${prod.name} 的 Verified` : `已把 ${prod.name} 设为 Verified`,
                        () => void loadProducts(),
                      )
                    }
                    className="btn btn-outline !h-7 gap-1.5 px-3 text-xs"
                  >
                    <BadgeCheck className="h-3.5 w-3.5" /> {prod.verified ? "取消 Verified" : "设为 Verified"}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

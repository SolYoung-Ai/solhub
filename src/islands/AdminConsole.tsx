import { useCallback, useEffect, useState } from "react";
import type { Locale } from "@/i18n";
import {
  BadgeCheck,
  Ban,
  BarChart3,
  Coins,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  Megaphone,
  RefreshCw,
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
  adminAnalytics,
  adminBan,
  adminDeleteUser,
  adminOrderPaypalSync,
  adminOrderSettle,
  adminOrders,
  adminRedeemCreate,
  adminRedeemList,
  adminResetPassword,
  adminSponsorStats,
  adminStats,
  adminUsers,
  adminVerifyUser,
  adminWalletAdjust,
  adminPaypalConfirm,
  setAdminKey,
  unlockAdmin,
  type AdminAnalyticsData,
  type AdminOrder,
  type AdminRedeemCode,
  type AdminSponsorStatsData,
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

function AnalyticsBars({
  points,
  kind,
}: {
  points: { date: string; value: number | null }[];
  kind: "visitors" | "signups";
}) {
  const max = Math.max(1, ...points.map((p) => p.value || 0));
  return (
    <div>
      <div className="flex h-36 items-end gap-[2px]">
        {points.map((p) => {
          const v = p.value;
          const height = v == null ? 0 : Math.max(2, Math.round((v / max) * 100));
          const barClass = kind === "visitors" ? "bg-accent" : "bg-success";
          return (
            <div
              key={p.date}
              className="group relative flex h-full min-w-0 flex-1 items-end"
              title={`${p.date} · ${v == null ? "暂无数据" : `${v} ${kind === "visitors" ? "访客" : "注册"}`}`}
            >
              {v == null ? (
                <div className="h-[2px] w-full rounded-full bg-border" />
              ) : (
                <div
                  className={`w-full rounded-t-[2px] ${barClass} opacity-75 transition-opacity group-hover:opacity-100`}
                  style={{ height: `${height}%` }}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-muted-foreground">
        <span>{points[0]?.date.slice(5)}</span>
        <span>{points[Math.floor(points.length / 2)]?.date.slice(5)}</span>
        <span>{points[points.length - 1]?.date.slice(5)}</span>
      </div>
    </div>
  );
}

function formatAdminTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AdminConsole({ locale = "zh" }: { locale?: Locale }) {
  const [gate, setGate] = useState<"loading" | "unauthorized" | "forbidden" | "locked" | "ok">("loading");
  const [pass, setPass] = useState("");
  const [passBusy, setPassBusy] = useState(false);
  const [passErr, setPassErr] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [tab, setTab] = useState<"users" | "orders" | "redeem" | "sponsors" | "analytics">("users");
  const [sponsorStats, setSponsorStats] = useState<AdminSponsorStatsData | null>(null);
  const [sponsorBusy, setSponsorBusy] = useState(false);
  const [analytics, setAnalytics] = useState<AdminAnalyticsData | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState(30);
  const [analyticsBusy, setAnalyticsBusy] = useState(false);
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  /* 充值订单（支付宝 pay:order:* + PayPal pay:pp:order:*） */
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [ordersBusy, setOrdersBusy] = useState(false);
  const [orderActionKey, setOrderActionKey] = useState<string | null>(null);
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
    setOrders([]);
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

  const loadOrders = useCallback(async () => {
    setOrdersBusy(true);
    const res = await adminOrders();
    setOrdersBusy(false);
    if (res.status === "ok" && res.data) setOrders(res.data.orders || []);
    else if (res.status === "locked") setGate("locked");
    else setError(res.error || "加载失败");
  }, []);

  const loadSponsorStats = useCallback(async () => {
    setSponsorBusy(true);
    const res = await adminSponsorStats();
    setSponsorBusy(false);
    if (res.status === "ok" && res.data) setSponsorStats(res.data);
    else if (res.status === "locked") setGate("locked");
    else setError(res.error || "加载失败");
  }, []);

  const loadAnalytics = useCallback(async (range: number) => {
    setAnalyticsBusy(true);
    const res = await adminAnalytics(range);
    setAnalyticsBusy(false);
    if (res.status === "ok" && res.data) setAnalytics(res.data);
    else if (res.status === "locked") setGate("locked");
    else setError(res.error || "加载失败");
  }, []);

  /** 支付宝订单：向渠道查询并核销，已付款才到账（与用户侧 /pay/sync 同一套幂等逻辑） */
  const settleOrder = async (o: AdminOrder) => {
    if (orderActionKey) return;
    if (!window.confirm(`向支付渠道查询并核销 ${o.login} 的 ${o.points} 积分订单？仅已付款才会到账。`)) return;
    setOrderActionKey(o.key);
    setError(null);
    try {
      const res = await adminOrderSettle(o.login);
      if (res.status === "locked") return setGate("locked");
      if (res.status !== "ok" || !res.data) {
        setError(res.error || "核销失败");
        return;
      }
      const d = res.data;
      if (d.added > 0) flash(`已核销到账 +${d.added} 积分${d.balance !== null ? `（余额 ${d.balance}）` : ""}`);
      else if (d.busy) flash("订单处理中，请稍后再次刷新");
      else flash("未查询到已付款金额，暂未到账");
      await loadOrders();
    } finally {
      setOrderActionKey(null);
    }
  };

  /** PayPal 订单：向 PayPal 查单，已批准则 capture 入账 */
  const syncOrder = async (o: AdminOrder) => {
    if (orderActionKey) return;
    setOrderActionKey(o.key);
    setError(null);
    try {
      const res = await adminOrderPaypalSync(o.login);
      if (res.status === "locked") return setGate("locked");
      if (res.status !== "ok" || !res.data) {
        setError(res.error || "PayPal 查单失败");
        return;
      }
      const d = res.data;
      if (d.status === "granted") flash(`PayPal 已入账${d.points ? ` +${d.points} 积分` : ""}${d.balance !== undefined ? `（余额 ${d.balance}）` : ""}`);
      else if (d.status === "pending") flash(d.busy ? "PayPal 查单处理中，请稍后再试" : "PayPal 尚未完成付款，暂未到账");
      else if (d.status === "none") flash("该账号没有待处理的 PayPal 订单");
      else flash("已同步 PayPal 订单状态");
      await loadOrders();
    } finally {
      setOrderActionKey(null);
    }
  };

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (gate !== "ok") return;
    if (tab === "users") void loadUsers(q);
    if (tab === "orders") void loadOrders();
    if (tab === "redeem") void loadRedeem();
    if (tab === "sponsors") void loadSponsorStats();
    if (tab === "analytics") void loadAnalytics(analyticsRange);
  }, [gate, tab, q, analyticsRange, loadUsers, loadOrders, loadRedeem, loadSponsorStats, loadAnalytics]);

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
    { key: "users" as const, label: "注册用户", icon: UserRound },
    { key: "orders" as const, label: "充值订单", icon: Wallet },
    { key: "redeem" as const, label: "兑换码", icon: Ticket },
    { key: "sponsors" as const, label: "赞助统计", icon: Megaphone },
    { key: "analytics" as const, label: "数据分析", icon: BarChart3 },
  ];

  const anaDays = analytics?.days || [];
  const yesterday = anaDays.length >= 2 ? anaDays[anaDays.length - 2] : null;
  const todayRow = anaDays.length ? anaDays[anaDays.length - 1] : null;
  const last7 = anaDays.slice(-7);
  const last30 = anaDays.slice(-30);
  const visitorVals7 = last7.map((d) => d.visitors).filter((v): v is number => v != null);
  const avgVisitors7 = visitorVals7.length
    ? Math.round(visitorVals7.reduce((sum, v) => sum + v, 0) / visitorVals7.length)
    : null;
  const signups7 = last7.reduce((sum, d) => sum + d.signups, 0);
  const signups30 = last30.reduce((sum, d) => sum + d.signups, 0);
  const maxVisitors = Math.max(0, ...anaDays.map((d) => d.visitors || 0));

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
      {tab === "users" && (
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

      {/* 数据分析 */}
      {tab === "analytics" && (
        <div className="py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-[15px] font-bold text-foreground">数据分析</h2>
              <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                每日访客来自 Cloudflare 官方统计；注册数实时累计。数据只存账务 DO，不占 KV 写入。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="segmented" role="tablist" aria-label="数据时间范围">
                {[7, 30, 90].map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-selected={analyticsRange === r}
                    data-active={analyticsRange === r}
                    onClick={() => setAnalyticsRange(r)}
                    className="segmented-item"
                  >
                    {r} 天
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void loadAnalytics(analyticsRange)}
                disabled={analyticsBusy}
                className="btn btn-outline btn-sm px-3"
              >
                {analyticsBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                刷新
              </button>
            </div>
          </div>

          {analytics?.refreshing && (
            <p className="mt-3 rounded-[10px] border border-accent/25 bg-accent/[0.05] px-3 py-2 text-[12px] leading-5 text-muted-foreground">
              首次打开正在后台回补最近 30 天访客与注册数据，几秒后点「刷新」即可看到完整趋势。
            </p>
          )}

          {analyticsBusy && !analytics ? (
            <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> 正在读取数据…
            </div>
          ) : analytics ? (
            <>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="card p-3.5">
                  <p className="text-[11px] text-muted-foreground">昨日访客（UV）</p>
                  <p className="mt-1 font-display text-[22px] font-extrabold tabular-nums text-foreground">
                    {yesterday?.visitors == null ? "—" : yesterday.visitors.toLocaleString("en-US")}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-muted-foreground">{yesterday?.date || "等待汇总"}</p>
                </div>
                <div className="card p-3.5">
                  <p className="text-[11px] text-muted-foreground">近 7 日日均访客</p>
                  <p className="mt-1 font-display text-[22px] font-extrabold tabular-nums text-foreground">
                    {avgVisitors7 == null ? "—" : avgVisitors7.toLocaleString("en-US")}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                    {visitorVals7.length ? `已记录 ${visitorVals7.length} / 7 天` : "等待访客数据"}
                  </p>
                </div>
                <div className="card p-3.5">
                  <p className="text-[11px] text-muted-foreground">今日新增注册</p>
                  <p className="mt-1 font-display text-[22px] font-extrabold tabular-nums text-foreground">
                    {(todayRow?.signups ?? 0).toLocaleString("en-US")}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                    昨日 {yesterday?.signups ?? 0} · 近 7 日 +{signups7} · 近 30 日 +{signups30}
                  </p>
                </div>
                <div className="card p-3.5">
                  <p className="text-[11px] text-muted-foreground">累计注册用户</p>
                  <p className="mt-1 font-display text-[22px] font-extrabold tabular-nums text-foreground">
                    {(analytics.totals?.users ?? stats?.users ?? 0).toLocaleString("en-US")}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                    {yesterday?.requests != null
                      ? `昨日请求 ${yesterday.requests.toLocaleString("en-US")} · 缓存 ${yesterday.cachedPercent ?? "—"}%`
                      : "等待昨日请求数据"}
                  </p>
                </div>
              </div>

              <section className="mt-4 card p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-foreground">每日访客（UV）</h3>
                  <span className="text-[11px] text-muted-foreground">峰值 {maxVisitors.toLocaleString("en-US")} · 灰色横线表示暂无数据</span>
                </div>
                <div className="mt-3">
                  <AnalyticsBars
                    kind="visitors"
                    points={anaDays.map((d) => ({ date: d.date, value: d.visitors }))}
                  />
                </div>
              </section>

              <section className="mt-4 card p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-foreground">每日新增注册</h3>
                  <span className="text-[11px] text-muted-foreground">今日为实时累计，历史为每日汇总</span>
                </div>
                <div className="mt-3">
                  <AnalyticsBars
                    kind="signups"
                    points={anaDays.map((d) => ({ date: d.date, value: d.signups }))}
                  />
                </div>
              </section>

              <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
                访客数据每天北京时间 00:10 汇总昨日完整数据；首次打开会回补最近 30 天，90 天视图随每日快照逐步累积。
                {analytics.updatedAt ? ` 最近更新：${formatAdminTime(analytics.updatedAt)}` : ""}
              </p>
            </>
          ) : (
            <p className="py-14 text-center text-sm text-muted-foreground">暂无数据</p>
          )}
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
                  {typeof u.balance === "number" && (
                    <span
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 px-2 py-px text-[11px] font-medium text-foreground/80"
                      title="当前积分余额"
                    >
                      <Coins className="h-3 w-3 text-accent" aria-hidden="true" />
                      {u.balance.toLocaleString("en-US")} 积分
                    </span>
                  )}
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
                    className="btn btn-outline btn-xs"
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
                    className={`btn btn-outline btn-xs ${u.banned ? "text-success" : "text-destructive"}`}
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
                    className="btn btn-outline btn-xs"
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
                    className="btn btn-outline btn-xs text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> 删除
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* 充值订单 */}
      {tab === "orders" && (
        <div className="border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="rounded-full border border-border px-2.5 py-1 text-muted-foreground">
                订单 <b className="text-foreground">{orders.length}</b>
              </span>
              <span className="rounded-full border border-border px-2.5 py-1 text-muted-foreground">
                待处理 <b className="text-foreground">{orders.filter((o) => o.status !== "granted").length}</b>
              </span>
            </div>
            <button
              type="button"
              onClick={() => void loadOrders()}
              disabled={ordersBusy}
              className="inline-flex items-center gap-1 text-[12px] text-accent hover:underline disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${ordersBusy ? "animate-spin" : ""}`} /> 刷新
            </button>
          </div>
          <p className="mt-2 text-[12px] text-muted-foreground">
            汇总当前保留的充值订单：支付宝每个账号只保留最近一笔，PayPal 订单保留 14 天。这里是待处理 / 近期订单视图，不是永久账单。
          </p>

          {ordersBusy && orders.length === 0 && (
            <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
            </div>
          )}
          {!ordersBusy && orders.length === 0 && (
            <p className="py-14 text-center text-sm text-muted-foreground">暂无充值订单</p>
          )}
          {orders.length > 0 && (
            <ul className="mt-3 divide-y divide-border border-y border-border">
              {orders.map((o) => {
                const granted = o.status === "granted";
                const busyThis = orderActionKey === o.key;
                const amountText = o.amount === "" ? "" : `${o.currency === "CNY" ? "¥" : "$"}${o.amount}`;
                return (
                  <li key={o.key} className="flex items-start gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-bold text-foreground">{o.login}</span>
                        <Tag tone={o.provider === "alipay" ? "accent" : "muted"}>
                          {o.provider === "alipay" ? "支付宝" : "PayPal"}
                        </Tag>
                        {granted ? (
                          <Tag tone="gold">已到账</Tag>
                        ) : o.status === "pending" ? (
                          <Tag tone="warn">待确认</Tag>
                        ) : (
                          <Tag tone="warn">待核销</Tag>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
                        <span className="font-semibold text-foreground">{o.points} 积分</span>
                        {amountText && <span>{amountText}</span>}
                        {o.at && <span>下单 {formatAdminTime(o.at)}</span>}
                        {granted && o.grantedAt && <span>到账 {formatAdminTime(o.grantedAt)}</span>}
                      </div>
                      {(o.txn || o.paypalOrderId || o.invoiceId) && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                          {o.txn && <span>交易号 {o.txn}</span>}
                          {!o.txn && o.paypalOrderId && <span>订单 {o.paypalOrderId}</span>}
                          {o.invoiceId && <span>账单 {o.invoiceId}</span>}
                        </div>
                      )}
                    </div>
                    {!granted && (
                      <button
                        type="button"
                        disabled={!!orderActionKey}
                        onClick={() => (o.provider === "alipay" ? void settleOrder(o) : void syncOrder(o))}
                        className="btn btn-outline btn-xs shrink-0"
                      >
                        {busyThis ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                        {o.provider === "alipay"
                          ? busyThis
                            ? "核销中…"
                            : "查询并核销"
                          : busyThis
                            ? "同步中…"
                            : "同步 PayPal"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-4 card p-4">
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
                className="btn btn-accent btn-sm"
              >
                {adjBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wallet className="h-3.5 w-3.5" />}
                {adjBusy ? "提交中…" : adjAmount < 0 ? "扣回积分" : "发放积分"}
              </button>
              <span className="text-[12px] text-muted-foreground">操作人记在明细 ref 里（admin:邮箱）</span>
            </div>
          </div>

          <div className="mt-4 card p-4">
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
                className="btn btn-accent btn-sm"
              >
                {ppBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wallet className="h-3.5 w-3.5" />}
                {ppBusy ? "确认中…" : "确认到账并发放积分"}
              </button>
              {ppNotice && <span className="text-[12px] text-muted-foreground">{ppNotice}</span>}
            </div>
          </div>
        </div>
      )}

      {/* 赞助统计 */}
      {tab === "sponsors" && (
        <div className="border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="rounded-full border border-border px-2.5 py-1 text-muted-foreground">
                总点击 <b className="text-foreground">{(sponsorStats?.stats.clicks ?? 0).toLocaleString("en-US")}</b>
              </span>
            </div>
            <button
              type="button"
              onClick={() => void loadSponsorStats()}
              disabled={sponsorBusy}
              className="inline-flex items-center gap-1 text-[12px] text-accent hover:underline disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${sponsorBusy ? "animate-spin" : ""}`} /> 刷新
            </button>
          </div>
          <p className="mt-2 text-[12px] text-muted-foreground">
            按 adId 累计真实点击；同一访客 10 分钟内重复点击只计一次（不做页面加载曝光埋点）。
          </p>

          {sponsorBusy && !sponsorStats && (
            <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
            </div>
          )}
          {!sponsorBusy && sponsorStats && sponsorStats.ads.length === 0 && (
            <p className="py-14 text-center text-sm text-muted-foreground">暂无赞助位记录</p>
          )}
          {sponsorStats && sponsorStats.ads.length > 0 && (
            <ul className="mt-3 divide-y divide-border border-y border-border">
              {sponsorStats.ads.map((a) => (
                <li key={a.id} className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-bold text-foreground">{a.name || a.slug || a.id}</span>
                      <Tag tone={a.side === "left" ? "accent" : "muted"}>
                        {a.side === "left" ? "左栏" : "右栏"}
                        {a.pos ? `第 ${a.pos} 位` : ""}
                      </Tag>
                      {a.status === "live" ? (
                        <Tag tone="gold">投放中 · 剩 {a.daysLeft} 天</Tag>
                      ) : a.status === "offline" ? (
                        <Tag tone="muted">已下架</Tag>
                      ) : (
                        <Tag tone="warn">已到期</Tag>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
                      <span>{a.ownerHandle ? `@${a.ownerHandle}` : a.owner || "未知投放人"}</span>
                      <span>·</span>
                      <span>{a.targetType === "developer" ? "开发者" : a.targetType === "event" ? "活动" : a.targetType === "bounty" ? "已下线" : "产品"}</span>
                      <span>·</span>
                      <span>{a.days} 天 · {a.price.toLocaleString("en-US")} 积分</span>
                      {a.endAt && <span>· 到期 {formatAdminTime(a.endAt)}</span>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px] text-foreground/80">
                      <span>点击 <b>{a.stats.clicks.toLocaleString("en-US")}</b></span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 兑换码 */}
      {tab === "redeem" && (
        <div className="border-t border-border pt-4">
          <div className="card p-4">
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
              <button type="button" onClick={() => void createRedeem()} disabled={redeemBusy} className="btn btn-accent btn-sm">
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
                      className="btn btn-outline btn-xs"
                    >
                      <Copy className="h-3 w-3" /> 复制全部
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(freshCodes, `solhub-redeem-${freshCodes[0].points}-${new Date().toISOString().slice(0, 10)}.csv`)
                      }
                      className="btn btn-outline btn-xs"
                    >
                      <Download className="h-3 w-3" /> CSV
                    </button>
                  </div>
                </div>
                <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                  {freshCodes.map((c) => (
                    <li key={c.code} className="flex items-center justify-between gap-2 rounded-[14px] border border-border bg-card px-2.5 py-1.5">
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
    </div>
  );
}

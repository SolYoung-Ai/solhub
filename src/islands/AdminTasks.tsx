/**
 * 管理后台 · 权益任务配置
 *
 * 任务奖励可以是权益卡、积分或两者组合；value / difficulty（1-5）是
 * 「价值 / 难度」参考刻度，展示在用户端任务卡片上，发放什么奖励由管理员在这里决定。
 * 保存后写入 KV（rewards:taskcfg:v1），用户端任务中心立即按新配置计算进度。
 */
import { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import {
  adminRewardTasks,
  adminSaveRewardTasks,
  type AdminRewardTask,
  type AdminRewardTaskConfig,
} from "@/lib/admin";

const inputCls =
  "w-full rounded-[10px] border border-border bg-secondary/40 px-2.5 py-1.5 text-[12px] outline-none transition-colors placeholder:text-muted-foreground focus:border-accent";

function newTask(): AdminRewardTask {
  return {
    id: `task_${Date.now().toString(36)}`,
    stage: "growth",
    condition: "follow",
    target: 1,
    enabled: true,
    title: "新任务",
    titleEn: "New task",
    desc: "",
    descEn: "",
    reward: { type: "points", card: "", points: 50 },
    value: 3,
    difficulty: 2,
  };
}

function cleanForSave(t: AdminRewardTask): AdminRewardTask {
  return {
    ...t,
    id: t.id.trim().toLowerCase(),
    reward: {
      type: t.reward.type,
      card: t.reward.type === "points" ? "" : t.reward.card,
      points: t.reward.type === "card" ? 0 : Math.max(0, Math.floor(Number(t.reward.points) || 0)),
    },
  };
}

export default function AdminTasks({ onLocked }: { onLocked?: () => void }) {
  const [cfg, setCfg] = useState<AdminRewardTaskConfig | null>(null);
  const [tasks, setTasks] = useState<AdminRewardTask[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 4000);
  };

  const load = useCallback(async () => {
    setLoading(true);
    const res = await adminRewardTasks();
    setLoading(false);
    if (res.status === "locked") {
      onLocked?.();
      return;
    }
    if (res.status !== "ok" || !res.data) {
      setError(res.error || "任务配置加载失败");
      return;
    }
    setCfg(res.data);
    setTasks(res.data.tasks || []);
    setDirty(false);
    setError(null);
  }, [onLocked]);

  useEffect(() => {
    void load();
  }, [load]);

  const mutate = (fn: (list: AdminRewardTask[]) => AdminRewardTask[]) => {
    setTasks((prev) => fn(prev));
    setDirty(true);
    setError(null);
  };

  const patch = (id: string, changes: Partial<AdminRewardTask>) =>
    mutate((list) => list.map((t) => (t.id === id ? { ...t, ...changes } : t)));

  const patchReward = (id: string, changes: Partial<AdminRewardTask["reward"]>) =>
    mutate((list) =>
      list.map((t) => (t.id === id ? { ...t, reward: { ...t.reward, ...changes } } : t)),
    );

  const move = (idx: number, dir: -1 | 1) =>
    mutate((list) => {
      const next = [...list];
      const j = idx + dir;
      if (j < 0 || j >= next.length) return list;
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });

  const addTask = () => {
    const t = newTask();
    mutate((list) => [...list, t]);
    setOpenId(t.id);
  };

  const removeTask = (t: AdminRewardTask) => {
    if (!window.confirm(`删除任务「${t.title || t.id}」？已领取过的用户记录会保留，但任务不再展示。`)) return;
    mutate((list) => list.filter((x) => x.id !== t.id));
    if (openId === t.id) setOpenId(null);
  };

  const restoreDefaults = () => {
    if (!cfg) return;
    if (!window.confirm("把编辑区恢复为默认的 16 个任务？点击「保存修改」后才会写入线上。")) return;
    setTasks((cfg.defaults || []).map((t) => ({ ...t, reward: { ...t.reward } })));
    setDirty(true);
    setOpenId(null);
    flash("已载入默认任务，点击「保存修改」后生效");
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    const payload = tasks.map(cleanForSave);
    const ids = new Set<string>();
    for (const t of payload) {
      if (!/^[a-z0-9_]{2,32}$/.test(t.id)) {
        setBusy(false);
        setError(`任务 id 不合法：${t.id || "(空)"}，只能用小写字母、数字、下划线，长度 2-32`);
        setOpenId(tasks.find((x) => x.id === t.id)?.id ?? null);
        return;
      }
      if (ids.has(t.id)) {
        setBusy(false);
        setError(`任务 id 重复：${t.id}`);
        return;
      }
      ids.add(t.id);
    }
    const res = await adminSaveRewardTasks(payload);
    setBusy(false);
    if (res.status === "locked") {
      onLocked?.();
      return;
    }
    if (res.status !== "ok" || !res.data) {
      setError(res.error || "保存失败，请检查任务配置");
      return;
    }
    setTasks(res.data.tasks || payload);
    setDirty(false);
    setError(null);
    flash(`已保存 ${(res.data.tasks || payload).length} 个任务`);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 border-t border-border py-14 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> 加载任务配置…
      </div>
    );
  }

  if (!cfg) {
    return (
      <div className="border-t border-border py-10 text-center text-[12px] text-destructive">
        {error || "任务配置加载失败"}
      </div>
    );
  }

  const stageLabel = (key: string) => cfg.stages.find((s) => s.key === key)?.zh || key;
  const condOf = (key: string) => cfg.conditions.find((c) => c.key === key);
  const cardOf = (key: string) => cfg.cards.find((c) => c.key === key);
  const rewardText = (t: AdminRewardTask) => {
    const cardName = t.reward.card ? cardOf(t.reward.card)?.name || t.reward.card : "";
    if (t.reward.type === "card") return cardName || "未选择卡";
    if (t.reward.type === "points") return `${t.reward.points} 积分`;
    return `${cardName || "未选择卡"} + ${t.reward.points} 积分`;
  };

  return (
    <div className="border-t border-border pt-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-[13px] font-semibold text-foreground">任务中心配置</p>
            <p className="mt-0.5 max-w-[560px] text-[12px] leading-[1.7] text-muted-foreground">
              任务按阶段展示（新手 / 成长 / 社区共建 / 高阶），进度由服务端按用户真实行为计算。
              「价值 / 难度」（1–5）是发放额度的参考刻度，会显示在任务卡片上；发权益卡、积分还是两者组合，由你在这里配置。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={addTask} className="btn btn-outline btn-xs">
              <Plus className="h-3.5 w-3.5" /> 新增任务
            </button>
            <button type="button" onClick={restoreDefaults} className="btn btn-outline btn-xs">
              <RotateCcw className="h-3.5 w-3.5" /> 恢复默认
            </button>
            <button type="button" onClick={() => void save()} disabled={busy} className="btn btn-accent btn-sm">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {busy ? "保存中…" : "保存修改"}
            </button>
          </div>
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
          <span>共 {tasks.length} 个任务</span>
          {cfg.savedAt && <span>上次保存：{cfg.savedAt.replace("T", " ").slice(0, 16)}</span>}
          {dirty && <span className="font-semibold text-amber-600">有未保存的修改</span>}
        </p>
        {notice && (
          <p className="mt-2 rounded-[10px] border border-success/30 bg-success/5 px-3 py-2 text-[12px] text-success">
            {notice}
          </p>
        )}
        {error && (
          <p className="mt-2 rounded-[10px] border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className="mt-3 space-y-2">
        {tasks.length === 0 && (
          <p className="rounded-[14px] border border-dashed border-border py-10 text-center text-[12px] text-muted-foreground">
            还没有任务，点击「新增任务」开始配置
          </p>
        )}
        {tasks.map((t, idx) => {
          const open = openId === t.id;
          const cond = condOf(t.condition);
          return (
            <div
              key={idx}
              className={`rounded-[14px] border bg-card p-3 ${open ? "border-accent/40" : "border-border"}`}
            >
              <div className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={t.enabled}
                  onChange={(e) => patch(t.id, { enabled: e.target.checked })}
                  title={t.enabled ? "已启用，点击停用" : "已停用，点击启用"}
                  className="mt-1 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={() => setOpenId(open ? null : t.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-foreground">
                    <span className={t.enabled ? "" : "line-through opacity-60"}>{t.title || "(未命名)"}</span>
                    <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                      {stageLabel(t.stage)}
                    </span>
                    <span className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[10.5px] font-medium text-accent">
                      {rewardText(t)}
                    </span>
                    {!t.enabled && (
                      <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                        已停用
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                    {t.id} · {(cond?.label || t.condition)} × {t.target}
                    {cond?.unit ? cond.unit : ""} · 价值 {t.value} · 难度 {t.difficulty}
                  </p>
                </button>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => move(idx, -1)}
                    disabled={idx === 0}
                    className="rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-30"
                    aria-label="上移"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(idx, 1)}
                    disabled={idx === tasks.length - 1}
                    className="rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-30"
                    aria-label="下移"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeTask(t)}
                    className="rounded-md p-1 text-muted-foreground transition-colors hover:text-destructive"
                    aria-label="删除任务"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {open && (
                <div className="mt-3 space-y-3 border-t border-border pt-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">任务 ID（唯一，小写字母/数字/下划线）</span>
                      <input
                        value={t.id}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          mutate((list) => list.map((x) => (x.id === t.id ? { ...x, id: nextId } : x)));
                          setOpenId(nextId);
                        }}
                        className={`${inputCls} font-mono`}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">阶段</span>
                      <select
                        value={t.stage}
                        onChange={(e) => patch(t.id, { stage: e.target.value })}
                        className={inputCls}
                      >
                        {cfg.stages.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.zh}（{s.en}）
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">完成条件（服务端校验真实行为）</span>
                      <select
                        value={t.condition}
                        onChange={(e) => patch(t.id, { condition: e.target.value })}
                        className={inputCls}
                      >
                        {cfg.conditions.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}（{c.key}）
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        目标次数{cond?.unit ? `（单位：${cond.unit}）` : ""}
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={t.target}
                        onChange={(e) => patch(t.id, { target: Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1))) })}
                        className={inputCls}
                      />
                    </label>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">标题（中文）</span>
                      <input value={t.title} onChange={(e) => patch(t.id, { title: e.target.value })} className={inputCls} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">标题（英文）</span>
                      <input value={t.titleEn} onChange={(e) => patch(t.id, { titleEn: e.target.value })} className={inputCls} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">说明（中文）</span>
                      <textarea
                        value={t.desc}
                        rows={2}
                        onChange={(e) => patch(t.id, { desc: e.target.value })}
                        className={inputCls}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">说明（英文）</span>
                      <textarea
                        value={t.descEn}
                        rows={2}
                        onChange={(e) => patch(t.id, { descEn: e.target.value })}
                        className={inputCls}
                      />
                    </label>
                  </div>

                  <div className="rounded-[12px] border border-border bg-secondary/20 p-2.5">
                    <p className="text-[11px] font-semibold text-foreground">奖励配置</p>
                    <div className="mt-2 grid gap-2 sm:grid-cols-3">
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-muted-foreground">奖励类型</span>
                        <select
                          value={t.reward.type}
                          onChange={(e) => patchReward(t.id, { type: e.target.value as AdminRewardTask["reward"]["type"] })}
                          className={inputCls}
                        >
                          <option value="card">权益卡</option>
                          <option value="points">积分</option>
                          <option value="both">权益卡 + 积分</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                          权益卡{t.reward.type === "points" ? "（当前奖励类型不含卡）" : ""}
                        </span>
                        <select
                          value={t.reward.card}
                          disabled={t.reward.type === "points"}
                          onChange={(e) => patchReward(t.id, { card: e.target.value })}
                          className={`${inputCls} disabled:opacity-50`}
                        >
                          <option value="">请选择权益卡</option>
                          {cfg.cards.map((c) => (
                            <option key={c.key} value={c.key}>
                              {c.name}（{c.key}）
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                          积分{t.reward.type === "card" ? "（当前奖励类型不含积分）" : ""}
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          disabled={t.reward.type === "card"}
                          value={t.reward.points}
                          onChange={(e) => patchReward(t.id, { points: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                          className={`${inputCls} disabled:opacity-50`}
                        />
                      </label>
                    </div>
                    {t.reward.type === "points" && (
                      <p className="mt-1.5 text-[10.5px] text-muted-foreground">
                        纯积分奖励不需要选卡；若之前有选卡，保存时会自动清空。奖励：{rewardText(t)}
                      </p>
                    )}
                    {t.reward.type === "card" && (
                      <p className="mt-1.5 text-[10.5px] text-muted-foreground">纯权益卡奖励的积分按 0 保存。奖励：{rewardText(t)}</p>
                    )}
                    {t.reward.type === "both" && (
                      <p className="mt-1.5 text-[10.5px] text-muted-foreground">
                        需同时选择一张权益卡并填写大于 0 的积分。奖励：{rewardText(t)}
                      </p>
                    )}
                  </div>

                  <div className="grid gap-2 sm:grid-cols-3">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">对网站的价值（1–5）</span>
                      <select
                        value={t.value}
                        onChange={(e) => patch(t.id, { value: Number(e.target.value) || 1 })}
                        className={inputCls}
                      >
                        {[1, 2, 3, 4, 5].map((v) => (
                          <option key={v} value={v}>
                            {v} — {["很低", "偏低", "中等", "较高", "很高"][v - 1]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">完成难度（1–5）</span>
                      <select
                        value={t.difficulty}
                        onChange={(e) => patch(t.id, { difficulty: Number(e.target.value) || 1 })}
                        className={inputCls}
                      >
                        {[1, 2, 3, 4, 5].map((v) => (
                          <option key={v} value={v}>
                            {v} — {["入门", "简单", "中等", "较难", "很难"][v - 1]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-end gap-2 pb-1.5">
                      <input
                        type="checkbox"
                        checked={t.enabled}
                        onChange={(e) => patch(t.id, { enabled: e.target.checked })}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span className="text-[12px] text-foreground">启用（停用后用户端不展示此任务）</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

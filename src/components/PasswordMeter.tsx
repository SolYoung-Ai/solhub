import { passwordStrength } from "@/lib/password";

/**
 * 密码强度条。输入为空时不渲染 —— 空输入框下面挂一条红色提示会显得像报错。
 * 色值走语义变量，深浅色主题都跟着走，不硬编码颜色。
 */
export default function PasswordMeter({ value, en }: { value: string; en: boolean }) {
  if (!value) return null;
  const s = passwordStrength(value, en);
  const color =
    s.tone === "success"
      ? "var(--status-success)"
      : s.tone === "warning"
        ? "var(--status-warning)"
        : "var(--status-danger)";
  const pct = s.score === 0 ? 12 : s.score === 1 ? 40 : s.score === 2 ? 72 : 100;

  return (
    <div className="mt-1.5" aria-live="polite">
      <div className="h-1 w-full overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full rounded-full transition-[width] duration-200"
          style={{ width: `${pct}%`, background: color }}
        />
      </div>
      <p className="mt-1 text-[11px] leading-4">
        <span className="font-medium" style={{ color }}>
          {s.label}
        </span>
        <span className="text-muted-foreground"> · {s.hint}</span>
      </p>
    </div>
  );
}

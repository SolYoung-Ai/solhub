import { useEffect, useState } from "react";
import { ArrowRight, Check, Sparkles, X } from "lucide-react";
import { PLATFORM_LIMIT, platforms } from "@/data/platforms";

/**
 * 选平台弹窗。
 *
 * 为什么要有这一步：同一个产品在小红书和 Product Hunt 上的开场完全不同，
 * 不先问清楚，模型只能给一份哪里都能用、哪里都不好用的通用文案。
 * 最多选 3 个 —— 一是模型单次输出会截断，二是用户真的同时运营 5 个平台时，
 * 也没有精力一次看完 5 份方案。
 */
export default function PlatformPicker({
  en,
  open,
  initial,
  initialExtra,
  onClose,
  onConfirm,
  onSkip,
}: {
  en: boolean;
  open: boolean;
  initial: string[];
  initialExtra: string;
  onClose: () => void;
  onConfirm: (picked: string[], extra: string) => void;
  onSkip: () => void;
}) {
  const [picked, setPicked] = useState<string[]>(initial);
  const [extra, setExtra] = useState(initialExtra);

  useEffect(() => {
    if (open) {
      setPicked(initial);
      setExtra(initialExtra);
    }
  }, [open, initial, initialExtra]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  const toggle = (id: string) => {
    setPicked((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= PLATFORM_LIMIT) return cur;
      return [...cur, id];
    });
  };

  return (
    <div className="fixed inset-0 z-50 animate-fade-in" role="dialog" aria-modal="true" aria-label={en ? "Pick your platforms" : "选择投放平台"}>
      <div className="absolute inset-0 glass-scrim" onClick={onClose} aria-hidden="true" />
      <div className="absolute inset-0 overflow-y-auto overscroll-contain">
        {/* 内边距 12px 与弹窗的 max-h 24px 必须对得上：两者相加正好等于视口高，
            否则在矮窗口（横屏手机 / 键盘弹起）里顶部会被裁掉一截。 */}
        <div className="flex min-h-full items-center justify-center p-3">
          <div className="animate-dialog-in glass-sheet relative max-h-[calc(100dvh-1.5rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-[24px] p-5 sm:p-6">
            <button
              type="button"
              onClick={onClose}
              className="absolute right-3 top-3 inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-secondary hover:text-foreground"
              aria-label={en ? "Close" : "关闭"}
            >
              <X className="h-4 w-4" />
            </button>

            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">
              {en ? "One more thing" : "还差一步"}
            </p>
            <h2 className="mt-1.5 font-display text-[17px] font-extrabold text-foreground">
              {en ? "Where will you post it?" : "你打算发在哪些平台？"}
            </h2>
            <p className="mt-1 text-[12.5px] leading-5 text-muted-foreground">
              {en
                ? `Pick up to ${PLATFORM_LIMIT}. Each one gets its own playbook and ready-to-post copy — skip if you only want the intro and category.`
                : `最多选 ${PLATFORM_LIMIT} 个。每个平台都会单独给一套打法步骤 + 现成文案；只要简介和分类的话可以直接跳过。`}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {platforms.map((p) => {
                const on = picked.includes(p.id);
                const full = !on && picked.length >= PLATFORM_LIMIT;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggle(p.id)}
                    aria-pressed={on}
                    disabled={full}
                    className={`relative flex flex-col gap-0.5 rounded-[12px] border px-2.5 py-2 text-left transition-colors ${
                      on
                        ? "border-accent bg-accent/[0.07]"
                        : full
                          ? "border-border bg-secondary/30 opacity-45"
                          : "border-border bg-secondary/40 hover:border-accent/50"
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${p.dot}`} aria-hidden="true" />
                      <span className="truncate text-[12.5px] font-semibold text-foreground">{en ? p.en : p.zh}</span>
                      {on && <Check className="ml-auto h-3 w-3 shrink-0 text-accent" aria-hidden="true" />}
                    </span>
                    <span className="truncate text-[10.5px] text-muted-foreground">{en ? p.hintEn : p.hintZh}</span>
                  </button>
                );
              })}
            </div>

            <label className="mt-4 block">
              <span className="text-[12px] font-semibold text-foreground">
                {en ? "Anything to emphasise? (optional)" : "有什么想强调的？（可选）"}
              </span>
              <input
                value={extra}
                onChange={(e) => setExtra(e.target.value.slice(0, 60))}
                placeholder={en ? "e.g. built for designers, free forever" : "例如：主要给设计师用 / 强调完全免费"}
                className="mt-1.5 w-full rounded-[10px] border border-border bg-secondary/40 px-3 py-2 text-[13px] outline-none transition-colors placeholder:text-muted-foreground focus:border-accent"
              />
            </label>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
              <button type="button" onClick={onSkip} className="text-[12px] text-muted-foreground hover:text-foreground">
                {en ? "Skip — just the basics" : "跳过，只要基础介绍"}
              </button>
              <button
                type="button"
                onClick={() => onConfirm(picked, extra)}
                disabled={picked.length === 0}
                className="btn btn-accent ml-auto !h-9 w-full gap-1.5 px-4 text-[13px] sm:w-auto"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {picked.length > 0
                  ? en
                    ? `Build ${picked.length} playbook${picked.length > 1 ? "s" : ""}`
                    : `生成 ${picked.length} 份方案`
                  : en
                    ? "Pick at least one"
                    : "先选一个平台"}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {picked.length >= PLATFORM_LIMIT && (
              <p className="mt-3 text-[11px] text-muted-foreground">
                {en
                  ? `Limit reached — ${PLATFORM_LIMIT} platforms per run keeps the copy sharp.`
                  : `已选满 ${PLATFORM_LIMIT} 个。少选几个，每份文案会更贴合那个平台。`}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

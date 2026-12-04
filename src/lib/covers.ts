/**
 * 个人主页封面预设。
 *
 * 用户只能从这一组里选，不能上传图片 / 填任意 CSS：
 *   - 值就是稳定的 key，存进 profile.cover，换主题、换设备都一致；
 *   - 后端做白名单校验，前端按 key 查表渲染，杜绝注入任意样式。
 * key "aurora" 是默认（与历史渐变一致），老账号没有 cover 字段时也走它。
 */
import type { CSSProperties } from "react";

export interface CoverPreset {
  key: string;
  label: string;
  /** 浅色主题下的渐变 */
  light: string;
  /** 深色主题下的渐变（更暗，避免盖过内容） */
  dark: string;
}

export const COVER_PRESETS: CoverPreset[] = [
  { key: "aurora", label: "晨曦", light: "linear-gradient(100deg,#f6c9a8 0%,#f3d9c6 42%,#f7ede4 100%)", dark: "linear-gradient(100deg,#5b3a2a 0%,#4a3730 45%,#2c2624 100%)" },
  { key: "ocean", label: "深海", light: "linear-gradient(100deg,#a9d8ef 0%,#cbe8f4 45%,#eaf6fb 100%)", dark: "linear-gradient(100deg,#1c4b63 0%,#1b3c4c 45%,#152b36 100%)" },
  { key: "forest", label: "青林", light: "linear-gradient(100deg,#b9e2c9 0%,#d6eddb 45%,#eff8f1 100%)", dark: "linear-gradient(100deg,#245c3d 0%,#214b36 45%,#183329 100%)" },
  { key: "violet", label: "紫雾", light: "linear-gradient(100deg,#d3c4ee 0%,#e5dcf4 45%,#f4eff9 100%)", dark: "linear-gradient(100deg,#453463 0%,#382c50 45%,#272036 100%)" },
  { key: "sunset", label: "落日", light: "linear-gradient(100deg,#f6c1bb 0%,#f9dbcb 45%,#fdf0e7 100%)", dark: "linear-gradient(100deg,#633c3c 0%,#503637 45%,#332729 100%)" },
  { key: "slate", label: "石墨", light: "linear-gradient(100deg,#cbd5e1 0%,#dfe5ec 45%,#f1f4f7 100%)", dark: "linear-gradient(100deg,#3a4453 0%,#2f3744 45%,#222933 100%)" },
];

export const DEFAULT_COVER = "aurora";

/** 非法 / 未知的 key 一律回退默认，保证渲染永远有样式。 */
export function normalizeCover(key: unknown): string {
  return COVER_PRESETS.some((c) => c.key === key) ? (key as string) : DEFAULT_COVER;
}

/**
 * 生成封面的内联样式。深浅色都给：CSS 里用 .dark 分支覆盖同一属性，
 * 这样切换主题时封面跟着变，不需要组件重新渲染。
 */
export function coverVars(key: unknown): CSSProperties {
  const preset = COVER_PRESETS.find((c) => c.key === key) || COVER_PRESETS[0];
  return { "--cover-light": preset.light, "--cover-dark": preset.dark } as CSSProperties;
}

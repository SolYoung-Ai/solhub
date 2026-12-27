import type { SVGProps } from "react";
import {
  Bell,
  Box,
  CalendarDays,
  CodeXml,
  Compass,
  Globe,
  Plus,
  Search,
  UserRound,
} from "lucide-react";

/**
 * 导航栏图标：统一使用 lucide 线性图标 + 统一 1.75 细描边，
 * 避免之前手绘路径粗细不一、风格杂乱的问题（尺寸仍由调用方 className 控制）。
 * 助理图标单独绘制：圆形线条外框 + 两枚深色实心眼睛（与之前实心圆脸反色）。
 */
type NavIconProps = SVGProps<SVGSVGElement> & { strokeWidth?: number | string };

const NAV_STROKE = 1.75;

/** 发现 · 指南针 */
export function NavDiscover({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <Compass strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

/** 产品 · 盒子 */
export function NavProducts({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <Box strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

/** 社区 · 地球 */
export function NavCommunity({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <Globe strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

/** 活动 · 日历 */
export function NavEvents({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <CalendarDays strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

/** 开发者 / 账号 · 小人 */
export function NavUser({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <UserRound strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

/** 助理 · 圆形线条外框 + 两只斜向胶囊深色眼睛（偏右上，像 Grok 一样侧看） */
export function NavAssistant({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <circle cx="12" cy="12" r="9.6" />
      {/* 眼睛按参考图角度：略向左倾（约 25°），位于右上方，像侧看 */}
      <rect x="12.95" y="6" width="1.7" height="4.1" rx="0.85" fill="currentColor" stroke="none" transform="rotate(-25 13.8 8.05)" />
      <rect x="16.9" y="5.4" width="1.7" height="4.1" rx="0.85" fill="currentColor" stroke="none" transform="rotate(-25 17.75 7.45)" />
    </svg>
  );
}

/** MCP · 代码符号 </> */
export function NavMcp({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <CodeXml strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

/** 搜索 · 放大镜 */
export function NavSearch({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <Search strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

/** 通知 · 铃铛 */
export function NavBell({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <Bell strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

/** 提交 · 加号 */
export function NavPlus({ strokeWidth = NAV_STROKE, ...props }: NavIconProps) {
  return <Plus strokeWidth={strokeWidth} aria-hidden="true" {...props} />;
}

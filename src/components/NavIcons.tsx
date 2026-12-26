import type { ReactNode, SVGProps } from "react";

/**
 * 导航栏手绘线描图标（参考粗描边、圆角端点、略带手绘不规则感的风格）。
 * 统一 24×24 viewBox、currentColor 描边，默认线宽 2.5（比 lucide 默认更粗、更圆润），
 * 尺寸交给调用方 className 控制，在浅色/深色与激活态下只跟随文字颜色变化。
 */
type NavIconProps = SVGProps<SVGSVGElement> & { strokeWidth?: number | string };

function Sketch({ children, strokeWidth = 2.5, ...props }: NavIconProps & { children: ReactNode }) {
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
      {children}
    </svg>
  );
}

/** 发现 · 指南针 */
export function NavDiscover(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M12 3.4c4.8-.2 8.7 3.6 8.7 8.5.1 4.9-3.8 8.8-8.7 8.8s-8.8-3.9-8.7-8.8C3.3 7.1 7.2 3.3 12 3.4" />
      <path d="M15.8 8.2l-2.1 5.5-5.5 2.1 2.1-5.5 5.5-2.1z" />
    </Sketch>
  );
}

/** 产品 · 盒子 */
export function NavProducts(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M12 3.3c.3 0 .5.1.8.2l6.6 3.8c.5.3.8.8.8 1.4v6.3c0 .6-.3 1.1-.8 1.4l-6.6 3.7c-.5.3-1.1.3-1.6 0l-6.6-3.7c-.5-.3-.8-.8-.8-1.4V8.7c0-.6.3-1.1.8-1.4l6.6-3.8c.3-.1.5-.2.8-.2z" />
      <path d="M4.3 8.5l7.3 4.2c.2.1.5.2.8 0l7.3-4.2" />
      <path d="M12 12.8c.1 2.6.1 5.2 0 7.9" />
    </Sketch>
  );
}

/** 社区 · 地球 */
export function NavCommunity(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M12 3.4c4.8-.1 8.7 3.7 8.7 8.5.1 4.9-3.8 8.8-8.7 8.8s-8.8-3.9-8.7-8.8C3.3 7.1 7.2 3.3 12 3.4" />
      <path d="M12 3.5c2.2 2.2 3.3 5.1 3.3 8.4s-1.1 6.2-3.3 8.4c-2.2-2.2-3.3-5.1-3.3-8.4s1.1-6.2 3.3-8.4z" />
      <path d="M3.7 12.1c5.4.6 11.2.6 16.6 0" />
    </Sketch>
  );
}

/** 活动 · 日历 */
export function NavEvents(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M7.3 5.3c3.3-.1 6.6-.1 9.9 0 1.4 0 2.5 1.1 2.5 2.5v9.2c0 1.4-1.1 2.5-2.5 2.5-3.3.1-6.6.1-9.9 0-1.4 0-2.5-1.1-2.5-2.5V7.8c0-1.4 1.1-2.5 2.5-2.5z" />
      <path d="M7.6 3.2c.1 1.2.1 2.5 0 3.8M16.4 3.2c.1 1.2.1 2.5 0 3.8" />
      <path d="M4.7 9.7c4.9-.4 9.7-.4 14.6 0" />
      <path d="M8 13.3v.4M12 13.3v.4M16 13.3v.4" />
    </Sketch>
  );
}

/** 开发者 / 账号 · 小人 */
export function NavUser(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M12 3.8c2.3-.1 4.2 1.8 4.2 4.1 0 2.4-1.9 4.3-4.2 4.3s-4.2-1.9-4.2-4.2c0-2.2 1.8-4.1 4.2-4.2z" />
      <path d="M4.4 20.3c-.2-3.2 2.9-5.9 7.6-5.9s7.8 2.7 7.6 5.9" />
    </Sketch>
  );
}

/** 助理 · Grok Bot 同款实心圆脸（斜向胶囊挖空眼）+ 自家 Logo 橙子的小叶子 */
export function NavAssistant(props: NavIconProps) {
  return (
    <Sketch {...props}>
      {/* 实心圆脸 + 两只斜向胶囊眼（evenodd 挖空，眼睛透出底色，和 Grok Bot 同款） */}
      <path
        fill="currentColor"
        stroke="none"
        fillRule="evenodd"
        d="M4.5 14.1a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0Z M11.15 11.22L12.53 13.19A1.05 1.05 0 0 0 14.25 11.98L12.87 10.01A1.05 1.05 0 0 0 11.15 11.22Z M14.73 9.82L15.82 11.37A0.95 0.95 0 0 0 17.37 10.28L16.28 8.73A0.95 0.95 0 0 0 14.73 9.82Z"
      />
      {/* 顶部小叶子：形状参照 SolHub Logo 橙子上的叶子，指向右上 */}
      <path
        fill="currentColor"
        stroke="none"
        d="M12.1 6.5Q15 2.2 18.5 2.8Q15.7 6.5 12.1 6.5Z"
      />
    </Sketch>
  );
}

/** MCP · 插头 */
export function NavMcp(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M9.1 3.3c.1 1.5.1 3 0 4.5M14.9 3.3c.1 1.5.1 3 0 4.5" />
      <path d="M7.5 7.9c3-.2 6-.2 9 0 .4 0 .7.4.7.8v3.4c0 2.4-2 4.4-4.4 4.4h-1.6c-2.4 0-4.4-2-4.4-4.4V8.7c0-.4.3-.8.7-.8z" />
      <path d="M12 16.6c0 1.7.5 3 1.5 4.1" />
    </Sketch>
  );
}

/** 搜索 · 放大镜 */
export function NavSearch(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M10.9 4.1c3.5-.1 6.4 2.8 6.4 6.2 0 3.5-2.9 6.3-6.4 6.3-3.5 0-6.3-2.8-6.3-6.3 0-3.4 2.8-6.1 6.3-6.2z" />
      <path d="M15.8 15.6c1.5 1.4 3 3.1 4.5 4.8" />
    </Sketch>
  );
}

/** 通知 · 铃铛 */
export function NavBell(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M12 3.5c3.1 0 5.4 2.4 5.4 5.6 0 2.9.7 4.3 1.7 5.6.3.4 0 1-.5 1-4.4.3-8.8.3-13.2 0-.5 0-.8-.6-.5-1 1-1.3 1.7-2.7 1.7-5.6 0-3.2 2.3-5.6 5.4-5.6z" />
      <path d="M9.9 18.9c.4.8 1.1 1.3 2.1 1.3s1.7-.5 2.1-1.3" />
    </Sketch>
  );
}

/** 提交 · 加号 */
export function NavPlus(props: NavIconProps) {
  return (
    <Sketch {...props}>
      <path d="M12 5.2c.1 4.5.1 9.1 0 13.6M5.2 12c4.5-.1 9.1-.1 13.6 0" />
    </Sketch>
  );
}

/**
 * 充值积分弹窗的全局触发入口。
 *
 * 任何组件 / 原生脚本都可以调用 openTopUp({ need, have, reason, locale })，由 BaseLayout
 * 里挂载的 TopUpDialog 监听并弹出。不依赖外部状态库，纯浏览器事件。
 */
import type { Locale } from "@/i18n";

export interface TopUpOpenOpts {
  /** 这次需要多少积分 */
  need?: number;
  /** 当前余额（用来显示还差多少） */
  have?: number;
  /** 触发原因，例如「发布第 4 个产品」 */
  reason?: string;
  /** 语言，不传时由弹窗按页面 <html lang> 推断 */
  locale?: Locale;
}

const TOPUP_EVENT = "solhub:open-topup";

export function openTopUp(opts: TopUpOpenOpts = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<TopUpOpenOpts>(TOPUP_EVENT, { detail: opts }));
}

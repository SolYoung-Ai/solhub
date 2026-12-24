import { ShieldCheck } from "lucide-react";
import { usesEnglishCopy, type Locale } from "@/i18n";
import { baseUrl } from "@/lib/paths";

/** 产品核验标志：绿色胶囊 + 盾形对勾 + Verified 文字。
 *  设计约定：用户认证 = 橙色黄V（GoldBadge），产品认证 = 绿色 Verified（本组件）。
 *  用于个人主页 / 公开主页的产品卡片，与用户黄V 明确区分。 */
export default function VerifiedBadge({
  label = "Verified",
  className = "",
}: {
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-success/10 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-success ${className}`}
      aria-label={label}
    >
      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

/** 产品详情页「核验状态」栏专用的 SolHub 徽章图路径（其他位置仍用轻量小标签）。 */
export type BadgeLevel = "manual" | "auto" | "pending" | "unverified";

const LEVEL_FILE: Record<BadgeLevel, string> = {
  manual: "verified",
  auto: "listed",
  pending: "pending",
  unverified: "unverified",
};

export function verificationBadgeSrc(level: BadgeLevel, locale: Locale = "zh"): string {
  return `${baseUrl()}badges/solhub-${LEVEL_FILE[level]}-${usesEnglishCopy(locale) ? "en" : "zh"}.svg?v=1`;
}

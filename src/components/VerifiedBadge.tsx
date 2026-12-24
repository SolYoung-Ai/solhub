import { usesEnglishCopy, type Locale } from "@/i18n";
import { baseUrl } from "@/lib/paths";

/** 产品核验标志：SolHub 撞色双拼徽章（深色品牌块 + 状态色块）。
 *  设计约定：用户认证 = 橙色黄V（GoldBadge），产品认证 = 绿色 Verified（本组件）。
 *  图片在 public/badges/，已转曲不依赖字体，中英文各一份；其他语种沿用英文版。 */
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

export function verifiedBadgeSrc(locale: Locale = "zh"): string {
  return verificationBadgeSrc("manual", locale);
}

export default function VerifiedBadge({
  label = "Verified",
  locale = "zh",
  className = "",
  height = 20,
}: {
  label?: string;
  locale?: Locale;
  className?: string;
  /** 渲染高度（px），宽度按徽章比例自适应 */
  height?: number;
}) {
  return (
    <img
      src={verifiedBadgeSrc(locale)}
      alt={label}
      height={height}
      loading="lazy"
      decoding="async"
      className={`w-auto shrink-0 ${className}`}
      style={{ height }}
    />
  );
}

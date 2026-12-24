import type { Product } from "@/data/types";

/**
 * 产品核验展示分级。
 *
 * 数据层的 verificationStatus 目前只区分 verified / pending / unverified，
 * 但历史收录记录里 verified 同时包含「编辑人工访问核对」与「自动可达性检查」。
 * 展示层必须分开：
 * - manual：人工核验（有实际访问 / 编辑核对记录）→ 列表显示「已核验」
 * - auto：自动可达性检查 / 仅自动收录 → 列表不挂「已核验」，详情页显示「已收录」
 * - pending / unverified：沿用原文案
 */
export type VerificationLevel = "manual" | "auto" | "pending" | "unverified";

export type VerificationLike = Pick<Product, "verificationStatus"> & {
  verificationMethod?: string;
  isDemo?: boolean;
};

const MANUAL_RE = /人工核验|人工访问|实际访问|实测访|编辑于|已实际访问/;
const AUTO_RE = /自动核验|自动检测|自动可达|抓取\s*https?:\/\/|HTTP\s*200|官网链接自动/;
/* 每天 14:00 定时打开官网的自动核验：能打开就算「已核验」，展示同绿色徽章 */
const SCHEDULED_VERIFY_RE = /定时自动核验/;

export function verificationLevel(product: VerificationLike): VerificationLevel {
  if (product.isDemo || product.verificationStatus === "unverified") return "unverified";
  if (product.verificationStatus === "pending") return "pending";
  const method = String(product.verificationMethod || "");
  if (SCHEDULED_VERIFY_RE.test(method)) return "manual";
  if (MANUAL_RE.test(method) && !/^编辑部自动核验/.test(method)) return "manual";
  if (AUTO_RE.test(method)) return "auto";
  /* 没有任何人工核验证据的 verified 记录，一律按「已收录」展示，不冒充已核验 */
  return "auto";
}

/** 把数据里的核验记录归一成统一口径的文案 */
export function verificationMethodText(product: VerificationLike, level: VerificationLevel, en: boolean): string {
  const raw = String(product.verificationMethod || "").trim();
  if (!raw) return "";
  if (SCHEDULED_VERIFY_RE.test(raw)) {
    const m = raw.match(/HTTP\s*(\d{3})/);
    if (en) return `Automated verification: site opened${m ? ` (HTTP ${m[1]})` : ""}`;
    return raw;
  }
  if (en) {
    if (level === "manual") {
      return `Manual verification: ${raw}`;
    }
    if (level === "auto") {
      return `Automated reachability check (HTTP status): ${raw.replace(/^编辑部自动核验[:：]?/, "").trim()}`;
    }
    return raw;
  }
  if (level === "manual") {
    return /人工核验|人工访问/.test(raw) ? raw : `人工核验：${raw}`;
  }
  if (level === "auto") {
    const cleaned = raw.replace(/^编辑部自动核验[:：]?/, "").trim();
    return `自动可达性检查（HTTP 状态）：${cleaned}`;
  }
  return raw;
}

/**
 * 产品目录统一分类口径（全站唯一实现）。
 *
 * 数据层的历史字段 makerType 只有 indie / company，但有两条漏分类：
 * - Gamma、Wispr Flow 属于大厂 / 成熟团队产品，历史上标成了 indie；
 * - SolHub 自己的卡片由站长提交，也不应计入独立产品。
 *
 * 所有页面（首页 / 产品页 / 世界页 / 统计）都通过这里取分类，保证：
 * total = indie + company + official
 */
export type CatalogKind = "indie" | "company" | "official";

const COMPANY_OVERRIDES = new Set(["gamma", "wispr-flow"]);
const OFFICIAL_OVERRIDES = new Set(["solhub-mxbh9cwm"]);

export function catalogKind(p: { slug?: string; name?: string; makerType?: string; submittedBy?: string }): CatalogKind {
  const slug = String(p.slug || "").toLowerCase();
  if (OFFICIAL_OVERRIDES.has(slug) || (p.name === "SolHub" && p.submittedBy === "solyoung")) {
    return "official";
  }
  if (COMPANY_OVERRIDES.has(slug) || p.makerType === "company") return "company";
  return "indie";
}

export function catalogCounts(products: Array<{ slug?: string; name?: string; makerType?: string; submittedBy?: string }>) {
  let indie = 0;
  let company = 0;
  let official = 0;
  for (const p of products) {
    const kind = catalogKind(p);
    if (kind === "company") company += 1;
    else if (kind === "official") official += 1;
    else indie += 1;
  }
  return { total: products.length, indie, company, official };
}

import { useEffect, useState } from "react";
import { tr } from "@/i18n";
import type { Locale } from "@/i18n";
import { fetchPublicStats } from "@/lib/public-stats";

/**
 * 首屏「真的数字」：产品、开发者、注册用户分开写清楚。
 *
 * 产品数把用户提交与编辑部自动收录分开；开发者只算已提交产品的真实注册用户，
 * 注册用户只算邮箱注册且不含官方/编辑部。初始值来自构建期快照，挂载后拉
 * /stats/public 用线上实时口径刷新。
 */
export interface HomeStatsFallback {
  indie: number;
  userSubmitted: number;
  editorial: number;
  developers: number;
  registeredUsers: number;
}

export default function HomeStats({
  locale = "zh",
  fallback,
}: {
  locale?: Locale;
  fallback: HomeStatsFallback;
}) {
  const [stats, setStats] = useState<HomeStatsFallback>(fallback);

  useEffect(() => {
    let alive = true;
    void fetchPublicStats().then((live) => {
      if (!alive || !live) return;
      setStats({
        indie: live.products.indie,
        userSubmitted: live.products.indieUserSubmitted,
        editorial: live.products.indieEditorial,
        developers: live.developers,
        registeredUsers: live.registeredUsers,
      });
    });
    return () => {
      alive = false;
    };
  }, []);

  const productLabel = tr(
    locale,
    `${stats.indie} 个独立产品（用户提交 ${stats.userSubmitted} · 编辑部收录 ${stats.editorial}）`,
    `${stats.indie} indie products (${stats.userSubmitted} community submissions · ${stats.editorial} editorial listings)`,
    `${stats.indie} 件のインディープロダクト（ユーザー投稿 ${stats.userSubmitted} · 編集部収録 ${stats.editorial}）`,
    `${stats.indie}개의 인디 프로덕트 (사용자 제출 ${stats.userSubmitted} · 편집부 수록 ${stats.editorial})`,
    `${stats.indie} 個獨立產品（使用者提交 ${stats.userSubmitted} · 編輯部收錄 ${stats.editorial}）`,
  );
  const developerLabel = tr(
    locale,
    `${stats.developers} 位开发者（已提交产品）`,
    `${stats.developers} developers (with submissions)`,
    `${stats.developers} 人の開発者（投稿あり）`,
    `${stats.developers}명의 개발자(제출 제품 보유)`,
    `${stats.developers} 位開發者（已提交產品）`,
  );
  const userLabel = tr(
    locale,
    `${stats.registeredUsers} 位注册用户（不含官方/编辑部）`,
    `${stats.registeredUsers} registered users (excl. official/editorial)`,
    `${stats.registeredUsers} 人の登録ユーザー（公式・編集部を除く）`,
    `${stats.registeredUsers}명의 등록 사용자(공식·편집부 제외)`,
    `${stats.registeredUsers} 位註冊使用者（不含官方／編輯部）`,
  );

  return (
    <p className="mt-4 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground">
      <span className="font-medium text-foreground/75">{productLabel}</span>
      <span aria-hidden="true">·</span>
      <span>{developerLabel}</span>
      <span aria-hidden="true">·</span>
      <span>{userLabel}</span>
      <span aria-hidden="true">·</span>
      <span>{tr(locale, "核验优先", "verified first", "認証優先", "인증 우선", "驗證優先")}</span>
      <span aria-hidden="true">·</span>
      <span>{tr(locale, "按收录时间排序", "newest first", "新着順", "최신 등록 순", "依收錄時間排序")}</span>
    </p>
  );
}

import { useEffect, useState } from "react";
import Avatar from "@/components/Avatar";
import { fetchCreators, type Creator } from "@/lib/world";
import { fetchPublicStats } from "@/lib/public-stats";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { tr } from "@/i18n";

/**
 * 首页眉标下方的「开发者墙」：五颗星 + 叠放的已认证开发者头像 + 人数。
 *
 * 只展示已认证开发者（非官方 / 编辑部账号）：头像取 /creators 已认证列表前几位，
 * 人数与 /stats/public 的 verifiedDevelopers 同口径（不含官方账号）。
 * 整行是一个链接，点进开发者名录；头像只作装饰（alt 为空）。
 */

/* 最多展示 7 个头像，和参考样式一致，再多在 360px 屏上会挤 */
const SHOW = 7;

/* 五角星路径（24 视口） */
const STAR =
  "M12 2.6l2.9 5.88 6.49.94-4.7 4.58 1.11 6.47L12 17.42l-5.8 3.05 1.11-6.47-4.7-4.58 6.49-.94L12 2.6z";

export default function HomeBuilders({
  locale = "zh",
  fallbackCount = 0,
}: {
  locale?: Locale;
  /** 接口挂掉时的人数兜底（首页构建期快照里的已认证开发者数） */
  fallbackCount?: number;
}) {
  const [creators, setCreators] = useState<Creator[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void Promise.all([
      fetchCreators({ filter: "verified", limit: SHOW + 6 }),
      fetchPublicStats(),
    ]).then(([list, stats]) => {
      if (!alive) return;
      /* 只要已认证、非官方/编辑部的开发者 */
      const people = list.creators.filter((c) => c.verified && !c.official).slice(0, SHOW);
      setCreators(people);
      /* 统计优先用 /stats/public 的 verifiedDevelopers；旧接口或失败时用名录计数兜底 */
      const fromList = Math.max(0, (list.counts.verified || 0) - (list.stats.officialAccounts || 0));
      setTotal(stats?.verifiedDevelopers ?? fromList);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const count = total > 0 ? total : fallbackCount;
  /* 接口没回来之前也把高度占住，避免数字出来时整块首屏往下跳 */
  if (!count && !loaded && !creators.length) {
    return <div className="mx-auto mb-3 h-9 sm:mb-4" aria-hidden="true" />;
  }

  const pre = tr(locale, "已有", "Join", "累計", "", "已有");
  const post = tr(
    locale,
    "位认证开发者",
    "verified developers",
    "人の認証済み開発者",
    "명의 인증 개발자",
    "位認證開發者",
  );

  return (
    <div className="mb-3 flex justify-center sm:mb-4">
      <a
        href={p("/developers/", locale)}
        className="group inline-flex max-w-full items-center justify-center gap-2.5 rounded-full px-2 py-0.5 text-[13px] leading-6 text-muted-foreground transition-colors hover:text-foreground sm:gap-3 sm:text-sm"
        aria-label={`${pre} ${count} ${post}`.trim()}
      >
        {/* 五颗星：装饰，与参考样式一致 */}
        <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
          {Array.from({ length: 5 }).map((_, i) => (
            <svg key={i} viewBox="0 0 24 24" className="h-3.5 w-3.5 text-[#F5B301]" fill="currentColor">
              <path d={STAR} />
            </svg>
          ))}
        </span>

        {creators.length > 0 && (
          <span className="flex shrink-0 items-center">
            {creators.map((c, i) => (
              <span
                key={c.login}
                className={`relative inline-flex rounded-full ${i === 0 ? "" : "-ml-2.5 sm:-ml-3"}`}
                style={{ zIndex: SHOW - i }}
                title={c.name || c.login}
              >
                <Avatar
                  name={c.name || c.login}
                  src={c.avatar}
                  className="h-8 w-8 border-2 border-card text-[12px] shadow-sm sm:h-9 sm:w-9 sm:text-[13px]"
                />
              </span>
            ))}
          </span>
        )}

        <span className="min-w-0 truncate">
          {pre && <>{pre} </>}
          <strong className="font-display text-[15px] font-bold tabular-nums text-foreground group-hover:text-accent sm:text-base">
            {count}
          </strong>{" "}
          {post}
        </span>
      </a>
    </div>
  );
}

import { useEffect, useState } from "react";
import Avatar from "@/components/Avatar";
import { fetchCreators, type Creator } from "@/lib/world";
import { fetchPublicStats } from "@/lib/public-stats";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { tr } from "@/i18n";

/**
 * 首页眉标下方的「开发者墙」：五颗星 + 叠放头像 + 人数。
 *
 * 人数与首页统计同口径：用 /stats/public 的注册用户数（邮箱注册、不含官方/编辑部），
 * 不再按产品作者名去重，避免把编辑部自动收录的原作者算成开发者。
 * 头像取 /creators 名录排序最前的几位，同样摘掉官方号。
 *
 * 整行是一个链接，点进开发者名录；头像只作装饰（alt 为空），
 * 读屏读到的是「已有 N 位注册用户加入」。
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
  /** 接口挂掉时的人数兜底（首页构建期快照里的注册用户数） */
  fallbackCount?: number;
}) {
  const [creators, setCreators] = useState<Creator[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchCreators({ limit: SHOW + 4 }).then((list) => {
      if (!alive) return;
      /* 官方账号不是「真实用户」，剔掉后再取名次最前的 SHOW 位 */
      const people = list.creators.filter((c) => !c.official).slice(0, SHOW);
      setCreators(people);
      setLoaded(true);
    });
    void fetchPublicStats().then((stats) => {
      if (!alive || !stats) return;
      setTotal(stats.registeredUsers);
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
    "位注册用户加入",
    "registered users",
    "人の登録ユーザーが参加",
    "명의 등록 사용자 참여 중",
    "位註冊使用者加入",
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

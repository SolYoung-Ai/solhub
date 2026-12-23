import { useEffect, useState } from "react";
import Avatar from "@/components/Avatar";
import { fetchCreators, isOfficial, type Creator } from "@/lib/world";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { tr } from "@/i18n";

/**
 * 首页宽屏左栏（≥1440px）：今日果实 + 新玩家 + 提交引导。
 *
 * 只展示真实数据：
 * - 今日果实由构建期从首页产品列表里挑出（优先当天新收录且已核验）；
 * - 新玩家实时读取 /creators，按注册时间倒序，排除官方 / 编辑部账号。
 *
 * 窄屏与手机端由 global.css 的 .home-community-rail 隐藏；
 * 自身 sticky 跟随，内容超高时在栏内滚动，不抢页面滚轮。
 */

export interface HomeFruit {
  slug: string;
  name: string;
  desc: string;
  icon?: string;
}

function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase();
}

export default function HomeCommunityRail({
  locale = "zh",
  fruits = [],
}: {
  locale?: Locale;
  fruits?: HomeFruit[];
}) {
  const [players, setPlayers] = useState<Creator[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const all: Creator[] = [];
        const seen = new Set<string>();
        let offset = 0;
        /* /creators 单页上限 200；当前名录 70 人，一页即可，仍做翻页兜底 */
        for (let page = 0; page < 5; page++) {
          const res = await fetchCreators({ limit: 200, offset });
          for (const c of res.creators || []) {
            const key = String(c.login || "").toLowerCase();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            all.push(c);
          }
          if (!res.hasMore) break;
          const next = res.nextOffset || offset + (res.creators || []).length;
          if (next <= offset) break;
          offset = next;
        }
        if (!alive) return;
        const recent = all
          .filter(
            (c) =>
              !c.official &&
              !isOfficial(c.login) &&
              String(c.login || "").toLowerCase() !== "solhub_editor",
          )
          .sort((a, b) => String(b.joinedAt || "").localeCompare(String(a.joinedAt || "")))
          .slice(0, 5);
        setPlayers(recent);
      } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const fruitTitle = tr(locale, "今日果实", "Today's Fruit", "今日の果実", "오늘의 열매", "今日果實");
  const playersTitle = tr(locale, "新玩家", "New Players", "新しいプレイヤー", "새로운 플레이어", "新玩家");
  const playersSub = tr(
    locale,
    "每个初创玩家，都值得被看见。",
    "Every early-stage maker deserves to be seen.",
    "すべての初期プレイヤーは、見られる価値がある。",
    "모든 초창기 플레이어는 주목받을 가치가 있습니다.",
    "每個初創玩家，都值得被看見。",
  );
  const plantTitle = tr(
    locale,
    "种下产品，收获玩家",
    "Plant a product, harvest players.",
    "プロダクトを植え、プレイヤーを収穫しよう。",
    "제품을 심고 플레이어를 수확하세요.",
    "種下產品，收穫玩家。",
  );
  const plantCta = tr(
    locale,
    "免费提交你的产品",
    "Submit your product — free",
    "プロダクトを無料で投稿",
    "제품 무료로 제출하기",
    "免費提交你的產品",
  );
  const emptyPlayers = tr(
    locale,
    "新玩家正在入场。",
    "New players are on the way.",
    "新しいプレイヤーは準備中です。",
    "새로운 플레이어가 곧 합류합니다.",
    "新玩家正在入場。",
  );
  const railLabel = tr(locale, "社区精选", "Community picks", "コミュニティのおすすめ", "커뮤니티 추천", "社群精選");

  return (
    <aside className="home-community-rail w-[168px] min-[1600px]:w-[196px] min-[1800px]:w-[216px] shrink-0" aria-label={railLabel}>
      <div className="sticky top-4 flex max-h-[calc(100dvh-2rem)] flex-col gap-3 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
        {/* 今日果实 */}
        <section className="card p-3">
          <div className="flex items-center gap-1.5">
            <img
              src="/solhub-mark.png?v=2"
              alt=""
              width={18}
              height={18}
              loading="lazy"
              decoding="async"
              className="h-[18px] w-[18px] shrink-0"
            />
            <h2 className="font-display text-[13px] font-bold leading-5 tracking-tight text-foreground">
              {fruitTitle}
            </h2>
          </div>
          <ul className="mt-2 flex flex-col gap-0.5">
            {fruits.map((f) => (
              <li key={f.slug}>
                <a
                  href={p(`/products/${f.slug}/`, locale)}
                  className="group block rounded-[12px] p-1.5 transition-colors hover:bg-secondary/60"
                >
                  <div className="flex items-center gap-2">
                    {f.icon ? (
                      <img
                        src={f.icon}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-7 w-7 shrink-0 rounded-[8px] border border-border bg-card object-cover"
                      />
                    ) : (
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-border bg-secondary font-display text-[11px] font-bold text-foreground/70"
                        aria-hidden="true"
                      >
                        {initials(f.name)}
                      </span>
                    )}
                    <span
                      className="min-w-0 flex-1 truncate text-[12.5px] font-semibold leading-5 text-foreground transition-colors group-hover:text-accent"
                      title={f.name}
                    >
                      {f.name}
                    </span>
                  </div>
                  {f.desc && (
                    <p className="mt-1 line-clamp-2 text-[11px] leading-[1.55] text-muted-foreground" title={f.desc}>
                      {f.desc}
                    </p>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </section>

        {/* 新玩家 */}
        <section className="card p-3">
          <h2 className="font-display text-[13px] font-bold leading-5 tracking-tight text-foreground">
            {playersTitle}
          </h2>
          <p className="mt-0.5 text-[11px] leading-[1.6] text-muted-foreground/80">{playersSub}</p>
          <ul className="mt-2 flex flex-col gap-0.5" aria-busy={!loaded}>
            {!loaded &&
              Array.from({ length: 5 }, (_, i) => (
                <li key={`skeleton-${i}`} className="flex h-10 items-center gap-2 px-1.5">
                  <span className="h-7 w-7 shrink-0 animate-pulse rounded-full bg-secondary" aria-hidden="true" />
                  <span className="h-3 w-20 animate-pulse rounded-full bg-secondary" aria-hidden="true" />
                </li>
              ))}
            {loaded && players.length === 0 && (
              <li className="px-1.5 py-2 text-[11px] text-muted-foreground">{emptyPlayers}</li>
            )}
            {loaded &&
              players.map((c) => (
                <li key={c.login}>
                  <a
                    href={p(`/developers/?u=${encodeURIComponent(c.login)}`, locale)}
                    className="group flex h-10 items-center gap-2 rounded-[10px] px-1.5 transition-colors hover:bg-secondary/60"
                    title={c.login}
                  >
                    <Avatar
                      name={c.name || c.login}
                      src={c.avatar}
                      className="h-7 w-7 border border-border text-[11px]"
                    />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-5 text-foreground transition-colors group-hover:text-accent">
                      {c.name || c.login}
                    </span>
                  </a>
                </li>
              ))}
          </ul>
        </section>

        {/* 自家招募卡 */}
        <section className="card border-accent/25 p-3 text-center">
          <h2 className="font-display text-[14px] font-bold leading-5 tracking-tight text-foreground">
            {plantTitle}
          </h2>
          <a
            href={p("/submit/", locale)}
            className="btn btn-accent btn-sm mt-2.5 w-full !px-3 text-[12px]"
          >
            {plantCta}
          </a>
        </section>
      </div>
    </aside>
  );
}

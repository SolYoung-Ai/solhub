import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { base } from "@/lib/api-base";
import { request } from "@/lib/net";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { tr, usesEnglishCopy } from "@/i18n";

/**
 * 新年首投季活动说明页的实时状态卡：倒计时、首投 5 折剩余名额、去选位按钮。
 * 数据来自 /sponsor/campaign（公开，登录后附带当前账号首投资格）。
 */

interface CampaignInfo {
  active: boolean;
  startsAt: string;
  endsAt: string;
  first50: {
    discount: number;
    days: number;
    total: number;
    used: number;
    remaining: number;
    eligible: boolean;
  };
  bonusDays: Record<string, number>;
  cardBonusDays: number;
}

function remainText(endsAt: string, locale: Locale): string {
  const end = Date.parse(endsAt);
  const diff = end - Date.now();
  if (!Number.isFinite(end) || diff <= 0) {
    return tr(locale, "活动已结束", "Campaign ended", "キャンペーン終了", "캠페인 종료", "活動已結束");
  }
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  if (locale === "en") return days > 0 ? `${days}d ${hours}h left` : `${Math.max(1, hours)}h left`;
  const zh = locale === "zh-tw" ? "剩" : "剩";
  if (days > 0) return `${zh} ${days} 天 ${hours} 小时`;
  return `${zh} ${Math.max(1, hours)} 小时`;
}

export default function CampaignPromo({ locale = "zh" }: { locale?: Locale }) {
  const en = usesEnglishCopy(locale);
  const [campaign, setCampaign] = useState<CampaignInfo | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    request(`${base()}/sponsor/campaign`, { cache: "no-store" }, { retries: 1 })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; campaign?: CampaignInfo } | null) => {
        if (!alive) return;
        if (data && data.campaign) {
          setCampaign(data.campaign);
          setState("ready");
        } else {
          setState("error");
        }
      })
      .catch(() => {
        if (alive) setState("error");
      });
    const timer = window.setInterval(() => setTick((n) => n + 1), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (state === "loading") {
    return <div className="card h-[132px] animate-pulse bg-secondary/40" aria-hidden="true" />;
  }
  if (state === "error" || !campaign) {
    return (
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-[13px] text-muted-foreground">
          {tr(
            locale,
            "活动状态暂时无法加载，可直接前往赞助位页面查看实时价格。",
            "Campaign status is temporarily unavailable — check live prices on the sponsor page.",
            "キャンペーン状態を一時的に読み込めません。スポンサー画面で最新価格をご確認ください。",
            "캠페인 상태를 일시적으로 불러올 수 없습니다. 스폰서 페이지에서 실시간 가격을 확인해 주세요.",
            "活動狀態暫時無法載入，可直接前往贊助位頁面查看即時價格。",
          )}
        </p>
        <a href={p("/sponsor/", locale)} className="btn btn-accent btn-sm gap-1">
          {tr(locale, "去选位投放", "Pick a slot", "枠を選ぶ", "자리 선택하기", "去選位投放")}
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
    );
  }

  const active = campaign.active && campaign.first50.remaining > 0;
  return (
    <div className={`card overflow-hidden ${campaign.active ? "border-accent/40" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-accent/[0.05] px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
              campaign.active ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${campaign.active ? "bg-success" : "bg-muted-foreground"}`} aria-hidden="true" />
            {campaign.active
              ? tr(locale, "活动进行中", "Campaign live", "キャンペーン開催中", "캠페인 진행 중", "活動進行中")
              : tr(locale, "活动已结束", "Campaign ended", "キャンペーン終了", "캠페인 종료", "活動已結束")}
          </span>
          <span className="text-[12px] text-muted-foreground">
            {tr(locale, "截止 1/7 24:00（北京时间）", "Ends Jan 7, 24:00 (UTC+8)", "1/7 24:00（北京時間）まで", "1/7 24:00(베이징 시간)까지", "截止 1/7 24:00（北京時間）")}
          </span>
          {campaign.active && (
            <span className="text-[12px] font-medium text-accent">{remainText(campaign.endsAt, locale)}</span>
          )}
        </div>
        <a href={p("/sponsor/", locale)} className="btn btn-accent btn-sm gap-1">
          {tr(locale, "去选位投放", "Pick a slot", "枠を選ぶ", "자리 선택하기", "去選位投放")}
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
      <div className="grid gap-3 px-4 py-4 sm:grid-cols-3 sm:px-5">
        <div>
          <p className="text-[11px] text-muted-foreground">
            {en ? "First-sponsor 50% off quota" : "首投 5 折名额"}
          </p>
          <p className="mt-1 font-display text-lg font-extrabold text-foreground">
            {active ? (
              <>
                {en ? `${campaign.first50.remaining} left` : `还剩 ${campaign.first50.remaining} 名`}
                <span className="ml-1.5 text-[11px] font-medium text-muted-foreground">
                  {en ? `of ${campaign.first50.total}` : `共 ${campaign.first50.total} 名`}
                </span>
              </>
            ) : campaign.active ? (
              en ? "Used up" : "名额已用完"
            ) : (
              "—"
            )}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {en ? "7-day plan only · one per account" : "仅 7 天档 · 每个账号一次"}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">
            {en ? "Longer plans bonus" : "买长送长"}
          </p>
          <p className="mt-1 font-display text-lg font-extrabold text-foreground">
            {en ? "+5 / +12 days" : "15 天送 5 天 · 30 天送 12 天"}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {en ? "Get 20 days or 42 days in total" : "分别实得 20 天 / 42 天"}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">
            {en ? "Sponsor card bonus" : "投放卡加赠"}
          </p>
          <p className="mt-1 font-display text-lg font-extrabold text-foreground">
            {en ? `+${campaign.cardBonusDays} days` : `再送 ${campaign.cardBonusDays} 天`}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {en ? "Use a 7-day sponsor card for 10 days total" : "用 7 天投放卡投放，实得 10 天"}
          </p>
        </div>
      </div>
    </div>
  );
}

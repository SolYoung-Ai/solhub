import { useEffect, useState } from "react";
import { ArrowUpRight, Sparkles } from "lucide-react";
import { p } from "@/lib/paths";
import type { Locale } from "@/i18n";
import { tr } from "@/i18n";

/** 首页产品墙上方的新年活动横幅：只在活动时间内显示，结束后自动隐藏。 */
const STARTS_AT = "2026-12-27T16:00:00.000Z"; // 北京时间 2026-12-28 00:00
const ENDS_AT = "2027-01-07T16:00:00.000Z"; // 北京时间 2027-01-08 00:00

export default function CampaignBanner({ locale = "zh" }: { locale?: Locale }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const check = () => {
      const now = Date.now();
      setShow(now >= Date.parse(STARTS_AT) && now < Date.parse(ENDS_AT));
    };
    check();
    const timer = window.setInterval(check, 60000);
    return () => window.clearInterval(timer);
  }, []);

  if (!show) return null;

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-accent/30 bg-accent/[0.07] px-3.5 py-2 text-[12px] leading-5">
      <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground/85">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
        <span className="min-w-0">
          <strong className="font-display font-bold text-foreground">
            {tr(locale, "新年首投季", "New Year First-Sponsor Campaign", "新年初回スポンサーキャンペーン", "새해 첫 스폰서 캠페인", "新年首投季")}
          </strong>
          {" · "}
          {tr(
            locale,
            "首投 7 天档 5 折（900 / 750 / 600 积分起），买 15 送 5、买 30 送 12，投放卡再送 3 天",
            "50% off first 7-day slot (from 900 / 750 / 600 pts), +5 days on 15d, +12 days on 30d, +3 days with a sponsor card",
            "初回 7 日枠 50% OFF（900 / 750 / 600 ポイント〜）、15 日 +5 日・30 日 +12 日、カード利用で更に +3 日",
            "첫 7일 슬롯 50% 할인(900 / 750 / 600 포인트부터), 15일 +5일·30일 +12일, 카드 사용 시 +3일",
            "首投 7 天檔 5 折（900 / 750 / 600 積分起），買 15 送 5、買 30 送 12，投放卡再送 3 天",
          )}
        </span>
      </span>
      <a href={p("/campaign/", locale)} className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-medium text-accent hover:underline">
        {tr(locale, "查看活动", "View campaign", "詳細を見る", "자세히 보기", "查看活動")}
        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
      </a>
    </div>
  );
}

import { useEffect, useRef } from "react";
import { queueSponsorImpression } from "@/lib/sponsor-stats";

/**
 * 监听单个赞助卡是否进入视口（至少露出一半），满足时上报一次曝光。
 * enabled=false 时暂不监听（例如移动端轮播中当前未展示的卡）。
 */
export function useSponsorImpression<T extends HTMLElement>(id: string, enabled = true) {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    if (!enabled || !id) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      queueSponsorImpression(id);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
            queueSponsorImpression(id);
            io.disconnect();
            break;
          }
        }
      },
      { threshold: [0, 0.5] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [id, enabled]);

  return ref;
}

import type { ReactNode } from "react";

/**
 * 全站统一的分类条 / 分段筛选条（产品页、活动页、世界页、奖励页共用）。
 *
 * 视觉取自活动页的状态筛选条：灰槽轨道 + 白色胶囊，选项只放文字；
 * 不再混用 glisse 的液态玻璃分段控件，也默认不挤入数字小徽标。
 * 需要展示数量的场景（如「我的产品」状态筛选）可显式传 count。
 */
export interface CategoryBarItem {
  key: string;
  label: ReactNode;
  count?: number;
  title?: string;
}

interface Props {
  items: CategoryBarItem[];
  value: string;
  onChange: (key: string) => void;
  ariaLabel: string;
  className?: string;
}

export default function CategoryBar({ items, value, onChange, ariaLabel, className = "" }: Props) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`segmented ${className}`.trim()}
    >
      {items.map((item) => {
        const active = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            className="segmented-item"
            aria-selected={active}
            data-active={active}
            title={item.title}
            onClick={() => onChange(item.key)}
          >
            {item.label}
            {typeof item.count === "number" && <span className="segmented-count">{item.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

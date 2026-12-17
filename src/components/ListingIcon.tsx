import { useEffect, useState } from "react";

/** 世界页通用产品图标：有图显示图，图裂/没图退回首字母方块（与产品墙一致） */
export default function ListingIcon({
  icon,
  name,
  size = "h-10 w-10 text-[14px]",
}: {
  icon?: string;
  name: string;
  size?: string;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [icon]);
  const box = `${size} shrink-0 rounded-[10px] border border-border`;
  if (icon && !broken) {
    return (
      <img
        src={icon}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setBroken(true)}
        className={`${box} bg-card object-cover`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${box} flex items-center justify-center bg-secondary font-display font-bold uppercase text-foreground/70`}
    >
      {(name || "?").slice(0, 1)}
    </span>
  );
}

import { useEffect, useState } from "react";

/**
 * 统一头像：有图显示图；没图（或图裂）时退成「白底 + 名字首字」。
 *
 * 以前各处都是 bg-secondary（4.5% 透明黑）当兜底，压在个人主页封面上会
 * 直接透出后面的渐变色，看着像没画完的半成品。这里换成不透明的白底 +
 * 内侧发丝描边：深浅色主题都成立，也不受背后色块影响（样式见 global.css
 * 的 .avatar-letter）。
 *
 * className 负责尺寸 / 字号 / 边框，两个分支都会带上，例如：
 *   className="h-16 w-16 border-4 border-card text-xl"
 */
export default function Avatar({
  name,
  src,
  className = "h-10 w-10 text-[15px]",
}: {
  name?: string | null;
  src?: string | null;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);

  // 换人 / 换图时把「裂图」状态清掉，否则上传新头像后还显示首字
  useEffect(() => setBroken(false), [src]);

  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy" decoding="async"
        decoding="async"
        onError={() => setBroken(true)}
        className={`${className} shrink-0 rounded-full object-cover`}
      />
    );
  }

  return (
    <span aria-hidden="true" className={`${className} avatar-letter`}>
      {(name || "?").trim().slice(0, 1)}
    </span>
  );
}

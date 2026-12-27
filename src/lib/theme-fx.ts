/**
 * 深浅模式切换动效：橙子从导航栏 Logo 蹦出 → 跳到屏幕中间 → 爆炸 → 果汁晕染铺满 → 揭示新主题。
 *
 * 实现全部基于 Web Animations API + 临时 overlay DOM，不引入任何依赖；
 * 只在点击切换时创建一次（约 1.25s），结束后完整清理。
 * 系统开启「减少动态效果」或浏览器不支持 WAAPI 时返回 false，由调用方走原有降级切换。
 */

export interface ThemeBurstOptions {
  /** 在果汁完全铺满屏幕时执行真正的主题切换 */
  apply: () => void;
  /** 即将切换到深色（true）还是浅色（false） */
  nextDark: boolean;
}

let busy = false;

function pickLogo(): HTMLImageElement | null {
  const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('img[src*="solhub-mark"]'));
  for (const img of imgs) {
    const rect = img.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return img;
  }
  return null;
}

export function playThemeBurst({ apply, nextDark }: ThemeBurstOptions): boolean {
  if (typeof document === "undefined" || typeof document.body.animate !== "function") return false;
  if (busy) return false;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cx = vw / 2;
  const cy = vh / 2;
  const logo = pickLogo();
  const rect = logo ? logo.getBoundingClientRect() : null;
  const startSize = rect && rect.width > 0 ? Math.min(52, Math.max(24, rect.width)) : 32;
  const sx = rect && rect.width > 0 ? rect.left + rect.width / 2 : 52;
  const sy = rect && rect.height > 0 ? rect.top + rect.height / 2 : 40;

  busy = true;
  const root = document.createElement("div");
  root.className = `theme-fx${nextDark ? " to-dark" : " to-light"}`;
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = `
    <svg class="fx-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <filter id="fx-ink-filter" x="-40%" y="-40%" width="180%" height="180%">
          <feTurbulence type="fractalNoise" baseFrequency="0.011 0.017" numOctaves="2" seed="7" result="noise"/>
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="68" xChannelSelector="R" yChannelSelector="G"/>
          <feGaussianBlur stdDeviation="7"/>
        </filter>
      </defs>
    </svg>
    <div class="fx-ink">
      <i class="fx-cover"></i>
      <div class="fx-bloom">
        <i class="fx-blob b1"></i><i class="fx-blob b2"></i><i class="fx-blob b3"></i><i class="fx-blob b4"></i>
      </div>
    </div>
    <div class="fx-ring"></div>
    <div class="fx-jump"><img src="/solhub-mark.png?v=3" alt=""></div>
  `;
  document.body.appendChild(root);
  document.documentElement.classList.add("theme-fx-on");

  const jump = root.querySelector<HTMLElement>(".fx-jump")!;
  const ring = root.querySelector<HTMLElement>(".fx-ring")!;
  const ink = root.querySelector<HTMLElement>(".fx-ink")!;
  const cover = root.querySelector<HTMLElement>(".fx-cover")!;
  const blobs = Array.from(root.querySelectorAll<HTMLElement>(".fx-blob"));

  /* 1) 橙子从 Logo 位置沿弧线跳到屏幕中心 */
  jump.style.width = jump.style.height = `${startSize}px`;
  const x0 = sx - startSize / 2;
  const y0 = sy - startSize / 2;
  const xc = cx - startSize / 2;
  const yc = cy - startSize / 2;
  const xm = x0 + (xc - x0) * 0.52;
  const ym = Math.min(y0, yc) - Math.min(130, vh * 0.2);

  jump.animate(
    [
      { transform: `translate(${x0}px, ${y0}px) scale(.82) rotate(-5deg)`, offset: 0, easing: "cubic-bezier(.22,.7,.35,1)" },
      { transform: `translate(${xm}px, ${ym}px) scale(1.26) rotate(7deg)`, offset: 0.46, easing: "cubic-bezier(.45,0,.75,.92)" },
      { transform: `translate(${xc}px, ${yc}px) scale(1.62) rotate(0deg)`, offset: 0.86, easing: "ease-out" },
      { transform: `translate(${xc}px, ${yc}px) scale(1.42) rotate(0deg)`, offset: 1 },
    ],
    { duration: 300, fill: "forwards" },
  );

  /* 2) 到屏幕中心后爆炸：橙子放大消失 + 冲击波环 + 果汁粒子四散 */
  jump.animate(
    [
      { transform: `translate(${xc}px, ${yc}px) scale(1.42) rotate(0deg)`, opacity: 1 },
      { transform: `translate(${xc}px, ${yc}px) scale(2.15) rotate(10deg)`, opacity: 0 },
    ],
    { duration: 190, delay: 300, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" },
  );
  ring.style.left = `${cx}px`;
  ring.style.top = `${cy}px`;
  ring.animate(
    [
      { transform: "translate(-50%, -50%) scale(.16)", opacity: 0.9, borderWidth: "6px" },
      { transform: "translate(-50%, -50%) scale(2.8)", opacity: 0, borderWidth: "1px" },
    ],
    { duration: 430, delay: 296, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" },
  );

  const palette = ["#F08A4B", "#FFB35C", "#E8752E", "#FFD29A", "#F7A24B", "#FF9E3D"];
  const drops = 18;

  for (let i = 0; i < drops; i++) {
    const drop = document.createElement("i");
    drop.className = "fx-drop";
    const size = 5 + Math.random() * 11;
    drop.style.width = drop.style.height = `${size}px`;
    drop.style.left = `${cx}px`;
    drop.style.top = `${cy}px`;
    drop.style.background = palette[i % palette.length];
    root.appendChild(drop);
    const angle = (Math.PI * 2 * i) / drops + (Math.random() - 0.5) * 0.45;
    const dist = 85 + Math.random() * 220;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    drop.animate(
      [
        { transform: "translate(-50%, -50%) translate(0px, 0px) scale(1.05)", opacity: 1, offset: 0 },
        {
          transform: `translate(-50%, -50%) translate(${dx * 0.7}px, ${dy * 0.7 + 16}px) scale(.78)`,
          opacity: 0.95,
          offset: 0.52,
        },
        {
          transform: `translate(-50%, -50%) translate(${dx}px, ${dy + 44}px) scale(.22)`,
          opacity: 0,
          offset: 1,
        },
      ],
      {
        duration: 460 + Math.random() * 190,
        delay: 304 + Math.random() * 70,
        easing: "cubic-bezier(.15,.65,.35,1)",
        fill: "forwards",
      },
    );
  }

  /* 3) 爆炸之后：果汁像晕染一样从中心铺满整屏（SVG 噪声位移 + 多层模糊果浆） */
  const reach = (Math.hypot(vw, vh) + 140) / 80;
  const bloomAt = 430;
  blobs.forEach((blob, i) => {
    const start = 0.1 + i * 0.015;
    const end = reach * (0.94 + i * 0.018);
    const dx = (i - 1.5) * 14;
    const dy = (i % 2 === 0 ? -1 : 1) * 12;
    /* 晕染颜色由 .theme-fx.to-dark / .to-light 的 CSS 变量决定：铺开的是切换后的主题底色 */
    blob.animate(
      [
        { transform: `translate(${dx * 0.4}px, ${dy * 0.4}px) scale(${start}) rotate(${i * 35}deg)`, opacity: 0.96 },
        { transform: `translate(${dx}px, ${dy}px) scale(${end}) rotate(${i * 35 + 48}deg)`, opacity: 1 },
      ],
      {
        duration: 560,
        delay: bloomAt + i * 22,
        easing: "cubic-bezier(.3,.68,.34,1)",
        fill: "forwards",
      },
    );
  });

  /* 多层果浆之外再补一层同色铺底，确保四个角都被完整盖住 */
  cover.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: 420,
    delay: bloomAt + 140,
    easing: "ease-in-out",
    fill: "forwards",
  });

  /* 4) 完全盖住后切换主题，再让果汁「化开」露出新主题 */
  const switchAt = 1000;
  const fadeAt = 1035;
  window.setTimeout(() => {
    try {
      apply();
    } catch {
      /* 主题切换失败也继续收尾，避免界面卡死 */
    }
  }, switchAt);
  ink.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 320,
    delay: fadeAt,
    easing: "cubic-bezier(.4,0,.2,1)",
    fill: "forwards",
  });

  const cleanupAt = fadeAt + 360;
  window.setTimeout(() => {
    root.remove();
    document.documentElement.classList.remove("theme-fx-on");
    busy = false;
  }, cleanupAt);

  return true;
}

/**
 * 深浅模式切换动效（轻量版）：
 * 屏幕中心直接出现一个橙子 → 爆炸成汁水粒子 + 冲击波 → 果汁/墨迹晕染散开并淡出 → 完成主题切换。
 *
 * 不做页面快照、不做遮罩扩散：全部是 transform / opacity 的合成器动画，
 * 不阻塞主线程、不重绘整屏，也不拿纯色盖住网页；主题颜色在爆炸瞬间平滑过渡。
 * 系统开启「减少动态效果」或浏览器不支持 WAAPI 时返回 false，由调用方走原有降级切换。
 */

export interface ThemeBurstOptions {
  /** 真正执行主题切换（改 html.dark / data-theme / localStorage / theme-color） */
  apply: () => void;
  /** 即将切换到深色（true）还是浅色（false） */
  nextDark: boolean;
}

let busy = false;

export function playThemeBurst({ apply, nextDark }: ThemeBurstOptions): boolean {
  if (typeof document === "undefined" || typeof document.body.animate !== "function") return false;
  if (busy) return false;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;

  const html = document.documentElement;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cx = vw / 2;
  const cy = vh / 2;

  busy = true;
  const root = document.createElement("div");
  root.className = `theme-fx${nextDark ? " to-dark" : " to-light"}`;
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = `
    <i class="fx-ink i1"></i>
    <i class="fx-ink i2"></i>
    <i class="fx-ink i3"></i>
    <i class="fx-ring"></i>
    <div class="fx-orange"></div>
  `;
  document.body.appendChild(root);
  html.classList.add("theme-fx-on");

  const orange = root.querySelector<HTMLElement>(".fx-orange")!;
  const ring = root.querySelector<HTMLElement>(".fx-ring")!;
  const inks = Array.from(root.querySelectorAll<HTMLElement>(".fx-ink"));

  /* 1) 橙子在屏幕正中间「啵」地弹出来 */
  orange.style.left = `${cx}px`;
  orange.style.top = `${cy}px`;
  orange.animate(
    [
      { transform: "translate(-50%, -50%) scale(.12)", opacity: 0, offset: 0 },
      { transform: "translate(-50%, -50%) scale(1.12)", opacity: 1, offset: 0.58, easing: "ease-out" },
      { transform: "translate(-50%, -50%) scale(.92)", opacity: 1, offset: 0.82 },
      { transform: "translate(-50%, -50%) scale(1)", opacity: 1, offset: 1 },
    ],
    { duration: 300, fill: "forwards" },
  );

  /* 2) 爆炸：橙子放大消失 + 冲击波环 + 汁水粒子四散 */
  const burstAt = 280;
  orange.animate(
    [
      { transform: "translate(-50%, -50%) scale(1)", opacity: 1 },
      { transform: "translate(-50%, -50%) scale(1.75)", opacity: 0 },
    ],
    { duration: 220, delay: burstAt, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" },
  );

  ring.style.left = `${cx}px`;
  ring.style.top = `${cy}px`;
  ring.animate(
    [
      { transform: "translate(-50%, -50%) scale(.18)", opacity: 0.9, borderWidth: "5px" },
      { transform: "translate(-50%, -50%) scale(3)", opacity: 0, borderWidth: "1px" },
    ],
    { duration: 560, delay: burstAt - 4, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" },
  );

  const palette = ["#F08A4B", "#FFB35C", "#E8752E", "#FFD29A", "#F7A24B", "#FF9E3D"];
  const cores = typeof navigator !== "undefined" ? Number(navigator.hardwareConcurrency) || 4 : 4;
  const drops = cores <= 4 ? 10 : 14;
  const dropAnims: Animation[] = [];
  for (let i = 0; i < drops; i++) {
    const drop = document.createElement("i");
    drop.className = "fx-drop";
    const size = 5 + Math.random() * 10;
    drop.style.width = drop.style.height = `${size}px`;
    drop.style.left = `${cx}px`;
    drop.style.top = `${cy}px`;
    drop.style.background = palette[i % palette.length];
    root.appendChild(drop);
    const angle = (Math.PI * 2 * i) / drops + (Math.random() - 0.5) * 0.45;
    const dist = 85 + Math.random() * 220;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    const anim = drop.animate(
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
        duration: 560 + Math.random() * 200,
        delay: burstAt + 4 + Math.random() * 70,
        easing: "cubic-bezier(.15,.65,.35,1)",
        fill: "forwards",
      },
    );
    dropAnims.push(anim);
  }

  /* 3) 爆炸后汁水晕染开：三层半透明暖橙/琥珀色径向渐变从中心扩散并淡出，
        颜色叠在网页上方但不遮盖页面内容；切换后主题颜色在底下平滑过渡。 */
  const inkAnims: Animation[] = [];
  inks.forEach((ink, i) => {
    ink.style.left = `${cx}px`;
    ink.style.top = `${cy}px`;
    const rot = i * 55 - 30;
    const anim = ink.animate(
      [
        { transform: `translate(-50%, -50%) scale(.08) rotate(${rot}deg)`, opacity: 0, offset: 0 },
        { transform: `translate(-50%, -50%) scale(.55) rotate(${rot + 20}deg)`, opacity: 0.95, offset: 0.28 },
        { transform: `translate(-50%, -50%) scale(1.1) rotate(${rot + 45}deg)`, opacity: 0.55, offset: 0.68 },
        { transform: `translate(-50%, -50%) scale(1.45) rotate(${rot + 65}deg)`, opacity: 0, offset: 1 },
      ],
      {
        duration: 820,
        delay: burstAt + 20 + i * 40,
        easing: "cubic-bezier(.25,.6,.3,1)",
        fill: "forwards",
      },
    );
    inkAnims.push(anim);
  });

  /* 4) 在爆炸的瞬间开始切换主题（交给 CSS 颜色过渡），页面始终可见 */
  html.classList.add("theme-transition");
  window.setTimeout(() => {
    try {
      apply();
    } catch {
      /* 即便主题切换失败也要清理 overlay */
    }
  }, burstAt + 20);

  const cleanupAt = burstAt + 1000;
  window.setTimeout(() => {
    root.remove();
    html.classList.remove("theme-fx-on");
    html.classList.remove("theme-transition");
    busy = false;
  }, cleanupAt);

  return true;
}

/**
 * 深浅模式切换动效：橙子从导航栏 Logo 蹦出 → 跳到屏幕中间 → 爆炸 → 果汁晕染露出新主题网页。
 *
 * 实现方式：
 * 1) Web Animations API 播橙子跳跃 + 爆炸粒子（临时 overlay DOM，结束后清理）；
 * 2) 爆炸瞬间调用 View Transitions（startViewTransition）：
 *    - 旧快照＝正在爆炸的旧主题页面；
 *    - 新快照＝已切换主题的新页面；
 *    - 新快照用不规则 SVG 形状 mask 从中心扩散展开，像水里滴入墨汁一样
 *      把新主题网页「晕」出来，而不是拿一块纯色盖住屏幕。
 * 3) 浏览器不支持 View Transitions 时退回橙色闪一下 + 正常主题过渡。
 * 4) 系统开启「减少动态效果」或浏览器不支持 WAAPI 时返回 false，由调用方走原有降级切换。
 */

export interface ThemeBurstOptions {
  /** 真正执行主题切换（改 html.dark / data-theme / localStorage / theme-color） */
  apply: () => void;
  /** 即将切换到深色（true）还是浅色（false） */
  nextDark: boolean;
}

type ViewTransitionDoc = Document & {
  startViewTransition?: (cb: () => void) => {
    finished: Promise<void>;
    updateCallbackDone: Promise<void>;
  };
};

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

  const html = document.documentElement;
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
  /* 提前加载墨团遮罩图，避免爆炸结束时才开始下载/解码造成一次卡顿 */
  try {
    const preload = new Image();
    preload.src = "/fx-ink-mask.png";
  } catch { /* 忽略 */ }
  const root = document.createElement("div");
  root.className = `theme-fx${nextDark ? " to-dark" : " to-light"}`;
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = `
    <div class="fx-ring"></div>
    <div class="fx-jump"><img src="/solhub-mark.png?v=3" alt=""></div>
  `;
  document.body.appendChild(root);
  html.classList.add("theme-fx-on");

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    root.remove();
    html.classList.remove("theme-fx-on");
    busy = false;
  };

  const jump = root.querySelector<HTMLElement>(".fx-jump")!;
  const ring = root.querySelector<HTMLElement>(".fx-ring")!;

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
      { transform: `translate(${xm}px, ${ym}px) scale(1.26) rotate(7deg)`, offset: 0.48, easing: "cubic-bezier(.45,0,.75,.92)" },
      { transform: `translate(${xc}px, ${yc}px) scale(1.62) rotate(0deg)`, offset: 0.88, easing: "ease-out" },
      { transform: `translate(${xc}px, ${yc}px) scale(1.3) rotate(0deg)`, offset: 0.95, easing: "ease-out" },
      { transform: `translate(${xc}px, ${yc}px) scale(1.42) rotate(0deg)`, offset: 1 },
    ],
    { duration: 480, fill: "forwards" },
  );

  /* 2) 落在屏幕中心后稍作停顿，再爆炸：橙子放大消失 + 冲击波环 + 果汁粒子四散 */
  jump.animate(
    [
      { transform: `translate(${xc}px, ${yc}px) scale(1.42) rotate(0deg)`, opacity: 1 },
      { transform: `translate(${xc}px, ${yc}px) scale(2.15) rotate(10deg)`, opacity: 0 },
    ],
    { duration: 220, delay: 480, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" },
  );
  ring.style.left = `${cx}px`;
  ring.style.top = `${cy}px`;
  ring.animate(
    [
      { transform: "translate(-50%, -50%) scale(.16)", opacity: 0.9, borderWidth: "5px" },
      { transform: "translate(-50%, -50%) scale(2.8)", opacity: 0, borderWidth: "1px" },
    ],
    { duration: 620, delay: 478, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" },
  );

  const palette = ["#F08A4B", "#FFB35C", "#E8752E", "#FFD29A", "#F7A24B", "#FF9E3D"];
  /* 低配设备少放几颗粒子，保证动画顺滑 */
  const cores = typeof navigator !== "undefined" ? Number(navigator.hardwareConcurrency) || 4 : 4;
  const drops = cores <= 4 ? 10 : 14;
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
        duration: 620 + Math.random() * 240,
        delay: 486 + Math.random() * 80,
        easing: "cubic-bezier(.15,.65,.35,1)",
        fill: "forwards",
      },
    );
  }

  /* 3) 爆炸展开的一瞬间启动 View Transition：
        旧快照截下正在爆炸的旧页面，新快照是新主题页面，
        由 CSS mask 从中心把新页面像墨迹一样晕出来。 */
  window.setTimeout(() => {
    if (cleaned) return;
    const vtDoc = document as ViewTransitionDoc;
    if (typeof vtDoc.startViewTransition === "function") {
      html.classList.add("theme-bloom");
      try {
        const vt = vtDoc.startViewTransition(() => {
          apply();
          /* 新快照必须是干净的新主题页面，不能带上橙子 overlay */
          root.remove();
          html.classList.remove("theme-fx-on");
        });
        vt.updateCallbackDone.catch(() => {});
        vt.finished
          .catch(() => {})
          .finally(() => {
            html.classList.remove("theme-bloom");
            cleanup();
          });
        return;
      } catch {
        html.classList.remove("theme-bloom");
      }
    }

    /* 不支持 View Transition 的浏览器：直接切换主题，橙子 overlay 淡出 */
    html.classList.add("theme-transition");
    apply();
    root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: "ease-out", fill: "forwards" });
    window.setTimeout(() => {
      cleanup();
      html.classList.remove("theme-transition");
    }, 360);
  }, 540);

  return true;
}

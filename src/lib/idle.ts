/**
 * 把「不影响首屏布局」的请求挪到首帧之后。
 *
 * 国内到 Cloudflare 边缘的 RTT 是 200ms 起，而浏览器对同一源站的并发连接有限。
 * 收藏数、点击数、助推这些数字只影响行尾的一个小角标，却在挂载瞬间和
 * HTML / CSS / island JS 抢同一批连接 —— 等于用最贵的跨境带宽排队等一个
 * 用户根本还没看到的数字。等首帧画完（空闲回调）再发，观感上没有任何损失。
 *
 * 返回取消函数，供 effect 的 cleanup 调用。
 */
export function whenIdle(fn: () => void, timeout = 2000): () => void {
  if (typeof window === "undefined") return () => {};
  /* requestIdleCallback 在 Safari 才刚支持，类型声明里也不是处处都有，
     这里用可选签名拿，避免 TS 把 else 分支判成不可达 */
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  let done = false;
  const run = () => {
    if (!done) fn();
  };
  if (typeof w.requestIdleCallback === "function") {
    const id = w.requestIdleCallback(run, { timeout });
    return () => {
      done = true;
      w.cancelIdleCallback?.(id);
    };
  }
  const id = w.setTimeout(run, 500);
  return () => {
    done = true;
    w.clearTimeout(id);
  };
}

/**
 * 发现页顶部的小程序宣传条。
 *
 * 桌面端通栏位于页面最顶部、铺到左侧导航栏后面（侧栏 z-40 压在它上面），
 * 随页面滚动走，不悬浮遮挡内容；手机端留在内容流里，位于顶栏下方。
 * 右侧小程序码可点击放大，方便直接扫码。
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { Locale } from "@/i18n";
import { tr } from "@/i18n";

const MINI_PROGRAM_CODE = "/icons/solhub-miniprogram.jpg?v=3";
const WECHAT_LOGO = "/icons/wechat.svg";
const DISMISS_KEY = "solhub:mp-promo-dismissed:v1";

export default function MiniProgramPromo({ locale = "zh" }: { locale?: Locale }) {
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem(DISMISS_KEY) === "1") setDismissed(true);
    } catch {
      /* 隐私模式下无法读取，默认显示 */
    }
  }, []);

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* 忽略写入失败 */
    }
  };

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const ariaLabel = tr(
    locale,
    "SolHub 微信小程序",
    "SolHub WeChat mini program",
    "SolHub WeChat ミニプログラム",
    "SolHub WeChat 미니프로그램",
    "SolHub 微信小程式",
  );
  const qrAlt = tr(
    locale,
    "SolHub 微信小程序码",
    "SolHub WeChat mini program code",
    "SolHub WeChat ミニプログラムコード",
    "SolHub WeChat 미니프로그램 코드",
    "SolHub 微信小程式碼",
  );

  return (
    <>
      {!dismissed && (
      <section aria-label={ariaLabel} className="border-b border-border bg-secondary/20">
        <div className="home-promo-inner mx-auto flex w-full max-w-[740px] items-center justify-center gap-2 px-4 py-1.5 text-[11.5px] text-muted-foreground lg:px-0">
          <span>{tr(locale, "微信小程序已上线", "WeChat Mini Program is live", "WeChat ミニプログラム公開中", "WeChat 미니프로그램 출시", "微信小程式已上線")}</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
            className="font-medium text-foreground/80 underline decoration-border underline-offset-2 transition-colors hover:text-accent"
          >
            {tr(locale, "查看小程序码", "View mini program code", "ミニプログラムコードを見る", "미니프로그램 코드 보기", "查看小程式碼")}
          </button>
          <button
            type="button"
            onClick={dismiss}
            aria-label={tr(locale, "关闭小程序横幅", "Dismiss mini program banner", "ミニプログラムのバナーを閉じる", "미니프로그램 배너 닫기", "關閉小程式橫幅")}
            title={tr(locale, "关闭", "Close", "閉じる", "닫기", "關閉")}
            className="ml-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </section>
      )}

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="dialog-safe fixed inset-0 z-[85] flex animate-fade-in items-center justify-center"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mp-promo-title"
          >
            <div className="absolute inset-0 glass-scrim" onClick={() => setOpen(false)} aria-hidden="true" />
            <div className="animate-dialog-in glass-sheet relative flex w-full max-w-[340px] flex-col items-center rounded-[22px] px-5 py-5 text-center sm:max-w-[360px]">
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={tr(locale, "关闭", "Close", "閉じる", "닫기", "關閉")}
                className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-success/12 px-2.5 py-1 text-[11px] font-bold text-success">
                <img src={WECHAT_LOGO} alt="" width={14} height={14} className="h-3.5 w-3.5" aria-hidden="true" />
                {tr(
                  locale,
                  "微信小程序",
                  "WeChat Mini Program",
                  "WeChat ミニプログラム",
                  "WeChat 미니프로그램",
                  "微信小程式",
                )}
              </span>
              <h2 id="mp-promo-title" className="mt-3 font-display text-[17px] font-extrabold tracking-tight text-foreground">
                {tr(
                  locale,
                  "扫码打开 SolHub 小程序",
                  "Scan to open the SolHub mini program",
                  "スキャンして SolHub ミニプログラムを開く",
                  "스캔해서 SolHub 미니프로그램 열기",
                  "掃碼開啟 SolHub 小程式",
                )}
              </h2>
              <img
                src={MINI_PROGRAM_CODE}
                alt={qrAlt}
                width={258}
                height={258}
                className="mt-4 h-auto w-full max-w-[258px] rounded-[16px] border border-border bg-white p-2"
              />
              <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
                {tr(
                  locale,
                  "打开微信扫一扫，或长按识别小程序码，直接打开 SolHub 小程序。",
                  "Open WeChat and scan the code — or long-press to recognize it — to launch the SolHub mini program.",
                  "WeChat の「スキャン」で読み取るか、長押しで認識すると SolHub ミニプログラムが開きます。",
                  "WeChat 스캔으로 인식하거나 길게 눌러 인식하면 SolHub 미니프로그램이 열립니다.",
                  "開啟微信掃一掃，或長按識別小程式碼，直接開啟 SolHub 小程式。",
                )}
              </p>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

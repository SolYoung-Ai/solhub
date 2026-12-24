/**
 * 发现页顶部的小程序宣传条。
 *
 * 桌面端通栏位于页面最顶部、铺到左侧导航栏后面（侧栏 z-40 压在它上面），
 * 随页面滚动走，不悬浮遮挡内容；手机端留在内容流里，位于顶栏下方。
 * 右侧小程序码可点击放大，方便直接扫码。
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, ZoomIn } from "lucide-react";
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
      <section aria-label={ariaLabel} className="home-promo border-b border-success/20 bg-success/[0.06]">
        <div className="home-promo-inner mx-auto flex w-full max-w-[740px] items-center gap-3 px-4 py-2.5 sm:gap-4 sm:py-3 lg:px-0 lg:py-2">
          <span
            className="hidden h-9 w-9 shrink-0 place-items-center rounded-[11px] border border-success/20 bg-white shadow-[0_1px_2px_rgb(0_0_0/0.04)] sm:grid"
            aria-hidden="true"
          >
            <img src={WECHAT_LOGO} alt="" width={22} height={22} className="h-[22px] w-[22px]" />
          </span>
          <div className="min-w-0 flex-1">
            {/* 徽章和标题走行内流式排版：flex-wrap 会把整句当成一个整块挤到下一行，
                英文/日文/韩文会变成「徽章一行 + 句子两行」共三行，把横幅撑破。 */}
            <p className="text-[12px] font-bold leading-5 text-foreground sm:text-[13.5px]">
              <span className="mr-1.5 inline-flex shrink-0 items-center rounded-full bg-success/15 px-2 py-0.5 align-[1px] text-[10px] font-bold leading-4 text-success">
                {tr(
                  locale,
                  "微信小程序已上线",
                  "WeChat Mini Program is live",
                  "WeChat ミニプログラム公開中",
                  "WeChat 미니프로그램 출시",
                  "微信小程式已上線",
                )}
              </span>
              {tr(
                locale,
                "你的产品不只在网页被看见，也在微信小程序里被寻找",
                "Your product isn't only seen on the web — it's also found in our WeChat mini program",
                "プロダクトはウェブだけでなく、WeChat ミニプログラムでも見つけてもらえます",
                "프로덕트는 웹뿐 아니라 WeChat 미니프로그램에서도 발견됩니다",
                "你的產品不只在網頁被看見，也在微信小程式裡被尋找",
              )}
            </p>
            <p className="mt-0.5 hidden text-[11.5px] leading-5 text-muted-foreground sm:block lg:truncate">
              {tr(
                locale,
                "SolHub 微信小程序已上线：逛独立产品、免费在线工具与开发者名录，多一个入口让好产品被发现。",
                "The SolHub WeChat mini program is live: browse indie products, free online tools and the developer directory — one more place for great products to be discovered.",
                "SolHub の WeChat ミニプログラムが公開されました。インディープロダクト、無料オンラインツール、開発者名鑑をミニプログラムからも閲覧でき、優れたプロダクトの入口がもう一つ増えます。",
                "SolHub WeChat 미니프로그램이 출시되었습니다. 인디 프로덕트, 무료 온라인 도구, 개발자 명록을 미니프로그램에서도 둘러보며 좋은 프로덕트가 발견될 또 하나의 입구를 만나보세요.",
                "SolHub 微信小程式已上線：逛獨立產品、免費線上工具與開發者名錄，多一個入口讓好產品被發現。",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
            aria-label={tr(
              locale,
              "放大查看 SolHub 微信小程序码",
              "Enlarge the SolHub WeChat mini program code",
              "SolHub WeChat ミニプログラムコードを拡大",
              "SolHub WeChat 미니프로그램 코드 확대",
              "放大查看 SolHub 微信小程式碼",
            )}
            className="group flex shrink-0 items-center gap-2.5 rounded-[12px] outline-none transition-transform hover:scale-[1.04] focus-visible:ring-2 focus-visible:ring-accent active:scale-[0.98]"
          >
            <span className="hidden text-right text-[10.5px] leading-4 text-muted-foreground sm:block">
              {tr(locale, "微信扫码", "Scan with WeChat", "WeChat でスキャン", "WeChat 스캔", "微信掃碼")}
              <br />
              {tr(locale, "点击放大", "click to enlarge", "クリックで拡大", "클릭해서 확대", "點擊放大")}
            </span>
            <span className="relative block overflow-hidden rounded-[10px] border border-border bg-white p-0.5 shadow-[0_1px_3px_rgb(0_0_0/0.06)] transition-colors group-hover:border-success/50">
              <img
                src={MINI_PROGRAM_CODE}
                alt={qrAlt}
                width={48}
                height={48}
                decoding="async"
                className="h-11 w-11 object-contain sm:h-12 sm:w-12"
              />
              <span className="pointer-events-none absolute inset-0 grid place-items-center bg-foreground/0 opacity-0 transition-opacity group-hover:bg-foreground/35 group-hover:opacity-100">
                <ZoomIn className="h-4 w-4 text-white" aria-hidden="true" />
              </span>
              <span
                className="pointer-events-none absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border border-border bg-card text-foreground/75 shadow-sm"
                aria-hidden="true"
              >
                <ZoomIn className="h-2.5 w-2.5" />
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={dismiss}
            aria-label={tr(locale, "关闭小程序横幅", "Dismiss mini program banner", "ミニプログラムのバナーを閉じる", "미니프로그램 배너 닫기", "關閉小程式橫幅")}
            title={tr(locale, "关闭", "Close", "閉じる", "닫기", "關閉")}
            className="ml-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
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

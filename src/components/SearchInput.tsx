import { forwardRef } from "react";
import { Search, X } from "lucide-react";

interface Props {
  value: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  /** sm：筛选工具栏 36px；md：页面主搜索 44px */
  size?: "sm" | "md";
  className?: string;
  id?: string;
  autoFocus?: boolean;
  clearLabel?: string;
}

/**
 * 全站统一的搜索输入框。
 * 与首页 HeroSearch、表单 .input 共用 14px 圆角 / 发丝边 / 白底口径，
 * 避免列表页是胶囊、首页是圆角矩形、表单又是另一套。
 */
const SearchInput = forwardRef<HTMLInputElement, Props>(function SearchInput(
  { value, onValueChange, placeholder, ariaLabel, size = "md", className = "", id, autoFocus, clearLabel = "Clear" },
  ref,
) {
  return (
    <div className={`search-box ${size === "sm" ? "search-box-sm" : ""} ${className}`}>
      <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <input
        ref={ref}
        id={id}
        type="text"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        autoComplete="off"
      />
      {value && (
        <button
          type="button"
          onClick={() => onValueChange("")}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label={clearLabel}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
});

export default SearchInput;

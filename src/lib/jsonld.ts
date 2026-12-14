/**
 * 把对象安全地序列化进 <script> 标签。
 *
 * 为什么不能直接用 JSON.stringify：
 * HTML 解析器在脚本内容里看到 `</script` 就立即闭合脚本块，**不管它在不在
 * 字符串里**。产品名、简介、活动标题都是用户可提交的，只要有人写
 *
 *     </script><script>alert(document.cookie)</script>
 *
 * 构建出来的每一个含该产品的页面都会执行这段脚本 —— 属于存储型 XSS。
 *
 * 转义成 \u003c 之类的形式后，HTML 里不再出现 `<`，浏览器不会提前闭合；
 * 而 `\u003c` 在 JSON 里依然是合法的 `<`，所以结构化数据本身一字不差，
 * 搜索引擎与校验工具读到的内容与原来完全一致。
 *
 * U+2028 / U+2029 在 JSON 里合法，但在旧版 JS 字符串字面量里是行终止符，
 * 一并转掉，避免嵌进内联脚本时把语句截断。
 */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

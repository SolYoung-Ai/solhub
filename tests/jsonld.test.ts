import { describe, expect, it } from "vitest";
import { jsonLd } from "@/lib/jsonld";

/* 这组用例守的是一个「不要退化」的不变量：
 * 所有嵌进 <script> 的 JSON 都必须经过 jsonLd()，不能退回裸 JSON.stringify()。
 * 一旦有人改回去，下面的用例会立刻失败。 */
describe("jsonLd", () => {
  it("转义会提前闭合脚本块的尖括号", () => {
    const out = jsonLd({ name: "</script><script>alert(1)</script>" });
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
    expect(out).not.toMatch(/<\/script/i);
  });

  it("转义后仍可被 JSON.parse 还原出原文", () => {
    const src = {
      name: 'Acme</script><script>alert("x")</script>',
      description: "a & b > c < d",
      note: "line\u2028sep\u2029para",
    };
    const back = JSON.parse(jsonLd(src)) as typeof src;
    expect(back).toEqual(src);
  });

  it("转义 & 与行分隔符，避免内联脚本被截断", () => {
    const out = jsonLd({ a: "x & y", b: "\u2028", c: "\u2029" });
    expect(out).not.toContain("&");
    expect(out).not.toContain("\u2028");
    expect(out).not.toContain("\u2029");
    expect(JSON.parse(out)).toEqual({ a: "x & y", b: "\u2028", c: "\u2029" });
  });

  it("普通内容保持原样，不做多余改动", () => {
    expect(jsonLd({ name: "Claude", n: 1, ok: true })).toBe('{"name":"Claude","n":1,"ok":true}');
  });

  it("数组与嵌套对象同样安全", () => {
    const out = jsonLd([{ t: "<img src=x onerror=alert(1)>" }]);
    expect(out).not.toContain("<");
    expect(JSON.parse(out)).toEqual([{ t: "<img src=x onerror=alert(1)>" }]);
  });
});

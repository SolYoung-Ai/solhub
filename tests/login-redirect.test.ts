import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/paths";

describe("登录回跳 safeNextPath", () => {
  it("保留合法站内路径、查询参数与锚点，并兼容语言前缀", () => {
    expect(safeNextPath("/world/?tab=products#top", "zh")).toBe("/world/?tab=products#top");
    expect(safeNextPath("/en/account/", "zh")).toBe("/account/");
    expect(safeNextPath("/en/account/", "en")).toBe("/en/account/");
    expect(safeNextPath("/ja/wallet/", "ja")).toBe("/ja/wallet/");
    expect(safeNextPath("/my-submissions/", "zh")).toBe("/my-submissions/");
  });

  it("拒绝外站跳转与浏览器 URL 归一化绕过", () => {
    for (const raw of [
      "https://evil.example/",
      "//evil.example/",
      "/\\evil.example/",
      "/\t/evil.example/",
      "/\n/evil.example/",
      "javascript:alert(1)",
      "data:text/html,hi",
      "",
      "world/",
    ]) {
      expect(safeNextPath(raw, "zh"), raw).toBe("/my-submissions/");
    }
  });

  it("支持部署在子路径 base 下的回跳", () => {
    expect(safeNextPath("/solhub/en/account/?x=1", "en", "https://solhub.work", "/solhub/"))
      .toBe("/solhub/en/account/?x=1");
    expect(safeNextPath("/solhub/world/", "zh", "https://solhub.work", "/solhub/"))
      .toBe("/solhub/world/");
  });
});

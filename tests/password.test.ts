import { describe, expect, it } from "vitest";
import { passwordProblem, passwordStrength } from "@/lib/password";

describe("passwordStrength", () => {
  it("空输入不显示等级", () => {
    const s = passwordStrength("");
    expect(s.score).toBe(0);
    expect(s.label).toBe("");
  });

  it("不足 8 位判为太短，并给出还差几位", () => {
    const s = passwordStrength("abc123", false);
    expect(s.score).toBe(0);
    expect(s.label).toBe("太短");
    expect(s.hint).toContain("2");
  });

  it("8 位单一种类判为弱", () => {
    const s = passwordStrength("abcdefgh");
    expect(s.score).toBe(1);
    expect(s.tone).toBe("warning");
  });

  it("两类字符但不够长判为中", () => {
    const s = passwordStrength("abcdef12");
    expect(s.score).toBe(2);
    expect(s.tone).toBe("warning");
  });

  it("10 位三类字符判为强", () => {
    const s = passwordStrength("Abcdef12!x");
    expect(s.score).toBe(3);
    expect(s.tone).toBe("success");
  });

  it("12 位两类字符也判为强（长度补偿种类）", () => {
    const s = passwordStrength("abcdefghij12");
    expect(s.score).toBe(3);
  });

  it("16 位以上直接判为强", () => {
    expect(passwordStrength("abcdefghijklmnop").score).toBe(3);
  });

  it("按码点计数：中文密码不会被当成长度翻倍", () => {
    /* 6 个汉字 = 6 个码点，不足 8 位；用 .length 之外的方式算才不会误判 */
    expect(passwordStrength("密码密码密码").score).toBe(0);
    expect(passwordStrength("密码密码密码密码密").score).toBe(1);
  });

  it("英文文案走同一套逻辑", () => {
    const s = passwordStrength("abc123", true);
    expect(s.label).toBe("Too short");
    expect(s.hint).toMatch(/more character/);
  });
});

describe("passwordProblem", () => {
  it("少于 8 位返回提示", () => {
    expect(passwordProblem("abc")).toContain("至少 8 位");
    expect(passwordProblem("abc", true)).toContain("at least 8");
  });

  it("刚好 8 位通过", () => {
    expect(passwordProblem("abcdefgh")).toBeNull();
  });

  it("超长密码通过", () => {
    expect(passwordProblem("a".repeat(200))).toBeNull();
  });
});

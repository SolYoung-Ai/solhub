import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTENT_SECURITY_POLICY, REFERRER_POLICY, PERMISSIONS_POLICY } from "@/lib/security";

describe("静态站安全响应头配置", () => {
  it("CSP 限制对象、框架祖先与 base，同时允许站内与 API/广告资源", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("base-uri 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("form-action 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
    /* 接口走同源 /api（Worker 路由），由 'self' 覆盖；*.solyoung.top 留给 MCP 与图标 */
    expect(CONTENT_SECURITY_POLICY).toContain("connect-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("https://*.solyoung.top");
    expect(REFERRER_POLICY).toBe("strict-origin-when-cross-origin");
    expect(PERMISSIONS_POLICY).toContain("camera=()");
  });

  it("public/_headers 提供完整响应头配置", () => {
    const headers = readFileSync(join(__dirname, "..", "public", "_headers"), "utf8");
    for (const key of [
      "X-Content-Type-Options: nosniff",
      "X-Frame-Options: DENY",
      "Referrer-Policy: strict-origin-when-cross-origin",
      "Permissions-Policy:",
      "Strict-Transport-Security: max-age=31536000; includeSubDomains",
      "Content-Security-Policy:",
    ]) {
      expect(headers).toContain(key);
    }
  });
});

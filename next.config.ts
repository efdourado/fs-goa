import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

/**
 * Baseline security headers on every response. No script-source CSP yet: the theme boot script in the root
 * layout is inline, so locking scripts down needs per-request nonces — these are the ones that can't break a page.
 */
const securityHeaders = [
  // Nobody may frame Goa (clickjacking) — the header for old browsers, frame-ancestors for the rest.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Showcase and invite links carry a token in the path — never send the path to another site.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // No AGENTS.md written by `next dev`.
  agentRules: false,
  async redirects() {
    return [
      { source: "/catalog/:itemId", destination: "/catalog", permanent: true },
      { source: "/groups/:groupId/catalog/:itemId", destination: "/groups/:groupId/catalog", permanent: true },
    ];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default withNextIntl(nextConfig);

import type { NextConfig } from "next";
import { API_CSP } from "./src/lib/csp";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  // The build's commit, inlined so the Engineering page can say what is running. Empty for local builds.
  env: { BUILD_SHA: process.env.BUILD_SHA ?? "" },
  turbopack: { root: process.cwd() },
  outputFileTracingRoot: process.cwd(),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      // A page's Content-Security-Policy carries a nonce made for each request, so src/proxy.ts sets it. The console's
      // own routes under /api answer with data, never a page: they get the fixed policy that loads and runs nothing.
      // No rule here sets a policy on a page: two policies on one answer are combined, and the nonce one must stand alone.
      { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: API_CSP }] },
    ];
  },
};

export default nextConfig;

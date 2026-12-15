import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The parent repo has its own package-lock.json; pin the workspace root to
  // this app so Next.js doesn't infer the monorepo root by mistake.
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ] }];
  },
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;

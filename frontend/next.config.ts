import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the mobile QR clear of the floating development badge.
  devIndicators: false,
  async rewrites() {
    const backend = process.env.PAYMENT_API_URL ?? "http://127.0.0.1:8000";
    return [
      {
        source: "/api/payments/:path*",
        destination: backend + "/api/payments/:path*",
      },
    ];
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

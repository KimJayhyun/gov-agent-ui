import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  async redirects() {
    return [
      { source: "/requests", destination: "/feedback", permanent: true },
      { source: "/admin/requests", destination: "/admin/feedback", permanent: true },
    ];
  },
};

export default nextConfig;

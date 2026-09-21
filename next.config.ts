import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 온프레미스 배포에서는 Node 런타임과 필요한 파일만 담은 단일 이미지를 만든다.
  output: "standalone",
  poweredByHeader: false,
  // Next 16 logs Server Function arguments in development by default. Auth
  // arguments and email-link tokens must not be copied to terminal logs.
  logging: false,
  distDir: process.env.NAPUM_TEST_DIST_DIR || '.next',
  async headers() {
    return [{ source: '/(.*)', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-DNS-Prefetch-Control', value: 'off' },
      { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
      { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
      { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
      { key: 'Origin-Agent-Cluster', value: '?1' },
      {
        key: 'Permissions-Policy',
        value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), accelerometer=(), gyroscope=(), magnetometer=()',
      },
      ...(process.env.NODE_ENV === 'production' ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
    ] }];
  },
  experimental: {
    serverActions: {
      // 원문/첨부는 기기에만 저장한다. 서버는 작은 메타데이터만 받는다.
      bodySizeLimit: "256kb",
    },
  },
};

export default nextConfig;

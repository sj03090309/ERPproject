import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // verifyAndShareData 가 복호화된 원본을 일시 전달받는다(기본 1MB 로는 부족).
      // 이보다 큰 증빙은 서명 URL 기반 직접 전송 경로가 필요하다.
      bodySizeLimit: "12mb",
    },
  },
};

export default nextConfig;

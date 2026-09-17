import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "매출채권 증빙 플랫폼",
  description:
    "제조업 협력사를 위한 ERP. 납품 기록을 거래 상대방이 확인한 증빙으로 만들어 금융기관 심사에 쓸 수 있게 한다.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}

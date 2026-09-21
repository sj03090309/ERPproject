import type { Metadata } from "next";
import { connection } from 'next/server';
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "매출채권 증빙",
    template: "%s | 매출채권 증빙",
  },
  description:
    "설치 없이 사용하는 제조업 협력사 ERP. 상세자료는 기업 기기에 암호화하고 확인된 납품 기록만 금융 심사 증빙으로 연결한다.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  return (
    <html lang="ko" className="h-full">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}

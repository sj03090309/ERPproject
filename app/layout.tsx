import type { Metadata } from "next";
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { ThemeProvider } from '@/components/theme-provider';
import { parseThemePreference, THEME_COOKIE } from '@/lib/theme';
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "매출채권 증빙",
    template: "%s | 매출채권 증빙",
  },
  description:
    "기업은 거래와 원본을 안전하게 관리하고, 금융기관은 동의된 최소정보만 검토하는 무설치 매출채권 증빙 서비스.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [, cookieStore] = await Promise.all([connection(), cookies()]);
  const theme = parseThemePreference(cookieStore.get(THEME_COOKIE)?.value);
  return (
    <html
      lang="ko"
      className="h-full"
      data-theme={theme === 'system' ? undefined : theme}
      data-theme-preference={theme}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        <ThemeProvider initialPreference={theme}>{children}</ThemeProvider>
      </body>
    </html>
  );
}

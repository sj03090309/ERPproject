import type { Metadata, Viewport } from "next";
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { ThemeProvider } from '@/components/theme-provider';
import { VisitBeacon } from '@/components/visit-beacon';
import { BRAND } from '@/lib/brand';
import { parseThemePreference, THEME_COOKIE } from '@/lib/theme';
import "./globals.css";

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Let Android resize the layout for its keyboard. Keep pinch zoom enabled.
  interactiveWidget: 'resizes-content',
};

export const metadata: Metadata = {
  applicationName: BRAND.name,
  title: {
    default: `${BRAND.name} | ${BRAND.description}`,
    template: `%s | ${BRAND.name}`,
  },
  description:
    "모아크에서 입출고와 거래 확인, 원본 관리부터 제출 증빙까지 우리 회사의 업무를 한 흐름으로 이어갑니다.",
  icons: {
    icon: { url: '/icon.svg', type: 'image/svg+xml', sizes: 'any' },
    apple: { url: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
  },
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
        <VisitBeacon />
      </body>
    </html>
  );
}

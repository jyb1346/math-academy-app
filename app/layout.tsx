import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import KakaoInAppHandler from "@/components/KakaoInAppHandler";
import TestServerBanner from "@/components/TestServerBanner";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://math-academy-app-kappa.vercel.app"),
  title: "품수학",
  description: "품수학 학원 학습 관리 및 알림",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "품수학",
  },
  openGraph: {
    title: "품수학 학원 전용 앱",
    description: "숙제 공지 및 1:1 질의응답 실시간 알림 서비스",
    url: "https://math-academy-app-kappa.vercel.app",
    siteName: "품수학",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "품수학 학원 로고",
      },
    ],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "품수학 학원 전용 앱",
    description: "숙제 공지 및 1:1 질의응답 실시간 알림 서비스",
    images: ["/og-image.png"],
  },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <meta property="og:image" content="https://math-academy-app-kappa.vercel.app/og-image.png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
      </head>
      <body className="min-h-full flex flex-col">
        <noscript>
          <div
            style={{
              backgroundColor: "#dc2626",
              color: "#ffffff",
              padding: "14px 16px",
              textAlign: "center",
              fontSize: "13px",
              fontWeight: 800,
              lineHeight: 1.5,
            }}
          >
            ⚠️ JavaScript가 꺼져 있어 로그인 및 버튼이 작동하지 않습니다.
            <br />
            아이폰: [설정 → Safari → 고급 → JavaScript]를 켠 뒤 앱을 다시 열어주세요.
          </div>
        </noscript>
        <TestServerBanner />
        <KakaoInAppHandler />
        {children}
      </body>
    </html>
  );
}

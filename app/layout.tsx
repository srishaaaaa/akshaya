import type { Metadata, Viewport } from "next";
import "./fonts/fonts.css";
import "./globals.css";
import PWAHandler from "./components/PWAHandler";
import ShopProfileSync from "./components/ShopProfileSync";
import { ToastHost } from "@/lib/toast";

export const viewport: Viewport = {
  themeColor: "#002A9A",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: "Akshaya Products - POS",
  description: "Akshaya Products Billing, Inventory & Store Management",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Akshaya Products",
  },
  icons: {
    icon: "/icon.png",
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className="h-full antialiased"
    >
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="Akshaya Products" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      <body className="min-h-full flex flex-col bg-white text-[#111111]">
        <div id="print-root" />
        {children}
        <PWAHandler />
        <ShopProfileSync />
        <ToastHost />
      </body>
    </html>
  );
}

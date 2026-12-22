import type { Metadata, Viewport } from "next";
import { Playfair_Display, Poppins } from "next/font/google";
import "./globals.css";
import PWAHandler from "./components/PWAHandler";
import ShopProfileSync from "./components/ShopProfileSync";
import { ToastHost } from "@/lib/toast";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800", "900"],
  display: "swap",
});

// Elegant display serif for titles (elegant look); used through Tailwind's font-serif.
const playfair = Playfair_Display({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  display: "swap",
});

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
      className={`${poppins.variable} ${playfair.variable} h-full antialiased`}
    >
      <head>
        <link rel="manifest" href="/manifest.json" />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var c=localStorage.getItem('shop-card-color');if(c&&/^#[0-9a-f]{6}$/i.test(c)){var v=parseInt(c.slice(1,3),16)+' '+parseInt(c.slice(3,5),16)+' '+parseInt(c.slice(5,7),16);var s=document.documentElement.style;s.setProperty('--shop-card-rgb',v);s.setProperty('--shop-deep-rgb',v)}}catch(e){}`,
          }}
        />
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

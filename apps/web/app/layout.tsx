import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { getMetaSafe } from "@/lib/api";
import { Providers } from "@/components/Providers";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

function siteUrl(): URL {
  const raw = process.env.AUTH_URL || "http://localhost:3000";
  try {
    return new URL(raw);
  } catch {
    return new URL("http://localhost:3000");
  }
}

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: {
    default: "AyurvedaAdvisor.com - Ayurvedic Clinics & Health Centers",
    template: "%s | AyurvedaAdvisor.com",
  },
  description:
    "Discover, review and book authentic Ayurvedic clinics, panchakarma centers and wellness retreats around the world.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const meta = await getMetaSafe();
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col font-sans">
        <Providers meta={meta}>
          <Header />
          <main className="flex-1">{children}</main>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}

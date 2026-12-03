import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { Nav } from "@/components/nav";
import { DemoBanner } from "@/components/shell/demo-banner";
import { THEME_INIT_SCRIPT } from "@/components/shell/theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Absolute base for the Open Graph image URL: the production domain on Vercel, localhost otherwise.
const productionHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;

export const metadata: Metadata = {
  metadataBase: new URL(productionHost ? `https://${productionHost}` : "http://localhost:3000"),
  title: "PR Review Copilot",
  description: "Claude Agent SDK pull request reviewer with a custom MCP server and evals.",
  robots:
    process.env.PUBLIC_DEMO === "1"
      ? { index: true, follow: true }
      : { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the theme script may set data-theme before React hydrates.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-bg text-fg md:grid md:grid-cols-[208px_minmax(0,1fr)]">
        <a
          href="#content"
          className="sr-only rounded-control bg-accent px-3 py-2 text-on-accent focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
        >
          Skip to content
        </a>
        {/* Full-height column behind the sticky sidebar, so its surface and hairline reach the page end. */}
        <div className="md:border-r md:border-line md:bg-surface">
          <Nav />
        </div>
        <div id="content" tabIndex={-1} className="flex min-w-0 flex-col outline-none">
          <Suspense fallback={null}>
            <DemoBanner />
          </Suspense>
          {children}
        </div>
      </body>
    </html>
  );
}

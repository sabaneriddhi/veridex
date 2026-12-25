import type { Metadata } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { AskVeridex } from "@/components/ask-veridex";
import { SiteNav } from "@/components/site-nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Veridex",
  description: "Turns messy property data into records people can trust.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <SiteNav />
        {/* The map uses more of a wide screen than text can. */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 has-data-wide:max-w-[100rem] sm:px-8 sm:py-14 sm:has-data-wide:py-8">{children}</main>
        <footer className="border-t border-line">
          <p className="mx-auto max-w-[100rem] px-4 pt-6 pb-24 text-sm text-muted sm:px-8">Veridex. Property records people can trust.</p>
        </footer>
        <AskVeridex />
      </body>
    </html>
  );
}

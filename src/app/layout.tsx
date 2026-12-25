import type { Metadata } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import Link from "next/link";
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
        <header className="border-b border-line">
          <nav aria-label="Main" className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-1.5 sm:px-6">
            <Link href="/" className="inline-flex min-h-11 items-center font-semibold tracking-tight">Veridex</Link>
            <span className="flex gap-5">
              <Link href="/map" className="inline-flex min-h-11 min-w-11 items-center justify-center text-sm font-medium underline decoration-line underline-offset-4 hover:decoration-current">Map</Link>
              <Link href="/quality" className="inline-flex min-h-11 items-center text-sm font-medium underline decoration-line underline-offset-4 hover:decoration-current">Data quality</Link>
            </span>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">{children}</main>
      </body>
    </html>
  );
}

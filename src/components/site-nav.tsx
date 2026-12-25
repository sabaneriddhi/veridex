"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const PAGES = [
  { href: "/", label: "Check a file" },
  { href: "/map", label: "Map" },
  { href: "/quality", label: "Data quality" },
];

export function SiteNav() {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-panel">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-[100rem] items-center justify-between gap-3 px-4 sm:px-8">
        <Link href="/" className="inline-flex min-h-11 min-w-11 items-center gap-2.5 text-lg font-semibold tracking-tight">
          <svg aria-hidden viewBox="0 0 32 32" className="size-8 shrink-0">
            <rect width="32" height="32" rx="7" className="fill-accent" />
            <path d="M8.5 10.5L16 22.5l7.5-12" fill="none" className="stroke-gold" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="max-[24rem]:sr-only">Veridex</span>
        </Link>
        <div className="flex h-full gap-4 sm:gap-8">
          {PAGES.map(({ href, label }) => (
            <Link
              key={href} href={href} aria-current={path === href ? "page" : undefined}
              className="inline-flex h-full min-w-11 items-center justify-center border-y-2 border-transparent text-sm font-medium whitespace-nowrap text-muted transition-colors hover:text-foreground aria-[current]:border-b-gold aria-[current]:text-foreground"
            >
              {label}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  );
}

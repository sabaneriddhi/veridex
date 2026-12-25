import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found | Veridex" };

export default function NotFound() {
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-3 leading-relaxed text-muted">Nothing is saved at this address. If someone sent you a link, check that all of it was copied.</p>
      <Link href="/" className="mt-5 inline-flex min-h-11 items-center rounded-md bg-accent px-5 py-2.5 font-medium text-on-accent">Check a property file</Link>
    </div>
  );
}

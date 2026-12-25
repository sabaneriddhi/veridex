"use client";

import { useRouter } from "next/navigation";
import { AccessPanel, useAccess } from "./access";

/** The server decides whether private details are sent, so the page is loaded again after a change. */
export function QualityAccess({ purpose = "see file names and open them" }: { purpose?: string }) {
  const router = useRouter();
  const [access, setAccess] = useAccess();
  return (
    <div className="card mt-6 max-w-2xl px-5 py-5">
      <AccessPanel access={access} purpose={purpose} onChange={(next) => { setAccess(next); router.refresh(); }} />
    </div>
  );
}

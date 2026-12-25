"use client";

import { useRouter } from "next/navigation";
import { AccessPanel, useAccess } from "./access";

/** The server decides whether private details are sent, so the page is loaded again after a change. */
export function QualityAccess({ purpose = "see file names and open them" }: { purpose?: string }) {
  const router = useRouter();
  const [access, setAccess] = useAccess();
  return (
    <div className="mt-6 max-w-2xl rounded-lg border border-line bg-panel px-4 py-4">
      <AccessPanel access={access} purpose={purpose} onChange={(next) => { setAccess(next); router.refresh(); }} />
    </div>
  );
}

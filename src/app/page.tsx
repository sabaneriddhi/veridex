import { ImportWorkspace } from "@/components/import-workspace";

export default function Home() {
  return (
    <>
      <header className="border-b border-line">
        <p className="mx-auto max-w-5xl px-4 py-4 font-semibold tracking-tight sm:px-6">Veridex</p>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
        <ImportWorkspace />
      </main>
    </>
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-5 px-6 py-16">
      <p className="text-sm font-medium text-muted">Veridex</p>
      <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
        Property data you can trust, with a reason for every change.
      </h1>
      <p className="text-lg leading-relaxed text-muted">
        Veridex takes in messy property records, fixes what it can prove, and
        sends the rest to a person to decide.
      </p>
      <p className="border-t border-line pt-5 text-sm text-muted">
        In development. File import is not available yet.
      </p>
    </main>
  );
}

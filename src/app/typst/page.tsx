import { TypstSpike } from "@/app/_spike/TypstSpike";

// Temporary page to check the Typst input by hand. Remove it when the lesson
// player uses MathInput.
export default function Page() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Typst input</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Try the Typst answer input. Pick a sample or type your own.
        </p>
      </header>
      <TypstSpike />
    </main>
  );
}

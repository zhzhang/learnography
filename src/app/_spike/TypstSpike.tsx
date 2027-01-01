"use client";

import { useState } from "react";
import { SAMPLES } from "@/app/_spike/samples";
import { MathInput } from "@/components/MathInput";
import type { MathInputMode } from "@/lib/typst-source";

export function TypstSpike() {
  const [mode, setMode] = useState<MathInputMode>("formula");
  const [drafts, setDrafts] = useState({ formula: "", proof: "" });
  const [submitted, setSubmitted] = useState<string | null>(null);

  function setDraft(target: MathInputMode, value: string) {
    setDrafts((current) => ({ ...current, [target]: value }));
  }

  return (
    <>
      <div role="group" aria-label="Samples" className="flex flex-wrap gap-2">
        {SAMPLES.map((sample) => (
          <button
            key={sample.label}
            type="button"
            className="rounded-full border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
            onClick={() => {
              setMode(sample.mode);
              setDraft(sample.mode, sample.value);
            }}
          >
            {sample.label}
          </button>
        ))}
      </div>

      <MathInput
        mode={mode}
        value={drafts[mode]}
        onModeChange={setMode}
        onChange={(value) => setDraft(mode, value)}
        onSubmit={setSubmitted}
      />

      {submitted !== null ? (
        <section aria-label="Submitted source" className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">Submitted Typst source</h2>
          <pre className="whitespace-pre-wrap rounded-lg bg-zinc-100 p-3 text-xs dark:bg-zinc-900">
            {submitted}
          </pre>
        </section>
      ) : null}
    </>
  );
}

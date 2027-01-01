"use client";

import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { RichText } from "@/components/RichText";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { type SeedState, submitSeed } from "@/server/actions/seed";

const EMPTY: SeedState = { seed: "", candidates: [], error: null };

/** `quiet` leaves the strong button to another action on the page. */
export function SeedForm({ quiet = false }: { quiet?: boolean }) {
  // Next.js keeps this page alive while it is hidden. A new key clears a
  // finished form, so that the next visit starts empty.
  const { bfcacheId } = useRouter();
  return <Form key={bfcacheId} quiet={quiet} />;
}

function Form({ quiet }: { quiet: boolean }) {
  const [state, action, pending] = useActionState(submitSeed, EMPTY);

  return (
    <form action={action} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <label htmlFor="seed" className="text-sm font-medium">
          Concept
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="seed"
            name="seed"
            defaultValue={state.seed}
            maxLength={200}
            autoComplete="off"
            placeholder="Hilbert space"
            aria-describedby={state.error ? "seed-error" : undefined}
            className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 dark:border-zinc-700 dark:bg-zinc-950"
          />
          <button
            type="submit"
            disabled={pending}
            className={`shrink-0 ${quiet ? SECONDARY_BUTTON : PRIMARY_BUTTON}`}
          >
            Add concept
          </button>
        </div>
      </div>

      <p role="status" className="text-sm empty:hidden">
        {pending
          ? "Finding the concept and its prerequisites. This can take a minute."
          : null}
      </p>
      {state.error && !pending ? (
        <p
          id="seed-error"
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200"
        >
          {state.error}
        </p>
      ) : null}

      {state.candidates.length > 0 ? (
        <fieldset disabled={pending} className="flex flex-col gap-3">
          <legend className="mb-3 font-medium">
            “{state.seed}” has several meanings. Which one do you mean?
          </legend>
          {state.candidates.map((candidate, i) => (
            <button
              key={candidate.title}
              type="submit"
              name="choice"
              value={i}
              className="flex flex-col gap-1 rounded-xl border border-zinc-300 p-4 text-left hover:border-zinc-500 hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <span className="font-semibold">{candidate.title}</span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {candidate.domain}
              </span>
              <span className="text-sm text-zinc-600 dark:text-zinc-400">
                <RichText>{candidate.summary}</RichText>
              </span>
            </button>
          ))}
        </fieldset>
      ) : null}
    </form>
  );
}

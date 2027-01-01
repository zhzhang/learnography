"use client";

import { useActionState } from "react";
import { ERROR_BOX, SECONDARY_BUTTON } from "@/components/ui";
import { leaveSideQuest } from "@/server/actions/stuck";

export function LeaveSideQuest({ detourId }: { detourId: string }) {
  const [error, action, pending] = useActionState(leaveSideQuest, null);
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <input type="hidden" name="detourId" value={detourId} />
      <button type="submit" disabled={pending} className={SECONDARY_BUTTON}>
        I already know this
      </button>
      {error && !pending ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}
    </form>
  );
}

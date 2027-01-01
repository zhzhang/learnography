"use client";

import { useActionState } from "react";
import { ERROR_BOX, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { beginReview } from "@/server/actions/reviews";

export function StartReviewButton({
  label,
  primary = false,
}: {
  label: string;
  primary?: boolean;
}) {
  const [error, action, pending] = useActionState(beginReview, null);
  return (
    <form action={action} className="flex flex-col items-start gap-3">
      <button
        type="submit"
        disabled={pending}
        className={primary ? PRIMARY_BUTTON : SECONDARY_BUTTON}
      >
        {label}
      </button>
      {error && !pending ? (
        <p role="alert" className={ERROR_BOX}>
          {error}
        </p>
      ) : null}
    </form>
  );
}

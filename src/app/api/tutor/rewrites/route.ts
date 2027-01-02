import { z } from "zod";
import { getDb } from "@/db/client";
import { readTutorRewriteWork } from "@/db/queries/lessons";

const idsSchema = z.array(z.uuid()).max(50);

/** The tutor FAB polls this while lessons from a refactor are rewritten. */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("ids");
  const parsed = raw
    ? idsSchema.safeParse(raw.split(",").filter(Boolean))
    : { success: true as const, data: [] as string[] };
  if (!parsed.success) {
    return Response.json({ error: "Those lesson ids are not valid." }, { status: 400 });
  }
  return Response.json(
    await readTutorRewriteWork(getDb(), new Date(), parsed.data),
  );
}

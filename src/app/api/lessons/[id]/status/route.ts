import { z } from "zod";
import { getDb } from "@/db/client";
import { refreshLessonStatus } from "@/db/queries/lessons";

/** The lesson player polls this while a lesson is generated. */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/lessons/[id]/status">,
) {
  const id = z.uuid().safeParse((await params).id);
  const status = id.success
    ? await refreshLessonStatus(getDb(), id.data, new Date())
    : null;
  return status
    ? Response.json({ status })
    : Response.json({ error: "This lesson does not exist." }, { status: 404 });
}

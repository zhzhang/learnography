import type { runTask } from "@/llm/run";
import type { TaskInput, TaskName, TaskOutput } from "@/llm/tasks";

type Call = { [N in TaskName]: { task: N; input: TaskInput<N> } }[TaskName];
type Reply<N extends TaskName> = TaskOutput<N> | Error;

/** A `runTask` that returns or throws the next scripted reply of each task. */
export function script(replies: { [N in TaskName]?: Reply<N>[] }) {
  const calls: Call[] = [];
  const run = (async (task: TaskName, input: never) => {
    calls.push({ task, input } as Call);
    const reply = replies[task]?.shift();
    if (!reply) {
      throw new Error(`Unexpected call to ${task}.`);
    }
    if (reply instanceof Error) {
      throw reply;
    }
    return reply;
  }) as unknown as typeof runTask;
  const inputs = <N extends TaskName>(task: N) =>
    calls
      .filter((call) => call.task === task)
      .map(({ input }) => input as TaskInput<N>);
  return { run, calls, inputs };
}

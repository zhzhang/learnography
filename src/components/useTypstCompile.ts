import { useEffect, useState } from "react";
import { compileTypst } from "@/lib/typst-compiler";

const DEBOUNCE_MS = 200;

export type TypstCompileState = {
  status: "empty" | "compiling" | "ready" | "error";
  /** The last good SVG. It stays set while newer source is failing. */
  svg: string | null;
  error: string | null;
};

const EMPTY: TypstCompileState = { status: "empty", svg: null, error: null };

export function useTypstCompile(source: string | null): TypstCompileState {
  const [compiled, setCompiled] = useState<{
    source: string | null;
    svg: string | null;
    error: string | null;
  }>({ source: null, svg: null, error: null });

  useEffect(() => {
    if (source === null) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const result = await compileTypst(source, controller.signal);
      if (!result || controller.signal.aborted) {
        return;
      }
      setCompiled((previous) =>
        result.ok
          ? { source, svg: result.svg, error: null }
          : { source, svg: previous.svg, error: result.error },
      );
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source]);

  if (source === null) {
    return EMPTY;
  }
  const { svg, error } = compiled;
  if (compiled.source !== source) {
    return { status: "compiling", svg, error };
  }
  return { status: error === null ? "ready" : "error", svg, error };
}

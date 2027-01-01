import type { TypstCompiler, TypstRenderer } from "@myriaddreamin/typst.ts";
import { PREAMBLE_LINES } from "@/lib/typst-source";

export type TypstCompileResult =
  | { ok: true; svg: string }
  | { ok: false; error: string };

type Engines = { compiler: TypstCompiler; renderer: TypstRenderer };
type Diagnostic = { severity: string; range: string; message: string };

const MAIN_FILE = "/main.typ";

let engines: Promise<Engines> | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** typst.ts does not check the status, so a CDN error would load as a font. */
const fetchFont = (async (input, init) => {
  const response = await fetch(input, init);
  if (!response.ok) {
    throw new Error(`Font request failed: ${response.status} ${response.url}`);
  }
  return response;
}) as typeof fetch;

async function loadEngines(): Promise<Engines> {
  const { createTypstCompiler, createTypstRenderer, loadFonts } = await import(
    "@myriaddreamin/typst.ts"
  );
  const compiler = createTypstCompiler();
  const renderer = createTypstRenderer();
  await Promise.all([
    compiler.init({
      getModule: () => "/typst/typst_ts_web_compiler_bg.wasm",
      // typst.ts 0.7.0 drops its default fonts unless beforeBuild is set.
      beforeBuild: [loadFonts([], { assets: ["text"], fetcher: fetchFont })],
    }),
    renderer.init({ getModule: () => "/typst/typst_ts_renderer_bg.wasm" }),
  ]);
  return { compiler, renderer };
}

function getEngines(): Promise<Engines> {
  engines ??= loadEngines().catch((error) => {
    engines = null;
    throw error;
  });
  return engines;
}

/** `range` starts with a zero-based "line:column" in the previewed source. */
export function formatDiagnostic({ range, message }: Diagnostic): string {
  const line = Number.parseInt(range, 10) - PREAMBLE_LINES + 1;
  return line >= 1 ? `Line ${line}: ${message}` : message;
}

async function compile(source: string): Promise<TypstCompileResult> {
  let loaded: Engines;
  try {
    loaded = await getEngines();
  } catch (error) {
    console.error(error);
    return {
      ok: false,
      error:
        "The Typst compiler could not be loaded. Check your connection, then edit your answer to try again.",
    };
  }

  const { compiler, renderer } = loaded;
  try {
    compiler.addSource(MAIN_FILE, source);
    const { result, diagnostics } = await compiler.compile({
      mainFilePath: MAIN_FILE,
      diagnostics: "full",
    });
    if (!result) {
      const messages = (diagnostics ?? []).map(formatDiagnostic);
      return {
        ok: false,
        error: messages.join("\n") || "Typst could not compile this.",
      };
    }
    const svg = await renderer.runWithSession(async (renderSession) => {
      renderer.manipulateData({ renderSession, action: "reset", data: result });
      // The default output embeds an unescaped script, which is invalid XML, so
      // the SVG would not load as an image.
      return renderer.renderSvg({
        renderSession,
        data_selection: { body: true, defs: true, css: true, js: false },
      });
    });
    return { ok: true, svg };
  } catch (error) {
    console.error(error);
    return { ok: false, error: "Typst could not compile this." };
  }
}

/**
 * Compiles one source at a time. Returns null if `signal` aborts before this
 * source reaches the front of the queue.
 */
export function compileTypst(
  source: string,
  signal: AbortSignal,
): Promise<TypstCompileResult | null> {
  const run = queue.then(() => (signal.aborted ? null : compile(source)));
  queue = run;
  return run;
}

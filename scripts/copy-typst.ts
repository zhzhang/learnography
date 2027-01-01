import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const destination = join(root, "public", "typst");

const files = [
  "typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm",
  "typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm",
];

mkdirSync(destination, { recursive: true });

for (const file of files) {
  const name = file.slice(file.lastIndexOf("/") + 1);
  copyFileSync(
    join(root, "node_modules", "@myriaddreamin", file),
    join(destination, name),
  );
}

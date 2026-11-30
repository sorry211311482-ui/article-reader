import { cp, mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const manifest = require.resolve("pdfjs-dist/package.json");
const { version } = JSON.parse(await readFile(manifest, "utf8"));
const source = dirname(manifest);
const destination = join(fileURLToPath(new URL("../public/pdfjs/", import.meta.url)), version);

await mkdir(destination, { recursive: true });
await Promise.all(
  ["wasm", "cmaps", "standard_fonts", "iccs", "LICENSE"].map(entry =>
    cp(join(source, entry), join(destination, entry), { recursive: true }),
  ),
);

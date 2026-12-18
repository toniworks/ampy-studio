// Compiles every Faust file in dsp/ to WebAssembly and copies the runtime into public/dsp/<name>/.
// The browser loads public/dsp/<name>/create-node.js at runtime, so the DSP needs no bundler step.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";

const faust2wasm = "node_modules/@grame/faustwasm/scripts/faust2wasm.js";
const keep = ["create-node.js", "dsp-module.wasm", "dsp-meta.json", "faustwasm"];

rmSync("public/dsp", { recursive: true, force: true });
for (const file of readdirSync("dsp").filter((f) => f.endsWith(".dsp"))) {
  const name = basename(file, ".dsp");
  const tmp = mkdtempSync(join(tmpdir(), `faust-${name}-`));
  execFileSync("node", [faust2wasm, join("dsp", file), tmp], { stdio: "inherit" });
  const out = join("public/dsp", name);
  mkdirSync(out, { recursive: true });
  for (const k of keep) cpSync(join(tmp, k), join(out, k), { recursive: true });
  rmSync(tmp, { recursive: true, force: true });
  console.log(`DSP ${name} -> ${out}`);
}

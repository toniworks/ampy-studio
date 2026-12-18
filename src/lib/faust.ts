// Loads a precompiled Faust DSP from public/dsp/<name>/ (see scripts/build-dsp.mjs).
export interface FaustNodeLike extends AudioNode {
  setParamValue(path: string, value: number): void;
  getParams(): string[];
}

export interface FaustResult {
  node: FaustNodeLike;
  backend: "AudioWorklet" | "ScriptProcessor";
}

const loaders = new Map<string, Promise<any>>();

function loader(name: string) {
  if (!loaders.has(name)) {
    const url = new URL(`dsp/${name}/create-node.js`, document.baseURI).href;
    loaders.set(name, import(/* @vite-ignore */ url));
  }
  return loaders.get(name)!;
}

export async function createFaust(ctx: BaseAudioContext, name: string): Promise<FaustResult> {
  const mod = await loader(name);
  const { faustNode } = await mod.createFaustNode(ctx, name, 0, false, 512);
  if (!faustNode) throw new Error(`Faust-DSP "${name}" konnte nicht erstellt werden`);
  const backend = typeof AudioWorkletNode !== "undefined" && faustNode instanceof AudioWorkletNode ? "AudioWorklet" : "ScriptProcessor";
  return { node: faustNode as FaustNodeLike, backend };
}

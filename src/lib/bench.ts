import { createFaust } from "./faust";

export interface BenchResult {
  seconds: number;
  chains: number;
  ms: number;
  realtimeFactor: number;
  backend: string;
}

/**
 * Renders `seconds` of stereo noise through `chains` effect chains in series, offline.
 * realtimeFactor 100 means the device processes 100 s of audio per second.
 */
export async function benchFx(chains = 4, seconds = 20): Promise<BenchResult> {
  const sr = 48000;
  const ctx = new OfflineAudioContext(2, sr * seconds, sr);
  const buf = ctx.createBuffer(2, sr * seconds, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const env = 0.5 + 0.5 * Math.sin((2 * Math.PI * i) / (sr * 1.7));
      d[i] = (Math.random() * 2 - 1) * 0.4 * env;
    }
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  let prev: AudioNode = src;
  let backend = "";
  for (let i = 0; i < chains; i++) {
    const r = await createFaust(ctx, "voice");
    backend = r.backend;
    prev.connect(r.node);
    prev = r.node;
  }
  prev.connect(ctx.destination);
  src.start();
  const t0 = performance.now();
  await ctx.startRendering();
  const ms = performance.now() - t0;
  return { seconds, chains, ms, realtimeFactor: (seconds * 1000) / ms, backend };
}

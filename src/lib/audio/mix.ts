// Timeline mixing, shared by playback and export (runs in the storage worker).
import type { Timeline } from "../project/types";

export const FADE_MS = 4;

export type ReadSource = (source: string, srcFrame: number, out: Float32Array) => void;

const db2lin = (db: number) => Math.pow(10, db / 20);

/**
 * Mixes frames [from, from + L.length) of the timeline into L and R (which are overwritten).
 * Every track is centred (same signal on both channels). Clip edges get short fades so cuts never click.
 */
export function mixBlock(t: Timeline, sampleRate: number, from: number, L: Float32Array, R: Float32Array, read: ReadSource, tmp: Float32Array) {
  const frames = L.length;
  L.fill(0);
  const fade = Math.max(1, Math.round((FADE_MS / 1000) * sampleRate));
  const to = from + frames;
  for (const tr of t.tracks) {
    if (tr.muted) continue;
    const g = db2lin(tr.gainDb);
    for (const c of tr.clips) {
      const cEnd = c.start + c.length;
      if (c.length <= 0 || cEnd <= from || c.start >= to) continue;
      const a = Math.max(from, c.start);
      const b = Math.min(to, cEnd);
      const n = b - a;
      const buf = tmp.subarray(0, n);
      read(c.source, c.srcStart + (a - c.start), buf);
      for (let i = 0; i < n; i++) {
        const posIn = a + i - c.start;
        const posOut = cEnd - (a + i);
        let env = g;
        if (posIn < fade) env *= posIn / fade;
        if (posOut < fade) env *= posOut / fade;
        L[a - from + i] += buf[i] * env;
      }
    }
  }
  R.set(L);
}

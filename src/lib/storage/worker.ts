/// <reference lib="webworker" />
// Storage worker: owns every file in the Origin Private File System.
// Recording PCM arrives straight from the tap worklet over a MessagePort, playback blocks go straight
// to the player worklet, so the UI thread never touches audio data.
import { finishTake, recordingSources, timelineLength } from "../project/edit";
import type { Project, ProjectSummary, Timeline } from "../project/types";
import { mixBlock } from "../audio/mix";
import { PEAK_BLOCK, type OpName, type Ops, type RecSource, type WorkerEvent } from "./protocol";

type SyncHandle = {
  read(buf: ArrayBufferView, opts?: { at: number }): number;
  write(buf: ArrayBufferView, opts?: { at: number }): number;
  getSize(): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
};

const enc = new TextEncoder();
const dec = new TextDecoder();
const emit = (e: WorkerEvent, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage({ event: e }, transfer);

// ---------- file helpers ----------

async function dirOf(path: string[], create = true): Promise<FileSystemDirectoryHandle> {
  let dir = await navigator.storage.getDirectory();
  for (const p of path) dir = await dir.getDirectoryHandle(p, { create });
  return dir;
}

const handles = new Map<string, SyncHandle>();

async function open(path: string, create = true): Promise<SyncHandle> {
  const cached = handles.get(path);
  if (cached) return cached;
  const parts = path.split("/");
  const name = parts.pop()!;
  const dir = await dirOf(parts, create);
  const fh = await dir.getFileHandle(name, { create });
  const h = (await (fh as any).createSyncAccessHandle()) as SyncHandle;
  handles.set(path, h);
  return h;
}

function close(prefix: string) {
  for (const [p, h] of handles) {
    if (p === prefix || p.startsWith(prefix + "/")) {
      try { h.flush(); h.close(); } catch { /* already closed */ }
      handles.delete(p);
    }
  }
}

async function writeText(path: string, text: string) {
  const h = await open(path);
  const bytes = enc.encode(text);
  h.truncate(0);
  h.write(bytes, { at: 0 });
  h.flush();
}

async function readText(path: string): Promise<string | null> {
  try {
    const h = await open(path, false);
    const buf = new Uint8Array(h.getSize());
    h.read(buf, { at: 0 });
    return dec.decode(buf);
  } catch {
    return null;
  }
}

const pDir = (id: string) => `projects/${id}`;
const pcmPath = (pid: string, src: string) => `${pDir(pid)}/audio/${src}.f32`;
const peakPath = (pid: string, src: string) => `${pDir(pid)}/audio/${src}.pk`;

// ---------- peaks ----------

class PeakBuilder {
  private min = 1;
  private max = -1;
  private n = 0;
  out: number[] = [];
  push(data: Float32Array) {
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (v < this.min) this.min = v;
      if (v > this.max) this.max = v;
      if (++this.n === PEAK_BLOCK) this.emitBlock();
    }
  }
  private emitBlock() {
    const q = (v: number) => Math.max(-127, Math.min(127, Math.round(v * 127)));
    this.out.push(q(this.min), q(this.max));
    this.min = 1;
    this.max = -1;
    this.n = 0;
  }
  finish() {
    if (this.n > 0) this.emitBlock();
  }
  take(): Int8Array {
    const a = Int8Array.from(this.out);
    this.out = [];
    return a;
  }
}

async function rebuildPeaks(pid: string, src: string, frames: number) {
  const pcm = await open(pcmPath(pid, src));
  const pk = await open(peakPath(pid, src));
  const blocks = Math.ceil(frames / PEAK_BLOCK);
  if (pk.getSize() >= blocks * 2) return;
  const b = new PeakBuilder();
  const chunk = new Float32Array(PEAK_BLOCK * 512);
  for (let f = 0; f < frames; f += chunk.length) {
    const n = Math.min(chunk.length, frames - f);
    const view = chunk.subarray(0, n);
    pcm.read(new Uint8Array(view.buffer, 0, n * 4), { at: f * 4 });
    b.push(view);
  }
  b.finish();
  const peaks = b.take();
  pk.truncate(0);
  pk.write(peaks, { at: 0 });
  pk.flush();
}

// ---------- projects ----------

async function loadProject(id: string): Promise<{ project: Project; recovered: boolean }> {
  const text = (await readText(`${pDir(id)}/project.json`)) ?? (await readText(`${pDir(id)}/project.bak.json`));
  if (!text) throw new Error("Projekt nicht gefunden");
  let project: Project;
  try {
    project = JSON.parse(text);
  } catch {
    const bak = await readText(`${pDir(id)}/project.bak.json`);
    if (!bak) throw new Error("Projektdatei beschädigt");
    project = JSON.parse(bak);
  }
  // Crash recovery: takes still marked as recording get their length from the file size.
  const pending = recordingSources(project.timeline);
  let recovered = false;
  if (pending.length && !recorder) {
    const lengths: Record<string, number> = {};
    for (const src of pending) {
      const h = await open(pcmPath(id, src));
      lengths[src] = Math.floor(h.getSize() / 4);
      await rebuildPeaks(id, src, lengths[src]);
    }
    project = { ...project, timeline: finishTake(project.timeline, lengths) };
    await saveProject(project);
    recovered = true;
  }
  return { project, recovered };
}

async function saveProject(p: Project) {
  const text = JSON.stringify(p);
  await writeText(`${pDir(p.id)}/project.bak.json`, text);
  await writeText(`${pDir(p.id)}/project.json`, text);
}

async function listProjects(): Promise<ProjectSummary[]> {
  const root = await dirOf(["projects"]);
  const out: ProjectSummary[] = [];
  for await (const [name, h] of (root as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind !== "directory") continue;
    const text = (await readText(`${pDir(name)}/project.json`)) ?? (await readText(`${pDir(name)}/project.bak.json`));
    if (!text) continue;
    try {
      const p = JSON.parse(text) as Project;
      out.push({ id: p.id, name: p.name, modified: p.modified, durationSec: timelineLength(p.timeline) / p.sampleRate });
    } catch { /* skip broken */ }
  }
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

async function deleteProject(id: string) {
  close(pDir(id));
  const root = await dirOf(["projects"]);
  await root.removeEntry(id, { recursive: true });
}

// ---------- recording ----------

interface RecTrack extends RecSource {
  pcm: SyncHandle;
  pk: SyncHandle;
  frames: number;
  peaks: PeakBuilder;
  peakBytes: number;
}
let recorder: { pid: string; tracks: RecTrack[]; lastFlush: number; done: (() => void) | null } | null = null;

async function startRecording(pid: string, sources: RecSource[]) {
  if (recorder) throw new Error("Aufnahme läuft bereits");
  const tracks: RecTrack[] = [];
  for (const s of sources) {
    const pcm = await open(pcmPath(pid, s.source));
    const pk = await open(peakPath(pid, s.source));
    pcm.truncate(0);
    pk.truncate(0);
    tracks.push({ ...s, pcm, pk, frames: 0, peaks: new PeakBuilder(), peakBytes: 0 });
  }
  recorder = { pid, tracks, lastFlush: performance.now(), done: null };
}

function onPcm(channels: Float32Array[]) {
  if (!recorder) return;
  for (const t of recorder.tracks) {
    const data = channels[t.channel];
    if (!data) continue;
    t.pcm.write(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), { at: t.frames * 4 });
    t.peaks.push(data);
    const peaks = t.peaks.take();
    if (peaks.length) {
      t.pk.write(peaks, { at: t.peakBytes });
      emit({ type: "livePeaks", source: t.source, offset: t.peakBytes, peaks: peaks.slice(), frames: t.frames + data.length });
      t.peakBytes += peaks.length;
    }
    t.frames += data.length;
  }
  const now = performance.now();
  if (now - recorder.lastFlush > 1000) {
    for (const t of recorder.tracks) { t.pcm.flush(); t.pk.flush(); }
    recorder.lastFlush = now;
  }
}

function finishRecording() {
  if (!recorder) return;
  for (const t of recorder.tracks) {
    t.peaks.finish();
    const rest = t.peaks.take();
    if (rest.length) {
      t.pk.write(rest, { at: t.peakBytes });
      emit({ type: "livePeaks", source: t.source, offset: t.peakBytes, peaks: rest.slice(), frames: t.frames });
    }
    t.pcm.flush();
    t.pk.flush();
  }
  recorder.done?.();
}

async function stopRecording(): Promise<Record<string, number>> {
  if (!recorder) return {};
  const r = recorder;
  await new Promise<void>((res) => {
    r.done = res;
    setTimeout(res, 2000); // tap worklet should answer within a few ms; never hang
  });
  const lengths: Record<string, number> = {};
  for (const t of r.tracks) lengths[t.source] = t.frames;
  recorder = null;
  return lengths;
}

function attachRecorder(port: MessagePort) {
  port.onmessage = (e) => {
    if (e.data.type === "pcm") onPcm(e.data.channels);
    else if (e.data.type === "recdone") finishRecording();
  };
}

// ---------- peaks for the UI ----------

async function getPeaks(pid: string, src: string): Promise<Int8Array> {
  const pk = await open(peakPath(pid, src));
  const pcm = await open(pcmPath(pid, src));
  await rebuildPeaks(pid, src, Math.floor(pcm.getSize() / 4));
  const out = new Int8Array(pk.getSize());
  pk.read(out, { at: 0 });
  return out;
}

// ---------- playback ----------

const BLOCK = 4096;
const AHEAD = 8; // blocks in flight ≈ 0.7 s at 48 kHz
let playerPort: MessagePort | null = null;
let play: { pid: string; timeline: Timeline; sr: number; pos: number; end: number; gen: number; inFlight: number; endSent: boolean } | null = null;
let gen = 0;

function sourceReader(pid: string) {
  return (src: string, srcFrame: number, out: Float32Array) => {
    const h = handles.get(pcmPath(pid, src));
    if (!h) return out.fill(0);
    const got = h.read(new Uint8Array(out.buffer, out.byteOffset, out.byteLength), { at: srcFrame * 4 });
    if (got < out.byteLength) out.fill(0, Math.floor(got / 4));
  };
}

async function openSources(pid: string, t: Timeline) {
  for (const tr of t.tracks) for (const c of tr.clips) await open(pcmPath(pid, c.source));
}

const tmp = new Float32Array(BLOCK);

function pump() {
  if (!play || !playerPort) return;
  const read = sourceReader(play.pid);
  while (play.inFlight < AHEAD && play.pos < play.end) {
    const n = Math.min(BLOCK, play.end - play.pos);
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    mixBlock(play.timeline, play.sr, play.pos, L, R, read, tmp);
    playerPort.postMessage({ type: "block", gen: play.gen, start: play.pos, L, R }, [L.buffer, R.buffer]);
    play.pos += n;
    play.inFlight++;
  }
  if (play.pos >= play.end && !play.endSent) {
    play.endSent = true;
    playerPort.postMessage({ type: "end", gen: play.gen });
  }
}

async function startPlay(pid: string, timeline: Timeline, sr: number, from: number): Promise<number> {
  await openSources(pid, timeline);
  gen++;
  playerPort?.postMessage({ type: "reset", gen });
  play = { pid, timeline, sr, pos: Math.max(0, from), end: timelineLength(timeline), gen, inFlight: 0, endSent: false };
  pump();
  return gen;
}

function stopPlay() {
  gen++;
  playerPort?.postMessage({ type: "reset", gen });
  play = null;
}

function attachPlayer(port: MessagePort) {
  playerPort = port;
  port.onmessage = (e) => {
    if (e.data.type === "consumed" && play && e.data.gen === play.gen) {
      play.inFlight--;
      pump();
    }
  };
}

// ---------- export ----------

async function exportMix(pid: string, timeline: Timeline, sr: number, from: number, to: number): Promise<string> {
  await openSources(pid, timeline);
  const path = `${pDir(pid)}/export.wav`;
  const h = await open(path);
  h.truncate(0);
  const frames = Math.max(0, to - from);
  const ch = 2;
  const bpf = ch * 3;
  const header = new DataView(new ArrayBuffer(44));
  const str = (o: number, s: string) => [...s].forEach((c, i) => header.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); header.setUint32(4, 36 + frames * bpf, true); str(8, "WAVE"); str(12, "fmt ");
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, ch, true);
  header.setUint32(24, sr, true); header.setUint32(28, sr * bpf, true); header.setUint16(32, bpf, true);
  header.setUint16(34, 24, true); str(36, "data"); header.setUint32(40, frames * bpf, true);
  h.write(new Uint8Array(header.buffer), { at: 0 });

  const read = sourceReader(pid);
  const L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
  const out = new Uint8Array(BLOCK * bpf);
  let at = 44;
  for (let f = 0; f < frames; f += BLOCK) {
    const n = Math.min(BLOCK, frames - f);
    const l = L.subarray(0, n), r = R.subarray(0, n);
    mixBlock(timeline, sr, from + f, l, r, read, tmp);
    let o = 0;
    for (let i = 0; i < n; i++) {
      for (const v of [l[i], r[i]]) {
        const s = Math.max(-1, Math.min(1, v));
        const x = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
        out[o++] = x & 0xff; out[o++] = (x >> 8) & 0xff; out[o++] = (x >> 16) & 0xff;
      }
    }
    h.write(out.subarray(0, o), { at });
    at += o;
    if ((f / BLOCK) % 64 === 0) emit({ type: "exportProgress", done: f, total: frames });
  }
  h.flush();
  close(path); // main thread reads it with getFile()
  emit({ type: "exportProgress", done: frames, total: frames });
  return path;
}

// ---------- dispatch ----------

const ops: { [K in OpName]: (...a: Ops[K]["args"]) => Promise<Ops[K]["result"]> | Ops[K]["result"] } = {
  listProjects,
  loadProject,
  saveProject,
  deleteProject,
  startRecording,
  stopRecording,
  getPeaks,
  play: startPlay,
  stop: stopPlay,
  setTimeline: (t) => { if (play) play.timeline = t; },
  exportMix,
  releaseFile: (p) => close(p),
};

self.onmessage = async (e: MessageEvent) => {
  const d = e.data;
  if (d.attach === "recorder") return attachRecorder(e.ports[0]);
  if (d.attach === "player") return attachPlayer(e.ports[0]);
  const { id, op, args } = d as { id: number; op: OpName; args: unknown[] };
  try {
    const result = await (ops[op] as (...a: unknown[]) => unknown)(...args);
    const transfer = result instanceof Int8Array ? [result.buffer] : [];
    (self as DedicatedWorkerGlobalScope).postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    (self as DedicatedWorkerGlobalScope).postMessage({ id, ok: false, error: (err as Error).message ?? String(err) });
  }
};


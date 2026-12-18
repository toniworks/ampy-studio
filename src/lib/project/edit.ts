// Pure editing operations on a Timeline. Every function returns a new Timeline; inputs are never mutated.
import { uid, type Clip, type Marker, type MarkerType, type Timeline, type Track } from "./types";

export const clipEnd = (c: Clip) => c.start + c.length;

export function timelineLength(t: Timeline): number {
  let end = 0;
  for (const tr of t.tracks) for (const c of tr.clips) end = Math.max(end, clipEnd(c));
  return end;
}

const sortClips = (clips: Clip[]) => [...clips].sort((a, b) => a.start - b.start);
const sortMarkers = (m: Marker[]) => [...m].sort((a, b) => a.at - b.at);

/** Splits a clip at timeline position `at` if it lies strictly inside it. */
function splitClip(c: Clip, at: number): Clip[] {
  if (at <= c.start || at >= clipEnd(c)) return [c];
  const leftLen = at - c.start;
  return [
    { ...c, id: uid(), length: leftLen },
    { ...c, id: uid(), srcStart: c.srcStart + leftLen, length: c.length - leftLen, start: at },
  ];
}

export function splitAt(t: Timeline, at: number, trackIds: string[]): Timeline {
  return {
    ...t,
    tracks: t.tracks.map((tr) =>
      trackIds.includes(tr.id) ? { ...tr, clips: sortClips(tr.clips.flatMap((c) => splitClip(c, at))) } : tr,
    ),
  };
}

function removeRange(track: Track, from: number, to: number, ripple: boolean): Track {
  const shift = to - from;
  const clips: Clip[] = [];
  for (const c of track.clips) {
    for (const part of splitClip(c, from).flatMap((p) => splitClip(p, to))) {
      if (part.start >= from && clipEnd(part) <= to) continue; // inside range: removed
      clips.push(ripple && part.start >= to ? { ...part, start: part.start - shift } : part);
    }
  }
  return { ...track, clips: sortClips(clips) };
}

/**
 * Deletes [from, to) on the given tracks.
 * If every track is affected, the rest moves up (ripple) and markers follow;
 * otherwise the range becomes silence so tracks stay in sync.
 */
export function deleteRange(t: Timeline, from: number, to: number, trackIds: string[]): Timeline {
  if (to <= from) return t;
  const ripple = t.tracks.every((tr) => trackIds.includes(tr.id));
  const tracks = t.tracks.map((tr) => (trackIds.includes(tr.id) ? removeRange(tr, from, to, ripple) : tr));
  const markers = ripple
    ? t.markers.filter((m) => m.at < from || m.at >= to).map((m) => (m.at >= to ? { ...m, at: m.at - (to - from) } : m))
    : t.markers;
  return { tracks, markers };
}

export function addMarker(t: Timeline, type: MarkerType, at: number, label = ""): Timeline {
  return { ...t, markers: sortMarkers([...t.markers, { id: uid(), type, at: Math.max(0, Math.round(at)), label }]) };
}

export function updateMarker(t: Timeline, id: string, patch: Partial<Omit<Marker, "id">>): Timeline {
  return { ...t, markers: sortMarkers(t.markers.map((m) => (m.id === id ? { ...m, ...patch } : m))) };
}

export function removeMarker(t: Timeline, id: string): Timeline {
  return { ...t, markers: t.markers.filter((m) => m.id !== id) };
}

export function nextMarker(t: Timeline, at: number): Marker | undefined {
  return t.markers.find((m) => m.at > at + 1);
}

export function prevMarker(t: Timeline, at: number): Marker | undefined {
  return [...t.markers].reverse().find((m) => m.at < at - 1);
}

export function updateTrack(t: Timeline, id: string, patch: Partial<Omit<Track, "id" | "clips">>): Timeline {
  return { ...t, tracks: t.tracks.map((tr) => (tr.id === id ? { ...tr, ...patch } : tr)) };
}

/** Places freshly recorded sources at `at`, one clip per track that has a source. */
export function placeTake(t: Timeline, at: number, sources: Record<string, string>): Timeline {
  return {
    ...t,
    tracks: t.tracks.map((tr) =>
      sources[tr.id]
        ? { ...tr, clips: sortClips([...tr.clips, { id: uid(), source: sources[tr.id], srcStart: 0, length: 0, start: at, recording: true }]) }
        : tr,
    ),
  };
}

/** Sets the final length of recording clips (by source id) and clears their recording flag. */
export function finishTake(t: Timeline, lengths: Record<string, number>): Timeline {
  return {
    ...t,
    tracks: t.tracks.map((tr) => ({
      ...tr,
      clips: tr.clips
        .map((c) => (c.recording && c.source in lengths ? { ...c, length: lengths[c.source], recording: undefined } : c))
        .filter((c) => c.length > 0 || c.recording),
    })),
  };
}

export const recordingSources = (t: Timeline) =>
  t.tracks.flatMap((tr) => tr.clips.filter((c) => c.recording).map((c) => c.source));

/** Undo/redo over immutable timelines. */
export class History {
  private past: Timeline[] = [];
  private future: Timeline[] = [];
  constructor(private limit = 200) {}

  push(before: Timeline) {
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: Timeline): Timeline | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev;
  }
  redo(current: Timeline): Timeline | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
}

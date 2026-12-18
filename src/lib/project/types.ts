// Project model. All positions and lengths are in sample frames at project.sampleRate.

export type MarkerType = "cut" | "highlight" | "chapter";

export const MARKER_TYPES: Record<MarkerType, { label: string; color: string; key: string }> = {
  cut: { label: "Schnitt", color: "#c4432e", key: "m" },
  highlight: { label: "Highlight", color: "#e6b33a", key: "h" },
  chapter: { label: "Kapitel", color: "#2b7a73", key: "k" },
};

export interface Marker {
  id: string;
  type: MarkerType;
  /** Timeline position in frames. */
  at: number;
  label: string;
}

/** A piece of a recorded take placed on a track. */
export interface Clip {
  id: string;
  /** Source file id (one mono PCM file per take and channel). */
  source: string;
  /** First frame used from the source. */
  srcStart: number;
  length: number;
  /** Timeline position of the clip start. */
  start: number;
  /** True while the take is being recorded; length is fixed up from the file after a crash. */
  recording?: boolean;
}

export interface Track {
  id: string;
  name: string;
  /** Input channel (0-based) recorded onto this track. */
  inputChannel: number;
  gainDb: number;
  muted: boolean;
  clips: Clip[];
}

export interface Timeline {
  tracks: Track[];
  markers: Marker[];
}

export interface Project {
  version: 1;
  id: string;
  name: string;
  sampleRate: number;
  created: string;
  modified: string;
  timeline: Timeline;
}

export interface ProjectSummary {
  id: string;
  name: string;
  modified: string;
  durationSec: number;
}

export const uid = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).slice(0, 13);

export function newProject(name: string, sampleRate: number): Project {
  const now = new Date().toISOString();
  return {
    version: 1,
    id: uid(),
    name,
    sampleRate,
    created: now,
    modified: now,
    timeline: {
      tracks: [
        { id: uid(), name: "Spur 1", inputChannel: 0, gainDb: 0, muted: false, clips: [] },
        { id: uid(), name: "Spur 2", inputChannel: 1, gainDb: 0, muted: false, clips: [] },
      ],
      markers: [],
    },
  };
}

import type { Project, ProjectSummary, Timeline } from "../project/types";

export interface RecSource {
  source: string;
  channel: number;
}

/** Request/response operations of the storage worker. */
export interface Ops {
  listProjects: { args: []; result: ProjectSummary[] };
  loadProject: { args: [id: string]; result: { project: Project; recovered: boolean } };
  saveProject: { args: [project: Project]; result: void };
  deleteProject: { args: [id: string]; result: void };
  startRecording: { args: [projectId: string, sources: RecSource[]]; result: void };
  stopRecording: { args: []; result: Record<string, number> };
  getPeaks: { args: [projectId: string, source: string]; result: Int8Array };
  play: { args: [projectId: string, timeline: Timeline, sampleRate: number, from: number]; result: number };
  stop: { args: []; result: void };
  setTimeline: { args: [timeline: Timeline]; result: void };
  exportMix: { args: [projectId: string, timeline: Timeline, sampleRate: number, from: number, to: number]; result: string };
  releaseFile: { args: [path: string]; result: void };
}

export type OpName = keyof Ops;

/** Events the worker sends without a request. */
export type WorkerEvent =
  | { type: "livePeaks"; source: string; offset: number; peaks: Int8Array; frames: number }
  | { type: "exportProgress"; done: number; total: number }
  | { type: "error"; message: string };

export const PEAK_BLOCK = 256;

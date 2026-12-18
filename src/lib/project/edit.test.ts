import { describe, expect, it } from "vitest";
import { addMarker, deleteRange, finishTake, History, nextMarker, placeTake, prevMarker, splitAt, timelineLength } from "./edit";
import { newProject, type Timeline } from "./types";

function setup(): Timeline {
  const t = newProject("Test", 48000).timeline;
  const [a, b] = t.tracks;
  const placed = placeTake(t, 0, { [a.id]: "src-a", [b.id]: "src-b" });
  return finishTake(placed, { "src-a": 1000, "src-b": 1000 });
}

const spans = (t: Timeline, i: number) => t.tracks[i].clips.map((c) => [c.start, c.length, c.srcStart]);

describe("deleteRange", () => {
  it("ripples when all tracks are selected", () => {
    const t = setup();
    const ids = t.tracks.map((x) => x.id);
    const r = deleteRange(t, 100, 300, ids);
    expect(spans(r, 0)).toEqual([[0, 100, 0], [100, 700, 300]]);
    expect(spans(r, 1)).toEqual(spans(r, 0));
    expect(timelineLength(r)).toBe(800);
  });

  it("leaves silence when only one track is selected", () => {
    const t = setup();
    const r = deleteRange(t, 100, 300, [t.tracks[1].id]);
    expect(spans(r, 0)).toEqual([[0, 1000, 0]]);
    expect(spans(r, 1)).toEqual([[0, 100, 0], [300, 700, 300]]);
    expect(timelineLength(r)).toBe(1000);
  });

  it("moves markers with ripple and drops those inside the range", () => {
    let t = setup();
    t = addMarker(t, "cut", 50);
    t = addMarker(t, "highlight", 200);
    t = addMarker(t, "chapter", 500);
    const r = deleteRange(t, 100, 300, t.tracks.map((x) => x.id));
    expect(r.markers.map((m) => [m.type, m.at])).toEqual([["cut", 50], ["chapter", 300]]);
  });

  it("keeps markers when not rippling", () => {
    let t = addMarker(setup(), "cut", 200);
    const r = deleteRange(t, 100, 300, [t.tracks[0].id]);
    expect(r.markers[0].at).toBe(200);
  });

  it("handles ranges spanning several clips and gaps", () => {
    let t = setup();
    const ids = t.tracks.map((x) => x.id);
    t = deleteRange(t, 400, 500, [ids[0]]); // gap on track 1: [0..400) [500..1000)
    const r = deleteRange(t, 300, 600, ids);
    expect(spans(r, 0)).toEqual([[0, 300, 0], [300, 400, 600]]);
    expect(spans(r, 1)).toEqual([[0, 300, 0], [300, 400, 600]]);
  });

  it("ignores empty ranges and does not mutate input", () => {
    const t = setup();
    const copy = JSON.stringify(t);
    expect(deleteRange(t, 300, 300, [t.tracks[0].id])).toBe(t);
    deleteRange(t, 0, 500, t.tracks.map((x) => x.id));
    expect(JSON.stringify(t)).toBe(copy);
  });
});

describe("splitAt", () => {
  it("splits only selected tracks", () => {
    const t = setup();
    const r = splitAt(t, 250, [t.tracks[0].id]);
    expect(spans(r, 0)).toEqual([[0, 250, 0], [250, 750, 250]]);
    expect(spans(r, 1)).toEqual([[0, 1000, 0]]);
  });
});

describe("takes", () => {
  it("drops empty takes and keeps recording ones until finished", () => {
    const t = newProject("T", 48000).timeline;
    const placed = placeTake(t, 500, { [t.tracks[0].id]: "x" });
    expect(placed.tracks[0].clips[0].recording).toBe(true);
    const done = finishTake(placed, { x: 0 });
    expect(done.tracks[0].clips).toEqual([]);
  });
});

describe("markers navigation", () => {
  it("finds next and previous", () => {
    let t = addMarker(addMarker(setup(), "cut", 100), "cut", 400);
    expect(nextMarker(t, 100)?.at).toBe(400);
    expect(prevMarker(t, 400)?.at).toBe(100);
    expect(prevMarker(t, 100)).toBeUndefined();
  });
});

describe("History", () => {
  it("undoes and redoes", () => {
    const h = new History();
    const a = setup();
    const b = deleteRange(a, 0, 100, a.tracks.map((x) => x.id));
    h.push(a);
    expect(h.undo(b)).toBe(a);
    expect(h.redo(a)).toBe(b);
  });
});

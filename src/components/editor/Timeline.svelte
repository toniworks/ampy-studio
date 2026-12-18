<script lang="ts" module>
  export interface View {
    /** Timeline frame at the left edge. */
    start: number;
    /** Frames per CSS pixel. */
    fpp: number;
  }
  export interface Selection {
    from: number;
    to: number;
    trackIds: string[];
  }
</script>

<script lang="ts">
  import { MARKER_TYPES, type Timeline } from "../../lib/project/types";
  import { PEAK_BLOCK } from "../../lib/storage/protocol";
  import { fmtTime } from "../../lib/format";

  interface Props {
    timeline: Timeline;
    peaks: Map<string, Int8Array>;
    peaksVersion: number;
    sampleRate: number;
    view: View;
    playhead: number;
    selection: Selection | null;
    allTracks: boolean;
    totalFrames: number;
    onView: (v: View) => void;
    onSeek: (frame: number) => void;
    onSelect: (s: Selection | null) => void;
    onToggleMute: (trackId: string) => void;
  }
  let p: Props = $props();

  const RULER = 30;
  const MIN_FPP = 16;

  let box: HTMLDivElement;
  let wave: HTMLCanvasElement;
  let overlay: HTMLCanvasElement;
  let W = $state(0);
  let H = $state(0);
  const laneH = $derived(p.timeline.tracks.length ? (H - RULER) / p.timeline.tracks.length : 0);

  $effect(() => {
    const ro = new ResizeObserver(([e]) => {
      W = Math.floor(e.contentRect.width);
      H = Math.floor(e.contentRect.height);
    });
    ro.observe(box);
    return () => ro.disconnect();
  });

  const maxFpp = () => Math.max(MIN_FPP * 4, ((p.totalFrames || p.sampleRate * 60) * 1.3) / Math.max(1, W));
  const clampView = (v: View): View => {
    const fpp = Math.min(maxFpp(), Math.max(MIN_FPP, v.fpp));
    const maxStart = Math.max(0, p.totalFrames - (W * fpp) / 2);
    return { fpp, start: Math.min(maxStart, Math.max(0, v.start)) };
  };

  function sizeCanvas(c: HTMLCanvasElement) {
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return g;
  }

  const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function tickStep(fpp: number, sr: number) {
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    return steps.find((s) => (s * sr) / fpp >= 90) ?? 3600;
  }

  function drawWave() {
    if (!W || !H) return;
    const g = sizeCanvas(wave);
    const { start, fpp } = p.view;
    const sr = p.sampleRate;
    g.clearRect(0, 0, W, H);

    // ruler
    g.fillStyle = css("--brown");
    g.fillRect(0, 0, W, RULER);
    g.fillStyle = css("--cream");
    g.strokeStyle = css("--cream");
    g.font = "11px system-ui, sans-serif";
    g.textBaseline = "middle";
    const step = tickStep(fpp, sr) * sr;
    for (let f = Math.floor(start / step) * step; f < start + W * fpp; f += step) {
      const x = Math.round((f - start) / fpp) + 0.5;
      g.globalAlpha = 0.6;
      g.beginPath();
      g.moveTo(x, RULER - 8);
      g.lineTo(x, RULER);
      g.stroke();
      g.globalAlpha = 1;
      g.fillText(fmtTime(f, sr, step < sr), x + 4, RULER / 2 - 2);
    }

    // lanes + clips
    const clipFill = css("--clip");
    const waveCol = css("--wave");
    p.timeline.tracks.forEach((tr, i) => {
      const y0 = RULER + i * laneH;
      g.fillStyle = i % 2 ? css("--lane2") : css("--lane1");
      g.fillRect(0, y0, W, laneH);
      g.globalAlpha = tr.muted ? 0.35 : 1;
      const mid = y0 + laneH / 2;
      const amp = laneH / 2 - 6;
      for (const c of tr.clips) {
        const len = c.length;
        const x0 = (c.start - start) / fpp;
        const x1 = (c.start + len - start) / fpp;
        if (x1 < 0 || x0 > W || len <= 0) continue;
        g.fillStyle = clipFill;
        g.beginPath();
        g.roundRect(Math.max(-4, x0), y0 + 3, Math.min(W + 4, x1) - Math.max(-4, x0), laneH - 6, 6);
        g.fill();
        const pk = p.peaks.get(c.source);
        if (!pk) continue;
        g.fillStyle = waveCol;
        const xa = Math.max(0, Math.floor(x0));
        const xb = Math.min(W, Math.ceil(x1));
        for (let x = xa; x < xb; x++) {
          const s0 = c.srcStart + (start + x * fpp - c.start);
          const s1 = s0 + fpp;
          let b0 = Math.max(0, Math.floor(s0 / PEAK_BLOCK));
          const b1 = Math.min(pk.length / 2, Math.max(b0 + 1, Math.ceil(s1 / PEAK_BLOCK)));
          let mn = 127, mx = -127;
          for (; b0 < b1; b0++) {
            const lo = pk[b0 * 2], hi = pk[b0 * 2 + 1];
            if (lo < mn) mn = lo;
            if (hi > mx) mx = hi;
          }
          if (mx < mn) continue;
          const top = mid - (mx / 127) * amp;
          const bot = mid - (mn / 127) * amp;
          g.fillRect(x, top, 1, Math.max(1, bot - top));
        }
      }
      g.globalAlpha = 1;
      g.fillStyle = css("--brown");
      g.globalAlpha = 0.25;
      g.fillRect(0, y0 + laneH - 1, W, 1);
      g.globalAlpha = 1;
    });

    // markers
    for (const m of p.timeline.markers) {
      const x = Math.round((m.at - start) / fpp) + 0.5;
      if (x < -20 || x > W + 20) continue;
      const col = MARKER_TYPES[m.type].color;
      g.strokeStyle = col;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x, RULER);
      g.lineTo(x, H);
      g.stroke();
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(x - 1, RULER - 14);
      g.lineTo(x + 12, RULER - 14);
      g.lineTo(x + 12, RULER - 2);
      g.lineTo(x - 1, RULER - 2);
      g.fill();
      g.lineWidth = 1;
    }
  }

  function drawOverlay() {
    if (!W || !H) return;
    const g = sizeCanvas(overlay);
    const { start, fpp } = p.view;
    g.clearRect(0, 0, W, H);
    const s = p.selection;
    if (s) {
      const x0 = (s.from - start) / fpp;
      const x1 = (s.to - start) / fpp;
      g.fillStyle = css("--sel");
      p.timeline.tracks.forEach((tr, i) => {
        if (!s.trackIds.includes(tr.id)) return;
        g.fillRect(x0, RULER + i * laneH, Math.max(2, x1 - x0), laneH);
      });
      g.fillStyle = css("--teal");
      g.fillRect(x0 - 1, RULER, 2, H - RULER);
      g.fillRect(x1 - 1, RULER, 2, H - RULER);
    }
    const px = Math.round((p.playhead - start) / fpp);
    if (px >= -2 && px <= W + 2) {
      g.fillStyle = css("--red");
      g.fillRect(px - 1, 0, 2, H);
      g.beginPath();
      g.moveTo(px - 7, 0);
      g.lineTo(px + 7, 0);
      g.lineTo(px, 10);
      g.fill();
    }
  }

  let waveRaf = 0;
  let overRaf = 0;
  $effect(() => {
    void [p.timeline, p.peaksVersion, p.view.start, p.view.fpp, W, H];
    cancelAnimationFrame(waveRaf);
    waveRaf = requestAnimationFrame(drawWave);
  });
  $effect(() => {
    void [p.selection, p.playhead, p.view.start, p.view.fpp, W, H, p.timeline];
    cancelAnimationFrame(overRaf);
    overRaf = requestAnimationFrame(drawOverlay);
  });

  // ---------- gestures ----------
  type Gesture =
    | { kind: "none" }
    | { kind: "pending" | "select" | "scrub"; x0: number; y0: number; frame0: number; lane: number }
    | { kind: "pinch"; d0: number; fpp0: number; anchor: number };
  let gesture: Gesture = { kind: "none" };
  const pointers = new Map<number, { x: number; y: number }>();

  const local = (e: PointerEvent | WheelEvent) => {
    const r = overlay.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const frameAt = (x: number) => Math.max(0, Math.round(p.view.start + x * p.view.fpp));
  const laneAt = (y: number) => Math.min(p.timeline.tracks.length - 1, Math.max(0, Math.floor((y - RULER) / laneH)));
  const two = () => {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2 };
  };

  function down(e: PointerEvent) {
    overlay.setPointerCapture(e.pointerId);
    const pt = local(e);
    pointers.set(e.pointerId, pt);
    if (pointers.size === 1) {
      gesture = { kind: pt.y < RULER ? "scrub" : "pending", x0: pt.x, y0: pt.y, frame0: frameAt(pt.x), lane: laneAt(pt.y) };
      if (gesture.kind === "scrub") p.onSeek(frameAt(pt.x));
    } else if (pointers.size === 2) {
      const { d, cx } = two();
      gesture = { kind: "pinch", d0: Math.max(10, d), fpp0: p.view.fpp, anchor: p.view.start + cx * p.view.fpp };
    }
  }

  function move(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    const pt = local(e);
    pointers.set(e.pointerId, pt);
    if (gesture.kind === "pinch" && pointers.size === 2) {
      const { d, cx } = two();
      const fpp = Math.min(maxFpp(), Math.max(MIN_FPP, (gesture.fpp0 * gesture.d0) / Math.max(10, d)));
      p.onView(clampView({ fpp, start: gesture.anchor - cx * fpp }));
    } else if (gesture.kind === "scrub") {
      p.onSeek(frameAt(pt.x));
    } else if (gesture.kind === "pending" && Math.abs(pt.x - gesture.x0) > 6) {
      gesture = { ...gesture, kind: "select" };
    }
    if (gesture.kind === "select") {
      const f = frameAt(pt.x);
      const tr = p.timeline.tracks;
      p.onSelect({
        from: Math.min(gesture.frame0, f),
        to: Math.max(gesture.frame0, f),
        trackIds: p.allTracks ? tr.map((t) => t.id) : [tr[gesture.lane].id],
      });
      autoScroll(pt.x);
    }
  }

  function up(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (gesture.kind === "pending") {
      p.onSelect(null);
      p.onSeek(gesture.frame0);
    }
    gesture = { kind: "none" };
  }

  function autoScroll(x: number) {
    const edge = 30;
    if (x > W - edge) p.onView(clampView({ ...p.view, start: p.view.start + 12 * p.view.fpp }));
    else if (x < edge) p.onView(clampView({ ...p.view, start: p.view.start - 12 * p.view.fpp }));
  }

  function wheel(e: WheelEvent) {
    e.preventDefault();
    const { x } = local(e);
    if (e.ctrlKey || e.metaKey) {
      const anchor = p.view.start + x * p.view.fpp;
      const fpp = p.view.fpp * Math.exp(e.deltaY * 0.01);
      p.onView(clampView({ fpp, start: anchor - x * Math.min(maxFpp(), Math.max(MIN_FPP, fpp)) }));
    } else {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      p.onView(clampView({ ...p.view, start: p.view.start + d * p.view.fpp }));
    }
  }

  /** Lets the editor keep the view valid (e.g. after zoom buttons). */
  export function fit() {
    if (!W) return;
    p.onView(clampView({ start: 0, fpp: Math.max(MIN_FPP, ((p.totalFrames || p.sampleRate * 60) * 1.05) / W) }));
  }
  export function zoom(factor: number) {
    const anchor = p.playhead >= p.view.start && p.playhead <= p.view.start + W * p.view.fpp ? p.playhead : p.view.start + (W / 2) * p.view.fpp;
    const x = (anchor - p.view.start) / p.view.fpp;
    const fpp = Math.min(maxFpp(), Math.max(MIN_FPP, p.view.fpp * factor));
    p.onView(clampView({ fpp, start: anchor - x * fpp }));
  }
  export function reveal(frame: number) {
    const right = p.view.start + W * p.view.fpp;
    if (frame < p.view.start || frame > right - 20 * p.view.fpp) p.onView(clampView({ ...p.view, start: frame - W * p.view.fpp * 0.1 }));
  }
  export const width = () => W;
</script>

<div class="timeline">
  <div class="heads" style:padding-top="{RULER}px">
    {#each p.timeline.tracks as tr (tr.id)}
      <div class="head" style:height="{laneH}px">
        <span class="name">{tr.name}</span>
        <button class="mute" class:on={tr.muted} onclick={() => p.onToggleMute(tr.id)} aria-pressed={tr.muted}
          title="Spur stummschalten">{tr.muted ? "stumm" : "an"}</button>
      </div>
    {/each}
  </div>
  <div class="canvas" bind:this={box}>
    <canvas bind:this={wave} style:width="{W}px" style:height="{H}px"></canvas>
    <canvas
      bind:this={overlay}
      class="overlay"
      style:width="{W}px"
      style:height="{H}px"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onwheel={wheel}
      aria-label="Zeitleiste: tippen setzt die Position, ziehen wählt aus, zwei Finger scrollen und zoomen"
    ></canvas>
  </div>
</div>

<style>
  .timeline { display: grid; grid-template-columns: 76px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); height: 100%; box-sizing: border-box; min-height: 220px; background: var(--lane1); border: 2px solid var(--brown); border-radius: 0.8rem; overflow: hidden; }
  .heads { background: var(--brown); color: var(--cream); display: flex; flex-direction: column; min-height: 0; overflow: hidden; box-sizing: border-box; }
  .head { flex: none; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 0.35rem; border-top: 1px solid #fff2; padding: 0 0.3rem; }
  .name { font-weight: 700; font-size: 0.85rem; text-align: center; }
  .mute { min-height: 2.2rem; padding: 0.2rem 0.5rem; font-size: 0.78rem; background: var(--green); color: var(--cream); border-color: var(--cream); }
  .mute.on { background: var(--muted); }
  .canvas { position: relative; overflow: hidden; min-height: 0; }
  canvas { position: absolute; inset: 0; display: block; }
  .overlay { touch-action: none; cursor: text; }
</style>

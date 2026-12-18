<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Timeline, { type Selection, type View } from "../components/editor/Timeline.svelte";
  import Meter from "../components/Meter.svelte";
  import { engine, go, storage } from "../lib/app";
  import { fmtTime } from "../lib/format";
  import {
    addMarker, deleteRange, finishTake, History, nextMarker, placeTake, prevMarker, removeMarker,
    splitAt, timelineLength, updateMarker, updateTrack,
  } from "../lib/project/edit";
  import { MARKER_TYPES, uid, type MarkerType, type Project, type Timeline as TL } from "../lib/project/types";
  import type { RecSource } from "../lib/storage/protocol";
  import { saveFile } from "../lib/wav";

  let { id }: { id: string } = $props();

  let project = $state.raw<Project | null>(null);
  const peaks = new Map<string, Int8Array>();
  let peaksVersion = $state(0);
  let view = $state.raw<View>({ start: 0, fpp: 2000 });
  let playhead = $state(0);
  let selection = $state.raw<Selection | null>(null);
  let allTracks = $state(true);
  let playing = $state(false);
  let recording = $state(false);
  let recAt = $state(0);
  let recFrames = $state(0);
  let inputOn = $state(false);
  let inputs = $state<MediaDeviceInfo[]>([]);
  let deviceId = $state("");
  let meter = $state.raw<{ rms: number[]; peak: number[]; channels: number } | null>(null);
  let error = $state("");
  let notice = $state("");
  let exporting = $state.raw<{ done: number; total: number } | null>(null);
  let exportFile = $state.raw<File | null>(null);
  let histVersion = $state(0);
  let timelineRef: ReturnType<typeof Timeline> | undefined = $state();
  const history = new History();
  let preTake: TL | null = null;
  let wakeLock: { release(): Promise<void> } | null = null;

  const sr = $derived(project?.sampleRate ?? 48000);
  // While recording, the growing take is shown with its live length.
  const shown = $derived.by((): TL | null => {
    if (!project) return null;
    const t = project.timeline;
    if (!recording) return t;
    return { ...t, tracks: t.tracks.map((tr) => ({ ...tr, clips: tr.clips.map((c) => (c.recording ? { ...c, length: recFrames } : c)) })) };
  });
  const total = $derived(shown ? timelineLength(shown) : 0);
  const canUndo = $derived(histVersion >= 0 && history.canUndo && !recording);
  const canRedo = $derived(histVersion >= 0 && history.canRedo && !recording);
  const hasSel = $derived(!!selection && selection.to - selection.from > 0);

  function flash(msg: string) {
    notice = msg;
    setTimeout(() => notice === msg && (notice = ""), 1800);
  }

  // ---------- persistence ----------
  let saveTimer = 0;
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveNow, 400);
  }
  async function saveNow() {
    clearTimeout(saveTimer);
    if (project) await storage.call("saveProject", project).catch((e) => (error = `Speichern fehlgeschlagen: ${e.message}`));
  }

  function apply(fn: (t: TL) => TL, record = true) {
    if (!project) return;
    const before = project.timeline;
    const after = fn(before);
    if (after === before) return;
    if (record) history.push(before);
    project = { ...project, timeline: after, modified: new Date().toISOString() };
    histVersion++;
    engine.setTimeline(after);
    scheduleSave();
  }

  function setTimelineDirect(t: TL) {
    if (!project) return;
    project = { ...project, timeline: t, modified: new Date().toISOString() };
    histVersion++;
    engine.setTimeline(t);
    scheduleSave();
  }

  // ---------- loading ----------
  async function loadPeaks(t: TL) {
    const sources = new Set(t.tracks.flatMap((tr) => tr.clips.map((c) => c.source)));
    for (const s of sources) if (!peaks.has(s)) peaks.set(s, await storage.call("getPeaks", id, s));
    peaksVersion++;
  }

  let offEvents: (() => void) | null = null;
  onMount(async () => {
    try {
      const r = await storage.call("loadProject", id);
      project = r.project;
      if (r.recovered) flash("Unterbrochene Aufnahme wurde wiederhergestellt.");
      await loadPeaks(r.project.timeline);
      requestAnimationFrame(() => timelineRef?.fit());
    } catch (e) {
      error = `Projekt konnte nicht geöffnet werden: ${(e as Error).message}`;
    }
    offEvents = storage.on((ev) => {
      if (ev.type === "livePeaks") {
        const cur = peaks.get(ev.source) ?? new Int8Array(0);
        const need = ev.offset + ev.peaks.length;
        let arr = cur;
        if (cur.length < need) {
          arr = new Int8Array(Math.max(need, cur.length * 2, 4096));
          arr.set(cur);
        }
        arr.set(ev.peaks, ev.offset);
        peaks.set(ev.source, arr);
        recFrames = ev.frames;
        playhead = recAt + ev.frames;
        timelineRef?.reveal(playhead);
        peaksVersion++;
      } else if (ev.type === "exportProgress") {
        exporting = ev.done >= ev.total ? null : { done: ev.done, total: ev.total };
      }
    });
    engine.onPosition = (f) => {
      playhead = f;
      timelineRef?.reveal(f);
    };
    engine.onEnded = () => (playing = false);
    engine.onMeter = (m) => (meter = m);
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onUnload);
  });

  onDestroy(() => {
    offEvents?.();
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("beforeunload", onUnload);
    engine.onPosition = engine.onEnded = engine.onMeter = null;
    void engine.stop();
    if (!recording) engine.stopInput();
    void saveNow();
  });

  function onUnload(e: BeforeUnloadEvent) {
    if (recording) e.preventDefault();
  }

  // ---------- input & recording ----------
  async function enableInput() {
    error = "";
    try {
      await engine.startInput(deviceId || undefined);
      inputOn = true;
      inputs = await engine.listInputs();
      if (!deviceId) deviceId = inputs.find((d) => d.label === engine.inputLabel)?.deviceId ?? "";
    } catch (e) {
      error = `Eingang konnte nicht gestartet werden: ${(e as Error).message}`;
    }
  }

  async function waitForChannels() {
    for (let i = 0; i < 20 && !engine.inputChannels; i++) await new Promise((r) => setTimeout(r, 50));
    return engine.inputChannels || 1;
  }

  async function toggleRecord() {
    if (!project) return;
    if (recording) return stopRecording();
    error = "";
    try {
      if (!inputOn) await enableInput();
      if (!inputOn) return;
      await engine.stop();
      playing = false;
      selection = null;
      const chans = await waitForChannels();
      const map: Record<string, string> = {};
      const recSources: RecSource[] = [];
      for (const tr of project.timeline.tracks) {
        if (tr.inputChannel >= chans) continue;
        const source = uid();
        map[tr.id] = source;
        recSources.push({ source, channel: tr.inputChannel });
        peaks.set(source, new Int8Array(0));
      }
      recAt = timelineLength(project.timeline);
      recFrames = 0;
      preTake = project.timeline;
      apply((t) => placeTake(t, recAt, map), false);
      await saveNow(); // the take is on disk before audio arrives: crash-safe
      await engine.startRecording(id, recSources);
      recording = true;
      playhead = recAt;
      if (chans < 2) flash("Eingang liefert nur einen Kanal – es wird nur Spur 1 aufgenommen.");
      try { wakeLock = await (navigator as any).wakeLock?.request("screen"); } catch { /* optional */ }
    } catch (e) {
      error = `Aufnahme konnte nicht starten: ${(e as Error).message}`;
    }
  }

  async function stopRecording() {
    const lengths = await engine.stopRecording();
    recording = false;
    if (preTake) history.push(preTake);
    preTake = null;
    apply((t) => finishTake(t, lengths), false);
    await saveNow();
    playhead = recAt + Math.max(0, ...Object.values(lengths));
    requestAnimationFrame(() => timelineRef?.fit());
    await wakeLock?.release().catch(() => {});
    wakeLock = null;
  }

  // ---------- transport ----------
  async function togglePlay() {
    if (!project || recording) return;
    if (playing) {
      await engine.stop();
      playing = false;
      return;
    }
    let from = hasSel ? selection!.from : playhead;
    if (from >= total) from = 0;
    playhead = from;
    playing = true;
    await engine.play(id, project.timeline, from);
  }

  async function seek(f: number) {
    playhead = Math.max(0, Math.min(total, f));
    if (playing && project) await engine.play(id, project.timeline, playhead);
  }

  function jump(dir: 1 | -1) {
    if (!project) return;
    const m = dir > 0 ? nextMarker(project.timeline, playhead) : prevMarker(project.timeline, playhead);
    const f = m ? m.at : dir > 0 ? total : 0;
    void seek(f);
    timelineRef?.reveal(f);
  }

  // ---------- editing ----------
  function marker(type: MarkerType) {
    const at = recording ? recAt + recFrames : playhead;
    apply((t) => addMarker(t, type, at));
    flash(`${MARKER_TYPES[type].label}-Marker bei ${fmtTime(at, sr)}`);
  }

  function del() {
    if (!hasSel || !selection || recording) return;
    const s = selection;
    apply((t) => deleteRange(t, s.from, s.to, s.trackIds));
    playhead = Math.min(s.from, total);
    selection = null;
  }

  function split() {
    if (!project || recording) return;
    const ids = selection?.trackIds ?? project.timeline.tracks.map((t) => t.id);
    apply((t) => splitAt(t, playhead, ids));
  }

  function undo() {
    if (!project || recording) return;
    const prev = history.undo(project.timeline);
    if (prev) { setTimelineDirect(prev); selection = null; }
  }
  function redo() {
    if (!project || recording) return;
    const next = history.redo(project.timeline);
    if (next) { setTimelineDirect(next); selection = null; }
  }

  function select(s: Selection | null) {
    if (!s) return (selection = null);
    const from = Math.max(0, Math.min(total, s.from));
    const to = Math.max(0, Math.min(total, s.to));
    selection = to > from ? { ...s, from, to } : null;
  }

  function toggleAll() {
    allTracks = !allTracks;
    if (selection && project && allTracks) selection = { ...selection, trackIds: project.timeline.tracks.map((t) => t.id) };
  }

  // ---------- export ----------
  async function doExport() {
    if (!project || recording || total === 0) return;
    error = "";
    exportFile = null;
    exporting = { done: 0, total };
    try {
      const path = await storage.call("exportMix", id, project.timeline, sr, 0, total);
      const f = await storage.readFile(path);
      exportFile = new File([f], `${project.name.replace(/[\\/:*?"<>|]/g, "_")}.wav`, { type: "audio/wav" });
    } catch (e) {
      error = `Export fehlgeschlagen: ${(e as Error).message}`;
    } finally {
      exporting = null;
    }
  }

  function rename(e: Event) {
    const name = (e.currentTarget as HTMLInputElement).value.trim();
    if (project && name && name !== project.name) {
      project = { ...project, name, modified: new Date().toISOString() };
      scheduleSave();
    }
  }

  // ---------- keyboard ----------
  function onKey(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && k === "y") { e.preventDefault(); redo(); return; }
    if (mod) return;
    const map: Record<string, () => void> = {
      " ": () => void togglePlay(),
      m: () => marker("cut"),
      h: () => marker("highlight"),
      k: () => marker("chapter"),
      r: () => void toggleRecord(),
      delete: del,
      backspace: del,
      s: split,
      a: toggleAll,
      arrowleft: () => jump(-1),
      arrowright: () => jump(1),
      home: () => void seek(0),
      end: () => void seek(total),
      "+": () => timelineRef?.zoom(0.5),
      "=": () => timelineRef?.zoom(0.5),
      "-": () => timelineRef?.zoom(2),
      "0": () => timelineRef?.fit(),
      escape: () => (selection = null),
    };
    const fn = map[k];
    if (fn) { e.preventDefault(); fn(); }
  }
</script>

<div class="editor">
  <header>
    <a class="back" href="#/" onclick={(e) => { if (recording) { e.preventDefault(); flash("Erst die Aufnahme stoppen."); } }}>‹ Projekte</a>
    {#if project}
      <input class="title" value={project.name} onchange={rename} aria-label="Projektname" />
    {/if}
    <button class="primary" onclick={doExport} disabled={!project || recording || total === 0 || !!exporting}>Exportieren</button>
  </header>

  {#if error}<p class="error" role="alert">{error} <button onclick={() => (error = "")}>OK</button></p>{/if}
  {#if exporting}
    <p class="info" role="status">Export läuft … {Math.round((exporting.done / Math.max(1, exporting.total)) * 100)} %</p>
  {/if}
  {#if exportFile}
    <p class="info">
      Fertig: {exportFile.name} ({(exportFile.size / 1024 / 1024).toFixed(1)} MB)
      <button class="primary" onclick={() => exportFile && saveFile(exportFile, exportFile.name)}>WAV teilen/speichern</button>
      <button onclick={() => (exportFile = null)}>Schließen</button>
    </p>
  {/if}

  <section class="transport">
    <button class="t" onclick={() => seek(0)} disabled={recording} title="Zum Anfang (Pos1)" aria-label="Zum Anfang">⏮</button>
    <button class="t" onclick={() => jump(-1)} disabled={recording} title="Vorheriger Marker (←)" aria-label="Vorheriger Marker">◀︎❘</button>
    <button class="t play" onclick={togglePlay} disabled={recording || total === 0} title="Abspielen/Pause (Leertaste)" aria-label={playing ? "Pause" : "Abspielen"}>{playing ? "❚❚" : "▶"}</button>
    <button class="t" onclick={() => jump(1)} disabled={recording} title="Nächster Marker (→)" aria-label="Nächster Marker">❘▶︎</button>
    <button class="t rec" class:on={recording} onclick={toggleRecord} title="Aufnahme (R)" aria-label={recording ? "Aufnahme stoppen" : "Aufnahme starten"}>{recording ? "■" : "●"}</button>
    <div class="time" aria-live="off">
      <strong>{fmtTime(playhead, sr)}</strong>
      <span>/ {fmtTime(total, sr)}</span>
      {#if recording}<span class="recdot">● REC {fmtTime(recFrames, sr, false)}</span>{/if}
    </div>
  </section>

  <section class="input">
    {#if !inputOn}
      <button onclick={enableInput}>🎙 Eingang aktivieren</button>
      <span class="hint">Mithören bitte über das Interface (Direct Monitoring).</span>
    {:else}
      {#if inputs.length > 1}
        <select bind:value={deviceId} onchange={enableInput} disabled={recording} aria-label="Eingang">
          {#each inputs as d (d.deviceId)}<option value={d.deviceId}>{d.label || "Eingang"}</option>{/each}
        </select>
      {/if}
      <div class="meters">
        {#if meter}
          {#each meter.rms.slice(0, 2) as r, i (i)}<Meter label={`Spur ${i + 1}`} rms={r} peak={meter.peak[i]} />{/each}
        {/if}
      </div>
    {/if}
  </section>

  <div class="tl">
    {#if shown}
      <Timeline
        bind:this={timelineRef}
        timeline={shown}
        {peaks}
        {peaksVersion}
        sampleRate={sr}
        {view}
        {playhead}
        {selection}
        {allTracks}
        totalFrames={total}
        onView={(v) => (view = v)}
        onSeek={seek}
        onSelect={select}
        onToggleMute={(tid) => apply((t) => updateTrack(t, tid, { muted: !t.tracks.find((x) => x.id === tid)?.muted }))}
      />
    {/if}
  </div>

  <section class="tools">
    <button class:on={allTracks} onclick={toggleAll} aria-pressed={allTracks} title="Auswahl gilt für alle Spuren (A)">{allTracks ? "☑ Alle Spuren" : "☐ Einzelne Spur"}</button>
    <button onclick={del} disabled={!hasSel || recording} title="Auswahl löschen (Entf)">✂ Löschen</button>
    <button onclick={split} disabled={recording || total === 0} title="An Position teilen (S)">⫶ Teilen</button>
    <button onclick={undo} disabled={!canUndo} title="Rückgängig (Strg+Z)" aria-label="Rückgängig">↶</button>
    <button onclick={redo} disabled={!canRedo} title="Wiederholen (Strg+Umschalt+Z)" aria-label="Wiederholen">↷</button>
    <span class="sp"></span>
    <button onclick={() => timelineRef?.zoom(2)} title="Herauszoomen (−)" aria-label="Herauszoomen">−</button>
    <button onclick={() => timelineRef?.fit()} title="Alles zeigen (0)">Alles</button>
    <button onclick={() => timelineRef?.zoom(0.5)} title="Hineinzoomen (+)" aria-label="Hineinzoomen">+</button>
  </section>
  {#if hasSel && selection}
    <p class="selinfo">
      Auswahl {fmtTime(selection.from, sr)} – {fmtTime(selection.to, sr)} ({fmtTime(selection.to - selection.from, sr)}),
      {selection.trackIds.length === (project?.timeline.tracks.length ?? 0) ? "alle Spuren – Rest rückt nach" : "eine Spur – wird zu Stille"}
    </p>
  {/if}

  <section class="markers">
    {#each Object.entries(MARKER_TYPES) as [type, m] (type)}
      <button class="mk" style:--mk={m.color} onclick={() => marker(type as MarkerType)} disabled={!project}>
        <span class="flag"></span>{m.label} <kbd>{m.key.toUpperCase()}</kbd>
      </button>
    {/each}
  </section>

  {#if notice}<p class="toast" role="status">{notice}</p>{/if}

  {#if project && project.timeline.markers.length}
    <section class="mlist">
      <h2>Marker</h2>
      <ul>
        {#each project.timeline.markers as m (m.id)}
          <li style:--mk={MARKER_TYPES[m.type].color}>
            <button class="go" onclick={() => { void seek(m.at); timelineRef?.reveal(m.at); }}>
              <span class="flag"></span>{fmtTime(m.at, sr)}
            </button>
            <select value={m.type} onchange={(e) => apply((t) => updateMarker(t, m.id, { type: e.currentTarget.value as MarkerType }))} aria-label="Marker-Art">
              {#each Object.entries(MARKER_TYPES) as [type, d] (type)}<option value={type}>{d.label}</option>{/each}
            </select>
            <input value={m.label} placeholder="Notiz …" onchange={(e) => apply((t) => updateMarker(t, m.id, { label: e.currentTarget.value }))} aria-label="Marker-Notiz" />
            <button class="x" onclick={() => apply((t) => removeMarker(t, m.id))} aria-label="Marker löschen">✕</button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if project && total === 0 && !recording}
    <p class="empty">Noch leer. Tippe auf <strong>●</strong>, um die erste Aufnahme zu starten.</p>
  {/if}
</div>

<style>
  .editor { max-width: 80rem; margin: 0 auto; padding: 0.6rem 0.8rem 2rem; display: flex; flex-direction: column; gap: 0.6rem; }
  header { display: flex; gap: 0.6rem; align-items: center; }
  .back { font-weight: 700; text-decoration: none; white-space: nowrap; padding: 0.5rem 0.2rem; }
  .title { flex: 1; min-width: 0; font: inherit; font-family: var(--display); font-size: 1.4rem; color: var(--orange); background: transparent; border: 2px solid transparent; border-radius: 0.6rem; padding: 0.2rem 0.5rem; }
  .title:focus { border-color: var(--brown); background: var(--panel); }
  .transport { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; background: var(--brown); padding: 0.5rem; border-radius: 1rem; }
  .t { min-width: 3.4rem; min-height: 3.4rem; font-size: 1.3rem; background: var(--cream); padding: 0; }
  .t.play { min-width: 4.4rem; background: var(--teal); color: var(--cream); }
  .t.rec { color: var(--red); font-size: 1.6rem; }
  .t.rec.on { background: var(--red); color: var(--cream); animation: pulse 1.2s infinite; }
  @keyframes pulse { 50% { opacity: 0.7; } }
  .time { color: var(--cream); font-family: var(--mono); display: flex; gap: 0.5rem; align-items: baseline; margin-left: auto; padding-right: 0.4rem; flex-wrap: wrap; }
  .time strong { font-size: 1.5rem; }
  .recdot { color: #ff8a73; font-weight: 700; }
  .input { display: flex; gap: 0.7rem; align-items: center; flex-wrap: wrap; }
  .meters { flex: 1; min-width: 16rem; display: grid; gap: 0.35rem; background: var(--brown); color: var(--cream); padding: 0.45rem 0.7rem; border-radius: 0.8rem; }
  .meters:empty { display: none; }
  .hint { color: var(--muted); font-size: 0.85rem; }
  .tl { height: clamp(240px, 46vh, 560px); }
  .tools, .markers { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
  .tools .sp { flex: 1; }
  .tools button.on { background: var(--teal); color: var(--cream); }
  .selinfo { margin: 0; font-size: 0.85rem; color: var(--muted); }
  .mk { flex: 1; min-width: 9rem; min-height: 3.2rem; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 0.5rem; border-color: var(--mk); }
  .flag { display: inline-block; width: 0.9rem; height: 0.9rem; border-radius: 0.2rem; background: var(--mk); }
  kbd { font-family: var(--mono); font-size: 0.75rem; padding: 0.05rem 0.35rem; border: 1px solid var(--muted); border-radius: 0.3rem; color: var(--muted); }
  .mlist { background: var(--panel); border: 2px solid var(--brown); border-radius: 1rem; padding: 0.6rem 0.8rem; }
  .mlist h2 { margin: 0 0 0.4rem; font-size: 1rem; }
  .mlist ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.35rem; }
  .mlist li { display: grid; grid-template-columns: auto auto 1fr auto; gap: 0.4rem; align-items: center; }
  .mlist input { font: inherit; min-height: 2.75rem; border: 2px solid var(--brown); border-radius: 0.6rem; padding: 0 0.6rem; background: var(--cream); min-width: 0; }
  .go { font-family: var(--mono); display: flex; gap: 0.4rem; align-items: center; }
  .x { color: var(--red); }
  .toast { position: fixed; left: 50%; bottom: 1.2rem; transform: translateX(-50%); background: var(--ink); color: var(--cream); padding: 0.6rem 1rem; border-radius: 0.8rem; margin: 0; z-index: 10; box-shadow: 0 4px 12px #0005; }
  .error { margin: 0; padding: 0.5rem 0.8rem; border-radius: 0.6rem; background: var(--red); color: var(--cream); display: flex; gap: 0.6rem; align-items: center; justify-content: space-between; }
  .info { margin: 0; padding: 0.5rem 0.8rem; border-radius: 0.6rem; background: var(--amber); color: var(--ink); display: flex; gap: 0.6rem; align-items: center; flex-wrap: wrap; }
  .empty { text-align: center; color: var(--muted); margin: 0.5rem 0; }
  @media (max-width: 600px) {
    .mlist li { grid-template-columns: auto 1fr auto; }
    .mlist select { grid-column: 2; }
    .mlist input { grid-column: 1 / -1; }
  }
</style>

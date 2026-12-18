<script lang="ts">
  import Checks from "../components/Checks.svelte";
  import Meter from "../components/Meter.svelte";
  import { Engine, type InputInfo, type MeterFrame, type Recording } from "../lib/check-engine";
  import { benchFx, type BenchResult } from "../lib/bench";
  import { encodeWav24, saveFile } from "../lib/wav";
  import { codecChecks, deviceChecks, opfsCheck, storageChecks, toReport, wakeLockCheck, type Check } from "../lib/caps";

  const engine = new Engine();
  const ms = (s: number | null) => (s == null ? "?" : `${(s * 1000).toFixed(1)} ms`);

  let device = $state<Check[]>(deviceChecks());
  let system = $state<Check[]>([]);
  let inputs = $state<MediaDeviceInfo[]>([]);
  let deviceId = $state("");
  let info = $state<InputInfo | null>(null);
  let meter = $state<MeterFrame | null>(null);
  let error = $state("");
  let busy = $state("");
  let fxOn = $state(true);
  let monitorOn = $state(false);
  let params = $state({ gate_thresh: -50, comp_thresh: -20, comp_ratio: 4, gain: 0 });
  let bench = $state<BenchResult[]>([]);
  let recording = $state(false);
  let recStart = $state(0);
  let recSeconds = $state(0);
  let rec = $state<Recording | null>(null);
  let copied = $state(false);

  // Rolling verdict on whether both channels carry different signals.
  let diffSamples: number[] = [];
  let channelVerdict = $state<Check | null>(null);

  engine.onMeter = (m) => {
    meter = m;
    const loud = Math.max(...m.rms) > 0.003; // ~ -50 dBFS
    if (m.channels >= 2 && loud && m.diffRatio != null) {
      diffSamples = [...diffSamples.slice(-59), m.diffRatio];
      const avg = diffSamples.reduce((a, b) => a + b, 0) / diffSamples.length;
      channelVerdict =
        avg < 0.001
          ? { label: "Kanaltrennung", value: "beide Kanäle identisch", status: "fail",
              hint: "Das Gerät liefert nur Mono (verdoppelt). Beim eingebauten Mikrofon ist das normal – für den echten Test Interface oder USB-Mikro anschließen und nur in EIN Mikro sprechen." }
          : { label: "Kanaltrennung", value: "Kanäle unterscheiden sich ✔", status: "ok",
              hint: "Zum Gegentest abwechselnd nur in Mikro 1 bzw. Mikro 2 sprechen – nur ein Balken sollte ausschlagen." };
    }
  };

  const inputChecks = $derived.by((): Check[] => {
    if (!info) return [];
    const got = meter?.channels ?? info.trackChannels ?? 0;
    const lat = (info.baseLatency ?? 0) + (info.outputLatency ?? 0) + (info.trackLatency ?? 0);
    const list: Check[] = [
      { label: "Gerät", value: info.label || "(ohne Namen)", status: "info" },
      { label: "Kanäle am Eingang", value: `${got} (Spur meldet ${info.trackChannels ?? "?"})`, status: got >= 2 ? "ok" : "fail",
        hint: got >= 2 ? undefined : "Nur ein Kanal kommt an. Für zwei getrennte Mikros wäre das ein K.-o.-Kriterium auf diesem Gerät." },
      { label: "Abtastrate", value: `${info.contextSampleRate} Hz (Gerät ${info.trackSampleRate ?? "?"} Hz)`, status: "info" },
      { label: "Latenz (geschätzt)", value: `${ms(lat)} = Basis ${ms(info.baseLatency)} + Ausgang ${ms(info.outputLatency)} + Eingang ${ms(info.trackLatency)}`,
        status: lat > 0 && lat < 0.03 ? "ok" : "warn",
        hint: "Echte Werte sind meist höher. Unter ~20 ms klingt Abhören natürlich, darüber besser Direct Monitoring am Interface nutzen." },
      { label: "Effekt-Engine", value: info.fxBackend, status: info.fxBackend === "AudioWorklet" ? "ok" : "warn" },
    ];
    if (channelVerdict) list.push(channelVerdict);
    return list;
  });

  const benchChecks = $derived(
    bench.map((b): Check => ({
      label: `${b.chains} ${b.chains === 1 ? "Effektkette" : "Effektketten"} (je 2 Kanäle)`,
      value: `${b.realtimeFactor.toFixed(0)}× Echtzeit (${b.seconds} s Audio in ${(b.ms / 1000).toFixed(2)} s, ${b.backend})`,
      status: b.realtimeFactor > 10 ? "ok" : b.realtimeFactor > 3 ? "warn" : "fail",
      hint: b.realtimeFactor > 10 ? undefined : b.realtimeFactor > 3 ? "Live möglich, aber mit wenig Reserve." : "Zu knapp für Live-Effekte.",
    })),
  );

  const recChecks = $derived.by((): Check[] => {
    if (!rec) return [];
    const peaks = rec.channels.map((c) => c.reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    const db = (v: number) => (v > 1e-6 ? (20 * Math.log10(v)).toFixed(1) : "–∞");
    return [
      { label: "Aufnahme", value: `${(rec.channels[0]?.length / rec.sampleRate || 0).toFixed(1)} s, ${rec.channels.length} Kanal/Kanäle, ${rec.sampleRate} Hz`,
        status: rec.channels.length >= 2 ? "ok" : "warn" },
      ...peaks.map((p, i): Check => ({ label: `Spitzenpegel Kanal ${i + 1}`, value: `${db(p)} dBFS`, status: p > 0.001 ? "ok" : "warn" })),
    ];
  });

  async function startInput() {
    error = "";
    busy = "Mikrofon wird gestartet …";
    try {
      diffSamples = [];
      channelVerdict = null;
      info = await engine.start(deviceId || undefined);
      inputs = await engine.listInputs();
      if (!deviceId) deviceId = inputs.find((d) => d.label === info?.label)?.deviceId ?? "";
      engine.setFx(fxOn);
      engine.setMonitor(monitorOn);
      for (const [k, v] of Object.entries(params)) engine.setParam(`/AmpyVoice/${k}`, v);
    } catch (e) {
      error = `Eingang konnte nicht gestartet werden: ${(e as Error).message}`;
    } finally {
      busy = "";
    }
  }

  async function runSystem() {
    busy = "System wird geprüft …";
    try {
      system = [...(await codecChecks()), ...(await storageChecks()), await opfsCheck(), await wakeLockCheck()];
    } finally {
      busy = "";
    }
  }

  async function runBench() {
    error = "";
    bench = [];
    try {
      for (const chains of [1, 4, 8]) {
        busy = `Leistungstest: ${chains} Kette(n) …`;
        bench = [...bench, await benchFx(chains, 20)];
      }
    } catch (e) {
      error = `Leistungstest fehlgeschlagen: ${(e as Error).message}`;
    } finally {
      busy = "";
    }
  }

  let wakeLock: any = null;
  let tick = 0;
  async function toggleRec() {
    if (!recording) {
      rec = null;
      engine.startRecording();
      recording = true;
      recStart = performance.now();
      tick = window.setInterval(() => (recSeconds = (performance.now() - recStart) / 1000), 200);
      try { wakeLock = await (navigator as any).wakeLock?.request("screen"); } catch { /* optional */ }
    } else {
      clearInterval(tick);
      recording = false;
      rec = await engine.stopRecording();
      await wakeLock?.release?.();
      wakeLock = null;
    }
  }

  function setParam(k: keyof typeof params, v: number) {
    params[k] = v;
    engine.setParam(`/AmpyVoice/${k}`, v);
  }

  const report = $derived(
    toReport([
      { title: "Gerät & Browser", checks: device },
      { title: "Eingang", checks: inputChecks },
      { title: "Leistung", checks: benchChecks },
      { title: "Aufnahme", checks: recChecks },
      { title: "System", checks: system },
    ]),
  );

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(report);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      error = "Kopieren nicht möglich – bitte Text im Feld markieren und manuell kopieren.";
    }
  }
</script>

<header>
  <a class="back" href="#/">‹ Projekte</a>
  <div class="logo" aria-hidden="true"><img src="./icons/icon.svg" alt="" width="56" height="56" /></div>
  <div>
    <h1>Ampy Studio</h1>
    <p class="sub">Geräte-Check</p>
  </div>
</header>

<main>
  <p class="intro">
    Diese Seite prüft, ob dein Gerät alles kann, was Ampy Studio braucht: zwei getrennte Eingänge, Live-Effekte,
    genug Rechenleistung und Speicher. Gehe die Schritte der Reihe nach durch und schick mir am Ende den Bericht.
    <strong>Kopfhörer benutzen</strong>, sonst gibt es Rückkopplungen.
  </p>

  {#if busy}<p class="busy" role="status">{busy}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <section>
    <h2><span class="n">1</span> Gerät & Browser</h2>
    <Checks checks={device} />
  </section>

  <section>
    <h2><span class="n">2</span> Eingang: zwei Kanäle</h2>
    <p>Interface oder USB-Mikro anschließen, dann starten. Sprich abwechselnd in Mikro 1 und Mikro 2.</p>
    <div class="row">
      {#if inputs.length}
        <label>Eingang
          <select bind:value={deviceId} onchange={startInput}>
            {#each inputs as d (d.deviceId)}<option value={d.deviceId}>{d.label || "Eingang"}</option>{/each}
          </select>
        </label>
      {/if}
      <button class="primary" onclick={startInput}>{info ? "Neu starten" : "Mikrofon starten"}</button>
    </div>
    {#if meter}
      <div class="meters">
        {#each meter.rms as r, i (i)}
          <Meter label={`Kanal ${i + 1}`} rms={r} peak={meter.peak[i]} />
        {/each}
      </div>
    {/if}
    <Checks checks={inputChecks} />
  </section>

  {#if info}
    <section>
      <h2><span class="n">3</span> Live-Effekte</h2>
      <p>Noise Gate → Kompressor → Gain, für beide Kanäle getrennt. Zum Anhören „Mithören“ einschalten (nur mit Kopfhörer!).</p>
      <div class="row">
        <label class="switch"><input type="checkbox" bind:checked={fxOn} onchange={() => engine.setFx(fxOn)} /> Effekte an</label>
        <label class="switch"><input type="checkbox" bind:checked={monitorOn} onchange={() => engine.setMonitor(monitorOn)} /> Mithören</label>
      </div>
      <div class="knobs">
        <label>Gate-Schwelle <output>{params.gate_thresh} dB</output>
          <input type="range" min="-90" max="0" step="1" value={params.gate_thresh} oninput={(e) => setParam("gate_thresh", +e.currentTarget.value)} /></label>
        <label>Kompressor-Schwelle <output>{params.comp_thresh} dB</output>
          <input type="range" min="-60" max="0" step="1" value={params.comp_thresh} oninput={(e) => setParam("comp_thresh", +e.currentTarget.value)} /></label>
        <label>Ratio <output>{params.comp_ratio.toFixed(1)}:1</output>
          <input type="range" min="1" max="20" step="0.1" value={params.comp_ratio} oninput={(e) => setParam("comp_ratio", +e.currentTarget.value)} /></label>
        <label>Gain <output>{params.gain.toFixed(1)} dB</output>
          <input type="range" min="-24" max="24" step="0.1" value={params.gain} oninput={(e) => setParam("gain", +e.currentTarget.value)} /></label>
      </div>
    </section>

    <section>
      <h2><span class="n">4</span> Aufnahme-Test</h2>
      <p>Nimm 10–20 Sekunden auf und sprich abwechselnd in beide Mikros. Die WAV-Datei enthält die Rohspuren (ohne Effekte).</p>
      <div class="row">
        <button class="primary" class:rec={recording} onclick={toggleRec}>
          {recording ? `■ Stopp (${recSeconds.toFixed(1)} s)` : "● Aufnahme starten"}
        </button>
        {#if rec}
          <button onclick={() => rec && saveFile(encodeWav24(rec.channels, rec.sampleRate), "ampy-test.wav")}>WAV speichern/teilen</button>
        {/if}
      </div>
      <Checks checks={recChecks} />
    </section>
  {/if}

  <section>
    <h2><span class="n">5</span> Leistungstest</h2>
    <p>Rechnet 20 Sekunden Audio durch 1, 4 und 8 Effektketten. Dauert je nach Gerät bis zu einer Minute.</p>
    <button class="primary" onclick={runBench} disabled={!!busy}>Leistung messen</button>
    <Checks checks={benchChecks} />
  </section>

  <section>
    <h2><span class="n">6</span> Speicher, Export & System</h2>
    <button class="primary" onclick={runSystem} disabled={!!busy}>System prüfen</button>
    <Checks checks={system} />
  </section>

  <section>
    <h2><span class="n">7</span> Bericht</h2>
    <p>Kopieren und mir in den Chat schicken – einmal pro Gerät.</p>
    <textarea readonly rows="12">{report}</textarea>
    <button class="primary" onclick={copyReport}>{copied ? "Kopiert ✔" : "Bericht kopieren"}</button>
  </section>
</main>

<footer>Ampy Studio · Open Source (GPLv3)</footer>

<style>
  .back { font-weight: 700; color: var(--teal); text-decoration: none; margin-right: 0.5rem; }
  header { display: flex; gap: 0.9rem; align-items: center; padding: 1.2rem 1rem 0.6rem; max-width: 52rem; margin: 0 auto; }
  h1 { font-family: var(--display); font-size: 2.2rem; margin: 0; color: var(--orange); letter-spacing: 0.02em; text-shadow: 2px 2px 0 var(--brown); }
  .sub { margin: 0; color: var(--muted); font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; font-size: 0.8rem; }
  main { max-width: 52rem; margin: 0 auto; padding: 0 1rem 2rem; display: grid; gap: 1rem; }
  .intro { margin: 0; }
  section { background: var(--panel); border: 2px solid var(--brown); border-radius: 1rem; padding: 1rem 1.1rem; box-shadow: 4px 4px 0 var(--brown); display: grid; gap: 0.75rem; }
  h2 { margin: 0; font-size: 1.15rem; display: flex; align-items: center; gap: 0.5rem; }
  .n { display: inline-grid; place-items: center; width: 1.7rem; height: 1.7rem; border-radius: 50%; background: var(--orange); color: var(--cream); font-size: 0.95rem; }
  section p { margin: 0; }
  .row { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; }
  .meters { display: grid; gap: 0.5rem; padding: 0.7rem; background: var(--brown); color: var(--cream); border-radius: 0.8rem; }
  .knobs { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.8rem; }
  .knobs label { display: grid; gap: 0.2rem; font-weight: 600; }
  output { font-family: var(--mono); font-weight: 400; font-size: 0.85rem; color: var(--muted); }
  .switch { display: flex; gap: 0.4rem; align-items: center; font-weight: 600; }
  .busy { margin: 0; padding: 0.6rem 0.9rem; border-radius: 0.6rem; background: var(--amber); color: var(--brown); font-weight: 600; }
  .error { margin: 0; padding: 0.6rem 0.9rem; border-radius: 0.6rem; background: var(--red); color: var(--cream); }
  .rec { background: var(--red) !important; }
  textarea { width: 100%; box-sizing: border-box; font-family: var(--mono); font-size: 0.8rem; border-radius: 0.6rem; border: 2px solid var(--brown); padding: 0.6rem; background: var(--cream); color: var(--ink); }
  footer { text-align: center; color: var(--muted); font-size: 0.8rem; padding-bottom: 2rem; }
</style>

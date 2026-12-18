export type Status = "ok" | "warn" | "fail" | "info";

export interface Check {
  label: string;
  value: string;
  status: Status;
  hint?: string;
}

const yes = (b: boolean, label: string, hint?: string, failStatus: Status = "fail"): Check => ({
  label,
  value: b ? "ja" : "nein",
  status: b ? "ok" : failStatus,
  hint: b ? undefined : hint,
});

export function deviceChecks(): Check[] {
  const standalone =
    matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return [
    { label: "Browser", value: navigator.userAgent, status: "info" },
    { label: "Plattform", value: (navigator as any).userAgentData?.platform ?? navigator.platform ?? "?", status: "info" },
    { label: "CPU-Kerne", value: String(navigator.hardwareConcurrency ?? "?"), status: "info" },
    { label: "Arbeitsspeicher (grob)", value: (navigator as any).deviceMemory ? `${(navigator as any).deviceMemory} GB` : "unbekannt", status: "info" },
    yes(standalone, "Als App installiert (PWA)", "Für den echten Test über „Zum Home-Bildschirm“ installieren und von dort starten.", "warn"),
    yes(isSecureContext, "Sichere Verbindung (HTTPS)", "Mikrofon und PWA brauchen HTTPS."),
    yes(!!navigator.mediaDevices?.getUserMedia, "Mikrofonzugriff (getUserMedia)"),
    yes(typeof AudioWorkletNode !== "undefined", "AudioWorklet", "Ohne AudioWorklet sind keine Echtzeit-Effekte mit geringer Latenz möglich."),
    yes(typeof WebAssembly === "object", "WebAssembly"),
    yes(typeof OfflineAudioContext !== "undefined", "OfflineAudioContext (Export/Rendering)"),
    yes(!!navigator.storage?.getDirectory, "Dateispeicher (OPFS)", "Aufnahmen müssten dann im Arbeitsspeicher bleiben."),
    yes("wakeLock" in navigator, "Bildschirm wach halten (Wake Lock)", "Bildschirm vor langen Aufnahmen manuell auf „nie sperren“ stellen.", "warn"),
    yes("serviceWorker" in navigator, "Service Worker (Offline-Betrieb)"),
    yes(typeof (globalThis as any).AudioEncoder !== "undefined", "WebCodecs AudioEncoder", "AAC/M4A-Export dann über ffmpeg.wasm (langsamer).", "warn"),
  ];
}

export async function codecChecks(): Promise<Check[]> {
  const out: Check[] = [];
  const AE = (globalThis as any).AudioEncoder;
  const tryCodec = async (codec: string, label: string) => {
    if (!AE) return out.push({ label, value: "kein WebCodecs", status: "warn" });
    try {
      const r = await AE.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
      out.push({ label, value: r.supported ? "nativ" : "nicht nativ", status: r.supported ? "ok" : "warn",
        hint: r.supported ? undefined : "Fallback über WebAssembly-Encoder." });
    } catch (e) {
      out.push({ label, value: `Fehler: ${(e as Error).message}`, status: "warn" });
    }
  };
  await tryCodec("mp4a.40.2", "AAC-Encoder (für .m4a/.aac)");
  await tryCodec("opus", "Opus-Encoder");
  const mr = typeof MediaRecorder !== "undefined" ? MediaRecorder : null;
  const types = ["audio/mp4", "audio/webm;codecs=opus", "audio/mpeg"].filter((t) => mr?.isTypeSupported(t));
  out.push({ label: "MediaRecorder-Formate", value: types.join(", ") || "keine", status: "info" });
  out.push({ label: "MP3-Export", value: "über WebAssembly (LAME) – überall möglich", status: "ok" });
  return out;
}

export async function storageChecks(): Promise<Check[]> {
  const out: Check[] = [];
  try {
    const est = await navigator.storage.estimate();
    const gb = (n?: number) => (n ? (n / 1024 ** 3).toFixed(1) + " GB" : "?");
    const quota = est.quota ?? 0;
    // ~ 1 GB per hour: 2 channels, 48 kHz, 24 bit ≈ 1.04 GB/h
    out.push({ label: "Speicherkontingent", value: `${gb(est.quota)} (belegt ${gb(est.usage)})`,
      status: quota > 4 * 1024 ** 3 ? "ok" : "warn",
      hint: `Reicht für ca. ${Math.floor(quota / 1.04e9)} h Rohaufnahme (2 Kanäle, 24 Bit).` });
  } catch {
    out.push({ label: "Speicherkontingent", value: "unbekannt", status: "warn" });
  }
  try {
    const persisted = (await navigator.storage.persisted?.()) || (await navigator.storage.persist?.());
    out.push({ label: "Dauerhafter Speicher", value: persisted ? "gewährt" : "nicht gewährt", status: persisted ? "ok" : "warn",
      hint: persisted ? undefined : "Browser darf Daten bei Platzmangel löschen. Als PWA installieren hilft meist." });
  } catch {
    out.push({ label: "Dauerhafter Speicher", value: "nicht unterstützt", status: "warn" });
  }
  return out;
}

export function opfsCheck(): Promise<Check> {
  return new Promise((resolve) => {
    if (!navigator.storage?.getDirectory) return resolve({ label: "OPFS Schreiben/Lesen", value: "nicht verfügbar", status: "fail" });
    const w = new Worker(new URL("./opfs-worker.ts", import.meta.url), { type: "module" });
    const timer = setTimeout(() => {
      w.terminate();
      resolve({ label: "OPFS Schreiben/Lesen", value: "Zeitüberschreitung", status: "fail" });
    }, 20000);
    w.onmessage = (e) => {
      clearTimeout(timer);
      w.terminate();
      const d = e.data;
      resolve(d.ok
        ? { label: "OPFS Schreiben/Lesen (32 MB)", value: `${d.writeMBs.toFixed(0)} MB/s schreiben, ${d.readMBs.toFixed(0)} MB/s lesen`,
            status: d.writeMBs > 5 ? "ok" : "warn", hint: "Aufnahme braucht ca. 0,3 MB/s." }
        : { label: "OPFS Schreiben/Lesen", value: d.error ?? "Prüfung fehlgeschlagen", status: "fail" });
    };
    w.postMessage({ mb: 32 });
  });
}

export async function wakeLockCheck(): Promise<Check> {
  try {
    const lock = await (navigator as any).wakeLock.request("screen");
    await lock.release();
    return { label: "Wake Lock anfordern", value: "funktioniert", status: "ok" };
  } catch (e) {
    return { label: "Wake Lock anfordern", value: (e as Error).message || "fehlgeschlagen", status: "warn" };
  }
}

export function toReport(sections: { title: string; checks: Check[] }[]): string {
  const icon = { ok: "✅", warn: "⚠️", fail: "❌", info: "ℹ️" } as const;
  const lines = [`Ampy Studio – Geräte-Check (${new Date().toLocaleString("de-DE")})`];
  for (const s of sections) {
    if (!s.checks.length) continue;
    lines.push("", `## ${s.title}`);
    for (const c of s.checks) lines.push(`${icon[c.status]} ${c.label}: ${c.value}${c.hint ? ` — ${c.hint}` : ""}`);
  }
  return lines.join("\n");
}

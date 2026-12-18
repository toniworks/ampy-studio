export function fmtTime(frames: number, sr: number, tenths = true): string {
  const s = Math.max(0, frames / sr);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const t = Math.floor((s * 10) % 10);
  const mm = h ? `${h}:${String(m).padStart(2, "0")}` : String(m);
  return `${mm}:${String(sec).padStart(2, "0")}${tenths ? `.${t}` : ""}`;
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
}

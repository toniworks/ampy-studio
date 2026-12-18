# Ampy Studio

Schlanke Podcast-App für **Windows, iPad und Android** – als Progressive Web App, auch für schwache Geräte.

- Zwei Eingänge parallel (Audio-Interface mit 2 Inputs oder USB-Mikro mit 2 Kanälen)
- Marker, um das Schneiden zu erleichtern
- Effekte live und in der Nachbearbeitung: Noise Gate, EQ, De-Esser, Multiband-Kompressor, Limiter, Normalisierung, Hall, Echo
- Automation für Lautstärke und Effekte
- Mini-Mischpult
- Export als WAV, MP3, AAC/M4A

> **Stand: Phase 0 – Geräte-Check.** Die aktuelle Version prüft, ob ein Gerät alles kann, was Ampy Studio braucht.
> Fahrplan: [docs/ROADMAP.md](docs/ROADMAP.md)

## Geräte-Check benutzen

1. Seite öffnen (GitHub Pages, siehe Repo-Beschreibung).
2. Auf iPad/Android: **Teilen → Zum Home-Bildschirm** und die App von dort starten.
3. Interface oder USB-Mikro anschließen, **Kopfhörer aufsetzen**.
4. Schritte 1–6 durchgehen, dann den **Bericht kopieren**.

## Entwicklung

```bash
npm install
npm run dev      # Entwicklungsserver (auch im LAN erreichbar)
npm run build    # Produktions-Build nach dist/
npm run check    # Typprüfung
```

Effekte liegen als [Faust](https://faust.grame.fr)-Code in `dsp/`. `npm run dsp` übersetzt sie nach WebAssembly
(`public/dsp/<name>/`), das passiert bei `dev` und `build` automatisch.

### Aufbau

```
dsp/                Faust-Effekte (→ WebAssembly)
public/worklets/    AudioWorklets (Pegel, Aufnahme)
src/lib/engine.ts   Audio-Graph: Eingang → Effekte → Mithören, Aufnahme
src/lib/bench.ts    Leistungstest (Offline-Rendering)
src/lib/caps.ts     Geräte- und Browser-Prüfungen
src/App.svelte      Oberfläche des Geräte-Checks
```

## Lizenz

[GNU GPL v3](LICENSE)

# Ampy Studio

Schlanke Podcast-App für **Windows, iPad und Android** – als Progressive Web App, auch für schwache Geräte.

- Zwei Eingänge parallel (Audio-Interface mit 2 Inputs oder USB-Mikro mit 2 Kanälen)
- Marker, um das Schneiden zu erleichtern
- Effekte live und in der Nachbearbeitung: Noise Gate, EQ, De-Esser, Multiband-Kompressor, Limiter, Normalisierung, Hall, Echo
- Automation für Lautstärke und Effekte
- Mini-Mischpult
- Export als WAV, MP3, AAC/M4A

> **Stand: Phase 1** – aufnehmen, Marker setzen, schneiden, als WAV exportieren.
> Fahrplan: [docs/ROADMAP.md](docs/ROADMAP.md)

## Bedienung

| Aktion | Touch | Tastatur |
|---|---|---|
| Position setzen | auf die Zeitleiste tippen | Pos1 / Ende |
| Bereich auswählen | mit einem Finger ziehen | mit der Maus ziehen |
| Scrollen / Zoomen | zwei Finger ziehen / auseinanderziehen | Mausrad / Strg + Mausrad, `+` `−` `0` |
| Abspielen / Pause | ▶ | Leertaste |
| Aufnahme | ● | R |
| Marker Schnitt / Highlight / Kapitel | farbige Knöpfe | M / H / K |
| Zum vorigen / nächsten Marker | ◀︎❘ / ❘▶︎ | ← / → |
| Auswahl löschen | ✂ Löschen | Entf |
| Teilen an Position | ⫶ Teilen | S |
| Alle Spuren / einzelne Spur | Umschalter | A |
| Rückgängig / Wiederholen | ↶ / ↷ | Strg+Z / Strg+Umschalt+Z |

Löschen auf **allen Spuren** schließt die Lücke, auf **einer Spur** entsteht Stille (z. B. für ein Husten).

## Geräte-Check benutzen

1. In der App unten auf „Geräte-Check“ tippen.
2. Auf iPad/Android: **Teilen → Zum Home-Bildschirm** und die App von dort starten.
3. Interface oder USB-Mikro anschließen, **Kopfhörer aufsetzen**.
4. Schritte 1–6 durchgehen, dann den **Bericht kopieren**.

## Entwicklung

```bash
npm install
npm run dev      # Entwicklungsserver (auch im LAN erreichbar)
npm run build    # Produktions-Build nach dist/
npm run check    # Typprüfung
npm test         # Unit-Tests (Schnittlogik)
```

Effekte liegen als [Faust](https://faust.grame.fr)-Code in `dsp/`. `npm run dsp` übersetzt sie nach WebAssembly
(`public/dsp/<name>/`), das passiert bei `dev` und `build` automatisch.

### Aufbau

```
dsp/                      Faust-Effekte (→ WebAssembly)
public/worklets/          AudioWorklets: tap.js (Pegel + Aufnahme), player.js (Wiedergabe)
src/lib/project/          Projektmodell und Schnittlogik (reine Funktionen, mit Tests)
src/lib/storage/          Speicher-Worker (OPFS): Aufnahme, Wellenform, Wiedergabe-Mix, Export
src/lib/audio/            Audio-Engine des Editors, Mix-Funktion
src/routes/               Projektliste, Editor, Geräte-Check
src/components/editor/    Zeitleiste (Canvas, Touch-Gesten)
```

Audiodaten laufen nie über den UI-Thread: Das Aufnahme-Worklet schreibt per MessagePort direkt in den
Speicher-Worker, der Speicher-Worker streamt den Mix direkt ins Wiedergabe-Worklet.

## Lizenz

[GNU GPL v3](LICENSE)

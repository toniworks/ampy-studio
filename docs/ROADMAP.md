# Ampy Studio – Fahrplan

Schlanke Podcast-App als PWA für Windows, iPad und Android, auch für schwache Geräte
(Lenovo L14, iPad 7, Smartphone).

## Entscheidungen

| Thema | Entscheidung | Warum |
|---|---|---|
| Plattform | PWA statt nativer App | Kein Mac nötig, eine Codebasis für Windows, iOS und Android |
| Oberfläche | TypeScript + Svelte 5 + Vite | Sehr leichtgewichtig, schnell auf schwachen Geräten |
| Effekte (DSP) | Faust → WebAssembly im AudioWorklet | Fertige Bausteine; später auch als C++ (native Version, VST3) nutzbar |
| Aufnahme | Rohspuren (ohne Effekte), nicht-destruktive Bearbeitung | Effekte bleiben änderbar |
| Speicher | Origin Private File System (OPFS) | Große Dateien, schnell, offline |
| Abhören | Direct Monitoring am Interface empfohlen | Browser-Latenz liegt meist bei 20–50 ms |
| VST2/VST3 | vorerst nicht | Im Browser nicht möglich; ggf. später native Windows-Version |
| Lizenz | GPLv3 | Ableitungen bleiben offen |

## Phasen

### Phase 0 – Geräte-Check ✅
- [x] Zwei Eingangskanäle erkennen, Pegelanzeigen, Kanaltrennung prüfen
- [x] Live-Effektkette (Gate → Kompressor → Gain) per Faust/WebAssembly
- [x] Leistungstest (Offline-Rendering mit 1/4/8 Ketten)
- [x] Aufnahme-Test mit WAV-Export (24 Bit)
- [x] OPFS, Wake Lock, Codecs, Speicherkontingent
- [x] iPad 7 (Safari, installiert): alle Voraussetzungen erfüllt
- [ ] Interface/USB-Mikro mit 2 Kanälen am iPad testen
- [ ] L14 und Smartphone testen

### Phase 1 – Erste nutzbare Version ✅
- [x] Projekte anlegen, öffnen, umbenennen, löschen
- [x] Zwei Spuren aufnehmen – direkt in OPFS, absturzsicher (Wiederherstellung nach Abbruch)
- [x] Marker mit Kategorien (Schnitt/Highlight/Kapitel) während Aufnahme und Wiedergabe, mit Notiz
- [x] Wellenform, Streaming-Wiedergabe, von Marker zu Marker springen
- [x] Schnitt: Auswahl über alle Spuren (Rest rückt nach) oder eine Spur (wird zu Stille), Teilen, Undo/Redo
- [x] Touch-Gesten (Tippen, Ziehen, Pinch-Zoom) und Tastenkürzel
- [x] Export als WAV (Stereo-Mix, 24 Bit)

Entscheidungen Phase 1:
- Schnitte auf **allen** Spuren schließen die Lücke, auf **einer** Spur entsteht Stille – so bleiben die Spuren synchron.
- Neue Aufnahmen werden ans Ende angehängt.
- Clip-Kanten bekommen automatisch 4-ms-Blenden gegen Knackser.

### Phase 2 – Klang & Mischpult
- Effektkette pro Spur: Noise Gate, 4-Band-EQ, De-Esser, Multiband-Kompressor
- Master: Limiter
- Mini-Mischpult: Pegel, Pan, Mute, Solo, Pegelanzeigen
- Presets („Podcast-Stimme“, „Telefon“, …)

### Phase 3 – Automation & Export
- Lautstärke-Automation, danach Automation von Effekt-Parametern
- Lautheits-Normalisierung (EBU R128, z. B. −16 LUFS)
- Export: WAV, MP3, AAC/M4A
- Hall und Echo

### Phase 4 – Touch & Mobil-Feinschliff
- Touch-Layout für iPad und Smartphone, große Bedienelemente

### Später (optional)
- Native Windows-Version mit VST3 (dieselben Faust-Effekte als C++)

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

### Phase 0 – Geräte-Check ✅ (in Arbeit: Tests auf echten Geräten)
- [x] Zwei Eingangskanäle erkennen, Pegelanzeigen, Kanaltrennung prüfen
- [x] Live-Effektkette (Gate → Kompressor → Gain) per Faust/WebAssembly
- [x] Leistungstest (Offline-Rendering mit 1/4/8 Ketten)
- [x] Aufnahme-Test mit WAV-Export (24 Bit)
- [x] OPFS, Wake Lock, Codecs, Speicherkontingent
- [ ] Ergebnisse von L14, iPad 7 und Smartphone auswerten

### Phase 1 – Erste nutzbare Version
- Zwei Spuren aufnehmen (direkt in OPFS, absturzsicher in Blöcken)
- Marker per Taste/Tippen während Aufnahme und Wiedergabe
- Wellenform, Wiedergabe, Schneiden/Löschen (mit Lückenschluss), Undo
- Projekte speichern und öffnen, WAV-Export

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

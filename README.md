# Lernmaterial – Arbeitsblatt-Tool

Ein kleines Tool, um einheitlich gestaltete Mathematik-Arbeitsblätter zu erstellen.

## Features

- Einheitlicher Kopf mit Universität, Kurs, Semester, Blattnummer und Abgabedatum
- Aufgaben als Rohtext eingeben
- Automatische leichte Redaktion (Stil, Abkürzungen, Satzende, einfache Notations-Normalisierung)
- Konsistenter Markdown-Export für Weiterverarbeitung (z. B. PDF via Pandoc)

## Installation

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e .
```

## Nutzung

### 1) Neues Blatt anlegen

```bash
worksheet-tool new \
  --file data/analysis1_blatt01.json \
  --course "Analysis 1" \
  --semester "WS 2026/27" \
  --sheet 1 \
  --due "2026-10-15" \
  --lecturer "Dr. Beispiel"
```

### 2) Aufgabe hinzufügen (Rohtext wird redigiert)

```bash
worksheet-tool add-task \
  --file data/analysis1_blatt01.json \
  --title "Folgen in ℝ" \
  --text "zeige z.b. dass fuer alle n in N die folge a_n = 1/n gegen 0 konvergiert" \
  --points 8 \
  --topic "Folgen" \
  --difficulty "leicht"
```

### 3) Blatt rendern

```bash
worksheet-tool render \
  --file data/analysis1_blatt01.json \
  --out build/analysis1_blatt01.md
```

## Projektstruktur

- `src/worksheet_tool/models.py`: Datenmodell + Laden/Speichern
- `src/worksheet_tool/editing.py`: Redaktion + kleine mathematische Lints
- `src/worksheet_tool/renderer.py`: Einheitliches Layout als Markdown
- `src/worksheet_tool/cli.py`: CLI-Befehle (`new`, `add-task`, `render`)


## Interaktive HTML-Lernumgebung

Für eine schrittweise Visualisierung der Zahlenfolge `4, 9, 16, …` gibt es die Datei `lernumgebung.html`.
Sie kann direkt im Browser geöffnet werden.
Für eine interaktive Visualisierung von Forward Pass, quadratischem Fehler, Kettenregel-Backpropagation und Gewichtsupdate in einem linearen neuronalen Netz gibt es die Datei `backpropagation-linear.html`.
Sie kann ebenfalls direkt im Browser geöffnet werden.


## Live-Quiz (QR-Code, Abstimmung per Handy)

Im Ordner `quiz/` liegt ein Live-Quiz für Lehrveranstaltungen: Studierende scannen einen QR-Code und beantworten Fragen auf dem Handy, die Lehrperson steuert den Ablauf am Beamer (`quiz/host.html`). Mit Peer-Instruction-Runden, Sicherheitsabfrage, Zahlenfragen, Rangliste und CSV-Export. Anleitung und Fragenformat: [`quiz/README.md`](quiz/README.md).

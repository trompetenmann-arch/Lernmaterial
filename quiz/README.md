# Live-Quiz für die Lehre

Ein Quiz im Stil von Abstimmungs-Apps: Die Lehrperson zeigt am Beamer einen QR-Code, Studierende scannen ihn und antworten auf dem Handy. Die Lehrperson steuert, welche Frage wann erscheint, und deckt Ergebnisse und Lösungen schrittweise auf. Alles läuft statisch auf GitHub Pages, ohne Anmeldung und ohne eigenen Server.

| Wer | Adresse |
|---|---|
| Lehrperson (Beamer) | `https://trompetenmann-arch.github.io/Lernmaterial/quiz/host.html` |
| Studierende | `https://trompetenmann-arch.github.io/Lernmaterial/quiz/` (QR-Code oder Code eingeben) |

## Ablauf in der Veranstaltung

1. `host.html` am Beamer-Rechner öffnen, Fragenset und Einstellungen wählen, **Quiz starten**.
2. Studierende scannen den QR-Code (oder öffnen die Adresse und tippen den 8-stelligen Code ein) und wählen einen Spitznamen.
3. Mit **→ / Leertaste / Bild↓** (funktioniert auch mit Presenter-Fernbedienungen) geht es Schritt für Schritt weiter:
   **Frage zeigen → Abstimmung beenden → Verteilung zeigen → Lösung zeigen → Rangliste → nächste Frage.**
4. Nach dem Beenden einer Abstimmung kann mit **↻ Nochmal abstimmen** eine zweite Runde gestartet werden (Peer Instruction: erst allein abstimmen, dann mit den Nachbar:innen diskutieren, dann erneut abstimmen). Die Ergebnisse beider Runden werden nebeneinander gezeigt.
   Mit **Weiter ohne Lösung** geht es direkt zur nächsten Frage, ohne die Lösung zu verraten (z. B. wenn die nächste Frage darauf aufbaut).
5. Am Ende: Siegertreppchen, Übersicht aller Fragen und **CSV-Export** aller Antworten (für Excel, mit Sicherheit und Antwortzeit).

Weitere Funktionen:

- **Sicherheitsabfrage** (`sicherheit: ja`): Nach der Antwort geben Studierende an, wie sicher sie sind. Bei der Lösung erscheint eine Vierfeldertafel *richtig/falsch × sicher/geraten*. Das Feld „falsch, aber sicher“ weist auf eine mögliche Fehlvorstellung hin.
- **Zahlenfragen** (`zahl: …`): Schätzungen werden als Histogramm mit Median und Mittelwert dargestellt.
- **Anonymer Modus**: Haken bei „Spitznamen, Punkte & Rangliste“ entfernen.
- **Namen moderieren**: Ein unpassender Name im Warteraum oder in der Rangliste lässt sich anklicken und entfernen.
- **Ausfallsicher**: Lädt der Beamer-Rechner die Seite neu, kann die Sitzung samt Antworten fortgesetzt werden. Handys, die kurz die Verbindung verlieren oder neu laden, steigen automatisch wieder ein.
- **Q** blendet den QR-Code jederzeit groß ein (für Nachzügler), **F** schaltet auf Vollbild.

## Fragen schreiben

Die Fragen stehen in [`fragen.txt`](fragen.txt). Eine Datei kann mehrere Fragensets enthalten.

Enthalten ist das Set **„Fehlvorstellungen in der Stochastik“** mit acht Fragen zu klassischen, gut untersuchten Fehlvorstellungen:

| # | Fehlvorstellung | Quelle |
|---|---|---|
| 1–2 | Repräsentativität; Inkonsistenz zwischen „wahrscheinlichste“ und „unwahrscheinlichste“ Münzfolge | Konold et al. (1993); Kahneman & Tversky (1972) |
| 3 | Spielerfehlschluss (Roulette) | „Monte-Carlo-Fehlschluss“ |
| 4 | Gleichwahrscheinlichkeitsannahme (zwei Würfel) | Lecoutre (1992) |
| 5 | Vernachlässigung des Stichprobenumfangs (Krankenhausproblem) | Kahneman & Tversky (1972) |
| 6 | Fehlschluss der Zeitachse (Urne, bedingte Wahrscheinlichkeit) | Falk (1986) |
| 7 | Basisratenvernachlässigung (Mammografie, Zahleneingabe) | Eddy (1982); Gigerenzer & Hoffrage (1995) |
| 8 | Outcome-Approach (Regenwahrscheinlichkeit) | Konold (1989) |

Tipp: Frage 1 nicht auflösen, sondern mit **Weiter ohne Lösung** direkt zu Frage 2 gehen. Die Erklärung von Frage 2 deckt beide ab.

```text
# Titel des Fragensets

## Eine faire Münze zeigte fünfmal „Kopf“. Was ist beim sechsten Wurf wahrscheinlicher?
- [ ] Kopf
- [ ] Zahl
- [x] Beides gleich wahrscheinlich
zeit: 30
sicherheit: ja
erklärung: Die Würfe sind unabhängig (Spielerfehlschluss).

## Wie viele Personen braucht man, damit ein gemeinsamer Geburtstag wahrscheinlicher als 50 % ist?
zahl: 23
toleranz: 0
```

| Zeile | Bedeutung |
|---|---|
| `# Titel` | beginnt ein neues Fragenset |
| `## Text` | beginnt eine Frage; weitere Textzeilen darunter gehören zur Frage |
| `- [x] …` / `- [ ] …` | richtige / falsche Antwort (bis zu 8). Ohne `[x]` ist die Frage eine Umfrage ohne Lösung. |
| `zeit: 30` | Zeitlimit in Sekunden (`zeit: 0` = ohne Limit; sonst gilt die Einstellung beim Start) |
| `sicherheit: ja` | Sicherheitsabfrage nach der Antwort |
| `mehrfach: ja` | Mehrfachauswahl; richtig nur, wenn genau alle richtigen Optionen gewählt wurden |
| `zahl: 23` | Zahleneingabe statt Optionen; `zahl: ?` = Schätzfrage ohne Lösung |
| `toleranz: 2` | erlaubte Abweichung bei Zahlenfragen |
| `einheit: %` | Einheit bei Zahlenfragen |
| `min: 0`, `max: 100` | Bereich des Histogramms bei Zahlenfragen |
| `bild: bilder/baum.png` | Bild zur Frage (relativ zum Ordner `quiz/` oder volle URL) |
| `erklärung: …` | wird beim Auflösen am Beamer und auf den Handys gezeigt |
| `notiz: …` | nur für Lehrende: erscheint in der Vorschau vor dem Start, nicht am Beamer |
| `punkte: nein` | Frage zählt nicht für die Rangliste |

Im Text funktionieren `**fett**`, `*kursiv*`, `x^{2}` (hochgestellt) und `P_{B}(A)` (tiefgestellt).

**Wichtig:** Das Repository ist öffentlich, also kann jede Person `fragen.txt` mit allen Lösungen lesen. Wer das vermeiden möchte, fügt die Fragen vor der Veranstaltung über **„Fragen bearbeiten / einfügen …“** ein (Text einfügen oder Datei öffnen). Sie werden dann nur im eigenen Browser gespeichert.

## Punkte

Für eine richtige Antwort gibt es 500 Punkte plus bis zu 500 Punkte Schnelligkeitsbonus (bezogen auf das Zeitlimit bzw. 30 Sekunden). Gewertet wird nur die **erste** Abstimmungsrunde einer Frage. Die Werte lassen sich in [`js/config.js`](js/config.js) ändern.

## Technik und Datenschutz

- Für die Echtzeit-Verbindung braucht es einen Vermittlungs-Server. Standardmäßig werden **zwei kostenlose öffentliche MQTT-Broker gleichzeitig** genutzt (HiveMQ und EMQX). Fällt einer aus, läuft das Quiz über den anderen weiter.
- Alle Nachrichten sind **Ende-zu-Ende-verschlüsselt** (AES-GCM, Schlüssel per PBKDF2 aus dem Raum-Code abgeleitet). Die Broker sehen nur einen zufälligen Kanalnamen und verschlüsselte Daten. Der Code steht im QR-Link hinter dem `#` und wird deshalb auch nicht an GitHub übertragen.
- Gespeichert werden die Antworten **nur im Browser des Beamer-Rechners** (localStorage). „Sitzung beenden“ löscht sie dort und auf den Brokern. Vorher bei Bedarf als CSV sichern.
- Von Studierenden wird nur der selbst gewählte Spitzname übertragen; im anonymen Modus nicht einmal dieser.
- Die Bibliotheken (MQTT.js, qrcode-generator) liegen in `lib/`. Es werden keine externen CDNs, Schriften oder Tracker geladen.

### Vor dem ersten Einsatz testen

Öffentliche Broker sind kostenlos, aber ohne Verfügbarkeitsgarantie. Außerdem nutzen sie die Ports **8884** (HiveMQ) und **8084** (EMQX). Ein sehr restriktives WLAN könnte diese blockieren; über mobile Daten funktioniert es in der Regel immer. Deshalb einmal vorab im Hörsaal mit zwei, drei Handys im Uni-WLAN ausprobieren. Oben rechts am Beamer zeigt „verbunden (2/2)“, wie viele Broker erreichbar sind.

### Eigener Broker (optional)

Für mehr Verlässlichkeit lässt sich ein eigener Broker eintragen, z. B. ein kostenloser Cloud-Tarif von HiveMQ oder EMQX, oder ein Broker des Uni-Rechenzentrums. Die Adresse (`wss://…`) und ggf. Zugangsdaten kommen in [`js/config.js`](js/config.js). Zum Ausprobieren geht es auch ohne Codeänderung: `host.html?relay=wss://mein-broker.example/mqtt`. Der Parameter wird automatisch in den QR-Code übernommen.

## Lokal ausprobieren

```bash
python3 -m http.server 8000
```

Dann `http://localhost:8000/quiz/host.html` öffnen (Internetverbindung für die Broker nötig). Mehrere Handys lassen sich mit weiteren Browserfenstern bzw. privaten Fenstern simulieren.

## Dateien

| Datei | Inhalt |
|---|---|
| `host.html`, `js/host.js` | Steuerung und Beamer-Ansicht |
| `index.html`, `js/player.js` | Handy-Ansicht |
| `js/common.js` | Verschlüsselung, Verbindung, Fragen-Format |
| `js/config.js` | Broker und Punkte |
| `fragen.txt` | Fragensets |
| `quiz.css` | Gestaltung |
| `lib/` | mitgelieferte Bibliotheken (MIT-Lizenz, siehe `lib/LICENSES.md`) |

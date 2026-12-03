// Einstellungen für das Live-Quiz.
//
// Das Quiz läuft komplett im Browser (GitHub Pages). Für die Echtzeit-Verbindung
// zwischen Beamer-Rechner und Handys braucht es einen Vermittlungs-Server
// (MQTT-Broker). Standardmäßig werden zwei kostenlose öffentliche Broker
// gleichzeitig genutzt; fällt einer aus, läuft das Quiz über den anderen weiter.
// Alle Nachrichten sind Ende-zu-Ende-verschlüsselt (AES-GCM), die Broker sehen
// nur unlesbare Daten.
//
// Eigener Broker (z. B. kostenloser Cloud-Tarif von HiveMQ oder EMQX):
// einfach die Liste unten ersetzen. Die Adresse muss mit wss:// beginnen.

export const BROKERS = [
  { name: 'HiveMQ', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { name: 'EMQX', url: 'wss://broker.emqx.io:8084/mqtt' },
];

// Optionale Zugangsdaten, falls ein eigener Broker sie verlangt.
// Achtung: Das Repository ist öffentlich – nur Zugänge eintragen, die
// ausschließlich für dieses Quiz angelegt wurden.
export const BROKER_USERNAME = '';
export const BROKER_PASSWORD = '';

// Punkte pro richtiger Antwort: Grundpunkte + Schnelligkeitsbonus.
export const POINTS_BASE = 500;
export const POINTS_SPEED = 500;
// Bezugszeit für den Schnelligkeitsbonus bei Fragen ohne Zeitlimit (Sekunden).
export const SPEED_REFERENCE_SECONDS = 30;

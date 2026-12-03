// Gemeinsame Bausteine für Lehrenden- und Studierendenansicht:
// Raum-Code, Verschlüsselung, Verbindung über MQTT, Fragen-Parser, Formatierung.

import { BROKERS, BROKER_USERNAME, BROKER_PASSWORD } from './config.js';

// ---------------------------------------------------------------------------
// Kleine Hilfsfunktionen
// ---------------------------------------------------------------------------

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function randomHex(bytes = 8) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Sehr kleine Inline-Formatierung für Fragetexte:
// **fett**, *kursiv*, `Code`, x^{2} (hoch), a_{n} (tief), Zeilenumbrüche.
export function fmt(text) {
  let h = escapeHtml(text);
  h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
  h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  h = h.replace(/\^\{([^}]*)\}/g, '<sup>$1</sup>');
  h = h.replace(/_\{([^}]*)\}/g, '<sub>$1</sub>');
  h = h.replace(/(\d) (%|‰)/g, '$1\u00a0$2'); // „50 %“ nicht umbrechen
  h = h.replace(/\n/g, '<br>');
  return h;
}

const numberFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });
export function fmtNum(x) {
  return Number.isFinite(x) ? numberFormat.format(x) : '–';
}

// Für Kennzahlen (Mittelwert, Median): sinnvoll gerundet.
export function fmtStat(x) {
  if (!Number.isFinite(x)) return '–';
  const digits = Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2;
  return new Intl.NumberFormat('de-DE', { maximumFractionDigits: digits }).format(x);
}

// Akzeptiert „3,5“, „3.5“, „1.000,5“, „ 12 % “ usw.
export function parseNumber(s) {
  if (typeof s === 'number') return s;
  let t = String(s ?? '').trim().replace(/[\s%€]/g, '');
  if (!t) return NaN;
  if (t.includes(',') && t.includes('.')) t = t.replace(/\./g, '').replace(',', '.');
  else if (t.includes(',')) t = t.replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
  return Number(t);
}

export const LETTERS = 'ABCDEFGH';
export const CONF_LABELS = { 1: 'geraten', 2: 'eher sicher', 3: 'sehr sicher' };

// ---------------------------------------------------------------------------
// Raum-Code
// ---------------------------------------------------------------------------

// 32 gut unterscheidbare Zeichen (kein 0/O, 1/I) → 8 Zeichen = 40 Bit.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;

export function newCode() {
  return [...crypto.getRandomValues(new Uint8Array(CODE_LENGTH))]
    .map((b) => CODE_ALPHABET[b & 31])
    .join('');
}

export function normalizeCode(s) {
  const c = String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== CODE_LENGTH) return null;
  return [...c].every((ch) => CODE_ALPHABET.includes(ch)) ? c : null;
}

export function prettyCode(c) {
  return c ? `${c.slice(0, 4)}-${c.slice(4)}` : '';
}

// Aus dem Code werden per PBKDF2 der AES-Schlüssel und der (geheime) Kanalname
// abgeleitet. Die Broker sehen nur den Kanalnamen und verschlüsselte Daten.
export async function deriveRoom(code) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('lernmaterial-live-quiz/v1'), iterations: 100000 },
      base,
      384,
    ),
  );
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const topicId = [...bits.slice(32, 48)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { key, topic: `lmquiz/v1/${topicId}` };
}

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function encryptObj(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))),
  );
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return bytesToB64(out);
}

export async function decryptObj(key, b64) {
  const bytes = b64ToBytes(b64);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  return JSON.parse(new TextDecoder().decode(pt));
}

// ---------------------------------------------------------------------------
// Broker-Auswahl
// ---------------------------------------------------------------------------

// Mit ?relay=wss://a/mqtt,wss://b/mqtt lassen sich andere Broker nutzen
// (z. B. für Tests). Die Lehrendenansicht gibt den Parameter im QR-Code weiter.
export function relayOverride() {
  const p = new URLSearchParams(location.search).get('relay');
  if (!p) return null;
  const urls = p.split(',').map((u) => u.trim()).filter((u) => /^wss?:\/\//.test(u));
  return urls.length ? urls : null;
}

export function brokerUrls() {
  return relayOverride() || BROKERS.map((b) => b.url);
}

// ---------------------------------------------------------------------------
// Relay: verschlüsselter Publish/Subscribe über mehrere Broker gleichzeitig
// ---------------------------------------------------------------------------

export class Relay {
  constructor({ urls, topic, key, onStatus }) {
    this.urls = urls;
    this.topic = topic;
    this.key = key;
    this.onStatus = onStatus || (() => {});
    this.clients = [];
    this.handlers = new Map();
    this.seen = new Set();
    this.seenOrder = [];
    this._wake = () => {
      if (!document.hidden) this.reconnectStale();
    };
  }

  on(sub, handler) {
    this.handlers.set(sub, handler);
    return this;
  }

  start() {
    const mqttLib = window.mqtt;
    if (!mqttLib) throw new Error('MQTT-Bibliothek nicht geladen');
    const topics = [...this.handlers.keys()].map((s) => `${this.topic}/${s}`);
    this.clients = this.urls.map((url) => {
      const client = mqttLib.connect(url, {
        clientId: `lmq_${randomHex(8)}`,
        clean: true,
        keepalive: 30,
        reconnectPeriod: 2500,
        connectTimeout: 10000,
        protocolVersion: 4,
        resubscribe: true,
        username: BROKER_USERNAME || undefined,
        password: BROKER_PASSWORD || undefined,
      });
      let subscribed = false;
      client.on('connect', () => {
        if (!subscribed && topics.length) {
          subscribed = true;
          client.subscribe(topics, { qos: 1 });
        }
        this.emitStatus();
      });
      client.on('close', () => this.emitStatus());
      client.on('offline', () => this.emitStatus());
      client.on('error', (err) => console.warn('[relay]', url, err?.message || err));
      client.on('message', (topic, payload) => this.handleMessage(topic, payload));
      return client;
    });
    document.addEventListener('visibilitychange', this._wake);
    window.addEventListener('online', this._wake);
    this.emitStatus();
  }

  reconnectStale() {
    for (const c of this.clients) {
      if (!c.connected && !c.reconnecting && !c.disconnecting) {
        try {
          c.reconnect();
        } catch (e) {
          console.warn(e);
        }
      }
    }
  }

  status() {
    return { connected: this.clients.filter((c) => c.connected).length, total: this.clients.length };
  }

  emitStatus() {
    this.onStatus(this.status());
  }

  remember(id) {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > 5000) this.seen.delete(this.seenOrder.shift());
    return true;
  }

  async handleMessage(topic, payload) {
    if (!payload || !payload.length) return; // gelöschte „retained“-Nachricht
    const sub = topic.slice(this.topic.length + 1);
    const handler = this.handlers.get(sub);
    if (!handler) return;
    let obj;
    try {
      obj = await decryptObj(this.key, new TextDecoder().decode(payload));
    } catch {
      return; // nicht für uns oder manipuliert
    }
    if (!obj || typeof obj !== 'object') return;
    if (obj._m && !this.remember(obj._m)) return; // Duplikat (kommt über beide Broker)
    try {
      handler(obj);
    } catch (e) {
      console.error(e);
    }
  }

  async publish(sub, obj, { retain = false, qos = 1 } = {}) {
    const msg = { ...obj, _m: randomHex(8) };
    this.remember(msg._m);
    const payload = await encryptObj(this.key, msg);
    for (const c of this.clients) c.publish(`${this.topic}/${sub}`, payload, { qos, retain });
  }

  clearRetained(sub) {
    for (const c of this.clients) c.publish(`${this.topic}/${sub}`, '', { qos: 1, retain: true });
  }

  close() {
    document.removeEventListener('visibilitychange', this._wake);
    window.removeEventListener('online', this._wake);
    for (const c of this.clients) c.end(false);
    this.clients = [];
  }
}

// ---------------------------------------------------------------------------
// Fragen-Parser (Format siehe fragen.txt / README.md)
// ---------------------------------------------------------------------------

const YES = /^(ja|j|yes|y|true|an|1)$/i;
const KEY_RE = /^(zeit|sicherheit|mehrfach|zahl|toleranz|einheit|bild|erklärung|erklaerung|notiz|punkte|min|max)\s*:\s*(.*)$/i;
const OPT_RE = /^\s*([-+*])\s+(?:\[( |x|X)\]\s*)?(.*)$/;

export function parseQuestions(raw) {
  // HTML-Kommentare entfernen, Zeilennummern bleiben erhalten
  const text = String(raw ?? '').replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ''));
  const lines = text.split(/\r?\n/);
  const sets = [];
  const warnings = [];
  let set = null;
  let q = null;

  const finishQuestion = () => {
    if (!q) return;
    if (q.type === 'wahl') {
      if (q.options.length < 2) {
        warnings.push(`Zeile ${q.line}: Frage „${short(q.text)}“ hat weniger als zwei Antwortmöglichkeiten und wird übersprungen.`);
        q = null;
        return;
      }
      if (q.options.length > LETTERS.length) {
        warnings.push(`Zeile ${q.line}: Mehr als ${LETTERS.length} Antworten – überzählige werden ignoriert.`);
        q.options = q.options.slice(0, LETTERS.length);
      }
    }
    q.text = q.text.trim();
    set.questions.push(q);
    q = null;
  };

  const ensureSet = () => {
    if (!set) {
      set = { title: 'Fragen', questions: [] };
      sets.push(set);
    }
  };

  lines.forEach((line, idx) => {
    const ln = idx + 1;
    const trimmed = line.trim();
    if (/^#\s+/.test(trimmed)) {
      finishQuestion();
      set = { title: trimmed.replace(/^#\s+/, '').trim(), questions: [] };
      sets.push(set);
      return;
    }
    if (/^##\s+/.test(trimmed)) {
      finishQuestion();
      ensureSet();
      q = {
        line: ln,
        text: trimmed.replace(/^##\s+/, ''),
        type: 'wahl',
        options: [],
        multi: false,
        conf: false,
        limit: null,
        img: '',
        expl: '',
        note: '',
        points: true,
        value: null,
        tol: 0,
        unit: '',
        min: null,
        max: null,
      };
      return;
    }
    if (!q || !trimmed) return; // Text vor der ersten Frage ist Beschreibung
    const opt = line.match(OPT_RE);
    if (opt && opt[3].trim()) {
      q.options.push({ text: opt[3].trim(), correct: opt[1] === '+' || /x/i.test(opt[2] || '') });
      return;
    }
    const kv = trimmed.match(KEY_RE);
    if (kv) {
      const key = kv[1].toLowerCase();
      const val = kv[2].trim();
      switch (key) {
        case 'zeit': {
          const n = parseInt(val, 10);
          q.limit = Number.isFinite(n) && n > 0 ? n : 0; // 0 = ausdrücklich ohne Zeitlimit
          break;
        }
        case 'sicherheit':
          q.conf = YES.test(val);
          break;
        case 'mehrfach':
          q.multi = YES.test(val);
          break;
        case 'punkte':
          q.points = !/^(nein|n|no|false|aus|0)$/i.test(val);
          break;
        case 'zahl': {
          q.type = 'zahl';
          const n = parseNumber(val);
          q.value = Number.isFinite(n) ? n : null;
          if (val && val !== '?' && !Number.isFinite(n)) warnings.push(`Zeile ${ln}: „zahl: ${val}“ ist keine Zahl – wird als Schätzfrage ohne Lösung behandelt.`);
          break;
        }
        case 'toleranz': {
          const n = parseNumber(val);
          q.tol = Number.isFinite(n) ? Math.abs(n) : 0;
          break;
        }
        case 'min':
        case 'max': {
          const n = parseNumber(val);
          q[key] = Number.isFinite(n) ? n : null;
          break;
        }
        case 'einheit':
          q.unit = val;
          break;
        case 'bild':
          q.img = val;
          break;
        case 'notiz':
          q.note = q.note ? `${q.note}\n${val}` : val;
          break;
        default:
          q.expl = q.expl ? `${q.expl}\n${val}` : val;
      }
      return;
    }
    q.text += `\n${trimmed}`;
  });
  finishQuestion();

  for (const s of sets) {
    for (const qq of s.questions) {
      if (qq.type === 'zahl' && qq.options.length) {
        warnings.push(`Zeile ${qq.line}: Zahlenfrage hat zusätzlich Antwortoptionen – diese werden ignoriert.`);
        qq.options = [];
      }
    }
  }
  return { sets: sets.filter((s) => s.questions.length), warnings };
}

function short(t) {
  const s = String(t).replace(/\s+/g, ' ');
  return s.length > 50 ? `${s.slice(0, 47)}…` : s;
}

export function hasSolution(q) {
  if (!q) return false;
  if (q.type === 'zahl') return Number.isFinite(q.value);
  return q.options.some((o) => o.correct);
}

// Ist eine Antwort richtig? true / false / null (keine Lösung hinterlegt)
export function isCorrect(q, answer) {
  if (!hasSolution(q) || answer == null) return null;
  if (q.type === 'zahl') return Math.abs(Number(answer) - q.value) <= q.tol + 1e-9;
  const chosen = [...new Set(answer)].sort();
  const correct = q.options.map((o, i) => (o.correct ? i : -1)).filter((i) => i >= 0);
  if (q.multi) return chosen.length === correct.length && chosen.every((c, i) => c === correct[i]);
  return chosen.length === 1 && correct.includes(chosen[0]);
}

// ---------------------------------------------------------------------------
// QR-Code als SVG
// ---------------------------------------------------------------------------

export function qrSvg(text, { margin = 2 } = {}) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin},${r + margin}h1v1h-1z`;
  }
  const size = n + margin * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR-Code zum Mitmachen"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
}

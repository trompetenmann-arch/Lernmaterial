// Lehrendenansicht: Fragen steuern, QR-Code zeigen, Ergebnisse auswerten.

import { POINTS_BASE, POINTS_SPEED, SPEED_REFERENCE_SECONDS } from './config.js';
import {
  $,
  escapeHtml,
  fmt,
  fmtNum,
  fmtStat,
  LETTERS,
  CONF_LABELS,
  newCode,
  prettyCode,
  deriveRoom,
  Relay,
  brokerUrls,
  relayOverride,
  parseQuestions,
  hasSolution,
  isCorrect,
  qrSvg,
} from './common.js';

const STORE = 'lmquiz-host-session-v1';
const CUSTOM = 'lmquiz-custom-questions-v1';
const LATE_GRACE_MS = 1500;

let S = null; // laufende Sitzung (wird in localStorage gesichert)
let relay = null;
let tickTimer = null;
let saveTimer = null;
let receiptTimer = null;
let heartbeatTimer = null;
let helloTimer = null;
const pendingReceipts = { p: new Set(), j: new Set() };

let sets = [];
let source = 'repo';
let repoText = '';
let editorText = '';

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

init();

async function init() {
  bindSetup();
  bindStage();
  showResumeBanner();
  try {
    const res = await fetch('fragen.txt', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.statusText);
    repoText = await res.text();
  } catch {
    repoText = '';
  }
  const custom = localStorage.getItem(CUSTOM);
  if (custom) useText(custom, 'custom');
  else useText(repoText, 'repo');
}

// ---------------------------------------------------------------------------
// Einrichtung
// ---------------------------------------------------------------------------

function useText(text, src) {
  const { sets: parsed, warnings } = parseQuestions(text);
  sets = parsed;
  source = src;
  editorText = text;
  const sel = $('#set-select');
  sel.innerHTML = sets.length
    ? sets.map((s, i) => `<option value="${i}">${escapeHtml(s.title)} (${s.questions.length} Fragen)</option>`).join('')
    : '<option value="">– keine Fragen gefunden –</option>';
  $('#source-info').innerHTML =
    src === 'custom'
      ? 'Quelle: <b>eigene Fragen</b> (nur in diesem Browser gespeichert) · <button type="button" class="linkbtn" id="use-repo">fragen.txt verwenden</button>'
      : repoText
        ? 'Quelle: <b>fragen.txt</b> aus dem Repository'
        : 'Quelle: <b>fragen.txt</b> konnte nicht geladen werden. Fragen über „Fragen bearbeiten“ einfügen.';
  $('#use-repo')?.addEventListener('click', () => {
    localStorage.removeItem(CUSTOM);
    useText(repoText, 'repo');
  });
  $('#parse-warnings').innerHTML = warnings.length
    ? `<details><summary>${warnings.length} Hinweis(e) zum Fragenformat</summary><ul>${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></details>`
    : '';
  renderPreview();
}

function selectedSet() {
  return sets[Number($('#set-select').value)] || null;
}

function renderPreview() {
  const set = selectedSet();
  $('#btn-start').disabled = !set;
  if (!set) {
    $('#preview').innerHTML = '';
    return;
  }
  const defLimit = Number($('#opt-time').value) || 0;
  const confAll = $('#opt-conf').checked;
  $('#preview').innerHTML = set.questions
    .map((q, i) => {
      const lim = effectiveLimit(q, defLimit);
      const kind = q.type === 'zahl' ? 'Zahl' : q.multi ? 'Mehrfachauswahl' : 'Einfachauswahl';
      const tags = [
        `<span class="tag">${kind}</span>`,
        hasSolution(q) ? '<span class="tag ok">mit Lösung</span>' : '<span class="tag">Umfrage</span>',
        lim ? `<span class="tag">⏱ ${lim} s</span>` : '',
        q.conf || confAll ? '<span class="tag">Sicherheit</span>' : '',
        q.img ? '<span class="tag">Bild</span>' : '',
      ].join('');
      const opts =
        q.type === 'zahl'
          ? `<div class="pv-opts">Lösung: ${Number.isFinite(q.value) ? `${fmtNum(q.value)}${q.tol ? ` ± ${fmtNum(q.tol)}` : ''} ${escapeHtml(q.unit)}` : '–'}</div>`
          : `<ol class="pv-opts" type="A">${q.options.map((o) => `<li class="${o.correct ? 'ok' : ''}">${fmt(o.text)}${o.correct ? ' ✓' : ''}</li>`).join('')}</ol>`;
      const note = q.note ? `<div class="pv-note">Notiz: ${fmt(q.note)}</div>` : '';
      return `<li><div class="pv-head"><span class="pv-num">${i + 1}</span><div class="pv-text">${fmt(q.text)}</div></div><div class="pv-tags">${tags}</div>${opts}${note}</li>`;
    })
    .join('');
}

function bindSetup() {
  $('#set-select').addEventListener('change', renderPreview);
  $('#opt-time').addEventListener('change', renderPreview);
  $('#opt-conf').addEventListener('change', renderPreview);
  $('#btn-start').addEventListener('click', startSession);
  $('#btn-edit').addEventListener('click', () => {
    $('#editor-text').value = editorText;
    $('#editor-msg').textContent = '';
    $('#editor').hidden = false;
    $('#editor-text').focus();
  });
  $('#editor-close').addEventListener('click', () => ($('#editor').hidden = true));
  $('#editor-apply').addEventListener('click', () => {
    const text = $('#editor-text').value;
    const { sets: parsed, warnings } = parseQuestions(text);
    if (!parsed.length) {
      $('#editor-msg').textContent = 'Keine gültige Frage gefunden. Jede Frage beginnt mit „## “ und braucht mindestens zwei Antworten (oder „zahl:“).';
      return;
    }
    localStorage.setItem(CUSTOM, text);
    useText(text, 'custom');
    $('#editor').hidden = true;
    if (warnings.length) $('#parse-warnings details')?.setAttribute('open', '');
  });
  $('#editor-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) $('#editor-text').value = await file.text();
    e.target.value = '';
  });
  $('#editor-reset').addEventListener('click', () => {
    $('#editor-text').value = repoText;
  });
}

function showResumeBanner() {
  const saved = loadSaved();
  const box = $('#resume');
  if (!saved) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  $('#resume-info').innerHTML = `<b>${escapeHtml(saved.title)}</b> · Code ${prettyCode(saved.code)} · ${phaseLabel(saved)} · ${Object.keys(saved.players || {}).length} Teilnehmende`;
  $('#resume-go').onclick = () => resumeSession(saved);
  $('#resume-drop').onclick = async () => {
    if (!confirm('Die gespeicherte Sitzung verwerfen? Die Antworten gehen dabei verloren (vorher ggf. als CSV sichern).')) return;
    await clearRemote(saved);
    localStorage.removeItem(STORE);
    box.hidden = true;
  };
  $('#resume-csv').onclick = () => downloadCsv(saved);
}

function phaseLabel(s) {
  const n = s.questions.length;
  switch (s.phase) {
    case 'lobby':
      return 'Warteraum';
    case 'frage':
      return `Frage ${s.qi + 1}/${n} läuft`;
    case 'ergebnis':
    case 'loesung':
      return `Frage ${s.qi + 1}/${n}`;
    case 'rangliste':
      return `Rangliste nach Frage ${s.qi + 1}`;
    case 'ende':
      return 'abgeschlossen';
    default:
      return '';
  }
}

// ---------------------------------------------------------------------------
// Sitzung
// ---------------------------------------------------------------------------

async function startSession() {
  const set = selectedSet();
  if (!set) return;
  const old = loadSaved();
  if (old && !confirm('Es gibt noch eine gespeicherte Sitzung. Diese wird durch die neue ersetzt. Fortfahren?')) return;
  if (old) await clearRemote(old);
  S = {
    code: newCode(),
    urls: brokerUrls(),
    override: relayOverride(),
    title: set.title,
    questions: set.questions,
    settings: {
      lb: $('#opt-lb').checked,
      confAll: $('#opt-conf').checked,
      defLimit: Number($('#opt-time').value) || 0,
    },
    v: 0,
    phase: 'lobby',
    qi: -1,
    round: 0,
    openedAt: 0,
    deadline: null,
    closedAt: 0,
    players: {},
    kicked: [],
    answers: {},
    rounds: {},
    roundMeta: {},
    gainedBy: {},
    startedAt: Date.now(),
  };
  saveNow();
  await connect();
  showStage();
  publishState();
}

async function resumeSession(saved) {
  S = saved;
  await connect();
  showStage();
  if (S.phase === 'frage' && S.deadline && Date.now() > S.deadline) closeVoting();
  else publishState();
}

async function connect() {
  const { key, topic } = await deriveRoom(S.code);
  relay = new Relay({ urls: S.urls, topic, key, onStatus: renderConn });
  relay.on('a', onAnswer).on('j', onJoin).on('h', onHello);
  relay.start();
  clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(republishState, 30000);
  clearInterval(receiptTimer);
  receiptTimer = setInterval(flushReceipts, 600);
  clearInterval(tickTimer);
  tickTimer = setInterval(tick, 250);
}

async function clearRemote(s) {
  try {
    const { key, topic } = await deriveRoom(s.code);
    const r = new Relay({ urls: s.urls || brokerUrls(), topic, key });
    r.start();
    await new Promise((res) => setTimeout(res, 1200));
    r.clearRetained('s');
    await new Promise((res) => setTimeout(res, 800));
    r.close();
  } catch (e) {
    console.warn(e);
  }
}

async function endSession() {
  if (!confirm('Sitzung wirklich beenden? Die Ergebnisse werden aus diesem Browser gelöscht (vorher ggf. „CSV“ sichern).')) return;
  clearInterval(tickTimer);
  clearInterval(receiptTimer);
  clearInterval(heartbeatTimer);
  if (relay) {
    relay.clearRetained('s');
    const r = relay;
    relay = null;
    setTimeout(() => r.close(), 800);
  }
  S = null;
  localStorage.removeItem(STORE);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('#stage').hidden = true;
  $('#setup').hidden = false;
  showResumeBanner();
}

function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null');
    return s && s.code && Array.isArray(s.questions) ? s : null;
  } catch {
    return null;
  }
}

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (S) localStorage.setItem(STORE, JSON.stringify(S));
}

function saveSoon() {
  if (!saveTimer) saveTimer = setTimeout(saveNow, 400);
}

window.addEventListener('beforeunload', () => {
  if (S) saveNow();
});

// ---------------------------------------------------------------------------
// Ablauf
// ---------------------------------------------------------------------------

function effectiveLimit(q, defLimit = S?.settings.defLimit || 0) {
  if (q.limit === 0) return 0;
  return q.limit || defLimit || 0;
}

function confFor(q) {
  return !!(q.conf || S.settings.confAll);
}

const curQ = () => S.questions[S.qi];
const answersOf = (qi, r) => S.answers[`${qi}:${r}`] || {};

function startQuestion(qi) {
  if (qi < 0 || qi >= S.questions.length) return;
  const q = S.questions[qi];
  const round = (S.rounds[qi] || 0) + 1;
  S.rounds[qi] = round;
  S.qi = qi;
  S.round = round;
  S.phase = 'frage';
  S.openedAt = Date.now();
  const lim = effectiveLimit(q);
  S.deadline = lim ? S.openedAt + lim * 1000 : null;
  S.answers[`${qi}:${round}`] = {};
  S.roundMeta[`${qi}:${round}`] = { openedAt: S.openedAt, limit: lim };
  publishState();
  render();
}

function closeVoting() {
  S.phase = 'ergebnis';
  S.closedAt = Date.now();
  S.deadline = null;
  publishState();
  render();
}

function revote() {
  startQuestion(S.qi);
}

function showSolution() {
  awardPoints(S.qi);
  S.phase = 'loesung';
  publishState();
  render();
}

function showLeaderboard() {
  S.phase = 'rangliste';
  publishState();
  render();
}

function finish() {
  S.phase = 'ende';
  S.deadline = null;
  publishState();
  render();
}

// Punkte gibt es nur für die erste Abstimmungsrunde einer Frage.
function awardPoints(qi) {
  if (S.gainedBy[qi]) return;
  const q = S.questions[qi];
  const gained = {};
  if (q.points && hasSolution(q)) {
    const meta = S.roundMeta[`${qi}:1`] || { limit: 0 };
    const refMs = (meta.limit || SPEED_REFERENCE_SECONDS) * 1000;
    for (const [p, a] of Object.entries(answersOf(qi, 1))) {
      if (isCorrect(q, a.a)) {
        const frac = Math.min(1, Math.max(0, 1 - a.t / refMs));
        gained[p] = POINTS_BASE + Math.round(POINTS_SPEED * frac);
      } else gained[p] = 0;
    }
  }
  S.gainedBy[qi] = gained;
}

function ranking(s = S) {
  const list = Object.entries(s.players).map(([p, pl]) => {
    let score = 0;
    for (const g of Object.values(s.gainedBy)) score += g[p] || 0;
    return { p, name: pl.n, score };
  });
  list.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de'));
  let rank = 0;
  let prev = null;
  list.forEach((e, i) => {
    if (e.score !== prev) {
      rank = i + 1;
      prev = e.score;
    }
    e.rank = rank;
  });
  return list;
}

function tick() {
  if (!S) return;
  if (S.phase === 'frage' && S.deadline) {
    const rest = S.deadline - Date.now();
    const el = $('#timer');
    if (el) {
      const sec = Math.max(0, Math.ceil(rest / 1000));
      el.querySelector('.timer-num').textContent = sec;
      const lim = S.roundMeta[`${S.qi}:${S.round}`]?.limit || 1;
      el.style.setProperty('--frac', Math.max(0, rest / (lim * 1000)).toFixed(3));
      el.classList.toggle('urgent', sec <= 5);
    }
    if (rest <= 0) closeVoting();
  }
}

// ---------------------------------------------------------------------------
// Nachrichten
// ---------------------------------------------------------------------------

function cleanName(n) {
  return String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);
}

function addPlayer(p, n) {
  if (!p || typeof p !== 'string' || p.length > 40 || S.kicked.includes(p)) return false;
  const name = cleanName(n) || `Gast ${p.slice(0, 3).toUpperCase()}`;
  const isNew = !S.players[p];
  if (isNew || S.players[p].n !== name) {
    S.players[p] = { n: name, t: S.players[p]?.t || Date.now() };
    saveSoon();
  }
  return isNew;
}

function onJoin(msg) {
  if (!S || !msg.p) return;
  if (S.kicked.includes(msg.p)) return;
  addPlayer(msg.p, msg.n);
  pendingReceipts.j.add(msg.p);
  if (S.phase === 'lobby') renderView();
  renderCount();
}

function onAnswer(msg) {
  if (!S) return;
  const { p, q: qi, r } = msg;
  if (!p || S.kicked.includes(p)) return;
  addPlayer(p, msg.n);
  if (qi !== S.qi || r !== S.round) {
    if (answersOf(qi, r)[p]) pendingReceipts.p.add(p);
    return;
  }
  const bucket = (S.answers[`${qi}:${r}`] ||= {});
  if (bucket[p]) {
    pendingReceipts.p.add(p);
    return;
  }
  const open = S.phase === 'frage' || (S.phase === 'ergebnis' && Date.now() - S.closedAt < LATE_GRACE_MS);
  if (!open) return;
  const q = curQ();
  let a;
  if (q.type === 'zahl') {
    a = Number(msg.a);
    if (!Number.isFinite(a)) return;
  } else {
    if (!Array.isArray(msg.a)) return;
    a = [...new Set(msg.a.map(Number))].filter((i) => Number.isInteger(i) && i >= 0 && i < q.options.length).sort();
    if (!a.length || (!q.multi && a.length !== 1)) return;
  }
  const s = [1, 2, 3].includes(msg.s) ? msg.s : null;
  bucket[p] = { a, s, t: Date.now() - S.openedAt };
  pendingReceipts.p.add(p);
  saveSoon();
  if (S.phase === 'frage') renderLiveCount();
  else renderView();
  renderCount();
}

function flushReceipts() {
  if (!relay || !S) return;
  if (!pendingReceipts.p.size && !pendingReceipts.j.size) return;
  relay.publish('r', { q: S.qi, r: S.round, p: [...pendingReceipts.p], j: [...pendingReceipts.j] }, { qos: 0 });
  pendingReceipts.p.clear();
  pendingReceipts.j.clear();
}

function publicState() {
  const st = { v: S.v, ph: S.phase, ti: S.title, n: S.questions.length, lb: S.settings.lb, k: S.kicked, ts: Date.now() };
  if (['frage', 'ergebnis', 'loesung'].includes(S.phase)) {
    const q = curQ();
    st.q = {
      i: S.qi,
      r: S.round,
      ty: q.type,
      tx: q.text,
      o: q.type === 'wahl' ? q.options.map((o) => o.text) : undefined,
      m: q.multi,
      c: confFor(q),
      u: q.unit,
      im: q.img ? new URL(q.img, location.href).href : '',
      l: S.roundMeta[`${S.qi}:${S.round}`]?.limit || 0,
    };
    if (S.phase === 'frage' && S.deadline) st.q.rest = Math.max(0, S.deadline - Date.now());
    if (S.phase === 'loesung') {
      st.sol = q.type === 'zahl' ? { val: q.value, tol: q.tol } : { c: q.options.map((o, i) => (o.correct ? i : -1)).filter((i) => i >= 0) };
      st.sol.ex = q.expl;
      st.sol.pts = q.points && hasSolution(q);
    }
  }
  if (S.settings.lb && ['loesung', 'rangliste', 'ende'].includes(S.phase)) {
    const total = Object.keys(S.players).length;
    const g = S.phase === 'loesung' ? S.gainedBy[S.qi] || {} : {};
    st.sc = {};
    for (const e of ranking()) st.sc[e.p] = [e.score, e.rank, g[e.p] ?? null];
    st.np = total;
  }
  return st;
}

// Handys melden sich beim (Wieder-)Verbinden mit „h“ – dann den aktuellen
// Stand erneut senden (gebündelt), auch falls ein Broker keine
// „retained“-Nachrichten speichert.
function onHello() {
  if (!S || helloTimer) return;
  helloTimer = setTimeout(() => {
    helloTimer = null;
    republishState();
  }, 1200);
}

function republishState() {
  if (S && relay) relay.publish('s', publicState(), { retain: true });
}

function publishState() {
  if (!S) return;
  S.v += 1;
  saveNow();
  relay?.publish('s', publicState(), { retain: true });
}

function kick(p) {
  const pl = S.players[p];
  if (!pl) return;
  if (!confirm(`„${pl.n}“ aus dem Quiz entfernen? Die Person kann mit einem anderen Namen erneut beitreten.`)) return;
  S.kicked.push(p);
  delete S.players[p];
  publishState();
  render();
}

// ---------------------------------------------------------------------------
// Darstellung
// ---------------------------------------------------------------------------

function joinUrl(s = S) {
  const u = new URL('./', location.href);
  if (s.override) u.searchParams.set('relay', s.override.join(','));
  u.hash = s.code;
  return u.href;
}

function shortUrl() {
  const u = new URL('./', location.href);
  return `${u.host}${u.pathname}`.replace(/\/$/, '');
}

function showStage() {
  $('#setup').hidden = true;
  $('#stage').hidden = false;
  $('#qr-overlay-code').textContent = prettyCode(S.code);
  $('#qr-overlay-url').textContent = shortUrl();
  $('#qr-overlay-qr').innerHTML = qrSvg(joinUrl());
  render();
}

function render() {
  if (!S) return;
  renderTop();
  renderView();
  renderControls();
}

function renderTop() {
  $('#top-title').textContent = S.title;
  $('#top-join').innerHTML = `Mitmachen: <b>${escapeHtml(shortUrl())}</b> · Code <b class="mono">${prettyCode(S.code)}</b>`;
  $('#top-join').hidden = S.phase === 'lobby';
  renderCount();
}

function renderCount() {
  if (!S) return;
  $('#top-count').textContent = `👥 ${Object.keys(S.players).length}`;
}

function renderConn({ connected, total }) {
  const el = $('#top-conn');
  if (!el) return;
  el.className = `conn ${connected === total ? 'ok' : connected ? 'warn' : 'bad'}`;
  el.textContent = connected ? `● verbunden (${connected}/${total})` : '● keine Verbindung';
  el.title = connected
    ? `Mit ${connected} von ${total} Vermittlungs-Servern verbunden.`
    : 'Keine Verbindung zu den Vermittlungs-Servern. Internetverbindung prüfen.';
}

function renderView() {
  renderViewContent();
  fitView();
  $('#view').querySelectorAll('img').forEach((img) => {
    if (!img.complete) img.addEventListener('load', fitView, { once: true });
  });
}

// Inhalt notfalls verkleinern, damit am Beamer nichts gescrollt werden muss.
function fitView() {
  const v = $('#view');
  const el = v.firstElementChild;
  if (!el) return;
  el.style.zoom = '';
  let z = 1;
  while (v.scrollHeight > v.clientHeight + 2 && z > 0.56) {
    z -= 0.04;
    el.style.zoom = z.toFixed(2);
  }
}

window.addEventListener('resize', () => {
  if (S && !$('#stage').hidden) fitView();
});

function renderViewContent() {
  const v = $('#view');
  switch (S.phase) {
    case 'lobby':
      v.innerHTML = viewLobby();
      v.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => kick(b.dataset.kick)));
      break;
    case 'frage':
      v.innerHTML = viewQuestion();
      tick();
      break;
    case 'ergebnis':
    case 'loesung':
      v.innerHTML = viewResults();
      break;
    case 'rangliste':
      v.innerHTML = viewLeaderboard();
      v.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => kick(b.dataset.kick)));
      break;
    case 'ende':
      v.innerHTML = viewEnd();
      $('#end-csv')?.addEventListener('click', () => downloadCsv(S));
      $('#end-close')?.addEventListener('click', endSession);
      v.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => kick(b.dataset.kick)));
      break;
  }
}

function viewLobby() {
  const players = Object.entries(S.players).sort((a, b) => a[1].t - b[1].t);
  const chips = S.settings.lb
    ? players.map(([p, pl]) => `<button type="button" class="chip" data-kick="${escapeHtml(p)}" title="Klicken, um diese Person zu entfernen">${escapeHtml(pl.n)}</button>`).join('')
    : '';
  return `
    <section class="lobby">
      <div class="lobby-qr">${qrSvg(joinUrl())}</div>
      <div class="lobby-info">
        <h1>${escapeHtml(S.title)}</h1>
        <ol class="join-steps">
          <li>QR-Code mit der Handykamera scannen</li>
          <li>oder <b>${escapeHtml(shortUrl())}</b> öffnen<br>und den Code <b class="mono code-big">${prettyCode(S.code)}</b> eingeben</li>
        </ol>
        <div class="player-count"><span class="big">${players.length}</span> ${players.length === 1 ? 'Person ist' : 'Personen sind'} dabei</div>
        ${S.settings.lb ? `<div class="chips">${chips}</div>${players.length ? '<p class="hint">Unpassender Name? Anklicken entfernt die Person.</p>' : ''}` : '<p class="hint">Anonymer Modus: Es werden keine Namen abgefragt.</p>'}
      </div>
    </section>`;
}

function questionHead(q, { small = false } = {}) {
  const meta = [`Frage ${S.qi + 1} / ${S.questions.length}`];
  if (S.round > 1) meta.push(`<span class="round-badge">Runde ${S.round}</span>`);
  if (q.type === 'wahl' && q.multi) meta.push('Mehrfachauswahl');
  if (q.type === 'zahl') meta.push('Zahl eingeben');
  return `
    <div class="q-meta">${meta.join(' · ')}</div>
    <h1 class="q-text ${small ? 'small' : ''} ${lengthClass(q.text)}">${fmt(q.text)}</h1>
    ${q.img ? `<img class="q-img ${small ? 'small' : ''}" src="${escapeHtml(q.img)}" alt="">` : ''}`;
}

function lengthClass(text) {
  const n = String(text).length;
  return n > 260 ? 'xlong' : n > 140 ? 'long' : '';
}

function viewQuestion() {
  const q = curQ();
  const body =
    q.type === 'zahl'
      ? `<div class="numeric-hint">Antwort als Zahl auf dem Handy eingeben${q.unit ? ` (in ${escapeHtml(q.unit)})` : ''}</div>`
      : `<div class="opts n${q.options.length}">${q.options
          .map((o, i) => `<div class="opt c${i}"><span class="letter">${LETTERS[i]}</span><span class="otext">${fmt(o.text)}</span></div>`)
          .join('')}</div>`;
  const timer = S.deadline ? `<div id="timer" class="timer"><span class="timer-num"></span></div>` : '';
  return `
    <section class="question">
      ${questionHead(q)}
      ${body}
      <div class="q-status">
        <div class="answers-count"><span class="big" id="live-count">${Object.keys(answersOf(S.qi, S.round)).length}</span> <span id="live-label">Antworten</span> <small id="live-of">von ${Object.keys(S.players).length}</small></div>
        ${S.round > 1 ? '<div class="hint">Diskutieren Sie mit Ihren Nachbar:innen und stimmen Sie erneut ab.</div>' : ''}
        ${timer}
      </div>
    </section>`;
}

function renderLiveCount() {
  const n = Object.keys(answersOf(S.qi, S.round)).length;
  const el = $('#live-count');
  if (el) el.textContent = n;
  const of = $('#live-of');
  if (of) of.textContent = `von ${Object.keys(S.players).length}`;
}

function viewResults() {
  const q = curQ();
  const solved = S.phase === 'loesung';
  const body = q.type === 'zahl' ? numericResults(q, solved) : choiceResults(q, solved);
  const cur = answersOf(S.qi, S.round);
  const nCur = Object.keys(cur).length;
  let summary = `<span><b>${nCur}</b> ${nCur === 1 ? 'Antwort' : 'Antworten'}</span>`;
  if (solved && hasSolution(q) && nCur) {
    const ok = Object.values(cur).filter((a) => isCorrect(q, a.a)).length;
    summary += `<span><b>${Math.round((100 * ok) / nCur)} %</b> richtig</span>`;
    if (S.round > 1) {
      const prev = answersOf(S.qi, S.round - 1);
      const nPrev = Object.keys(prev).length;
      if (nPrev) {
        const okPrev = Object.values(prev).filter((a) => isCorrect(q, a.a)).length;
        summary += `<span class="muted">Runde ${S.round - 1}: ${Math.round((100 * okPrev) / nPrev)} % richtig</span>`;
      }
    }
  }
  const expl = solved && q.expl ? `<div class="explanation">${fmt(q.expl)}</div>` : '';
  const cri = solved && confFor(q) && hasSolution(q) ? criTable(q) : '';
  return `
    <section class="results-view ${solved ? 'solved' : ''}">
      ${questionHead(q, { small: true })}
      <div class="res-summary">${summary}</div>
      <div class="res-layout ${cri ? 'with-side' : ''}">
        <div class="res-main">${body}</div>
        ${cri ? `<aside class="res-side">${cri}${expl}</aside>` : ''}
      </div>
      ${cri ? '' : expl}
    </section>`;
}

function choiceStats(q, qi, r) {
  const list = Object.values(answersOf(qi, r));
  const opts = q.options.map(() => ({ count: 0, conf: { 0: 0, 1: 0, 2: 0, 3: 0 } }));
  for (const a of list) {
    for (const i of a.a) {
      if (!opts[i]) continue;
      opts[i].count += 1;
      opts[i].conf[a.s || 0] += 1;
    }
  }
  return { n: list.length, opts };
}

function choiceResults(q, solved) {
  const cur = choiceStats(q, S.qi, S.round);
  const prev = S.round > 1 ? choiceStats(q, S.qi, S.round - 1) : null;
  const conf = confFor(q);
  const pct = (c, n) => (n ? (100 * c) / n : 0);
  const rows = q.options
    .map((o, i) => {
      const c = cur.opts[i];
      const p = pct(c.count, cur.n);
      const segs = conf
        ? [3, 2, 1, 0]
            .filter((lvl) => c.conf[lvl])
            .map((lvl) => `<span class="seg s${lvl}" style="width:${(100 * c.conf[lvl]) / c.count}%"></span>`)
            .join('')
        : '';
      const prevBar = prev
        ? `<div class="bar prev" style="--w:${pct(prev.opts[i].count, prev.n)}%"><span class="bar-label">R${S.round - 1}: ${prev.opts[i].count}</span></div>`
        : '';
      const state = solved && hasSolution(q) ? (o.correct ? 'correct' : 'wrong') : '';
      return `
        <div class="res-row c${i} ${state}">
          <div class="res-label"><span class="letter">${LETTERS[i]}</span><span class="otext">${fmt(o.text)}</span>${state === 'correct' ? '<span class="tick">✓</span>' : ''}</div>
          <div class="res-bars">
            ${prevBar}
            <div class="bar cur ${conf ? 'segmented' : ''}" style="--w:${p}%">${segs}</div>
          </div>
          <div class="res-num"><b>${c.count}</b><small>${Math.round(p)} %</small></div>
        </div>`;
    })
    .join('');
  const legend = conf
    ? `<div class="legend"><span><i class="seg s3"></i>sehr sicher</span><span><i class="seg s2"></i>eher sicher</span><span><i class="seg s1"></i>geraten</span>${prev ? `<span><i class="prevsw"></i>Runde ${S.round - 1}</span>` : ''}</div>`
    : prev
      ? `<div class="legend"><span><i class="prevsw"></i>Runde ${S.round - 1}</span><span><i class="cursw"></i>Runde ${S.round}</span></div>`
      : '';
  return `<div class="res-rows">${rows}</div>${legend}`;
}

// Vierfeldertafel nach dem „Certainty of Response Index“:
// falsch + sicher deutet auf eine Fehlvorstellung hin.
function criTable(q) {
  const cells = { rs: 0, ru: 0, ws: 0, wu: 0 };
  let n = 0;
  for (const a of Object.values(answersOf(S.qi, S.round))) {
    if (!a.s) continue;
    n += 1;
    cells[(isCorrect(q, a.a) ? 'r' : 'w') + (a.s >= 2 ? 's' : 'u')] += 1;
  }
  if (!n) return '';
  const cell = (k, label, cls) =>
    `<td class="${cls}"><b>${cells[k]}</b> <small>(${Math.round((100 * cells[k]) / n)} %)</small><span>${label}</span></td>`;
  return `
    <table class="cri">
      <caption>Antwort × Sicherheit${S.round > 1 ? ` (Runde ${S.round})` : ''}</caption>
      <thead><tr><th></th><th>sicher</th><th>geraten</th></tr></thead>
      <tbody>
        <tr><th>richtig</th>${cell('rs', 'gesichertes Wissen', 'good')}${cell('ru', 'unsicheres Wissen', 'meh')}</tr>
        <tr><th>falsch</th>${cell('ws', 'mögliche Fehlvorstellung', 'bad')}${cell('wu', 'Wissenslücke', 'meh')}</tr>
      </tbody>
    </table>`;
}

function quantile(sorted, p) {
  if (!sorted.length) return NaN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const exp = Math.floor(Math.log10(raw));
  const f = raw / 10 ** exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * 10 ** exp;
}

function numericResults(q, solved) {
  const vals = Object.values(answersOf(S.qi, S.round))
    .map((a) => a.a)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (!vals.length) return '<p class="hint">Keine Antworten.</p>';
  const n = vals.length;
  const mean = vals.reduce((s, x) => s + x, 0) / n;
  const med = quantile(vals, 0.5);
  const q1 = quantile(vals, 0.25);
  const q3 = quantile(vals, 0.75);
  const iqr = q3 - q1;
  let lo = q.min ?? (n >= 8 ? Math.max(vals[0], q1 - 3 * iqr) : vals[0]);
  let hi = q.max ?? (n >= 8 ? Math.min(vals[n - 1], q3 + 3 * iqr) : vals[n - 1]);
  const showVal = solved && Number.isFinite(q.value);
  if (showVal && q.min == null) lo = Math.min(lo, q.value);
  if (showVal && q.max == null) hi = Math.max(hi, q.value);
  if (hi <= lo) {
    const d = Math.abs(lo) * 0.1 || 1;
    lo -= d;
    hi += d;
  }
  const step = niceStep((hi - lo) / 10);
  const start = Math.floor(lo / step) * step;
  let nb = Math.max(1, Math.ceil((hi - start) / step + 1e-9));
  if (start + nb * step <= hi) nb += 1;
  nb = Math.min(nb, 30);
  const end = start + nb * step;
  const bins = new Array(nb).fill(0);
  let under = 0;
  let over = 0;
  for (const x of vals) {
    if (x < start) under += 1;
    else if (x >= end) over += 1;
    else bins[Math.min(nb - 1, Math.floor((x - start) / step))] += 1;
  }
  const maxB = Math.max(...bins, 1);
  const inTol = (lo2, hi2) => showVal && hi2 > q.value - q.tol - 1e-9 && lo2 <= q.value + q.tol + 1e-9;
  const cols = bins
    .map((c, i) => {
      const b0 = start + i * step;
      return `<div class="hcol ${inTol(b0, b0 + step) ? 'hit' : ''}" title="${fmtNum(b0)} bis unter ${fmtNum(b0 + step)}: ${c}"><span class="hcount">${c || ''}</span><span class="hbar" style="height:${(100 * c) / maxB}%"></span></div>`;
    })
    .join('');
  const labelEvery = nb > 16 ? 3 : nb > 8 ? 2 : 1;
  const labels = Array.from({ length: nb + 1 }, (_, i) =>
    i % labelEvery === 0 ? `<span style="left:${(100 * i) / nb}%">${fmtNum(start + i * step)}</span>` : '',
  ).join('');
  const marker = showVal
    ? `<div class="hmarker" style="left:${(100 * (q.value - start)) / (end - start)}%"><span>Lösung: ${fmtNum(q.value)}${q.tol ? ` ± ${fmtNum(q.tol)}` : ''}</span></div>`
    : '';
  const outside = under || over ? `<p class="hint">Außerhalb des Diagramms: ${under ? `${under} kleiner` : ''}${under && over ? ', ' : ''}${over ? `${over} größer` : ''}</p>` : '';
  const unit = q.unit ? ` ${escapeHtml(q.unit)}` : '';
  let prevInfo = '';
  if (S.round > 1) {
    const pv = Object.values(answersOf(S.qi, S.round - 1)).map((a) => a.a).filter(Number.isFinite).sort((a, b) => a - b);
    if (pv.length) prevInfo = `<span class="muted">Runde ${S.round - 1}: Median ${fmtStat(quantile(pv, 0.5))}${unit}</span>`;
  }
  return `
    <div class="histo">
      <div class="hplot">${cols}${marker}</div>
      <div class="haxis">${labels}</div>
    </div>
    ${outside}
    <div class="numstats">
      <span>Median <b>${fmtStat(med)}${unit}</b></span>
      <span>Mittelwert <b>${fmtStat(mean)}${unit}</b></span>
      <span>Spannweite <b>${fmtNum(vals[0])} – ${fmtNum(vals[n - 1])}</b></span>
      ${prevInfo}
    </div>`;
}

function viewLeaderboard() {
  const list = ranking();
  const g = S.gainedBy[S.qi] || {};
  const top = list.slice(0, 10);
  return `
    <section class="leaderboard">
      <h1>Rangliste <small>nach Frage ${S.qi + 1} von ${S.questions.length}</small></h1>
      <ol class="lb-list">
        ${top
          .map(
            (e) => `<li>
              <span class="lb-rank">${e.rank}</span>
              <button type="button" class="lb-name" data-kick="${escapeHtml(e.p)}" title="Klicken, um diese Person zu entfernen">${escapeHtml(e.name)}</button>
              ${g[e.p] ? `<span class="lb-gain">+${g[e.p]}</span>` : '<span class="lb-gain"></span>'}
              <span class="lb-score">${e.score.toLocaleString('de-DE')}</span>
            </li>`,
          )
          .join('')}
      </ol>
      ${list.length > 10 ? `<p class="hint">… und ${list.length - 10} weitere. Alle sehen ihren Platz auf dem Handy.</p>` : ''}
      ${!list.length ? '<p class="hint">Noch keine Teilnehmenden.</p>' : ''}
    </section>`;
}

function viewEnd() {
  const list = S.settings.lb ? ranking() : [];
  const podium = list.length
    ? `<div class="podium">${[1, 0, 2]
        .filter((i) => list[i])
        .map(
          (i) => `<div class="pod p${i + 1}"><button type="button" class="pod-name" data-kick="${escapeHtml(list[i].p)}">${escapeHtml(list[i].name)}</button><div class="pod-score">${list[i].score.toLocaleString('de-DE')}</div><div class="pod-block">${list[i].rank}</div></div>`,
        )
        .join('')}</div>`
    : '';
  const rows = S.questions
    .map((q, qi) => {
      const rounds = S.rounds[qi] || 0;
      if (!rounds) return `<tr><td>${qi + 1}</td><td>${fmt(short(q.text))}</td><td class="muted">nicht gestellt</td></tr>`;
      const cells = [];
      for (let r = 1; r <= rounds; r++) {
        const list2 = Object.values(answersOf(qi, r));
        if (!hasSolution(q)) cells.push(`R${r}: ${list2.length} Antw.`);
        else {
          const ok = list2.filter((a) => isCorrect(q, a.a)).length;
          cells.push(`R${r}: ${list2.length ? Math.round((100 * ok) / list2.length) : 0} % richtig (n=${list2.length})`);
        }
      }
      return `<tr><td>${qi + 1}</td><td>${fmt(short(q.text))}</td><td>${cells.join('<br>')}</td></tr>`;
    })
    .join('');
  return `
    <section class="endview">
      <h1>${escapeHtml(S.title)} – geschafft!</h1>
      ${podium}
      <div class="end-actions">
        <button type="button" class="btn" id="end-csv">⬇ Ergebnisse als CSV</button>
        <button type="button" class="btn danger" id="end-close">Sitzung beenden</button>
      </div>
      <details class="end-table"><summary>Übersicht aller Fragen</summary>
        <table><thead><tr><th>#</th><th>Frage</th><th>Ergebnis</th></tr></thead><tbody>${rows}</tbody></table>
      </details>
    </section>`;
}

function short(t, n = 90) {
  const s = String(t).replace(/\s+/g, ' ');
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function actions() {
  const n = S.questions.length;
  const q = curQ();
  const next =
    S.qi + 1 < n
      ? { label: `Nächste Frage (${S.qi + 2}/${n}) ▸`, fn: () => startQuestion(S.qi + 1) }
      : { label: 'Quiz abschließen ▸', fn: finish };
  switch (S.phase) {
    case 'lobby':
      return { primary: { label: 'Erste Frage starten ▸', fn: () => startQuestion(0) }, secondary: [] };
    case 'frage':
      return { primary: { label: 'Abstimmung beenden ▸', fn: closeVoting }, secondary: [] };
    case 'ergebnis': {
      const secondary = [{ label: '↻ Nochmal abstimmen', fn: revote, title: 'Neue Abstimmungsrunde zur selben Frage (Peer Instruction)' }];
      if (hasSolution(q)) {
        secondary.push({
          label: 'Weiter ohne Lösung',
          title: 'Lösung nicht zeigen und direkt weitergehen (Punkte werden trotzdem vergeben)',
          fn: () => {
            awardPoints(S.qi);
            next.fn();
          },
        });
      }
      return { primary: hasSolution(q) ? { label: 'Lösung zeigen ▸', fn: showSolution } : next, secondary };
    }
    case 'loesung':
      return S.settings.lb
        ? { primary: { label: 'Rangliste ▸', fn: showLeaderboard }, secondary: [{ label: next.label.replace(' ▸', ''), fn: next.fn }] }
        : { primary: next, secondary: [] };
    case 'rangliste':
      return { primary: next, secondary: [] };
    default:
      return { primary: null, secondary: [] };
  }
}

let currentPrimary = null;

function renderControls() {
  const { primary, secondary } = actions();
  currentPrimary = primary;
  const pb = $('#btn-primary');
  pb.hidden = !primary;
  if (primary) pb.textContent = primary.label;
  const sec = $('#secondary');
  sec.innerHTML = '';
  for (const a of secondary) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ghost';
    b.textContent = a.label;
    if (a.title) b.title = a.title;
    b.addEventListener('click', () => {
      b.blur();
      a.fn();
    });
    sec.appendChild(b);
  }
  const jump = $('#jump');
  jump.innerHTML =
    `<option value="">Frage wählen …</option>` +
    S.questions
      .map((q, i) => `<option value="${i}">${i + 1}. ${escapeHtml(short(q.text, 60))}${S.rounds[i] ? ' ✓' : ''}</option>`)
      .join('');
}

function bindStage() {
  $('#btn-primary').addEventListener('click', (e) => {
    e.currentTarget.blur();
    currentPrimary?.fn();
  });
  $('#jump').addEventListener('change', (e) => {
    const i = e.target.value;
    e.target.blur();
    if (i === '') return;
    startQuestion(Number(i));
  });
  $('#btn-qr').addEventListener('click', (e) => {
    e.currentTarget.blur();
    toggleQr();
  });
  $('#qr-overlay').addEventListener('click', () => toggleQr(false));
  $('#btn-fs').addEventListener('click', (e) => {
    e.currentTarget.blur();
    toggleFullscreen();
  });
  $('#btn-csv').addEventListener('click', (e) => {
    e.currentTarget.blur();
    downloadCsv(S);
  });
  $('#btn-end').addEventListener('click', (e) => {
    e.currentTarget.blur();
    endSession();
  });
  document.addEventListener('keydown', (e) => {
    if (!S || $('#stage').hidden) return;
    if (e.target.closest('input, textarea, select')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) {
      e.preventDefault();
      if (!$('#qr-overlay').hidden) toggleQr(false);
      else currentPrimary?.fn();
    } else if (e.key === 'q' || e.key === 'Q') toggleQr();
    else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    else if (e.key === 'Escape') toggleQr(false);
  });
}

function toggleQr(force) {
  const o = $('#qr-overlay');
  o.hidden = force === undefined ? !o.hidden : !force;
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

// ---------------------------------------------------------------------------
// CSV-Export
// ---------------------------------------------------------------------------

function downloadCsv(s) {
  if (!s) return;
  const esc = (v) => {
    const t = String(v ?? '');
    return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  // Von Studierenden gewählte Namen dürfen in Excel nicht als Formel ausgeführt werden.
  const noFormula = (t) => (/^[=+\-@\t\r]/.test(t) ? `'${t}` : t);
  const header = ['Frage', 'Runde', 'Fragetext', 'Typ', 'Teilnehmer-ID', 'Name', 'Antwort', 'Antworttext', 'Richtig', 'Sicherheit', 'Zeit (s)', 'Punkte'];
  const lines = [header.join(';')];
  const allPlayers = { ...s.players };
  s.questions.forEach((q, qi) => {
    for (let r = 1; r <= (s.rounds[qi] || 0); r++) {
      const bucket = s.answers[`${qi}:${r}`] || {};
      for (const [p, a] of Object.entries(bucket)) {
        const ok = isCorrect(q, a.a);
        const ansCode = q.type === 'zahl' ? fmtNum(a.a) : a.a.map((i) => LETTERS[i]).join(',');
        const ansText = q.type === 'zahl' ? fmtNum(a.a) : a.a.map((i) => q.options[i]?.text).join(' | ');
        const pts = r === 1 && s.gainedBy[qi] ? s.gainedBy[qi][p] ?? '' : '';
        lines.push(
          [
            qi + 1,
            r,
            q.text.replace(/\s+/g, ' '),
            q.type === 'zahl' ? 'Zahl' : q.multi ? 'Mehrfach' : 'Einfach',
            p,
            noFormula(allPlayers[p]?.n ?? '(entfernt)'),
            ansCode,
            ansText,
            ok === null ? '' : ok ? 'ja' : 'nein',
            a.s ? CONF_LABELS[a.s] : '',
            (a.t / 1000).toFixed(1).replace('.', ','),
            pts,
          ]
            .map(esc)
            .join(';'),
        );
      }
    }
  });
  const blob = new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const d = new Date(s.startedAt || Date.now());
  const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  a.download = `quiz-${ds}-${s.code}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

// Für Tests/Fehlersuche in der Konsole
window.__quizHost = {
  get session() {
    return S;
  },
  joinUrl: () => (S ? joinUrl() : null),
};

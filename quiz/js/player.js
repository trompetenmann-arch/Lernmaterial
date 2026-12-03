// Studierendenansicht (Handy): beitreten, Fragen beantworten, Rückmeldung sehen.

import {
  $,
  escapeHtml,
  fmt,
  fmtNum,
  LETTERS,
  CONF_LABELS,
  normalizeCode,
  prettyCode,
  deriveRoom,
  Relay,
  brokerUrls,
  parseNumber,
  randomHex,
} from './common.js';

const RESEND_MS = 3000;

let code = null;
let relay = null;
let st = null; // letzter Zustand von der Lehrperson
let me = null; // { pid, name, answers: { 'q:r': { a, s, acked } } }
let joinAcked = false;
let kickedNotice = false;
let draft = null; // { key, a, stage: 'pick' | 'conf', num }
let deadlineLocal = null;
let lastHtml = '';
let notFound = false;
let wakeLock = null;

const app = $('#app');

init();

function init() {
  const fromHash = normalizeCode(decodeURIComponent(location.hash.slice(1)));
  if (fromHash) start(fromHash);
  else showCodeForm();
  window.addEventListener('hashchange', () => location.reload());
  setInterval(resendLoop, RESEND_MS);
  setInterval(timerLoop, 200);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && me?.joined) requestWakeLock();
  });
}

// ---------------------------------------------------------------------------
// Beitreten
// ---------------------------------------------------------------------------

function showCodeForm(msg = '') {
  setHtml(`
    <section class="p-card">
      <h1>Live-Quiz</h1>
      <p>Gib den Code ein, der vorne angezeigt wird.</p>
      <form id="code-form" class="p-form" autocomplete="off">
        <input id="code-input" class="p-input mono" placeholder="ABCD-EFGH" maxlength="12"
          autocapitalize="characters" autocorrect="off" spellcheck="false" inputmode="text" aria-label="Quiz-Code">
        <button class="p-btn primary" type="submit">Beitreten</button>
      </form>
      ${msg ? `<p class="p-error">${escapeHtml(msg)}</p>` : ''}
    </section>`);
  $('#code-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const c = normalizeCode($('#code-input').value);
    if (!c) {
      showCodeForm('Der Code besteht aus 8 Zeichen, z. B. ABCD-EFGH.');
      return;
    }
    history.replaceState(null, '', `${location.pathname}${location.search}#${c}`);
    start(c);
  });
  $('#code-input').focus();
}

async function start(c) {
  code = c;
  me = loadMe();
  render();
  try {
    const { key, topic } = await deriveRoom(code);
    relay = new Relay({ urls: brokerUrls(), topic, key, onStatus: renderConn });
    relay.on('s', onState).on('r', onReceipt);
    relay.start();
  } catch (e) {
    console.error(e);
    setHtml(`<section class="p-card"><h1>Hoppla</h1><p>Dieser Browser unterstützt die nötige Verschlüsselung nicht. Bitte einen aktuellen Browser verwenden.</p></section>`);
    return;
  }
  setTimeout(() => {
    if (!st) {
      notFound = true;
      render();
    }
  }, 10000);
}

function storeKey() {
  return `lmquiz-player-${code}`;
}

function loadMe() {
  try {
    const m = JSON.parse(localStorage.getItem(storeKey()) || 'null');
    if (m && m.pid) return { answers: {}, ...m };
  } catch {
    /* ignorieren */
  }
  return { pid: randomHex(8), name: '', joined: false, answers: {} };
}

function saveMe() {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(me));
  } catch {
    /* privater Modus o. Ä. */
  }
}

function join(name) {
  me.name = name;
  me.joined = true;
  saveMe();
  joinAcked = false;
  kickedNotice = false;
  sendJoin();
  requestWakeLock();
  render();
}

function sendHello() {
  relay?.publish('h', {});
}

function sendJoin() {
  relay?.publish('j', { p: me.pid, n: me.name });
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !document.hidden) wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    wakeLock = null;
  }
}

// ---------------------------------------------------------------------------
// Nachrichten
// ---------------------------------------------------------------------------

function onState(s) {
  if (st && s.v <= st.v) return;
  st = s;
  notFound = false;
  if (Array.isArray(s.k) && s.k.includes(me.pid)) {
    me = { pid: randomHex(8), name: '', joined: false, answers: {} };
    saveMe();
    kickedNotice = true;
    joinAcked = false;
  }
  if (!s.lb && !me.joined) join('');
  else if (me.joined && !joinAcked) sendJoin();
  const k = curKey();
  if (!draft || draft.key !== k) draft = null;
  if (s.ph === 'frage' && s.q && typeof s.q.rest === 'number') {
    const now = Date.now();
    const age = Math.abs(now - s.ts) < 15000 ? Math.max(0, now - s.ts) : 0;
    deadlineLocal = now + s.q.rest - age;
  } else deadlineLocal = null;
  render();
}

function onReceipt(r) {
  let changed = false;
  if (Array.isArray(r.j) && r.j.includes(me.pid) && !joinAcked) {
    joinAcked = true;
    changed = true;
  }
  if (Array.isArray(r.p) && r.p.includes(me.pid)) {
    const ans = me.answers[`${r.q}:${r.r}`];
    if (ans && !ans.acked) {
      ans.acked = true;
      joinAcked = true;
      saveMe();
      changed = true;
    }
  }
  if (changed) render();
}

function curKey() {
  return st?.q ? `${st.q.i}:${st.q.r}` : null;
}

function sendAnswer(key) {
  const ans = me.answers[key];
  if (!ans || !st?.q) return;
  const [qi, r] = key.split(':').map(Number);
  relay?.publish('a', { p: me.pid, n: me.name, q: qi, r, a: ans.a, s: ans.s });
}

function resendLoop() {
  if (relay && !st) sendHello();
  if (!st || !me?.joined) return;
  if (!joinAcked) sendJoin();
  const key = curKey();
  if (!key || !['frage', 'ergebnis'].includes(st.ph)) return;
  const ans = me.answers[key];
  if (ans && !ans.acked) sendAnswer(key);
}

function submit(a, s = null) {
  const key = curKey();
  if (!key || me.answers[key]) return;
  me.answers[key] = { a, s, acked: false };
  saveMe();
  draft = null;
  sendAnswer(key);
  navigator.vibrate?.(30);
  render();
}

// ---------------------------------------------------------------------------
// Darstellung
// ---------------------------------------------------------------------------

function setHtml(html) {
  if (html === lastHtml) return false;
  lastHtml = html;
  app.innerHTML = html;
  return true;
}

let lastConnected = 0;

function renderConn({ connected }) {
  if (connected > lastConnected) sendHello();
  lastConnected = connected;
  const el = $('#p-conn');
  if (!el) return;
  el.className = `p-conn ${connected ? 'ok' : 'bad'}`;
  el.title = connected ? 'verbunden' : 'Verbindung unterbrochen – versuche erneut …';
  $('#p-offline').hidden = !!connected || !st;
}

function header() {
  const title = st?.ti ? escapeHtml(st.ti) : 'Live-Quiz';
  const who = me?.name ? `<span class="p-who">${escapeHtml(me.name)}</span>` : '';
  return `<header class="p-head"><span id="p-conn" class="p-conn"></span><span class="p-title">${title}</span>${who}</header>`;
}

function render() {
  if (!code) return;
  let body;
  if (!st) body = viewConnecting();
  else if (st.lb && !me.joined) body = viewJoin();
  else {
    switch (st.ph) {
      case 'lobby':
        body = viewWait();
        break;
      case 'frage':
        body = viewQuestion();
        break;
      case 'ergebnis':
        body = viewClosed();
        break;
      case 'loesung':
        body = viewSolution();
        break;
      case 'rangliste':
        body = viewRank();
        break;
      case 'ende':
        body = viewEnd();
        break;
      default:
        body = viewWait();
    }
  }
  if (setHtml(header() + body)) bindView();
  if (relay) renderConn(relay.status());
}

function viewConnecting() {
  return `
    <section class="p-card center">
      <div class="spinner" aria-hidden="true"></div>
      <h2>Verbinde mit dem Quiz …</h2>
      <p class="mono">Code ${prettyCode(code)}</p>
      ${
        notFound
          ? `<p class="p-note">Noch kein Quiz gefunden. Läuft das Quiz schon? Stimmt der Code?</p>
             <button type="button" class="p-btn ghost" id="other-code">Anderen Code eingeben</button>`
          : ''
      }
    </section>`;
}

function viewJoin() {
  return `
    <section class="p-card">
      <h1>Willkommen!</h1>
      ${kickedNotice ? '<p class="p-error">Du wurdest von der Lehrperson entfernt. Bitte wähle einen anderen Namen.</p>' : ''}
      <form id="join-form" class="p-form" autocomplete="off">
        <label for="name-input">Wie möchtest du in der Rangliste heißen?</label>
        <input id="name-input" class="p-input" maxlength="24" placeholder="Spitzname" autocomplete="off" autocorrect="off" spellcheck="false" required>
        <button class="p-btn primary" type="submit">Los geht's</button>
      </form>
      <p class="p-note">Der Name ist am Beamer sichtbar. Ein Spitzname genügt.</p>
    </section>`;
}

function viewWait() {
  return `
    <section class="p-card center">
      <div class="big-emoji" aria-hidden="true">👀</div>
      <h1>Du bist dabei${me.name ? `, ${escapeHtml(me.name)}` : ''}!</h1>
      <p>Schau nach vorne – gleich geht's los.</p>
      <p class="p-note">${joinAcked ? '✓ angemeldet' : 'melde an …'}</p>
    </section>`;
}

function qMeta() {
  const q = st.q;
  return `<div class="p-meta">Frage ${q.i + 1} / ${st.n}${q.r > 1 ? ` · <b>Runde ${q.r}</b>` : ''}</div>`;
}

function answerText(q, a) {
  if (a == null) return '';
  if (q.ty === 'zahl') return `${fmtNum(a)}${q.u ? ` ${escapeHtml(q.u)}` : ''}`;
  return a.map((i) => `<span class="mini-letter c${i}">${LETTERS[i]}</span> ${fmt(q.o[i] ?? '')}`).join('<br>');
}

function viewQuestion() {
  const q = st.q;
  const key = curKey();
  const ans = me.answers[key];
  if (ans) return viewSent(q, ans);
  const expired = deadlineLocal != null && Date.now() > deadlineLocal + 500;
  const timer = deadlineLocal != null ? '<div class="p-timer"><span id="p-timer-bar"></span></div>' : '';
  const hint = q.r > 1 ? '<p class="p-hint">Neue Runde: Tausch dich kurz mit deinen Nachbar:innen aus und stimme dann erneut ab.</p>' : '';
  const qText = `<div class="p-q">${fmt(q.tx)}</div>${q.im ? `<img class="p-img" src="${escapeHtml(q.im)}" alt="">` : ''}`;

  if (expired) {
    return `${timer}<section class="p-card center">${qMeta()}<div class="big-emoji">⏰</div><h2>Zeit abgelaufen</h2><p>Schau nach vorne.</p></section>`;
  }

  if (draft?.stage === 'conf') {
    return `
      ${timer}
      <section class="p-card">
        ${qMeta()}
        <p class="p-chosen">Deine Antwort:<br>${answerText(q, draft.a)}</p>
        <h2>Wie sicher bist du dir?</h2>
        <div class="p-conf">
          ${[3, 2, 1].map((lvl) => `<button type="button" class="p-btn conf s${lvl}" data-conf="${lvl}">${CONF_LABELS[lvl]}</button>`).join('')}
        </div>
        <button type="button" class="p-btn ghost" id="back">← Antwort ändern</button>
      </section>`;
  }

  if (q.ty === 'zahl') {
    return `
      ${timer}
      <section class="p-card">
        ${qMeta()}${qText}${hint}
        <form id="num-form" class="p-form" autocomplete="off">
          <div class="p-num-row">
            <input id="num-input" class="p-input num" inputmode="decimal" placeholder="Zahl" aria-label="Deine Antwort als Zahl">
            ${q.u ? `<span class="p-unit">${escapeHtml(q.u)}</span>` : ''}
          </div>
          <button class="p-btn primary" type="submit">Antwort abschicken</button>
          <p class="p-error" id="num-error" hidden>Bitte eine Zahl eingeben (z. B. 12,5).</p>
        </form>
      </section>`;
  }

  const sel = new Set(draft?.a || []);
  const opts = q.o
    .map(
      (o, i) => `<button type="button" class="p-opt c${i} ${sel.has(i) ? 'selected' : ''}" data-opt="${i}" aria-pressed="${sel.has(i)}">
        <span class="letter">${LETTERS[i]}</span><span class="otext">${fmt(o)}</span>${q.m ? '<span class="check" aria-hidden="true"></span>' : ''}
      </button>`,
    )
    .join('');
  return `
    ${timer}
    <section class="p-card">
      ${qMeta()}${qText}${hint}
      ${q.m ? '<p class="p-note">Mehrere Antworten möglich.</p>' : ''}
      <div class="p-opts">${opts}</div>
      ${q.m ? `<button type="button" class="p-btn primary" id="multi-submit" ${sel.size ? '' : 'disabled'}>Antwort abschicken</button>` : ''}
    </section>`;
}

function viewSent(q, ans) {
  return `
    <section class="p-card center">
      ${qMeta()}
      <div class="big-emoji" aria-hidden="true">${ans.acked ? '✅' : '📨'}</div>
      <h2>${ans.acked ? 'Antwort ist angekommen' : 'Antwort wird gesendet …'}</h2>
      <p class="p-chosen">${answerText(q, ans.a)}${ans.s ? `<br><small>${CONF_LABELS[ans.s]}</small>` : ''}</p>
      <p>Warte, bis die Abstimmung endet.</p>
    </section>`;
}

function viewClosed() {
  const q = st.q;
  const ans = q ? me.answers[curKey()] : null;
  return `
    <section class="p-card center">
      ${q ? qMeta() : ''}
      <div class="big-emoji" aria-hidden="true">📊</div>
      <h2>Abstimmung beendet</h2>
      <p>Schau nach vorne!</p>
      ${
        ans
          ? `<p class="p-chosen">Deine Antwort:<br>${answerText(q, ans.a)}</p>${ans.acked ? '' : '<p class="p-note">Deine Antwort ist leider nicht rechtzeitig angekommen.</p>'}`
          : '<p class="p-note">Du hast bei dieser Frage nicht abgestimmt.</p>'
      }
    </section>`;
}

function correctness(q, sol, a) {
  if (a == null || !sol) return null;
  if (q.ty === 'zahl') return Number.isFinite(sol.val) ? Math.abs(a - sol.val) <= (sol.tol || 0) + 1e-9 : null;
  if (!sol.c?.length) return null;
  const chosen = [...a].sort();
  if (q.m) return chosen.length === sol.c.length && chosen.every((c, i) => c === sol.c[i]);
  return chosen.length === 1 && sol.c.includes(chosen[0]);
}

function solutionText(q, sol) {
  if (q.ty === 'zahl') return Number.isFinite(sol.val) ? `${fmtNum(sol.val)}${sol.tol ? ` ± ${fmtNum(sol.tol)}` : ''}${q.u ? ` ${escapeHtml(q.u)}` : ''}` : '';
  return answerText(q, sol.c);
}

function viewSolution() {
  const q = st.q;
  const sol = st.sol || {};
  const ans = me.answers[curKey()];
  const ok = correctness(q, sol, ans?.a);
  const hasSol = q.ty === 'zahl' ? Number.isFinite(sol.val) : !!sol.c?.length;
  const sc = st.sc?.[me.pid];
  let points = '';
  if (sol.pts && sc && sc[2] > 0) points = `<p class="p-points">+${sc[2].toLocaleString('de-DE')} Punkte${q.r > 1 ? ' <small>(aus Runde 1)</small>' : ''}</p>`;
  else if (sol.pts && st.lb && q.r > 1) points = '<p class="p-note">Punkte gab es nur für Runde 1.</p>';
  let head;
  if (!hasSol) head = `<div class="big-emoji">🙏</div><h2>Danke für deine Antwort!</h2>`;
  else if (ok === true) head = `<div class="verdict good">Richtig!</div>`;
  else if (ok === false) head = `<div class="verdict bad">Leider falsch</div>`;
  else head = `<div class="big-emoji">🤷</div><h2>Keine Antwort abgegeben</h2>`;
  return `
    <section class="p-card center">
      ${qMeta()}
      ${head}
      ${points}
      ${ans ? `<p class="p-chosen">Deine Antwort:<br>${answerText(q, ans.a)}</p>` : ''}
      ${hasSol && ok !== true ? `<p class="p-chosen good">Richtig ist:<br>${solutionText(q, sol)}</p>` : ''}
      ${sol.ex ? `<div class="p-expl">${fmt(sol.ex)}</div>` : ''}
    </section>`;
}

function rankLine() {
  const sc = st.sc?.[me.pid];
  if (!st.lb || !sc) return '';
  return `<p class="p-rank">Platz <b>${sc[1]}</b>${st.np ? ` von ${st.np}` : ''}</p><p class="p-score">${sc[0].toLocaleString('de-DE')} Punkte</p>`;
}

function viewRank() {
  return `
    <section class="p-card center">
      <div class="big-emoji" aria-hidden="true">🏆</div>
      <h2>Zwischenstand</h2>
      ${rankLine() || '<p>Schau nach vorne!</p>'}
    </section>`;
}

function viewEnd() {
  return `
    <section class="p-card center">
      <div class="big-emoji" aria-hidden="true">🎉</div>
      <h1>Geschafft!</h1>
      ${rankLine()}
      <p>Danke fürs Mitmachen.</p>
    </section>`;
}

function bindView() {
  $('#other-code')?.addEventListener('click', () => {
    history.replaceState(null, '', `${location.pathname}${location.search}`);
    location.reload();
  });
  const jf = $('#join-form');
  if (jf) {
    $('#name-input').focus();
    jf.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#name-input').value.replace(/\s+/g, ' ').trim();
      if (name) join(name);
    });
  }
  document.querySelectorAll('[data-opt]').forEach((b) =>
    b.addEventListener('click', () => {
      const i = Number(b.dataset.opt);
      const q = st.q;
      if (q.m) {
        const sel = new Set(draft?.a || []);
        if (sel.has(i)) sel.delete(i);
        else sel.add(i);
        draft = { key: curKey(), a: [...sel].sort(), stage: 'pick' };
        render();
        return;
      }
      choose([i]);
    }),
  );
  $('#multi-submit')?.addEventListener('click', () => {
    if (draft?.a?.length) choose(draft.a);
  });
  const nf = $('#num-form');
  if (nf) {
    const input = $('#num-input');
    if (draft?.num) input.value = draft.num;
    input.addEventListener('input', () => {
      draft = { key: curKey(), num: input.value, stage: 'pick' };
      $('#num-error').hidden = true;
    });
    nf.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = parseNumber(input.value);
      if (!Number.isFinite(v)) {
        $('#num-error').hidden = false;
        return;
      }
      input.blur();
      choose(v);
    });
  }
  document.querySelectorAll('[data-conf]').forEach((b) =>
    b.addEventListener('click', () => {
      submit(draft.a, Number(b.dataset.conf));
    }),
  );
  $('#back')?.addEventListener('click', () => {
    const q = st.q;
    draft = q.ty === 'zahl' ? { key: curKey(), num: String(draft.a).replace('.', ','), stage: 'pick' } : { key: curKey(), a: q.m ? draft.a : [], stage: 'pick' };
    render();
  });
  timerLoop();
}

function choose(a) {
  if (st.q.c) {
    draft = { key: curKey(), a, stage: 'conf' };
    render();
  } else submit(a);
}

function timerLoop() {
  if (deadlineLocal == null || st?.ph !== 'frage') return;
  const bar = $('#p-timer-bar');
  const total = (st.q.l || 1) * 1000;
  const rest = deadlineLocal - Date.now();
  if (bar) bar.style.width = `${Math.max(0, Math.min(1, rest / total)) * 100}%`;
  if (rest < -500 && !me.answers[curKey()]) render();
}

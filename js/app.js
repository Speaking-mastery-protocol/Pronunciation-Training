/* ============ Error display (shows failures on screen) ============ */
function showFatal(msg) {
  let box = document.getElementById('fatal');
  if (!box) {
    box = document.createElement('div');
    box.id = 'fatal';
    box.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:999;background:#5A2A20;color:#F5F3EA;padding:.6rem 1rem;font:14px/1.4 monospace;white-space:pre-wrap;';
    document.body.appendChild(box);
  }
  box.textContent = 'Error: ' + msg + '\n(Press F12 for details. Tap this bar to close.)';
  box.onclick = () => box.remove();
}
window.addEventListener('error', e => showFatal(e.message));
window.addEventListener('unhandledrejection', e => showFatal((e.reason && e.reason.message) || e.reason));
/* ============ Constants ============ */
const TYPE_INFO = {
  'Word': { text: 'One single word.', example: 'exclamation' },
  'Word Transition': { text: 'Two or three words that belong together as one unit.', example: 'Front Desk' },
  'Sentence': { text: 'Four or more words.', example: 'I would like to book a table for two.' }
};
const COLUMNS = [
  { type: 'Word', title: 'Individual Words' },
  { type: 'Word Transition', title: 'Word Transitions' },
  { type: 'Sentence', title: 'Sentences' }
];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SESSION_TIME_LIMIT = 20 * 60; // seconds
const SESSION_REP_GOAL = 500;

/* ============ State ============ */
const state = { user: null, words: [], sessions: [] };      // learner
const admin = { students: [], cur: null, data: null };      // teacher console

const SESSION = {
  word: null, startedAt: null, elapsed: 0, reps: 0,
  timeLimit: SESSION_TIME_LIMIT, repGoal: SESSION_REP_GOAL,
  extraMin: 0, extraReps: 0, running: false, last: 0, popup: false, timer: null
};

/* ============ Helpers ============ */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mmss = sec => {
  sec = Math.max(0, Math.floor(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayLabel = d => `${String(d.getDate()).padStart(2, '0')}/${d.toLocaleString('en-US', { month: 'short' })}/${d.getFullYear()}`;
const timeOf = iso => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const adminPane = () => $('#admin-pane');
const learnerData = () => ({ words: state.words, sessions: state.sessions, editable: true });
const crumb = (label, go) => ({ label, go });
const menuTile = (key, title, sub) => `<button class="tile-card" data-menu="${key}"><strong>${title}</strong><small>${esc(sub)}</small></button>`;

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

function openModal(html) {
  const m = $('#modal');
  m.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true">${html}</div>`;
  m.classList.remove('hidden');
  return m.firstElementChild;
}
function closeModal() {
  $('#modal').classList.add('hidden');
  $('#modal').innerHTML = '';
}

function confirmBox(message, yes = 'Yes', no = 'No') {
  return new Promise(resolve => {
    const box = openModal(`<p class="confirm-text">${esc(message)}</p>
      <div class="row"><button class="btn ghost" data-no>${no}</button><button class="btn primary" data-yes>${yes}</button></div>`);
    box.querySelector('[data-yes]').onclick = () => { closeModal(); resolve(true); };
    box.querySelector('[data-no]').onclick = () => { closeModal(); resolve(false); };
  });
}

/* Single-field popup used for username, display name, and password */
function editField(title, label, value, onSave, isCode = false) {
  const box = openModal(`<h2>${esc(title)}</h2>
    <form class="col">
      <label>${esc(label)}<input id="ef" value="${esc(value)}" ${isCode ? 'inputmode="numeric" maxlength="5"' : 'maxlength="60"'} autocomplete="off" required></label>
      <p class="error" id="ef-err"></p>
      <div class="row">
        <button type="button" class="btn ghost" data-close>Cancel</button>
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`);
  box.querySelector('[data-close]').onclick = closeModal;
  box.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await onSave(box.querySelector('#ef').value.trim());
      closeModal();
    } catch (err) {
      box.querySelector('#ef-err').textContent = err.message;
    }
  });
}

/* Breadcrumbs + view painter. Each view receives its parent crumbs and builds its own last crumb. */
function paint(pane, crumbs, body, bind) {
  const nav = crumbs.length
    ? `<nav class="crumbs">${crumbs.map((c, i) => i === crumbs.length - 1
        ? `<span class="crumb current" aria-current="page">${esc(c.label)}</span>`
        : `<button class="crumb" data-crumb="${i}">${esc(c.label)}</button><span class="sep">›</span>`).join('')}</nav>`
    : '';
  pane.innerHTML = nav + body;
  pane.querySelectorAll('[data-crumb]').forEach(b => b.onclick = () => crumbs[+b.dataset.crumb].go());
  if (bind) bind(pane);
}

function kanban(list, sel, clickable) {
  return `<div class="kanban">${COLUMNS.map(c => {
    const items = list.filter(w => w.type === c.type);
    const cards = items.length
      ? items.map(w => `<button class="kcard ${w.word_id === sel ? 'selected' : ''}" ${clickable ? `data-wid="${esc(w.word_id)}"` : 'disabled'}>
          <strong>${esc(w.text)}</strong><small>${esc(w.status)}</small></button>`).join('')
      : '<p class="muted">None yet.</p>';
    return `<div class="kcol"><h3>${c.title}</h3>${cards}</div>`;
  }).join('')}</div>`;
}

function sessionTiles(s) {
  const extraMin = s.extra_minutes ? ` + ${s.extra_minutes} minutes` : '';
  const extraReps = s.extra_reps ? ` + ${s.extra_reps} reps` : '';
  return `<div class="gallery tiles">
      <div class="tile"><small>Session name</small><strong>${esc(s.word_text)}</strong></div>
      <div class="tile"><small>Time</small><strong>${SESSION_TIME_LIMIT / 60} minutes${extraMin}</strong><span class="muted">Recorded ${mmss(s.duration_seconds)}</span></div>
      <div class="tile"><small>Reps</small><strong>${SESSION_REP_GOAL} reps${extraReps}</strong><span class="muted">Recorded ${s.repetitions}</span></div>
    </div>
    <p class="muted">${dayLabel(new Date(s.started_at))} · ${timeOf(s.started_at)} · ${esc(s.status)}</p>`;
}

function lastText(iso) {
  if (!iso) return 'No sessions yet';
  const d = new Date(iso), now = new Date();
  if (dayKey(d) === dayKey(now)) return `Last session → Today at ${timeOf(iso)}`;
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate())
    - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  return `Last practice session → ${days} ${days === 1 ? 'day' : 'days'} ago`;
}

function showScreen(name) {
  $('#login-view').classList.toggle('hidden', name !== 'login');
  $('#app-view').classList.toggle('hidden', name !== 'app');
  $('#teacher-view').classList.toggle('hidden', name !== 'teacher');
}

function logoutLocal() {
  localStorage.removeItem('vet_token');
  localStorage.removeItem('vet_user');
  state.user = null;
  admin.students = [];
  admin.cur = null;
  admin.data = null;
  admin.codes = {};
  closeModal();
  adminPane().innerHTML = '';
  showScreen('login');
}

/* ============ Startup ============ */
document.addEventListener('DOMContentLoaded', init);

async function init() {
  setLoading(true);
  try {
    bindStatic();
    const stored = JSON.parse(localStorage.getItem('vet_user') || 'null');
    if (localStorage.getItem('vet_token') && stored) {
      state.user = stored;
      await enterApp();
    } else {
      showScreen('login');
    }
  } catch (err) {
    showScreen('login');
    $('#login-error').textContent = err.message;
  } finally {
    setLoading(false);
  }
}

async function enterApp() {
  if (state.user.role === 'teacher') {
    showScreen('teacher');
    adminTab('new');
  } else {
    showScreen('app');
    $('#greeting').textContent = 'Hi, ' + state.user.display_name;
    await refreshLearner();
    switchTab('practice');
  }
}

/* ============ Event wiring (once) ============ */
function bindStatic() {
  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try {
      const { token, user } = await api('login', {
        username: $('#login-username').value.trim(),
        code: $('#login-code').value.trim()
      });
      localStorage.setItem('vet_token', token);
      localStorage.setItem('vet_user', JSON.stringify(user));
      state.user = user;
      $('#login-code').value = '';
      await enterApp();
    } catch (err) {
      $('#login-error').textContent = err.message;
    }
  });

  $$('[data-logout]').forEach(b => b.addEventListener('click', async () => {
    try { await api('logout'); } catch (_) {}
    logoutLocal();
  }));

  $$('#app-view [data-go]').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.go)));
  $$('#admin-tabs [data-admin]').forEach(b => b.addEventListener('click', () => adminTab(b.dataset.admin)));

  $('#tap-btn').addEventListener('click', tap);
  $('#undo-btn').addEventListener('click', () => {
    if (!SESSION.running) return;
    SESSION.reps = Math.max(0, SESSION.reps - 1);
    updateSessionUI();
  });
  $('#stop-btn').addEventListener('click', onStop);
}

/* ============ Learner: data and tabs ============ */
async function refreshLearner() {
  const [w, s] = await Promise.all([api('getWords'), api('getSessions')]);
  state.words = w.words;
  state.sessions = s.sessions;
}

function switchTab(name) {
  $$('#app-view .tab').forEach(t => t.classList.toggle('hidden', t.dataset.tab !== name));
  $$('#app-view [data-go]').forEach(b => b.classList.toggle('active', b.dataset.go === name));
  const D = learnerData();
  if (name === 'practice') practiceView($('#practice-pane'), D);
  if (name === 'activity') activityView($('#activity-pane'), D, []);
  if (name === 'library') libraryView($('#library-pane'), D, []);
}

/* ============ Shared views (learner and admin) ============ */

// Library: kanban with To Practice / Completed switch. D.editable adds the "Add new item" button.
function libraryView(pane, D, parents, filter = 'practice') {
  const here = crumb('Library', () => libraryView(pane, D, parents, filter));
  const crumbs = [...parents, here];
  const list = D.words.filter(w => filter === 'completed' ? w.status === 'Completed' : w.status !== 'Completed');
  const addBtn = D.editable ? `<button class="btn primary wide" data-add>+ Add new item</button>` : '';
  const body = `${addBtn}
    <div class="switch">
      <button class="btn small ${filter === 'practice' ? 'active' : ''}" data-sw="practice">To Practice</button>
      <button class="btn small ${filter === 'completed' ? 'active' : ''}" data-sw="completed">Completed</button>
    </div>
    ${kanban(list, null, filter === 'completed')}`;
  paint(pane, crumbs, body, el => {
    el.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => libraryView(pane, D, parents, b.dataset.sw));
    const add = el.querySelector('[data-add]');
    if (add) add.onclick = () => openAddWord(word => {
      state.words.unshift(word);
      libraryView(pane, learnerData(), parents, filter);
    });
    el.querySelectorAll('[data-wid]').forEach(b => b.onclick = () =>
      wordView(pane, D, crumbs, D.words.find(x => x.word_id === b.dataset.wid)));
  });
}

function wordView(pane, D, parents, word) {
  const here = crumb(word.text, () => wordView(pane, D, parents, word));
  const sessions = D.sessions.filter(s => s.word_id === word.word_id);
  const body = sessions.length
    ? sessions.map(s => `<div class="info-card">${sessionTiles(s)}</div>`).join('')
    : '<p class="muted">No sessions for this item yet.</p>';
  paint(pane, [...parents, here], body);
}

// Activity: month calendar → day gallery → session info
function activityView(pane, D, parents, month = new Date()) {
  const here = crumb('Activity', () => activityView(pane, D, parents, month));
  const y = month.getFullYear(), mo = month.getMonth();
  const byDay = {};
  D.sessions.forEach(s => {
    const k = dayKey(new Date(s.started_at));
    (byDay[k] ||= []).push(s);
  });
  let cells = DOW.map(d => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < new Date(y, mo, 1).getDay(); i++) cells += '<div></div>';
  const n = new Date(y, mo + 1, 0).getDate();
  for (let d = 1; d <= n; d++) {
    const key = dayKey(new Date(y, mo, d));
    const list = byDay[key] || [];
    let body = '';
    if (list.length === 1) body = `<button class="day-single" data-day="${key}">${esc(list[0].word_text)}</button>`;
    else if (list.length > 1) body = `<button class="btn small" data-day="${key}">${list.length} sessions</button>`;
    cells += `<div class="day" data-date="${key}"${key === dayKey(new Date()) ? ' aria-current="date"' : ''}><div class="day-num">${d}</div>${body}</div>`;
  }
  const body = `<div class="cal-head">
      <button class="btn small" data-prev>‹</button>
      <strong>${month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</strong>
      <button class="btn small" data-next>›</button>
    </div>
    <div class="cal">${cells}</div>`;
  paint(pane, [...parents, here], body, el => {
    el.querySelector('[data-prev]').onclick = () => activityView(pane, D, parents, new Date(y, mo - 1, 1));
    el.querySelector('[data-next]').onclick = () => activityView(pane, D, parents, new Date(y, mo + 1, 1));
    el.querySelectorAll('[data-day]').forEach(b => b.onclick = () => dayView(pane, D, [...parents, here], b.dataset.day));
  });
}

// An app left open overnight moves the "today" circle when it is looked at again
document.addEventListener('visibilitychange', () => $$('.cal .day[data-date]').forEach(c =>
  c.dataset.date === dayKey(new Date()) ? c.setAttribute('aria-current', 'date') : c.removeAttribute('aria-current')));

function dayView(pane, D, parents, key) {
  const [y, m, d] = key.split('-').map(Number);
  const here = crumb(dayLabel(new Date(y, m - 1, d)), () => dayView(pane, D, parents, key));
  const list = D.sessions.filter(s => dayKey(new Date(s.started_at)) === key);
  const body = list.length
    ? `<div class="gallery">${list.map((s, i) => `<button class="tile-card" data-i="${i}">
          <strong>${esc(s.word_text)}</strong><small>${timeOf(s.started_at)} · ${esc(s.status)}</small></button>`).join('')}</div>`
    : '<p class="muted">No sessions on this day.</p>';
  paint(pane, [...parents, here], body, el => {
    el.querySelectorAll('[data-i]').forEach(b => b.onclick = () =>
      sessionView(pane, [...parents, here], list[+b.dataset.i]));
  });
}

function sessionView(pane, parents, s) {
  const here = crumb(s.word_text, () => sessionView(pane, parents, s));
  paint(pane, [...parents, here], sessionTiles(s));
}

/* ============ Learner: Practice ============ */
function practiceView(pane, D) {
  paint(pane, [], `<div class="center"><button class="btn primary big" data-practice>Start Practice Session</button></div>`, el => {
    el.querySelector('[data-practice]').onclick = () => practicePick(pane, D, null);
  });
}

function practicePick(pane, D, sel) {
  const parents = [crumb('Practice', () => practiceView(pane, D))];
  const here = crumb('Select Pronunciation Session', () => practicePick(pane, D, null));
  const body = `${kanban(D.words, sel, true)}
    <div class="row"><button class="btn primary" data-go-session ${sel ? '' : 'disabled'}>Start Session</button></div>`;
  paint(pane, [...parents, here], body, el => {
    el.querySelectorAll('[data-wid]').forEach(b => b.onclick = () => practicePick(pane, D, b.dataset.wid));
    const go = el.querySelector('[data-go-session]');
    go.onclick = () => { if (sel) startSession(sel); };
  });
}

/* ============ Learner: Session engine ============ */
function startSession(wordId) {
  const word = state.words.find(w => w.word_id === wordId);
  if (!word) return;
  Object.assign(SESSION, {
    word, startedAt: new Date().toISOString(), elapsed: 0, reps: 0,
    timeLimit: SESSION_TIME_LIMIT, repGoal: SESSION_REP_GOAL,
    extraMin: 0, extraReps: 0, popup: false, running: true, last: Date.now()
  });
  $('#session-word').textContent = word.text;
  $('#session-view').classList.remove('hidden');
  clearInterval(SESSION.timer);
  SESSION.timer = setInterval(tick, 250);
  updateSessionUI();
}

function tick() {
  if (SESSION.running) {
    const now = Date.now();
    SESSION.elapsed += (now - SESSION.last) / 1000;
    SESSION.last = now;
  }
  updateSessionUI();
  checkMilestone();
}

function pause() { SESSION.running = false; }
function resume() {
  if (SESSION.popup) return;
  SESSION.running = true;
  SESSION.last = Date.now();
}

function tap() {
  if (!SESSION.running) return;
  SESSION.reps++;
  updateSessionUI();
  checkMilestone();
}

function updateSessionUI() {
  const S = SESSION;
  $('#session-reps').textContent = S.reps;
  if (S.timeLimit !== null) {
    $('#session-timer-label').textContent = 'Time left';
    $('#session-timer').textContent = mmss(S.timeLimit - S.elapsed);
  } else {
    $('#session-timer-label').textContent = 'Time (no limit)';
    $('#session-timer').textContent = mmss(S.elapsed);
  }
  if (S.repGoal !== null) {
    $('#session-goal').textContent = `Goal: ${S.repGoal} reps`;
    $('#session-bar').style.width = Math.min(100, (S.reps / S.repGoal) * 100) + '%';
  } else {
    $('#session-goal').textContent = 'Session ends at the time limit';
    $('#session-bar').style.width = '100%';
  }
}

function checkMilestone() {
  if (SESSION.popup || !SESSION.running) return;
  const timeUp = SESSION.timeLimit !== null && SESSION.elapsed >= SESSION.timeLimit;
  const repsUp = SESSION.repGoal !== null && SESSION.reps >= SESSION.repGoal;
  if (repsUp) showMilestone('reps');
  else if (timeUp) showMilestone('time');
}

function showMilestone(type) {
  const S = SESSION;
  pause();
  S.popup = true;

  const options = [
    { label: '+5 minutes', fn: () => addTime(5, type) },
    { label: '+10 minutes', fn: () => addTime(10, type) }
  ];
  if (type === 'time' && S.repGoal !== null) {
    options.push({ label: `Continue until ${S.repGoal} reps`, fn: () => { S.timeLimit = null; } });
  }
  if (type === 'reps') {
    [100, 150, 200].forEach(n => options.push({ label: `+${n} reps`, fn: () => addReps(n) }));
  }

  const box = openModal(`<h2>Time's up. Have you mastered this word?</h2>
    <p class="muted">${S.reps} reps · ${mmss(S.elapsed)}</p>
    <div id="ms-main" class="col">
      <button class="btn" data-better>a) I can do better</button>
      <button class="btn primary" data-end>b) Yes. End session now.</button>
    </div>
    <div id="ms-more" class="col hidden">
      ${options.map((o, i) => `<button class="btn" data-opt="${i}">${esc(o.label)}</button>`).join('')}
      <button class="btn ghost" data-back>Back</button>
    </div>`);

  box.querySelector('[data-better]').onclick = () => {
    box.querySelector('#ms-main').classList.add('hidden');
    box.querySelector('#ms-more').classList.remove('hidden');
  };
  box.querySelector('[data-back]').onclick = () => {
    box.querySelector('#ms-main').classList.remove('hidden');
    box.querySelector('#ms-more').classList.add('hidden');
  };
  box.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => {
    options[+b.dataset.opt].fn();
    closeModal();
    S.popup = false;
    resume();
    updateSessionUI();
  });
  box.querySelector('[data-end]').onclick = () => {
    closeModal();
    S.popup = false;
    endSession('Completed');
  };
}

function addTime(min, type) {
  const S = SESSION;
  S.timeLimit = Math.max(S.timeLimit ?? 0, S.elapsed) + min * 60;
  S.extraMin += min;
  if (type === 'reps') S.repGoal = null;
}

function addReps(n) {
  SESSION.repGoal = SESSION.reps + n;
  SESSION.extraReps += n;
}

async function onStop() {
  pause();
  const yes = await confirmBox(
    'Are you sure? Stopping before completing the session will NOT count as a completed session.',
    'Yes', 'No');
  if (yes) return endSession('Incomplete');
  resume();
}

async function endSession(status) {
  pause();
  try {
    await api('saveSession', {
      word_id: SESSION.word.word_id,
      started_at: SESSION.startedAt,
      duration_seconds: Math.floor(SESSION.elapsed),
      repetitions: SESSION.reps,
      extra_minutes: SESSION.extraMin,
      extra_reps: SESSION.extraReps,
      status
    });
  } catch (err) {
    toast('Could not save: ' + err.message);
    resume();
    return;
  }
  clearInterval(SESSION.timer);
  SESSION.popup = false;
  $('#session-view').classList.add('hidden');
  toast(status === 'Completed' ? 'Session completed.' : 'Session saved as incomplete.');
  await refreshLearner();
  switchTab('activity');
}

function openAddWord(onAdded) {
  const box = openModal(`<h2>New item</h2>
    <form id="add-word-form" class="col">
      <label>Word, group, or sentence<input id="new-text" maxlength="200" required></label>
      <fieldset class="types">
        <legend class="muted">Choose the type</legend>
        ${Object.entries(TYPE_INFO).map(([k, v], i) => `
          <label class="type-opt">
            <input type="radio" name="type" value="${esc(k)}" ${i === 0 ? 'checked' : ''}>
            <span><strong>${esc(k)}</strong>: ${esc(v.text)}<br><em>Example: ${esc(v.example)}</em></span>
          </label>`).join('')}
      </fieldset>
      <div class="row">
        <button type="button" class="btn ghost" data-close>Cancel</button>
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`);
  box.querySelector('[data-close]').onclick = closeModal;
  box.querySelector('#add-word-form').addEventListener('submit', async e => {
    e.preventDefault();
    const text = box.querySelector('#new-text').value.trim();
    const type = box.querySelector('input[name=type]:checked').value;
    try {
      const { word } = await api('addWord', { text, type });
      closeModal();
      toast('Item added.');
      onAdded(word);
    } catch (err) {
      toast(err.message);
    }
  });
}

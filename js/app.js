/* ============ Constants ============ */
const DEFAULT_THEME = { bg: '#1B2413', surface: '#28351B', accent: '#D4AF61', text: '#F5F3EA', muted: '#D9D6C8' };
const PRESETS = {
  'Speaking Mastery Protocol (default)': DEFAULT_THEME,
  'Olive Night': { bg: '#1B2413', surface: '#3D4B2B', accent: '#B08945', text: '#E6D6B8', muted: '#D9D6C8' },
  'Ivory Light': { bg: '#F5F3EA', surface: '#D9D6C8', accent: '#B08945', text: '#4A4F43', muted: '#4A4F43' }
};
const TYPE_INFO = {
  'Word': { text: 'One single word.', example: 'exclamation' },
  'Word Transition': { text: 'Two or three words that belong together as one unit.', example: 'Front Desk' },
  'Sentence': { text: 'Four or more words.', example: 'I would like to book a table for two.' }
};
const SESSION_TIME_LIMIT = 20 * 60; // seconds
const SESSION_REP_GOAL = 500;

/* ============ State ============ */
const state = {
  user: null,
  words: [],
  sessions: [],
  filter: 'all',
  selectedWordId: null,
  teacher: { students: [], selected: null, sessions: [], view: 'list', month: new Date(), dayKey: null }
};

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
const fmtDate = iso => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const luminance = hex => {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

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

function showScreen(name) {
  $('#login-view').classList.toggle('hidden', name !== 'login');
  $('#app-view').classList.toggle('hidden', name !== 'app');
  $('#teacher-view').classList.toggle('hidden', name !== 'teacher');
}

function applyTheme(theme) {
  const t = { ...DEFAULT_THEME, ...(theme || {}) };
  const s = document.documentElement.style;
  s.setProperty('--bg', t.bg);
  s.setProperty('--surface', t.surface);
  s.setProperty('--accent', t.accent);
  s.setProperty('--text', t.text);
  s.setProperty('--muted', t.muted);
}

function logoutLocal() {
  localStorage.removeItem('vet_token');
  localStorage.removeItem('vet_user');
  state.user = null;
  applyTheme(DEFAULT_THEME);
  showScreen('login');
}

/* ============ Startup ============ */
document.addEventListener('DOMContentLoaded', init);

async function init() {
  setLoading(true);
  try {
    bindStatic();
    applyTheme(DEFAULT_THEME);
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
  applyTheme(state.user.theme);
  if (state.user.role === 'teacher') {
    showScreen('teacher');
    await loadStudents();
  } else {
    showScreen('app');
    $('#greeting').textContent = 'Hi, ' + state.user.display_name;
    await Promise.all([loadWords(), loadSessions()]);
    fillPrefs();
    switchTab('start');
  }
}

/* ============ Event wiring (once) ============ */
function bindStatic() {
  // Login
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

  // Logout (both views)
  $$('[data-logout]').forEach(b => b.addEventListener('click', async () => {
    try { await api('logout'); } catch (_) {}
    logoutLocal();
  }));

  // Learner tab bar and filters
  $$('.tabbar [data-go]').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.go)));
  $$('[data-filter]').forEach(b => b.addEventListener('click', () => {
    state.filter = b.dataset.filter;
    $$('[data-filter]').forEach(x => x.classList.toggle('active', x === b));
    renderLibrary();
  }));
  $('#word-list').addEventListener('click', e => {
    const li = e.target.closest('[data-id]');
    if (!li) return;
    state.selectedWordId = li.dataset.id;
    renderLibrary();
    const w = state.words.find(x => x.word_id === li.dataset.id);
    toast('Selected: ' + w.text);
  });
  $('#add-word-btn').addEventListener('click', openAddWord);
  $('#start-session-btn').addEventListener('click', openWordPicker);

  // Preferences
  $('#prefs-form').addEventListener('submit', savePrefs);
  $('#pref-preset').addEventListener('change', e => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    $('#pref-bg').value = p.bg;
    $('#pref-surface').value = p.surface;
    $('#pref-accent').value = p.accent;
  });
  $('#pref-reset').addEventListener('click', () => {
    $('#pref-bg').value = DEFAULT_THEME.bg;
    $('#pref-surface').value = DEFAULT_THEME.surface;
    $('#pref-accent').value = DEFAULT_THEME.accent;
    $('#pref-preset').value = Object.keys(PRESETS)[0];
  });

  // Session controls
  $('#tap-btn').addEventListener('click', tap);
  $('#undo-btn').addEventListener('click', () => {
    if (!SESSION.running) return;
    SESSION.reps = Math.max(0, SESSION.reps - 1);
    updateSessionUI();
  });
  $('#stop-btn').addEventListener('click', onStop);

  // Teacher
  $('#create-student-form').addEventListener('submit', createStudent);
  $('#confirm-student-btn').addEventListener('click', () => {
    if (!state.teacher.selected) return toast('Select a student first.');
    openStudent(state.teacher.selected);
  });
  $('#reset-code-btn').addEventListener('click', resetCode);
  $$('[data-tview]').forEach(b => b.addEventListener('click', () => {
    state.teacher.view = b.dataset.tview;
    renderTeacherSessions();
  }));
  $('#student-list').addEventListener('click', e => {
    const li = e.target.closest('[data-sid]');
    if (!li) return;
    state.teacher.selected = li.dataset.sid;
    renderStudents();
  });
  $('#teacher-list-view').addEventListener('click', e => {
    const li = e.target.closest('[data-sidx]');
    if (li) showSessionDetail(state.teacher.sessions[+li.dataset.sidx]);
  });
  $('#teacher-calendar-view').addEventListener('click', e => {
    const T = state.teacher;
    if (e.target.closest('#cal-prev')) { T.month = new Date(T.month.getFullYear(), T.month.getMonth() - 1, 1); return renderCalendar(); }
    if (e.target.closest('#cal-next')) { T.month = new Date(T.month.getFullYear(), T.month.getMonth() + 1, 1); return renderCalendar(); }
    const single = e.target.closest('[data-single]');
    if (single) {
      const s = T.sessions.find(x => dayKey(new Date(x.started_at)) === single.dataset.single);
      return s && showSessionDetail(s);
    }
    const day = e.target.closest('[data-day]');
    if (day) { T.dayKey = day.dataset.day; renderDayDetail(); return; }
    const item = e.target.closest('[data-sidx]');
    if (item) showSessionDetail(T.sessions[+item.dataset.sidx]);
  });
}

function switchTab(name) {
  $$('.tab').forEach(t => t.classList.toggle('hidden', t.dataset.tab !== name));
  $$('.tabbar [data-go]').forEach(b => b.classList.toggle('active', b.dataset.go === name));
  if (name === 'library') loadWords();
  if (name === 'progress') loadSessions();
  if (name === 'prefs') fillPrefs();
}

/* ============ Learner: data ============ */
async function loadWords() {
  const { words } = await api('getWords');
  state.words = words;
  renderLibrary();
}

async function loadSessions() {
  const { sessions } = await api('getSessions');
  state.sessions = sessions;
  renderProgress();
}

/* ============ Library ============ */
function renderLibrary() {
  const list = state.words.filter(w =>
    state.filter === 'all' ||
    (state.filter === 'practice' ? w.status === 'To Practice' : w.status === 'Completed'));
  $('#word-list').innerHTML = list.length
    ? list.map(w => `<li class="item ${w.word_id === state.selectedWordId ? 'selected' : ''}" data-id="${esc(w.word_id)}">
        <div><strong>${esc(w.text)}</strong><span class="badge">${esc(w.type)}</span></div>
        <span class="status ${w.status === 'Completed' ? 'done' : ''}">${esc(w.status)}</span>
      </li>`).join('')
    : '<li class="empty">No items here yet.</li>';
}

function openAddWord() {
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
      state.words.unshift(word);
      state.selectedWordId = word.word_id;
      closeModal();
      renderLibrary();
      toast('Item added and selected.');
    } catch (err) {
      toast(err.message);
    }
  });
}

/* ============ Start Session: picker ============ */
function openWordPicker() {
  if (!state.words.length) {
    const box = openModal(`<h2>No items yet</h2><p>Add a word, word transition, or sentence in the Library first.</p>
      <div class="row"><button class="btn primary" data-close>OK</button></div>`);
    box.querySelector('[data-close]').onclick = closeModal;
    return;
  }
  let sel = state.selectedWordId;
  const box = openModal(`<h2>Choose an item to master</h2>
    <ul class="list">${state.words.map(w => `
      <li class="item ${w.word_id === sel ? 'selected' : ''}" data-pick="${esc(w.word_id)}">
        <div><strong>${esc(w.text)}</strong><span class="badge">${esc(w.type)}</span></div>
        <span class="status ${w.status === 'Completed' ? 'done' : ''}">${esc(w.status)}</span>
      </li>`).join('')}</ul>
    <div class="row">
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" id="picker-go">Begin</button>
    </div>`);
  box.querySelector('[data-close]').onclick = closeModal;
  box.querySelectorAll('[data-pick]').forEach(li => li.onclick = () => {
    sel = li.dataset.pick;
    box.querySelectorAll('[data-pick]').forEach(x => x.classList.toggle('selected', x === li));
  });
  box.querySelector('#picker-go').onclick = () => {
    if (!sel) return toast('Choose an item first.');
    closeModal();
    state.selectedWordId = sel;
    startSession(sel);
  };
}

/* ============ Session engine ============ */
function startSession(wordId) {
  const word = state.words.find(w => w.word_id === wordId);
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
  if (type === 'reps') S.repGoal = null; // 500 reps already met; session ends at the new time limit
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
  await Promise.all([loadWords(), loadSessions()]);
  switchTab('progress');
}

/* ============ Progress ============ */
function renderProgress() {
  $('#session-list').innerHTML = state.sessions.length
    ? state.sessions.map(s => `<li class="item">
        <div><strong>${esc(s.word_text)}</strong><small>${fmtDate(s.started_at)}</small></div>
        <div class="stats">
          <span>${s.repetitions} reps · ${mmss(s.duration_seconds)}</span>
          <span class="status ${s.status === 'Completed' ? 'done' : 'warn'}">${esc(s.status)}</span>
        </div>
      </li>`).join('')
    : '<li class="empty">No sessions yet.</li>';
}

/* ============ Preferences ============ */
function fillPrefs() {
  const u = state.user;
  const t = { ...DEFAULT_THEME, ...(u.theme || {}) };
  $('#pref-name').value = u.display_name || '';
  $('#pref-preset').innerHTML = Object.keys(PRESETS).map(k => `<option>${esc(k)}</option>`).join('');
  $('#pref-bg').value = t.bg;
  $('#pref-surface').value = t.surface;
  $('#pref-accent').value = t.accent;
}

async function savePrefs(e) {
  e.preventDefault();
  const bg = $('#pref-bg').value, surface = $('#pref-surface').value, accent = $('#pref-accent').value;
  const dark = luminance(bg) < 0.5;
  const theme = {
    bg, surface, accent,
    text: dark ? '#F5F3EA' : '#4A4F43',
    muted: dark ? '#D9D6C8' : '#4A4F43'
  };
  const name = $('#pref-name').value.trim() || state.user.username;
  try {
    const { user } = await api('updateProfile', { display_name: name, theme });
    state.user = { ...state.user, ...user };
    localStorage.setItem('vet_user', JSON.stringify(state.user));
    applyTheme(state.user.theme);
    $('#greeting').textContent = 'Hi, ' + state.user.display_name;
    toast('Preferences saved.');
  } catch (err) {
    toast(err.message);
  }
}

/* ============ Teacher ============ */
async function loadStudents() {
  const { students } = await api('listStudents');
  state.teacher.students = students;
  renderStudents();
}

function renderStudents() {
  const sel = state.teacher.selected;
  $('#student-list').innerHTML = state.teacher.students.length
    ? state.teacher.students.map(s => `<li class="item ${s.user_id === sel ? 'selected' : ''}" data-sid="${esc(s.user_id)}">
        <div><strong>${esc(s.display_name)}</strong><small>@${esc(s.username)}</small></div>
      </li>`).join('')
    : '<li class="empty">No students yet. Create one above.</li>';
}

async function createStudent(e) {
  e.preventDefault();
  try {
    const { student, code } = await api('createStudent', {
      username: $('#new-student-username').value.trim(),
      display_name: $('#new-student-name').value.trim()
    });
    $('#create-student-form').reset();
    state.teacher.students.push(student);
    renderStudents();
    const box = openModal(`<h2>Student created</h2>
      <p>Login for <strong>${esc(student.username)}</strong>:</p>
      <p class="code">${esc(code)}</p>
      <p class="muted">Give this 5-digit code to the student. It is shown only now.</p>
      <div class="row"><button class="btn primary" data-close>OK</button></div>`);
    box.querySelector('[data-close]').onclick = closeModal;
  } catch (err) {
    toast(err.message);
  }
}

async function resetCode() {
  if (!state.teacher.selected) return toast('Select a student first.');
  const yes = await confirmBox('Generate a new code? The student\'s old code will stop working.', 'Yes', 'Cancel');
  if (!yes) return;
  try {
    const { code } = await api('resetStudentCode', { student_id: state.teacher.selected });
    const box = openModal(`<h2>New code</h2>
      <p class="code">${esc(code)}</p>
      <p class="muted">Give this to the student. It is shown only now.</p>
      <div class="row"><button class="btn primary" data-close>OK</button></div>`);
    box.querySelector('[data-close]').onclick = closeModal;
  } catch (err) {
    toast(err.message);
  }
}

async function openStudent(sid) {
  const T = state.teacher;
  T.selected = sid;
  const { sessions } = await api('getStudentSessions', { student_id: sid });
  T.sessions = sessions.sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
  T.dayKey = null;
  const st = T.students.find(s => s.user_id === sid);
  $('#student-title').textContent = st ? st.display_name : 'Student';
  $('#student-panel').classList.remove('hidden');
  renderStudents();
  renderTeacherSessions();
}

function renderTeacherSessions() {
  const T = state.teacher;
  $$('[data-tview]').forEach(b => b.classList.toggle('active', b.dataset.tview === T.view));
  $('#teacher-list-view').classList.toggle('hidden', T.view !== 'list');
  $('#teacher-calendar-view').classList.toggle('hidden', T.view !== 'calendar');
  if (T.view === 'list') renderTeacherList();
  else renderCalendar();
}

function renderTeacherList() {
  const items = state.teacher.sessions;
  $('#teacher-list-view').innerHTML = items.length
    ? `<ul class="list">${items.map((s, i) => `<li class="item" data-sidx="${i}">
        <div><strong>${esc(s.word_text)}</strong><small>${fmtDate(s.started_at)}</small></div>
        <span class="status ${s.status === 'Completed' ? 'done' : 'warn'}">${esc(s.status)}</span>
      </li>`).join('')}</ul>`
    : '<p class="muted">No sessions yet.</p>';
}

function renderCalendar() {
  const T = state.teacher;
  const y = T.month.getFullYear(), mo = T.month.getMonth();
  const byDay = {};
  T.sessions.forEach((s, idx) => {
    const k = dayKey(new Date(s.started_at));
    (byDay[k] = byDay[k] || []).push(idx);
  });
  const startPad = new Date(y, mo, 1).getDay();
  const daysInMonth = new Date(y, mo + 1, 0).getDate();
  let cells = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < startPad; i++) cells += '<div></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const key = dayKey(new Date(y, mo, d));
    const idxs = byDay[key] || [];
    let body = '';
    if (idxs.length === 1) body = `<button class="day-single" data-single="${key}">${esc(T.sessions[idxs[0]].word_text)}</button>`;
    else if (idxs.length > 1) body = `<button class="btn small" data-day="${key}">${idxs.length} sessions</button>`;
    cells += `<div class="day"><div class="day-num">${d}</div>${body}</div>`;
  }
  $('#teacher-calendar-view').innerHTML = `
    <div class="cal-head">
      <button class="btn small" id="cal-prev">‹</button>
      <strong>${T.month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</strong>
      <button class="btn small" id="cal-next">›</button>
    </div>
    <div class="cal">${cells}</div>
    <div id="day-detail"></div>`;
  renderDayDetail();
}

function renderDayDetail() {
  const T = state.teacher;
  const el = $('#day-detail');
  if (!el) return;
  if (!T.dayKey) { el.innerHTML = ''; return; }
  const list = T.sessions
    .map((s, idx) => ({ s, idx }))
    .filter(x => dayKey(new Date(x.s.started_at)) === T.dayKey);
  el.innerHTML = `<h2>${esc(T.dayKey)}</h2><ul class="list">${list.map(x => `<li class="item" data-sidx="${x.idx}">
      <div><strong>${esc(x.s.word_text)}</strong><small>${fmtDate(x.s.started_at)}</small></div>
      <span class="status ${x.s.status === 'Completed' ? 'done' : 'warn'}">${esc(x.s.status)}</span>
    </li>`).join('')}</ul>`;
}

function showSessionDetail(s) {
  if (!s) return;
  const box = openModal(`<h2>${esc(s.word_text)}</h2>
    <ul class="details">
      <li>Date: <strong>${fmtDate(s.started_at)}</strong></li>
      <li>Attempts (repetitions): <strong>${s.repetitions}</strong></li>
      <li>Time: <strong>${mmss(s.duration_seconds)}</strong></li>
      <li>Status: <strong>${esc(s.status)}</strong></li>
      <li>Extra time added: <strong>${s.extra_minutes} min</strong></li>
      <li>Extra reps added: <strong>${s.extra_reps}</strong></li>
    </ul>
    <div class="row"><button class="btn primary" data-close>Close</button></div>`);
  box.querySelector('[data-close]').onclick = closeModal;
}

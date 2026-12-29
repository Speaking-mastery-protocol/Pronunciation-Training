/* ============ Admin console ============
   Tab 1: Create New Learner. Tab 2: Learners > one learner > Activity (default) / Sessions / Settings.
   Uses the shared helpers in app.js and only the existing server actions. */
const USERNAME_RULE = /^[A-Za-z0-9_.-]{3,30}$/;
const CODE_RULE = /^\d{5}$/;
const USERNAME_HELP = 'Use 3 to 30 letters, numbers, dots, dashes or underscores, with no spaces.';
const CODE_HELP = 'Use exactly 5 digits.';
const DAY_CHIPS = 3; // sessions listed inside one calendar day before "+ more"

admin.codes = {}; // passwords set during this visit, by user_id. Kept in memory only.

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const hoursMin = sec => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const statusText = s => s.status === 'Completed' ? 'Completed' : 'Stopped early';
const newestFirst = (a, b) => new Date(b.started_at) - new Date(a.started_at);
const typeOf = s => (admin.data.words.find(w => w.word_id === s.word_id) || {}).type || '';
const learnersCrumb = () => crumb('Learners', () => adminTab('learners'));

function adminTab(name) {
  $$('#admin-tabs [data-admin]').forEach(b => b.classList.toggle('active', b.dataset.admin === name));
  if (name === 'new') return newLearnerView(1, { username: '', display_name: '', code: '' });
  return adminLearners();
}

/* Runs a request for the admin pane. A failure is shown in the pane with a retry button. */
async function adminLoad(work, retry) {
  try {
    await work();
    return true;
  } catch (err) {
    if (!state.user) return false; // the login ended, so the login screen is showing
    const msg = err.message === 'Unknown action.'
      ? 'The server is running an older version of the script, so it cannot answer the admin console. Deploy a new version of the script, then try again.'
      : err.message;
    paint(adminPane(), [], `<div class="card"><h2>Could not load</h2><p>${esc(msg)}</p>
      <button class="btn primary" data-retry>Try again</button></div>`, el => { el.querySelector('[data-retry]').onclick = retry; });
    return false;
  }
}

async function loadStudents() {
  admin.students = (await api('listStudents')).students;
}

/* ============ Tab 1: Create New Learner (3 steps) ============ */
function newLearnerView(step, draft) {
  const S = [
    { key: 'username', title: 'Create name', label: 'Name (the learner logs in with it)', attrs: 'maxlength="30" autocapitalize="none" required', ok: v => USERNAME_RULE.test(v), help: USERNAME_HELP },
    { key: 'display_name', title: 'Display name', label: 'Display name (leave empty to use the name)', attrs: 'maxlength="60"', ok: () => true },
    { key: 'code', title: 'Create 5-digit password', label: '5-digit password', attrs: 'inputmode="numeric" maxlength="5" required', ok: v => CODE_RULE.test(v), help: CODE_HELP }
  ][step - 1];
  paint(adminPane(), [], `<div class="card">
      <p class="step-note">Step ${step} of 3</p>
      <h2>${S.title}</h2>
      <form id="nl-form" class="col" novalidate>
        <label>${S.label}<input id="nl-val" value="${esc(draft[S.key])}" ${S.attrs} autocomplete="off"></label>
        <p class="error" id="nl-err" role="alert"></p>
        <div class="row">
          ${step > 1 ? '<button type="button" class="btn ghost" data-back>Back</button>' : ''}
          <button class="btn primary" type="submit">${step === 3 ? 'Create Learner' : 'Continue'}</button>
        </div>
      </form>
    </div>`, el => {
    const input = el.querySelector('#nl-val');
    if (step > 1) input.focus();
    el.querySelector('#nl-form').addEventListener('submit', async e => {
      e.preventDefault();
      const v = input.value.trim(), err = el.querySelector('#nl-err');
      if (!S.ok(v)) { err.textContent = S.help; return; }
      const next = { ...draft, [S.key]: v };
      if (step < 3) return newLearnerView(step + 1, next);
      try {
        const { student } = await api('createStudent', { ...next, display_name: next.display_name || next.username });
        admin.codes[student.user_id] = next.code;
        toast('Learner created.');
        adminTab('learners');
      } catch (ex) {
        err.textContent = ex.message;
      }
    });
    const back = el.querySelector('[data-back]');
    if (back) back.onclick = () => newLearnerView(step - 1, { ...draft, [S.key]: input.value.trim() });
  });
}

/* ============ Tab 2: Learners ============ */
async function adminLearners() {
  if (!await adminLoad(loadStudents, () => adminTab('learners'))) return;
  const body = admin.students.length
    ? `<div class="gallery">${admin.students.map(s => `<button class="tile-card" data-lid="${esc(s.user_id)}">
        <strong>${esc(s.display_name)}</strong><small>${esc(lastText(s.last_session_at))}</small></button>`).join('')}</div>`
    : '<p class="muted">No learners yet. Use Create New Learner to add one.</p>';
  paint(adminPane(), [crumb('Learners', () => adminTab('learners'))], body, el => {
    el.querySelectorAll('[data-lid]').forEach(b => b.onclick = () => openLearner(b.dataset.lid));
  });
}

async function openLearner(sid) {
  admin.cur = admin.students.find(s => s.user_id === sid);
  const ok = await adminLoad(async () => {
    const [s, w] = await Promise.all([
      api('getStudentSessions', { student_id: sid }),
      api('getStudentWords', { student_id: sid })
    ]);
    admin.data = { words: w.words, sessions: s.sessions.sort(newestFirst) };
  }, () => openLearner(sid));
  if (ok) learnerActivity();
}

/* Every learner screen: breadcrumbs, then the Activity / Sessions / Settings tabs, then the content */
const LEARNER_TABS = {
  activity: ['Activity', () => learnerActivity()],
  sessions: ['Sessions', () => learnerSessions()],
  settings: ['Settings', () => learnerSettings()]
};
function learnerPage(tab, trail, body, bind) {
  const nav = Object.entries(LEARNER_TABS).map(([k, [label]]) =>
    `<button class="${k === tab ? 'active' : ''}" ${k === tab ? 'aria-current="true"' : ''} data-ltab="${k}">${label}</button>`).join('');
  const crumbs = [learnersCrumb(), crumb(admin.cur.display_name, () => learnerActivity()), ...trail];
  paint(adminPane(), crumbs, `<nav class="ltabs" aria-label="Learner">${nav}</nav>${body}`, el => {
    el.querySelectorAll('[data-ltab]').forEach(b => b.onclick = LEARNER_TABS[b.dataset.ltab][1]);
    if (bind) bind(el);
  });
  window.scrollTo(0, 0);
}

/* ---------- Activity: calendar of the month ---------- */
function learnerActivity(month = new Date()) {
  const y = month.getFullYear(), mo = month.getMonth(), today = dayKey(new Date());
  const here = crumb('Activity', () => learnerActivity(month));
  const inMonth = admin.data.sessions.filter(s => {
    const d = new Date(s.started_at);
    return d.getFullYear() === y && d.getMonth() === mo;
  });
  const byDay = {};
  [...inMonth].reverse().forEach(s => (byDay[dayKey(new Date(s.started_at))] ||= []).push(s)); // earliest first

  let cells = DOW.map(d => `<div class="dow">${d}</div>`).join('') + '<div></div>'.repeat(new Date(y, mo, 1).getDay());
  for (let d = 1, n = new Date(y, mo + 1, 0).getDate(); d <= n; d++) {
    const key = dayKey(new Date(y, mo, d)), list = byDay[key] || [];
    const shown = list.length > DAY_CHIPS ? list.slice(0, DAY_CHIPS - 1) : list;
    const chips = shown.map(s => `<button class="chip ${s.status === 'Completed' ? '' : 'early'}" data-sid="${esc(s.session_id)}"
        title="${esc(s.word_text)} (${statusText(s)})">${esc(s.word_text)}</button>`).join('')
      + (list.length > shown.length ? `<button class="chip more" data-day="${key}">+${list.length - shown.length} more</button>` : '');
    const count = list.length
      ? `<button class="day-count" data-day="${key}" aria-label="${dayLabel(new Date(y, mo, d))}: ${plural(list.length, 'session')}">${list.length}</button>` : '';
    cells += `<div class="day ${key === today ? 'today' : ''}"><div class="day-num">${d}</div>${chips}${count}</div>`;
  }

  const done = inMonth.filter(s => s.status === 'Completed').length;
  const total = inMonth.reduce((t, s) => t + s.duration_seconds, 0);
  const summary = inMonth.length
    ? `${plural(inMonth.length, 'session')} · ${done} completed · ${inMonth.length - done} stopped early · ${hoursMin(total)} practiced`
    : 'No sessions this month.';
  learnerPage('activity', [here], `<div class="cal-head">
      <button class="btn small" data-prev aria-label="Previous month">‹</button>
      <strong>${month.toLocaleString('en-US', { month: 'long', year: 'numeric' })}</strong>
      <button class="btn small" data-next aria-label="Next month">›</button>
    </div>
    <p class="muted cal-sum">${summary}</p>
    <div class="cal admin-cal">${cells}</div>`, el => {
    el.querySelector('[data-prev]').onclick = () => learnerActivity(new Date(y, mo - 1, 1));
    el.querySelector('[data-next]').onclick = () => learnerActivity(new Date(y, mo + 1, 1));
    el.querySelectorAll('[data-sid]').forEach(b => b.onclick = () =>
      learnerSession('activity', [here], admin.data.sessions.find(s => s.session_id === b.dataset.sid)));
    el.querySelectorAll('[data-day]').forEach(b => b.onclick = () => {
      const list = byDay[b.dataset.day];
      if (list.length === 1) learnerSession('activity', [here], list[0]);
      else learnerDay([here], b.dataset.day, list);
    });
  });
}

function learnerDay(parents, key, list) {
  const [y, m, d] = key.split('-').map(Number);
  const trail = [...parents, crumb(dayLabel(new Date(y, m - 1, d)), () => learnerDay(parents, key, list))];
  learnerPage('activity', trail, `<div class="gallery">${list.map((s, i) => `<button class="tile-card" data-i="${i}">
      <strong>${esc(s.word_text)}</strong><small>${timeOf(s.started_at)} · ${statusText(s)}</small></button>`).join('')}</div>`, el => {
    el.querySelectorAll('[data-i]').forEach(b => b.onclick = () => learnerSession('activity', trail, list[+b.dataset.i]));
  });
}

/* ---------- One session: name, time, reps ---------- */
/* With added time or reps: "20 min + 5 min", and the recorded total below.
   Without: what was really done, and the goal below. */
function sessionInfo(s) {
  const goalMin = SESSION_TIME_LIMIT / 60;
  const time = s.extra_minutes
    ? [`${goalMin} min + ${s.extra_minutes} min`, `Practiced ${mmss(s.duration_seconds)} in total`]
    : [mmss(s.duration_seconds), `Goal: ${goalMin} minutes`];
  const reps = s.extra_reps
    ? [`${SESSION_REP_GOAL} reps + ${s.extra_reps} reps`, `Counted ${s.repetitions} in total`]
    : [plural(s.repetitions, 'rep'), `Goal: ${SESSION_REP_GOAL} reps`];
  const tile = (label, main, sub) => `<div class="tile"><small>${label}</small><strong>${esc(main)}</strong><span class="muted">${esc(sub)}</span></div>`;
  return `<p class="muted">${dayLabel(new Date(s.started_at))} · ${timeOf(s.started_at)} · <span class="${s.status === 'Completed' ? 'st-done' : 'st-early'}">${statusText(s)}</span></p>
    <div class="gallery tiles">${tile('Session name', s.word_text, typeOf(s))}${tile('Time', ...time)}${tile('Reps', ...reps)}</div>`;
}

function learnerSession(tab, parents, s) {
  learnerPage(tab, [...parents, crumb(s.word_text, () => learnerSession(tab, parents, s))], sessionInfo(s));
}

/* ---------- Sessions: board with the To Practice / Completed switch ---------- */
function learnerSessions(filter = 'practice') {
  const here = crumb('Sessions', () => learnerSessions(filter));
  const { words, sessions } = admin.data;
  const isDone = w => w.status === 'Completed';
  const list = words.filter(w => isDone(w) === (filter === 'completed'));
  const card = w => {
    const own = sessions.filter(s => s.word_id === w.word_id);
    const sub = own.length ? `${plural(own.length, 'session')} · last ${dayLabel(new Date(own[0].started_at))}` : 'Not practiced yet';
    return `<button class="kcard" data-wid="${esc(w.word_id)}"><strong>${esc(w.text)}</strong><small>${sub}</small></button>`;
  };
  const sw = (key, label) => `<button class="btn small ${filter === key ? 'active' : ''}" aria-pressed="${filter === key}" data-sw="${key}">${label} (${words.filter(w => isDone(w) === (key === 'completed')).length})</button>`;
  const cols = [['Word', 'Words'], ['Word Transition', 'Word Transitions'], ['Sentence', 'Sentences']];
  learnerPage('sessions', [here], `<div class="switch">${sw('practice', 'To Practice')}${sw('completed', 'Completed')}</div>
    <div class="kanban">${cols.map(([type, title]) => {
      const items = list.filter(w => w.type === type);
      return `<div class="kcol"><h3>${title}</h3>${items.map(card).join('') || '<p class="muted">None yet.</p>'}</div>`;
    }).join('')}</div>`, el => {
    el.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => learnerSessions(b.dataset.sw));
    el.querySelectorAll('[data-wid]').forEach(b => b.onclick = () => learnerItem([here], words.find(w => w.word_id === b.dataset.wid)));
  });
}

function learnerItem(parents, word) {
  const own = admin.data.sessions.filter(s => s.word_id === word.word_id);
  learnerPage('sessions', [...parents, crumb(word.text, () => learnerItem(parents, word))],
    own.map(s => `<div class="info-card">${sessionInfo(s)}</div>`).join('') || '<p class="muted">Not practiced yet.</p>');
}

/* ---------- Settings ---------- */
function learnerSettings() {
  const s = admin.cur;
  learnerPage('settings', [crumb('Settings', () => learnerSettings())], `<div class="gallery">
      ${menuTile('username', 'Name', `${s.username} (used to log in)`)}
      ${menuTile('name', 'Display Name', s.display_name)}
      ${menuTile('password', 'Password', 'Create a new 5-digit password')}
      ${menuTile('delete', 'Delete learner', 'Remove this learner and all their sessions')}
    </div>`, el => {
    const on = (key, fn) => { el.querySelector(`[data-menu=${key}]`).onclick = fn; };
    on('username', () => editField('Edit name', 'Name (used to log in)', s.username, async v => {
      if (!USERNAME_RULE.test(v)) throw new Error(USERNAME_HELP);
      await saveStudent({ username: v }, 'Name updated.');
    }));
    on('name', () => editField('Edit display name', 'Display name', s.display_name, async v => {
      if (!v) throw new Error('Enter a display name.');
      await saveStudent({ display_name: v }, 'Display name updated.');
    }));
    on('password', editPassword);
    on('delete', deleteLearner);
  });
}

async function saveStudent(fields, done) {
  await api('updateStudent', { student_id: admin.cur.user_id, ...fields });
  Object.assign(admin.cur, fields);
  learnerSettings();
  toast(done);
}

/* The server keeps only a scrambled form of each password, so only one set during this visit can be shown */
function editPassword() {
  const s = admin.cur, known = admin.codes[s.user_id];
  const box = openModal(`<h2>Password</h2>
    <p class="pw-now"><small class="muted">Current password</small>${known
      ? `<strong>${known}</strong><span class="muted">Note it down. It is hidden again after you log out or close this page.</span>`
      : '<span>Hidden. Passwords are stored scrambled, so this one cannot be shown. Create a new one to see it here.</span>'}</p>
    <form class="col" novalidate>
      <label>New 5-digit password<input id="pw" inputmode="numeric" maxlength="5" autocomplete="off"></label>
      <p class="error" id="pw-err" role="alert"></p>
      <div class="row">
        <button type="button" class="btn ghost" data-close>Close</button>
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`);
  box.querySelector('[data-close]').onclick = closeModal;
  box.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const v = box.querySelector('#pw').value.trim(), err = box.querySelector('#pw-err');
    if (!CODE_RULE.test(v)) { err.textContent = CODE_HELP; return; }
    try {
      await api('setStudentCode', { student_id: s.user_id, code: v });
      admin.codes[s.user_id] = v;
      editPassword(); // reopens with the new password showing
      toast('Password updated.');
    } catch (ex) {
      err.textContent = ex.message;
    }
  });
}

async function deleteLearner() {
  const s = admin.cur;
  if (!await confirmBox(`Delete ${s.display_name} and all their sessions? This cannot be undone.`, 'Delete', 'Cancel')) return;
  try {
    await api('deleteStudent', { student_id: s.user_id });
    delete admin.codes[s.user_id];
    toast('Learner deleted.');
    adminTab('learners');
  } catch (err) {
    toast(err.message);
  }
}

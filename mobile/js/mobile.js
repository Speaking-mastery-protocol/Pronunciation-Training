/***** Phone app: connects js/offline.js to the screens, shows sync status, and handles installing *****/
const isLearner = () => !!state.user && state.user.role !== 'teacher';

const OFF = createOffline({
  storage: localStorage,
  send: serverCall,
  online: () => navigator.onLine,
  hold: () => SESSION.active,          /* nothing is sent in the middle of a session */
  onChange: dataChanged => { syncPill(); if (dataChanged) afterSync(); },
  onAuth: askSignIn
});

/* ---------- Sync status ---------- */
function syncPill() {
  if (!isLearner()) return;
  const s = OFF.status(), p = $('#sync-pill');
  const set = (kind, text) => { p.className = 'pill ' + kind; p.textContent = text; };
  if (s.problem === 'auth') return set('warn', 'Log in to sync');
  if (!navigator.onLine || s.problem === 'offline') return set('off', s.pending ? 'Offline · saved' : 'Offline');
  if (s.syncing) return set('', 'Syncing…');
  if (s.pending) return set('warn', 'Waiting to sync');
  set('ok', 'Synced');
}

async function onPill() {
  if (OFF.status().problem === 'auth') return askSignIn(true);
  await OFF.sync();
  if (!isLearner()) return;
  const s = OFF.status();
  if (s.problem === 'auth') return;
  toast(s.pending ? 'Saved on this phone. It will sync when the connection is back.'
    : s.problem || !navigator.onLine ? 'You are offline. Everything you did before is synced.' : 'Everything is synced.');
}

/* ---------- Showing fresh data without disturbing the learner ---------- */
let redraw = null, lastSeen = '';
const busy = () => SESSION.active || !$('#modal').classList.contains('hidden');

function loadView() {
  const v = OFF.view();
  Object.assign(state, v);
  return JSON.stringify(v);
}
function afterSync() {
  if (!isLearner() || !OFF.ready()) return;
  const now = loadView();
  if (busy()) return;                  /* lastSeen stays old, so the next chance redraws */
  if (now !== lastSeen && redraw) {
    const y = window.scrollY;
    redraw();
    window.scrollTo(0, y);
  }
  lastSeen = now;
  showRejected();
}

function showRejected() {
  const list = OFF.takeRejected();
  if (!list.length) return;
  openModal(`<h2>${list.length === 1 ? 'One change could not be saved' : 'Some changes could not be saved'}</h2>
    <ul class="details">${list.map(r => `<li><strong>${esc(r.what)}</strong><br><span class="muted">${esc(r.why)}</span></li>`).join('')}</ul>
    <div class="row"><button class="btn primary" data-close>Got it</button></div>`).querySelector('[data-close]').onclick = closeModal;
}

/* ---------- Logging in again (the server ends each sign-in after a few hours) ---------- */
function askSignIn(force) {
  if (!isLearner() || (busy() && force !== true)) return;
  const box = openModal(`<h2>Log in to sync</h2>
    <p class="muted">Your login has expired. You can keep practicing. Your work is safe on this phone and syncs once you log in.</p>
    <form class="col">
      <label>Username<input id="again-user" autocomplete="username" autocapitalize="none" autocorrect="off" value="${esc(state.user.username)}" required></label>
      <label>5-digit code<input id="again-code" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="current-password" required></label>
      <p class="error" id="again-err"></p>
      <div class="row">
        <button type="button" class="btn ghost" data-close>Later</button>
        <button class="btn primary" type="submit">Log in</button>
      </div>
    </form>`);
  box.querySelector('[data-close]').onclick = closeModal;
  box.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = box.querySelector('#again-err');
    err.textContent = '';
    try {
      const r = await api('login', { username: box.querySelector('#again-user').value.trim(), code: box.querySelector('#again-code').value.trim() });
      if (r.user.user_id !== state.user.user_id) throw new Error('That is a different account. To switch accounts, log out first.');
      saveSignIn(r);
      closeModal();
      OFF.signedIn();
    } catch (ex) {
      err.textContent = ex.message;
    }
  });
}

function saveSignIn({ token, user }) {
  localStorage.setItem(LS.token, token);
  localStorage.setItem(LS.user, JSON.stringify(user));
  state.user = user;
  if (isLearner()) $('#greeting').textContent = 'Hi, ' + user.display_name;
}

async function okToLogOut() {
  if (!isLearner()) return true;
  if (OFF.pending() && navigator.onLine) {
    setLoading(true);
    try { await Promise.race([OFF.sync(), new Promise(r => setTimeout(r, 8000))]); } finally { setLoading(false); }
  }
  if (OFF.pending()) return confirmBox('Some of your work has not synced yet. It stays on this phone and syncs the next time you log in here. Log out?', 'Log out', 'Cancel');
  if (!navigator.onLine) return confirmBox('You are offline. You will need a connection to log in again. Log out?', 'Log out', 'Cancel');
  return true;
}

/* ---------- A session interrupted by the phone closing the app ---------- */
const draftKey = () => 'smpp.draft.' + state.user.user_id;
let draftAt = 0;
function saveDraft(now) {
  if (!SESSION.active || (!now && Date.now() - draftAt < 2000)) return;
  draftAt = Date.now();
  const { word, startedAt, elapsed, reps, timeLimit, repGoal, extraMin, extraReps } = SESSION;
  try { localStorage.setItem(draftKey(), JSON.stringify({ word, startedAt, elapsed, reps, timeLimit, repGoal, extraMin, extraReps })); } catch (_) {}
}
function clearDraft() { localStorage.removeItem(draftKey()); }

async function offerDraft() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(draftKey()) || 'null'); } catch (_) {}
  if (!d || SESSION.active) return;
  const go = await confirmBox(`Your practice of "${d.word.text}" was interrupted at ${d.reps} reps and ${mmss(d.elapsed)}. Do you want to continue it?`,
    'Continue', 'Save as incomplete');
  if (go) return openSession(d);
  try {
    OFF.saveSession(sessionPayload(d, 'Incomplete'), d.word.text);
    clearDraft();
    refreshLearner();
    if (redraw) redraw();
  } catch (err) { toast(err.message); }
}

/* Keeps the screen on during a session, where the phone allows it */
let wake = null;
async function keepAwake(on) {
  try {
    if (!on) { if (wake) await wake.release(); wake = null; }
    else if (navigator.wakeLock && !document.hidden) wake = await navigator.wakeLock.request('screen');
  } catch (_) { wake = null; }
}

/* ---------- Installing ---------- */
let installPrompt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installButtons() {
  const can = !standalone() && (!!installPrompt || isIOS());
  $$('[data-install]').forEach(b => b.classList.toggle('hidden', !can));
}
async function install() {
  if (installPrompt) {
    const p = installPrompt;
    installPrompt = null;
    p.prompt();
    await p.userChoice;
    installButtons();
    return;
  }
  openModal(`<h2>Install on iPhone or iPad</h2>
    <ol class="steps"><li>Open this page in Safari.</li>
      <li>Tap the <b>Share</b> button. On some iPhones it is inside the <b>•••</b> menu.</li>
      <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      <li>Open the app from your home screen and log in there while you are connected.</li></ol>
    <div class="row"><button class="btn primary" data-close>Got it</button></div>`).querySelector('[data-close]').onclick = closeModal;
}

/* ---------- Start-up, called by init() in app.js ---------- */
function mobileBoot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; installButtons(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; installButtons(); });
  $$('[data-install]').forEach(b => b.addEventListener('click', install));
  installButtons();
  $('#sync-pill').addEventListener('click', onPill);
  window.addEventListener('online', () => { if (isLearner()) { syncPill(); OFF.sync(); } });
  window.addEventListener('offline', syncPill);
  window.addEventListener('pagehide', () => saveDraft(true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return saveDraft(true);
    if (SESSION.active) keepAwake(true);
    else if (isLearner()) OFF.refresh();
  });
  setInterval(() => { if (isLearner()) OFF.tick(); }, 30000);
}

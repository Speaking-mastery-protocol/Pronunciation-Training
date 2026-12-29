/* CODE_GS=/path/to/Code.gs node --test tests/offline.test.js */
const test = require('node:test'), assert = require('node:assert');
const { createOffline } = require('../mobile/js/offline.js');
const { createServer } = require('./fake-server.js');
const skip = process.env.CODE_GS ? false : 'Set CODE_GS to the path of Code.gs';

const memory = () => { const m = {}; return { getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; }, m }; };
function phone(server, name, storage = memory()) {
  const p = { online: true, hold: false, fault: () => '', auth: 0, storage };
  const login = () => server.must({ action: 'login', username: name, code: '11111' });
  let { token, user } = login();
  const send = async (action, params) => {
    const f = p.online ? p.fault(action) : 'before';
    if (f === 'before') throw new Error('network');
    const r = server.call({ action, token, ...params });
    if (f === 'after') throw new Error('network');       /* saved, but the answer was lost */
    if (!r.ok) throw Object.assign(new Error(r.error), { answered: true, auth: r.error === 'SESSION_EXPIRED' });
    return r;
  };
  p.off = createOffline({ storage, send, settle: 0, online: () => p.online, hold: () => p.hold, onChange() {}, onAuth() { p.auth++; } });
  p.relogin = () => { token = login().token; return p.off.signedIn(); };
  p.off.open(user.user_id);
  p.settle = async () => { p.online = true; p.fault = () => ''; for (let i = 0; i < 20 && (p.off.pending() || i < 1); i++) await p.off.sync(); };
  return p;
}
const session = (word_id, n, status = 'Completed') => ({ word_id, started_at: new Date(Date.UTC(2026, 11, 1) + n * 3600e3 + 123).toISOString(),
  duration_seconds: 60 + n, repetitions: 500 + n, extra_minutes: 0, extra_reps: 0, status });
const setup = async () => { const s = createServer(); s.createStudent('ana', '11111'); const p = phone(s, 'ana'); await p.off.sync(); return { s, p }; };

test('item and session made offline reach the server with the right times', { skip }, async () => {
  const { s, p } = await setup();
  p.online = false;
  const id = p.off.addWord({ text: 'Front Desk', type: 'Word Transition' });
  p.off.saveSession(session(id, 5), 'Front Desk');
  assert.equal(p.off.view().words[0].status, 'Completed');
  assert.equal(s.rows('Words').length, 0);
  await p.settle();
  const v = p.off.view();
  assert.deepEqual([v.words.length, v.sessions.length, p.off.pending()], [1, 1, 0]);
  assert.equal(v.words[0].status, 'Completed');
  assert.equal(v.sessions[0].started_at, session(id, 5).started_at);
  assert.equal(v.sessions[0].word_id, p.off.resolve(id));
});

test('keeps the last 10 synced sessions, and every session that has not synced', { skip }, async () => {
  const { p } = await setup();
  const id = p.off.addWord({ text: 'exclamation', type: 'Word' });
  for (let i = 0; i < 13; i++) p.off.saveSession(session(id, i), 'exclamation');
  await p.settle();
  assert.equal(p.off.view().sessions.length, 13);      /* connected: older ones are shown too */
  const again = phone({ ...(await setup()).s }, 'ana', p.storage);
  again.online = false;
  const uid = Object.keys(p.storage.m)[0].replace('smpp.db.', '');
  again.off.open(uid);
  assert.equal(again.off.view().sessions.length, 10);
  assert.equal(again.off.view().trimmed, true);
  for (let i = 20; i < 32; i++) again.off.saveSession(session(id, i), 'exclamation');
  assert.equal(again.off.view().sessions.length, 22);
});

test('an expired login keeps the work and sends it after logging in again', { skip }, async () => {
  const { s, p } = await setup();
  s.expireAll();
  p.off.addWord({ text: 'hello', type: 'Word' });
  await p.off.sync();
  assert.equal(p.auth, 1);
  assert.equal(p.off.pending(), 1);
  p.off.close(true);
  assert.equal(Object.keys(p.storage.m).length, 1);
  p.off.open(Object.keys(p.storage.m)[0].replace('smpp.db.', ''));
  await p.relogin();
  await p.settle();
  assert.equal(s.rows('Words').length, 1);
});

test('nothing is sent during a session', { skip }, async () => {
  const { s, p } = await setup();
  p.hold = true;
  p.off.addWord({ text: 'hello', type: 'Word' });
  await p.off.sync();
  assert.equal(s.rows('Words').length, 0);
});

test('bad connections never lose or repeat anything', { skip }, async () => {
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let run = 0; run < 1000; run++) {
    const { s, p } = await setup();
    const words = [], made = [];
    for (let i = 0; i < 12; i++) {
      p.online = rnd() > 0.3;
      p.fault = () => { const x = rnd(); return x < 0.25 ? 'before' : x < 0.5 ? 'after' : ''; };
      if (!words.length || rnd() < 0.4) words.push(p.off.addWord({ text: 'w' + Math.floor(rnd() * 3), type: 'Word' }));
      else { const w = words[Math.floor(rnd() * words.length)]; made.push(i); p.off.saveSession(session(w, i, rnd() < 0.5 ? 'Completed' : 'Incomplete'), 'w'); }
      if (rnd() < 0.6) await p.off.sync();
    }
    await p.settle();
    assert.equal(p.off.pending(), 0);
    assert.equal(s.rows('Words').length, words.length, 'run ' + run);
    assert.equal(s.rows('Sessions').length, made.length, 'run ' + run);
    assert.equal(p.off.takeRejected().length, 0);
    const ids = new Set(s.rows('Words').map(r => r[0]));
    assert.ok(words.every(w => ids.has(p.off.resolve(w))));
    assert.equal(new Set(words.map(p.off.resolve)).size, words.length);
  }
});

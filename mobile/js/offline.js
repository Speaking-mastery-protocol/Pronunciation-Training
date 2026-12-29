/***** Offline store and sync for learners *****
 * New items and finished sessions are saved on the phone first, then sent in order when there is a connection.
 * The Apps Script does not need any change: this file only calls actions it already has.
 *
 * Stored per learner, in localStorage under "smpp.db.<user_id>":
 *   base      the last copy received from the server (all items, and the last 10 sessions)
 *   ops       items and sessions saved on this phone that the server has not confirmed yet
 *   map       id used on this phone -> id given by the server
 *   rejected  changes the server refused, kept until the learner has seen them
 * What the learner sees is always: base + ops. This file does not touch the screens.
 */
const OFFLINE_KEEP = 10; /* synced sessions kept on the phone */
const WORD_TYPES = ['Word', 'Word Transition', 'Sentence'];

function createOffline(cfg) {
  /* cfg: storage, send(action, params), online(), hold(), onChange(dataChanged), onAuth() */
  /* Answers that mean "this can never be accepted". Anything else is temporary and tried again. */
  const REFUSED = /item not found|invalid session status|please enter a word|too long|valid type/i;
  const SETTLE = cfg.settle === undefined ? 45000 : cfg.settle; /* time an unanswered request may still need on the server */

  let user = '', older = [], syncing = null, tail = Promise.resolve(), gen = 0, retryAt = 0, fails = 0, problem = '', lastTry = 0;

  const newId = () => 'L_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const isLocal = id => String(id || '').startsWith('L_');
  const ms = v => Date.parse(v) || 0;
  const same = (a, b) => String(a).trim() === String(b).trim();
  const stop = () => Object.assign(new Error('Signed out.'), { stop: true });
  const byNewest = k => (a, b) => ms(b[k]) - ms(a[k]);

  /* ---------- Storage ---------- */
  const key = () => 'smpp.db.' + user;
  const empty = () => ({ v: 1, base: null, ops: [], map: {}, rejected: [], more: 0 });
  function read() {
    try { const d = JSON.parse(cfg.storage.getItem(key()) || 'null'); if (d && d.v === 1) return d; } catch (e) {}
    return empty();
  }
  function write(db) {
    try { cfg.storage.setItem(key(), JSON.stringify(db)); }
    catch (e) { throw new Error('This phone has no storage space left for the app. Free some space, then try again.'); }
  }

  /* ---------- What the learner sees ---------- */
  function complete(words, id, at) {
    const w = words.find(x => x.word_id === id);
    if (w) { w.status = 'Completed'; w.completed_at = at; }
  }

  function view() {
    const db = read(), base = db.base || { words: [], sessions: [] };
    const words = base.words.map(w => ({ ...w }));
    const have = new Set(base.sessions.map(s => s.session_id));
    const sessions = base.sessions.concat(older.filter(s => !have.has(s.session_id)));
    db.ops.forEach(op => {
      if (op.k === 'addWord') {
        words.push({ word_id: op.id, text: op.p.text, type: op.p.type, status: 'To Practice', created_at: op.at, completed_at: '', pending: true });
      } else {
        sessions.push({ ...op.p, session_id: op.id, word_text: op.text, pending: true });
        if (op.p.status === 'Completed') complete(words, op.p.word_id, op.at);
      }
    });
    return {
      words: words.sort(byNewest('created_at')),
      sessions: sessions.sort(byNewest('started_at')),
      trimmed: db.more > 0 && !older.length
    };
  }

  const resolve = id => read().map[id] || id;

  function add(k, p, text) {
    const db = read();
    if (!db.base) throw new Error('Connect to the internet once so your items can be saved on this phone.');
    const op = { id: newId(), k, p, at: new Date().toISOString() };
    if (text !== undefined) op.text = text;
    db.ops.push(op);
    write(db);
    if (problem !== 'auth') retryAt = 0;
    sync();
    return op.id;
  }

  /* Same checks as the server, so a problem shows straight away */
  function addWord({ text, type }) {
    text = String(text || '').trim();
    if (!text) throw new Error('Please enter a word or sentence.');
    if (text.length > 200) throw new Error('That entry is too long.');
    if (!WORD_TYPES.includes(type)) throw new Error('Choose a valid type.');
    return add('addWord', { text, type });
  }

  function saveSession(p, wordText) {
    return add('saveSession', { ...p, word_id: resolve(p.word_id) }, wordText);
  }

  /* ---------- Sync ---------- */
  /* The server has this item: every change that points to it now uses the server's id */
  function linkWord(db, op, serverId) {
    db.map[op.id] = serverId;
    db.ops.forEach(o => { if (o.p.word_id === op.id) o.p.word_id = serverId; });
  }
  const drop = (db, op) => { db.ops = db.ops.filter(o => o.id !== op.id); };

  /* Sheets may turn an entry such as "42" into a number, so everything shown as text is made text again */
  const cleanWord = w => ({ ...w, text: String(w.text) });
  const cleanSession = s => ({ ...s, word_text: String(s.word_text) });

  /* Loads a fresh copy, and drops the changes that turn out to be in it already */
  async function pull(g) {
    const w = await cfg.send('getWords', {});
    const s = await cfg.send('getSessions', {});
    if (gen !== g) throw stop();
    const db = read(), words = w.words.map(cleanWord), sessions = s.sessions.map(cleanSession).sort(byNewest('started_at'));
    const known = new Set([...Object.values(db.map), ...(db.base ? db.base.words.map(x => x.word_id) : [])]);
    db.ops.filter(o => o.sent && o.k === 'addWord').forEach(op => {
      const hit = words.find(x => !known.has(x.word_id) && same(x.text, op.p.text) && x.type === op.p.type);
      if (hit) { known.add(hit.word_id); linkWord(db, op, hit.word_id); drop(db, op); }
    });
    db.ops.filter(o => o.sent && o.k === 'saveSession').forEach(op => {
      if (sessions.some(x => x.word_id === op.p.word_id && Math.abs(ms(x.started_at) - ms(op.p.started_at)) < 1000)) drop(db, op);
    });
    db.ops.forEach(o => { delete o.sent; });
    db.base = { words, sessions: sessions.slice(0, OFFLINE_KEEP) };
    db.more = Math.max(0, sessions.length - OFFLINE_KEEP);
    write(db);
    older = sessions.slice(OFFLINE_KEEP);
  }

  function refuse(db, op, why) {
    const label = o => o.k === 'addWord' ? `New item "${o.p.text}"` : `Practice of "${o.text}" (${o.p.repetitions} reps)`;
    const gone = db.ops.filter(o => o.id === op.id || o.p.word_id === op.id);
    gone.forEach(o => { db.rejected.push({ what: label(o), why }); drop(db, o); });
    write(db);
  }

  async function push(g) {
    let sent = 0;
    for (;;) {
      if (gen !== g) throw stop();
      if (cfg.hold()) return sent;
      let db = read(), op = db.ops[0];
      if (!op) return sent;
      if (op.sent) {
        /* An earlier try got no answer and may still have been saved: look before sending again */
        const wait = op.sent + SETTLE - Date.now();
        if (wait > 0) throw Object.assign(new Error('Waiting.'), { until: op.sent + SETTLE });
        await pull(g);
        continue;
      }
      if (isLocal(op.p.word_id)) { refuse(db, op, 'The item it belongs to could not be saved.'); continue; }
      op.sent = Date.now();
      write(db);
      let res = null, err = null;
      try { res = await cfg.send(op.k, op.p); } catch (e) { err = e; }
      if (gen !== g) throw stop();
      const id = op.id;
      db = read(); op = db.ops.find(o => o.id === id);
      if (!op) continue;
      if (err) {
        if (err.auth) { delete op.sent; write(db); throw err; } /* the server answered: nothing was saved */
        if (!err.answered || !REFUSED.test(err.message)) throw err;
        refuse(db, op, err.message);
        continue;
      }
      if (op.k === 'addWord') {
        linkWord(db, op, res.word.word_id);
        db.base.words.push(cleanWord(res.word));
      } else {
        db.base.sessions.push(cleanSession(res.session));
        if (op.p.status === 'Completed') complete(db.base.words, op.p.word_id, op.at);
      }
      drop(db, op);
      write(db);
      sent++;
      cfg.onChange(true);
    }
  }

  async function run(g) {
    do {
      await push(g);
      if (cfg.hold()) return;
      await pull(g);
    } while (read().ops.length);
  }

  /* Sends waiting changes and loads a fresh copy. Never throws; resolves true when everything is in step. */
  function sync() {
    if (!user || cfg.hold() || problem === 'auth') return Promise.resolve(false);
    if (syncing) return syncing;
    if (!cfg.online()) { problem = 'offline'; cfg.onChange(false); return Promise.resolve(false); }
    const g = gen, name = 'smpp.sync.' + user, locks = typeof navigator !== 'undefined' && navigator.locks;
    lastTry = Date.now();
    /* One sync at a time: across tabs with the browser's lock, and always within this page */
    const job = tail.then(() => locks ? locks.request(name, () => run(g)) : run(g));
    tail = job.catch(() => {});
    const mine = syncing = job.then(() => { problem = ''; fails = 0; retryAt = 0; return true; }, err => {
      if (err.stop || gen !== g) return false;
      if (err.until) { retryAt = err.until; return false; }
      problem = err.auth ? 'auth' : err.answered ? 'server' : 'offline';
      fails++;
      retryAt = Date.now() + Math.min(10 * 60000, 15000 * 2 ** Math.min(fails, 6));
      return false;
    }).then(ok => {
      if (syncing === mine) syncing = null;
      if (gen !== g) return false;
      cfg.onChange(true);
      if (problem === 'auth') cfg.onAuth();
      else if (ok && read().ops.length) sync(); /* something was saved in the last moment */
      return ok;
    });
    cfg.onChange(false);
    return mine;
  }

  function reset(name) { gen++; user = String(name || ''); older = []; syncing = null; problem = ''; fails = 0; retryAt = 0; lastTry = 0; }

  return {
    view, addWord, saveSession, sync, resolve,
    open: reset,
    /* Called after signing in again as the same learner */
    signedIn() { problem = ''; fails = 0; retryAt = 0; return sync(); },
    /* The copy on this phone is removed, unless it holds work that has not synced */
    close(forget) { if (forget && user && !read().ops.length) cfg.storage.removeItem(key()); reset(''); },
    ready: () => !!read().base,
    pending: () => read().ops.length,
    /* Regular check: send what is waiting, unless the last tries failed very recently */
    tick() { if (user && Date.now() >= retryAt && (read().ops.length || problem === 'offline')) sync(); },
    /* When the app comes back to the front */
    refresh() { if (user && problem === 'auth') cfg.onAuth(); else if (user && Date.now() - lastTry > 20000) sync(); },
    takeRejected() { const db = read(), r = db.rejected; if (r.length) { db.rejected = []; write(db); } return r; },
    status: () => ({ pending: read().ops.length, syncing: !!syncing, problem })
  };
}

if (typeof module !== 'undefined') module.exports = { createOffline, OFFLINE_KEEP };

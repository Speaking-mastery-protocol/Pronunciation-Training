/* CODE_GS=/path/to/Code.gs node --test tests/admin.test.js   (needs Playwright with Chromium)
   Set SHOTS=/some/folder to also save screenshots. */
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), http = require('http');
const { createServer } = require('./fake-server.js');
const skip = process.env.CODE_GS ? false : 'Set CODE_GS to the path of Code.gs';
const ROOT = path.join(__dirname, '..'), SHOTS = process.env.SHOTS;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };

/* Learner "maria", with sessions on fixed days of the current month */
function seed() {
  const s = createServer(), now = new Date();
  s.createStudent('maria', '11111');
  const { token } = s.must({ action: 'login', username: 'maria', code: '11111' });
  const at = (day, h) => new Date(now.getFullYear(), now.getMonth(), day, h, 5).toISOString();
  const add = (text, type) => s.must({ action: 'addWord', token, text, type }).word.word_id;
  const save = (word_id, started_at, duration_seconds, repetitions, extra_minutes, extra_reps, status) =>
    s.must({ action: 'saveSession', token, word_id, started_at, duration_seconds, repetitions, extra_minutes, extra_reps, status });
  const w1 = add('exclamation', 'Word'), w2 = add('thorough', 'Word'), t1 = add('Front Desk', 'Word Transition');
  const s1 = add('I would like to book a table for two.', 'Sentence');
  add('schedule', 'Word');
  add('<b>Check in</b>', 'Word Transition');
  save(w1, at(2, 9), 1500, 430, 5, 0, 'Completed');
  save(t1, at(5, 9), 1100, 600, 0, 100, 'Completed');
  save(w2, at(5, 11), 192, 84, 0, 0, 'Incomplete');
  save(s1, at(9, 8), 1200, 510, 0, 0, 'Completed');
  save(w1, at(9, 9), 900, 500, 0, 0, 'Completed');
  save(w2, at(9, 10), 300, 120, 0, 0, 'Incomplete');
  save(t1, at(9, 11), 700, 500, 0, 0, 'Completed');
  return s;
}

async function open(t, server, viewport) {
  const { chromium } = require('playwright');
  const web = http.createServer((q, r) => {
    const f = path.join(ROOT, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
    if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'text/plain' });
    r.end(fs.readFileSync(f));
  });
  await new Promise(ok => web.listen(0, ok));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); web.close(); });
  const page = await browser.newPage({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const net = { answer: null };
  await page.route('https://script.google.com/**', r => {
    const body = JSON.parse(r.request().postData());
    r.fulfill({ json: (net.answer && net.answer(body)) || server.call(body) });
  });
  await page.goto(`http://localhost:${web.address().port}/`);
  const login = async (name, code) => {
    await page.fill('#login-username', name);
    await page.fill('#login-code', code);
    await page.click('#login-form button');
  };
  const shot = async n => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
  return { page, errors, net, login, shot, text: s => page.locator(s).innerText() };
}
const DESKTOP = { width: 1200, height: 850 }, PHONE = { width: 390, height: 800 };

test('admin sees sessions, board and settings', { skip }, async t => {
  const s = seed(), { page, errors, login, shot, text } = await open(t, s, DESKTOP);
  await login(s.teacher.username, s.teacher.code);
  await page.waitForSelector('#nl-form');
  assert.match(await text('#admin-tabs'), /Create New Learner\s+Learners/);
  await shot('1-create-learner');
  await page.click('[data-admin=learners]');
  await page.waitForSelector('[data-lid]');
  await shot('2-learners');
  await page.click('[data-lid]');

  // Activity opens first
  assert.equal(await text('.ltabs .active'), 'Activity');
  assert.match(await text('.cal-sum'), /7 sessions · 5 completed · 2 stopped early · 1 h 38 min/);
  assert.equal(await page.locator('[data-sid]').count(), 5); // day 9 lists two, then "+2 more"
  await shot('3-activity');
  await page.click('[data-sid] >> text=exclamation');
  let tiles = await text('.tiles');
  assert.match(tiles, /exclamation\s+Word\s/);
  assert.match(tiles, /20 min \+ 5 min\s+Practiced 25:00 in total/);
  assert.match(tiles, /430 reps\s+Goal: 500 reps/);
  await shot('4-session');
  await page.click('[data-ltab=activity]');
  await page.click('[data-sid] >> text=Front Desk');
  tiles = await text('.tiles');
  assert.match(tiles, /18:20\s+Goal: 20 minutes/);
  assert.match(tiles, /500 reps \+ 100 reps\s+Counted 600 in total/);
  await page.click('[data-ltab=activity]');
  await page.click('text=+2 more');
  assert.equal(await page.locator('.tile-card').count(), 4);
  await page.click('.tile-card >> text=thorough');
  assert.match(await text('.tiles'), /5:00\s+Goal: 20 minutes/);
  await page.click('[data-crumb="2"]');
  await page.click('[data-prev]');
  assert.equal(await text('.cal-sum'), 'No sessions this month.');

  // Sessions board
  await page.click('[data-ltab=sessions]');
  assert.deepEqual(await page.locator('.kcol h3').allInnerTexts(), ['WORDS', 'WORD TRANSITIONS', 'SENTENCES']);
  assert.match(await text('[data-sw=practice]'), /\(3\)/);
  assert.match(await text('.kcol >> nth=0'), /thorough\s+2 sessions · last/);
  assert.match(await text('.kcol >> nth=1'), /<b>Check in<\/b>\s+Not practiced yet/);
  await page.click('.kcard >> text=thorough');
  assert.equal(await page.locator('.info-card').count(), 2);
  await page.click('[data-ltab=sessions]');
  await page.click('[data-sw=completed]');
  assert.equal(await page.locator('.kcard').count(), 3);
  await shot('5-sessions');

  // Settings
  await page.click('[data-ltab=settings]');
  await shot('6-settings');
  await page.click('[data-menu=username]');
  await page.fill('#ef', 'has space'); await page.click('.modal-box [type=submit]');
  assert.match(await text('#ef-err'), /no spaces/);
  await page.fill('#ef', 'maria.l'); await page.click('.modal-box [type=submit]');
  await page.waitForSelector('text=maria.l (used to log in)');
  await page.click('[data-menu=name]');
  await page.fill('#ef', 'Maria Lopez'); await page.click('.modal-box [type=submit]');
  await page.waitForSelector('.crumb >> text=Maria Lopez');
  await page.click('[data-menu=password]');
  assert.match(await text('.pw-now'), /Hidden/);
  await page.fill('#pw', '123'); await page.click('.modal-box [type=submit]');
  assert.match(await text('#pw-err'), /5 digits/);
  await page.fill('#pw', '48213'); await page.click('.modal-box [type=submit]');
  await page.waitForSelector('.pw-now strong');
  assert.equal(await text('.pw-now strong'), '48213');
  await shot('7-password');
  assert.equal(s.call({ action: 'login', username: 'maria.l', code: '48213' }).ok, true);
  assert.equal(s.call({ action: 'login', username: 'maria.l', code: '11111' }).ok, false);
  assert.ok(!JSON.stringify(s.rows('Users')).includes('48213'));
  assert.deepEqual(errors, []);
});

test('create, delete, and nothing left on screen after logging out', { skip }, async t => {
  const s = createServer(), { page, errors, login, text } = await open(t, s, DESKTOP);
  await login(s.teacher.username, s.teacher.code);
  await page.fill('#nl-val', 'a b'); await page.click('#nl-form [type=submit]');
  assert.match(await text('#nl-err'), /no spaces/);
  await page.fill('#nl-val', 'tom'); await page.click('#nl-form [type=submit]');
  await page.waitForSelector('text=Step 2 of 3');
  await page.click('#nl-form [type=submit]');
  await page.waitForSelector('text=Step 3 of 3');
  await page.fill('#nl-val', '22222'); await page.click('#nl-form [type=submit]');
  await page.click('[data-lid]');
  assert.equal(await text('.cal-sum'), 'No sessions this month.');
  await page.click('[data-ltab=settings]');
  await page.click('[data-menu=password]');
  assert.equal(await text('.pw-now strong'), '22222');
  await page.click('[data-close]');
  await page.click('[data-menu=delete]');
  await page.click('[data-yes]');
  await page.waitForSelector('text=No learners yet');
  assert.equal(s.rows('Users').length, 1);
  await page.click('#teacher-view [data-logout]');
  await page.waitForSelector('#login-form');
  assert.equal(await page.locator('#admin-pane').innerHTML(), '');
  assert.deepEqual(errors, []);
});

test('an outdated script or lost login says so instead of showing nothing', { skip }, async t => {
  const s = seed(), { page, net, login } = await open(t, s, DESKTOP);
  await login(s.teacher.username, s.teacher.code);
  net.answer = b => b.action === 'listStudents' ? { ok: false, error: 'Unknown action.' } : null;
  await page.click('[data-admin=learners]');
  await page.waitForSelector('text=older version of the script');
  net.answer = null;
  await page.click('[data-retry]');
  await page.waitForSelector('[data-lid]');
  s.expireAll();
  await page.click('[data-lid]');
  await page.waitForSelector('#login-form', { state: 'visible' });
});

test('fits a phone', { skip }, async t => {
  const s = seed(), { page, login, shot, text } = await open(t, s, PHONE);
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await login(s.teacher.username, s.teacher.code);
  await page.click('[data-admin=learners]');
  await page.click('[data-lid]');
  await page.waitForSelector('.cal'); await fits();
  await shot('phone-1-activity');
  await page.locator('.day-count').first().click(); // one session: opens it directly
  assert.match(await text('.tiles'), /20 min \+ 5 min/); await fits();
  await shot('phone-2-session');
  await page.click('[data-ltab=sessions]'); await fits();
  await shot('phone-3-sessions');
  await page.click('[data-ltab=settings]'); await fits();
});

test('the learner screens still work', { skip }, async t => {
  const s = seed(), { page, errors, login } = await open(t, s, DESKTOP);
  await login('maria', '11111');
  await page.waitForSelector('text=Start Practice Session');
  await page.click('[data-go=activity]'); await page.waitForSelector('.cal');
  await page.click('[data-go=library]'); await page.waitForSelector('.kanban');
  assert.deepEqual(errors, []);
});

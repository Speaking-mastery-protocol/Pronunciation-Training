/* Runs the real Code.gs against an in-memory spreadsheet, for tests only.
   Code.gs holds the teacher code, so it is not in this repository. Give its path in the CODE_GS variable. */
const fs = require('fs'), vm = require('vm'), crypto = require('crypto');

function createServer(file = process.env.CODE_GS) {
  const sheets = {}, props = {}, cache = {};
  const makeSheet = () => {
    const d = [];
    return {
      data: d, setFrozenRows() {}, appendRow: r => d.push([...r]),
      getDataRange: () => ({ getValues: () => d.map(r => [...r]) }),
      getRange: (r, c) => ({ setValue: v => { d[r - 1][c - 1] = v; } }),
      deleteRow: r => d.splice(r - 1, 1)
    };
  };
  const ctx = {
    Logger: { log() {} },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet()) }) },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: t => ({ setMimeType: () => t }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(), Charset: { UTF_8: 1 }, DigestAlgorithm: { SHA_256: 1 },
      computeDigest: (a, s) => [...crypto.createHash('sha256').update(s).digest()].map(b => (b > 127 ? b - 256 : b))
    }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
  vm.runInContext('setupTeacher()', ctx);
  const teacher = vm.runInContext('({ username: TEACHER_USERNAME, code: TEACHER_CODE })', ctx);
  const call = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }));
  const must = body => { const r = call(body); if (!r.ok) throw new Error(r.error); return r; };
  const admin = must({ action: 'login', ...teacher }).token;
  const createStudent = (username, code) => must({ action: 'createStudent', token: admin, username, code, display_name: username }).student;
  return { call, must, teacher, createStudent, expireAll: () => Object.keys(cache).forEach(k => delete cache[k]), rows: n => sheets[n].data.slice(1) };
}
module.exports = { createServer };

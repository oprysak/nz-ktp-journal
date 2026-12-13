'use strict';
const { app, BrowserWindow, ipcMain, dialog, session, shell, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { Store } = require('./src/store');
const { NzBridge, NzError } = require('./src/nz');
const { DemoBridge, demoPlanWorkbookBuffer } = require('./src/demo');
const { parsePlanFile, parsePlanBuffer, classKeyFrom, PlanFileError } = require('./src/plan');
const R = require('./src/reconcile');

const PKG = require('./package.json');
const DEMO = process.argv.includes('--demo') || process.env.NZ_DEMO === '1';
const NZ_ORIGIN = 'https://nz.ua';
const PARTITION = 'persist:nzua';

if (DEMO) app.setPath('userData', path.join(os.tmpdir(), 'nz-ktp-journal-demo'));
if (!app.requestSingleInstanceLock()) app.quit();

let mainWin = null;
let nzWin = null;
let nzReady = null;
let loginRequested = false;
let loggedIn = false;
let store;
let bridge;
let journals = []; // [{ key, journalId, subgroupId, classKey, subgroup, label, subject }]
let journalCache = {}; // key -> { semester, rows, loadedAt }
let user = null; // { id, name } — хто увійшов на nz.ua
let semesters = []; // [{ id, text, selected }] — семестри з перемикача nz.ua
let conn = { ok: true }; // стан з'єднання з nz.ua: { ok:false, kind, message, at }
let nzLoadError = null; // остання помилка завантаження сторінки у вбудованому браузері

const today = () => process.env.NZ_TODAY || (DEMO ? '2026-11-18' : R.todayIso());
const excludedTypes = () => store.get('settings').excludedTypes || R.DEFAULT_EXCLUDED_TYPES;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (ch, data) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send(ch, data);

// ---------- користувачі: окрема папка даних для кожного вчителя ----------

const DEMO_USER = { id: 'demo', name: 'Демо-вчитель' };
const rootDir = () => app.getPath('userData');
const userDir = (id) => path.join(rootDir(), 'users', String(id).replace(/[^\w-]/g, '_'));
function appMeta() {
  try {
    return JSON.parse(fs.readFileSync(path.join(rootDir(), 'app.json'), 'utf8'));
  } catch {
    return {};
  }
}
function saveMeta(m) {
  try {
    fs.writeFileSync(path.join(rootDir(), 'app.json'), JSON.stringify(m, null, 1));
  } catch {}
}

// Дані версій 0.1.x (data.json, plans/, backup/ у корені) або дані до першого входу (users/_guest)
// переходять до першого користувача, який увійде.
function migrateInto(dir) {
  if (fs.existsSync(path.join(dir, 'data.json'))) return;
  const root = rootDir();
  const guest = userDir('_guest');
  const src = fs.existsSync(path.join(root, 'data.json')) ? root : fs.existsSync(path.join(guest, 'data.json')) ? guest : null;
  if (!src) return;
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ['data.json', 'plans', 'backup']) {
    const from = path.join(src, name);
    if (fs.existsSync(from)) fs.renameSync(from, path.join(dir, name));
  }
  const f = path.join(dir, 'data.json');
  try {
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    (data.plans || []).forEach((p) => p.storedAt && (p.storedAt = path.join(dir, 'plans', path.basename(p.storedAt))));
    (data.history || []).forEach((b) => b.backup && (b.backup = path.join(dir, 'backup', path.basename(b.backup))));
    fs.writeFileSync(f, JSON.stringify(data, null, 1));
  } catch {}
}

function initialStore() {
  const last = appMeta().lastUserId;
  if (last && fs.existsSync(path.join(userDir(last), 'data.json'))) return new Store(userDir(last));
  if (fs.existsSync(path.join(rootDir(), 'data.json'))) return new Store(rootDir()); // дані 0.1.x до першого входу
  return new Store(userDir('_guest'));
}

// Увійшов (інший) вчитель — перемикаємо сховище на його папку.
function switchUser(u) {
  const id = u && (u.id || u.name);
  if (!id) return;
  const same = user && (user.id || user.name) === id;
  user = { id: u.id || '', name: u.name || '' };
  if (same) return;
  const dir = userDir(id);
  migrateInto(dir);
  if (!store || store.dir !== dir) store = new Store(dir);
  journalCache = {};
  const m = appMeta();
  m.lastUserId = id;
  m.users = { ...(m.users || {}), [id]: user.name };
  saveMeta(m);
}

// ---------- вбудований браузер nz.ua ----------

function chromeUA() {
  const v = process.versions.chrome;
  const plat =
    process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${plat}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v} Safari/537.36`;
}

// Коди помилок Chromium → зрозуміле пояснення
const NET_ERRORS = {
  '-106': 'немає підключення до інтернету',
  '-105': 'не вдається знайти адресу nz.ua (DNS)',
  '-102': 'з’єднання відхилено',
  '-118': 'час очікування вичерпано',
  '-7': 'час очікування вичерпано',
  '-101': 'з’єднання розірвано',
  '-100': 'з’єднання закрито',
  '-109': 'адреса недоступна',
  '-130': 'помилка проксі',
  '-200': 'проблема із сертифікатом сайту',
  '-201': 'неправильна дата на комп’ютері (сертифікат)',
  '-21': 'мережу змінено',
};

function loadNz(url) {
  nzReady = new Promise((resolve) => {
    const wc = nzWin.webContents;
    const finish = () => {
      wc.removeListener('did-fail-load', fail);
      resolve();
    };
    const fail = (_e, code, desc, _url, isMain) => {
      if (code === -3 || isMain === false) return; // -3: перехід перервано переадресацією
      nzLoadError = { code, desc };
      wc.removeListener('did-finish-load', ok);
      wc.removeListener('did-fail-load', fail);
      resolve();
    };
    const ok = () => {
      nzLoadError = null;
      finish();
    };
    wc.once('did-finish-load', ok);
    wc.on('did-fail-load', fail);
  });
  nzLoadError = null;
  nzWin.loadURL(url).catch(() => {});
  return nzReady;
}

function loadErrorToNz(err) {
  const code = String(err.code);
  if (code === '-106') return new NzError('offline');
  if (code === '-118' || code === '-7') return new NzError('timeout');
  const why = NET_ERRORS[code] || err.desc || 'невідома помилка мережі';
  return new NzError('network', `Не вдається відкрити nz.ua: ${why} (${err.desc || code}). Перевірте інтернет і натисніть «Повторити».`, { code: err.desc || code });
}

function ensureNzWindow(show = false) {
  if (!nzWin || nzWin.isDestroyed()) {
    const ses = session.fromPartition(PARTITION);
    ses.setUserAgent(chromeUA());
    nzWin = new BrowserWindow({
      width: 1180,
      height: 860,
      show: false,
      title: 'nz.ua — вбудований браузер',
      webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true },
    });
    nzWin.on('close', (e) => {
      if (!app.isQuitting) {
        e.preventDefault();
        nzWin.hide();
      }
    });
    nzWin.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith(NZ_ORIGIN)) nzWin.loadURL(url);
      else shell.openExternal(url);
      return { action: 'deny' };
    });
    let t = null;
    const onNav = () => {
      clearTimeout(t);
      t = setTimeout(() => checkLogin().catch(() => {}), 900);
    };
    nzWin.webContents.on('did-navigate', onNav);
    nzWin.webContents.on('did-navigate-in-page', onNav);
    loadNz(NZ_ORIGIN + '/journal/list');
  }
  if (show) {
    nzWin.show();
    nzWin.focus();
  }
  return nzWin;
}

async function getNzPage() {
  ensureNzWindow();
  await nzReady;
  // сторінка не відкрилась (немає мережі тощо) — пробуємо ще раз, бо зв'язок міг з'явитися
  if (nzLoadError || !nzWin.webContents.getURL().startsWith(NZ_ORIGIN)) await loadNz(NZ_ORIGIN + '/journal/list');
  if (nzLoadError) throw loadErrorToNz(nzLoadError);
  if (nzWin.webContents.isLoading()) {
    await Promise.race([new Promise((r) => nzWin.webContents.once('did-stop-loading', r)), sleep(30000)]);
  }
  if (!nzWin.webContents.getURL().startsWith(NZ_ORIGIN)) throw new NzError('network');
  return nzWin;
}

function setConn(err) {
  const next = err ? { ok: false, kind: err.nzKind, message: err.message, at: new Date().toISOString() } : { ok: true };
  const changed = next.ok !== conn.ok || next.kind !== conn.kind || next.message !== conn.message;
  conn = next;
  if (changed) send('conn-state', conn);
}

// Повертає стан входу; помилку з'єднання (NzError) прокидає далі — це НЕ «не увійшов».
async function checkLogin() {
  const st = await bridge.checkLogin();
  const changed = st.loggedIn !== loggedIn;
  loggedIn = !!st.loggedIn;
  if (loggedIn && st.user) switchUser(st.user);
  if (changed) {
    if (loggedIn) flushCookies(); // зберегти сесію на диск одразу після входу
    send('login-state', { loggedIn });
    if (loggedIn && loginRequested && nzWin && !nzWin.isDestroyed()) {
      loginRequested = false;
      nzWin.hide();
      mainWin && mainWin.focus();
    }
  }
  return loggedIn;
}

// Неавторизований /journal/list показує сторінку помилки (#8), а не форму входу.
// Форма входу — спливне вікно на головній, яке відкриває кнопка «Увійти до кабінету».
async function openLoginForm() {
  await loadNz(NZ_ORIGIN + '/');
  try {
    await nzWin.webContents.executeJavaScript(
      "(function(){var b=document.querySelector('.js--login-popup-open');if(b){b.click();return true}return false})()",
      true,
    );
  } catch {}
}

function flushCookies() {
  try {
    return session.fromPartition(PARTITION).cookies.flushStore();
  } catch {
    return Promise.resolve();
  }
}

function sessionError(res) {
  return res && res.loggedIn === false;
}

// ---------- журнали ----------

function parseJournalEntry(j) {
  const texts = j.texts || [];
  const withSubject = texts.find((t) => t.includes(' - ')) || '';
  const short = texts.map((t) => (t.includes(' - ') ? t.split(' - ').slice(1).join(' - ') : t)).sort((a, b) => a.length - b.length)[0] || '';
  const subject = (j.subject || '').trim() || (withSubject ? withSubject.split(' - ')[0].trim() : '');
  const classKey = classKeyFrom(short);
  const subRaw = (short.match(/\(([^)]*)\)/) || [])[1] || '';
  const roman = (subRaw.match(/([IІ]{1,3})\s*підгруп/i) || [])[1] || '';
  const subgroup = roman.replace(/I/g, 'І');
  const label = classKey ? `${classKey}${subgroup ? ' · ' + subgroup + ' підгрупа' : ''}` : short || `Журнал ${j.journalId}`;
  return { key: `${j.journalId}_${j.subgroupId}`, journalId: j.journalId, subgroupId: j.subgroupId, classKey, subgroup, label, subject, raw: short };
}

// Файл підходить журналу: той самий клас і (якщо в назві файлу є предмет) той самий предмет.
const subjNorm = (s) => String(s || '').toLowerCase().replace(/[^a-zа-яіїєґ0-9]/g, '');
function planFits(p, j) {
  if (!p.classKey || p.classKey !== j.classKey) return false;
  if (!p.subject || !j.subject) return true;
  const a = subjNorm(p.subject), b = subjNorm(j.subject);
  return a === b || a.startsWith(b) || b.startsWith(a);
}

function autoAssign() {
  const plans = store.get('plans');
  const assignments = store.get('assignments');
  let changed = false;
  for (const j of journals) {
    if (assignments[j.key] && plans.some((p) => p.id === assignments[j.key])) continue;
    const cand = plans.filter((p) => planFits(p, j)).sort((a, b) => (a.loadedAt < b.loadedAt ? 1 : -1))[0];
    if (cand) {
      assignments[j.key] = cand.id;
      changed = true;
    }
  }
  if (changed) store.set('assignments', assignments);
}

async function refreshJournals() {
  const res = await bridge.listJournals();
  if (sessionError(res)) {
    loggedIn = false;
    send('login-state', { loggedIn });
    return { loggedIn: false, journals: [] };
  }
  loggedIn = true;
  if (res.user) switchUser(res.user);
  semesters = res.semesters || [];
  journals = res.journals
    .map(parseJournalEntry)
    .sort((a, b) => (a.classKey || '').localeCompare(b.classKey || '', 'uk', { numeric: true }) || a.subgroup.localeCompare(b.subgroup));
  autoAssign();
  return { loggedIn: true, journals };
}

async function readJournal(key) {
  const j = journals.find((x) => x.key === key);
  if (!j) throw new Error('Журнал не знайдено');
  const res = await bridge.readJournal(j.journalId, j.subgroupId);
  if (sessionError(res)) return { loggedIn: false };
  if (res.unavailable) {
    // семестр змінили у вікні nz.ua або журнал закрито — оновлюємо список журналів
    await refreshJournals().catch(() => {});
    throw new Error('Цей журнал недоступний у вибраному на nz.ua семестрі. Список журналів оновлено — виберіть журнал ще раз.');
  }
  const semester = R.parseSemester(res.semesterText);
  const rows = res.rows.map((r) => ({ ...r, date: R.parseUkDate(r.dateText, semester) }));
  const data = { loggedIn: true, semester, rows, pages: res.pages || 1, loadedAt: new Date().toISOString() };
  journalCache[key] = data;
  reconcileFor(key); // оновлює підсумок журналу для головної сторінки
  return data;
}

// Підсумок журналу для головної сторінки й списку журналів (зберігається між запусками).
function saveSummary(key, recon) {
  const data = journalCache[key];
  if (!data) return;
  const st = recon.stats;
  const debt = store.get('debt');
  debt[key] = {
    n: R.journalDebt(data, today(), excludedTypes()),
    at: data.loadedAt,
    total: st.totalLessons,
    // уроки з темою в журналі (і для журналів без файлу КТП)
    recorded: recon.items.filter((i) => i.kind !== 'excluded' && i.lesson && R.norm(i.lesson.topic)).length,
    match: st.match,
    partial: st.partial,
    noHw: st.noHw,
    differs: st.differs,
    hasPlan: !!planFor(key),
  };
  store.set('debt', debt);
  send('debt-update', debt);
}

// Оновлення всіх класів: список журналів + кожен журнал (усі сторінки), по черзі з паузою.
let refreshing = null;
function refreshAll() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const r = await refreshJournals();
    if (!r.loggedIn) return { loggedIn: false };
    const list = journals.slice();
    for (let i = 0; i < list.length; i++) {
      send('refresh-progress', { done: i, total: list.length, label: list[i].label });
      try {
        await readJournal(list[i].key);
      } catch (e) {
        if (e && e.nzKind) throw e; // немає з'єднання — зупиняємось
      }
      if (i < list.length - 1) await sleep(DEMO ? 80 : 500);
    }
    send('refresh-progress', { done: list.length, total: list.length });
    return { loggedIn: true };
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

function planFor(key) {
  const id = store.get('assignments')[key];
  return store.get('plans').find((p) => p.id === id) || null;
}

function reconcileFor(key) {
  const journal = journalCache[key];
  const plan = planFor(key);
  const rebinds = (store.get('rebinds') || {})[key] || {};
  const effective = R.applyOverrides(plan, (store.get('overrides') || {})[key]);
  const recon = R.reconcile({ plan: effective, journal, today: today(), rebinds, excludedTypes: excludedTypes() });
  saveSummary(key, recon);
  return { journal, plan: plan ? planSummary(plan) : null, recon, today: today() };
}


// ---------- файли планування ----------

function planSummary(p) {
  const { rows, ...rest } = p;
  return { ...rest, rowCount: rows.length, preview: rows };
}

// Імпорт + автоматичне призначення журналам: за класом у назві файлу;
// якщо клас не визначено — поточному журналу (contextKey) і всім підгрупам його класу.
function importAndAssign(filePath, contextKey) {
  const plan = importPlan(filePath);
  const assignments = store.get('assignments');
  let keys = Object.keys(assignments).filter((k) => assignments[k] === plan.id);
  if (!keys.length && contextKey) {
    const ctx = journals.find((j) => j.key === contextKey);
    if (ctx) {
      keys = journals.filter((j) => (ctx.classKey ? j.classKey === ctx.classKey && j.subject === ctx.subject : j.key === ctx.key)).map((j) => j.key);
      keys.forEach((k) => (assignments[k] = plan.id));
      store.set('assignments', assignments);
    }
  }
  const labels = keys.map((k) => (journals.find((j) => j.key === k) || {}).label).filter(Boolean);
  return { planId: plan.id, fileName: plan.fileName, classKey: plan.classKey, rows: plan.rows.length, keys, labels };
}

function importMany(paths, contextKey) {
  const assigned = [];
  const rejected = []; // [{ fileName, errors[], warnings[] }] — файли, що не пройшли перевірку формату
  for (const f of paths) {
    try {
      assigned.push(importAndAssign(f, contextKey));
    } catch (e) {
      if (e instanceof PlanFileError) rejected.push({ fileName: e.fileName, errors: e.errors, warnings: e.warnings });
      else rejected.push({ fileName: path.basename(f), errors: [String((e && e.message) || e)], warnings: [] });
    }
  }
  return { ok: true, imported: assigned.map((a) => a.planId), assigned, rejected, errors: rejected.map((r) => r.fileName), state: stateForUi() };
}

function importPlan(filePath, bufOverride) {
  const parsed = bufOverride ? parsePlanBuffer(bufOverride, filePath) : parsePlanFile(filePath);
  const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const dir = store.subdir('plans');
  const copy = path.join(dir, `${id}_${parsed.fileName}`);
  if (bufOverride) fs.writeFileSync(copy, bufOverride);
  else fs.copyFileSync(filePath, copy);
  const plan = { id, ...parsed, storedAt: copy, loadedAt: new Date().toISOString() };
  const plans = store.get('plans');
  plans.push(plan);
  store.set('plans', plans);
  // новий файл того самого класу замінює старий у призначеннях
  const assignments = store.get('assignments');
  for (const j of journals) {
    const cur = plans.find((x) => x.id === assignments[j.key]);
    if (planFits(plan, j) && (!cur || planFits(cur, j))) assignments[j.key] = id;
  }
  store.set('assignments', assignments);
  return plan;
}

// ---------- запис ----------

function backupName(j) {
  const d = new Date();
  const stamp = `${R.todayIso(d)}_${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}`;
  return `${stamp}_${(j.classKey || j.journalId).replace(/[^\wА-Яа-яІіЇїЄєҐґ-]/g, '')}${j.subgroup ? '_' + j.subgroup : ''}.xls`;
}

async function makeBackup(j) {
  const res = await bridge.exportBackup(j.journalId);
  if (!res.ok) return { ok: false, error: 'Не вдалося отримати експорт журналу для резервної копії' };
  const file = path.join(store.subdir('backup'), backupName(j));
  fs.writeFileSync(file, Buffer.from(res.b64, 'base64'));
  return { ok: true, file };
}

function sameFields(a, b) {
  return R.norm(a.topic) === R.norm(b.topic) && R.numNorm(a.number) === R.numNorm(b.number) && R.norm(a.hw) === R.norm(b.hw);
}

async function writeOne(j, item) {
  const form = await bridge.getLessonForm(j.journalId, item.scheduleId);
  if (!form.ok) {
    return {
      ok: false,
      session: form.loggedIn === false,
      message: form.loggedIn === false ? 'Сесія nz.ua закінчилася — увійдіть у вікні браузера й натисніть «Повторити». Дані уроку не змінено.' : 'Не вдалося відкрити форму уроку. Дані уроку не змінено.',
    };
  }
  const cur = form.fields;
  const plan = R.planWrite(cur, { number: item.number, topic: item.topic, hw: item.hw });
  if (plan.blocked) return { ok: false, blocked: true, message: plan.reason + '. Дані уроку не змінено.' };
  if (!plan.changes.length) return { ok: true, skipped: true, message: 'Без змін — поля вже заповнені', prev: cur, next: cur };
  const next = { ...plan.next, hwTo: cur.hwTo || String(item.scheduleId) }; // «ДЗ на» = той самий урок
  const res = await bridge.saveLessonForm(form.action, form.csrf, next);
  if (!res.ok) {
    return {
      ok: false,
      session: res.loggedIn === false,
      message: res.loggedIn === false ? 'Сесія nz.ua закінчилася — увійдіть у вікні браузера й натисніть «Повторити».' : `Портал не прийняв запис: ${res.message || 'невідома помилка'}`,
    };
  }
  return { ok: true, prev: cur, next, changes: plan.changes };
}

async function runWrite({ journalKey, items, kind = 'write' }) {
  const j = journals.find((x) => x.key === journalKey);
  const before = await readJournal(journalKey);
  if (!before.loggedIn) return { ok: false, session: true, message: 'Сесія nz.ua закінчилася — увійдіть у вікні браузера.' };
  const backup = await makeBackup(j);
  const results = [];
  let connLost = false;
  const batch = { id: 'h' + Date.now().toString(36), at: new Date().toISOString(), journalKey, journalLabel: j.label, kind, entries: [], backup: backup.file || null };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    send('write-progress', { done: i, total: items.length, current: it });
    let r;
    try {
      r = kind === 'clear' ? await clearOne(j, it) : kind === 'hw' ? await hwOne(j, it) : await writeOne(j, it);
    } catch (e) {
      r = e && e.nzKind ? { ok: false, network: true, message: e.message + ' Стан цього уроку невідомий — перевірте після повторної звірки.' } : { ok: false, message: 'Помилка: ' + String(e.message || e) };
    }
    results.push({ ...it, ...r });
    if (r.ok && !r.skipped) batch.entries.push({ scheduleId: it.scheduleId, date: it.date, prev: r.prev, next: r.next });
    if (r.network) {
      // зв'язок утрачено — решту уроків не чіпаємо
      for (const rest of items.slice(i + 1)) results.push({ ...rest, ok: false, notRun: true, message: 'Не виконано: втрачено з’єднання з nz.ua. Дані уроку не змінено.' });
      connLost = true;
      break;
    }
    if (i < items.length - 1) await sleep(store.get('settings').pauseMs || 700);
  }
  send('write-progress', { done: items.length, total: items.length });
  if (batch.entries.length) {
    const h = store.get('history');
    h.unshift(batch);
    store.set('history', h.slice(0, 200));
  }
  // повторна звірка (якщо зв'язку немає — звіт без неї)
  let after = { loggedIn: false };
  let rereadError = null;
  try {
    after = await readJournal(journalKey);
  } catch (e) {
    rereadError = (e && e.message) || String(e);
  }
  const touched = new Set(items.map((x) => String(x.scheduleId)));
  let mismatches = 0;
  let vanished = 0;
  if (after.loggedIn) {
    const byId = new Map(after.rows.map((r) => [String(r.scheduleId), r]));
    for (const res of results) {
      if (!res.ok || res.skipped) continue;
      const row = byId.get(String(res.scheduleId));
      res.verified = !!row && sameFields(row, res.next);
      if (!res.verified) mismatches++;
    }
    for (const b of before.rows) {
      if (touched.has(String(b.scheduleId))) continue;
      const a = byId.get(String(b.scheduleId));
      if (!a) continue;
      for (const f of ['topic', 'number', 'hw']) {
        if (R.norm(b[f]) && !R.norm(a[f])) vanished++;
        else if (R.norm(b[f]) !== R.norm(a[f])) mismatches++;
      }
    }
  }
  return {
    ok: true,
    kind,
    journalKey,
    journalLabel: j.label,
    results,
    written: results.filter((r) => r.ok && !r.skipped).length,
    skipped: results.filter((r) => r.skipped).length,
    errors: results.filter((r) => !r.ok && !r.notRun).length,
    mismatches,
    vanished,
    rereadAt: after.loadedAt,
    rereadError,
    connLost,
    notRun: results.filter((r) => r.notRun).length,
    backup: backup.file || null,
    backupError: backup.ok ? null : backup.error,
    historyId: batch.entries.length ? batch.id : null,
  };
}

// Явна зміна лише ДЗ (заповнити порожнє або замінити відмінне від КТП); № і тема не чіпаються.
async function hwOne(j, item) {
  const form = await bridge.getLessonForm(j.journalId, item.scheduleId);
  if (!form.ok) {
    return {
      ok: false,
      session: form.loggedIn === false,
      message: form.loggedIn === false ? 'Сесія nz.ua закінчилася — увійдіть у вікні браузера й повторіть. Дані уроку не змінено.' : 'Не вдалося відкрити форму уроку. Дані уроку не змінено.',
    };
  }
  const prev = form.fields;
  const plan = R.planHwChange(prev, item.hw, item.curHw);
  if (plan.blocked) return { ok: false, blocked: true, message: plan.reason + '. Дані уроку не змінено.' };
  if (!plan.changes.length) return { ok: true, skipped: true, message: 'Без змін — таке ДЗ вже в журналі', prev, next: prev };
  const next = { ...plan.next, hwTo: prev.hwTo || String(item.scheduleId) };
  const res = await bridge.saveLessonForm(form.action, form.csrf, next);
  if (!res.ok) return { ok: false, session: res.loggedIn === false, message: `Портал не прийняв зміну: ${res.message || 'невідома помилка'}` };
  return { ok: true, prev, next, changes: plan.changes };
}

async function clearOne(j, item) {
  const form = await bridge.getLessonForm(j.journalId, item.scheduleId);
  if (!form.ok) return { ok: false, session: form.loggedIn === false, message: 'Не вдалося відкрити форму уроку (сесія?). Дані не змінено.' };
  const prev = form.fields;
  const next = { ...prev, topic: '', number: '', hw: '' }; // «ДЗ на» лишається
  const res = await bridge.saveLessonForm(form.action, form.csrf, next);
  if (!res.ok) return { ok: false, session: res.loggedIn === false, message: `Портал не прийняв зміну: ${res.message || ''}` };
  return { ok: true, prev, next };
}

async function undoBatch(batchId) {
  const h = store.get('history');
  const batch = batchId ? h.find((b) => b.id === batchId) : h.find((b) => !b.undone);
  if (!batch) return { ok: false, message: 'Немає записів для відкату' };
  const j = journals.find((x) => x.key === batch.journalKey);
  if (!j) return { ok: false, message: 'Журнал цього запису недоступний' };
  const results = [];
  let lost = false;
  for (const e of batch.entries) {
    if (lost) {
      results.push({ ...e, ok: false, message: 'Не виконано: немає з’єднання з nz.ua' });
      continue;
    }
    let form;
    try {
      form = await bridge.getLessonForm(j.journalId, e.scheduleId);
    } catch (err) {
      if (!err || !err.nzKind) throw err;
      lost = true;
      results.push({ ...e, ok: false, message: err.message });
      continue;
    }
    if (!form.ok) {
      results.push({ ...e, ok: false, message: 'Сесія nz.ua закінчилася або форма недоступна' });
      continue;
    }
    if (!sameFields(form.fields, e.next)) {
      results.push({ ...e, ok: false, message: 'Урок змінено після запису — відкат пропущено, перевірте вручну' });
      continue;
    }
    let res;
    try {
      res = await bridge.saveLessonForm(form.action, form.csrf, { ...form.fields, topic: e.prev.topic, number: e.prev.number, hw: e.prev.hw, hwTo: e.prev.hwTo || form.fields.hwTo });
    } catch (err) {
      if (!err || !err.nzKind) throw err;
      lost = true;
      results.push({ ...e, ok: false, message: err.message + ' Стан уроку невідомий — перевірте в журналі.' });
      continue;
    }
    results.push({ ...e, ok: res.ok, message: res.ok ? '' : res.message });
    await sleep(store.get('settings').pauseMs || 700);
  }
  if (results.some((r) => r.ok)) {
    batch.undone = new Date().toISOString();
    store.set('history', h);
  }
  await readJournal(batch.journalKey).catch(() => {});
  return { ok: true, journalKey: batch.journalKey, results, restored: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length };
}

// ---------- оновлення (GitHub Releases) ----------
// Windows: нова версія завантажується у фоні й ставиться при перезапуску.
// macOS: застосунок не підписаний, тож лише повідомляємо про нову версію з посиланням на завантаження.
const RELEASES_URL = (PKG.homepage || '').replace(/\/$/, '') + '/releases/latest';
let updateInfo = null; // { version, notes, downloaded, canInstall, url }
let autoUpdater = null;
// Бета-оновлення (теги v0.3.0-beta.1): лише для тих, хто ввімкнув; у бета-версії — увімкнено за замовчуванням.
function betaUpdates() {
  const v = appMeta().betaUpdates;
  return typeof v === 'boolean' ? v : app.getVersion().includes('-');
}

function setupUpdater() {
  if (DEMO || !app.isPackaged || !PKG.homepage) return;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  const canInstall = process.platform === 'win32';
  autoUpdater.autoDownload = canInstall;
  autoUpdater.autoInstallOnAppQuit = canInstall;
  autoUpdater.allowPrerelease = betaUpdates();
  autoUpdater.allowDowngrade = false;
  const notesText = (n) => (Array.isArray(n) ? n.map((x) => x.note).join('\n') : String(n || '')).replace(/<[^>]+>/g, '').trim();
  autoUpdater.on('update-available', (info) => {
    updateInfo = { version: info.version, notes: notesText(info.releaseNotes), downloaded: false, canInstall, url: RELEASES_URL };
    send('update-state', updateInfo);
  });
  autoUpdater.on('update-downloaded', (info) => {
    updateInfo = { ...(updateInfo || {}), version: info.version, downloaded: true, canInstall, url: RELEASES_URL };
    send('update-state', updateInfo);
  });
  autoUpdater.on('error', () => {}); // без інтернету чи GitHub — тихо, перевіримо пізніше
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 10000);
  setInterval(check, 6 * 60 * 60 * 1000);
}

// ---------- IPC ----------

// Ручна правка теми/ДЗ рядка файлу для журналу (файл не змінюється). Значення як у файлі — правку знято.
function setOverride(journalKey, planIdx, field, value) {
  const plan = planFor(journalKey);
  if (!plan || !['topic', 'hw'].includes(field) || !plan.rows[planIdx]) return false;
  const all = store.get('overrides') || {};
  let ov = all[journalKey];
  if (!ov || ov.planId !== plan.id) ov = { planId: plan.id, rows: {} };
  const row = { ...(ov.rows[planIdx] || {}) };
  const clean = String(value == null ? '' : value).replace(/\r\n?/g, '\n').trim();
  if (clean === String(plan.rows[planIdx][field] || '').trim()) delete row[field];
  else row[field] = clean;
  if (Object.keys(row).length) ov.rows[planIdx] = row;
  else delete ov.rows[planIdx];
  all[journalKey] = ov;
  store.set('overrides', all);
  return true;
}

function stateForUi() {
  return {
    demo: DEMO,
    loggedIn,
    user,
    conn,
    semesters,
    semesterId: (semesters.find((x) => x.selected) || {}).id || null,
    journals,
    plans: store.get('plans').map(planSummary),
    assignments: store.get('assignments'),
    debt: store.get('debt'),
    settings: { ...store.get('settings'), excludedTypes: excludedTypes() },
    allTypes: R.ALL_TYPES,
    history: store.get('history').slice(0, 30).map(({ entries, ...b }) => ({ ...b, count: entries.length })),
    today: today(),
    dataDir: store.dir,
    version: app.getVersion(),
    update: updateInfo,
    betaUpdates: betaUpdates(),
    releasesUrl: PKG.homepage ? RELEASES_URL : null,
    author: PKG.author || null,
  };
}

function handle(ch, fn) {
  ipcMain.handle(ch, async (_e, arg) => {
    try {
      return await fn(arg);
    } catch (e) {
      if (e && e.nzKind) {
        setConn(e);
        return { ok: false, connError: { kind: e.nzKind, message: e.message }, error: e.message, state: stateForUi() };
      }
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
}

function registerIpc() {
  handle('app:init', async () => {
    try {
      if (DEMO) {
        loggedIn = true;
        switchUser(DEMO_USER);
      } else await checkLogin();
      if (loggedIn) await refreshJournals();
    } catch (e) {
      if (!e || !e.nzKind) throw e;
      setConn(e); // інтерфейс покаже екран «Немає з'єднання»
    }
    return stateForUi();
  });
  handle('app:state', async () => stateForUi());
  handle('nz:show', async () => {
    if (DEMO) return { ok: true, demo: true };
    loginRequested = !loggedIn;
    ensureNzWindow(true);
    if (!loggedIn) await openLoginForm();
    return { ok: true };
  });
  handle('nz:check', async () => {
    try {
      if (!DEMO) await checkLogin();
      if (loggedIn) await refreshJournals();
    } catch (e) {
      if (!e || !e.nzKind) throw e;
      setConn(e);
    }
    return stateForUi();
  });
  // вибір семестру (як перемикач у шапці nz.ua): журнали кожного семестру — окремі
  handle('semester:set', async (semesterId) => {
    const res = await bridge.setSemester(semesterId);
    if (sessionError(res)) {
      loggedIn = false;
      send('login-state', { loggedIn });
      return stateForUi();
    }
    journalCache = {};
    await refreshJournals();
    const now = semesters.find((x) => x.selected);
    if (!now || String(now.id) !== String(semesterId)) throw new Error('nz.ua не перемкнув семестр. Спробуйте ще раз або виберіть семестр у «Вікні nz.ua».');
    return stateForUi();
  });
  // вихід / зміна користувача: закінчуємо сесію nz.ua лише у вбудованому браузері застосунку
  handle('nz:logout', async () => {
    if (DEMO) return stateForUi();
    ensureNzWindow(false);
    try {
      await loadNz(NZ_ORIGIN + '/logout');
    } catch {}
    try {
      await session.fromPartition(PARTITION).clearStorageData({ origin: NZ_ORIGIN, storages: ['cookies', 'localstorage'] });
      await flushCookies();
    } catch {}
    loggedIn = false;
    journals = [];
    journalCache = {};
    semesters = [];
    user = null;
    send('login-state', { loggedIn });
    loginRequested = true;
    ensureNzWindow(true);
    await openLoginForm();
    return stateForUi();
  });
  handle('journal:load', async (key) => {
    const data = await readJournal(key);
    if (!data.loggedIn) {
      loggedIn = false;
      send('login-state', { loggedIn });
      return { loggedIn: false };
    }
    return { loggedIn: true, ...reconcileFor(key) };
  });
  handle('journal:reconcile', async (key) => (journalCache[key] ? { loggedIn: true, ...reconcileFor(key) } : null));
  handle('journals:refreshAll', async () => {
    await refreshAll();
    return stateForUi();
  });
  handle('plans:pick', async (arg) => {
    const r = await dialog.showOpenDialog(mainWin, {
      title: 'Файл планування (формат nz.ua)',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Excel', extensions: ['xls', 'xlsx'] }],
    });
    if (r.canceled) return { ok: false, canceled: true, state: stateForUi() };
    return importMany(r.filePaths, arg && arg.contextKey);
  });
  handle('plans:import', async (arg) => importMany((arg && arg.paths) || [], arg && arg.contextKey));
  handle('plans:remove', async (id) => {
    store.set('plans', store.get('plans').filter((p) => p.id !== id));
    const a = store.get('assignments');
    Object.keys(a).forEach((k) => a[k] === id && delete a[k]);
    store.set('assignments', a);
    return stateForUi();
  });
  handle('plans:assign', async ({ planId, journalKeys }) => {
    const a = store.get('assignments');
    Object.keys(a).forEach((k) => a[k] === planId && !journalKeys.includes(k) && delete a[k]);
    journalKeys.forEach((k) => (a[k] = planId));
    store.set('assignments', a);
    return stateForUi();
  });
  handle('settings:set', async (patch) => {
    store.set('settings', { ...store.get('settings'), ...patch });
    return stateForUi();
  });
  handle('rebind:set', async ({ journalKey, planIdx, scheduleId }) => {
    const all = store.get('rebinds') || {};
    const m = all[journalKey] || {};
    for (const k of Object.keys(m)) if (scheduleId && String(m[k]) === String(scheduleId)) delete m[k];
    if (scheduleId == null) delete m[planIdx];
    else m[planIdx] = String(scheduleId);
    all[journalKey] = m;
    store.set('rebinds', all);
    return { loggedIn: true, ...reconcileFor(journalKey) };
  });
  // ручна правка теми/ДЗ рядка (лише для цього журналу; файл не змінюється)
  handle('edit:set', async ({ journalKey, planIdx, field, value }) => {
    if (!setOverride(journalKey, planIdx, field, value)) return { ok: false };
    return journalCache[journalKey] ? { ok: true, loggedIn: true, ...reconcileFor(journalKey) } : { ok: true };
  });
  // явна зміна ДЗ уже записаного уроку (порожнього або відмінного від КТП)
  handle('lesson:hw', async ({ journalKey, item }) => {
    const report = await runWrite({ journalKey, items: [item], kind: 'hw' });
    const r = report.results && report.results[0];
    // щоб після запису рядок не показувався «Відрізняється», нове ДЗ стає правкою рядка файлу
    if (r && r.ok && item.planIdx != null) setOverride(journalKey, item.planIdx, 'hw', item.hw);
    return { report, view: journalCache[journalKey] ? reconcileFor(journalKey) : null, state: stateForUi() };
  });
  handle('edit:reset', async ({ journalKey, planIdx }) => {
    const all = store.get('overrides') || {};
    if (all[journalKey] && all[journalKey].rows) delete all[journalKey].rows[planIdx];
    store.set('overrides', all);
    return { ok: true, loggedIn: true, ...reconcileFor(journalKey) };
  });
  handle('write:run', async (arg) => {
    const report = await runWrite({ ...arg, kind: 'write' });
    return { report, view: journalCache[arg.journalKey] ? reconcileFor(arg.journalKey) : null, state: stateForUi() };
  });
  handle('lesson:clear', async ({ journalKey, item }) => {
    const report = await runWrite({ journalKey, items: [item], kind: 'clear' });
    return { report, view: journalCache[journalKey] ? reconcileFor(journalKey) : null, state: stateForUi() };
  });
  handle('history:undo', async (batchId) => {
    const res = await undoBatch(batchId);
    return { res, view: res.journalKey && journalCache[res.journalKey] ? reconcileFor(res.journalKey) : null, state: stateForUi() };
  });
  handle('report:save', async (text) => {
    const r = await dialog.showSaveDialog(mainWin, { title: 'Зберегти звіт', defaultPath: `звіт-запису-${R.todayIso()}.txt` });
    if (r.canceled) return { ok: false };
    fs.writeFileSync(r.filePath, text, 'utf8');
    return { ok: true, file: r.filePath };
  });
  handle('update:check', async () => {
    if (!autoUpdater) return { ok: false, message: DEMO || !app.isPackaged ? 'Перевірка оновлень працює лише у зібраному застосунку' : 'Оновлення недоступні' };
    const r = await autoUpdater.checkForUpdates();
    const latest = r && r.updateInfo && r.updateInfo.version;
    return { ok: true, latest, current: app.getVersion(), newer: !!latest && latest !== app.getVersion() && !!updateInfo, update: updateInfo };
  });
  handle('update:setBeta', async (on) => {
    const m = appMeta();
    m.betaUpdates = !!on;
    saveMeta(m);
    if (autoUpdater) {
      autoUpdater.allowPrerelease = !!on;
      if (!on && updateInfo && String(updateInfo.version).includes('-')) {
        updateInfo = null; // запропонована бета більше не актуальна
        send('update-state', null);
      }
      autoUpdater.checkForUpdates().catch(() => {});
    }
    return stateForUi();
  });
  handle('update:install', async () => {
    if (autoUpdater && updateInfo && updateInfo.downloaded && updateInfo.canInstall) {
      app.isQuitting = true;
      setImmediate(() => autoUpdater.quitAndInstall());
      return { ok: true };
    }
    if (RELEASES_URL) await shell.openExternal(RELEASES_URL);
    return { ok: true, opened: true };
  });
  handle('folder:open', async (which) => {
    const dir = which === 'backup' ? store.subdir('backup') : store.dir;
    await shell.openPath(dir);
    return { ok: true };
  });
}

// ---------- старт ----------

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1320,
    height: 920,
    minWidth: 1040,
    minHeight: 640,
    title: 'КТП → журнал nz.ua',
    backgroundColor: '#f3f4f6',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // посилання (mailto:, https:) відкриваються в системі, а не у вікні застосунку
  const openOutside = (url) => /^(mailto:|https?:)/i.test(url) && shell.openExternal(url);
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  mainWin.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:')) return;
    e.preventDefault();
    openOutside(url);
  });
  mainWin.on('closed', () => {
    mainWin = null;
    app.isQuitting = true;
    app.quit();
  });
  if (process.env.NZ_SHOT) {
    mainWin.webContents.once('did-finish-load', async () => {
      await sleep(Number(process.env.NZ_SHOT_DELAY || 2500));
      if (process.env.NZ_SHOT_JS) {
        await mainWin.webContents.executeJavaScript(process.env.NZ_SHOT_JS, true).catch((e) => console.error('SHOT_JS', e));
        await sleep(Number(process.env.NZ_SHOT_AFTER || 1500));
      }
      const img = await mainWin.webContents.capturePage();
      fs.writeFileSync(process.env.NZ_SHOT, img.toPNG());
      app.isQuitting = true;
      app.quit();
    });
  }
}

app.whenReady().then(() => {
  store = initialStore();
  if (DEMO) {
    bridge = new DemoBridge({ onConn: setConn });
    switchUser(DEMO_USER);
    if (!store.get('plans').length) {
      importPlan('Теми уроків та домашні завдання (Інформатика 11-Б).xlsx', demoPlanWorkbookBuffer());
    }
  } else {
    bridge = new NzBridge(getNzPage, { isOnline: () => net.isOnline(), onConn: setConn });
    ensureNzWindow(false);
  }
  registerIpc();
  createMainWindow();
  setupUpdater();
  // перевірка вікна входу (лише для розробки): NZ_SHOT_LOGIN=шлях.png
  if (process.env.NZ_SHOT_LOGIN && !DEMO) {
    setTimeout(async () => {
      ensureNzWindow(true);
      await openLoginForm();
      await sleep(2500);
      const img = await nzWin.webContents.capturePage();
      fs.writeFileSync(process.env.NZ_SHOT_LOGIN, img.toPNG());
      app.isQuitting = true;
      app.quit();
    }, 1500);
  }
});

app.on('second-instance', () => mainWin && (mainWin.show(), mainWin.focus()));
app.on('before-quit', () => {
  app.isQuitting = true;
  if (!DEMO) flushCookies();
});
app.on('window-all-closed', () => app.quit());

'use strict';
// Міст до nz.ua. Усі запити виконуються З КОНТЕКСТУ СТОРІНКИ nz.ua у вбудованому браузері
// (ті самі cookie, CSRF і Cloudflare, що й при ручній роботі). Пароль код не бачить.
//
// Підтверджені ендпоїнти (перехоплено 18.11.2026):
//   GET  /journal/list                                   — список журналів
//   GET  /journal/index?journal={id}&subgroup={id}       — сітка + таблиця «Теми уроків та ДЗ»
//   GET  /journal/add-edit-home-task?schedule=&journal=  — форма уроку (тема, № за к/п, ДЗ, «ДЗ на»)
//   POST той самий URL, urlencoded + _csrf + X-CSRF-Token → {"status":"success","reload":true}
//   GET  /journal/topics-export-xls?journal={id}         — експорт тем (резервна копія)

// ---------- функції, що виконуються всередині сторінки nz.ua ----------

async function pageCheckLogin() {
  const r = await fetch('/journal/list', { credentials: 'include' });
  const html = await r.text();
  __nzCheck(r, html);
  const d = new DOMParser().parseFromString(html, 'text/html');
  const loggedIn = !!d.querySelector('a.header-customer, a[href*="/journal/index?journal="], #semester-select-form') && !d.querySelector('input[type=password]');
  const a = d.querySelector('a.header-customer');
  const user = a
    ? { id: ((a.getAttribute('href') || '').match(/\/id(\d+)/) || [])[1] || '', name: ((d.querySelector('.header-customer__name') || {}).textContent || '').replace(/\s+/g, ' ').trim() }
    : null;
  return { loggedIn, user, url: r.url };
}

// Список журналів обраного семестру + перелік семестрів + користувач.
// Предмет — перша клітинка рядка таблиці «Предмет | Клас» (table.journal-choose)
// або префікс «Предмет - » у блоці останніх журналів.
async function pageListJournals() {
  const r = await fetch('/journal/list', { credentials: 'include' });
  const html = await r.text();
  __nzCheck(r, html);
  const d = new DOMParser().parseFromString(html, 'text/html');
  if (d.querySelector('input[type=password]') || !d.querySelector('a.header-customer, #semester-select-form')) return { loggedIn: false };
  const map = new Map();
  d.querySelectorAll('a[href*="/journal/index?journal="]').forEach((a) => {
    const href = a.getAttribute('href');
    const m = href.match(/journal=(\d+)(?:&(?:amp;)?subgroup=(\d+))?/);
    if (!m) return;
    const key = m[1] + '_' + (m[2] || '');
    const text = a.textContent.replace(/\s+/g, ' ').trim();
    const prev = map.get(key) || { journalId: m[1], subgroupId: m[2] || '', texts: [], subject: '' };
    if (text && !prev.texts.includes(text)) prev.texts.push(text);
    const tr = a.closest('table.journal-choose tr');
    if (tr && tr.firstElementChild && !tr.firstElementChild.contains(a)) {
      const subj = tr.firstElementChild.textContent.replace(/\s+/g, ' ').trim();
      if (subj) prev.subject = subj;
    }
    map.set(key, prev);
  });
  const sel = d.querySelector('#semester-select-form select[name="semester_id"]');
  const semesters = sel
    ? [...sel.querySelectorAll('option')].map((o) => ({ id: o.value, text: o.textContent.replace(/\s+/g, ' ').trim(), selected: o.hasAttribute('selected') }))
    : [];
  const a = d.querySelector('a.header-customer');
  const user = a
    ? { id: ((a.getAttribute('href') || '').match(/\/id(\d+)/) || [])[1] || '', name: ((d.querySelector('.header-customer__name') || {}).textContent || '').replace(/\s+/g, ' ').trim() }
    : null;
  return { loggedIn: true, journals: [...map.values()], semesters, user };
}

// Перемикання семестру: та сама форма, що й у шапці nz.ua (POST /site/semester-change).
// Діє на всю сесію вбудованого браузера застосунку; у звичайному браузері нічого не змінюється.
async function pageSetSemester(arg) {
  const r0 = await fetch('/journal/list', { credentials: 'include' });
  const html = await r0.text();
  __nzCheck(r0, html);
  const d = new DOMParser().parseFromString(html, 'text/html');
  const form = d.querySelector('#semester-select-form');
  if (!form) return { ok: false, loggedIn: !d.querySelector('input[type=password]') && !!d.querySelector('a.header-customer') };
  const csrf = (form.querySelector('input[name="_csrf"]') || {}).value || ((d.querySelector('meta[name=csrf-token]') || {}).content || '');
  const body = new URLSearchParams({ _csrf: csrf, semester_id: String(arg.semesterId) });
  const r = await fetch(form.getAttribute('action') || '/site/semester-change', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    body: body.toString(),
  });
  __nzCheck(r, await r.text());
  return { ok: r.ok, status: r.status, loggedIn: true };
}

// Журнал на nz.ua розбитий на сторінки (&page=N, ~20 уроків на сторінку; за замовчуванням —
// сторінка з поточною датою). Читаємо ВСІ сторінки й об'єднуємо уроки.
async function pageReadJournal(arg) {
  const base = '/journal/index?journal=' + arg.journalId + (arg.subgroupId ? '&subgroup=' + arg.subgroupId : '');
  const t = (el) => (el ? el.textContent.replace(/ /g, ' ').trim() : '');
  const load = async (page) => {
    // журнал іншого семестру nz.ua переадресовує — не йдемо за переадресацією
    const r = await fetch(base + '&page=' + page, { credentials: 'include', redirect: 'manual' });
    if (r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) return 'redirect';
    const html = await r.text();
    __nzCheck(r, html);
    const d = new DOMParser().parseFromString(html, 'text/html');
    if (d.querySelector('input[type=password]') || !d.querySelector('a.header-customer')) return null;
    if (!d.querySelector('.homework, .homework-table, table')) return 'nojournal';
    return d;
  };
  const first = await load(1);
  if (first === 'redirect' || first === 'nojournal') return { loggedIn: true, unavailable: true };
  if (!first) return { loggedIn: false };
  let maxPage = 1;
  const scanPages = (d) =>
    d.querySelectorAll('a[href*="page="]').forEach((a) => {
      const href = a.getAttribute('href');
      const m = href.match(/[?&]page=(\d+)/);
      if (m && href.indexOf('journal=' + arg.journalId) >= 0) maxPage = Math.min(20, Math.max(maxPage, Number(m[1])));
    });
  scanPages(first);
  const docs = [first];
  for (let p = 2; p <= maxPage; p++) {
    await new Promise((res) => setTimeout(res, 150));
    const d = await load(p);
    if (d === 'redirect' || d === 'nojournal') return { loggedIn: true, unavailable: true };
    if (!d) return { loggedIn: false };
    docs.push(d);
    scanPages(d); // пагінація може показувати не всі номери одразу
  }
  const semOpt = first.querySelector('#semester-select-form select option[selected]') || first.querySelector('#semester-select-form select option');
  const types = {};
  const rows = [];
  const seen = new Set();
  for (const d of docs) {
    d.querySelectorAll('a[href*="add-edit-lesson"][href*="schedule="]').forEach((a) => {
      const sch = (a.getAttribute('href').match(/schedule=(\d+)/) || [])[1];
      const td = a.closest('td, th');
      if (!sch || !td) return;
      const tr = td.querySelector('.pt-tr-head');
      const sem = td.querySelector('.pt-sem-head');
      types[sch] = (tr && tr.textContent.trim()) || (sem && sem.textContent.trim()) || '';
    });
    d.querySelectorAll('.homework-row').forEach((row) => {
      if (row.classList.contains('homework-row--header')) return;
      const it = [...row.children].filter((c) => c.classList.contains('homework__item'));
      const a = row.querySelector('a[href*="add-edit-home-task"]');
      const sch = a ? (a.getAttribute('href').match(/schedule=(\d+)/) || [])[1] : null;
      if (sch && seen.has(sch)) return;
      if (sch) seen.add(sch);
      rows.push({
        scheduleId: sch,
        dateText: t(it[1]),
        number: t(it[2]),
        topic: t(it[4]),
        hwToText: t(it[5]),
        hw: t(it[6]),
        substitution: t(it[7]),
        typeLabel: '',
      });
    });
  }
  rows.forEach((r) => (r.typeLabel = (r.scheduleId && types[r.scheduleId]) || ''));
  return { loggedIn: true, title: first.title, semesterText: semOpt ? semOpt.textContent.trim() : '', rows, columnTypes: types, pages: maxPage };
}

async function pageGetLessonForm(arg) {
  const url = '/journal/add-edit-home-task?schedule=' + arg.scheduleId + '&journal=' + arg.journalId;
  const r = await fetch(url, { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
  const html = await r.text();
  __nzCheck(r, html);
  const d = new DOMParser().parseFromString(html, 'text/html');
  const form = d.querySelector('form');
  if (!form || !form.querySelector('[name="OsvitaScheduleReal[lesson_topic]"]')) {
    return { ok: false, loggedIn: !d.querySelector('input[type=password]'), status: r.status, snippet: html.slice(0, 300) };
  }
  const val = (name) => {
    const el = form.querySelector('[name="' + name + '"]');
    if (!el) return '';
    if (el.tagName === 'SELECT') {
      const o = el.querySelector('option[selected]') || el.options[0];
      return o ? o.value : '';
    }
    return el.tagName === 'TEXTAREA' ? el.textContent : el.getAttribute('value') || '';
  };
  return {
    ok: true,
    loggedIn: true,
    action: form.getAttribute('action'),
    csrf: val('_csrf'),
    fields: {
      topic: val('OsvitaScheduleReal[lesson_topic]'),
      number: val('OsvitaScheduleReal[lesson_number_in_plan]'),
      hw: val('OsvitaScheduleReal[hometask]'),
      hwTo: val('OsvitaScheduleReal[hometask_to]'),
      secondPersonal: val('OsvitaScheduleReal[second_personal_id]'),
      secondSubject: val('OsvitaScheduleReal[second_predmet_id]'),
    },
  };
}

async function pageSaveLessonForm(arg) {
  const f = arg.fields;
  const body = new URLSearchParams();
  body.append('_csrf', arg.csrf);
  body.append('OsvitaScheduleReal[lesson_topic]', f.topic || '');
  body.append('OsvitaScheduleReal[lesson_number_in_plan]', f.number || '');
  body.append('OsvitaScheduleReal[hometask]', f.hw || '');
  body.append('OsvitaScheduleReal[hometask_to]', f.hwTo || '');
  body.append('OsvitaScheduleReal[second_personal_id]', f.secondPersonal || '');
  body.append('OsvitaScheduleReal[second_predmet_id]', f.secondSubject || '');
  const r = await fetch(arg.action, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-CSRF-Token': arg.csrf,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: '*/*',
    },
    body: body.toString(),
  });
  const text = await r.text();
  __nzCheck(r, text);
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (e) {}
  const ok = r.ok && json && json.status === 'success';
  let message = '';
  if (!ok) {
    const d = new DOMParser().parseFromString(text, 'text/html');
    const errs = [...d.querySelectorAll('.errorSummary li, .help-block')].map((e) => e.textContent.trim()).filter(Boolean);
    message = errs.join('; ') || (json && json.message) || 'HTTP ' + r.status;
  }
  return { ok, status: r.status, message, loggedIn: !/type=["']?password/i.test(text) };
}

async function pageExportBackup(arg) {
  const r = await fetch('/journal/topics-export-xls?journal=' + arg.journalId, { credentials: 'include' });
  const ct = r.headers.get('content-type') || '';
  if (/text\/html/i.test(ct)) __nzCheck(r, await r.clone().text());
  if (!r.ok || /text\/html/i.test(ct)) return { ok: false, status: r.status, contentType: ct };
  const buf = new Uint8Array(await r.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return { ok: true, b64: btoa(bin), contentType: ct };
}

// ---------- помилки з'єднання ----------

// kind: offline | network | timeout | server | cloudflare | ratelimit
class NzError extends Error {
  constructor(kind, message, detail) {
    super(message || NzError.text(kind, detail));
    this.nzKind = kind;
    this.detail = detail || null;
  }
  static text(kind, detail) {
    const d = detail || {};
    switch (kind) {
      case 'offline':
        return 'Немає підключення до інтернету. Перевірте Wi‑Fi або кабель і натисніть «Повторити».';
      case 'timeout':
        return `nz.ua не відповідає${d.seconds ? ` понад ${d.seconds} с` : ''}. Можливо, сайт перевантажений — спробуйте за кілька хвилин.`;
      case 'server':
        return `Сервер nz.ua повернув помилку${d.status ? ` HTTP ${d.status}` : ''} — сайт тимчасово недоступний. Спробуйте пізніше.`;
      case 'cloudflare':
        return 'nz.ua просить підтвердити, що ви не робот. Відкрийте «Вікно nz.ua», пройдіть перевірку й натисніть «Повторити».';
      case 'ratelimit':
        return 'nz.ua тимчасово обмежив кількість запитів. Зачекайте хвилину й повторіть.';
      default:
        return `Не вдається з’єднатися з nz.ua${d.code ? ` (${d.code})` : ''}. Перевірте інтернет; можливо, сайт недоступний або блокується мережею.`;
    }
  }
  toJSON() {
    return { kind: this.nzKind, message: this.message, detail: this.detail };
  }
}

// Виконується в сторінці перед кожною функцією: класифікує відповіді й мережеві збої.
const PRELUDE = `
const __nzErr = (kind, detail) => { const e = new Error(kind); e.nzKind = kind; e.detail = detail || null; return e; };
const __nzCheck = (r, text) => {
  const s = r.status;
  const head = String(text || '').slice(0, 6000);
  if ((s === 403 || s === 503 || s === 429) && /cf-chl|challenge-platform|cf_chl_opt|Just a moment|Checking your browser|Attention Required/i.test(head)) throw __nzErr('cloudflare', { status: s });
  if (s === 429) throw __nzErr('ratelimit', { status: s });
  if ((s >= 502 && s <= 504) || (s >= 520 && s <= 530)) throw __nzErr('server', { status: s });
};`;

function wrapCode(fn, arg) {
  return `(async () => {${PRELUDE}
  try {
    return await (${fn.toString()})(${JSON.stringify(arg == null ? null : arg)});
  } catch (e) {
    if (e && e.nzKind) return { __nzError: { kind: e.nzKind, detail: e.detail } };
    if (e instanceof TypeError) {
      // fetch не вдався: перевіряємо, чи сайт узагалі досяжний
      let reachable = false;
      try { const p = await fetch('/robots.txt', { cache: 'no-store', credentials: 'omit' }); reachable = p.status > 0; } catch (_) {}
      return { __nzError: { kind: reachable ? 'blocked' : 'network', detail: { message: String(e.message || e) } } };
    }
    return { __nzError: { kind: 'script', detail: { message: String((e && e.message) || e) } } };
  }
})()`;
}

// ---------- міст ----------

class NzBridge {
  // getWindow: async () => BrowserWindow з завантаженою сторінкою nz.ua (кидає NzError, якщо не завантажилась)
  // opts.isOnline: () => boolean; opts.onConn: (NzError|null) => void — стан з'єднання для інтерфейсу
  constructor(getWindow, opts = {}) {
    this.getWindow = getWindow;
    this.isOnline = opts.isOnline || (() => true);
    this.onConn = opts.onConn || (() => {});
  }
  async exec(fn, arg, timeoutMs = 30000) {
    try {
      if (!this.isOnline()) throw new NzError('offline');
      const win = await this.getWindow();
      let timer;
      const timeout = new Promise((_, rej) => (timer = setTimeout(() => rej(new NzError('timeout', null, { seconds: Math.round(timeoutMs / 1000) })), timeoutMs)));
      let res;
      try {
        res = await Promise.race([win.webContents.executeJavaScript(wrapCode(fn, arg), true), timeout]);
      } finally {
        clearTimeout(timer);
      }
      if (res && res.__nzError) {
        const { kind, detail } = res.__nzError;
        if (kind === 'script') throw new Error('Помилка розбору сторінки nz.ua: ' + ((detail && detail.message) || ''));
        if (kind === 'blocked') throw new NzError('network', 'Запит до nz.ua не виконано (сайт відповідає, але запит заблоковано або переадресовано). Оновіть сторінку у «Вікні nz.ua» й повторіть.', detail);
        throw new NzError(kind, null, detail);
      }
      this.onConn(null);
      return res;
    } catch (e) {
      if (e && e.nzKind) this.onConn(e);
      throw e;
    }
  }
  checkLogin() {
    return this.exec(pageCheckLogin);
  }
  listJournals() {
    return this.exec(pageListJournals);
  }
  setSemester(semesterId) {
    return this.exec(pageSetSemester, { semesterId });
  }
  readJournal(journalId, subgroupId) {
    return this.exec(pageReadJournal, { journalId, subgroupId }, 120000);
  }
  getLessonForm(journalId, scheduleId) {
    return this.exec(pageGetLessonForm, { journalId, scheduleId });
  }
  saveLessonForm(action, csrf, fields) {
    return this.exec(pageSaveLessonForm, { action, csrf, fields });
  }
  exportBackup(journalId) {
    return this.exec(pageExportBackup, { journalId });
  }
}

module.exports = { NzBridge, NzError };

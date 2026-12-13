'use strict';
// Демо-режим (npm run demo): імітація nz.ua в пам'яті, без жодного запиту до порталу.
// Дані повторюють екран із дизайну (11-Б · І підгрупа).
const XLSX = require('xlsx');
const { fmtDate } = require('./reconcile');
const { NzError } = require('./nz');

const MONTHS_GEN = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const SEMESTER_TEXT = '2026-2027 [1], 01.09.2026 - 23.12.2026 (поточний)';
const SEMESTERS = [
  { id: '900001', text: SEMESTER_TEXT },
  { id: '900002', text: '2025-2026 [2], 12.01.2026 - 19.06.2026' },
  { id: '900003', text: '2025-2026 [1], 01.09.2025 - 19.12.2025' },
];

// Минулий семестр (демо): два журнали, уроки щосереди, все записано.
function pastJournals() {
  const dates = [];
  for (let d = new Date(Date.UTC(2026, 0, 12)); isoOf(d) <= '2026-06-19'; d = addDays(d, 1)) if (d.getUTCDay() === 3) dates.push(isoOf(d));
  return ['I', 'ІІ'].map((sub, k) => ({
    journalId: String(800100 + k),
    subgroupId: String(600100 + k),
    texts: [`10-А(${sub} підгрупа)`],
    subject: 'Інформатика',
    rows: dates.map((date, i) => lesson(date, { number: String(i + 1), topic: `Тема минулого семестру ${i + 1}`, hw: i % 3 ? '' : `§ ${i + 1}` })),
  }));
}

const SEM1 = [
  ['Інструктаж з БЖД. Бази даних: основні поняття, призначення, види', ''],
  ['Моделі даних. Реляційна модель даних', ''],
  ['Етапи проєктування бази даних. Інфологічна модель', '§ 2, впр. 1'],
  ['Сутності, атрибути, зв’язки. ER-діаграми', ''],
  ['Системи керування базами даних. Інтерфейс СУБД', ''],
  ['Створення таблиць. Типи даних полів', ''],
  ['Інструктаж з БЖД. Практична робота №1. Створення таблиць бази даних', 'Завершити ПР №1'],
  ['Ключові поля. Зв’язки між таблицями', ''],
  ['Сортування та фільтрування даних', ''],
  ['Запити на вибірку. Конструктор запитів', '§ 7, с. 52'],
  ['Інструктаж з БЖД. Практична робота №2. Створення запитів', ''],
  ['Обчислення в запитах. Групування даних', ''],
  ['Форми. Створення та редагування форм', ''],
  ['Звіти. Створення звітів', 'Підготуватися до ПР №3'],
  ['Інструктаж з БЖД. Практична робота №3. Створення форм і звітів', ''],
  ['Мова SQL. Оператор SELECT', '§ 12, с. 84–86'],
  ['Умови відбору в SQL-запитах', '§ 13, питання 1–4'],
  ['Інструктаж з БЖД. Практична робота №4. SQL-запити до бази даних', ''],
  ['Хмарні бази даних. Спільна робота з даними', ''],
  ['Узагальнення знань з теми «Бази даних»', ''],
  ['Комп’ютерне моделювання: поняття моделі, види моделей', ''],
  ['Етапи комп’ютерного моделювання', ''],
  ['Моделі в електронних таблицях', ''],
  ['Інструктаж з БЖД. Практична робота №5. Модель фізичного процесу', ''],
  ['Статистичні моделі. Кореляція', ''],
  ['Оптимізаційні задачі. Пошук розв’язку', ''],
  ['Інструктаж з БЖД. Практична робота №6. Оптимізаційна задача', ''],
  ['Імітаційне моделювання', ''],
  ['Інструктаж з БЖД. Практична робота №7. Імітаційна модель', ''],
  ['Узагальнення знань з теми «Комп’ютерне моделювання»', ''],
];
const PRACTICAL = new Set([7, 11, 15, 18, 24, 27, 29]);
const SEM2_TOPICS = [
  'Мультимедійні документи. Види та формати', 'Створення та редагування аудіо', 'Обробка відео', 'Інструктаж з БЖД. Практична робота №8. Відеоролик',
  'Гіпертекстові документи', 'Мова розмітки HTML', 'Каскадні таблиці стилів', 'Інструктаж з БЖД. Практична робота №9. Веб-сторінка',
  'Верстка веб-сторінок', 'Адаптивна верстка', 'Графіка для веб-середовища', 'Анімаційні ефекти',
  'Інструктаж з БЖД. Практична робота №10. Графіка на сайті', 'Мультимедіа на веб-сторінках', 'Хостинг і публікація сайту', 'Пошукова оптимізація',
  'Основи JavaScript', 'Змінні та типи даних у JavaScript', 'Умови та цикли', 'Інструктаж з БЖД. Практична робота №11. Скрипти на сторінці',
  'Функції в JavaScript', 'Об’єктна модель документа (DOM)', 'Події та обробники', 'Інструктаж з БЖД. Практична робота №12. Інтерактивна сторінка',
  'Форми на веб-сторінці', 'Перевірка даних форми', 'Безпека веб-сайтів', 'Авторське право в мережі',
  'Інструктаж з БЖД. Навчальний проєкт: планування', 'Навчальний проєкт: дизайн', 'Навчальний проєкт: верстка', 'Навчальний проєкт: наповнення',
  'Навчальний проєкт: тестування', 'Інструктаж з БЖД. Навчальний проєкт: публікація', 'Захист проєктів', 'Захист проєктів (продовження)',
  'Повторення: бази даних', 'Повторення: моделювання', 'Повторення: веб-технології', 'Узагальнювальний урок',
];

function addDays(d, n) {
  const x = new Date(d.getTime());
  x.setUTCDate(x.getUTCDate() + n);
  return x;
}
const isoOf = (d) => d.toISOString().slice(0, 10);

// Уроки 11-Б: вівторок і п'ятниця, осінні канікули 26–30.10, тематична 23.10
function sem1Dates() {
  const out = [];
  for (let d = new Date(Date.UTC(2026, 8, 1)); isoOf(d) <= '2026-12-23'; d = addDays(d, 1)) {
    const wd = d.getUTCDay();
    const s = isoOf(d);
    if ((wd === 2 || wd === 5) && !(s >= '2026-10-23' && s <= '2026-10-30')) out.push(s);
  }
  return out;
}
function sem2Dates(n) {
  const out = [];
  for (let d = new Date(Date.UTC(2027, 0, 12)); out.length < n; d = addDays(d, 1)) {
    const wd = d.getUTCDay();
    if (wd === 2 || wd === 5) out.push(isoOf(d));
  }
  return out;
}
function weeklyDates(weekday) {
  const out = [];
  for (let d = new Date(Date.UTC(2026, 8, 1)); isoOf(d) <= '2026-12-23'; d = addDays(d, 1)) {
    const s = isoOf(d);
    if (d.getUTCDay() === weekday && !(s >= '2026-10-26' && s <= '2026-10-30')) out.push(s);
  }
  return out;
}

// Рядки демо-файлу планування для 11-Б (весь рік)
function demoPlanRows() {
  const d1 = sem1Dates();
  const d2 = sem2Dates(SEM2_TOPICS.length);
  const rows = SEM1.map(([topic, hw], i) => ({ number: i + 1, date: d1[i], topic, hw }));
  SEM2_TOPICS.forEach((topic, i) => rows.push({ number: 31 + i, date: d2[i], topic, hw: '' }));
  return rows;
}

const ukText = (isoDate) => {
  const [, m, d] = isoDate.split('-').map(Number);
  return `${d} ${MONTHS_GEN[m - 1]}`;
};

let seq = 30000000;
function lesson(date, extra = {}) {
  return { scheduleId: String(seq++), date, number: '', topic: '', hw: '', hwTo: '', typeLabel: '', ...extra };
}

function buildJournals() {
  const plan = demoPlanRows();
  const j = [];
  const mk11B = (sub, filled) => {
    const rows = sem1Dates().map((date, i) => {
      const n = i + 1;
      const p = plan[i];
      const l = lesson(date, { typeLabel: PRACTICAL.has(n) ? 'Пр/р' : '' });
      if (n <= filled) Object.assign(l, { number: String(n), topic: p.topic, hw: p.hw });
      if (sub === 'І' && n === 15) Object.assign(l, { number: '15', topic: 'Практична робота №3' });
      if (sub === 'І' && n === 16) Object.assign(l, { number: '16', topic: p.topic });
      if (sub === 'ІІ' && n === 3) l.hw = 'Повторити конспект'; // ДЗ відрізняється від КТП
      if (sub === 'ІІ' && n === 7) l.hw = ''; // урок записано без ДЗ
      return l;
    });
    rows.splice(15, 0, lesson('2026-10-23', { typeLabel: 'Тем' }));
    return rows;
  };
  j.push({ journalId: '900101', subgroupId: '700101', texts: ['Інформатика - 11-Б(I підгрупа)', '11-Б(I підгрупа)'], rows: mk11B('І', 14) });
  j.push({ journalId: '900102', subgroupId: '700102', texts: ['11-Б(ІІ підгрупа)'], rows: mk11B('ІІ', 12) });
  const others = [
    ['10-А(II підгрупа)', 3, 11], ['10-Б(II підгрупа)', 1, 9], ['10-В(II підгрупа)', 4, 10], ['10-Г(II підгрупа)', 2, 6], ['10-Д(II підгрупа)', 5, 11],
    ['11-А(I підгрупа)', 1, 11], ['11-А(ІІ підгрупа)', 1, 10], ['11-В(I підгрупа)', 4, 7], ['11-В(ІІ підгрупа)', 4, 11],
  ];
  others.forEach(([name, wd, filled], k) => {
    const rows = weeklyDates(wd).map((date, i) => {
      const l = lesson(date);
      if (i < filled) Object.assign(l, { number: String(i + 1), topic: `Тема уроку ${i + 1}` });
      return l;
    });
    j.push({ journalId: String(900200 + k), subgroupId: String(700200 + k), texts: ['Інформатика - ' + name, name], rows });
  });
  return j;
}

function demoPlanWorkbookBuffer() {
  const aoa = [['№', 'Дата', 'Зміст', 'Домашнє завдання', 'Заміна']];
  demoPlanRows().forEach((r) => aoa.push([r.number, fmtDate(r.date), r.topic, r.hw, '']));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Worksheet');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

class DemoBridge {
  constructor(opts = {}) {
    this.current = buildJournals();
    this.past = pastJournals();
    this.semesterId = SEMESTERS[0].id;
    this.failOnce = new Set((process.env.NZ_DEMO_FAIL_DATE || '').split(',').filter(Boolean));
    // NZ_DEMO_OFFLINE=1 — імітація відсутності інтернету (для перевірки повідомлень)
    this.offline = process.env.NZ_DEMO_OFFLINE === '1';
    this.onConn = opts.onConn || (() => {});
  }
  get journals() {
    return this.semesterId === SEMESTERS[0].id ? this.current : this.semesterId === SEMESTERS[1].id ? this.past : [];
  }
  net() {
    if (this.offline) {
      const e = new NzError('offline');
      this.onConn(e);
      throw e;
    }
    this.onConn(null);
  }
  wait(ms = 220) {
    return new Promise((r) => setTimeout(r, ms));
  }
  find(journalId) {
    return this.journals.find((x) => x.journalId === String(journalId));
  }
  async checkLogin() {
    this.net();
    return { loggedIn: true, user: { id: 'demo', name: 'Демо-вчитель' } };
  }
  async listJournals() {
    await this.wait();
    this.net();
    return {
      loggedIn: true,
      user: { id: 'demo', name: 'Демо-вчитель' },
      semesters: SEMESTERS.map((x) => ({ ...x, selected: x.id === this.semesterId })),
      journals: this.journals.map(({ journalId, subgroupId, texts, subject }) => ({ journalId, subgroupId, texts, subject: subject || 'Інформатика' })),
    };
  }
  async setSemester(id) {
    await this.wait();
    this.net();
    if (SEMESTERS.some((x) => x.id === String(id))) this.semesterId = String(id);
    return { ok: true, loggedIn: true };
  }
  async readJournal(journalId) {
    await this.wait(350);
    this.net();
    const jr = this.find(journalId);
    if (!jr) return { loggedIn: true, unavailable: true };
    const columnTypes = {};
    jr.rows.forEach((r) => (columnTypes[r.scheduleId] = r.typeLabel));
    return {
      loggedIn: true,
      title: 'Журнал (демо)',
      semesterText: SEMESTERS.find((x) => x.id === this.semesterId).text,
      pages: Math.ceil(jr.rows.length / 20),
      columnTypes,
      rows: jr.rows.map((r) => ({ scheduleId: r.scheduleId, dateText: ukText(r.date), number: r.number, topic: r.topic, hwToText: 'на ' + ukText(r.date), hw: r.hw, substitution: '', typeLabel: r.typeLabel })),
    };
  }
  async getLessonForm(journalId, scheduleId) {
    await this.wait(150);
    this.net();
    const r = this.find(journalId).rows.find((x) => x.scheduleId === String(scheduleId));
    if (this.failOnce.has(r.date)) {
      this.failOnce.delete(r.date);
      return { ok: false, loggedIn: false, status: 302 };
    }
    return { ok: true, loggedIn: true, action: `/demo/save?journal=${journalId}&schedule=${scheduleId}`, csrf: 'demo', fields: { topic: r.topic, number: r.number, hw: r.hw, hwTo: r.hwTo || r.scheduleId, secondPersonal: '', secondSubject: '' } };
  }
  async saveLessonForm(action, csrf, fields) {
    await this.wait(250);
    this.net();
    const q = new URLSearchParams(action.split('?')[1]);
    const r = this.find(q.get('journal')).rows.find((x) => x.scheduleId === q.get('schedule'));
    Object.assign(r, { topic: fields.topic, number: fields.number, hw: fields.hw, hwTo: fields.hwTo });
    return { ok: true, status: 200, loggedIn: true };
  }
  async exportBackup(journalId) {
    await this.wait();
    this.net();
    const aoa = [['№', 'Дата', 'Зміст', 'Домашнє завдання', 'Заміна']];
    this.find(journalId).rows.filter((r) => r.typeLabel !== 'Тем').forEach((r, i) => aoa.push([r.number || i + 1, fmtDate(r.date), r.topic, r.hw, '']));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Worksheet');
    return { ok: true, b64: XLSX.write(wb, { type: 'base64', bookType: 'xls' }) };
  }
}

module.exports = { DemoBridge, demoPlanRows, demoPlanWorkbookBuffer, SEMESTER_TEXT };

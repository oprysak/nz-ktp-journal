'use strict';
// Перевірки без Electron: node test/test.js [шлях_до_xls]
const assert = require('assert');
const path = require('path');
const R = require('../src/reconcile');
const { parsePlanFile, parsePlanBuffer, classKeyFrom } = require('../src/plan');
const { DemoBridge, demoPlanWorkbookBuffer } = require('../src/demo');

let passed = 0;
const t = async (name, fn) => {
  await fn();
  passed++;
  console.log('✓', name);
};

(async () => {
  await t('дати й семестр', () => {
    const sem = R.parseSemester('2026-2027 [1], 01.09.2026 - 23.12.2026 (поточний)');
    assert.deepStrictEqual([sem.start, sem.end, sem.title], ['2026-09-01', '2026-12-23', '2026-2027[1]']);
    assert.strictEqual(R.parseUkDate('2 вересня', sem), '2026-09-02');
    assert.strictEqual(R.parseUkDate('25 листопада', sem), '2026-11-25');
    const sem2 = R.parseSemester('2025-2026 [2], 12.01.2026 - 19.06.2026');
    assert.strictEqual(R.parseUkDate('3 березня', sem2), '2026-03-03');
    assert.strictEqual(R.parseDmy('01.09.2025'), '2025-09-01');
    assert.strictEqual(R.parseDmy('31.02.2025'), null);
  });

  await t('типи уроків', () => {
    assert.strictEqual(R.typeName(''), 'Поточна');
    assert.strictEqual(R.typeName('Пр/р'), 'Практична робота');
    assert.strictEqual(R.typeName('Тем'), 'Тематична');
  });

  await t('клас із назви файлу', () => {
    assert.strictEqual(classKeyFrom('Теми уроків та домашні завдання (Інформатика 11-А).xls'), '11-А');
    assert.strictEqual(classKeyFrom('plan 10-A.xlsx'), '10-А');
    assert.strictEqual(classKeyFrom('10-А(II підгрупа)'), '10-А');
  });

  const sample = process.argv[2] || path.join(__dirname, '..', '..', '..', 'Теми уроків та домашні завдання (Інформатика 11-А).xls');
  if (!require('fs').existsSync(sample)) console.log('– розбір реального експорту nz.ua: файл-зразок не знайдено, пропущено');
  else await t('розбір реального експорту nz.ua (.xls)', () => {
    const p = parsePlanFile(sample);
    assert.ok(p.headerFound, 'заголовок знайдено');
    assert.strictEqual(p.classKey, '11-А');
    assert.strictEqual(p.rows.length, 30);
    assert.strictEqual(p.rows[0].number, '1');
    assert.strictEqual(p.rows[0].date, '2025-09-01');
    assert.ok(!/\n$/.test(p.rows[1].topic), 'перенос рядка в кінці обрізано');
    console.log('   ', p.rows.length, 'рядків,', p.dateFrom, '…', p.dateTo, '| попереджень:', p.warnings.length, p.warnings.slice(0, 2));
  });

  await t('сувора перевірка формату Excel', () => {
    const XLSX = require('xlsx');
    const { validatePlanBuffer, subjectFrom } = require('../src/plan');
    const book = (aoa, extra) => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Worksheet');
      if (extra) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(extra), 'Інше');
      return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    };
    const H = ['№', 'Дата', 'Зміст', 'Домашнє завдання', 'Заміна'];
    const errs = (buf, name = 'x.xlsx') => validatePlanBuffer(buf, name).errors.join(' | ');
    // правильний файл
    let v = validatePlanBuffer(book([H, [1, '01.09.2026', 'Тема 1', 'ДЗ'], [2, '04.09.2026', 'Тема 2', '']]), 'Теми (Інформатика 10-А).xlsx');
    assert.ok(v.ok, v.errors.join());
    assert.strictEqual(v.plan.subject, 'Інформатика');
    assert.strictEqual(v.plan.classKey, '10-А');
    // без заголовків (старий «приклад імпорту») — не приймається
    assert.match(errs(book([[1, '26.12.2022', 'Тема', 'ДЗ']])), /Немає рядка заголовків/);
    // інший порядок / назви стовпчиків
    assert.match(errs(book([['№', 'Тема', 'Дата', 'ДЗ'], [1, 'Т', '01.09.2026', '']])), /Стовпчик B: очікується заголовок «Дата», знайдено «Тема»/);
    // заголовок не в першому рядку
    assert.match(errs(book([['КТП 10-А'], H, [1, '01.09.2026', 'Т', '']])), /знайдено його в рядку 2/);
    // погані дати й номер
    const e = errs(book([H, [1, '31.09.2026', 'Т', ''], ['x', '02.09.2026', 'Т', ''], [3, '', 'Т', ''], [4, '2026-09-05', 'Т', '']]));
    assert.match(e, /Рядок 2: дата «31\.09\.2026» некоректна/);
    assert.match(e, /Рядок 3 \(02\.09\.2026\): № «x» має бути цілим числом/);
    assert.match(e, /Рядок 4: немає дати/);
    assert.match(e, /Рядок 5: дата «2026-09-05» некоректна/);
    // зайвий стовпчик і другий аркуш
    assert.match(errs(book([H.concat('Примітка'), [1, '01.09.2026', 'Т', '', '', 'x']])), /Зайвий стовпчик F/);
    assert.match(errs(book([H, [1, '01.09.2026', 'Т', '']], [['щось']])), /кілька аркушів/);
    // не Excel / інше розширення
    assert.match(errs(Buffer.from('<html><table></table></html>'), 'x.xls'), /всередині веб-сторінку/);
    assert.match(errs(Buffer.from('a;b;c'), 'x.csv'), /Непідтримуваний тип файлу «\.csv»/);
    // порожня тема: з ДЗ — помилка, без ДЗ — рядок пропущено з попередженням
    assert.match(errs(book([H, [1, '01.09.2026', '', 'ДЗ']])), /є ДЗ, але порожній «Зміст»/);
    v = validatePlanBuffer(book([H, [1, '01.09.2026', 'Т', ''], [2, '04.09.2026', '', '']]), 'x.xlsx');
    assert.ok(v.ok && v.plan.rows.length === 1 && /без теми/.test(v.warnings.join()));
    // дата як число Excel
    v = validatePlanBuffer(book([H, [1, 46266, 'Т', '']]), 'x.xlsx');
    assert.ok(v.ok && v.plan.rows[0].date === '2026-09-01', JSON.stringify(v.plan && v.plan.rows));
    assert.strictEqual(subjectFrom('Теми уроків та домашні завдання (Основи здоров’я 7-Б).xls'), 'Основи здоров’я');
  });
  await t('помилки з’єднання (демо офлайн)', async () => {
    process.env.NZ_DEMO_OFFLINE = '1';
    const b = new DemoBridge();
    delete process.env.NZ_DEMO_OFFLINE;
    await assert.rejects(() => b.listJournals(), (e) => e.nzKind === 'offline' && /інтернету/.test(e.message));
  });
  await t('семестри (демо): перемикання змінює список журналів', async () => {
    const b = new DemoBridge();
    const a = await b.listJournals();
    assert.strictEqual(a.semesters.find((x) => x.selected).id, '900001');
    await b.setSemester('900002');
    const c = await b.listJournals();
    assert.strictEqual(c.semesters.find((x) => x.selected).id, '900002');
    assert.ok(c.journals.every((j) => !a.journals.some((x) => x.journalId === j.journalId)));
    const r = await b.readJournal(a.journals[0].journalId);
    assert.ok(r.unavailable);
  });
  await t('явна зміна ДЗ: заповнити, замінити, блок при зміні в журналі', async () => {
    let w = R.planHwChange({ topic: 'А', number: '1', hw: '' }, '§2 впр. 3', '');
    assert.deepStrictEqual([w.blocked, w.next.hw, w.next.topic, w.changes.length], [false, '§2 впр. 3', 'А', 1]);
    w = R.planHwChange({ topic: 'А', number: '1', hw: 'старе' }, 'нове', 'старе');
    assert.deepStrictEqual([w.blocked, w.next.hw, w.next.number], [false, 'нове', '1']);
    w = R.planHwChange({ topic: 'А', number: '1', hw: 'хтось змінив' }, 'нове', 'старе');
    assert.ok(w.blocked);
    w = R.planHwChange({ topic: 'А', number: '1', hw: 'Те  саме' }, 'Те саме', 'Те  саме');
    assert.strictEqual(w.changes.length, 0);
  });
  await t('різниця лише в ДЗ не рахується як «відрізняється»', () => {
    const journal = { semester: {}, rows: [
      { scheduleId: '1', date: '2026-09-01', number: '1', topic: 'Тема А', hw: 'старе ДЗ', typeLabel: '' },
      { scheduleId: '2', date: '2026-09-02', number: '2', topic: 'Інша тема', hw: '', typeLabel: '' },
    ] };
    const plan = { rows: [
      { number: '1', date: '2026-09-01', topic: 'Тема А', hw: 'нове ДЗ' },
      { number: '2', date: '2026-09-02', topic: 'Тема Б', hw: '' },
    ] };
    const { items, stats } = R.reconcile({ plan, journal, today: '2026-09-10' });
    const a = items.find((i) => i.planIdx === 0);
    const b = items.find((i) => i.planIdx === 1);
    assert.deepStrictEqual([a.status, a.hwOnlyDiff], ['differs', true]); // позначка на рядку лишається
    assert.deepStrictEqual([b.status, b.hwOnlyDiff], ['differs', false]);
    assert.strictEqual(stats.differs, 1); // лише урок, де відрізняється тема
    assert.strictEqual(stats.recorded, 1); // урок із різним ДЗ вважається записаним
  });
  await t('звірка на демо-даних збігається з дизайном', async () => {
    const plan = parsePlanBuffer(demoPlanWorkbookBuffer(), 'Інформатика 11-Б.xlsx');
    const bridge = new DemoBridge();
    const raw = await bridge.readJournal('900101');
    const semester = R.parseSemester(raw.semesterText);
    const journal = { semester, rows: raw.rows.map((r) => ({ ...r, date: R.parseUkDate(r.dateText, semester) })) };
    const { stats, items } = R.reconcile({ plan, journal, today: '2026-11-18' });
    console.log('   ', JSON.stringify(stats));
    assert.strictEqual(stats.totalLessons, 30);
    assert.strictEqual(stats.recorded, 14); // записано й збігається
    assert.strictEqual(stats.match, 4); // ...з них із ДЗ
    assert.strictEqual(stats.debt, 4);
    assert.strictEqual(stats.partial, 11); // 1 «тема є, ДЗ немає» + 10 записаних без ДЗ (у КТП теж без ДЗ)
    assert.strictEqual(stats.noHw, 12); // + 1 «відрізняється» без ДЗ
    const m1 = items.find((i) => i.planIdx === 0);
    assert.deepStrictEqual([m1.status, m1.noHw, m1.statusLabel], ['match', true, 'Записано, ДЗ немає']);
    const m3 = items.find((i) => i.planIdx === 2);
    assert.deepStrictEqual([m3.status, m3.noHw, m3.statusLabel], ['match', false, 'Записано, збігається']);
    assert.strictEqual(stats.differs, 1);
    assert.strictEqual(stats.future, 10);
    assert.strictEqual(stats.noLesson, 40);
    assert.ok(items.some((i) => i.kind === 'excluded' && i.lesson.typeName === 'Тематична'));
    const i16 = items.find((i) => i.planIdx === 15);
    assert.strictEqual(i16.statusLabel, 'Тема є, ДЗ немає');
  });

  await t('запис: лише порожні поля, перезапис заборонено', () => {
    let w = R.planWrite({ topic: '', number: '', hw: '' }, { topic: 'А', number: '5', hw: '' });
    assert.deepStrictEqual([w.blocked, w.next.topic, w.next.number, w.next.hw], [false, 'А', '5', '']);
    w = R.planWrite({ topic: 'А', number: '', hw: 'старе' }, { topic: 'А', number: '5', hw: 'нове' });
    assert.strictEqual(w.blocked, true, 'ДЗ відрізняється → блок');
    w = R.planWrite({ topic: 'Тема  «x»', number: '5', hw: '' }, { topic: 'Тема "x"', number: '5.0', hw: 'ДЗ' });
    assert.deepStrictEqual([w.blocked, w.changes.map((c) => c.field)], [false, ['hw']]);
  });

  await t('кілька уроків на одну дату — по порядку рядків', () => {
    const plan = { rows: [{ number: '1', date: '2026-09-01', topic: 'A', hw: '' }, { number: '2', date: '2026-09-01', topic: 'B', hw: '' }] };
    const journal = { semester: {}, rows: [{ scheduleId: '10', date: '2026-09-01', topic: '', number: '', hw: '' }, { scheduleId: '11', date: '2026-09-01', topic: '', number: '', hw: '' }] };
    const r = R.reconcile({ plan, journal, today: '2026-09-02' });
    const b = r.items.filter((i) => i.kind === 'bound').map((i) => [i.plan.topic, i.lesson.scheduleId]);
    assert.deepStrictEqual(b, [['A', '10'], ['B', '11']]);
  });

  await t('ручна правка теми: запис і подальша звірка без «Відрізняється»', () => {
    const plan = { id: 'p1', rows: [{ number: '1', date: '2026-09-01', topic: 'Тема з файлу', hw: '' }] };
    const ov = { planId: 'p1', rows: { 0: { topic: 'Виправлена тема' } } };
    const eff = R.applyOverrides(plan, ov);
    assert.strictEqual(eff.rows[0].topic, 'Виправлена тема');
    assert.strictEqual(plan.rows[0].topic, 'Тема з файлу', 'файл не змінюється');
    assert.strictEqual(R.applyOverrides(plan, { planId: 'інший', rows: ov.rows }).rows[0].topic, 'Тема з файлу', 'правки іншого файлу ігноруються');
    // після запису в журналі — виправлена тема
    const journal = { semester: {}, rows: [{ scheduleId: '1', date: '2026-09-01', topic: 'Виправлена тема', number: '1', hw: '' }] };
    assert.strictEqual(R.reconcile({ plan: eff, journal, today: '2026-09-02' }).items[0].status, 'match');
    assert.strictEqual(R.reconcile({ plan, journal, today: '2026-09-02' }).items[0].status, 'differs');
  });

  console.log(`\nУсі перевірки пройдено: ${passed}`);
})().catch((e) => {
  console.error('✗', e);
  process.exit(1);
});

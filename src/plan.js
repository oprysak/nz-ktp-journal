'use strict';
// Розбір і СУВОРА перевірка Excel-файлу планування. Приймається лише формат «Експорт у excel»
// зі сторінки «Теми уроків» nz.ua:
//   один аркуш; перший рядок — «№ | Дата | Зміст | Домашнє завдання | Заміна»;
//   далі по рядку на урок: № (число), дата дд.мм.рррр, тема, ДЗ, заміна (не використовується).
// Інші файли відхиляються зі списком того, що саме не так.
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { parseDmy, fmtDate } = require('./reconcile');

const EXPECTED_HEADER = ['№', 'Дата', 'Зміст', 'Домашнє завдання', 'Заміна'];
const COL = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ERRORS = 40;
const LATIN_TO_CYR = { A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', I: 'І', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х' };

class PlanFileError extends Error {
  constructor(fileName, errors, warnings = []) {
    super(`${fileName}: ${errors[0] || 'файл не відповідає формату nz.ua'}`);
    this.fileName = fileName;
    this.errors = errors;
    this.warnings = warnings;
  }
}

// «11-А», «11 А», «11-A» (латиниця) → «11-А»
function classKeyFrom(text) {
  const t = String(text || '').toUpperCase().replace(/[ABCEHIKMOPTX]/g, (ch) => LATIN_TO_CYR[ch] || ch);
  const m = t.match(/(?:^|[^\d])(\d{1,2})\s*[-–—]?\s*([А-ЯІЇЄҐ])(?![А-ЯІЇЄҐ])/);
  return m ? `${Number(m[1])}-${m[2]}` : null;
}

// Назва експорту nz.ua: «Теми уроків та домашні завдання (Інформатика 11-А).xls» → «Інформатика»
function subjectFrom(fileName) {
  const inner = (String(fileName || '').match(/\(([^()]+)\)[^()]*$/) || [])[1] || '';
  const m = inner.match(/^(.*?)\s+\d{1,2}\s*[-–—]?\s*[A-Za-zА-ЯІЇЄҐа-яіїєґ](?![A-Za-zА-ЯІЇЄҐа-яіїєґ])/);
  return m ? m[1].trim() : null;
}

function cellText(v) {
  if (v == null) return '';
  return String(v).replace(/\r\n?/g, '\n').replace(/ /g, ' ').trim();
}
const headNorm = (s) => cellText(s).toLowerCase().replace(/\s+/g, ' ').replace(/[.:]$/, '');

function cellDate(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const p = XLSX.SSF.parse_date_code(v);
    if (p) return parseDmy(`${p.d}.${p.m}.${p.y}`);
  }
  if (v instanceof Date) return parseDmy(`${v.getDate()}.${v.getMonth() + 1}.${v.getFullYear()}`);
  const t = cellText(v);
  return /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(t) ? parseDmy(t) : null; // лише дд.мм.рррр, як в експорті
}

function cellNumber(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : null;
  const t = cellText(v).replace(/\.0+$/, '');
  if (!t) return '';
  return /^\d{1,4}$/.test(t) ? String(Number(t)) : null;
}

// Сигнатура вмісту: .xls (BIFF/OLE) — D0 CF 11 E0, .xlsx — ZIP «PK».
function sniff(buf) {
  if (!buf || buf.length < 8) return 'empty';
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'ole';
  if (buf[0] === 0x50 && buf[1] === 0x4b) return 'zip';
  const head = buf.slice(0, 512).toString('utf8').toLowerCase();
  if (/<html|<table|<!doctype/.test(head)) return 'html';
  if (/<\?xml/.test(head)) return 'xml';
  return 'other';
}

// Повна перевірка. Повертає { ok, errors[], warnings[], plan? }.
function validatePlanBuffer(buf, fileName) {
  const base = path.basename(fileName || 'файл');
  const errors = [];
  const warnings = [];
  const fail = () => ({ ok: false, fileName: base, errors, warnings });
  const ext = (path.extname(base).toLowerCase() || '').slice(1);

  if (!['xls', 'xlsx'].includes(ext)) {
    errors.push(`Непідтримуваний тип файлу${ext ? ` «.${ext}»` : ''}. Потрібен Excel-файл експорту тем із nz.ua (.xls або .xlsx).`);
    return fail();
  }
  if (buf.length > MAX_BYTES) {
    errors.push(`Файл завеликий (${(buf.length / 1048576).toFixed(1)} МБ). Експорт тем nz.ua зазвичай менший за 1 МБ.`);
    return fail();
  }
  const kind = sniff(buf);
  if (kind === 'empty') {
    errors.push('Файл порожній.');
    return fail();
  }
  if (kind !== 'ole' && kind !== 'zip') {
    const what = { html: 'веб-сторінку (HTML)', xml: 'XML', other: 'текст або інший формат' }[kind];
    errors.push(`Розширення «.${ext}», але всередині ${what}, а не Excel. Можливо, файл перейменовано або збережено не з Excel. Завантажте експорт із nz.ua ще раз.`);
    return fail();
  }
  if ((ext === 'xls' && kind === 'zip') || (ext === 'xlsx' && kind === 'ole')) {
    warnings.push(`Розширення «.${ext}» не відповідає вмісту (${kind === 'zip' ? '.xlsx' : '.xls'}) — файл прочитано за вмістом.`);
  }

  let wb;
  try {
    wb = XLSX.read(buf, { type: 'buffer', cellDates: false, WTF: false });
  } catch (e) {
    const msg = String((e && e.message) || e);
    errors.push(/password|encrypt/i.test(msg) ? 'Файл захищено паролем — збережіть його без пароля.' : 'Файл пошкоджений або не читається як Excel.');
    return fail();
  }
  const names = wb.SheetNames || [];
  if (!names.length) {
    errors.push('У файлі немає жодного аркуша.');
    return fail();
  }
  const sheetAoa = (n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '', blankrows: true });
  const extra = names.slice(1).filter((n) => sheetAoa(n).some((r) => r.some((c) => cellText(c))));
  if (extra.length) {
    errors.push(`Файл містить кілька аркушів із даними (${names.map((n) => `«${n}»`).join(', ')}). В експорті nz.ua — один аркуш; видаліть зайві.`);
  }
  const sheetName = names[0];
  const aoa = sheetAoa(sheetName);
  if (!aoa.length || !aoa.some((r) => r.some((c) => cellText(c)))) {
    errors.push(`Аркуш «${sheetName}» порожній.`);
    return fail();
  }

  // --- рядок заголовків: строго перший рядок, п'ять стовпчиків у порядку експорту
  const header = (aoa[0] || []).map(cellText);
  const headerOk = EXPECTED_HEADER.every((h, i) => headNorm(header[i]) === headNorm(h));
  if (!headerOk) {
    // рядок, схожий на заголовки (є «№» і «Дата» будь-де), нижче першого
    const at = aoa.findIndex((r, i) => i > 0 && i < 30 && r.some((c) => headNorm(c) === '№') && r.some((c) => headNorm(c) === 'дата'));
    if (at > 0) {
      errors.push(`Рядок заголовків має бути першим, а знайдено його в рядку ${at + 1}. Видаліть рядки над ним (назву, підписи тощо).`);
      const h2 = (aoa[at] || []).map(cellText);
      EXPECTED_HEADER.forEach((h, i) => {
        if (headNorm(h2[i]) !== headNorm(h)) errors.push(`Стовпчик ${COL[i]}: очікується заголовок «${h}», ${h2[i] ? `у рядку ${at + 1} знайдено «${h2[i]}»` : 'клітинка порожня'}.`);
      });
    } else if (!header.some(Boolean)) {
      errors.push('Перший рядок порожній — у файлі nz.ua там заголовки «№ | Дата | Зміст | Домашнє завдання | Заміна».');
    } else {
      const looksData = cellDate(aoa[0][1]) || cellDate(aoa[0][0]);
      if (looksData) errors.push('Немає рядка заголовків — файл починається одразу з уроків. Такий формат не приймається: завантажте «Експорт у excel» із nz.ua.');
      EXPECTED_HEADER.forEach((h, i) => {
        if (headNorm(header[i]) !== headNorm(h)) {
          errors.push(`Стовпчик ${COL[i]}: очікується заголовок «${h}», ${header[i] ? `знайдено «${header[i]}»` : 'клітинка порожня'}.`);
        }
      });
    }
    return fail();
  }
  const widest = Math.max(...aoa.map((r) => r.length));
  for (let c = 5; c < widest; c++) {
    if (aoa.some((r) => cellText(r[c]))) {
      errors.push(`Зайвий стовпчик ${COL[c] || c + 1}${cellText(aoa[0][c]) ? ` («${cellText(aoa[0][c])}»)` : ''}: в експорті nz.ua лише стовпчики A–E.`);
    }
  }

  // --- рядки уроків
  const rows = [];
  const rowErr = (msg) => {
    if (errors.length < MAX_ERRORS) errors.push(msg);
    else if (errors.length === MAX_ERRORS) errors.push('… і ще помилки — виправте наведені вище й завантажте файл знову.');
  };
  let lastFilled = 0;
  aoa.forEach((r, i) => r.some((c) => cellText(c)) && (lastFilled = i));
  let blanksInside = 0;
  let noTopic = 0;
  const numbers = new Map();
  for (let r = 1; r <= lastFilled; r++) {
    const row = aoa[r] || [];
    const line = r + 1;
    if (!row.slice(0, 5).some((c) => cellText(c))) {
      blanksInside++;
      continue;
    }
    const rawDate = row[1];
    const date = cellDate(rawDate);
    const topic = cellText(row[2]);
    const hw = cellText(row[3]);
    const number = cellNumber(row[0]);
    if (!cellText(rawDate) && typeof rawDate !== 'number') {
      rowErr(`Рядок ${line}: немає дати (стовпчик B).`);
      continue;
    }
    if (!date) {
      rowErr(`Рядок ${line}: дата «${cellText(rawDate)}» некоректна — потрібен формат дд.мм.рррр, наприклад 01.09.2026.`);
      continue;
    }
    if (number === null) rowErr(`Рядок ${line} (${fmtDate(date)}): № «${cellText(row[0])}» має бути цілим числом.`);
    if (!topic) {
      noTopic++;
      if (hw) rowErr(`Рядок ${line} (${fmtDate(date)}): є ДЗ, але порожній «Зміст» (тема уроку).`);
      continue; // рядок без теми нічого не записує
    }
    if (topic.length > 1000) rowErr(`Рядок ${line} (${fmtDate(date)}): тема довша за 1000 символів.`);
    if (number) numbers.set(number, (numbers.get(number) || []).concat(line));
    rows.push({ line, number: number || '', date, topic, hw });
  }
  if (!rows.length && !errors.length) errors.push('У файлі немає жодного уроку з темою.');
  if (errors.length) return fail();

  if (blanksInside) warnings.push(`Порожніх рядків між уроками: ${blanksInside} — пропущено.`);
  if (noTopic) warnings.push(`Рядків без теми: ${noTopic} — пропущено (у журнал з них нічого не запишеться).`);
  const dup = [...numbers.entries()].filter(([, l]) => l.length > 1);
  if (dup.length) warnings.push(`Повторюються № за к/п: ${dup.slice(0, 5).map(([n, l]) => `${n} (рядки ${l.join(', ')})`).join('; ')}${dup.length > 5 ? '…' : ''}.`);
  const dates = rows.map((x) => x.date).sort();
  const span = (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86400000;
  if (span > 366) warnings.push(`Дати охоплюють понад рік (${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}). Перевірте, чи це файл одного навчального року.`);
  const perDate = {};
  rows.forEach((x) => (perDate[x.date] = (perDate[x.date] || 0) + 1));
  const multi = Object.values(perDate).filter((n) => n > 1).length;
  if (multi) warnings.push(`${multi} дат(и) з кількома рядками — записуються в уроки цієї дати по порядку.`);

  return {
    ok: true,
    errors: [],
    warnings,
    plan: {
      fileName: base,
      classKey: classKeyFrom(base) || classKeyFrom(sheetName),
      subject: subjectFrom(base),
      sheetName,
      headerFound: true,
      rows,
      warnings,
      skippedEmpty: blanksInside,
      dateFrom: dates[0] || null,
      dateTo: dates[dates.length - 1] || null,
      withHw: rows.filter((x) => x.hw).length,
    },
  };
}

function parsePlanBuffer(buf, fileName) {
  const v = validatePlanBuffer(buf, fileName);
  if (!v.ok) throw new PlanFileError(v.fileName, v.errors, v.warnings);
  return v.plan;
}

function parsePlanFile(filePath) {
  let buf;
  try {
    buf = fs.readFileSync(filePath);
  } catch (e) {
    throw new PlanFileError(path.basename(filePath), [e && e.code === 'ENOENT' ? 'Файл не знайдено.' : 'Не вдалося прочитати файл (немає доступу або він відкритий в іншій програмі).']);
  }
  return parsePlanBuffer(buf, filePath);
}

module.exports = { parsePlanFile, parsePlanBuffer, validatePlanBuffer, classKeyFrom, subjectFrom, PlanFileError, EXPECTED_HEADER };

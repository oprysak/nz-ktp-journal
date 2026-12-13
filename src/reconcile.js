'use strict';
// Чиста логіка: дати, типи уроків, звірка рядків плану з уроками журналу.
// Не залежить від Electron — тестується звичайним node (test/test.js).

const DEFAULT_EXCLUDED_TYPES = ['Тематична', 'Семестрова', 'Скоригована', 'Річна', 'Підсумкова', 'ДПА', 'Апеляційна'];
const ALL_TYPES = ['Поточна', 'Зошит', 'Самостійна робота', 'Контрольна робота', 'Практична робота', 'Тест', ...DEFAULT_EXCLUDED_TYPES];

// Скорочення в шапці стовпчика журналу nz.ua → повна назва типу.
// Підтверджено на сторінці: «Пр/р» (практична), «Тем» (тематична); без позначки — поточна.
const TYPE_ABBR = [
  [/^тем/i, 'Тематична'],
  [/^сем/i, 'Семестрова'],
  [/^(ск|кор)/i, 'Скоригована'],
  [/^річ/i, 'Річна'],
  [/^підс/i, 'Підсумкова'],
  [/^дпа/i, 'ДПА'],
  [/^ап/i, 'Апеляційна'],
  [/^пр/i, 'Практична робота'],
  [/^(к\/?р|контр)/i, 'Контрольна робота'],
  [/^(с\/?р|сам)/i, 'Самостійна робота'],
  [/^зош/i, 'Зошит'],
  [/^тест/i, 'Тест'],
];

function typeName(label) {
  const t = String(label || '').trim();
  if (!t) return 'Поточна';
  for (const [re, name] of TYPE_ABBR) if (re.test(t)) return name;
  return t;
}

const MONTHS_GEN = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const WEEKDAYS = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

function isValidDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// «01.09.2026» → «2026-09-01»
function parseDmy(s) {
  const m = String(s || '').match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (!m) return null;
  let y = Number(m[3]);
  if (y < 100) y += 2000;
  const mo = Number(m[2]), d = Number(m[1]);
  return isValidDate(y, mo, d) ? iso(y, mo, d) : null;
}

// Семестр із тексту перемикача: «2026-2027 [1], 01.09.2026 - 23.12.2026 (поточний)»
function parseSemester(text) {
  const t = String(text || '');
  const ds = t.match(/\d{1,2}\.\d{1,2}\.\d{4}/g) || [];
  return {
    text: t.trim(),
    title: (t.match(/\d{4}\s*[-–]\s*\d{4}\s*\[\d\]/) || [''])[0].replace(/\s+/g, ''),
    start: ds[0] ? parseDmy(ds[0]) : null,
    end: ds[1] ? parseDmy(ds[1]) : null,
    current: /поточн/i.test(t),
  };
}

// «2 вересня» + семестр → ISO-дата (рік обирається так, щоб дата потрапила в семестр)
function parseUkDate(text, semester) {
  const m = String(text || '').trim().toLowerCase().match(/(\d{1,2})\s+([а-яіїєґ']+)/);
  if (!m) return parseDmy(text);
  const mo = MONTHS_GEN.indexOf(m[2]) + 1;
  if (!mo) return null;
  const d = Number(m[1]);
  const years = [];
  if (semester && semester.start) years.push(Number(semester.start.slice(0, 4)));
  if (semester && semester.end) years.push(Number(semester.end.slice(0, 4)));
  if (!years.length) years.push(new Date().getFullYear());
  for (const y of years) {
    const v = isValidDate(y, mo, d) ? iso(y, mo, d) : null;
    if (v && (!semester || !semester.start || !semester.end || (v >= semester.start && v <= semester.end))) return v;
  }
  return isValidDate(years[0], mo, d) ? iso(years[0], mo, d) : null;
}

function weekday(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function fmtDate(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
}

// Нормалізація для порівняння: пробіли/переноси, апострофи, лапки, тире.
function norm(s) {
  return String(s == null ? '' : s)
    .replace(/ /g, ' ')
    .replace(/[‘’ʼ`']/g, "'")
    .replace(/[«»“”„"]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}
function numNorm(s) {
  return norm(s).replace(/\.0+$/, '').replace(/\.$/, '');
}

const FIELDS = [
  ['number', '№ за к/п', numNorm],
  ['topic', 'Тема', norm],
  ['hw', 'ДЗ', norm],
];

function compare(planRow, lesson) {
  const diffs = [];
  const missing = [];
  for (const [f, label, n] of FIELDS) {
    const jv = n(lesson[f]);
    const pv = n(planRow[f]);
    if (jv && pv && jv !== pv) diffs.push({ field: f, label, journal: lesson[f], plan: planRow[f] });
    else if (!jv && pv) missing.push(f);
  }
  const journalEmpty = !norm(lesson.topic) && !numNorm(lesson.number) && !norm(lesson.hw);
  let status;
  if (diffs.length) status = 'differs';
  else if (!missing.length) status = 'match';
  else if (journalEmpty) status = 'empty';
  else status = 'partial';
  return { status, diffs, missing };
}

function partialLabel(missing) {
  if (missing.length === 1 && missing[0] === 'hw') return 'Тема є, ДЗ немає';
  if (missing.length === 1 && missing[0] === 'number') return 'Немає № за к/п';
  if (!missing.includes('topic')) return 'Тема є, бракує № і ДЗ';
  return 'Частково заповнено';
}

// Головна функція звірки.
//  plan:    { rows: [{ number, date (ISO), topic, hw }] } або null
//  journal: { semester: {start,end}, rows: [{ scheduleId, date (ISO), number, topic, hw, typeLabel }] }
//  rebinds: { [planIdx]: scheduleId } — ручні перепризначення
function reconcile({ plan, journal, today, rebinds = {}, excludedTypes = DEFAULT_EXCLUDED_TYPES }) {
  const sem = journal.semester || {};
  const lessons = journal.rows.map((r, order) => {
    const tn = typeName(r.typeLabel);
    return { ...r, order, typeName: tn, excluded: excludedTypes.includes(tn) };
  });
  const usable = lessons.filter((l) => !l.excluded && l.date && l.scheduleId);
  const bySched = new Map(usable.map((l) => [String(l.scheduleId), l]));
  const used = new Set();
  const bind = new Map();
  const planRows = plan ? plan.rows : [];

  // 1) ручні прив'язки мають пріоритет
  for (const [idxStr, sch] of Object.entries(rebinds || {})) {
    const idx = Number(idxStr);
    const l = bySched.get(String(sch));
    if (l && idx < planRows.length && !used.has(l.scheduleId)) {
      bind.set(idx, l);
      used.add(l.scheduleId);
    }
  }
  // 2) за датою; кілька уроків на дату — по порядку рядків файлу
  const byDate = new Map();
  for (const l of usable) {
    if (!byDate.has(l.date)) byDate.set(l.date, []);
    byDate.get(l.date).push(l);
  }
  planRows.forEach((p, idx) => {
    if (bind.has(idx)) return;
    const c = (byDate.get(p.date) || []).find((l) => !used.has(l.scheduleId));
    if (c) {
      bind.set(idx, c);
      used.add(c.scheduleId);
    }
  });

  const items = [];
  const noLesson = [];
  planRows.forEach((p, idx) => {
    const l = bind.get(idx);
    if (!l) {
      let reason = 'no-lesson';
      if (sem.end && p.date > sem.end) reason = 'next-semester';
      else if (sem.start && p.date < sem.start) reason = 'prev-semester';
      noLesson.push({ kind: 'nolesson', planIdx: idx, plan: p, reason, rebound: rebinds[idx] !== undefined });
      return;
    }
    const cmp = compare(p, l);
    const debt = l.date <= today && !norm(l.topic);
    const writable = cmp.status === 'empty' || cmp.status === 'partial';
    // урок записано (є тема), але ДЗ у журналі порожнє — навіть якщо в КТП ДЗ теж немає
    const noHw = !!norm(l.topic) && !norm(l.hw);
    // відрізняється лише ДЗ: урок записаний, у лічильниках «відрізняється» не враховується (позначка — на самому рядку)
    const hwOnlyDiff = cmp.status === 'differs' && cmp.diffs.every((d) => d.field === 'hw');
    items.push({
      kind: 'bound',
      planIdx: idx,
      plan: p,
      lesson: l,
      status: cmp.status,
      statusLabel:
        cmp.status === 'match' && noHw
          ? 'Записано, ДЗ немає'
          : { match: 'Записано, збігається', empty: 'Порожньо', differs: 'Відрізняється', partial: partialLabel(cmp.missing) }[cmp.status],
      noHw,
      hwOnlyDiff,
      diffs: cmp.diffs,
      missing: cmp.missing,
      debt,
      future: l.date > today,
      writable,
      rebound: rebinds[idx] !== undefined,
      hasValues: !!(norm(l.topic) || numNorm(l.number) || norm(l.hw)),
    });
  });
  for (const l of usable) {
    if (used.has(l.scheduleId)) continue;
    const hasTopic = !!norm(l.topic);
    items.push({
      kind: 'lessononly',
      lesson: l,
      status: hasTopic ? 'outside' : 'noplan',
      statusLabel: hasTopic ? 'Записано (поза планом)' : 'Немає рядка у файлі',
      debt: l.date <= today && !hasTopic,
      future: l.date > today,
      writable: false,
      noHw: hasTopic && !norm(l.hw),
      hasValues: !!(hasTopic || numNorm(l.number) || norm(l.hw)),
    });
  }
  for (const l of lessons) {
    if (l.excluded && l.date) items.push({ kind: 'excluded', lesson: l });
  }
  items.sort((a, b) => (a.lesson.date < b.lesson.date ? -1 : a.lesson.date > b.lesson.date ? 1 : a.lesson.order - b.lesson.order));

  const bound = items.filter((i) => i.kind === 'bound');
  const recordedOk = (i) => i.status === 'match' || i.hwOnlyDiff; // записано; різниця лише в ДЗ не рахується
  const stats = {
    totalLessons: usable.length,
    match: bound.filter((i) => recordedOk(i) && !i.noHw).length, // записано й збігається, ДЗ є
    recorded: bound.filter(recordedOk).length, // записано й збігається (з ДЗ чи без)
    debt: items.filter((i) => i.debt).length,
    debtWritable: bound.filter((i) => i.debt && i.writable).length,
    partial: bound.filter((i) => i.status === 'partial' || (i.status === 'match' && i.noHw)).length, // частково: бракує ДЗ чи №
    noHw: items.filter((i) => i.noHw).length, // усі записані уроки без ДЗ (фільтр «Немає ДЗ»)
    differs: bound.filter((i) => i.status === 'differs' && !i.hwOnlyDiff).length, // лише тема чи № — ДЗ не враховується
    future: bound.filter((i) => i.future && i.status !== 'match').length,
    noLesson: noLesson.length,
    planRows: planRows.length,
  };
  return { items, noLesson, stats };
}

// Борг журналу без урахування плану: минулі уроки (не підсумкові) без теми.
function journalDebt(journal, today, excludedTypes = DEFAULT_EXCLUDED_TYPES) {
  return journal.rows.filter((r) => r.date && r.date <= today && !excludedTypes.includes(typeName(r.typeLabel)) && !norm(r.topic)).length;
}

// Що саме буде записано в урок: лише порожні поля журналу заповнюються з плану.
function planWrite(current, planned) {
  const next = { ...current };
  const changes = [];
  for (const [f, label, n] of FIELDS) {
    const cur = n(current[f]);
    const val = n(planned[f]);
    if (!cur && val) {
      next[f] = f === 'number' ? numNorm(planned[f]) : String(planned[f]).trim();
      changes.push({ field: f, label, from: '', to: next[f] });
    } else if (cur && val && cur !== val) {
      return { blocked: true, reason: `${label}: у журналі «${current[f]}», у плані «${planned[f]}» — перезапис заборонено`, next: current, changes: [] };
    }
  }
  return { blocked: false, next, changes };
}

// Явна (ручна) зміна лише ДЗ уроку — єдиний випадок, коли наявне значення можна замінити.
// expectedHw — ДЗ, яке вчитель бачив у звірці: якщо в журналі вже інше, запис блокується.
function planHwChange(current, newHw, expectedHw) {
  const cur = norm(current.hw);
  if (expectedHw != null && cur !== norm(expectedHw)) {
    return { blocked: true, reason: `ДЗ у журналі змінилося після звірки (зараз «${current.hw || 'порожньо'}») — оновіть звірку`, next: current, changes: [] };
  }
  const to = String(newHw == null ? '' : newHw).replace(/\r\n?/g, '\n').trim();
  if (cur === norm(to)) return { blocked: false, next: current, changes: [] };
  return { blocked: false, next: { ...current, hw: to }, changes: [{ field: 'hw', label: 'ДЗ', from: current.hw || '', to }] };
}

// Ручні правки теми/ДЗ поверх файлу планування (файл не змінюється).
// overrides: { planId, rows: { [planIdx]: { topic?, hw? } } } — діють лише для того самого файлу.
function applyOverrides(plan, overrides) {
  if (!plan || !overrides || overrides.planId !== plan.id || !overrides.rows) return plan;
  const rows = plan.rows.map((r, idx) => {
    const o = overrides.rows[idx];
    if (!o) return r;
    return { ...r, ...(o.topic != null ? { topic: o.topic } : {}), ...(o.hw != null ? { hw: o.hw } : {}), edited: true };
  });
  return { ...plan, rows };
}

function todayIso(d = new Date()) {
  return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

module.exports = {
  DEFAULT_EXCLUDED_TYPES,
  ALL_TYPES,
  typeName,
  parseDmy,
  parseSemester,
  parseUkDate,
  weekday,
  fmtDate,
  norm,
  numNorm,
  compare,
  reconcile,
  journalDebt,
  planWrite,
  planHwChange,
  applyOverrides,
  todayIso,
};

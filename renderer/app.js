'use strict';
/* global api */

// ---------- стан ----------
const S = {
  app: null, // стан із main (journals, plans, assignments, debt, settings, history, demo, loggedIn, today)
  view: 'home', // home (усі класи) | main (журнал) | plans
  refreshing: null, // { done, total, label } — оновлення всіх класів
  current: null, // ключ журналу
  data: null, // { journal, plan, recon, today }
  loading: false,
  filter: 'all',
  selected: new Set(), // planIdx
  pending: {}, // planIdx -> { topic?, hw? } — правки, що ще зберігаються
  showNoLesson: false,
  jselOpen: false,
  planSel: null, // id файлу на екрані «Файли планування»
  planChips: null, // Set ключів журналів для вибраного файлу
  previewAll: false,
  lastReport: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WD = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const fmt = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const fmtShort = (iso) => (iso ? iso.split('-').slice(1).reverse().join('.') : '');
const wd = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};
const hhmm = (isoTs) => {
  const d = new Date(isoTs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const plural = (n, a, b, c) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c;
};

const ICON = {
  file: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>',
  globe: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  clock: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.9-3.9L4 8.5M4 4v4.5h4.5"/><path d="M4 13a8 8 0 0 0 14.9 3.9l1.1-1.4M20 20v-4.5h-4.5"/></svg>',
  swap: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h12l-3-3M17 17H5l3 3"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  chev: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M15 6l-6 6 6 6"/></svg>',
  upload: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#1d4ed8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>',
  shield: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#15803d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  okc: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#16a34a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></svg>',
  errc: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#dc2626" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/></svg>',
  skipc: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#9ca3af" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>',
};

function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), ms);
}

// ---------- верхня панель ----------
function renderTop() {
  const a = S.app;
  let pill;
  if (!a) pill = '';
  else if (a.conn && !a.conn.ok) pill = `<button class="pill err" data-act="check-nz" title="${esc(a.conn.message)}"><span class="dot"></span>Немає з’єднання з nz.ua · повторити</button>`;
  else if (a.demo) pill = `<button class="pill demo" data-act="account"><span class="dot"></span>Демо-режим · ${esc((a.user && a.user.name) || '')}</button>`;
  else if (a.loggedIn) pill = `<button class="pill ok" data-act="account" title="Обліковий запис nz.ua"><span class="dot"></span>${esc((a.user && a.user.name) || 'Вхід на nz.ua виконано')}</button>`;
  else pill = '<button class="pill warn" data-act="show-nz"><span class="dot"></span>nz.ua: потрібен вхід</button>';
  const ver = $('#ver');
  if (ver && a) ver.textContent = 'v' + a.version;
  const u = a && a.update;
  const upd = u ? `<button class="pill upd" data-act="update" title="Доступна нова версія">${u.downloaded ? `Оновлення ${esc(u.version)} готове` : `Є версія ${esc(u.version)}`}</button>` : '';
  $('#topActions').innerHTML = `${upd}${pill}
    <button class="btn" data-act="go-plans">${ICON.file} Файли планування</button>
    <button class="btn" data-act="show-nz" ${a && a.demo ? 'disabled title="У демо-режимі браузер не відкривається"' : ''}>${ICON.globe} Вікно nz.ua</button>
    <button class="btn icon" data-act="history" title="Історія записів і відкат">${ICON.clock}</button>`;
}

// ---------- головний екран ----------
function journalByKey(k) {
  return S.app.journals.find((j) => j.key === k);
}
function debtChip(key) {
  const d = S.app.debt[key];
  if (!d) return '<span class="chip gray">…</span>';
  return d.n > 0 ? `<span class="chip debt">борг ${d.n}</span>` : '<span class="chip ok">✓</span>';
}
function planOf(key) {
  const id = S.app.assignments[key];
  return S.app.plans.find((p) => p.id === id) || null;
}

function render() {
  renderTop();
  if (!S.app) return;
  const v = $('#view');
  renderBody(v);
  v.insertAdjacentHTML('beforeend', footerHtml());
}

function footerHtml() {
  const a = S.app.author || {};
  return `<footer class="appfoot">КТП → журнал nz.ua · версія ${esc(S.app.version)}${
    a.name ? ` · Автор: ${esc(a.name)}${a.email ? ` · <a href="mailto:${esc(a.email)}">${esc(a.email)}</a>` : ''}` : ''
  }</footer>`;
}

function accountDialog() {
  const a = S.app;
  const cur = (a.semesters || []).find((x) => x.id === a.semesterId);
  modal(
    `<div class="modal-head"><h2>Обліковий запис nz.ua</h2><p>Вхід і всі запити — у вбудованому браузері застосунку; ваш звичайний браузер не змінюється.</p></div>
    <div class="modal-body"><div class="kv"><span class="k">Користувач</span><span><b>${esc((a.user && a.user.name) || '—')}</b></span>
      <span class="k">Семестр</span><span>${esc(cur ? cur.text : '—')}</span>
      <span class="k">Журналів</span><span>${a.journals.length}</span>
      <span class="k">Дані</span><span class="mono small" style="word-break:break-all">${esc(a.dataDir)}</span></div>
      <p class="hint">Файли планування, історія й резервні копії зберігаються окремо для кожного вчителя. Після виходу інший вчитель може увійти своїм логіном.</p></div>
    <div class="modal-foot"><button class="btn" data-act="show-nz" ${a.demo ? 'disabled' : ''}>${ICON.globe} Вікно nz.ua</button><span class="grow"></span>
      <button class="btn danger" data-act="logout" ${a.demo ? 'disabled title="Недоступно в демо-режимі"' : ''}>Вийти / змінити користувача</button></div>`,
    'md',
  );
}

async function setSemester(id) {
  if (!id || id === S.app.semesterId) return;
  S.semBusy = true;
  S.data = null;
  S.selected.clear();
  S.pending = {};
  S.loading = true;
  render();
  const res = await api.setSemester(id);
  S.semBusy = false;
  S.loading = false;
  if (res && res.state) S.app = res.state;
  else if (res && res.journals) S.app = res;
  if (res && res.error) toast(res.error, 7000);
  // у кожного семестру свої журнали — показуємо всі класи нового семестру
  S.view = 'home';
  S.current = null;
  render();
  if (S.app.loggedIn && S.app.journals.length) refreshAllClasses();
}

function updateDialog() {
  const u = S.app.update;
  if (!u) return;
  const notes = u.notes ? `<div class="sect" style="margin-top:4px">Що нового</div><p class="hint" style="white-space:pre-line">${esc(u.notes)}</p>` : '';
  const ready = u.downloaded && u.canInstall;
  modal(
    `<div class="modal-head"><h2>Нова версія ${esc(u.version)}</h2><p>Зараз у вас версія ${esc(S.app.version)}.</p></div>
    <div class="modal-body">${notes}<p class="hint">${
      ready
        ? 'Оновлення вже завантажено. Застосунок закриється, встановить нову версію й відкриється знову. Файли планування й історія збережуться.'
        : u.canInstall
          ? 'Оновлення завантажується у фоні — встановиться автоматично під час наступного запуску.'
          : 'Завантажте нову версію зі сторінки релізів і замініть нею стару (перетягніть у «Програми»). Файли планування й історія збережуться.'
    }</p></div>
    <div class="modal-foot">${ready ? '<button class="btn primary" data-act="install-update">Перезапустити й оновити</button>' : u.canInstall ? '' : '<button class="btn primary" data-act="install-update">Завантажити з GitHub</button>'}</div>`,
    'sm',
  );
}

function aboutDialog() {
  const a = S.app.author || {};
  modal(
    `<div class="modal-head"><h2>КТП → журнал nz.ua</h2><p>Заповнення № уроків, тем і ДЗ у журналі nz.ua з Excel-файлу календарно-тематичного планування.</p></div>
    <div class="modal-body"><div class="kv"><span class="k">Версія</span><span>${esc(S.app.version)}${S.app.demo ? ' · демо-режим' : ''}</span>
      <span class="k">Автор</span><span>${esc(a.name || '—')}</span>
      <span class="k">Пошта</span><span>${a.email ? `<a href="mailto:${esc(a.email)}">${esc(a.email)}</a>` : '—'}</span>
      <span class="k">Дані</span><span class="mono small" style="word-break:break-all">${esc(S.app.dataDir)}</span></div>
      <p class="hint">Файли планування, історія записів і резервні копії зберігаються лише на цьому комп’ютері. Оцінки й відвідуваність утиліта не змінює.</p>
      <label class="beta-opt"><input type="checkbox" data-change="beta" ${S.app.betaUpdates ? 'checked' : ''}> <span><b>Отримувати бета-версії</b><br><span class="hint">Попередні версії з новими можливостями для тестування. Можуть містити помилки.</span></span></label></div>
    <div class="modal-foot"><button class="btn ghost" data-act="open-data">Відкрити папку даних</button><span class="grow"></span><button class="btn" data-act="check-update">Перевірити оновлення</button></div>`,
    'sm',
  );
}

const CONN_TITLE = {
  offline: 'Немає підключення до інтернету',
  timeout: 'nz.ua не відповідає',
  server: 'nz.ua тимчасово недоступний',
  cloudflare: 'nz.ua просить перевірку «я не робот»',
  ratelimit: 'Забагато запитів до nz.ua',
  network: 'Не вдається з’єднатися з nz.ua',
};
// заголовок + пояснення без повтору (повідомлення часто починається тим самим реченням)
function connText(c) {
  const title = CONN_TITLE[c.kind] || CONN_TITLE.network;
  const msg = c.message.startsWith(title) ? c.message.slice(title.length).replace(/^[.\s]+/, '') : c.message;
  return { title, msg };
}
function connBanner() {
  const c = S.app.conn;
  if (!c || c.ok) return '';
  const { title, msg } = connText(c);
  return `<div class="connbar" role="alert"><span class="ic">!</span><div class="grow"><b>${esc(title)}.</b> ${esc(msg)}
    <span class="muted small">${c.at ? '· ' + hhmm(c.at) : ''}</span></div>
    ${c.kind === 'cloudflare' ? `<button class="btn sm" data-act="show-nz">${ICON.globe} Вікно nz.ua</button>` : ''}<button class="btn sm primary" data-act="check-nz">${ICON.refresh} Повторити</button></div>`;
}

function renderBody(v) {
  if (S.view === 'plans') return renderPlans(v);
  const c = S.app.conn;
  if (c && !c.ok && (!S.app.loggedIn || !S.app.journals.length)) {
    const { title, msg } = connText(c);
    v.innerHTML = `<div class="card empty-state conn">
      <div class="big-ic">${c.kind === 'offline' ? '⦸' : '!'}</div>
      <h2>${esc(title)}</h2>
      <p>${esc(msg)}</p>
      <div class="row"><button class="btn primary" data-act="check-nz">${ICON.refresh} Повторити</button>
      <button class="btn" data-act="show-nz">${ICON.globe} Відкрити вікно nz.ua</button></div>
      <p class="hint" style="margin-top:16px">Файли планування можна переглядати й без з’єднання: «Файли планування» вгорі.</p></div>`;
    removeActionbar();
    return;
  }
  if (!S.app.loggedIn) {
    v.innerHTML = `<div class="card empty-state">
      <h2>Увійдіть на nz.ua</h2>
      <p>Вхід виконується у вбудованому браузері застосунку — ви самі вводите логін і пароль. Утиліта пароля не бачить і не зберігає; сесія лишається в локальному профілі.</p>
      <div class="row"><button class="btn primary" data-act="show-nz">${ICON.globe} Відкрити вікно входу</button>
      <button class="btn" data-act="check-nz">${ICON.refresh} Я вже увійшов — перевірити</button></div></div>`;
    removeActionbar();
    return;
  }
  if (!S.app.journals.length) {
    const cur = (S.app.semesters || []).find((x) => x.id === S.app.semesterId);
    const others = (S.app.semesters || []).filter((x) => x.id !== S.app.semesterId).slice(0, 3);
    v.innerHTML = `${connBanner()}<div class="card empty-state"><h2>Журналів не знайдено</h2><p>У ${cur ? `семестрі «${esc(cur.text)}»` : 'вибраному семестрі'} на сторінці «Журнали» nz.ua немає журналів облікового запису ${esc((S.app.user && S.app.user.name) || '')}.</p>
      ${others.length ? `<p class="hint">Інший семестр: ${others.map((x) => `<button class="link" data-act="set-semester" data-id="${esc(x.id)}">${esc(x.text.split(',')[0])}</button>`).join(' · ')}</p>` : ''}
      <div class="row"><button class="btn" data-act="check-nz">${ICON.refresh} Оновити</button></div></div>`;
    removeActionbar();
    return;
  }
  if (S.view === 'home' || !S.current) return renderHome(v);
  renderMain(v);
}

// Вибір семестру (спільний для головної сторінки й журналу)
function semesterBox(sem) {
  const sems = S.app.semesters || [];
  const semLabel = (x) => {
    const m = x.text.match(/(\d{4})\s*-\s*(\d{4})\s*\[(\d)\][^\d]*(\d{2}\.\d{2})\.\d{4}\s*-\s*(\d{2}\.\d{2})\.\d{4}/);
    return m ? `${m[1]}–${m[2].slice(2)}, ${m[3]} сем. · ${m[4]}–${m[5]}${/поточн/i.test(x.text) ? ' ✓' : ''}` : x.text;
  };
  if (sems.length) {
    return `<div class="sembox sel"><select id="semSel" data-change="semester" ${S.semBusy || S.refreshing ? 'disabled' : ''} title="Семестр nz.ua: у кожного семестру свої журнали">${sems
      .map((x) => `<option value="${esc(x.id)}" ${x.id === S.app.semesterId ? 'selected' : ''}>${esc(semLabel(x))}</option>`)
      .join('')}</select>${ICON.chev}</div>`;
  }
  return sem
    ? `<div class="sembox">${esc((sem.title || '').replace('-', '–').replace('[', ' ['))} <span class="mono">${esc(fmtShort(sem.start))}–${esc(fmtShort(sem.end))}</span></div>`
    : '<div class="sembox muted">—</div>';
}

// Стан оновлення всіх класів + кнопка
function refreshBox(extra) {
  const r = S.refreshing;
  const ats = Object.values(S.app.debt || {}).map((d) => d.at).filter(Boolean).sort();
  const last = ats[ats.length - 1];
  const status = r
    ? `<div class="rf-status"><div class="muted small">Оновлюю класи: ${Math.min(r.done + 1, r.total)} з ${r.total}${r.label ? ` · ${esc(r.label)}` : ''}</div><div class="rf-bar"><div style="width:${r.total ? Math.round((r.done / r.total) * 100) : 0}%"></div></div></div>`
    : `<div class="muted small" style="text-align:right">${extra || ''}${last ? `${extra ? '<br>' : ''}Усі класи оновлено о ${hhmm(last)}` : ''}</div>`;
  return `<div class="reload">${status}<button class="btn" data-act="reload" ${r ? 'disabled' : ''}>${ICON.refresh} ${r ? 'Оновлюю…' : 'Оновити'}</button></div>`;
}

// ---------- головна сторінка: усі класи ----------
function renderHome(v) {
  removeActionbar();
  const js = S.app.journals;
  const sum = (f) => js.reduce((a, j) => a + ((S.app.debt[j.key] || {})[f] || 0), 0);
  const noPlan = js.filter((j) => !planOf(j.key)).length;
  const subjects = [...new Set(js.map((j) => j.subject || ''))];
  const card = (j) => {
    const d = S.app.debt[j.key];
    const plan = planOf(j.key);
    const chips = !d
      ? '<span class="chip gray">ще не звірено</span>'
      : `${d.n > 0 ? `<span class="chip debt">борг ${d.n}</span>` : '<span class="chip ok">✓ без боргу</span>'}${d.noHw ? `<span class="chip nohw">без ДЗ ${d.noHw}</span>` : ''}${d.differs ? `<span class="chip diff">відрізняється ${d.differs}</span>` : ''}`;
    const prog = d && d.total ? Math.round(((d.recorded || 0) / d.total) * 100) : 0;
    return `<button class="jcard ${d && d.n > 0 ? 'has-debt' : ''}" data-act="open-journal" data-key="${esc(j.key)}">
      <div class="jc-top"><span class="jc-class">${esc(j.classKey || j.label)}</span>${j.subgroup ? `<span class="jc-sub">${esc(j.subgroup)} підгрупа</span>` : ''}</div>
      <div class="jc-subj">${esc(j.subject || '')}</div>
      <div class="jc-chips">${chips}</div>
      ${d && d.total ? `<div class="jc-prog"><div class="rf-bar"><div style="width:${prog}%"></div></div><span class="muted small">з темою ${d.recorded || 0} з ${d.total} уроків</span></div>` : ''}
      <div class="jc-plan ${plan ? '' : 'none'}">${ICON.file}<span>${plan ? esc(plan.fileName) : 'Файл КТП не призначено'}</span></div>
    </button>`;
  };
  const groups = subjects
    .map((s) => {
      const list = js.filter((j) => (j.subject || '') === s);
      return `${subjects.length > 1 ? `<h2 class="home-group">${esc(s || 'Без предмета')}</h2>` : ''}<div class="jgrid">${list.map(card).join('')}</div>`;
    })
    .join('');
  v.innerHTML = `${connBanner()}<section class="card controls home-controls">
      <div class="field"><label>Мої журнали</label><div class="home-title">${js.length} ${plural(js.length, 'журнал', 'журнали', 'журналів')}${S.app.user && S.app.user.name ? ` · ${esc(S.app.user.name)}` : ''}</div></div>
      <div class="field"><label>Семестр</label>${semesterBox(null)}</div>
      ${refreshBox()}
    </section>
    <section class="stats home-stats">
      <div class="card stat ${sum('n') ? 'amber' : 'green'}"><div class="k">Борг усього (минулі без теми)</div><div class="v">${sum('n')}</div></div>
      <div class="card stat ${sum('noHw') ? 'yellow' : ''}"><div class="k">Записані без ДЗ</div><div class="v">${sum('noHw')}</div></div>
      <div class="card stat ${noPlan ? '' : 'green'}"><div class="k">Журналів без файлу КТП</div><div class="v">${noPlan}</div></div>
    </section>
    ${groups}`;
}

// Оновити всі класи (після входу, кнопкою «Оновити»)
async function refreshAllClasses() {
  if (S.refreshing || !S.app || !S.app.loggedIn) return;
  S.refreshing = { done: 0, total: S.app.journals.length || 0 };
  render();
  const res = await api.refreshAll();
  S.refreshing = null;
  if (res && (res.state || res.journals)) S.app = res.state || res;
  if (res && res.error && !res.connError) toast('Не вдалося оновити класи: ' + res.error, 6000);
  if (S.view === 'main' && S.current && journalByKey(S.current)) {
    const view = await api.reconcile(S.current);
    if (view && view.recon) applyView(view);
  } else if (S.view === 'main' && S.current && !journalByKey(S.current)) {
    S.view = 'home';
    S.current = null;
    S.data = null;
  }
  render();
}

// Відкрити журнал: з уже прочитаних даних, а якщо їх немає — прочитати
async function openJournal(key) {
  S.view = 'main';
  S.jselOpen = false;
  const cached = await api.reconcile(key);
  if (cached && cached.recon) {
    S.current = key;
    S.selected.clear();
    S.pending = {};
    S.data = null;
    applyView(cached);
    render();
    window.scrollTo(0, 0);
    return;
  }
  loadJournal(key);
}

function renderMain(v) {
  const j = journalByKey(S.current);
  const d = S.data;
  const plan = planOf(S.current);
  const sem = d && d.journal.semester;
  const loadedAt = d && d.journal.loadedAt;
  const st = d ? d.recon.stats : null;

  const subjects = [...new Set(S.app.journals.map((x) => x.subject || ''))];
  const jselMenu = S.jselOpen
    ? `<div class="jsel-menu">${S.app.journals
        .slice()
        .sort((a, b) => (subjects.length > 1 ? (a.subject || '').localeCompare(b.subject || '', 'uk') : 0))
        .map(
          (x, i, arr) => `${subjects.length > 1 && (i === 0 || arr[i - 1].subject !== x.subject) ? `<div class="jsel-group">${esc(x.subject || 'Без предмета')}</div>` : ''}<button class="jsel-item ${x.key === S.current ? 'active' : ''}" data-act="pick-journal" data-key="${esc(x.key)}">
        <span class="jl"><b>${esc(x.label)}</b><br><span class="js">${esc(x.subject)}${planOf(x.key) ? '' : ' · без файлу планування'}</span></span>${debtChip(x.key)}</button>`,
        )
        .join('')}</div>`
    : '';

  const planBox = plan
    ? `<div class="planbox">${ICON.file}<span class="pn" title="${esc(plan.fileName)}">${esc(plan.fileName)}<span class="muted"> · ${plan.rowCount} ${plural(plan.rowCount, 'рядок', 'рядки', 'рядків')}</span></span><button class="btn-soft" data-act="go-plans" data-plan="${esc(plan.id)}">Змінити</button></div>`
    : `<div class="planbox none">${ICON.file}<span class="pn">Файл не призначено — перетягніть його сюди</span><button class="btn-soft" data-act="pick-plan">Завантажити</button></div>`;

  const semBox = semesterBox(sem);

  const controls = `<section class="card controls">
    <div class="field"><label>Журнал (клас / підгрупа)</label>
      <div class="jsel"><button class="jsel-btn" data-act="toggle-jsel"><span class="jl"><span class="jt">${esc(j ? j.label : '—')}</span> — <span class="js">${esc(j ? j.subject : '')}</span></span>${debtChip(S.current)}${ICON.chev}</button>${jselMenu}</div></div>
    <div class="field"><label>Файл планування для журналу</label>${planBox}</div>
    <div class="field"><label>Семестр</label>${semBox}</div>
    ${refreshBox(loadedAt ? `Журнал звірено о ${hhmm(loadedAt)}` : S.loading ? 'Читаю журнал…' : '')}
  </section>`;

  const back = `<div class="subhead" style="margin-bottom:12px"><button class="back" data-act="go-home">${ICON.back} Усі класи</button></div>`;
  if (!d) {
    v.innerHTML = connBanner() + back + controls + `<div class="card loading">${S.loading ? 'Читаю журнал зі сторінки nz.ua…' : S.app.conn && !S.app.conn.ok ? 'Журнал не прочитано — немає з’єднання з nz.ua. Натисніть «Повторити» або «Оновити», коли зв’язок відновиться.' : 'Виберіть журнал'}</div>`;
    removeActionbar();
    return;
  }

  const stats = `<section class="stats">
    <div class="card stat green"><div class="k">Записано, збігається</div><div class="v">${st.match} <small>з ${st.totalLessons}</small></div></div>
    <div class="card stat amber"><div class="k">Борг (минулі без теми)</div><div class="v">${st.debt}</div></div>
    <div class="card stat ${st.partial ? 'yellow' : ''}"><div class="k" title="Тема записана, але бракує ДЗ (порожнє в журналі) або № за к/п">Частково (тема без ДЗ)</div><div class="v">${st.partial}</div></div>
    <div class="card stat ${st.differs ? 'red' : ''}"><div class="k">Відрізняється ⚠</div><div class="v">${st.differs}</div></div>
    <div class="card stat"><div class="k">Майбутні уроки</div><div class="v">${st.future}</div></div>
    <div class="card stat gray"><div class="k">Рядків файлу без уроку</div><div class="v">${st.noLesson}</div></div>
  </section>`;

  const banner = plan
    ? ''
    : `<div class="banner"><span class="grow">Для цього журналу не призначено файл планування — показано лише уроки з журналу. Завантажте Excel-файл класу (формат експорту nz.ua).</span><button class="btn sm" data-act="go-plans">${ICON.file} Файли планування</button></div>`;

  const items = d.recon.items.filter((it) => S.filter === 'all' || (S.filter === 'debt' && it.debt) || (S.filter === 'nohw' && it.noHw));
  const rows = items.map(rowHtml).join('');
  const noLessonRows = S.filter === 'all' ? noLessonHtml(d.recon.noLesson) : '';
  const debtCount = d.recon.items.filter((i) => i.debt).length;

  const table = `<section class="card tablecard">${banner}
    <div class="tabs-row">
      <div class="seg"><button class="${S.filter === 'all' ? 'on' : ''}" data-act="filter" data-f="all">Усі уроки · ${st.totalLessons}</button><button class="${S.filter === 'debt' ? 'on' : ''}" data-act="filter" data-f="debt">Лише борг · ${debtCount}</button><button class="${S.filter === 'nohw' ? 'on' : ''}" data-act="filter" data-f="nohw" title="Записані уроки (є тема), у яких порожнє ДЗ">Немає ДЗ · ${st.noHw}</button></div>
      <div class="note">Прив’язка: за датою уроку (кілька уроків на дату — по порядку рядків файлу). Підсумкові типи пропускаються · <button class="link" data-act="types">типи</button></div>
      <div>Вибрано: <b id="selCount">${S.selected.size}</b></div>
    </div>
    <table class="grid"><thead><tr><th></th><th>№ к/п</th><th>Тема (файл планування)</th><th>Домашнє завдання</th><th>Урок у журналі</th><th>Статус звірки</th><th style="text-align:right">Дії</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="7" class="muted" style="text-align:center;padding:30px">${S.filter === 'debt' ? 'Боргу немає 🎉' : S.filter === 'nohw' ? 'У всіх записаних уроків є ДЗ 🎉' : 'Уроків немає'}</td></tr>`}${noLessonRows}</tbody></table>
  </section>`;

  v.innerHTML = connBanner() + back + controls + stats + table;
  renderActionbar(st);
}

function lessonCell(l) {
  return `<span class="date">${fmt(l.date)}</span><span class="wd">${wd(l.date)}</span><div class="ltype">${esc(l.typeName)}</div>`;
}

function statusBadge(it) {
  if (it.kind === 'lessononly') {
    return it.status === 'outside'
      ? '<span class="badge gray">Записано (поза планом)</span>'
      : `<span class="badge ${it.debt ? 'debt' : 'gray'}">Немає рядка у файлі</span>${it.debt ? '<span class="debt-tag">БОРГ · урок минув</span>' : ''}`;
  }
  switch (it.status) {
    case 'match':
      return it.noHw ? '<span class="badge nohw">Записано, ДЗ немає</span>' : '<span class="badge match">✓ Записано, збігається</span>';
    case 'differs':
      return (it.diffs || []).every((x) => x.field === 'hw') ? '<span class="badge differs">⚠ ДЗ відрізняється</span>' : '<span class="badge differs">⚠ Відрізняється</span>';
    case 'partial':
      return `<span class="badge ${it.noHw ? 'nohw' : 'partial'}">${esc(it.statusLabel)}</span>${it.debt ? '<span class="debt-tag">БОРГ · урок минув</span>' : ''}`;
    default:
      return it.debt ? '<span class="badge debt">Порожньо</span><span class="debt-tag">БОРГ · урок минув</span>' : '<span class="badge empty">Порожньо</span>';
  }
}

function rowHtml(it) {
  const l = it.lesson;
  if (it.kind === 'excluded') {
    return `<tr class="striped"><td></td><td colspan="6"><span class="date">${fmt(l.date)}</span>&nbsp;&nbsp; ${esc(l.typeName)} — підсумковий тип, пропущено (теми не призначаються)</td></tr>`;
  }
  const acts = () =>
    it.hasValues ? `<button class="iconbtn red" title="Очистити тему (№, тема, ДЗ)" data-act="clear" data-sch="${esc(l.scheduleId)}">${ICON.trash}</button>` : '';
  if (it.kind === 'lessononly') {
    return `<tr><td class="cb"><input type="checkbox" disabled></td><td class="num">${esc(l.number) || '—'}</td>
      <td class="topic">${l.topic ? esc(l.topic) : '<span class="muted">—</span>'}<div class="note-muted">У файлі планування немає рядка на цю дату</div></td>
      <td class="hw ${it.noHw ? 'miss' : ''}">${recordedHwCell(it)}</td><td class="lesson">${lessonCell(l)}</td><td class="status">${statusBadge(it)}</td><td class="acts">${acts(true)}</td></tr>`;
  }
  const p = it.plan;
  const orig = origRow(it);
  const pend = S.pending[it.planIdx] || {};
  const sel = S.selected.has(it.planIdx);
  const checked = it.status === 'match' || it.hwOnlyDiff || sel;
  const disabled = !it.writable;
  let topicCell;
  if (it.writable && !l.topic) {
    const val = pend.topic != null ? pend.topic : p.topic;
    topicCell = `<textarea class="cell-input" data-act="edit" data-field="topic" data-idx="${it.planIdx}" rows="${rowsFor(val)}" placeholder="тема уроку" title="Можна змінити тему перед записом (файл не змінюється)">${esc(val)}</textarea>`;
  } else {
    topicCell = esc(p.topic);
  }
  let hwCell;
  if (it.writable && !l.hw) {
    const val = pend.hw != null ? pend.hw : p.hw;
    hwCell = `<input class="hw-input" data-act="edit" data-field="hw" data-idx="${it.planIdx}" value="${esc(val)}" placeholder="порожнє">`;
  } else if (l.topic || l.hw) {
    hwCell = recordedHwCell(it);
  } else {
    hwCell = p.hw ? esc(p.hw) : '<span class="dash">—</span>';
  }
  const otherDiffs = (it.diffs || []).filter((x) => x.field !== 'hw');
  const diffNote = otherDiffs.length ? `<div class="note-red">У журналі: ${otherDiffs.map((x) => `${esc(x.label)} «${esc(x.journal)}»`).join(', ')} — перезапис заборонено, змініть вручну на порталі</div>` : '';
  const rebound = it.rebound ? `<div class="note-muted">Перепризначено вручну · у файлі: ${fmt(p.date)}</div>` : '';
  return `<tr class="${sel ? 'sel' : ''}"><td class="cb"><input type="checkbox" data-act="sel" data-idx="${it.planIdx}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}></td>
    <td class="num">${esc(p.number)}</td><td class="topic">${topicCell}<div data-slot="${it.planIdx}">${editNote(it, orig)}</div>${diffNote}${rebound}</td><td class="hw ${it.noHw ? 'miss' : ''}">${hwCell}</td>
    <td class="lesson">${lessonCell(l)}</td><td class="status">${statusBadge(it)}</td><td class="acts">${acts(true)}</td></tr>`;
}

// ДЗ уже записаного уроку: значення з журналу + явна зміна (заповнити порожнє / замінити відмінне від КТП)
function hwDiffersFromPlan(it) {
  return it.kind === 'bound' && !!(it.plan.hw || '').trim() && (it.diffs || []).some((x) => x.field === 'hw');
}
function recordedHwCell(it) {
  const l = it.lesson;
  const sch = esc(l.scheduleId);
  const p = it.kind === 'bound' ? it.plan : null;
  const ktp = p && (p.hw || '').trim();
  const missingKtp = ktp && !(l.hw || '').trim();
  const differs = hwDiffersFromPlan(it);
  let note = '';
  if (differs || missingKtp) {
    note = `<div class="note-hw">${differs ? 'Відрізняється від КТП' : 'У журналі порожньо'} · у КТП: «${esc(ktp)}»
      <button class="btn-soft xs" data-act="hw-edit" data-sch="${sch}" data-preset="ktp">${differs ? 'Замінити на КТП' : 'Записати з КТП'}</button></div>`;
  }
  return `${l.hw ? `<span class="hw-cur">${esc(l.hw)}</span>` : l.topic ? '<span class="hw-empty">ДЗ немає</span>' : '<span class="dash">—</span>'}${note}
    <div><button class="link small" data-act="hw-edit" data-sch="${sch}" title="Записати в журнал інше ДЗ для цього уроку">✎ ${l.hw ? 'змінити ДЗ' : 'додати ДЗ'}</button></div>`;
}

function hwDialog(sch, preset) {
  const it = S.data.recon.items.find((i) => i.lesson && i.kind !== 'excluded' && String(i.lesson.scheduleId) === String(sch));
  if (!it) return;
  const l = it.lesson;
  const j = journalByKey(S.current);
  const ktp = it.kind === 'bound' ? (it.plan.hw || '').trim() : '';
  const val = preset === 'ktp' && ktp ? ktp : l.hw || ktp || '';
  modal(
    `<div class="modal-head"><h2>ДЗ уроку ${fmt(l.date)} · ${esc(j.label)}</h2><p>Зміниться лише домашнє завдання. № за к/п, тема, «ДЗ на», оцінки й відвідуваність лишаються без змін.</p></div>
    <div class="modal-body">
      <div class="kv"><span class="k">Тема</span><span>${esc(l.topic) || '<span class="dash">—</span>'}</span><span class="k">ДЗ зараз</span><span>${esc(l.hw) || '<span class="dash">порожньо</span>'}</span>${
        ktp ? `<span class="k">ДЗ у КТП</span><span>${esc(ktp)} ${ktp !== val ? `<button class="link small" data-act="hw-use-ktp">підставити</button>` : ''}</span>` : ''
      }</div>
      <div class="sect" style="margin-top:12px">Нове ДЗ</div>
      <textarea class="cell-input hw-new" id="hwNew" rows="3" placeholder="порожнє — ДЗ буде видалено">${esc(val)}</textarea>
      <p class="hint">Перед зміною — резервна копія журналу; дію можна скасувати кнопкою «Відкотити останній запис».${it.kind === 'bound' ? ' Нове ДЗ запам’ятається як правка рядка файлу (сам файл не змінюється).' : ''}</p></div>
    <div class="modal-foot"><button class="btn" data-act="close">Скасувати</button><button class="btn primary" id="btnHw" data-act="do-hw" data-sch="${esc(sch)}">Записати ДЗ</button></div>`,
    'sm',
  );
  const ta = $('#hwNew');
  const btn = $('#btnHw');
  const sync = () => {
    const v = ta.value.trim();
    btn.disabled = v === (l.hw || '').trim();
    btn.textContent = v ? 'Записати ДЗ' : 'Видалити ДЗ';
    btn.classList.toggle('danger', !v);
    btn.classList.toggle('primary', !!v);
  };
  ta.addEventListener('input', sync);
  sync();
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

// рядок файлу без ручних правок (для порівняння)
function origRow(it) {
  return (S.data && S.data.plan && S.data.plan.preview[it.planIdx]) || it.plan;
}
function rowsFor(text) {
  return Math.min(4, Math.max(1, Math.ceil(String(text || '').length / 58)));
}
function editNote(it, orig) {
  const p = it.plan;
  const parts = [];
  if ((p.topic || '') !== (orig.topic || '')) parts.push(`тему змінено · у файлі: «${esc(orig.topic)}»`);
  if ((p.hw || '') !== (orig.hw || '')) parts.push(orig.hw ? `ДЗ змінено · у файлі: «${esc(orig.hw)}»` : 'ДЗ додано вручну');
  if (!parts.length) return '';
  const reset = it.writable ? ` · <button class="link" data-act="reset-edit" data-idx="${it.planIdx}">повернути як у файлі</button>` : '';
  return `<div class="note-edit">✎ ${parts.join(' · ')}${reset}</div>`;
}

// ---------- збереження правок теми/ДЗ ----------
const saveTimers = {};
const saving = new Set();
function scheduleSave(idx, field, value, delay = 600) {
  const k = idx + ':' + field;
  clearTimeout(saveTimers[k]);
  saveTimers[k] = setTimeout(() => saveEdit(idx, field, value), delay);
}
async function saveEdit(idx, field, value) {
  const key = S.current;
  const k = idx + ':' + field;
  clearTimeout(saveTimers[k]);
  const p = api.setEdit({ journalKey: key, planIdx: idx, field, value });
  saving.add(p);
  let res;
  try {
    res = await p;
  } finally {
    saving.delete(p);
  }
  if (key !== S.current || !res || !res.recon) return;
  applyView(res);
  const pend = S.pending[idx];
  if (pend && pend[field] === value) {
    delete pend[field];
    if (!Object.keys(pend).length) delete S.pending[idx];
  }
  const slot = document.querySelector(`[data-slot="${idx}"]`);
  const it = S.data.recon.items.find((i) => i.planIdx === idx && i.kind === 'bound');
  if (slot && it) slot.innerHTML = editNote(it, origRow(it));
}
async function flushEdits() {
  for (const [idx, pend] of Object.entries(S.pending)) for (const [field, value] of Object.entries(pend)) await saveEdit(Number(idx), field, value);
  await Promise.all([...saving]);
}
function syncSelectionUi(idx) {
  const cb = document.querySelector(`input[data-act="sel"][data-idx="${idx}"]`);
  if (cb) {
    cb.checked = S.selected.has(idx);
    const tr = cb.closest('tr');
    if (tr) tr.classList.toggle('sel', S.selected.has(idx));
  }
  const c = $('#selCount');
  if (c) c.textContent = S.selected.size;
  const w = $('#btnWrite');
  if (w) {
    w.disabled = !S.selected.size;
    w.textContent = `Записати вибрані (${S.selected.size})`;
  }
  const n = $('#btnSelNone');
  if (n) n.disabled = !S.selected.size;
}

function noLessonHtml(list) {
  if (!list.length) return '';
  const nums = list.map((x) => x.plan.number).filter(Boolean);
  const range = nums.length ? (nums[0] === nums[nums.length - 1] ? nums[0] : `${nums[0]}–${nums[nums.length - 1]}`) : '';
  const next = list.filter((x) => x.reason === 'next-semester').length;
  const head = `<tr class="group"><td></td><td class="num">${esc(range)}</td><td colspan="3">${list.length} ${plural(list.length, 'рядок', 'рядки', 'рядків')} файлу без уроку в журналі${next ? ` (з них ${next} — наступний семестр)` : ''} · <button class="link" data-act="toggle-nolesson">${S.showNoLesson ? 'сховати' : 'показати'}</button></td><td><span class="badge gray">Немає уроку в журналі</span></td><td></td></tr>`;
  if (!S.showNoLesson) return head;
  const reasonText = { 'next-semester': 'Семестр у журналі ще не відкрито', 'prev-semester': 'Минулий семестр', 'no-lesson': 'Немає уроку на цю дату' };
  return (
    head +
    list
      .map(
        (x) => `<tr class="nolesson"><td></td><td class="num">${esc(x.plan.number)}</td><td class="topic">${esc(x.plan.topic)}</td><td class="hw">${x.plan.hw ? esc(x.plan.hw) : '<span class="dash">—</span>'}</td>
      <td class="lesson"><span class="date">${fmt(x.plan.date)}</span><span class="wd">${wd(x.plan.date)}</span><div class="ltype">у файлі</div></td><td class="status"><span class="badge gray">${reasonText[x.reason]}</span></td>
      <td class="acts"></td></tr>`,
      )
      .join('')
  );
}

function removeActionbar() {
  const b = $('.actionbar');
  if (b) b.remove();
}
function renderActionbar(st) {
  let b = $('.actionbar');
  if (!b) {
    b = document.createElement('footer');
    b.className = 'actionbar';
    document.body.appendChild(b);
  }
  b.innerHTML = `<button class="btn" data-act="sel-debt">Позначити весь борг</button>
    <span class="grow"></span>
    <span class="sum">Записано <b>${st.recorded}</b> з ${st.totalLessons} ${plural(st.totalLessons, 'уроку', 'уроків', 'уроків')} семестру</span>
    <button class="btn primary" id="btnWrite" data-act="write" ${S.selected.size ? '' : 'disabled'}>Записати вибрані (${S.selected.size})</button>`;
}

// ---------- дії головного екрана ----------
async function loadJournal(key) {
  S.current = key;
  S.data = null;
  S.selected.clear();
  S.pending = {};
  S.loading = true;
  render();
  const res = await api.loadJournal(key);
  S.loading = false;
  if (res && res.loggedIn === false) {
    S.app.loggedIn = false;
    toast('Сесія nz.ua закінчилася — увійдіть у вікні браузера');
  } else if (res && res.connError) {
    if (res.state) S.app = res.state;
  } else if (res && res.error) {
    toast('Помилка читання журналу: ' + res.error, 7000);
    if (res.state) S.app = res.state;
  } else if (res) {
    S.data = res;
  }
  render();
}

function applyView(view) {
  if (!view) return;
  S.data = { ...view, journal: view.journal };
  const valid = new Set(view.recon.items.filter((i) => i.kind === 'bound' && i.writable).map((i) => i.planIdx));
  [...S.selected].forEach((i) => !valid.has(i) && S.selected.delete(i));
}

function selectWhere(pred) {
  S.data.recon.items.filter((i) => i.kind === 'bound' && i.writable && pred(i)).forEach((i) => S.selected.add(i.planIdx));
  render();
}

function selectedItems() {
  return S.data.recon.items
    .filter((i) => i.kind === 'bound' && S.selected.has(i.planIdx))
    .map((i) => {
      const pend = S.pending[i.planIdx] || {};
      const orig = origRow(i);
      const topic = (pend.topic != null ? pend.topic : i.plan.topic || '').trim();
      const hw = (pend.hw != null ? pend.hw : i.plan.hw || '').trim();
      return {
        planIdx: i.planIdx,
        scheduleId: i.lesson.scheduleId,
        date: i.lesson.date,
        typeName: i.lesson.typeName,
        debt: i.debt,
        number: i.plan.number,
        topic,
        hw,
        edited: topic !== (orig.topic || '').trim() || hw !== (orig.hw || '').trim(),
        cur: { number: i.lesson.number, topic: i.lesson.topic, hw: i.lesson.hw },
      };
    });
}

// ---------- модальні вікна ----------
function modal(html, cls = '') {
  $('#modalRoot').innerHTML = `<div class="overlay" data-act="overlay"><div class="modal ${cls}" role="dialog"><button class="modal-x" data-act="close" title="Закрити" aria-label="Закрити"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>${html}</div></div>`;
}
// під час запису вікно закривати не можна
function lockModal(locked) {
  const x = $('.modal-x');
  if (x) x.hidden = locked;
}
function closeModal() {
  $('#modalRoot').innerHTML = '';
}

function confirmWrite() {
  const items = selectedItems();
  const j = journalByKey(S.current);
  const n = items.length;
  const line = (label, from, to, sameText) =>
    `<div class="wrow"><span class="muted">${label}</span><span class="from">${from ? esc(from) : 'порожньо'}</span><span class="arrow">→</span>${
      to ? `<span class="to">${esc(to)}</span>` : `<span class="to same">${sameText}</span>`
    }</div>`;
  const cards = items
    .map((it) => {
      const num = it.cur.number ? null : it.number;
      const top = it.cur.topic ? null : it.topic;
      const hw = it.cur.hw ? null : it.hw;
      return `<div class="wcard"><div class="wcard-head"><span class="date"><b>${fmt(it.date)}</b></span><span class="muted">${esc(it.typeName)}</span><span class="grow"></span>${it.edited ? '<span class="chip gray">✎ змінено вручну</span>' : ''}${it.debt ? '<span class="chip debt">борг</span>' : ''}</div>
      ${line('№ за к/п', it.cur.number, num, it.cur.number ? 'без змін' : 'залишається порожнім')}
      ${line('Тема', it.cur.topic, top, it.cur.topic ? 'без змін' : 'залишається порожньою')}
      ${line('ДЗ', it.cur.hw, hw, it.cur.hw ? 'без змін' : 'залишається порожнім')}
      <div class="wrow"><span class="muted">ДЗ на</span><span class="from">—</span><span class="arrow">→</span><span class="to same" style="font-style:normal;color:#374151">цей самий урок (${fmt(it.date)})</span></div></div>`;
    })
    .join('');
  modal(
    `<div class="modal-head"><h2>Записати ${n} ${plural(n, 'урок', 'уроки', 'уроків')} в журнал ${esc(j.label)}?</h2><p>Нижче — що саме зміниться. Інструмент пише лише в порожні поля; наявні значення не змінюються.</p></div>
    <div class="modal-body" id="wbody">${cards}</div>
    <div class="modal-note"><div class="line">${ICON.shield} Перед записом буде збережено резервну копію журналу (експорт тем nz.ua) у папку <span class="mono">backup/</span></div>
    <div style="margin-top:4px">Один урок — один запит, пауза між запитами. Помилка одного уроку не зупиняє інші. Після запису — автоматична повторна звірка.</div></div>
    <div class="modal-foot"><button class="btn" data-act="close">Скасувати</button><button class="btn primary" data-act="do-write">Записати ${n} ${plural(n, 'урок', 'уроки', 'уроків')}</button></div>`,
  );
}

async function doWrite(items) {
  const n = items.length;
  $('#wbody').innerHTML = `<div class="sect">Запис у журнал</div><div class="progress"><div class="b" id="wprog" style="width:0%"></div></div><div class="muted" id="wprogt">Резервна копія і підготовка…</div>`;
  $('.modal-foot').innerHTML = '<span class="muted">Не закривайте вікно до завершення</span>';
  lockModal(true);
  const res = await api.write({ journalKey: S.current, items });
  if (res.error) {
    if (res.state) S.app = res.state;
    $('#wbody').innerHTML = `<div class="rline err"><div class="top">${ICON.errc}<span class="grow"><b>Нічого не записано</b></span></div><div class="msg">${esc(res.error)}</div></div>`;
    $('.modal-foot').remove();
    lockModal(false);
    renderTop();
    return;
  }
  S.app = res.state;
  applyView(res.view);
  items.forEach((i) => {
    const r = res.report.results.find((x) => x.planIdx === i.planIdx);
    if (r && r.ok) {
      S.selected.delete(i.planIdx);
      delete S.pending[i.planIdx];
    }
  });
  render();
  showReport(res.report);
}

function reportText(rep) {
  const lines = [`Звіт запису · ${rep.journalLabel} · ${new Date().toLocaleString('uk-UA')}`, `Записано: ${rep.written}, помилок: ${rep.errors}, без змін: ${rep.skipped}, розбіжностей: ${rep.mismatches}, зникло наявних значень: ${rep.vanished}`, ''];
  rep.results.forEach((r) => lines.push(`${fmt(r.date)}  №${r.number || '—'}  ${r.topic}  —  ${r.ok ? (r.skipped ? 'без змін' : r.verified ? 'записано, звірено' : 'записано, НЕ звірено') : 'ПОМИЛКА: ' + r.message}`));
  if (rep.backup) lines.push('', 'Резервна копія: ' + rep.backup);
  return lines.join('\n');
}

function showReport(rep) {
  S.lastReport = rep;
  const total = rep.results.length || 1;
  const isClear = rep.kind === 'clear';
  const isHw = rep.kind === 'hw';
  // попап лише інформаційний: подробиці показуємо тільки коли щось пішло не так
  const failed = rep.results.map((r, i) => [r, i]).filter(([r]) => !r.ok);
  const failedLines = failed
    .map(
      ([r, i]) => `<div class="rline err"><div class="top">${ICON.errc}<span class="date">${fmtShort(r.date)}</span><span class="grow">${isClear ? 'Очищення' : isHw ? 'Зміна ДЗ' : `№${esc(r.number || '—')} · ${esc(r.topic)}`}</span>${
        r.blocked || isClear || isHw || r.notRun ? '' : `<button class="btn sm" data-act="retry" data-i="${i}">Повторити</button>`
      }</div><div class="msg">${esc(r.message)}</div></div>`,
    )
    .join('');
  const warnReread = rep.rereadError
    ? `<div class="infobox"><b>Повторну звірку не виконано</b> (${esc(rep.rereadError)}). Перевірте журнал після відновлення зв’язку.</div>`
    : rep.mismatches || rep.vanished
      ? `<div class="infobox"><b style="color:#b91c1c">Увага:</b> ${rep.mismatches} розбіжностей, ${rep.vanished} зниклих значень в інших уроках — перевірте журнал (резервна копія — в «Історії записів»).</div>`
      : '';
  const problems = (failedLines ? `<div class="sect">Не вдалося</div>${failedLines}` : '') + warnReread;
  const okW = Math.round(((rep.written + rep.skipped) / total) * 100);
  const connNote = rep.connLost
    ? `<div class="connbar" style="margin:0 0 12px"><span class="ic">!</span><div class="grow"><b>З’єднання з nz.ua втрачено.</b> ${rep.notRun ? `${rep.notRun} ${plural(rep.notRun, 'урок не виконано', 'уроки не виконано', 'уроків не виконано')} — їх не змінено. ` : ''}Коли зв’язок відновиться, натисніть «Оновити» й запишіть решту.</div></div>`
    : '';
  modal(
    `<div class="modal-head"><h2>${isClear ? 'Очищення завершено' : isHw ? 'Зміну ДЗ завершено' : 'Запис завершено'} · ${esc(rep.journalLabel)}</h2>
      <div class="progress"><div class="g" style="width:${okW}%"></div><div class="r" style="width:${100 - okW}%"></div></div>
      <div class="counts"><span><b class="g">${rep.written}</b> ${isClear ? 'очищено' : isHw ? 'змінено' : 'записано'}</span><span><b class="r">${rep.errors}</b> ${plural(rep.errors, 'помилка', 'помилки', 'помилок')}</span><span><b>${rep.mismatches}</b> розбіжностей</span><span><b>${rep.vanished}</b> зникло наявних значень</span></div></div>
    ${connNote || problems ? `<div class="modal-body">${connNote}${problems}</div>` : ''}
    <div class="modal-foot" ${connNote || problems ? '' : 'style="border-top:none"'}><button class="btn primary" data-act="close" style="min-width:120px;justify-content:center">Ок</button></div>`,
    'md',
  );
}

function confirmClear(sch) {
  const it = S.data.recon.items.find((i) => i.lesson && String(i.lesson.scheduleId) === String(sch));
  const l = it.lesson;
  const j = journalByKey(S.current);
  modal(
    `<div class="modal-head"><h2>Очистити тему уроку ${fmt(l.date)}?</h2><p>З журналу ${esc(j.label)} буде видалено такі значення. «ДЗ на» лишається без змін.</p></div>
    <div class="modal-body"><div class="kv"><span class="k">№ за к/п</span><span>${esc(l.number) || '<span class="dash">—</span>'}</span><span class="k">Тема</span><span>${esc(l.topic) || '<span class="dash">—</span>'}</span><span class="k">ДЗ</span><span>${esc(l.hw) || '<span class="dash">—</span>'}</span></div>
    <p class="hint">Попередні значення збережуться локально — дію можна скасувати кнопкою «Відкотити останній запис». Оцінки й відвідуваність не зачіпаються.</p></div>
    <div class="modal-foot"><button class="btn" data-act="close">Скасувати</button><button class="btn danger" data-act="do-clear" data-sch="${esc(sch)}">Очистити тему</button></div>`,
    'sm',
  );
}

function rebindDialog(planIdx, sch) {
  const d = S.data;
  const plan = d.plan;
  if (planIdx != null) {
    const p = plan.preview[planIdx];
    const lessons = d.journal.rows.filter((r) => r.date && r.scheduleId);
    const current = d.recon.items.find((i) => i.planIdx === planIdx);
    const curSch = current && current.lesson ? String(current.lesson.scheduleId) : '';
    const opts = lessons
      .map(
        (r) =>
          `<label><input type="radio" name="rb" value="${esc(r.scheduleId)}" ${String(r.scheduleId) === curSch ? 'checked' : ''}><span><span class="date">${fmt(r.date)}</span> <span class="wd">${wd(r.date)}</span> · ${esc(
            r.typeLabel || 'Поточна',
          )}<br><span class="muted">${r.topic ? esc(r.topic) : 'порожньо'}</span></span></label>`,
      )
      .join('');
    modal(
      `<div class="modal-head"><h2>Прив’язка рядка №${esc(p.number)} до уроку</h2><p>${esc(p.topic)} · у файлі: ${fmt(p.date)}. Файл не змінюється — прив’язка зберігається локально.</p></div>
      <div class="modal-body"><div class="radiolist"><label><input type="radio" name="rb" value="" ${!S.data.recon.items.find((i) => i.planIdx === planIdx && i.rebound) ? 'checked' : ''}><span><b>Автоматично — за датою з файлу</b></span></label>${opts}</div></div>
      <div class="modal-foot"><button class="btn" data-act="close">Скасувати</button><button class="btn primary" data-act="do-rebind" data-idx="${planIdx}">Зберегти прив’язку</button></div>`,
      'md',
    );
  } else {
    if (!plan) return toast('Спочатку призначте файл планування');
    const free = d.recon.noLesson.filter((x) => x.reason === 'no-lesson' || x.reason === 'prev-semester' || x.reason === 'next-semester');
    const opts = (free.length ? free : [])
      .map((x) => `<label><input type="radio" name="rb" value="${x.planIdx}"><span>№${esc(x.plan.number)} · <span class="date">${fmt(x.plan.date)}</span><br><span class="muted">${esc(x.plan.topic)}</span></span></label>`)
      .join('');
    modal(
      `<div class="modal-head"><h2>Прив’язати рядок файлу до цього уроку</h2><p>Показано рядки файлу, для яких немає уроку в журналі.</p></div>
      <div class="modal-body">${opts ? `<div class="radiolist">${opts}</div>` : '<p class="hint">Вільних рядків немає.</p>'}</div>
      <div class="modal-foot"><button class="btn" data-act="close">Скасувати</button>${opts ? `<button class="btn primary" data-act="do-rebind-lesson" data-sch="${esc(sch)}">Прив’язати</button>` : ''}</div>`,
      'md',
    );
  }
}

function historyDialog() {
  const h = S.app.history;
  const kind = { write: 'Запис', clear: 'Очищення', hw: 'Зміна ДЗ' };
  const list = h.length
    ? h
        .map(
          (b) => `<div class="hist"><span class="mono small">${new Date(b.at).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' })}</span><span class="grow"><b>${esc(kind[b.kind] || b.kind)}</b> · ${esc(b.journalLabel)} · ${b.count} ${plural(b.count, 'урок', 'уроки', 'уроків')}${
            b.undone ? ' · <span class="muted">відкочено</span>' : ''
          }</span>${b.undone ? '' : `<button class="btn sm" data-act="undo-report" data-id="${esc(b.id)}">Відкотити</button>`}</div>`,
        )
        .join('')
    : '<p class="hint">Записів ще не було.</p>';
  modal(
    `<div class="modal-head"><h2>Історія записів</h2><p>Попередні значення кожного уроку зберігаються локально; відкат повертає їх, якщо урок відтоді не змінювали вручну.</p></div>
    <div class="modal-body">${list}</div>
    <div class="modal-foot"><button class="btn ghost" data-act="open-backup">Папка резервних копій</button></div>`,
    'md',
  );
}

function typesDialog() {
  const ex = new Set(S.app.settings.excludedTypes);
  const list = S.app.allTypes.map((t) => `<label><input type="checkbox" name="tp" value="${esc(t)}" ${ex.has(t) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('');
  modal(
    `<div class="modal-head"><h2>Виключені типи уроків</h2><p>Позначені типи не беруть участі у звірці й записі (підсумкові стовпчики).</p></div>
    <div class="modal-body"><div class="radiolist">${list}</div></div>
    <div class="modal-foot"><button class="btn" data-act="close">Скасувати</button><button class="btn primary" data-act="save-types">Зберегти</button></div>`,
    'sm',
  );
}

async function undo(id) {
  const target = id ? S.app.history.find((h) => h.id === id) : S.app.history.find((h) => !h.undone);
  if (!target) return;
  modal(
    `<div class="modal-head"><h2>Відкотити запис?</h2><p>${esc(target.journalLabel)} · ${target.count} ${plural(target.count, 'урок', 'уроки', 'уроків')} · ${new Date(target.at).toLocaleString('uk-UA')}</p></div>
    <div class="modal-body"><p class="hint">У цих уроках будуть відновлені значення, що були до запису. Уроки, змінені відтоді вручну, буде пропущено.</p></div>
    <div class="modal-foot"><button class="btn" data-act="close">Скасувати</button><button class="btn primary" data-act="do-undo" data-id="${esc(target.id)}">Відкотити</button></div>`,
    'sm',
  );
}

// ---------- файли планування ----------
function renderPlans(v) {
  removeActionbar();
  const plans = S.app.plans;
  if (!S.planSel || !plans.find((p) => p.id === S.planSel)) S.planSel = plans.length ? plans[plans.length - 1].id : null;
  const sel = plans.find((p) => p.id === S.planSel);
  if (sel && !S.planChips) S.planChips = new Set(Object.entries(S.app.assignments).filter(([, id]) => id === sel.id).map(([k]) => k));
  const assignedLabels = (p) => {
    const ks = Object.entries(S.app.assignments).filter(([, id]) => id === p.id).map(([k]) => k);
    const ls = ks.map((k) => journalByKey(k)).filter(Boolean).map((j) => j.label);
    return ls.length ? ls.join(', ') : 'не призначено';
  };
  const cards = plans
    .slice()
    .reverse()
    .map(
      (p) => `<div class="card plan-card ${p.id === S.planSel ? 'active' : ''}" data-act="sel-plan" data-id="${esc(p.id)}"><button class="x" title="Видалити зі списку" data-act="rm-plan" data-id="${esc(p.id)}">×</button>
      <div class="pn">${esc(p.fileName)}</div><div class="pm">${p.rowCount} ${plural(p.rowCount, 'рядок', 'рядки', 'рядків')} · ${fmtShort(p.dateFrom)}${p.dateFrom && p.dateFrom.slice(0, 4) !== (p.dateTo || '').slice(0, 4) ? '.' + p.dateFrom.slice(0, 4) : ''}–${fmt(p.dateTo)} · завантажено ${fmt(p.loadedAt.slice(0, 10))}</div>
      <div class="pm">Журнали: ${esc(assignedLabels(p))}</div></div>`,
    )
    .join('');

  let right = `<div class="card panel"><p class="hint" style="margin:0">Завантажте Excel-файл планування класу — той самий формат, що дає «Експорт у excel» у блоці «Теми уроків та домашні завдання» на nz.ua: колонки <b>№, Дата, Зміст, Домашнє завдання, Заміна</b>. Один файл на клас застосовується до всіх його підгруп.</p></div>`;
  if (sel) {
    const rows = sel.preview;
    const shown = S.previewAll ? rows : rows.slice(0, 8);
    const prev = shown.map((r) => `<tr><td class="mono">${esc(r.number)}</td><td class="mono">${fmt(r.date)}</td><td>${esc(r.topic)}</td><td>${r.hw ? esc(r.hw) : '<span class="dash">—</span>'}</td></tr>`).join('');
    const warn = sel.warnings.length ? `<ul class="warnlist">${sel.warnings.slice(0, 6).map((w) => `<li>${esc(w)}</li>`).join('')}${sel.warnings.length > 6 ? `<li>… ще ${sel.warnings.length - 6}</li>` : ''}</ul>` : '';
    const chips = S.app.journals
      .map((j) => `<button class="jchip ${S.planChips.has(j.key) ? 'on' : ''}" data-act="chip" data-key="${esc(j.key)}">${esc(j.label)}</button>`)
      .join('');
    right = `<div class="card panel"><h2>Застосувати до журналів</h2>
      <p class="hint" style="margin:6px 0 0">За замовчуванням — за класом у назві файлу; один файл на клас застосовується до всіх підгруп (уроки підгруп в один день). Можна змінити будь-коли.</p>
      <div class="chips">${chips}</div>
      <div class="hint">Виключені типи: ${esc(S.app.settings.excludedTypes.join(', '))} · <button class="link" data-act="types">налаштувати</button></div>
      <div class="panel-foot"><button class="btn" data-act="go-main">Скасувати</button><button class="btn primary" data-act="save-assign">Зберегти й звірити</button></div></div>
      <div class="card panel"><div class="panel-head"><h2>Розпізнавання: ${esc(sel.fileName)}</h2>${
      sel.headerFound ? '<span class="okbadge">Формат nz.ua перевірено</span>' : '<span class="warnbadge">Завантажено старою версією без перевірки формату</span>'
    }</div>
      <div class="factbar"><span><b>${sel.rowCount}</b> ${plural(sel.rowCount, 'рядок', 'рядки', 'рядків')}</span><span>Дати: <b>${fmt(sel.dateFrom)} – ${fmt(sel.dateTo)}</b></span><span>З ДЗ: <b>${sel.withHw}</b></span><span>Клас у назві файлу: <b>${esc(sel.classKey || 'не визначено')}</b></span>${sel.subject ? `<span>Предмет: <b>${esc(sel.subject)}</b></span>` : ''}<span>Колонка «Заміна» ігнорується</span></div>
      ${warn}
      <table class="preview"><thead><tr><th style="width:60px">№</th><th style="width:110px">Дата</th><th>Тема</th><th style="width:28%">ДЗ</th></tr></thead><tbody>${prev}
      ${rows.length > 8 ? `<tr><td colspan="4" class="muted">${S.previewAll ? '' : `… ще ${rows.length - 8} · `}<button class="link" data-act="preview-all">${S.previewAll ? 'згорнути' : 'показати всі'}</button></td></tr>` : ''}</tbody></table></div>`;
  }

  v.innerHTML = `<div class="subhead"><button class="back" data-act="go-main">${ICON.back} Назад</button><h1>Файли планування</h1><span class="muted">Зберігаються локально на цьому комп’ютері</span></div>
    <div class="plans-grid"><div><div class="dropzone" id="dropzone">${ICON.upload}<h3>Перетягніть файл планування сюди</h3><p>Лише «Експорт у excel» із блоку «Теми уроків та домашні завдання» nz.ua (.xls / .xlsx) · один файл на клас</p><button class="btn primary" data-act="pick-plan">Вибрати файл…</button></div>${cards}</div><div>${right}</div></div>`;
  wireDrop();
}

function wireDrop() {
  const dz = $('#dropzone');
  if (!dz) return;
  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('over');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', () => dz.classList.remove('over')); // сам імпорт — у загальному обробнику drop
}

// Після завантаження файлу: призначити журналам → перейти на звірку → прочитати журнал.
function afterImport(res) {
  if (!res || res.error) return toast('Не вдалося прочитати файл: ' + (res && res.error), 6000);
  if (!res.ok) return; // скасовано
  S.app = res.state;
  const rejected = res.rejected || [];
  if (!res.imported || !res.imported.length) {
    render();
    if (rejected.length) rejectDialog(rejected);
    else toast('Файлів не вибрано');
    return;
  }
  if (rejected.length) setTimeout(() => rejectDialog(rejected), 50);
  const keys = [...new Set(res.assigned.flatMap((a) => a.keys))];
  if (keys.length && S.app.loggedIn) {
    const where = [...new Set(res.assigned.flatMap((a) => a.labels))].join(', ');
    toast(`Файл завантажено й застосовано: ${where}. Звіряю з журналом…`, 5000);
    S.view = 'main';
    window.scrollTo(0, 0);
    loadJournal(keys.includes(S.current) ? S.current : keys[0]);
    return;
  }
  // клас не визначено і немає поточного журналу — вибір журналів вручну
  S.view = 'plans';
  S.planSel = res.imported[res.imported.length - 1];
  S.planChips = null;
  S.previewAll = false;
  toast(S.app.loggedIn ? 'Не вдалося визначити клас із назви файлу — позначте журнали й натисніть «Зберегти й звірити»' : 'Файл завантажено. Увійдіть на nz.ua, щоб звірити його з журналом', 7000);
  render();
}

// Файл не відповідає формату експорту nz.ua — показуємо, що саме не так.
function rejectDialog(rejected) {
  const blocks = rejected
    .map(
      (r) => `<div class="rej"><div class="rej-head">${ICON.errc}<b>${esc(r.fileName)}</b></div>
      <ul>${r.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>`,
    )
    .join('');
  modal(
    `<div class="modal-head"><h2>${rejected.length === 1 ? 'Файл не прийнято' : `Не прийнято файлів: ${rejected.length}`}</h2><p>Приймається лише файл «Експорт у excel» із блоку «Теми уроків та домашні завдання» журналу nz.ua (можна редагувати в Excel, не змінюючи структуру).</p></div>
    <div class="modal-body">${blocks}
      <div class="sect" style="margin-top:14px">Очікувана структура</div>
      <table class="preview fmt"><thead><tr><th></th><th>A</th><th>B</th><th>C</th><th>D</th><th>E</th></tr></thead>
      <tbody><tr><td class="muted">1</td><td><b>№</b></td><td><b>Дата</b></td><td><b>Зміст</b></td><td><b>Домашнє завдання</b></td><td><b>Заміна</b></td></tr>
      <tr><td class="muted">2</td><td>1</td><td>01.09.2026</td><td>Тема уроку</td><td>§ 1, впр. 2</td><td></td></tr>
      <tr><td class="muted">3</td><td>2</td><td>04.09.2026</td><td>…</td><td></td><td></td></tr></tbody></table>
      <p class="hint">Один аркуш; заголовки — у першому рядку; дата — дд.мм.рррр; № — ціле число; ДЗ і «Заміна» можуть бути порожні.</p></div>
`,
    'md',
  );
}

async function importDropped(files) {
  const paths = [...files].map((f) => api.pathForFile(f)).filter(Boolean);
  if (!paths.length) return toast('Перетягніть Excel-файл (.xls або .xlsx)');
  toast('Читаю файл…');
  afterImport(await api.importPlans({ paths, contextKey: S.current }));
}

// ---------- обробка подій ----------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) {
    if (S.jselOpen) {
      S.jselOpen = false;
      render();
    }
    return;
  }
  const act = el.dataset.act;
  if (act !== 'toggle-jsel' && act !== 'pick-journal' && S.jselOpen) S.jselOpen = false;
  switch (act) {
    case 'overlay':
      if (e.target === el && !($('.modal-x') || {}).hidden) closeModal();
      break;
    case 'close':
      closeModal();
      break;
    case 'show-nz':
      await api.showNz();
      break;
    case 'check-nz': {
      el.disabled = true;
      const r = await api.checkNz();
      S.app = r.state || r;
      if (S.app.conn && !S.app.conn.ok) toast('З’єднання з nz.ua ще немає', 4000);
      render();
      if (S.app.loggedIn && S.app.journals.length) refreshAllClasses();
      break;
    }
    case 'go-plans':
      S.view = 'plans';
      S.planSel = el.dataset.plan || S.planSel;
      S.planChips = null;
      S.previewAll = false;
      render();
      break;
    case 'go-main':
      S.view = S.current ? 'main' : 'home';
      render();
      break;
    case 'go-home':
      S.view = 'home';
      S.jselOpen = false;
      closeModal();
      render();
      window.scrollTo(0, 0);
      break;
    case 'open-journal':
      openJournal(el.dataset.key);
      break;
    case 'history':
      historyDialog();
      break;
    case 'toggle-jsel':
      S.jselOpen = !S.jselOpen;
      render();
      break;
    case 'pick-journal':
      openJournal(el.dataset.key);
      break;
    case 'reload':
      refreshAllClasses();
      break;
    case 'filter':
      S.filter = el.dataset.f;
      render();
      break;
    case 'toggle-nolesson':
      S.showNoLesson = !S.showNoLesson;
      render();
      break;
    case 'sel': {
      const i = Number(el.dataset.idx);
      if (el.checked) S.selected.add(i);
      else S.selected.delete(i);
      render();
      break;
    }
    case 'sel-debt':
      selectWhere((i) => i.debt);
      break;
    case 'sel-all':
      selectWhere(() => true);
      break;
    case 'sel-none':
      S.selected.clear();
      render();
      break;
    case 'write':
      if (S.selected.size) confirmWrite();
      break;
    case 'do-write': {
      el.disabled = true;
      const items = selectedItems();
      await flushEdits(); // правки мають бути збережені до запису, інакше звірка покаже «Відрізняється»
      doWrite(items);
      break;
    }
    case 'reset-edit': {
      const idx = Number(el.dataset.idx);
      delete S.pending[idx];
      const res = await api.resetEdit({ journalKey: S.current, planIdx: idx });
      applyView(res);
      render();
      break;
    }
    case 'retry': {
      const r = S.lastReport.results[Number(el.dataset.i)];
      el.disabled = true;
      el.textContent = 'Повторюю…';
      const res = await api.write({ journalKey: S.lastReport.journalKey, items: [{ planIdx: r.planIdx, scheduleId: r.scheduleId, date: r.date, number: r.number, topic: r.topic, hw: r.hw }] });
      if (res.error) return toast('Помилка: ' + res.error);
      S.app = res.state;
      if (S.lastReport.journalKey === S.current) applyView(res.view);
      const nr = res.report.results[0];
      const rep = S.lastReport;
      rep.results[Number(el.dataset.i)] = { ...r, ...nr };
      rep.written = rep.results.filter((x) => x.ok && !x.skipped).length;
      rep.errors = rep.results.filter((x) => !x.ok).length;
      rep.rereadAt = res.report.rereadAt;
      if (nr.ok) S.selected.delete(r.planIdx);
      render();
      showReport(rep);
      break;
    }
    case 'save-report':
      if (S.lastReport) {
        const r = await api.saveReport(reportText(S.lastReport));
        if (r.ok) toast('Звіт збережено');
      }
      break;
    case 'open-backup':
      api.openFolder('backup');
      break;
    case 'undo':
      undo();
      break;
    case 'undo-report':
      undo(el.dataset.id);
      break;
    case 'do-undo': {
      el.disabled = true;
      el.textContent = 'Відкочую…';
      const res = await api.undo(el.dataset.id);
      closeModal();
      if (res.error || !res.res.ok) return toast('Відкат не виконано: ' + (res.error || res.res.message), 6000);
      S.app = res.state;
      if (res.res.journalKey === S.current) applyView(res.view);
      render();
      toast(`Відкат: відновлено ${res.res.restored}${res.res.failed ? `, пропущено ${res.res.failed}` : ''}`, 5000);
      break;
    }
    case 'clear':
      confirmClear(el.dataset.sch);
      break;
    case 'hw-edit':
      await flushEdits();
      hwDialog(el.dataset.sch, el.dataset.preset);
      break;
    case 'hw-use-ktp': {
      const sch = $('#btnHw').dataset.sch;
      const it = S.data.recon.items.find((i) => i.kind === 'bound' && String(i.lesson.scheduleId) === String(sch));
      const ta = $('#hwNew');
      ta.value = it.plan.hw || '';
      ta.dispatchEvent(new Event('input'));
      el.remove();
      break;
    }
    case 'do-hw': {
      const sch = el.dataset.sch;
      const it = S.data.recon.items.find((i) => i.lesson && i.kind !== 'excluded' && String(i.lesson.scheduleId) === String(sch));
      const hw = $('#hwNew').value.trim();
      el.disabled = true;
      el.textContent = 'Записую…';
      const res = await api.setLessonHw({
        journalKey: S.current,
        item: { planIdx: it.kind === 'bound' ? it.planIdx : null, scheduleId: sch, date: it.lesson.date, number: it.lesson.number, topic: it.lesson.topic, hw, curHw: it.lesson.hw || '' },
      });
      if (res.error) {
        closeModal();
        return toast('Помилка: ' + res.error, 6000);
      }
      S.app = res.state;
      if (it.kind === 'bound') delete S.pending[it.planIdx];
      applyView(res.view);
      render();
      showReport(res.report);
      break;
    }
    case 'do-clear': {
      const sch = el.dataset.sch;
      const it = S.data.recon.items.find((i) => i.lesson && String(i.lesson.scheduleId) === String(sch));
      el.disabled = true;
      el.textContent = 'Очищаю…';
      const res = await api.clearLesson({ journalKey: S.current, item: { scheduleId: sch, date: it.lesson.date, number: it.lesson.number, topic: it.lesson.topic } });
      if (res.error) {
        closeModal();
        return toast('Помилка: ' + res.error, 6000);
      }
      S.app = res.state;
      applyView(res.view);
      render();
      showReport(res.report);
      break;
    }
    case 'rebind':
      rebindDialog(el.dataset.idx != null ? Number(el.dataset.idx) : null, el.dataset.sch);
      break;
    case 'do-rebind': {
      const v = (document.querySelector('input[name=rb]:checked') || {}).value;
      const res = await api.rebind({ journalKey: S.current, planIdx: Number(el.dataset.idx), scheduleId: v ? v : null });
      closeModal();
      applyView(res);
      render();
      break;
    }
    case 'do-rebind-lesson': {
      const v = (document.querySelector('input[name=rb]:checked') || {}).value;
      if (v == null) return toast('Виберіть рядок файлу');
      const res = await api.rebind({ journalKey: S.current, planIdx: Number(v), scheduleId: el.dataset.sch });
      closeModal();
      applyView(res);
      render();
      break;
    }
    case 'types':
      typesDialog();
      break;
    case 'save-types': {
      const ex = [...document.querySelectorAll('input[name=tp]:checked')].map((x) => x.value);
      S.app = await api.setSettings({ excludedTypes: ex });
      closeModal();
      if (S.current && S.view === 'main') {
        const v = await api.reconcile(S.current);
        if (v) applyView(v);
      }
      render();
      break;
    }
    case 'pick-plan':
      afterImport(await api.pickPlans({ contextKey: S.current }));
      break;
    case 'about':
      aboutDialog();
      break;
    case 'account':
      accountDialog();
      break;
    case 'update':
      updateDialog();
      break;
    case 'install-update':
      await api.installUpdate();
      break;
    case 'check-update': {
      el.disabled = true;
      el.textContent = 'Перевіряю…';
      const r = await api.checkUpdate();
      el.disabled = false;
      el.textContent = 'Перевірити оновлення';
      if (r.error) toast('Не вдалося перевірити: ' + r.error, 5000);
      else if (!r.ok) toast(r.message, 5000);
      else if (r.update) {
        S.app.update = r.update;
        renderTop();
        updateDialog();
      } else toast(`У вас найновіша версія (${r.current})`);
      break;
    }
    case 'set-semester':
      setSemester(el.dataset.id);
      break;
    case 'logout': {
      el.disabled = true;
      el.textContent = 'Виходжу…';
      const res = await api.logout();
      closeModal();
      S.app = res.state || res;
      S.current = null;
      S.data = null;
      S.selected.clear();
      S.pending = {};
      render();
      toast('Ви вийшли з nz.ua. Увійдіть у вікні, що відкрилося (можна іншим користувачем).', 6000);
      break;
    }
    case 'open-data':
      api.openFolder('data');
      break;
    case 'sel-plan':
      if (e.target.closest('[data-act="rm-plan"]')) break;
      S.planSel = el.dataset.id;
      S.planChips = null;
      S.previewAll = false;
      render();
      break;
    case 'rm-plan':
      e.stopPropagation();
      S.app = await api.removePlan(el.dataset.id);
      S.planChips = null;
      render();
      break;
    case 'preview-all':
      S.previewAll = !S.previewAll;
      render();
      break;
    case 'chip': {
      const k = el.dataset.key;
      if (S.planChips.has(k)) S.planChips.delete(k);
      else S.planChips.add(k);
      render();
      break;
    }
    case 'save-assign': {
      const keys = [...S.planChips];
      S.app = await api.assignPlan({ planId: S.planSel, journalKeys: keys });
      S.view = 'main';
      const target = keys.includes(S.current) ? S.current : keys[0] || S.current;
      loadJournal(target);
      break;
    }
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.dataset || el.dataset.act !== 'edit') return;
  const idx = Number(el.dataset.idx);
  const field = el.dataset.field;
  (S.pending[idx] = S.pending[idx] || {})[field] = el.value;
  if (el.tagName === 'TEXTAREA') el.rows = rowsFor(el.value);
  if (!S.selected.has(idx)) {
    S.selected.add(idx); // редагування рядка одразу позначає його для запису
    syncSelectionUi(idx);
  }
  scheduleSave(idx, field, el.value);
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset && el.dataset.change === 'semester') return setSemester(el.value);
  if (el.dataset && el.dataset.change === 'beta') {
    api.setBetaUpdates(el.checked).then((st) => {
      if (st && st.version) S.app = st;
      renderTop();
      toast(el.checked ? 'Бета-версії ввімкнено — застосунок перевірить оновлення' : 'Бета-версії вимкнено');
    });
    return;
  }
  if (el.dataset && el.dataset.act === 'edit') saveEdit(Number(el.dataset.idx), el.dataset.field, el.value);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if ($('#modalRoot').innerHTML && !$('.modal-foot .muted')) closeModal();
    else if (S.jselOpen) {
      S.jselOpen = false;
      render();
    }
  }
});
// Файл планування можна перетягнути у вікно на будь-якому екрані
let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
document.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dragging');
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length && S.app) importDropped(e.dataTransfer.files);
});

api.on('login-state', async ({ loggedIn }) => {
  const was = S.app && S.app.loggedIn;
  const r = await api.checkNz();
  S.app = r.state || r;
  if (loggedIn && !was && S.app.journals.length) {
    toast('Вхід на nz.ua виконано — оновлюю всі класи');
    S.view = 'home';
    render();
    refreshAllClasses();
  } else render();
});
api.on('conn-state', (c) => {
  if (!S.app) return;
  const was = S.app.conn;
  S.app.conn = c;
  if (was && !was.ok && c.ok) toast('З’єднання з nz.ua відновлено');
  if (S.view === 'main' && !$('#modalRoot').innerHTML) {
    const active = document.activeElement;
    if (active && active.dataset && active.dataset.act === 'edit') return renderTop();
    render();
  } else renderTop();
});
api.on('update-state', (u) => {
  if (!S.app) return;
  if (!u) {
    S.app.update = null;
    return renderTop();
  }
  const first = !S.app.update;
  S.app.update = u;
  renderTop();
  if (first) toast(u.downloaded ? `Оновлення ${u.version} готове — натисніть угорі, щоб встановити` : `Доступна нова версія ${u.version}`, 6000);
});
api.on('refresh-progress', (p) => {
  if (!S.refreshing) return;
  S.refreshing = p;
  const box = document.querySelector('.reload');
  if (box) box.outerHTML = refreshBox();
});
api.on('debt-update', (debt) => {
  if (!S.app) return;
  S.app.debt = debt;
  if (S.view === 'home' && !$('#modalRoot').innerHTML) return render();
  if (S.view === 'main' && !$('#modalRoot').innerHTML && !S.refreshing) {
    const active = document.activeElement;
    if (active && active.dataset && active.dataset.act === 'edit') return; // не перебивати введення
    render();
  }
});
api.on('write-progress', ({ done, total }) => {
  const b = $('#wprog');
  if (b) b.style.width = Math.round((done / total) * 100) + '%';
  const t = $('#wprogt');
  if (t) t.textContent = done < total ? `Записую ${done + 1} з ${total}…` : 'Повторна звірка…';
});

function pickDefaultJournal() {
  const withPlan = S.app.journals.filter((j) => planOf(j.key));
  const debtOf = (j) => (S.app.debt[j.key] ? S.app.debt[j.key].n : 0);
  const pool = withPlan.length ? withPlan : S.app.journals;
  return pool.slice().sort((a, b) => debtOf(b) - debtOf(a))[0].key;
}

(async function start() {
  S.app = await api.init();
  render();
  if (S.app.loggedIn && S.app.journals.length) refreshAllClasses();
})();

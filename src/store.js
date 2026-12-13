'use strict';
// Локальне сховище (JSON у папці даних застосунку): файли планування, призначення,
// історія записів (для відкату), налаштування, ручні прив'язки.
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  plans: [], // { id, fileName, classKey, rows, warnings, loadedAt, ... }
  assignments: {}, // journalKey -> planId
  rebinds: {}, // journalKey -> { planIdx: scheduleId }
  overrides: {}, // journalKey -> { planId, rows: { planIdx: { topic?, hw? } } } — ручні правки теми/ДЗ
  history: [], // [{ id, at, journalKey, journalLabel, kind, entries:[{scheduleId,date,prev,next}], undone }]
  settings: { excludedTypes: null, pauseMs: 700 },
  debt: {}, // journalKey -> { n, at }
};

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'data.json');
    fs.mkdirSync(dir, { recursive: true });
    try {
      this.data = { ...JSON.parse(JSON.stringify(DEFAULTS)), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {
      this.data = JSON.parse(JSON.stringify(DEFAULTS));
    }
  }
  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.file);
  }
  get(key) {
    return this.data[key];
  }
  set(key, value) {
    this.data[key] = value;
    this.save();
  }
  subdir(name) {
    const d = path.join(this.dir, name);
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
}

module.exports = { Store };

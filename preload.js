'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const inv = (ch) => (arg) => ipcRenderer.invoke(ch, arg);

contextBridge.exposeInMainWorld('api', {
  init: inv('app:init'),
  state: inv('app:state'),
  showNz: inv('nz:show'),
  checkNz: inv('nz:check'),
  setSemester: inv('semester:set'),
  logout: inv('nz:logout'),
  loadJournal: inv('journal:load'),
  reconcile: inv('journal:reconcile'),
  refreshAll: inv('journals:refreshAll'),
  pickPlans: inv('plans:pick'),
  importPlans: inv('plans:import'),
  removePlan: inv('plans:remove'),
  assignPlan: inv('plans:assign'),
  setSettings: inv('settings:set'),
  rebind: inv('rebind:set'),
  setEdit: inv('edit:set'),
  resetEdit: inv('edit:reset'),
  write: inv('write:run'),
  clearLesson: inv('lesson:clear'),
  setLessonHw: inv('lesson:hw'),
  undo: inv('history:undo'),
  saveReport: inv('report:save'),
  openFolder: inv('folder:open'),
  checkUpdate: inv('update:check'),
  setBetaUpdates: inv('update:setBeta'),
  installUpdate: inv('update:install'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  on: (channel, cb) => {
    const ok = ['login-state', 'write-progress', 'debt-update', 'conn-state', 'refresh-progress', 'update-state'];
    if (!ok.includes(channel)) return;
    ipcRenderer.on(channel, (_e, data) => cb(data));
  },
});

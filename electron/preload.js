// Minimal bridge: lets the debug window's Window-size selector resize the
// clean SYNC window (forwarded there over BroadcastChannel, applied here).
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('sync2Window', {
  setSize: (w, h) => ipcRenderer.send('sync2:set-window-size', w, h),
  getSize: () => ipcRenderer.invoke('sync2:get-window-size'),
  reportViewport: (w, h) => ipcRenderer.send('sync2:viewport', w, h),
  toggleFullscreen: () => ipcRenderer.send('sync2:toggle-fullscreen'),
  setFullscreen: v => ipcRenderer.send('sync2:set-fullscreen', !!v),
  onFullscreen: cb => ipcRenderer.on('sync2:fullscreen', (e, v) => cb(v)),
  pickMusicFolder: () => ipcRenderer.invoke('sync2:pick-music-folder'),
  pickMusicFiles: () => ipcRenderer.invoke('sync2:pick-music-files'),
  // Exit goodbye: main asks each window to play its departure /
  // glow-out animation, renderer acks when done, then main closes.
  onGoodbye: cb => ipcRenderer.on('sync2:goodbye', () => cb()),
  goodbyeDone: () => ipcRenderer.send('sync2:goodbye-done'),
  // First-run setup window
  setupGet: () => ipcRenderer.invoke('sync2:setup-get'),
  setupPick: kind => ipcRenderer.invoke('sync2:setup-pick', kind),
  setupFinish: cfg => ipcRenderer.invoke('sync2:setup-finish', cfg),
  setupInstallFirmware: p => ipcRenderer.invoke('sync2:setup-install-firmware', p),
  setupPickFirmwareFile: () => ipcRenderer.invoke('sync2:setup-pick-firmware-file'),
  setupInstallVoicePack: () => ipcRenderer.invoke('sync2:setup-install-voice-pack'),
  setupOpenExternal: url => ipcRenderer.invoke('sync2:setup-open-external', url),
  setupPathForFile: file => { try { return webUtils.getPathForFile(file); } catch (e) { return file.path || ''; } },
  onSetupProgress: cb => ipcRenderer.on('sync2:setup-progress', (e, v) => cb(v)),
});

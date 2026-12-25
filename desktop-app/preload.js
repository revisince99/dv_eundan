const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dvDesktop', {
  isDesktopApp: true,
  hasCustomTitleBar: true,
  notify: (payload) => ipcRenderer.send('dv:notify', payload),
  setUnread: (count) => ipcRenderer.send('dv:set-unread', count),
  setDnd: (isDnd) => ipcRenderer.send('dv:set-dnd', Boolean(isDnd)),
  setTheme: (isDark) => ipcRenderer.send('dv:set-theme', Boolean(isDark)),
  reloadApp: () => ipcRenderer.send('dv:reload-app'),
  onNavigate: (cb) => {
    ipcRenderer.removeAllListeners('dv:navigate');
    ipcRenderer.on('dv:navigate', (_e, payload) => cb(payload));
  },
  onDndChanged: (cb) => {
    ipcRenderer.removeAllListeners('dv:dnd-changed');
    ipcRenderer.on('dv:dnd-changed', (_e, isDnd) => cb(Boolean(isDnd)));
  },
  // Used inside popup.html
  onPopupData: (cb) => {
    ipcRenderer.removeAllListeners('dv:popup-data');
    ipcRenderer.on('dv:popup-data', (_e, payload) => cb(payload));
  },
  clickPopup: (payload) => ipcRenderer.send('dv:popup-click', payload),
  closePopup: () => ipcRenderer.send('dv:popup-close')
});

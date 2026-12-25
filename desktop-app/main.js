const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, nativeImage, powerMonitor } = require('electron');
const path = require('path');

const DASHBOARD_URL = 'https://revisince99.github.io/dv_eundan/';
const APP_TITLE = 'DV COMPANY X 고려은단';

let mainWindow = null;
let popupWindow = null;
let tray = null;
let isQuitting = false;
let shownTrayHint = false;
let popupHideTimer = null;
let popupActive = false;
let popupQueue = [];
let unreadCount = 0;
let isDnd = false;

// Ensure single instance
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

function getIconPath() {
  return path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
}

function loadFreshDashboard() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.session.clearCache().catch(() => {}).finally(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadURL(`${DASHBOARD_URL}?_desktop=1&_t=${Date.now()}`);
    }
  });
}
function showMainWindow(navigatePayload = null) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (navigatePayload) {
    mainWindow.webContents.send('dv:navigate', navigatePayload);
  }
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: APP_TITLE,
    icon: getIconPath(),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#F6F7F9',
      symbolColor: '#374151',
      height: 36
    },
    backgroundColor: '#F6F7F9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false // Keep Supabase Realtime, Sheet polling & reminders alive in tray!
    }
  });

  // Load live GitHub Pages dashboard with cache cleared so updates always appear cleanly
  loadFreshDashboard();

  // Open external links (Naver Ads, GitHub Releases, Google Sheets, etc.) in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(DASHBOARD_URL)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // Close (X) minimizes to System Tray instead of quitting (KakaoTalk behavior)
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
      if (!shownTrayHint) {
        shownTrayHint = true;
        enqueuePopup({
          kind: 'briefing',
          badge: 'BACKGROUND · 트레이 상주',
          author: APP_TITLE,
          title: '트레이에서 백그라운드 실행 중입니다',
          body: '창을 닫아도 로테이션·당첨·일정·시트 갱신 알림이 바로 울립니다.',
          actionLabel: '창 열기',
          durationMs: 5200
        });
      }
    }
  });
}

function createPopupWindow() {
  popupWindow = new BrowserWindow({
    width: 376,
    height: 152,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  popupWindow.setAlwaysOnTop(true, 'screen-saver');
  popupWindow.loadFile(path.join(__dirname, 'popup.html'));
}

function positionPopupBottomRight() {
  if (!popupWindow || popupWindow.isDestroyed()) return;
  const { workArea } = screen.getPrimaryDisplay();
  const [w, h] = popupWindow.getSize();
  const x = workArea.x + workArea.width - w - 16;
  const y = workArea.y + workArea.height - h - 16;
  popupWindow.setPosition(x, y, false);
}

function flushPopupQueue() {
  if (popupActive || popupQueue.length === 0) return;
  const payload = popupQueue.shift();
  popupActive = true;

  if (!popupWindow || popupWindow.isDestroyed()) createPopupWindow();
  positionPopupBottomRight();
  const durationMs = payload.durationMs || 8500;

  const sendData = () => {
    if (!popupWindow || popupWindow.isDestroyed()) {
      popupActive = false;
      return;
    }
    popupWindow.webContents.send('dv:popup-data', { ...payload, durationMs });
    popupWindow.showInactive();

    clearTimeout(popupHideTimer);
    popupHideTimer = setTimeout(() => {
      if (popupWindow && !popupWindow.isDestroyed()) popupWindow.hide();
      popupActive = false;
      setTimeout(flushPopupQueue, 220);
    }, durationMs + 250);
  };

  if (popupWindow.webContents.isLoading()) {
    popupWindow.webContents.once('did-finish-load', sendData);
  } else {
    sendData();
  }
}

function enqueuePopup(payload) {
  if (popupQueue.length >= 6) popupQueue.shift();
  popupQueue.push(payload || {});
  flushPopupQueue();
}

function hidePopupNow() {
  clearTimeout(popupHideTimer);
  if (popupWindow && !popupWindow.isDestroyed()) popupWindow.hide();
  popupActive = false;
  setTimeout(flushPopupQueue, 180);
}

function updateTrayMenu() {
  if (!tray) return;
  const loginSettings = app.getLoginItemSettings();
  const menu = Menu.buildFromTemplate([
    {
      label: unreadCount > 0 ? `대시보드 열기 (미확인 ${unreadCount}건)` : '대시보드 열기',
      click: () => showMainWindow()
    },
    {
      label: '최신 데이터 · 버전 새로고침',
      click: () => {
        loadFreshDashboard();
        showMainWindow();
      }
    },
    { type: 'separator' },
    {
      label: '알림 방해금지 (팝업 일시정지)',
      type: 'checkbox',
      checked: isDnd,
      click: (item) => {
        isDnd = Boolean(item.checked);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('dv:dnd-changed', isDnd);
        }
        updateTrayMenu();
      }
    },
    {
      label: 'Windows 시작 시 자동 실행',
      type: 'checkbox',
      checked: !!loginSettings.openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
        updateTrayMenu();
      }
    },
    { type: 'separator' },
    {
      label: '완전 종료',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
  const statusStr = isDnd
    ? '방해금지 중'
    : (unreadCount > 0 ? `미확인 알림 ${unreadCount}건` : '백그라운드 실행 중');
  tray.setToolTip(`${APP_TITLE} · ${statusStr}`);
}

function createTray() {
  const iconImg = nativeImage.createFromPath(getIconPath());
  tray = new Tray(iconImg);
  updateTrayMenu();
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
}

app.whenReady().then(() => {
  // Enable auto-start on Windows login by default (only in packaged app)
  if (app.isPackaged) {
    try {
      const cur = app.getLoginItemSettings();
      if (!cur.wasOpenedAtLogin && cur.openAtLogin === false) {
        app.setLoginItemSettings({ openAtLogin: true });
      }
    } catch (_) {}
  }

  createMainWindow();
  createPopupWindow();
  createTray();

  // Recover smoothly after Windows sleep/wake
  try {
    powerMonitor.on('resume', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.executeJavaScript('if(typeof runBackgroundTeamHeartbeat==="function"){runBackgroundTeamHeartbeat();}').catch(() => {});
      }
    });
  } catch (_) {}

  ipcMain.on('dv:notify', (_e, payload) => {
    if (isDnd && !(payload && payload.force)) return;
    enqueuePopup(payload || {});
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
      try { mainWindow.flashFrame(true); } catch (_) {}
    }
  });

  ipcMain.on('dv:set-unread', (_e, count) => {
    unreadCount = Number(count) || 0;
    updateTrayMenu();
  });

  ipcMain.on('dv:set-dnd', (_e, dndVal) => {
    isDnd = Boolean(dndVal);
    updateTrayMenu();
  });

  ipcMain.on('dv:set-theme', (_e, isDark) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      const dark = Boolean(isDark);
      mainWindow.setBackgroundColor(dark ? '#0B0B0F' : '#F6F7F9');
      if (typeof mainWindow.setTitleBarOverlay === 'function') {
        mainWindow.setTitleBarOverlay({
          color: dark ? '#0B0B0F' : '#F6F7F9',
          symbolColor: dark ? '#CBD5E1' : '#374151',
          height: 36
        });
      }
    } catch (_) {}
  });

  ipcMain.on('dv:reload-app', () => {
    loadFreshDashboard();
  });

  ipcMain.on('dv:popup-click', (_e, payload) => {
    hidePopupNow();
    showMainWindow(payload || {});
  });

  ipcMain.on('dv:popup-close', () => {
    hidePopupNow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', (e) => {
  if (!isQuitting) e.preventDefault();
});

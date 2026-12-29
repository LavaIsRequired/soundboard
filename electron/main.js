const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, net, protocol, screen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const gameMic = require('./game-mic');
const updater = require('./updater');

const ROOT = path.join(__dirname, '..', 'src');
const ORIGIN = 'app://soundboard';
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const hiddenStart = process.argv.includes('--hidden');

if (process.env.SOUNDBOARD_DATA) app.setPath('userData', process.env.SOUNDBOARD_DATA); // separate data folder for tests
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required'); // global hotkeys are not page gestures
app.setAppUserModelId('local.soundboard.app'); // one taskbar button, with the right icon and name
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

let win = null, tray = null, quitting = false;
let options = { alwaysOnTop: false, closeToTray: false, launchAtLogin: false };

function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
/** Last size and place, unless that screen is gone. */
function savedBounds() {
  try {
    const { maximized, colors: _colors, ...b } = JSON.parse(fs.readFileSync(boundsFile(), 'utf8')), a = screen.getDisplayMatching(b).workArea;
    const visible = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) > 200 && b.y >= a.y - 10 && b.y < a.y + a.height - 80;
    return { maximized: !!maximized, bounds: visible ? b : { width: b.width, height: b.height } };
  } catch { return { maximized: false, bounds: {} }; }
}

/** Theme colors from last time, so the window doesn't flash dark before a light theme loads. */
let colors = ['#14262c', '#dfeae8'];
function savedColors() {
  try { const c = JSON.parse(fs.readFileSync(boundsFile(), 'utf8')).colors; if (c.length === 2 && c.every((x) => /^#[0-9a-f]{3,8}$/i.test(x))) colors = c; } catch { /* first start */ }
}

let crashes = 0;
function createWindow() {
  const last = savedBounds();
  savedColors();
  win = new BrowserWindow({
    width: 1320, height: 840, ...last.bounds, minWidth: 820, minHeight: 560, show: false, icon: ICON, backgroundColor: colors[0],
    titleBarStyle: 'hidden', titleBarOverlay: { color: colors[0], symbolColor: colors[1], height: 40 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.removeMenu();
  win.once('ready-to-show', () => { if (hiddenStart) return; if (last.maximized) win.maximize(); win.show(); });
  win.on('close', () => { try { fs.writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized(), colors })); } catch { /* not worth interrupting a close */ } });
  win.on('close', (e) => { if (options.closeToTray && !quitting) { e.preventDefault(); win.hide(); } });
  win.on('session-end', () => gameMic.disableSync());
  win.on('closed', () => { win = null; });
  // If the page ever crashes, bring it back: it carries the microphone while Game mic is on.
  win.webContents.on('render-process-gone', (_e, { reason }) => { if (reason !== 'clean-exit' && !quitting && ++crashes <= 3) win?.webContents.reload(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${ORIGIN}/`)) e.preventDefault(); });
  win.loadURL(`${ORIGIN}/index.html`);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Soundboard');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Soundboard', click: show },
    { label: 'Stop all sounds', click: () => win?.webContents.send('hotkey', '@stop') },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
  tray.on('click', show);
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!event.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error('Unknown sender');
    return fn(...args);
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', show);
  app.whenReady().then(() => {
    protocol.handle('app', (req) => {
      const rel = decodeURIComponent(new URL(req.url).pathname);
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT + path.sep)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    const allowed = new Set(['media', 'speaker-selection', 'persistent-storage']);
    session.defaultSession.setPermissionCheckHandler((_w, permission, origin) => allowed.has(permission) && origin.startsWith(ORIGIN));
    session.defaultSession.setPermissionRequestHandler((wc, permission, done) => done(allowed.has(permission) && wc.getURL().startsWith(`${ORIGIN}/`)));

    handle('hotkeys:set', (list) => {
      globalShortcut.unregisterAll();
      return list.filter((acc) => {
        try { return globalShortcut.register(acc, () => win?.webContents.send('hotkey', acc)); } catch { return false; }
      });
    });
    handle('window:apply', (o) => {
      options = { ...options, ...o };
      win?.setAlwaysOnTop(!!options.alwaysOnTop);
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!options.launchAtLogin, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: ['--hidden'] });
      return { packaged: app.isPackaged };
    });
    handle('window:titlebar', (color, symbolColor) => { colors = [color, symbolColor]; win?.setTitleBarOverlay({ color, symbolColor, height: 40 }); });
    handle('gamemic:status', gameMic.status);
    handle('gamemic:enable', gameMic.enable);
    handle('gamemic:keep', gameMic.keep);
    handle('gamemic:disable', gameMic.disable);
    handle('gamemic:install', gameMic.installDriver);
    handle('gamemic:page', gameMic.openDriverPage);
    handle('update:check', updater.check);
    handle('update:install', updater.install);
    createWindow();
    createTray();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', (e) => {
    globalShortcut.unregisterAll();
    if (!gameMic.isActive()) return;
    e.preventDefault();
    gameMic.disable().catch((err) => console.error('Could not restore the microphone:', err.message)).finally(() => app.exit());
  });
}

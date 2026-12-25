// Desktop shell: serves the app files to a locked-down window and keeps the app up to date from GitHub Releases.
import { app, BrowserWindow, Menu, dialog, net, protocol, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import updater from 'electron-updater';

const root = path.dirname(fileURLToPath(import.meta.url));
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 420, minHeight: 600, backgroundColor: '#0e1220', icon: path.join(root, 'icon-512.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Web links open in the normal browser; the app window never leaves the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://learning-loop/')) e.preventDefault(); });
  win.loadURL('app://learning-loop/index.html');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.whenReady().then(() => {
    protocol.handle('app', request => {
      const wanted = decodeURIComponent(new URL(request.url).pathname);
      const file = path.join(root, wanted === '/' ? 'index.html' : wanted);
      if (path.relative(root, file).startsWith('..')) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    createWindow();
    if (app.isPackaged) {
      updater.autoUpdater.on('update-downloaded', async info => {
        const { response } = await dialog.showMessageBox({ type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1, message: `Version ${info.version} is ready.`, detail: 'Restart to use the new version. Your lessons and progress stay.' });
        if (response === 0) updater.autoUpdater.quitAndInstall();
      });
      updater.autoUpdater.checkForUpdates().catch(err => console.error('Update check failed', err));
    }
  });
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

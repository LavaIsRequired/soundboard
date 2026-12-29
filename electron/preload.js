const { contextBridge, ipcRenderer } = require('electron');
const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('desktop', {
  setHotkeys: call('hotkeys:set'),
  onHotkey: (fn) => ipcRenderer.on('hotkey', (_e, accelerator) => fn(accelerator)),
  applyWindow: call('window:apply'),
  setTitleBar: call('window:titlebar'),
  update: { check: call('update:check'), install: call('update:install') },
  gameMic: {
    status: call('gamemic:status'), enable: call('gamemic:enable'), disable: call('gamemic:disable'), keep: call('gamemic:keep'),
    install: call('gamemic:install'), openDriverPage: call('gamemic:page'),
  },
});

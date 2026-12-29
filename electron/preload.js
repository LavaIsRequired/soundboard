const { contextBridge, ipcRenderer } = require('electron');
const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('desktop', {
  setHotkeys: call('hotkeys:set'),
  onHotkey: (fn) => ipcRenderer.on('hotkey', (_e, hotkey, down) => fn(hotkey, down)),
  applyWindow: call('window:apply'),
  setTitleBar: call('window:titlebar'),
  update: { check: call('update:check'), install: call('update:install') },
  backup: {
    list: call('backup:list'), read: call('backup:read'), missing: call('backup:missing'), put: call('backup:put'), get: call('backup:get'),
    save: call('backup:save'), erase: call('backup:erase'), open: call('backup:open'),
  },
  speech: { voices: call('speech:voices'), speak: call('speech:speak') },
  memes: { sites: call('memes:sites'), search: call('memes:search'), get: call('memes:get'), open: call('memes:open') },
  gameMic: {
    status: call('gamemic:status'), enable: call('gamemic:enable'), disable: call('gamemic:disable'), keep: call('gamemic:keep'),
    install: call('gamemic:install'), openDriverPage: call('gamemic:page'),
  },
});

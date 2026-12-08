const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('postit', {
  getNote: () => ipcRenderer.invoke('note:get'),
  save: data => ipcRenderer.send('note:save', data),
  saveSync: data => ipcRenderer.sendSync('note:save-sync', data),
  showMenu: state => ipcRenderer.send('menu:popup', state),
  onMenuAction: fn => ipcRenderer.on('menu:action', (_event, action) => fn(action)),
  newNote: () => ipcRenderer.send('note:new'),
  closeNote: () => ipcRenderer.send('note:close'),
  openLink: url => ipcRenderer.send('link:open', url),
  copy: (text, html) => ipcRenderer.send('clipboard:write', { text, html }),
  exportNote: (format, text) => ipcRenderer.invoke('note:export', { format, text }),
  resize: (width, height) => ipcRenderer.send('window:resize', { width, height }),
});

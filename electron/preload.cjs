const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fgoApi', {
  loadData: () => ipcRenderer.invoke('data:load'),
  refreshData: () => ipcRenderer.invoke('data:refresh'),
  onProgress: (cb) => {
    const listener = (_event, msg) => cb(msg);
    ipcRenderer.on('data:progress', listener);
    return () => ipcRenderer.removeListener('data:progress', listener);
  },
});

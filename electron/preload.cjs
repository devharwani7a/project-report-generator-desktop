const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('arthaDesktop', {
  isDesktop: true,
  platform: process.platform,
  selectFolder: (defaultPath) => ipcRenderer.invoke('dialog:selectFolder', defaultPath),
  openPath: (targetPath) => ipcRenderer.invoke('shell:openPath', targetPath),
  showItemInFolder: (targetPath) => ipcRenderer.invoke('shell:showItemInFolder', targetPath),
});

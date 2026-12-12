const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('leadHunterDesktop', {
  isDesktop: true,
  platform: process.platform,
});

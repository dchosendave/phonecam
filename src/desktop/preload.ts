import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '../shared/desktop.ts';

const api: DesktopApi = {
  getState: () => ipcRenderer.invoke('getState'),
  onState: (listener) => void ipcRenderer.on('state', (_event, state) => listener(state)),
  start: () => ipcRenderer.invoke('start'),
  stop: () => ipcRenderer.invoke('stop'),
  createCertificate: () => ipcRenderer.invoke('createCertificate'),
  showRootCa: () => ipcRenderer.invoke('showRootCa'),
  copy: (what) => ipcRenderer.invoke('copy', what),
  setHostIp: (ip) => ipcRenderer.invoke('setHostIp', ip),
  setObs: (enabled, password) => ipcRenderer.invoke('setObs', enabled, password),
};

contextBridge.exposeInMainWorld('phoneCam', api);

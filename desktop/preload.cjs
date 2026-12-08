'use strict';
const {contextBridge, ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('afterglowDesktop', Object.freeze({
  state:()=>ipcRenderer.invoke('ag:state'),
  connect:(value,name)=>ipcRenderer.invoke('ag:connect',value,name),
  disconnect:()=>ipcRenderer.invoke('ag:disconnect'),
  window:action=>ipcRenderer.invoke('ag:window',action),
  onStatus:listener=>{if(typeof listener==='function') ipcRenderer.on('ag:status', (_event, state)=>listener(state));}
}));

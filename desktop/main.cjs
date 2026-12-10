'use strict';
const {app, BrowserWindow, WebContentsView, ipcMain, session, Menu, screen} = require('electron');
const {join} = require('node:path');
const {mkdirSync} = require('node:fs');
// Keep the same Electron profile and session storage through the visible rename.
const legacyProfile = join(app.getPath('appData'), 'Afterglow');
mkdirSync(legacyProfile, {recursive:true});
app.setPath('userData', legacyProfile);
app.setName('Lanowatch');
const {pathToFileURL} = require('node:url');
const {randomUUID} = require('node:crypto');
const {allowedNavigation, serverOrigin} = require('./origin.cjs');

const TITLE_HEIGHT = 58;
const mac = process.platform === 'darwin';
const maxWait = 15_000;
const shellPath = join(__dirname, 'shell', 'index.html');
const shellURL = pathToFileURL(shellPath).href;
let window, remote, loadEpoch=0, loadingTimer, status={mode:'entry'};
let remoteMounted=false;

function isTrusted(event) {
  return window && !window.isDestroyed() &&
    event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url === shellURL;
}
function notify() {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
    window.webContents.send('ag:status', {...status, maximized: window.isMaximized()});
  }
}
function resizeContent() {
  if (!remote || !window || window.isDestroyed()) return;
  const [width,height] = window.getContentSize();
  const top = window.isFullScreen() ? 0 : TITLE_HEIGHT;
  remote.setBounds({x:0, y:top, width, height:Math.max(0,height-top)});
}
function removeContent() {
  ++loadEpoch;
  clearTimeout(loadingTimer);
  if (!remote) return;
  if (!window.isDestroyed()) {
    window.setFullScreen(false);
    if(remoteMounted) window.contentView.removeChildView(remote);
  }
  if (!remote.webContents.isDestroyed()) remote.webContents.close({waitForBeforeUnload:false});
  remote = null;
  remoteMounted = false;
}

function showError(message) {
  const origin = status.origin;
  removeContent();
  status = {mode:'entry', error:message, origin};
  notify();
}
function loadServer(value, name) {
  let origin;
  try { origin = serverOrigin(value); }
  catch(e) { status = {mode:'entry', error:e.message}; notify(); return false; }
  removeContent();
  const mine = loadEpoch;
  const isolated = session.fromPartition('afterglow-' + randomUUID(), {cache: false});
  // Avoid Chromium's background dictionary download in private rooms.
  isolated.setSpellCheckerEnabled(false);
  const permitted = new Set(['clipboard-sanitized-write', 'fullscreen']);
  isolated.setPermissionCheckHandler((_wc, permission, requestingOrigin) =>
    permitted.has(permission) && requestingOrigin === origin);
  isolated.setPermissionRequestHandler((_wc, permission, permit, details) =>
    permit(permitted.has(permission) && allowedNavigation(details.requestingUrl, origin)));
  // Neither compiled app downloads nor user media are acquired via the embedded view.
  isolated.on('will-download', event=>event.preventDefault());
  remote = new WebContentsView({
    webPreferences:{
      session:isolated, spellcheck:false, sandbox:true, contextIsolation:true, nodeIntegration:false,
      webSecurity:true, allowRunningInsecureContent:false, webviewTag:false,
      navigateOnDragDrop:false, devTools:!app.isPackaged
    }
  });
  const wc = remote.webContents;
  const safe = (url) => allowedNavigation(url, origin);
  let attached = false;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-attach-webview', event=>event.preventDefault());
  wc.on('will-navigate', (event,url)=>{ if(!safe(event.url ?? url)) event.preventDefault(); });
  wc.on('will-frame-navigate', (event,details)=>{
    const target = typeof details === 'string' ? details : details?.url ?? event.url;
    if(!safe(target)) event.preventDefault();
  });
  wc.on('will-redirect', (event,url)=>{ if(!safe(event.url ?? url)) {event.preventDefault(); if(!attached) showError('The server redirected to another address. Enter its final HTTPS address.');} });
  wc.on('did-navigate', (_e,url,code)=>{
    if (loadEpoch !== mine) return;
    if(!safe(url) || code >= 400) {
      showError('The server returned an error. Check the address and confirm Lanowatch is running.');
    }
  });
  wc.on('did-fail-load', (_e, code, _detail, _url, isMainFrame)=>{
    if (loadEpoch !== mine || !isMainFrame || code === -3) return;
    if (code <= -200 && code >= -299) {
      showError('The HTTPS certificate is not trusted or does not match this address. Fix HTTPS on the server before reconnecting.');
    } else {
      showError('Can’t reach the server. Check that Lanowatch is running and that the address and port are reachable.');
    }
  });
  wc.on('render-process-gone', ()=>{ if(loadEpoch===mine) showError('The server view closed. Reconnect to continue.'); });
  wc.on('enter-html-full-screen', ()=>{if(loadEpoch===mine) {window.setFullScreen(true);resizeContent();}});
  wc.on('leave-html-full-screen', ()=>{if(loadEpoch===mine){window.setFullScreen(false);resizeContent();}});
  wc.once('did-finish-load', ()=>{
    if (loadEpoch !== mine) return;
    clearTimeout(loadingTimer);
    attached=true;
    window.contentView.addChildView(remote);
    remoteMounted=true;
    resizeContent();
    status = {mode:'connected', origin};
    notify();
    wc.focus();
  });
  status = {mode:'loading', origin};
  notify();
  loadingTimer=setTimeout(()=>{if(loadEpoch===mine)showError('The server did not respond in time. Check the address and try again.');},maxWait);
  const url = new URL('/?connect=1', origin);
  if (typeof name === 'string') {
    const clean = [...name.trim()].slice(0,24).join('');
    if (clean) url.hash = new URLSearchParams({name:clean}).toString().replace(/\+/g, '%20');
  }
  wc.loadURL(url.href).catch(()=>{
    if(loadEpoch===mine && !attached) showError('Can’t open this Lanowatch server. If it’s on the Internet, use its valid HTTPS address.');
  });
  return true;
}

ipcMain.handle('ag:state', event=>isTrusted(event)?{...status,maximized:window.isMaximized()}:null);
ipcMain.handle('ag:connect', (event, url, name)=>isTrusted(event)&&loadServer(url,name));
ipcMain.handle('ag:disconnect', event=>{
  if (!isTrusted(event)) return false;
  const origin = status.origin;
  removeContent();
  status={mode:'entry',origin};
  notify();
  return true;
});
ipcMain.handle('ag:window', (event, action)=>{
  if (!isTrusted(event)) return false;
  switch(action) {
    case 'minimize': window.minimize(); break;
    case 'maximize': window.isMaximized()?window.unmaximize():window.maximize(); break;
    case 'close': window.close(); break;
    default: return false;
  }
  return true;
});

function createWindow() {
  const size=mac ? screen.getPrimaryDisplay().workAreaSize : null;
  window=new BrowserWindow({
    title:'Lanowatch', icon:join(__dirname,'shell','mark.png'),
    width:size ? Math.min(1280,Math.max(520,size.width-50)) : 1280,
    height:size ? Math.min(850,Math.max(420,size.height-50)) : 850,
    minWidth:520, minHeight:420, show:false,
    frame:false, thickFrame:true, backgroundColor:'#100c12',
    webPreferences:{preload:join(__dirname,'preload.cjs'),spellcheck:false,sandbox:true,contextIsolation:true,
      nodeIntegration:false,webviewTag:false,navigateOnDragDrop:false,devTools:!app.isPackaged}
  });
  status={mode:'entry'};
  const wc=window.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate', event=>event.preventDefault());
  wc.on('will-redirect', event=>event.preventDefault());
  wc.on('will-attach-webview', event=>event.preventDefault());
  window.on('resize',resizeContent);
  window.on('maximize',notify);
  window.on('unmaximize',notify);
  window.on('enter-full-screen',resizeContent);
  window.on('leave-full-screen',resizeContent);
  window.on('close',removeContent);
  window.once('ready-to-show', ()=>window.show());
  window.once('closed', ()=>{window=null;});
  void window.loadFile(shellPath);
}
function showWindow() {
  if (!app.isReady()) return;
  if (!window || window.isDestroyed()) {createWindow(); return;}
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
app.whenReady().then(()=>{
  session.defaultSession.setSpellCheckerEnabled(false);
  // Preserve the system app menu and the standard macOS edit accelerators.
  Menu.setApplicationMenu(mac ? Menu.buildFromTemplate([
    {role:'appMenu'}, {role:'editMenu'}, {role:'windowMenu'}
  ]) : null);
  showWindow();
});
app.on('activate',()=>{if(mac)showWindow();});
app.on('window-all-closed',()=>{if(!mac)app.quit();});

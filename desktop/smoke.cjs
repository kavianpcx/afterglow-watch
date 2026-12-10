'use strict';
// Run against a real Lanowatch server; this is not a mocked renderer test.
const { _electron: electron, expect } = require('playwright/test');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {request}=require('node:http');
const {createServer}=require('node:https');
const {X509Certificate}=process.getBuiltinModule('node:crypto');
async function ipFixture(){
  if(!process.env.AG_TEST_IP_BACKEND)return null;
  const target=new URL(process.env.AG_TEST_IP_BACKEND);
  assert.equal(target.hostname,'127.0.0.1');
  assert.equal(target.protocol,'http:');
  const port=Number(process.env.AG_TEST_IP_PORT);
  assert.ok(Number.isInteger(port)&&port>0&&port<65536);
  const cert=readFileSync(process.env.AG_TEST_IP_CERT);
  const server=createServer({cert,key:readFileSync(process.env.AG_TEST_IP_KEY)},(req,res)=>{
    const up=request({hostname:target.hostname,port:target.port,path:req.url,method:req.method,headers:req.headers},out=>{
      res.writeHead(out.statusCode,out.headers);out.pipe(res);
    });
    up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
    req.pipe(up);
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(port,'127.0.0.1',ok));
  return {server,origin:'https://127.0.0.1:'+port,cert:new X509Certificate(cert).fingerprint256};
}


(async()=>{
  const base = process.env.AG_TEST_SERVER;
  const shared = process.env.AG_TEST_SHARED_SERVER;
  const checkSpellcheck = process.env.AG_TEST_NO_SPELLCHECK === '1';
  assert.ok(base,'Set AG_TEST_SERVER to the address of a running Lanowatch server.');
  const executablePath = process.env.AG_TEST_DESKTOP ? resolve(process.env.AG_TEST_DESKTOP) : undefined;
  const args = [...(process.env.AG_TEST_HEADLESS_FLAGS ? ['--disable-dev-shm-usage'] : []), ...(executablePath ? [] : ['.'])];
  const app = await electron.launch({executablePath, args, timeout:30000});
  let fixture;
  try {
    fixture=await ipFixture();
    const chrome = await app.firstWindow();
    await expect(chrome.getByRole('heading',{name:'Movie night starts here.'})).toBeVisible();
    if (process.env.AG_TEST_SCREENSHOT) await chrome.screenshot({path:process.env.AG_TEST_SCREENSHOT});
    const root = app.evaluate(({BrowserWindow})=>{
      const w=BrowserWindow.getAllWindows()[0];
      return w.getTitle();
    });
    assert.equal(await root,process.env.AG_EXPECTED_DESKTOP_BRAND || 'Lanowatch');
    if (checkSpellcheck) assert.equal(await app.evaluate(({session})=>session.defaultSession.isSpellCheckerEnabled()), false);
    if (!process.env.AG_TEST_NO_WM) {
      const byName = name => chrome.getByRole('button',{name,exact:true});
      const winState = () => app.evaluate(({BrowserWindow})=>{
        const w=BrowserWindow.getAllWindows()[0];
        return [w.isMaximized(),w.isMinimized()];
      });
      await byName('Maximize').click();
      await expect.poll(winState).toEqual([true,false]);
      await byName('Restore window').click();
      await expect.poll(winState).toEqual([false,false]);
      await byName('Minimize').click();
      await expect.poll(winState).toEqual([false,true]);
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].restore());
    }
    await chrome.getByRole('textbox',{name:'Server address'}).fill('http://watch.example.com');
    await chrome.getByRole('button',{name:'Connect',exact:true}).click();
    await expect(chrome.getByRole('status')).toContainText('Use HTTPS');
    const heading=page=>page.getByRole('heading',{name:'The screening room'});
    async function openServer(address, nickname, expected=address) {
      await chrome.getByRole('textbox',{name:'Server address'}).fill(address);
      await chrome.getByRole('textbox',{name:'Display name'}).fill(nickname);
      const view = app.waitForEvent('window',{ predicate:p=>p!==chrome, timeout:30000});
      await chrome.getByRole('button',{name:'Connect',exact:true}).click();
      const page = await view;
      await expect.poll(()=>new URL(page.url()).origin).toBe(new URL(expected).origin);
      if (checkSpellcheck) {
        const origin = new URL(expected).origin;
        await expect.poll(()=>app.evaluate(({webContents}, origin)=>
          webContents.getAllWebContents().find(w=>!w.isDestroyed() &&
            URL.canParse(w.getURL()) && new URL(w.getURL()).origin === origin
          )?.session.isSpellCheckerEnabled(), origin)).toBe(false);
      }
      const isolated = await page.evaluate(()=>({
        node:typeof require, process:typeof process, bridge:typeof window.afterglowDesktop
      }));
      assert.deepEqual(isolated,{node:'undefined',process:'undefined',bridge:'undefined'});
      return page;
    }
    async function changeServer(address) {
      await chrome.getByRole('button',{name:'Change server'}).click();
      await expect(chrome.getByRole('textbox',{name:'Server address'})).toHaveValue(new URL(address).origin);
    }

    const direct = await openServer(base, 'Desktop tester');
    await expect(heading(direct)).toBeVisible();
    await expect(direct.locator('#userLabel')).toContainText('Desktop tester');
    await expect(direct.getByRole('button',{name:'Copy server URL'})).toBeVisible();
    await expect(direct.locator('#roomShare')).toBeHidden();
    await expect(direct.getByRole('textbox',{name:'Room code'})).toBeHidden();
    await expect(direct.getByRole('button',{name:'Create room'})).toBeHidden();
    await changeServer(base);
    if(fixture){
      const bare=fixture.origin.replace(/^https:\/\//,'');
      await chrome.getByRole('textbox',{name:'Server address'}).fill(bare);
      await chrome.getByRole('button',{name:'Connect',exact:true}).click();
      await expect(chrome.getByRole('status')).toContainText('certificate');
      // Trust only this exact temporary certificate inside the test process.
      // No app certificate validation or production flags are changed.
      await app.evaluate(({app}, {origin,cert})=>{
        const {X509Certificate}=process.getBuiltinModule('node:crypto');
        app.on('certificate-error',(event,_contents,url,_error,certificate,accept)=>{
          if(new URL(url).origin!==origin||new X509Certificate(certificate.data).fingerprint256!==cert)return;
          event.preventDefault();accept(true);
        });
      },{origin:fixture.origin,cert:fixture.cert});
      const ipPage=await openServer(bare,'IP tester',fixture.origin);
      await expect(heading(ipPage)).toBeVisible();
      await expect(ipPage.locator('#userLabel')).toContainText('IP tester');
      await changeServer(fixture.origin);
      console.log('Bare IP + explicit port opened the real server over HTTPS; the same untrusted certificate was refused first.');
    }

    if(shared) {
      assert.notEqual(new URL(shared).origin,new URL(base).origin,'Direct and Shared smoke need separate origins.');
      const invitation = await openServer(shared, 'Shared host');
      await expect(invitation.getByRole('textbox',{name:'Room code'})).toBeVisible();
      await expect(invitation.getByRole('button',{name:'Join room',exact:true})).toBeVisible();
      await expect(heading(invitation)).toBeHidden();
      await invitation.getByRole('button',{name:'Create room',exact:true}).click();
      await expect(heading(invitation)).toBeVisible();
      await expect(invitation.locator('#userLabel')).toContainText('Shared host');
      await expect(invitation.locator('#roomShare')).toBeVisible();
      const roomCode = invitation.locator('#actualRoomCode');
      await expect.poll(()=>roomCode.evaluate(el=>el.value ?? el.textContent)).toMatch(/^[A-Z2-7]{13}$/);
      await expect(invitation.getByRole('button',{name:'Copy room code'})).toBeVisible();
      await expect(invitation.getByRole('button',{name:'Copy server URL'})).toBeVisible();
      await changeServer(shared);
    }
    const closeButton=chrome.getByRole('button',{name:'Close',exact:true});
    await expect(closeButton).toBeVisible();
    try {
      await closeButton.click();
    } catch (error) {
      // The window can close before Playwright acknowledges the click.
      if (!chrome.isClosed() || !String(error).includes('Target page, context or browser has been closed')) throw error;
    }
    await expect.poll(()=>chrome.isClosed()).toBe(true);
    if(process.platform==='darwin') {
      // A Mac app remains in the Dock after Close. Activating it must reopen a real window.
      const activated=app.waitForEvent('window',{predicate:p=>p!==chrome,timeout:15000});
      await app.evaluate(({app})=>app.emit('activate'));
      await expect((await activated).getByRole('heading',{name:'Movie night starts here.'})).toBeVisible();
      console.log('macOS close and activation reopened a new native launcher.');
    }
    console.log('Native window, address validation, real server connection, Direct no-code entry, renderer isolation and change-server flow passed.'+(shared?' Shared room creation and visible code also passed.':'')+(process.env.AG_TEST_NO_WM?' Maximize/minimize require an actual window manager.':' Maximize/restore/minimize also passed.'));
  } finally {
    await app.close().catch(()=>{});
    if(fixture)await new Promise(ok=>fixture.server.close(ok));
  }
})().catch(err=>{console.error(err);process.exitCode=1;});

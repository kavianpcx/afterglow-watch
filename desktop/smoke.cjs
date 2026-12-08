'use strict';
// Run against a real Afterglow server; this is not a mocked renderer test.
const { _electron: electron, expect } = require('playwright/test');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');

(async()=>{
  const base = process.env.AG_TEST_SERVER;
  assert.ok(base,'Set AG_TEST_SERVER to the address of a running Afterglow v0.2.0 server.');
  const executablePath = process.env.AG_TEST_DESKTOP ? resolve(process.env.AG_TEST_DESKTOP) : undefined;
  const args = [...(process.env.AG_TEST_HEADLESS_FLAGS ? ['--disable-dev-shm-usage'] : []), ...(executablePath ? [] : ['.'])];
  const app = await electron.launch({executablePath, args, timeout:30000});
  try {
    const chrome = await app.firstWindow();
    await expect(chrome.getByRole('heading',{name:'Movie night starts here.'})).toBeVisible();
    if (process.env.AG_TEST_SCREENSHOT) await chrome.screenshot({path:process.env.AG_TEST_SCREENSHOT});
    const root = app.evaluate(({BrowserWindow})=>{
      const w=BrowserWindow.getAllWindows()[0];
      return w.getTitle();
    });
    assert.equal(await root,'Afterglow');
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
    await chrome.getByRole('textbox',{name:'Server address'}).fill(base);
    await chrome.getByRole('textbox',{name:'Display name'}).fill('Desktop tester');
    const view = app.waitForEvent('window',{ predicate:p=>p!==chrome, timeout:30000});
    await chrome.getByRole('button',{name:'Connect',exact:true}).click();
    const screening = await view;
    assert.equal(new URL(screening.url()).origin,new URL(base).origin);
    const isolated = await screening.evaluate(()=>({
      node:typeof require, process:typeof process, bridge:typeof window.afterglowDesktop
    }));
    assert.deepEqual(isolated,{node:'undefined',process:'undefined',bridge:'undefined'});
    await expect(screening.getByRole('heading',{name:'The screening room'})).toBeVisible();
    await expect(screening.locator('#userLabel')).toContainText('Desktop tester');
    await chrome.getByRole('button',{name:'Change server'}).click();
    await expect(chrome.getByRole('textbox',{name:'Server address'})).toHaveValue(new URL(base).origin);
    await chrome.getByRole('button',{name:'Close',exact:true}).click();
    await expect.poll(()=>chrome.isClosed()).toBe(true);
    console.log('Native window, address validation, real server connection, direct join, renderer isolation and change-server flow passed.'+(process.env.AG_TEST_NO_WM?' Maximize/minimize require an actual window manager.':' Maximize/restore/minimize also passed.'));
  } finally {await app.close().catch(()=>{});}
})().catch(err=>{console.error(err);process.exitCode=1;});

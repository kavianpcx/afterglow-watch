const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '@playwright/test');
const base = process.env.BASE_URL || 'http://127.0.0.1:18124';
const fixture = process.env.DEMO_VIDEO;
const transcodeFixture = process.env.TRANSCODE_VIDEO;
const dir = process.env.SCREENSHOT_DIR;
const wait = (fn,timeout=14000) => expect.poll(fn,{timeout});
async function postChat(page, text){
  await page.getByRole('textbox',{name:'Message',exact:true}).fill(text);
  await page.getByRole('button',{name:'Send message'}).click();
}
(async()=>{
  assert.ok(fixture,'Set DEMO_VIDEO to an H.264/AAC MP4 or WebM fixture');
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || undefined, args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const hostContext = await browser.newContext({ viewport:{width:1440,height:960}, permissions:['clipboard-read','clipboard-write'], serviceWorkers:'block' });
    const guestContext = await browser.newContext({ viewport:{width:390,height:844}, isMobile:true, deviceScaleFactor:1, hasTouch:true, serviceWorkers:'block' });
    const host = await hostContext.newPage(), guest = await guestContext.newPage();
    const errors=[];
    for (const page of [host,guest]) page.on('pageerror', e => { errors.push(e.message); console.error('Page error:', e.message); });
    await host.goto(base);
    assert.deepEqual(await host.evaluate(() => {const ids=[...document.querySelectorAll('[id]')].map(n=>n.id); return ids.filter((id,i)=>ids.indexOf(id)!==i);}), []);
    await expect(host.getByRole('button',{name:'Join watch party'})).toBeVisible();
    if (dir) {await fs.mkdir(dir,{recursive:true}); await host.screenshot({path:dir+'/lobby.png',animations:'disabled'});}
    await host.getByLabel('Your display name').fill('Nora');
    await host.getByRole('button',{name:'Join watch party'}).click();
    await expect(host.locator('#userLabel')).toHaveText('Nora · Room access');
    await host.getByRole('button',{name:'Copy server URL'}).click();
    const invite=await host.evaluate(()=>navigator.clipboard.readText());
    assert.equal(invite,new URL('/',base).href);
    await guest.goto(invite);
    const touchIcon = guest.locator('link[rel="apple-touch-icon"]');
    await expect(touchIcon).toHaveAttribute('href','/icon-192.png');
    assert.deepEqual(await touchIcon.evaluate(async link => {
      const icon = new Image();
      icon.src=link.href;
      await icon.decode();
      return [icon.naturalWidth,icon.naturalHeight];
    }),[192,192]);
    await guest.getByLabel('Your display name').fill('Jamie');
    await expect(guest.getByLabel('Room code',{exact:true})).toBeHidden();
    await guest.getByRole('button',{name:'Join watch party'}).click();
    await expect(guest.locator('#userLabel')).toHaveText('Jamie · Room access');
    await expect(host.locator('#memberCount')).toHaveText('2');
    await expect(guest.getByRole('button',{name:'Choose video'})).toBeVisible();
    await host.locator('#file').setInputFiles({name:'invalid.txt',mimeType:'text/plain',buffer:Buffer.from('bad')});
    await expect(host.locator('#roomNotice')).toContainText(/choose|support|video|file|accepts/i);
    const buff=await fs.readFile(fixture);
    const ext=fixture.endsWith('.webm')?'webm':'mp4';
    const chosen='Ember Horizon.'+ext;
    // Exercise the file drop surface, not only the upload API.
    await host.locator('#stage').evaluate((node,[bytes,name,ext])=>{
      const transfer=new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name,{type:'video/'+ext}));
      for(const type of ['dragenter','dragover','drop']) node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer}));
    },[buff.toString('base64'),chosen,ext]);
    await expect(host.locator('#roomNotice')).toContainText('Video ready');
    await expect(guest.locator('#mediaTitle')).toContainText('Ember Horizon');
    const metadata=p=>p.locator('video').evaluate(v=>({ready:v.readyState,duration:v.duration,error:v.error?.message,at:v.currentTime,paused:v.paused,src:v.currentSrc}));
    await wait(async()=> (await metadata(guest)).ready).toBeGreaterThanOrEqual(2);
    const guestVideo = await metadata(guest);
    const actualURL = guestVideo.src;
    const outsider=await browser.newContext(); const den=await outsider.request.get(actualURL,{headers:{range:'bytes=0-63'}});
    assert.equal(den.status(),401); await outsider.close();
    const range=await guestContext.request.get(actualURL,{headers:{range:'bytes=0-63'}});
    assert.equal(range.status(),206); assert.deepEqual(await range.body(),buff.subarray(0,64));
    await host.getByRole('button',{name:'Play for everyone'}).click();
    await expect(guest.locator('#playStatus')).toContainText(/Playing|Buffering/);
    const gate=guest.getByRole('button',{name:'Click to watch'});
    if (await gate.isVisible()) await gate.click();
    await wait(async()=>{const v=await metadata(guest);return !v.paused&&v.at>1;}).toBe(true);
    await wait(async()=>Math.abs((await metadata(guest)).at-(await metadata(host)).at)).toBeLessThan(.8);
    const drift = Math.abs((await metadata(guest)).at-(await metadata(host)).at);
    await guest.getByRole('button',{name:'Pause for everyone'}).click();
    await wait(async()=> (await metadata(host)).paused && (await metadata(guest)).paused).toBe(true);
    await guest.getByRole('slider',{name:'Seek for everyone'}).evaluate(el=>{
      el.value='6';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
    });
    await wait(async()=>Math.abs((await metadata(host)).at-6)).toBeLessThan(.3);
    await wait(async()=>Math.abs((await metadata(guest)).at-6)).toBeLessThan(.3);
    const hostMute=host.getByRole('button',{name:'Mute your video'});
    await hostMute.click();
    assert.equal(await host.locator('video').evaluate(v=>v.muted),true);
    assert.equal(await guest.locator('video').evaluate(v=>v.muted),false);
    await host.getByRole('button',{name:'Unmute your video'}).click();
    const testVolume=host.getByRole('slider',{name:'Your volume'});
    if (await testVolume.isVisible()) {
      await testVolume.press('End');
      await testVolume.press('ArrowLeft');
      await wait(async()=> (await host.locator('video').evaluate(v=>v.volume))).toBeLessThan(1);
      assert.equal(await guest.locator('video').evaluate(v=>v.volume),1);
    } else await expect(host.getByText('Use device volume')).toBeVisible();
    await postChat(host,'Welcome to movie night!');
    await expect(guest.getByText('Welcome to movie night!')).toBeVisible();
    await guest.getByRole('button',{name:'Choose emoji'}).click();
    await guest.getByRole('button',{name:'🍿',exact:true}).click();
    await guest.getByRole('button',{name:'Send message'}).click();
    await expect(host.getByRole('log').getByText('🍿',{exact:true})).toBeVisible();
    const getVersion = async()=> (await (await hostContext.request.get(base+'/api/config')).json()).version;
    const running = await getVersion();
    assert.match(running,/^[0-9]+\.[0-9]+\.[0-9]+$/);
    const [major,minor,patch]=running.split('.').map(Number);
    const mock = 'https://api.github.com/repos/kavianpcx/lanowatch/releases/latest';
    let latest = running, remoteStatus = 200;
    await host.route(mock, route=>route.fulfill({status:remoteStatus,json:{tag_name:'v'+latest,draft:false,prerelease:false},headers:{'access-control-allow-origin':'*'}}));
    const dialog = host.getByRole('dialog',{name:'Software updates'});
    async function checkUpdates(expected){
      await host.getByRole('button',{name:'Check for updates'}).click();
      await expect(dialog).toContainText(expected);
      await host.getByRole('button',{name:'Done'}).click();
    }
    await checkUpdates('Server: v'+running+'. You’re running the latest stable version.');
    latest = [major,minor,patch+1].join('.');
    await checkUpdates('Server: v'+running+'. v'+latest+' is available. The server administrator installs it. Reconnect to load the updated player.');
    remoteStatus = 503;
    await checkUpdates('Server: v'+running+'. I couldn’t check the latest release.');
    if (patch > 0) {
      remoteStatus = 200;
      latest = [major,minor,patch-1].join('.');
      await checkUpdates('Server: v'+running+'. Latest stable GitHub release: v'+latest+'.');
    }
    await host.route('**/api/config',route=>route.fulfill({status:503}));
    await checkUpdates('I couldn’t read this server’s version.');
    await host.unroute('**/api/config');
    await guestContext.setOffline(true);
    await expect(guest.locator('#connection')).toHaveText('Reconnecting…',{timeout:10000});
    await guestContext.setOffline(false);
    await expect(guest.locator('#connection')).toHaveText('Connected',{timeout:10000});
    await guest.reload();
    await expect(guest.locator('#userLabel')).toHaveText('Jamie · Room access');
    await wait(async()=>Math.abs((await metadata(guest)).at-6)).toBeLessThan(.3);
    assert.ok(await guest.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),'mobile layout has horizontal overflow');
    if(dir){
      await host.screenshot({path:dir+'/watch-room.png',animations:'disabled'});
      await guest.screenshot({path:dir+'/watch-mobile.png',animations:'disabled',fullPage:true});
    }
    if (transcodeFixture) {
      await host.locator('#file').setInputFiles(transcodeFixture);
      await expect(host.locator('#roomNotice')).toContainText('Video ready',{timeout:35000});
      await expect(guest.locator('#mediaTitle')).toContainText(/mkv/i);
      await wait(async()=> (await metadata(guest)).src === actualURL).toBe(false);
      await wait(async()=> (await metadata(guest)).ready).toBeGreaterThanOrEqual(2);
      const converted=(await metadata(guest)).src;
      assert.ok(converted && converted !== actualURL);
      const chunk = await guestContext.request.get(converted,{headers:{range:'bytes=0-63'}});
      assert.equal(chunk.status(),206);
      assert.match(chunk.headers()['content-type'],/^video\/mp4/);
      assert.equal((await chunk.body()).subarray(4,8).toString('ascii'),'ftyp');
    }
    await host.getByRole('button',{name:'Leave room'}).click();
    await expect(host.getByRole('button',{name:'Join watch party'})).toBeVisible();
    await expect(guest.locator('#userLabel')).toHaveText('Jamie · Room access');
    await guest.getByRole('button',{name:'Leave room'}).click();
    await expect(guest.getByRole('button',{name:'Join watch party'})).toBeVisible();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({joined:2,convertedMKV:Boolean(transcodeFixture),localObservedDriftSeconds:Number(drift.toFixed(3)),rangeStatus:range.status(),videoDurationSeconds:guestVideo.duration,mobileWidth:390,passed:['same default room from URL without a code','invalid file and drag/drop','real protected video and range bytes','shared play/pause/seek','local volume','emoji chat','reconnect and reload','GitHub release UI (mock)','remaining Direct member keeps media access']},null,2));
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exit(1);});

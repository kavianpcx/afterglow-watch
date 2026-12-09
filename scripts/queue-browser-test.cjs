const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '@playwright/test');
const base = process.env.BASE_URL || 'http://127.0.0.1:18124';
const fixture = process.env.DEMO_VIDEO;

(async () => {
  assert.ok(fixture, 'Set DEMO_VIDEO to a playable WebM or MP4 longer than eight seconds');
  const bytes = await fs.readFile(fixture);
  const ext = fixture.endsWith('.webm') ? 'webm' : 'mp4';
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || undefined});
  const metadata = p => p.locator('#video').evaluate(v => ({url:v.currentSrc,duration:v.duration,paused:v.paused,time:v.currentTime,ended:v.ended}));
  const button = (p,name) => p.getByRole('button',{name,exact:true});
  const select = (p,title) => p.locator('#file').setInputFiles({name:title+'.'+ext,mimeType:'video/'+ext,buffer:bytes});
  try {
    const host = await (await browser.newContext()).newPage();
    const guest = await (await browser.newContext({viewport:{width:390,height:750},hasTouch:true})).newPage();
    for (const [page,name] of [[host,'Nora'],[guest,'Rae']]) {
      await page.goto(base);
      await page.getByLabel('Your display name').fill(name);
      await button(page,'Join watch party').click();
    }
    await expect(host.locator('#memberCount')).toHaveText('2');
    await select(host,'Opening Film');
    await expect(guest.locator('#mediaTitle')).toHaveText('Opening Film.'+ext);
    await expect.poll(async()=>(await metadata(host)).duration).toBeGreaterThan(8);
    const first = (await metadata(host)).url;
    await button(host,'Fullscreen').click();
    await expect.poll(() => host.evaluate(()=>document.fullscreenElement?.id)).toBe('stage');
    await select(guest,'Queued Film');
    await expect(host.locator('#proposalToast')).toContainText('Rae suggested Queued Film');
    await expect(host.locator('#proposalToast')).toBeVisible();
    await expect(button(host,'Queue next')).toBeHidden();
    await expect(host.locator('#proposalToast')).toBeHidden({timeout:5000});
    await button(host,'Fullscreen').click();
    await expect(button(host,'Queue next')).toBeEnabled();
    await button(host,'Queue next').click();
    await expect(button(host,'Load queued video')).toBeVisible();
    assert.equal((await metadata(guest)).url,first);

    // In addition to exercising the authentic ended event, let the first
    // request fail in transit to verify the version-fenced retry path.
    let reports=0;
    await host.route('**/media-decision', route => {
      if(route.request().method()==='POST'&&route.request().postDataJSON().action==='finished'){
        reports++;
        if(reports===1)return route.abort();
      }
      return route.continue();
    });
    await button(host,'Play for everyone').click();
    await expect.poll(async()=> (await metadata(host)).paused).toBe(false);
    await host.locator('#video').evaluate(v=>v.dispatchEvent(new Event('ended')));
    assert.equal(reports,0,'synthetic ended event was reported');
    const end = (await metadata(host)).duration;
    await host.getByRole('slider',{name:'Seek for everyone'}).evaluate((el,val)=>{
      el.value=String(val);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
    },Math.max(1,end-2.5));
    await expect(host.locator('#mediaTitle')).toHaveText('Queued Film.'+ext,{timeout:13000});
    await expect(guest.locator('#mediaTitle')).toHaveText('Queued Film.'+ext);
    await expect.poll(async()=> (await metadata(host)).url).not.toBe(first);
    for(const page of [host,guest]){
      const video=await metadata(page);assert.equal(video.paused,true);assert.ok(video.time<.25);
      await expect(button(page,'Play for everyone')).toBeVisible();
    }
    assert.equal(reports,2,'each matching ended event should retry only the failed send');

    await select(host,'Immediate Replacement');
    await expect(button(guest,'Replace and play')).toBeEnabled();
    await button(guest,'Replace and play').click();
    for(const page of [host,guest]){
      await expect(page.locator('#mediaTitle')).toHaveText('Immediate Replacement.'+ext);
      const gate=button(page,'Click to watch');
      if(await gate.isVisible())await gate.click();
      await expect.poll(async()=> (await metadata(page)).paused).toBe(false);
    }
    await expect(button(host,'Pause for everyone')).toBeVisible();
    console.log(JSON.stringify({fullscreenToast:true,persistentSuggestionAfterExit:true,naturalEnd:true,reports,autoLoadedPaused:true,explicitReplaceAndPlay:true}));
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exit(1);});

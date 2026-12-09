const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '@playwright/test');

const origin = process.env.AG_TEST_SERVER;
const film = process.env.AG_CAPTION_VIDEO;
assert.ok(origin && film, 'Set AG_TEST_SERVER to a clean Direct server and AG_CAPTION_VIDEO to a test video');
const caption = { name:'Local Persian.srt', mimeType:'application/x-subrip', buffer:Buffer.from(
  '1\n00:00:00,000 --> 00:00:09,000\nسلام <img src="/should-never-request"> & دوستان\n',
)};
const vtt = { name:'Updated English.vtt', mimeType:'text/vtt', buffer:Buffer.from(
  'WEBVTT\n\n00:00:00.000 --> 00:00:09.000\nIndependent captions\n',
)};
const cc = page => page.getByRole('button', {name:'Subtitles (CC)'});
const track = page => page.getByLabel('Subtitle track');
const tracks = page => page.locator('#video').evaluate(video => [...video.textTracks].map(t => ({
  mode:t.mode, label:t.label, cues:[...t.cues||[]].map(cue => cue.text),
})));
const file = (page, fixture) => page.locator('#captionFile').setInputFiles(fixture);
const ready = page => page.locator('#video').evaluate(v => v.readyState >= 2);

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || undefined});
  try {
    const host = await browser.newPage({viewport:{width:1080,height:800}});
    const guest = await browser.newPage({viewport:{width:320,height:660},isMobile:true,hasTouch:true});
    const requests = [];
    let posts=0, shared=null;
    for(const page of [host,guest]) {
      page.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/subtitles')) posts++;});
      if(process.env.AG_CAPTIONS_REAL!=='1') await page.route(/\/subtitles(?:\?.*)?$/,async route=>{
        const url=new URL(route.request().url()), body=route.request().postDataJSON();
        if(route.request().method()==='POST') {
          assert.equal(shared,null);
          shared={...body,id:1};
          return route.fulfill({status:201,json:{id:1,title:shared.title,language:shared.language,type:shared.type}});
        }
        const current=await page.locator('#video').getAttribute('src');
        const version=Number(new URL(current).searchParams.get('v'));
        const matching=shared?.version===version?shared:null;
        const id=url.searchParams.get('id');
        if(id) {
          assert.equal(Number(url.searchParams.get('version')),version);
          return route.fulfill({status:matching?200:404,json:matching||{}});
        }
        return route.fulfill({status:200,json:{version,tracks:matching?[{id:1,title:matching.title,language:matching.language,type:matching.type}]:[]}});
      });
    }
    [host,guest].forEach(page => page.on('request', req => {
      if (/captions?\.(srt|vtt)|should-never-request/.test(req.url())) requests.push(req.url());
    }));
    for (const [page,name] of [[host,'Caption host'],[guest,'Caption guest']]) {
      await page.goto(origin);
      await page.getByLabel('Your display name').fill(name);
      await page.getByRole('button',{name:'Join watch party'}).click();
    }
    await host.locator('#file').setInputFiles(film);
    for(const page of [host,guest]) {
      await expect.poll(() => ready(page)).toBe(true);
      assert.equal(await page.locator('#captions').evaluate(cc => cc.nextElementSibling.id),'fullscreen');
    }
    await cc(host).click();
    await expect(track(host)).toHaveValue('off');
    const chosen = host.waitForEvent('filechooser');
    await host.getByRole('button',{name:'Open subtitle file'}).click();
    await (await chosen).setFiles(caption);
    await expect(track(host)).toHaveValue('local');
    const showing = (await tracks(host)).find(t => t.mode === 'showing');
    assert.match(showing.cues[0],/سلام.*&lt;img.*&amp;.*دوستان/);
    const safeText = await host.locator('#video').evaluate(video => {
      const fragment = [...video.textTracks].find(t => t.mode === 'showing').cues[0].getCueAsHTML();
      return {text:fragment.textContent,children:fragment.childElementCount};
    });
    assert.match(safeText.text,/<img src=/);
    assert.equal(safeText.children,0);
    assert.equal((await tracks(guest)).some(t=>t.mode==='showing'),false);
    await track(host).press('Escape');
    await expect(cc(host)).toBeFocused();
    await cc(guest).click();
    const fit = await guest.locator('#captionsPanel').evaluate(panel => {
      const r=panel.getBoundingClientRect(), stage=panel.closest('.stage').getBoundingClientRect();
      return r.left>=stage.left-1&&r.right<=stage.right+1&&r.top>=stage.top-1&&r.bottom<=stage.bottom+1;
    });
    assert.equal(fit,true,'subtitle panel must fit inside the player on a narrow phone');
    await file(guest,vtt);
    await expect(track(guest)).toHaveValue('local');
    assert.match((await tracks(guest))[0].cues[0],/Independent captions/);
    assert.match((await tracks(host))[0].cues[0],/سلام/);
    await track(guest).selectOption('off');
    assert.equal((await tracks(guest))[0].mode,'disabled');
    assert.equal((await tracks(host))[0].mode,'showing');
    assert.equal(posts,0,'opening a subtitle file must not share it');
    await cc(host).click();
    await host.getByText('Your subtitle settings',{exact:true}).click();
    await host.getByLabel('Text size').selectOption('large');
    await host.getByLabel('Text color').selectOption('yellow');
    await host.getByLabel('Timing offset (seconds)').fill('0.2');
    await host.getByLabel('Timing offset (seconds)').press('Tab');
    await host.getByLabel('Subtitle speed (×)').fill('1.5');
    await host.getByLabel('Subtitle speed (×)').press('Tab');
    const custom=await host.locator('#video').evaluate(v=>({size:v.dataset.captionSize,color:v.dataset.captionColor,start:v.textTracks[0].cues[0].startTime,end:v.textTracks[0].cues[0].endTime,saved:localStorage.getItem('afterglow-caption-speed')}));
    assert.deepEqual(custom,{size:'large',color:'yellow',start:.2,end:6.2,saved:'1.5'});
    assert.equal(await guest.locator('#video').getAttribute('data-caption-color'),'white');
    await host.getByText('Share this subtitle file…',{exact:true}).click();
    await host.getByLabel('Title for the room').fill('Persian test');
    await host.getByLabel('Language code (optional)').fill('fa');
    await host.getByRole('button',{name:'Share with room'}).click();
    await expect(host.getByText('Shared with this room.',{exact:false})).toBeVisible();
    assert.equal(posts,1);
    await expect(track(guest).locator('option').filter({hasText:'Room · Persian test (fa)'})).toHaveCount(1);
    await expect(track(guest)).toHaveValue('off');
    await track(guest).selectOption({label:'Room · Persian test (fa)'});
    await expect.poll(async()=> (await tracks(guest)).find(t=>t.mode==='showing')?.label).toBe('Room subtitles');
    assert.match((await tracks(guest)).find(t=>t.mode==='showing').cues[0],/سلام/);
    await host.getByRole('button',{name:'Play for everyone'}).click();
    await expect.poll(() => host.locator('#video').evaluate(v => v.textTracks[0].activeCues?.length)).toBe(1);

    // Replacing with the same filename still creates a new media version;
    // no old cue or per-file selection may leak to the next film.
    const before = await host.locator('#video').getAttribute('src');
    await host.locator('#file').setInputFiles(film);
    await expect(host.locator('#video')).not.toHaveAttribute('src',before);
    await cc(host).click();
    await expect(track(host)).toHaveValue('off');
    await expect(track(host).locator('option[value=local]')).toHaveCount(0);
    assert.equal((await tracks(host))[0].mode,'disabled');
    assert.deepEqual(requests,[]);
    console.log('Caption UI: local/shared SRT/VTT, explicit consent, timing/size/color, safety, viewer isolation, current film reset and 320px layout passed.');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });

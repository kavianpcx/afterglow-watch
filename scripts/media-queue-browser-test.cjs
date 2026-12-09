const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '@playwright/test');
const origin=process.env.AG_REMOTE_ORIGIN;
const fixture=process.env.AG_REMOTE_FIXTURE;
const mode=process.env.AG_REMOTE_MODE;
const source='https://media.example.test/fixture.webm?private=example';
const browserSide = async side => {
  const HOME=process.env[`AG_${side}_HOME`];
  return chromium.launch({
    executablePath:process.env.CHROMIUM,
    env:{...process.env,HOME,XDG_CONFIG_HOME:HOME+'/.config'},
    proxy:{server:process.env[`AG_${side}_PROXY`]},
    args:['--disable-dev-shm-usage','--disable-quic'],
  });
};
const getVideo = p=>p.locator('video').evaluate(v=>({url:v.currentSrc,paused:v.paused,time:v.currentTime,ready:v.readyState}));
const roomCount = p=>p.locator('#memberCount');
const button=(p,name)=>p.getByRole('button',{name});
const chooseLink=async (p,url=source)=>{
  if (!await p.locator('#videoURL').isVisible()) await p.getByText('Add video by link',{exact:true}).click();
  await p.locator('#videoURL').fill(url);
  await p.locator('#loadLink').click();
};
async function playFrom(p,pages) {
  await button(p,'Play for everyone').click();
  for(const q of pages) {
    const gate=button(q,'Click to watch');
    if(await gate.isVisible())await gate.click();
  }
  await expect.poll(async()=> (await Promise.all(pages.map(getVideo))).every(v=>!v.paused&&v.time>.3),{timeout:10000}).toBe(true);
}
(async()=>{
  const browsers=[];
  try {
    for(const side of ['HOST','GUEST','THIRD'])browsers.push(await browserSide(side));
    const total=Number(process.env.AG_VIEWERS||3);
    const contexts=await Promise.all(Array.from({length:total},(_,i)=>browsers[i%3].newContext({viewport:i===1?{width:390,height:700}:{width:1100,height:850},permissions:i===0?['clipboard-read','clipboard-write']:[],acceptDownloads:false,serviceWorkers:'block'})));
    const pages=await Promise.all(contexts.map(c=>c.newPage()));
    const [host,guest,third]=pages;
    const downloads=[],errors=[],external=[];
    pages.forEach(p=>{
      p.on('download',d=>downloads.push(d.suggestedFilename()));
      p.on('pageerror',err=>errors.push(err.message));
      p.on('request',req=>{if(req.url().startsWith('https://media.example.test'))external.push(req.resourceType());});
    });
    await Promise.all(pages.map(p=>p.goto(origin)));
    for(let i=0;i<pages.length;i++){
      await pages[i].getByLabel('Your display name').fill(['Jordan','Robin','Sam'][i] || 'Viewer '+(i+1));
    }
    if(mode==='direct'){
      for(const p of pages){
        await expect(p.getByRole('textbox',{name:'Room code'})).toBeHidden();
        await button(p,'Join watch party').click();
      }
    } else {
      await button(host,'Create room').click();
      await button(host,'Copy room code').click();
      const code=await host.evaluate(()=>navigator.clipboard.readText());
      assert.match(code,/^[A-Z2-7]{13}$/);
      for(const p of pages.slice(1)){
        await p.getByRole('textbox',{name:'Room code'}).fill(code);
        await button(p,'Join room').click();
      }
    }
    await expect(roomCount(host)).toHaveText(String(total));
    await host.locator('#file').setInputFiles(fixture);
    await expect.poll(async()=> (await Promise.all(pages.map(getVideo))).every(v=>v.ready>=2),{timeout:12000}).toBe(true);
    const prev=(await getVideo(host)).url;
    assert.equal(new URL(prev).origin,new URL(origin).origin);
    const cc=button(guest,'Subtitles (CC)');
    await expect(cc).toBeVisible();
    await cc.click();
    await guest.locator('#captionFile').setInputFiles({
      name:'fa-sample.srt',mimeType:'text/plain',
      buffer:Buffer.from('1\n00:00:00,000 --> 00:00:30,000\nزیرنویس آزمایشی\n'),
    });
    await expect(guest.locator('#captionTrack')).toHaveValue('local');
    assert.equal(await host.locator('#video').evaluate(v=>Array.from(v.textTracks).some(t=>t.mode==='showing')),false);
    assert.equal(await third.locator('#video').evaluate(v=>Array.from(v.textTracks).some(t=>t.mode==='showing')),false);
    await guest.getByText('Your subtitle settings',{exact:true}).click();
    await guest.locator('#captionsSize').selectOption('large');
    await guest.locator('#captionsColor').selectOption('yellow');
    await guest.locator('#captionsOffset').fill('0.5');
    await guest.locator('#captionsOffset').press('Tab');
    await guest.locator('#captionsSpeed').fill('1.25');
    await guest.locator('#captionsSpeed').press('Tab');
    await expect(guest.locator('#video')).toHaveAttribute('data-caption-color','yellow');
    await expect(host.locator('#video')).not.toHaveAttribute('data-caption-color','yellow');
    await guest.getByText('Share this subtitle file…',{exact:true}).click();
    await guest.locator('#captionShareLanguage').fill('fa');
    const sharedCaption = guest.waitForResponse(r => r.url().endsWith('/subtitles') && r.request().method()==='POST');
    await button(guest,'Share with room').click();
    assert.equal((await sharedCaption).status(),201);
    await button(third,'Subtitles (CC)').click();
    await expect(third.locator('#captionTrack option[value="room-1"]')).toHaveText(/Room · fa-sample/);
    await expect(third.locator('#captionTrack')).toHaveValue('off');
    await third.locator('#captionTrack').selectOption('room-1');
    await expect.poll(()=>third.locator('#video').evaluate(v=>Array.from(v.textTracks).some(t=>t.mode==='showing' && Array.from(t.cues||[]).some(c=>c.text==='زیرنویس آزمایشی')))).toBe(true);
    await button(third,'Subtitles (CC)').click();
    await cc.click();
    await playFrom(third,pages);
    await chooseLink(guest);
    const approve=host.locator('#approveVideo');
    const decline=host.locator('#rejectVideo');
    await expect(host.locator('#pendingNotice')).toBeVisible();
    await expect(third.locator('#pendingNotice')).toContainText('Robin');
    await expect(approve).toBeVisible();
    await expect(approve).toBeEnabled({timeout:12000});
    assert.equal((await getVideo(host)).url,prev);
    assert.equal((await getVideo(host)).paused,false);
    assert.equal((await getVideo(third)).url,prev);
    assert.equal(await host.getByText('private=example',{exact:false}).count(),0);
    await decline.click();
    await expect(approve).toBeHidden();
    assert.equal((await getVideo(third)).url,prev);
    await chooseLink(guest);
    await expect(approve).toBeEnabled({timeout:12000});
    const old=(await getVideo(third)).time;
    await expect.poll(async()=> (await getVideo(third)).time).toBeGreaterThan(old+.4);
    await expect(approve).toBeVisible();
    await host.locator('#queueVideo').click();
    await expect(approve).toHaveText(/(load|play) queued video/i);
    assert.equal((await getVideo(third)).url,prev);
    if (mode === 'shared') {
      const currentDuration=await host.locator('#video').evaluate(v=>v.duration);
      await host.getByRole('slider',{name:'Seek for everyone'}).evaluate((el,time)=>{
        el.value=String(time);
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
      },currentDuration-1.6);
    } else {
      await approve.click();
    }
    await expect.poll(async()=> (await Promise.all(pages.map(getVideo))).every(v=>v.url!==prev&&v.ready>=2&&v.paused),{timeout:20000}).toBe(true);
    const approved=(await getVideo(guest)).url;
    assert.equal(await guest.locator('#video').evaluate(v=>Array.from(v.textTracks).some(t=>t.mode==='showing')),false);

    assert.equal(new URL(approved).origin,new URL(origin).origin);
    await playFrom(host,pages);
    await button(third,'Pause for everyone').click();
    await expect.poll(async()=> (await Promise.all(pages.map(getVideo))).every(v=>v.paused)).toBe(true);
    await guest.locator('#removeVideo').click();
    const confirm=guest.locator('#confirmRemove');
    await expect(confirm).toBeVisible();
    const removed = guest.waitForResponse(r => r.url().endsWith('/media-decision') && r.request().method()==='POST');
    await confirm.click();
    const receipt=await removed;
    assert.equal(receipt.status(),200,await receipt.text());
    await expect(third.locator('#video')).not.toHaveAttribute('src',approved);
    await expect(third.locator('#mediaTitle')).toHaveText('No film queued');
    await chooseLink(host,'https://unlisted.example.test/video.webm');
    await expect(host.locator('#roomNotice')).toContainText(/server-approved host/i);
    await chooseLink(host);
    await expect(third.locator('#pendingNotice')).toContainText('Jordan');
    await expect.poll(async()=> (await Promise.all(pages.map(getVideo))).every(v=>v.ready>=2),{timeout:15000}).toBe(true);
    await playFrom(third,pages);
    assert.deepEqual(external,[]);
    assert.deepEqual(downloads,[]);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({mode,count:total,secureOriginal:true,fileUpload:true,linkedMediaFetchedByServer:true,declineKeepsCurrent:true,queuedWithoutInterruption:true,automaticallyLoadedAtEnd:mode==='shared',approvalRequired:true,sharedPlayAndPause:true,removeForAll:true,independentSubtitles:true,roomSubtitleSharedExplicitly:true,firstVideoMayComeFromLink:true,unlistedHostRejected:true,downloads:downloads.length}));
  } finally {await Promise.allSettled(browsers.map(b=>b.close()));}
})().catch(err=>{console.error(err);process.exitCode=1;});

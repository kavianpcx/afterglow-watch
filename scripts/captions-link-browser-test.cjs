const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '@playwright/test');
const server = process.env.AG_TEST_SERVER;
const film = process.env.AG_CAPTION_VIDEO;
const endpointPattern = /\/api\/rooms\/[A-Z2-7]{13}\/subtitles(?:\?.*)?$/;
const real=process.env.AG_CAPTIONS_REAL==='1';
const link='https://media.example.test/'+(real?'fixture':'subs')+'.vtt?private=confidential';
const vtt='WEBVTT\n\n00:00:00.000 --> 00:00:09.000\nسلام دوستان\n';
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || undefined});
  try {
    const host=await browser.newPage({viewport:{width:1080,height:800}});
    const guest=await browser.newPage({viewport:{width:320,height:660},isMobile:true,hasTouch:true});
    const posts=[];
    let imported=null;
    for(const [page,name] of [[host,'Link host'],[guest,'Link guest']]){
      if(real) page.on('request', request=>{if(request.method()==='POST'&&endpointPattern.test(request.url()))posts.push(request.postDataJSON());});
      else await page.route(endpointPattern,async route=>{
        const current=await page.locator('#video').getAttribute('src');
        const version=Number(new URL(current).searchParams.get('v'));
        const request=route.request(), url=new URL(request.url());
        if(request.method()==='POST'){
          const body=request.postDataJSON();
          posts.push(body);
          assert.equal(body.version,version);
          assert.equal(body.text,undefined);
          if(body.url!==link) return route.fulfill({status:400,json:{error:'That link is not on a server-approved host.'}});
          imported={version,id:1,title:body.title,language:body.language,type:'vtt'};
          await new Promise(resolve=>setTimeout(resolve,750));
          return route.fulfill({status:201,json:{id:1,title:body.title}});
        }
        const item=imported?.version===version?imported:null;
        if(url.searchParams.has('id')){
          assert.equal(Number(url.searchParams.get('version')),version);
          return route.fulfill({status:item?200:404,json:item?{...item,text:vtt}:{}});
        }
        return route.fulfill({status:200,json:{version,tracks:item?[item]:[]}});
      });
      await page.goto(server);
      await page.getByLabel('Your display name').fill(name);
      await page.getByRole('button',{name:'Join watch party'}).click();
    }
    await host.locator('#file').setInputFiles(film);
    for(const page of [host,guest]) {
      await expect.poll(()=>page.locator('video').evaluate(v=>v.readyState)).toBeGreaterThanOrEqual(2);
      await page.getByRole('button',{name:'Subtitles (CC)'}).click();
    }
    await host.getByText('Add subtitle by link',{exact:true}).click();
    const urlField=host.getByLabel('Subtitle file URL');
    const submit=host.getByRole('button',{name:'Import for room'});
    await urlField.fill('http://media.example.test/no.vtt');
    await submit.click();
    await expect(host.getByText('Enter a direct HTTPS subtitle file URL',{exact:false})).toBeVisible();
    assert.equal(posts.length,0);
    await urlField.fill('https://unlisted.example.test/no.vtt');
    await submit.click();
    await expect(host.getByText(/server-approved host/).filter({visible:true}).last()).toBeVisible();
    await urlField.fill(link);
    await host.locator('#captionLinkTitle').fill('Persian linked');
    await host.locator('#captionLinkLanguage').fill('fa');
    await submit.click();
    await expect(submit).toBeDisabled();
    await expect(host.getByText('Importing subtitles for this room…',{exact:true})).toBeVisible();
    await expect(host.getByText('Imported for this room.',{exact:false})).toBeVisible();
    await expect(urlField).toHaveValue('');
    assert.deepEqual(posts.at(-1),{version:posts[0].version,url:link,title:'Persian linked',language:'fa',type:''});
    const tracks=guest.getByLabel('Subtitle track');
    await expect(tracks.locator('option').filter({hasText:'Room · Persian linked (fa)'})).toHaveCount(1);
    await expect(tracks).toHaveValue('off');
    await tracks.selectOption({label:'Room · Persian linked (fa)'});
    await expect.poll(()=>guest.locator('video').evaluate(v=>[...v.textTracks].find(t=>t.mode==='showing')?.cues[0]?.text)).toBe(real?'زیرنویس از لینک':'سلام دوستان');
    assert.equal(await guest.getByText('confidential',{exact:false}).count(),0);
    const before=await host.locator('video').getAttribute('src');
    await host.locator('#file').setInputFiles(film);
    await expect(guest.locator('video')).not.toHaveAttribute('src',before);
    await expect(tracks).toHaveValue('off');
    await expect(tracks.locator('option').filter({hasText:'Room · Persian linked (fa)'})).toHaveCount(0);
    console.log('Subtitle-link UI: local validation, server rejection, loading, explicit share without exposing URL, independent activation and film reset passed.');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});

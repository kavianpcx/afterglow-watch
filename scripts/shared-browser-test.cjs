const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '@playwright/test');
const base = process.env.BASE_URL || 'http://127.0.0.1:18125';
(async () => {
  const b = await chromium.launch({executablePath:process.env.CHROMIUM || undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    let autoJoinRequests = 0;
    const viewers = [];
    for(let i=0;i<3;i++){
      const c=await b.newContext({permissions:['clipboard-read','clipboard-write'], viewport:{width:i===1?390:1100,height:840}});
      const p=await c.newPage();
      p.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/connect') autoJoinRequests++;});
      viewers.push(p);
    }
    const [host,guest,other]=viewers;
    await host.goto(base+'/?connect=1#name=Nora');
    await expect(host.getByRole('button',{name:'Create room',exact:true})).toBeVisible();
    assert.equal(new URL(host.url()).hash,'');
    await expect(host.getByLabel('Your display name')).toHaveValue('Nora');
    await host.getByRole('button',{name:'Create room',exact:true}).click();
    await expect(host.getByRole('heading',{name:'The screening room'})).toBeVisible();
    await host.getByRole('button',{name:'Copy room code',exact:true}).click();
    const code=await host.evaluate(()=>navigator.clipboard.readText());
    assert.match(code,/^[A-Z2-7]{13}$/);
    await host.getByRole('button',{name:'Copy server URL',exact:true}).click();
    const url=await host.evaluate(()=>navigator.clipboard.readText());
    assert.equal(url,new URL('/',base).href);
    await guest.goto(url+'?connect=1#name=Jamie');
    await expect(guest.getByRole('textbox',{name:'Room code'})).toBeVisible();
    await guest.getByRole('textbox',{name:'Room code'}).fill(code.toLowerCase());
    await guest.getByRole('button',{name:'Join room',exact:true}).click();
    await expect(guest.locator('#userLabel')).toHaveText('Jamie');
    await expect(host.locator('#memberCount')).toHaveText('2');
    await other.goto(base);
    await expect(other.getByRole('button',{name:'Create room',exact:true})).toBeVisible();
    await other.getByLabel('Your display name').fill('Different room');
    await other.getByRole('button',{name:'Create room',exact:true}).click();
    await expect(other.locator('#userLabel')).toContainText('Different room');
    await expect(other.locator('#memberCount')).toHaveText('1');
    await host.getByRole('textbox',{name:'Message',exact:true}).fill('Only the first room can see this');
    await host.getByRole('button',{name:'Send message'}).click();
    await expect(guest.getByRole('log')).toContainText('Only the first room can see this');
    await expect(other.getByRole('log')).not.toContainText('Only the first room can see this');
    await expect(host.getByRole('log')).toHaveCSS('scrollbar-color','rgb(166, 124, 140) rgb(33, 26, 35)');
    await host.getByRole('button',{name:'Leave room',exact:true}).click();
    await expect(guest.getByRole('log')).toContainText('Only the first room can see this');
    await guest.getByRole('button',{name:'Leave room',exact:true}).click();
    await expect(guest.getByRole('button',{name:'Create room',exact:true})).toBeVisible();
    await guest.getByRole('textbox',{name:'Room code'}).fill(code);
    await guest.getByRole('button',{name:'Join room',exact:true}).click();
    await expect(guest.getByRole('button',{name:'Create room',exact:true})).toBeVisible();
    await expect(guest.getByRole('textbox',{name:'Room code'})).toHaveAttribute('aria-invalid','true');
    await guest.getByRole('button',{name:'Create room',exact:true}).click();
    await expect(guest.getByRole('log')).toBeVisible();
    await expect(guest.getByRole('log')).not.toContainText('Only the first room can see this');
    assert.equal(autoJoinRequests,0);
    console.log('Shared mode: no automatic direct entry, room created, URL and code copied separately, lowercase code works; two rooms and their chat are isolated.');
  }finally{await b.close();}
})().catch(err=>{console.error(err);process.exit(1);});

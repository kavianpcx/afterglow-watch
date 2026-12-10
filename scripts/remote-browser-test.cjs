const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '@playwright/test');

const origin = process.env.AG_REMOTE_ORIGIN;
const fixture = process.env.AG_REMOTE_FIXTURE;
const mode = process.env.AG_REMOTE_MODE;
const wait = (fn, timeout = 12000) => expect.poll(fn, { timeout });

async function browserFor(side) {
  const HOME = process.env[`AG_${side}_HOME`];
  return chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    env: { ...process.env, HOME, XDG_CONFIG_HOME: HOME + '/.config' },
    proxy: { server: process.env[`AG_${side}_PROXY`] },
    args: ['--disable-dev-shm-usage', '--disable-quic'],
  });
}

function media(page) {
  return page.locator('video').evaluate(v => ({
    ready: v.readyState, paused: v.paused, time: v.currentTime,
    duration: v.duration, url: v.currentSrc,
  }));
}
async function seek(page, seconds) {
  await page.getByRole('slider', { name: 'Seek for everyone' }).evaluate((el, t) => {
    el.value = String(t);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, seconds);
}
async function position(host, guest, target) {
  await wait(async () => {
    const [a, b] = await Promise.all([media(host), media(guest)]);
    return Math.max(Math.abs(a.time - target), Math.abs(b.time - target));
  }).toBeLessThan(.35);
}

(async () => {
  assert.match(origin, /^https:\/\/watch\.afterglow\.test:\d+\/$/);
  const a = await browserFor('HOST');
  let b;
  try {
    b = await browserFor('GUEST');
    const ax = await a.newContext({ viewport: { width: 1200, height: 900 }, permissions: ['clipboard-read','clipboard-write'], serviceWorkers: 'block' });
    const bx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', acceptDownloads: false });
    const host = await ax.newPage(), guest = await bx.newPage();
    const browserErrors = [];
    let guestDownloads = 0;
    for (const p of [host, guest]) p.on('pageerror', e => browserErrors.push(e.message));
    guest.on('download', () => guestDownloads++);
    await Promise.all([host.goto(origin), guest.goto(origin)]);
    for (const p of [host, guest]) {
      assert.equal(await p.evaluate(() => isSecureContext), true);
      assert.equal(new URL(p.url()).protocol, 'https:');
    }
    await host.getByLabel('Your display name').fill('House A');
    await guest.getByLabel('Your display name').fill('House B');
    if (mode === 'shared') {
      await host.getByRole('button', { name: 'Create room', exact: true }).click();
      await host.getByRole('button', { name: 'Copy room code', exact: true }).click();
      const code = await host.evaluate(() => navigator.clipboard.readText());
      assert.match(code, /^[A-Z2-7]{13}$/);
      await guest.getByRole('textbox', { name: 'Room code' }).fill(code);
      await guest.getByRole('button', { name: 'Join room', exact: true }).click();
    } else {
      await host.getByRole('button', { name: 'Join watch party' }).click();
      await expect(host.locator('#userLabel')).toHaveText(mode === 'shared' ? 'House A · Host' : 'House A · Room access');
      await expect(guest.getByRole('textbox', { name: 'Room code' })).toBeHidden();
      await guest.getByRole('button', { name: 'Join watch party' }).click();
    }
    await expect(host.locator('#userLabel')).toHaveText(mode === 'shared' ? 'House A · Host' : 'House A · Room access');
    await expect(guest.locator('#userLabel')).toHaveText(mode === 'shared' ? 'House B' : 'House B · Room access');
    await expect(host.locator('#memberCount')).toHaveText('2');
    await host.getByRole('button', { name: 'Copy server URL' }).click();
    assert.equal(await host.evaluate(() => navigator.clipboard.readText()), origin);
    assert.ok((await ax.cookies()).some(c => c.name === 'afterglow_session' && c.secure && c.httpOnly));
    assert.ok((await bx.cookies()).some(c => c.name === 'afterglow_session' && c.secure && c.httpOnly));
    if (mode === 'shared') await expect(guest.getByRole('button', { name: 'Choose video' })).toBeHidden();
    else await expect(guest.getByRole('button', { name: 'Choose video' })).toBeVisible();

    // Real File input, not a forged upload API. Observe the guest media
    // element's own range request, separately from the known-slice probe.
    const nativeRange = guest.waitForResponse(
      r => r.status() === 206 && r.request().resourceType() === 'media' && /\/media\?/.test(r.url()),
      { timeout: 20000 },
    );
    await host.locator('#file').setInputFiles(fixture);
    await expect(host.locator('#roomNotice')).toContainText('Video ready');
    const r = await nativeRange;
    assert.equal(new URL(r.url()).origin, new URL(origin).origin);
    assert.match(r.headers()['content-range'], /^bytes \d+-\d+\/\d+$/);
    await wait(async () => (await media(guest)).ready).toBeGreaterThanOrEqual(2);
    const record = await media(guest);
    assert.ok(record.duration > 42 && record.duration < 45, `duration: ${record.duration}`);
    const exact = await guest.evaluate(async url => {
      const result = await fetch(url, { credentials: 'same-origin', headers: { Range: 'bytes=120-183' } });
      return { status: result.status, array: [...new Uint8Array(await result.arrayBuffer())] };
    }, record.url);
    assert.equal(exact.status, 206);
    assert.deepEqual(Buffer.from(exact.array), (await fs.readFile(fixture)).subarray(120,184));

    await host.getByRole('button', { name: 'Play for everyone' }).click();
    const gate = guest.getByRole('button', { name: 'Click to watch' });
    if (await gate.isVisible()) await gate.click();
    await wait(async () => {
      const [x,y] = await Promise.all([media(host), media(guest)]);
      return !x.paused && !y.paused && x.time > 1 && y.time > 1;
    }).toBe(true);
    const differences = [];
    for (let i = 0; i < 5; i++) {
      const [x,y] = await Promise.all([media(host), media(guest)]);
      differences.push(Math.abs(x.time-y.time));
      await new Promise(resolve => setTimeout(resolve, 210));
    }
    assert.ok(Math.max(...differences) < .9, `drift seconds: ${differences}`);
    await guest.getByRole('button', { name: 'Pause for everyone' }).click();
    await wait(async () => {
      const [x,y] = await Promise.all([media(host), media(guest)]);
      return x.paused && y.paused;
    }).toBe(true);
    await seek(host, 14);
    await position(host, guest, 14);
    await guest.getByRole('button', { name: 'Forward 10 seconds' }).click();
    await position(host, guest, 24);
    await host.getByRole('button', { name: 'Back 10 seconds' }).click();
    await position(host, guest, 14);
    await guest.getByRole('button', { name: 'Back 10 seconds' }).click();
    await position(host, guest, 4);
    await host.getByRole('button', { name: 'Back 10 seconds' }).click();
    await position(host, guest, 0);
    await seek(host, 40);
    await position(host, guest, 40);
    await guest.getByRole('button', { name: 'Forward 10 seconds' }).click();
    await position(host, guest, record.duration);
    assert.equal(guestDownloads, 0);
    assert.deepEqual(browserErrors, []);
    console.log(JSON.stringify({ mode, secureBrowserContexts: 2, nativeMediaRange: r.status(),
      exactRangeBytes: 64, maxSampledDriftSeconds: Number(Math.max(...differences).toFixed(3)),
      sharedSkipsAndBounds: true, guestDownloadEvents: guestDownloads }));
  } finally {
    await Promise.allSettled([a.close(), b?.close()]);
  }
})().catch(err => { console.error(err); process.exitCode = 1; });

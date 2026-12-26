// The whole console in a real browser: a TV, five phones, and the real games in their frames. Nobody scans twice.
// Needs the built games beside this folder: ../couch-tennis/dist, ../cut-a-record/dist and ../good-sports/dist. Build this site first.
// usage: node test/console.mjs [party] [relay]     party: Good Sports, which has a run of its own. relay: a network where devices can't talk directly
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2' }, missing = [];
async function site(folder, port) {
  await new Promise((r) => http.createServer(async (req, res) => {
    let p = new URL(req.url, 'http://x').pathname; if (p === '/') p = '/index.html'; else if (!extname(p)) p += '.html';
    try { const f = await readFile(join(folder, p)); res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' }); res.end(f); } catch { missing.push(p); res.writeHead(404); res.end(); }
  }).listen(port, r));
  return `http://localhost:${port}`;
}
const party = process.argv.includes('party'), far = process.argv.includes('relay'), PORT = 4320 + (party ? 10 : 0) + (far ? 20 : 0), SITE = `http://localhost:${PORT}`;
process.env.COUCH_TENNIS = await site('../couch-tennis/dist', PORT + 1); process.env.CUT_A_RECORD = await site('../cut-a-record/dist', PORT + 2); process.env.GOOD_SPORTS = await site('../good-sports/dist', PORT + 3); process.env.PORT = PORT;
await import('../dev.mjs');
mkdirSync('test-output', { recursive: true });

const { chromium, devices } = createRequire('/')('playwright'), rest = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const until = async (what, f, ms = 30_000) => { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out: ' + what); await rest(50); } };
let broken = 0; const watch = (p, name) => { p.on('pageerror', (e) => { broken++; console.error(name, 'PAGE ERROR', e.message); }); return p; };
const shoot = (p, name) => p.screenshot({ path: `test-output/${name}.png` });
const block = far ? 'delete window.RTCPeerConnection;' : '';
async function phone(name) {
  const c = await browser.newContext({ ...devices['iPhone 14'], deviceScaleFactor: 1 });
  // An iPhone tells about its motion only after it was asked in a tap, once for the whole site.
  await c.addInitScript(`${block} { const ok = () => top.allowed ||= navigator.userActivation.isActive; for (const E of [DeviceMotionEvent, DeviceOrientationEvent]) E.requestPermission = async () => { top.asked = (top.asked || 0) + 1; if (!ok()) throw new Error('needs a user gesture'); return 'granted'; };
    let on = 0; const add = window.addEventListener; window.addEventListener = function (t, ...a) { if (t === 'devicemotion' && !on++) setInterval(() => { if (!top.allowed) return; const l = Math.random() * .05; window.dispatchEvent(new DeviceMotionEvent('devicemotion', { acceleration: { x: l, y: 0, z: 0 }, accelerationIncludingGravity: { x: l, y: -1.4, z: -9.7 }, rotationRate: { alpha: l, beta: 0, gamma: 0 }, interval: 16 })); window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 200 + l, beta: 8, gamma: 0 })); }, 30); return add.call(this, t, ...a); }; }`);
  const p = watch(await c.newPage(), name); p.scans = 0; return p;
}
const inside = (p, game) => p.frames().find((f) => f.url().includes(`/${game}/`)), seats = (tv) => inside(tv, 'couch-tennis').evaluate(() => window.__tv.room.seated().filter((p) => p.here).length);
const view = (p) => p.evaluate(() => document.body.dataset.view), took = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); if (far) await ctx.addInitScript(block);
  const tv = watch(await ctx.newPage(), 'tv'); await tv.goto(SITE); const code = await until('a code', () => tv.locator('#code').textContent());
  const [a, b, c] = [await phone('phone a'), await phone('phone b'), await phone('phone c')];
  const enter = async (p) => { await p.goto(`${SITE}/${code}`); await p.tap('#join'); await until('the remote', async () => (await view(p)) !== 'join' && (await view(p)) !== 'away'); };
  await enter(a); await enter(b); await until('two plugs', () => tv.evaluate(() => document.querySelectorAll('#ports .in').length === 2));
  await rest(400); await shoot(tv, 'tv-shelf'); await shoot(a, 'phone-remote'); console.log('two phones are in');

  if (party) await sports(); else await others();
  async function others() {
  await b.tap('#next'); await until('the shelf moves', async () => (await tv.locator('#title').textContent()) === 'Cut a Record'); await b.tap('#prev'); await until('and back', async () => (await a.locator('#title').textContent()) === 'Couch Tennis');
  await tv.locator('#full').click(); await until('full screen', () => tv.evaluate(() => !!document.fullscreenElement)); console.log('a phone moves the shelf; the TV is in full screen');

  let t = Date.now(); await a.tap('#play'); for (const p of [a, b]) { await until('the game on the phone', async () => inside(p, 'couch-tennis')); }
  for (const p of [a, b]) { const f = inside(p, 'couch-tennis'); await f.getByRole('button', { name: 'Touch the screen' }).tap(); await f.getByRole('button', { name: 'Join', exact: true }).tap(); }
  await until('two players', async () => (await seats(tv)) === 2, 45_000); console.log(`tennis has both players after ${took(t)}`); await rest(2500); await shoot(tv, 'tv-tennis'); await shoot(a, 'phone-tennis');

  await enter(c); await until('a third', async () => inside(c, 'couch-tennis')); console.log('a phone that comes later lands in the game');
  await inside(b, 'couch-tennis').getByRole('button', { name: 'Settings' }).tap(); await inside(b, 'couch-tennis').getByRole('button', { name: 'All games' }).tap(); await b.locator('#sure').waitFor(); await rest(200); await shoot(b, 'phone-sure'); await b.tap('#yes');
  for (const p of [a, b, c]) await until('the remote again', async () => (await view(p)) === 'remote' && !(await p.locator('#stage iframe').count())); await until('the shelf', () => tv.evaluate(() => document.querySelector('#stage').hidden && !document.body.classList.contains('busy'))); assert.ok(await tv.evaluate(() => !!document.fullscreenElement), 'still in full screen'); console.log('one phone leads everybody back to the shelf');

  await b.tap('#next'); await until('the other game', async () => (await b.locator('#title').textContent()) === 'Cut a Record'); t = Date.now(); await b.tap('#play');
  await until('the sword is on by itself', async () => ['aim', 'menu'].includes(await inside(b, 'cut-a-record').evaluate(() => document.body.dataset.view)), 45_000); assert.equal(await view(a), 'wait'); assert.equal(await view(c), 'wait'); console.log(`the record game has a sword after ${took(t)}, without a tap`);
  await inside(b, 'cut-a-record').locator('#aim').tap(); await until('aimed', async () => (await inside(b, 'cut-a-record').evaluate(() => document.body.dataset.view)) === 'menu'); await rest(1500); await shoot(tv, 'tv-record'); await shoot(b, 'phone-record'); await shoot(a, 'phone-wait');
  assert.equal(await inside(tv, 'cut-a-record').evaluate(() => document.body.dataset.link), 'yes');
  await a.tap('#take'); await until('the sword changes hands', async () => inside(a, 'cut-a-record') && (await view(b)) === 'wait'); await until('a is linked', async () => ['aim', 'menu'].includes(await inside(a, 'cut-a-record').evaluate(() => document.body.dataset.view))); console.log('another phone takes over');
  await tv.keyboard.press('Tab'); await inside(tv, 'cut-a-record').locator('#library').click(); await until('the shelf', async () => (await view(a)) === 'remote' && (await tv.evaluate(() => !document.body.classList.contains('busy'))));

  await a.tap('#prev'); await rest(300); t = Date.now(); await a.tap('#play'); await until('all three play tennis again', async () => (await seats(tv)) >= 2, 45_000); console.log(`back in tennis after ${took(t)}, nobody chose anything again`);
  assert.ok(await tv.evaluate(() => !!document.fullscreenElement));
  await tv.reload(); await until('the phones are back after a refresh of the TV', async () => (await tv.evaluate(() => document.querySelectorAll('#ports .in:not(.away)').length)) === 3 && (await view(b)) === 'remote'); console.log('a refresh of the TV keeps everybody');
  await c.close(); await until('a phone that leaves is gone', async () => (await tv.evaluate(() => document.querySelectorAll('#ports .in:not(.away)').length)) === 2);
  }
  async function sports() {
  // Drawing in 3D is slow without a graphics card, so the TV is small except for its pictures
  const small = { width: 640, height: 360 }, large = async (name) => { await tv.setViewportSize({ width: 1280, height: 720 }); await rest(900); await shoot(tv, name); await tv.setViewportSize(small); };
  await enter(c);
  // Good Sports: four places, and everybody makes a person once
  const game = (p) => inside(p, 'good-sports'), pad = (p) => game(p).evaluate(() => (document.body.classList.contains('in') ? /is-(\w+)/.exec(document.querySelector('.pad-stage').className)[1] : 'join')), says = (p, text) => until(`"${text}" on a phone`, async () => (await game(p).locator('.pad-stage').textContent()).includes(text), 45_000);
  const here = () => game(tv).evaluate(() => window.oso.app.room.players.filter((q) => q.here && !q.gone).map((q) => q.name).join());
  const [d, e] = [await phone('phone d'), await phone('phone e')]; for (const name of ['Cut a Record', 'Good Sports']) { await a.tap('#next'); await until(name, async () => (await a.locator('#title').textContent()) === name); } await until('the party on the shelf', async () => (await a.locator('#title').textContent()) === 'Good Sports'); await rest(400); await shoot(tv, 'tv-shelf-party'); await shoot(a, 'phone-shelf-party'); await tv.setViewportSize(small); let t = Date.now(); await a.tap('#play'); await enter(d);
  for (const [p, name] of [[a, 'Mum'], [b, 'Leo'], [c, 'Mia'], [d, 'Grandpa']]) { await until('a form', async () => game(p).locator('#name').isVisible(), 45_000); if (p === a) await shoot(a, 'phone-party-name'); assert.ok(!(await game(p).locator('#code').isVisible()), 'nobody types a code'); await game(p).fill('#name', name); await game(p).locator('#join button').tap(); await until('the maker', async () => (await pad(p)) === 'maker'); await rest(400); await game(p).locator('.maker-done').tap(); await until('a person', async () => (await pad(p)) === 'cards'); }
  assert.equal(await here(), 'Mum,Leo,Mia,Grandpa'); console.log(`four people are at the party after ${took(t)}`); await rest(1500); await large('tv-party'); await shoot(a, 'phone-party');
  await enter(e); await until('the fifth waits', async () => (await view(e)) === 'wait'); assert.ok(!(await e.locator('#take').isVisible()), 'nobody is thrown out'); await shoot(e, 'phone-party-wait');
  await d.close(); await until('the fifth gets the free place', async () => !!game(e)); await until('its form', async () => game(e).locator('#name').isVisible()); await game(e).fill('#name', 'Nan'); await game(e).locator('#join button').tap(); await until('Nan is in', async () => (await here()).includes('Nan')); console.log('a fifth phone gets the place of one that left');
  await until('the maker', async () => (await pad(e)) === 'maker'); await rest(400); await game(e).locator('.maker-done').tap();
  await game(a).locator('[data-n="0"]').tap(); await says(a, 'What shall we play'); await rest(2500); await large('tv-party-menu'); await shoot(a, 'phone-party-menu');
  await game(a).locator('[data-n="3"]').tap(); await says(a, 'Pick a mini game'); await rest(400); await game(a).locator('[data-n="0"]').tap(); for (const p of [a, b, c, e]) { await says(p, 'Ready'); await game(p).locator('.pad-stage').tap(); }
  await until('a mini game', async () => game(tv).evaluate(() => window.oso.app.sim?.t > 1), 60_000); await large('tv-party-game'); assert.deepEqual(await game(tv).evaluate(() => window.oso.app.seats.filter((s) => s.player?.here).length), 4); console.log('all four play a mini game');
  await game(b).locator('.pad-pause').tap(); await says(a, 'Paused'); await rest(400); await game(a).locator('[data-n="2"]').tap(); await says(a, 'What shall we play'); await rest(400); await game(a).locator('[data-n="7"]').tap();
  await until('the shelf', async () => (await view(a)) === 'remote' && (await tv.evaluate(() => !document.body.classList.contains('busy')))); t = Date.now(); await b.tap('#play'); await until('everybody is back', async () => (await here()).split(',').length === 4, 45_000); for (const p of [a, b, c, e]) await until('their person', async () => (await pad(p)) === 'cards'); console.log(`everybody has their person again after ${took(t)}, without a tap`);
  await game(tv).getByRole('button', { name: 'All games' }).click(); await until('the shelf', async () => (await view(a)) === 'remote' && (await tv.evaluate(() => !document.body.classList.contains('busy')))); await e.close(); await until('three are left', async () => (await tv.evaluate(() => document.querySelectorAll('#ports .in:not(.away)').length)) === 3);
  }
  assert.deepEqual(missing, [], 'every file was found'); assert.equal(broken, 0, 'no page broke'); console.log('\nAll good.');
} catch (e) { console.error('FAILED', e.message, missing); for (const [i, p] of browser.contexts().flatMap((x) => x.pages()).entries()) await shoot(p, `failed-${i}`).catch(() => {}); process.exitCode = 1; }
await browser.close(); process.exit();

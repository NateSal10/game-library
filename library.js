// The library: a shelf of cartridges, the television that shows the one you hold, and the slot it goes into.
// The games themselves are listed in games.json.
const $ = id => document.getElementById(id);
const games = await (await fetch('games.json')).json();
const onPhone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
const calm = matchMedia('(prefers-reduced-motion: reduce)'), framed = self !== top;
const recall = k => { try { return localStorage.getItem('library.' + k); } catch { return null; } };
const keep = (k, v) => { try { localStorage.setItem('library.' + k, v); } catch { /* private window: forget it */ } };
let now = Math.max(0, games.findIndex(g => g.id === recall('game'))), busy = false;

/* ---------- sound, made in code ---------- */
let audio, loud = recall('sound') !== 'off';
function tone(freq, at = 0, long = .08, type = 'square', vol = .05, to = freq) {
  if (!loud) return;
  audio ??= new AudioContext();
  if (audio.state === 'suspended') audio.resume();
  const t = audio.currentTime + at, o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(to, t + long);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + long);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + long);
}
const sounds = {
  move: () => { tone(392, 0, .05); tone(587, .045, .07); },
  edge: () => tone(130, 0, .09),
  slotIn: () => { tone(190, 0, .13, 'triangle', .4, 48); tone(90, .05, .12, 'square', .06, 40); },
  start: () => [392, 523, 659, 1047].forEach((f, i) => tone(f, i * .075, i === 3 ? .45 : .1)),
};
const tellSound = () => { $('sound').textContent = loud ? 'Sound on' : 'Sound off'; $('sound').setAttribute('aria-pressed', loud); };
$('sound').onclick = () => { loud = !loud; keep('sound', loud ? 'on' : 'off'); tellSound(); sounds.move(); };
tellSound();

/* ---------- the shelf ---------- */
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const carts = games.map((g, i) => {
  const cart = el('button', { className: 'cart', type: 'button' }, el('span', { className: 'label' }, el('img', { src: g.picture, alt: '' }), el('b', { textContent: g.title })));
  cart.style.setProperty('--c', g.color);
  cart.onclick = () => i === now ? play() : pick(i);
  return cart;
});
$('shelf').append(...carts.map(c => el('li', {}, c)), el('li', {}, el('div', { className: 'gap', textContent: 'Room for the next game' })));

const svg = (box, d, off) => `<svg viewBox="0 0 ${box}" class="${off ? 'no' : ''}"><path d="${d}"/></svg>`;
const PERSON = 'M10 1a6 6 0 1 1 0 12a6 6 0 0 1 0-12zM0 32v-9a8 8 0 0 1 8-8h4a8 8 0 0 1 8 8v9z';
const TV = 'M2 3h34a2 2 0 0 1 2 2v20a2 2 0 0 1-2 2H24v3h5v2H9v-2h5v-3H2a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM4 7v16h30V7z', PHONE = 'M3 3h12a3 3 0 0 1 3 3v23a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM3 7v18h12V7z';

function show() {
  const g = games[now], [from, to] = g.players, needs = onPhone && g.phone || g;
  $('picture').src = g.picture; $('title').textContent = g.title; $('line').textContent = g.line;
  $('people').innerHTML = [1, 2, 3, 4].map(n => svg('20 32', PERSON, n > to)).join('');
  $('players').textContent = to === 1 ? '1 player' : from === to ? `${to} players` : `${from} to ${to} players`;
  $('gear').innerHTML = svg('38 32', TV) + svg('18 32', PHONE);
  $('needs').textContent = needs.needs;
  $('play').textContent = onPhone && g.phone?.button || 'Play'; $('play').href = g.url;
  if (framed) $('play').target = '_blank';
  $('made').textContent = g.by ? `Made by ${g.by}` : '';
  carts.forEach((c, i) => c.setAttribute('aria-current', i === now));
  $('knobs').style.setProperty('--turn', `${20 + now * 40}deg`);
}

const snow = $('static').getContext('2d'), grain = snow.createImageData(160, 90);
let tuned;
function tune(ms) {
  if (calm.matches) return;
  for (let i = 0; i < grain.data.length; i += 4) { const v = Math.random() * 235; grain.data.set([v, v, v, 255], i); }
  snow.putImageData(grain, 0, 0);
  $('screen').classList.remove('tuning'); void $('screen').offsetWidth; $('screen').classList.add('tuning');
  clearTimeout(tuned); tuned = setTimeout(() => $('screen').classList.remove('tuning'), ms);
}

// Brings the chosen cartridge to the middle of a long shelf.
function reach(behavior) { const c = carts[now].parentElement; $('shelf').scrollTo({ left: c.offsetLeft - $('shelf').offsetLeft + c.offsetWidth / 2 - $('shelf').clientWidth / 2, behavior }); }

function pick(i) {
  if (busy || i === now) return;
  if (i < 0 || i >= games.length) return sounds.edge();
  now = i; keep('game', games[i].id); show(); tune(150); sounds.move();
  carts[i].focus({ preventScroll: true }); reach(calm.matches ? 'auto' : 'smooth');
}

/* ---------- playing: the cartridge goes in, the light comes on, the picture fills the room ---------- */
// The cartridge flies to a spot above the slot, then sinks: what is below the slot's edge is cut off.
async function insert(cart) {
  $('set').scrollIntoView({ block: 'nearest' });
  const a = cart.getBoundingClientRect(), s = $('slot').getBoundingClientRect(), k = s.width * .92 / a.width;
  const x = s.left + s.width * .04, y = s.top + s.height / 2 - a.height * k;
  const fly = cart.cloneNode(true); fly.classList.add('flying'); fly.style.left = fly.style.top = 0;
  document.body.append(fly); cart.classList.add('out');
  const at = (px, py, scale) => `translate(${px}px, ${py}px) scale(${scale})`;
  await fly.animate([{ transform: at(a.left, a.top, 1) }, { transform: at(x, y - a.height * k * .18, k) }], { duration: 380, easing: 'cubic-bezier(.3, .1, .2, 1)', fill: 'forwards' }).finished;
  sounds.slotIn();
  const deep = .8;
  await fly.animate([{ transform: at(x, y - a.height * k * .18, k), clipPath: 'inset(0 0 0 0)' }, { transform: at(x, y, k), clipPath: 'inset(0 0 0 0)', offset: .18 }, { transform: at(x, y + a.height * k * deep, k), clipPath: `inset(0 0 ${deep * 100}% 0)` }], { duration: 230, easing: 'ease-in', fill: 'forwards' }).finished;
}
async function zoom(g) {
  const r = $('screen').getBoundingClientRect(), z = $('zoom');
  z.style.backgroundImage = `url("${g.picture}")`; z.classList.add('go');
  await z.animate([{ inset: `${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px`, borderRadius: '3vw' }, { inset: '0', borderRadius: '0' }], { duration: 420, easing: 'cubic-bezier(.6, 0, .2, 1)', fill: 'forwards' }).finished;
}
function rest() {
  busy = false; document.body.classList.remove('busy', 'on'); $('zoom').classList.remove('go');
  $('zoom').getAnimations().forEach(a => a.cancel());
  document.querySelectorAll('.flying').forEach(f => f.remove()); carts.forEach(c => c.classList.remove('out'));
}
async function play() {
  if (busy) return;
  busy = true; document.body.classList.add('busy'); const g = games[now]; keep('game', g.id);
  if (!calm.matches) {
    await insert(carts[now]); document.body.classList.add('on'); sounds.start(); tune(260);
    await new Promise(r => setTimeout(r, 260)); await zoom(g);
  }
  if (!framed) return void (location.href = g.url);
  // Inside another page, such as a preview, a game may only open in a tab of its own, and only soon after a press. If that has passed, the picture asks for one more.
  const z = $('zoom'); z.href = g.url; z.replaceChildren(el('span', { textContent: `Open ${g.title}` })); z.classList.add('go'); z.focus();
  if (navigator.userActivation?.isActive) z.click();
}
$('play').onclick = e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); play(); };
$('zoom').onclick = () => setTimeout(rest, 600);
addEventListener('pageshow', e => { if (e.persisted) rest(); });

/* ---------- keys and TV remotes ---------- */
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || busy) return;
  const k = e.key, on = document.activeElement;
  if (k === 'ArrowRight' || k === 'ArrowLeft') pick(now + (k === 'ArrowRight' ? 1 : -1));
  else if (k === 'ArrowUp') $(on === $('play') ? 'sound' : 'play').focus();
  else if (k === 'ArrowDown') (on === $('sound') ? $('play') : carts[now]).focus();
  else if (k === 'Enter' && !on.closest('button, a')) play();
  else return;
  e.preventDefault();
});

/* ---------- game controllers ---------- */
let held = '', polling = false;
function poll() {
  const pads = navigator.getGamepads().filter(Boolean); if (!pads.length) return void (polling = false);
  const down = (...b) => pads.some(p => b.some(n => p.buttons[n]?.pressed)), stick = pads.map(p => p.axes[0] || 0).find(v => Math.abs(v) > .6) || 0;
  const want = down(0, 9) ? 'play' : down(15) || stick > 0 ? 'right' : down(14) || stick < 0 ? 'left' : '';
  if (want !== held && document.hasFocus()) { if (want === 'play') play(); else if (want) pick(now + (want === 'right' ? 1 : -1)); }
  held = want; requestAnimationFrame(poll);
}
addEventListener('gamepadconnected', () => { if (!polling) { polling = true; held = 'play'; poll(); } });

show();
reach('auto');
if (!onPhone) carts[now].focus({ preventScroll: true });

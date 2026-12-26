// The phone's side of the room. This page stays open as long as somebody plays: it is the remote for the shelf, and
// shows each game's own controller in a frame when the TV opens that game.
import { Peer, RelaySocket, uid } from './connect.js';
import { COLOURS } from './room.js';

const $ = (id) => document.getElementById(id), stage = $('stage');
const games = await (await fetch('/games.json')).json();
const code = (location.pathname.match(/^\/([A-Za-z]{4})$/)?.[1] ?? '').toUpperCase(), typing = !code || code === 'JOIN';
const loose = (d) => d && ['f', 'b', 'k'].includes(d.k);
const recall = (k) => { try { return localStorage.getItem('library.' + k); } catch { return null; } };
const id = recall('phone') ?? uid(); try { localStorage.setItem('library.phone', id); } catch { /* private window */ }
for (const h of document.querySelectorAll('.host')) h.textContent = location.host;

/** What the TV last said */
let at = null, joined = false, replaced = false, relay = null, peer = null, found = false, since = 0;
/** The lines of the game on this phone, by the name it gave itself */
const lines = new Map(); let open = 0;

/* ---------- the line to the TV ---------- */
const send = (m, how) => peer?.send(m, how);
function connect() {
  since = performance.now(); replaced = false; relay?.stop(); peer?.close();
  const p = peer = new Peer({ caller: true, relay: (d) => relay.send(d), relayBacklog: () => relay.backlog, onMessage: (m) => { if (p === peer) hear(m); }, onReset: () => send({ t: 'hello' }) });
  const r = new RelaySocket({
    room: code, role: 'phone', id, onData: (_from, d) => { found = true; p.receive(d); },
    onControl: (m) => { if (m.s === 'host') { found = true; void p.dial(); } if (m.s === 'replaced' && peer === p) { replaced = true; draw(); } if (m.s === 'full') { $('awayText').textContent = 'Eight phones are in already.'; } },
  });
  relay = r; send({ t: 'hello' }); draw();
}
let lostAt = 0; const silent = () => performance.now() - Math.max(since, peer?.lastHeard ?? 0);
setInterval(() => {
  if (!peer || document.hidden || replaced) return;
  send({ t: 'ping' }, 'fast'); if (silent() > 3000 && performance.now() - lostAt > 6000) { lostAt = performance.now(); if (peer.path === 'direct') peer.drop(); relay.control({ s: 'lost' }); }
  if (at && silent() > 15_000) { at = null; show(); } draw();
}, 1000);
document.addEventListener('visibilitychange', () => { if (document.hidden || !peer || replaced) return; since = performance.now(); relay.nudge(); void peer.dial(); send({ t: 'hello' }); awake(); });
addEventListener('pagehide', (e) => { if (!e.persisted) send({ t: 'bye' }); });

function hear(m) {
  if (m.t === 'at') { at = m; show(); return draw(); }
  if (m.t === 'pong' && !at) return send({ t: 'hello' });
  if (!at?.game || m.n !== open) return; const port = lines.get(m.id);
  if (m.t === 'host') port?.postMessage(JSON.stringify({ s: 'host', local: true }));
  if (m.t === 'd') port?.postMessage(JSON.stringify({ d: m.d }));
}

/* ---------- the game's own controller ---------- */
function show() {
  const g = at?.game, want = joined && g?.in ? g.n : 0; if (want === open) return;
  // A new game, or none, or somebody else has the only place.
  open = want; lines.forEach((p) => p.close()); lines.clear(); stage.replaceChildren(); stage.hidden = !want; if ($('sure').open) $('sure').close(); if (!want) return;
  const game = games.find((x) => x.id === g.id), f = document.createElement('iframe');
  f.title = game.title; f.allow = 'accelerometer; gyroscope; magnetometer; autoplay; fullscreen; screen-wake-lock; clipboard-write; web-share'; f.src = `/${game.id}/${game.inside.phone}?library=${code}`; stage.append(f); f.focus();
}
// The game on this phone asks for its line to the TV, as it would ask a server.
addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data?.library || e.source !== stage.firstChild?.contentWindow) return;
  if (e.data.library === 'leave') return leave(); if (e.data.library !== 'line' || e.data.role !== 'phone') return;
  const n = open, name = e.data.id, port = e.ports[0]; lines.get(name)?.close(); lines.set(name, port);
  port.onmessage = ({ data }) => {
    if (n !== open || lines.get(name) !== port) return;
    if (typeof data !== 'string') { if (data.close) { lines.delete(name); send({ t: 'cut', n, id: name }); } return; }
    // Readings many times a second must not pile up on a slow connection.
    const m = JSON.parse(data); if (m.s || (m.d?.k === 'b' && peer.path !== 'direct' && relay.backlog > 2000)) return; send({ t: 'd', n, id: name, d: m.d }, loose(m.d) ? 'fast' : 'sure');
  };
  port.postMessage(JSON.stringify({ s: 'ready' })); send({ t: 'line', n, id: name });
});
function leave() { if (at?.others) $('sure').showModal(); else send({ t: 'home' }); }

/* ---------- the page ---------- */
function draw() {
  const gone = replaced || !at || silent() > 4000, view = typing ? 'code' : !joined ? 'join' : gone && !stage.firstChild ? 'away' : at?.game && !at.game.in ? 'wait' : 'remote'; document.body.dataset.view = view;
  for (const s of document.querySelectorAll('[data-for]')) s.hidden = s.dataset.for !== view;
  if (view === 'away') { $('awayTitle').textContent = replaced ? 'You’re playing in another tab' : at ? 'Looking for the TV' : 'Connecting'; $('again').hidden = !replaced; if (replaced) $('awayText').textContent = 'Go there, or carry on here.'; else if (silent() > 9000) $('awayText').textContent = found ? 'It joins again by itself when the TV answers.' : `Nobody is using the code ${code}. Check the one on the TV.`; else $('awayText').textContent = ''; }
  if (!at) return; const g = games.find((x) => x.id === (at.game?.id ?? at.now)), colour = COLOURS[(at.seat - 1) % COLOURS.length];
  document.body.style.setProperty('--me', colour); document.body.style.setProperty('--c', g.color); $('seat').textContent = at.seat; $('seat').setAttribute('aria-label', `You are player ${at.seat}`);
  $('say').textContent = at.sound ? `Player ${at.seat}` : 'Click once on the TV’s page, so it may play sound.'; if ($('picture').getAttribute('src') !== '/' + g.picture) $('picture').src = '/' + g.picture; $('title').textContent = g.title; $('busy').textContent = `${g.title} is on`;
  const places = g.inside?.phones ?? 1; $('take').hidden = places > 1; $('places').textContent = places > 1 ? `All ${places} places are taken. You’re in as soon as one is free.` : 'This game uses one phone at a time. You can watch, or take over.';
  const i = games.indexOf(g); $('prev').disabled = i === 0; $('next').disabled = i === games.length - 1; $('play').disabled = !!at.game;
}
let lock = null; const awake = () => { if (joined && (!lock || lock.released)) navigator.wakeLock?.request('screen').then((l) => { lock = l; }, () => {}); };
/** One tap for everything that needs one: motion, sound, and a screen that stays on. The games in the frame may use them too. */
$('join').onclick = async () => {
  const ask = [window.DeviceMotionEvent, window.DeviceOrientationEvent].filter((E) => typeof E?.requestPermission === 'function').map((E) => E.requestPermission().catch(() => 'denied'));
  try { audio = new AudioContext(); await Promise.race([audio.resume(), new Promise((r) => setTimeout(r, 200))]); } catch { /* no sound then */ }
  if (/Android/i.test(navigator.userAgent)) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(() => screen.orientation.lock('portrait')).catch(() => {});
  await Promise.all(ask); joined = true; awake(); if (at) show(); draw();
};
let audio = null;
function tick(freq) { if (audio?.state !== 'running') { void audio?.resume(); return; } const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain(); o.type = 'square'; o.frequency.value = freq; g.gain.setValueAtTime(.05, t); g.gain.exponentialRampToValueAtTime(.0001, t + .07); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .08); navigator.vibrate?.(12); }
const move = (by) => { tick(by > 0 ? 587 : 392); send({ t: 'move', by }); };
$('prev').onclick = () => move(-1); $('next').onclick = () => move(1); $('play').onclick = () => { tick(784); send({ t: 'play', id: at.now }); };
$('take').onclick = () => send({ t: 'take' }); $('stop').onclick = leave; $('yes').onclick = () => { $('sure').close(); send({ t: 'home' }); }; $('no').onclick = () => $('sure').close(); $('again').onclick = connect;
// The cartridge can be swiped along, too.
let from = null; $('cart').addEventListener('pointerdown', (e) => { from = e.clientX; }); addEventListener('pointerup', (e) => { if (from !== null && Math.abs(e.clientX - from) > 40) move(e.clientX < from ? 1 : -1); from = null; });
$('enter').onsubmit = (e) => { e.preventDefault(); location.href = '/' + $('letters').value.trim().toUpperCase(); };
document.addEventListener('contextmenu', (e) => e.preventDefault()); document.addEventListener('gesturestart', (e) => e.preventDefault());

if (typing) { draw(); $('letters').focus(); } else connect();

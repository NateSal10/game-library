// Checks games.json, so that a mistake in one game never breaks the shelf. Run: node check.mjs
import { existsSync, readFileSync, statSync } from 'node:fs';
const wrong = [], rewrites = JSON.parse(readFileSync('vercel.json', 'utf8')).rewrites, games = JSON.parse(readFileSync('games.json', 'utf8')), seen = new Set();
const text = v => typeof v === 'string' && v.trim();
games.forEach((g, i) => {
  const say = m => wrong.push(`${g.title || g.id || `Game ${i + 1}`}: ${m}`);
  if (!/^[a-z0-9-]+$/.test(g.id ?? '')) say('"id" needs small letters, digits and dashes only.');
  if (seen.has(g.id)) say(`the id "${g.id}" is taken by another game.`);
  seen.add(g.id);
  for (const k of ['title', 'line', 'needs']) if (!text(g[k])) say(`"${k}" is missing.`);
  if (!/^https:\/\/\S+$/.test(g.url ?? '')) say('"url" has to start with https://');
  if (!/^#[0-9a-f]{6}$/i.test(g.color ?? '')) say('"color" has to look like "#2f6db4".');
  const [from, to] = g.players ?? [];
  if (!(Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from)) say('"players" has to look like [1, 4].');
  if (!text(g.picture) || !existsSync(g.picture)) say(`the picture "${g.picture}" is not there.`);
  else if (statSync(g.picture).size > 1e6) say('the picture is over 1 MB. Make it smaller.');
  if (g.phone && !text(g.phone.needs)) say('"phone" is there but has no "needs".');
  if (g.inside) {
    if (!text(g.inside.phone) || g.inside.phone.startsWith('/')) say('"inside" needs "phone", the page of the game that phones open, such as "play", without a slash in front.');
    if (!(Number.isInteger(g.inside.phones) && g.inside.phones >= 1 && g.inside.phones <= 8)) say('"inside" needs "phones", how many can take part, 1 to 8.');
    const way = rewrites.find((r) => r.source === `/${g.id}/(.*)`); if (!way || !/^https:\/\/[^/]+\/\$1$/.test(way.destination)) say(`vercel.json needs { "source": "/${g.id}/(.*)", "destination": "https://the-game's-address/$1" }.`);
  }
});
if (wrong.length) { console.error(wrong.join('\n')); process.exit(1); }
console.log(`${games.length} games, all fine.`);

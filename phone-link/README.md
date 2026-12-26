# phone-link

Connects phones to a game on a big screen, by a scanned code or four typed letters. Phones find the screen through a small relay, then talk to it directly over Wi-Fi if they can. If they can't, everything keeps going through the relay. Up to eight phones a room.

There is nothing about any game in here. Games keep a copy of it in a folder called `phone-link`. Change it in its own repository, never in a game's copy, then run `npm run give ../my-game` to bring that game up to date. `npm run give ../my-game -- --check` says whether a copy still matches.

## Use it in a game

The game needs the npm packages `ws` and `@vercel/functions`, and a bundler that reads TypeScript, such as Vite or esbuild.

1. The relay, as a Vercel function in `api/ws.mjs`. Set its `maxDuration` to 300 in `vercel.json`.

   ```js
   import { serve } from '../phone-link/server/index.mjs';
   export default serve({ prefix: 'my-game' });
   ```

2. The big screen. Keep the code and the key together in storage, so that a refresh gets the same room back.

   ```js
   import { newCode, Peer, RelaySocket, uid } from '../phone-link/client/index.ts';
   const phones = new Map(), code = newCode(), key = uid();
   const relay = new RelaySocket({
     room: code, role: 'host', id: key,
     onData(from, d) {
       if (!phones.has(from)) phones.set(from, new Peer({ caller: false, relay: (x) => relay.send(x, from), onMessage: (m) => heard(from, m) }));
       phones.get(from).receive(d);
     },
     onControl(m) { if (m.s === 'taken') { /* somebody has this code: pick another */ } },
   });
   ```

3. The phone. The code comes from the scanned address or from typing.

   ```js
   const peer = new Peer({ caller: true, relay: (d) => relay.send(d), onMessage: heard, onReset: hello });
   const relay = new RelaySocket({
     room: code, role: 'phone', id: uid(),
     onData: (_from, d) => peer.receive(d),
     onControl: (m) => { if (m.s === 'host') peer.dial(); },
   });
   hello(); // say who you are; it waits until the screen is there
   ```

`peer.send(m)` arrives once and in order. `peer.send(m, 'fast')` may get lost but never holds anything up. `peer.stream(bytes)` is for raw readings many times a second. `Clock` works out how far apart the two devices' clocks are.

`RelaySocket` takes a `url` if the relay isn't at `/api/ws` on the same site. The relay turns away pages from other websites, so a relay on another address would have to allow the game's own first.

## Inside the library

The library keeps one page open on the TV and on every phone, and shows each game in a frame. The phones are in its room already, so a game in there gets them from the page around it. `RelaySocket` notices this by itself: the same code works in the library and at the game's own address. A game has to do four more things.

```js
import { leaveGame, library } from '../phone-link/client/index.ts';
```

1. Take the room's code from `library.code`, on the TV and on the phone, instead of making one up or asking for it. Show `library.join` as the address to scan. `library` is `null` at the game's own address.
2. Call `leaveGame()` for "All games", and leave it to the library to close the page.
3. Load everything by relative addresses, `art/ball.png` and not `/art/ball.png`. The library shows the game below a folder such as `/tennis/`.
4. Leave out what the library does already: asking for the full screen, sending phones to another page, playing without the TV. The phone may have been allowed to feel motion too, so try first and show a button only if that fails.

All games in the library share one browser storage. Start every key with the name of the game.

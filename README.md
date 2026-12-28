# Game library

A home menu for our games, like an old cartridge console. Pick a cartridge, press Play, and the game opens. It works with arrow keys, a TV remote, a game controller, a mouse or a finger.

On a TV or computer the library stays open the whole time. People scan its code once, and their phones stay connected while the TV moves from game to game. In between, every phone is a remote for the shelf.

The library holds only a card for each game. The game itself lives in its own repository and has its own address, so everybody can build their games however they like.

## Add a game

1. Put your game online, at any `https://` address.
2. Add a picture to `art/`: 1600 × 900, JPG, under 1 MB. A shot of the game with no buttons on it looks best.
3. Add an entry to `games.json`:

```json
{
  "id": "my-game",
  "title": "My Game",
  "by": "Your name",
  "url": "https://my-game.vercel.app/",
  "picture": "art/my-game.jpg",
  "color": "#2f6db4",
  "line": "What you do in it, in a sentence or two.",
  "players": [1, 4],
  "needs": "A computer or TV with a browser, and a phone for each player.",
  "phone": {
    "needs": "Just this phone.",
    "button": "Play"
  }
}
```

`by` and `phone` can be left out. `phone` is what people see when they open the library on a phone. The order in the file is the order on the shelf.

4. Open a pull request. A check tells you if something is missing. Once it is merged, the game is on the shelf.

You can do all of this on github.com, without installing anything.

## Open a game inside the library

Without this, a game opens at its own address and asks people to scan again. With it, the phones come along.

1. The game connects its phones with [phone-link](phone-link/README.md), and does the four things under "Inside the library" there.
2. Its entry in `games.json` gets `"inside": { "phone": "play", "phones": 4 }`: the game's page for phones, and how many can take part. The others see that the game is on and can take over.
3. `vercel.json` gets a line that shows the game below its id: `{ "source": "/my-game/(.*)", "destination": "https://my-game.vercel.app/$1" }`.

The TV shows `/my-game/?library=CODE` in a frame, and each phone `/my-game/play?library=CODE`.

## See it on your computer

```
npm install
npm run dev      # then open the address it shows
npm run check    # the same check the pull request runs
npm test         # a TV and up to five phones play through all the games. It needs the built games in folders next to this one.
```

`COUCH_TENNIS=http://localhost:5173 npm run dev` takes that game from your own computer instead of its live address.

- `index.html`, `style.css`, `library.js`: the shelf.
- `room.js`: the TV's side of the room. It knows the phones and passes on what a game and its phones say.
- `join.html`, `join.css`, `join.js`: the phone's side, the remote and the frame for each game's controller.
- `api/ws.mjs`: the relay that introduces phones to the TV.
- `phone-link/`: a copy of the shared phone connection. Change it in its own repository, never here.

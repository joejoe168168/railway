# 🚂 Rail Quest

A 3D railway puzzle game for the browser (three.js). The train leaves the **START** station from the north, south, east or west side of the map. Some track pieces are missing. Choose **straight**, **turn left** or **turn right** for each one so the train reaches the **🏁 GOAL**.

You can play by tapping the board or buttons, with the keyboard or a gamepad, or **by voice**: say “go straight, then turn left, then turn right… start!” The game is in **English and Traditional Chinese (繁體中文)**: Settings → Language.

## Run it

```bash
npm install
npm start
```

Then open **http://localhost:3000** in Chrome or Edge.

The Node server (`npm start`) needs Node 18 or newer. The Cloudflare tools (`npm run dev:cf`, `npm run deploy`, anything that runs Wrangler) need **Node 22 or newer**, because the locked Wrangler version requires it. On Node 18–21, `npm install` prints an engine warning for Wrangler; that is harmless for `npm start` (or skip the Cloudflare tools with `npm install --omit=dev`). `npm install` also copies three.js and the offline voice engine into `public/vendor/`, so the game works without internet. The only exceptions are the Google font and the browser's own voice recognition (choose Offline voice in Settings to avoid it).

## Game modes

| Mode | What it is |
|---|---|
| **Adventure** | 170 levels in 17 worlds: 🌳 Green Valley (1 missing piece), 🍁 Maple Hills (2), ❄️ Snowy Peaks (3), 🌵 Sunny Canyon (4–5), 🪨 Stone Quarry (3–4, stone traps), 🌋 Lava Ridge (5–6, long lures), 🏙️ Junction City (3–4, crossings), ⛰️ Misty Mountains (4, tunnels), 🍭 Candy Land (5–6, everything), 🐠 Coral Reef (3–4, sea caves), 🚀 Star Station (4–5, crossings and craters), 🌸 Blossom Garden (4–5, crossings and bamboo hills: peach blossoms, red lanterns, koi ponds), 🧸 Toy Town (5–6, crossings, toy-block hills: teddies, block towers, spinning tops, balloons and rubber-duck pools; tap a teddy, a top or a balloon and it hops with a squeaky boing; tap a block tower and it topples over, then springs back up; wind-up toy biplanes circle the sky, tap one and it loops the loop; a jack-in-the-box or two sit on the floor, giving the odd shake, and tapping one pops the clown out on its spring), 🦕 Dino Valley (5–6, crossings, mossy jungle hills: ferns, cycad palms, nests of spotted dinosaur eggs and boulders on the rails; a friendly long-neck dinosaur plods round the edge, stopping to look about, and rears up with a roar when tapped; tap a nest and a baby dinosaur pops out of an egg, looks about with a squeak and ducks back; pterosaurs circle beyond the board), 🌉 Harbour City (5–6, two crossings: an island quay in a bright harbour with stacked flats, neon signs, market stalls and a big wheel; junk boats with red sails, a star ferry that toots when tapped, a double-deck tram that goes ding ding, and searchlights over the skyline at night), 👻 Spooky Hollow (6, two tunnels: grinning pumpkins, crooked trees, a wobbly old house, bats and friendly ghosts that say boo when tapped), 🎡 Funfair (5–6, crossings, striped big tops over the tunnels: strings of flags and fairy lights that glow in the evening, a big wheel that whirls and a merry-go-round that gallops when tapped, and boxes of popcorn that pop over). |
| **🧭 Today's Trip** | Three new puzzles every day, picked for how well you play: a clean, quick win makes the next trip a little harder, crashes and hints make it easier, so it settles where you win most of the time. Each stop is in a different world, at day, sunset and night. 🪙 15 per stop and 🪙 40 for finishing all three. |
| **Quick Play** | A random puzzle at Easy, Moderate, Hard, Expert, Tricky, Master, Junction, Tunnels, Reef, Space, Garden, Toy Town, Dino Valley, Harbour City, Spooky Hollow, Funfair or Ultimate. |
| **⏱️ Rush** | In Quick Play: 2 minutes to solve as many puzzles as you can. They get harder as you go (Easy → Ultimate). The clock stops while the train drives; a crash costs 5 seconds and a hint 10. Your train takes no damage. Has its own ranking. |
| **Daily Challenge** | The same puzzle for everyone today, with its own ranking. It gets harder towards the weekend. |
| **Same Computer** | 2–3 players race on split screen. Everyone gets the same puzzle, and the first train home wins the round. |
| **🎮 Mini-games** | Four quick games with their own rankings, and a puzzle maker (below). |
| **Online** | Create a room, share the 4-letter code or link, and race with up to 4 players. Other players' trains appear as see-through “ghost trains” on your board. |

### 🎮 Mini-games

| Game | How it goes |
|---|---|
| 🚦 **Signal Box** | Trains roll out of the depot by themselves. Tap the switches so that each one reaches the station of its own colour and shape. Three hearts; every stage adds stations and speed. |
| 🐍 **Long Train** | Steer a train that never stops, pick up wagons and keep clear of your own tail, the rocks and the edge. Drive through a station to drop the wagons off for a bonus. Works by voice (*left*, *right*). |
| 🔄 **Track Twist** | Turn the tiles until the line runs from START to GOAL. Eight stages, a short daily puzzle, and Endless after the last stage. ★★★ is always possible: the fewest turns are worked out for every puzzle. |
| 🛤️ **Endless Express** | The train never stops: lay the next piece in front of it (left, straight or right, as the driver sees it) round stones, trees and ponds. Buttons, keys, gamepad, voice, or draw the track with a finger. Track laid far ahead multiplies the points up to ×5; stations, crossings over your own track and 🚀 give more. A new world every 36 rows, and there is always a way out. |
| 🛠️ **Track Builder** | Draw a railway with your finger, hide some pieces and play it, or send it to a friend. The whole track is in the link (`?track=…`), so it needs no server storage. |

Harder levels add bigger maps, missing pieces next to each other, dead-end sidings that catch wrong turns, and **lures**: sidings that look like the real line for a few tiles and then end at a stone on the rails.

Later worlds bring two new tricks:

- **🚦 Crossings:** the line runs over itself. At a crossing the train always goes straight across.
- **⛰️ Tunnels:** stretches of track hide inside hills. A hill with two openings is the way through; a hill with only one opening is a dead end (often with a stone inside). If you crash in a tunnel, the hill turns see-through so you can see what happened.

Every level is checked when it is made: exactly one set of pieces gets the train home.

A wrong piece is not shown in advance: the train runs, crashes, and you are asked to try again (the pieces are cleared so you think the route through). In races, a crash wipes that player's pieces and they start again. The old ✖ preview is still in Settings as an easier option.

### 🌙 Super mode

Turn it on in Adventure, Quick Play, Same Computer or an online room. The map is shown for 5 or 3 seconds, then goes dark: place the pieces from memory. The map comes back while the train runs, and after a crash you get another look.

### Stars, coins and the garage

- **Stars:** every level has a par time shown at the top (`★★★ ≤ 16s`). Finish within it for 3 stars, within 1.6× for 2 stars. Each crash or hint also costs a star. Par = thinking time per missing piece + the time the train needs to drive the route.
- **🪙 Coins** for winning (more for new stars), the Daily Challenge, and the **daily check-in** (10 → 80 coins over a 7-day streak).
- **🎨 Garage:** 7 engines (🚂 Steam, with coupling rods that go round with its wheels; 🚋 Tram for 🪙 150, with a pantograph and no steam; 🚄 Bullet, earned with 100 stars; 🧸 Toy Train, a wooden wind-up engine with a turning key, block and peg-people wagons, earned by finishing 5 Toy Town levels; 🦕 Dino Train, a dinosaur with orange back plates and a long neck that puffs steam from its nose, pulling a nest of spotted eggs and a baby dinosaur, earned by finishing 5 Dino Valley levels; 🚀 Rocket, with fins, portholes, a flickering flame, a space capsule and a planet on a wagon, earned by finishing 5 Star Station levels; 🐉 Dragon, a Chinese dragon with gold antlers, whiskers and a mane, whose wagons are the rest of its long body, earned by finishing 5 Funfair levels), 10 paints and 11 patterns for your train. Every engine has a face that blinks. Some are bought; 🌈 Rainbow (7-day streak), 🌌 Galaxy (60 stars), 🍬 Candy (150 stars) and 🥇 Gold (finish 90 levels) are earned. Try anything on before buying.
- **Add-ons** (single player only, so races stay fair): ⚡ Turbo engine (3 levels, faster train), 🛡️ Strong frame (8 crashes before a repair), 🧲 Bumper (one crash costs nothing), 🔦 Hint lamp (3 free hints).
- **🔧 Repairs:** each crash damages your train (5 crashes, or 8 with the Strong frame). When it's broken, do a free **repair job** (an easy track) or pay 25 coins. A perfect 3-star run fixes one point of damage.

### 🧰 Gadgets

Use them during a single-player level from the **gadget belt** at the top of the control panel (or keys <kbd>1</kbd>–<kbd>4</kbd>; gadgets are not voice commands). The belt only shows gadgets that help on the current level. You start with one of each; buy more in the Garage (3 at a time) or win them from daily missions.

| Gadget | What it does |
|---|---|
| 🔭 Periscope | Super mode: the map comes back for 2 seconds |
| 🕶️ X-ray specs | Every hill turns see-through for 3 seconds |
| 📡 Trap detector | Every dead-end siding (buffers and stone lures, even inside hills) flashes red for 2 seconds |
| 🧊 Time freeze | The star clock stops for 10 seconds (not in Rush: its ranking runs on the clock) |
| ⏪ Rewind | Shows up after a crash: takes out only the first wrong piece and keeps the right ones |

Gadgets never cost a star, and they don't work in races.

### 🎯 Daily missions

Three small goals every day on the title screen, the same for everyone, picked from 32 (e.g. *Finish 3 levels without crashing*, *Finish 2 levels with tunnels*, *Place 10 pieces by voice*, *Toot your train's horn 3 times*, *Finish a puzzle under the stars*, *Finish a puzzle at sunset*, *Finish 3 Quick Play puzzles*, *Tap a butterfly in Green Valley*, *Tap 3 animals*, *Play with 3 toys in Toy Town*, *Wake up the Moon on a night puzzle*, *Finish 2 levels without a hint*). Each gives 🪙 20 and a random gadget; all three give a 🪙 50 bonus. One mission a day can be swapped with ↻.

Rush has a mission too: *Solve 5 puzzles in one Rush*.

### 🏅 Sticker book

102 stickers to collect, in seven groups: Driving (a perfect run, under 15 seconds, Super mode…), Oops (your first crash, hitting a stone…), one for finishing each world, Collecting (stars, streaks, coins, the garage and its engines), Gadgets & voice, Races & Rush, and Mini-games. Each sticker gives 🪙 10. Seven are secret and show as ❓ until you find them. Stickers you already earned before the book existed (finished worlds, streaks, a full Turbo) are handed out the first time you open the new version.

### 🏆 Rankings

Per Adventure level (more stars, then the fastest time), for each ranked mini-game (points), for today's Daily Challenge (the fastest time, then more stars; on a tie the earlier run stays ahead), the most puzzles in a Rush (then the quickest), and for the whole game (total stars, then total time). Scores are stored by the server (`data/scores.json` with Node, a Durable Object on Cloudflare). Your progress, coins and garage stay on your device.

**Fair rankings:** the ⚡ Turbo engine and the 🧊 Time freeze help with your own stars and best times, but the Daily and level rankings compare players. The time sent there is the drive at the normal engine's speed, with the frozen seconds counted (`rankedTime` in `progress.js`). The win window says so when it makes a difference.

### 🧳 My journey, settings and moving a save

- **My journey** (title screen): levels, stars, trains driven home, best streak, fastest level, favourite world, mini-game bests and progress per world.
- **Settings** also has music and sound sliders, *Ride along with the train*, *Less motion* (a calm camera and no looping animations; a device set to reduced motion gets it by itself), *Bigger text and buttons* and the language of the game.
- **Copy or save it / Load it here** (Settings, My progress) turns the whole save into a code or a small file for another device. A code that was cut short is refused, and loading asks first because it replaces the save there.
- Two open tabs share one save: what one tab wins shows up in the other.

## Controls

| Action | Solo / online | P1 (local) | P2 (local) | P3 (local) | Gamepad |
|---|---|---|---|---|---|
| Straight | ↑ or W | W | ↑ | I | D-pad up |
| Turn left | ← or A | A | ← | J | D-pad left |
| Turn right | → or D | D | → | L | D-pad right |
| Undo | ↓, S or Backspace | S | ↓ | K | D-pad down / B |
| Go! | Enter or Space | Space | Enter | O | A / Start |

Extra keys: `H` hint (solo), `C` clear, `M` microphone, `P` photo (single player), `Esc` pause.

**Menus** work without a mouse too: arrow keys or Tab move between buttons, Enter presses, Esc goes back. On a gamepad: D-pad, A, B for back, and Select pauses a game. In local races the first connected gamepad is P1, the next P2. A single-player game pauses by itself when you switch to another tab or app.

**Touch:** tap the big ↰ ⬆ ↱ buttons, tap a placed piece on the board to change it, or **swipe**: press on the glowing gap and drag towards the tile the track should go to. One long swipe along the route can fill several gaps. On the first Adventure levels a cartoon hand shows the swipe and the GO button, for children who can't read yet. Tap your train to toot its horn (a steam whistle, the Tram's bell, the Bullet train's chime or the Toy Train's squeeze horn).

**Left and right are from the train driver's point of view.** When the train is coming towards you, its left is your right. The yellow arrow on the next missing piece shows which way the train is heading.

### Voice commands

**Tap** 🎤 to keep listening, or **press and hold** it while you talk (the mic turns off when you let go). If the mic was on, it turns back on by itself in the next game, even after closing and reopening the game. Your voice choice is remembered too.

- English: *straight / forward / ahead*, *left*, *right*, *start / go / let's go*, *undo / oops* (take back the last piece), *clear / start over* (take back all pieces)
- 廣東話 / 普通话: *直行*, *左轉*, *右轉*, *開車 / 出發*, *取消*, *清除*

That is the whole list: directions, go, undo and clear. Hints, gadgets and *next level* use the buttons or keys.

Pick the voice language and engine in **Settings**. By default the train leaves on its own about 1.5 s after the last piece is placed. You can turn this off in Settings. On phones that support it, each word you say gives a short buzz.

| Voice engine | How it works | Good for |
|---|---|---|
| **Auto** (default) | Uses the browser's voice. If that fails because there's no internet, switches to Offline (English). | Most people |
| **Browser voice** | Chrome / Edge send speech to Google, Safari to Apple. In Chrome 139+ it runs on the device when the language pack is installed (the game asks Chrome to fetch it). | Cantonese and Mandarin |
| **Offline on this device** | A small [Vosk](https://alphacephei.com/vosk/) model that only listens for the game's words. On Wi-Fi or a computer it downloads 28 MB in the background and stays cached; on mobile data it waits until you turn the mic on. The game asks the browser to keep it even when space runs low, and Settings shows ✅ once it's saved. | Fast English on phones, no internet, Firefox |

The microphone needs `localhost` or `https://`. Browsers block it on plain `http://192.168…` addresses.

### On a phone

Open the game's https address and tap **📲 Add to Home Screen** on the title screen (iPhone: Share ⬆️ → *Add to Home Screen*). It then opens full screen like an app and works without internet (including Offline voice, once downloaded).

The game is laid out for phones held either way: in portrait the board sits above the control panel, in landscape the panel docks at the side so the board keeps the full height, and turning the phone mid-level keeps your pieces. Split-screen races stack in rows in portrait. Every button is at least about 44 px to tap.

**Graphics** (Settings): *Auto* picks High, Medium or Low for the device and steps down by itself if the game runs slowly. Medium and Low use a lower resolution, smaller shadows and fewer clouds; on Low there are no cartoon outlines and no animated water. Each world has a little life in it, one draw call per kind: butterflies over Green Valley, Blossom Garden and Candy Land (tap one and it flies off), ducks paddling on the ponds (tap one: quack!), penguins waddling and belly-sliding round Snowy Peaks (they turn back before any track; tap one and it hops), hot-air balloons drifting in the far sky, wind-up biplanes circling over Toy Town (tap one: loop the loop!), a helicopter hovering over Junction City (tap it and it spins round), a flying saucer with a little green pilot over Star Station (tap it: tractor beam, then it zips off and back), a gingerbread man running round the edge of Candy Land, always facing you (tap him and he jumps), a sea turtle swimming slow loops beyond Coral Reef (tap it: a somersault), a mountain goat bounding round the edge of Misty Mountains and stopping to look about (tap it and it leaps), mist drifting low over Misty Mountains, a smoking volcano on its own floating island beyond Lava Ridge (tap it and it erupts; it glows at night too), a little dump truck working round the edge of Stone Quarry (it backs up, beacon flashing, before any track or scenery; tap it and it tips its rocks), birds circling beyond the board, a sleepy moon in the night sky (placed in whatever sky is free for the screen; tap it and it wakes up and sends shooting stars across the sky; hidden when there is no free sky), tumbleweeds rolling round Sunny Canyon (tap one for a big bounce), red lanterns in Blossom Garden that send up a glowing paper sky lantern when tapped (by day and at night), sand blowing over it and sprinkles falling on Candy Land (birds, sand and sprinkles not on Low; no animals at night). On Medium and Low, still scenery (and trees, kelp and aliens, which then stand still) is merged into a few meshes so phones have far fewer things to draw. On every setting the trains and the passengers are merged too: each car's still parts become a few meshes with their colours baked in (wheels, coupling rods, blinking eyes and waving arms still move), which took a train from ~140 draw calls to ~60 including outlines.

**At night** the Dino Valley dinosaur and the Misty Mountains goat lie asleep near the front of the island with "Z"s floating up (tap one: a sleepy yawn), the engine shines a soft beam of light ahead of it onto the track (on every graphics setting), houses and station lamps glow and fireflies drift about.

**Weather:** about one level in five has rain (with a soft patter), heavier snow or light fog. It follows from the level's seed, so everyone sees the same; the puzzle never changes. The first four levels of the first two worlds stay clear, and there is none under the sea, in space, in Toy Town, Candy Land, the desert, at the volcano or in Spooky Hollow, in mini-games and on home-made tracks. One draw call, fewer drops on Low, and none with *Less motion*.

**Soft glow:** at night on High, lamps, windows and the headlight shine (`post.js`: one board on the whole screen only). If the game runs slowly this goes first, before anything else is lowered.

**📸 Photo** (or <kbd>P</kbd>) in a single-player level keeps a picture of your board without the control panel: shared on a phone, saved as a PNG elsewhere. Not while Super mode hides the track.

**Lost graphics:** when the browser takes the graphics away for a moment (a phone short of memory), a card says so, the game pauses, and everything is drawn again when they come back; after 5 seconds without them a button starts the page again.

**Buzz:** on a phone, placing a piece gives a tiny buzz, a crash a bump and a win a happy pattern. Turn it off in Settings (the switch only shows on devices that can vibrate).

**Wins:** besides the confetti, a daytime win brings a rainbow arching up beyond the far edge of the board (sized to the free sky above it; on a landscape phone or a desktop, where there is none, it stays away), and a night win sets off a few fireworks from behind the board, with a bang for each. 🧸 Toy Town has a toy xylophone on the floor: every tap plays the next note of *Twinkle, Twinkle, Little Star* and lights up its bar (the bars are too small to aim at on a phone, so anywhere on it counts); play the whole tune for a secret sticker.

## Playing online with friends

- **Same Wi-Fi:** run `npm start` on one computer. Friends open `http://<that-computer's-IP>:3000`. Voice only works for the person on `localhost`, unless you use HTTPS.
- **Lost connection:** a phone that locks or loses its Wi-Fi keeps its place and score for 30 seconds (90 in the lobby) and comes back by itself. Quick emoji reactions (👍 😂 😮 👏 🚂 ❤️) work in the lobby, the race and the results.
- **Over the internet:** deploy to Cloudflare (below), or use a quick tunnel such as `cloudflared tunnel --url http://localhost:3000`. Both give you HTTPS, so voice works for everyone.

## Deploy to Cloudflare (free)

Full step-by-step guide and troubleshooting: **[CLOUDFLARE.md](CLOUDFLARE.md)**.

The game is static files plus one WebSocket endpoint for online rooms and a small leaderboard API. On Cloudflare, `worker.js` serves `public/`, a Durable Object (`Lobby`) runs the rooms using the same `rooms.js` as the Node server, and a second one (`Scores`) keeps the rankings using `scores.js`. Everything fits in the Workers free plan.

**From GitHub (recommended):** Cloudflare dashboard → Workers & Pages → Create → *Import a repository* → pick this repo. Set:

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`

Every push to `main` then redeploys to `https://railway.<your-subdomain>.workers.dev`.

**From your computer** (Node 22 or newer, for Wrangler):

```bash
npx wrangler login
npm run deploy
```

To test the Cloudflare version locally, run `npm run dev:cf`.

> Why not Vercel? Vercel hosts static files well, but its serverless functions can't keep WebSocket connections open, so online rooms would need an extra paid realtime service (Ably, Pusher…). Single-player and same-computer modes would still work there.

## Project layout

```
server.js            Node: static file server + WebSocket rooms (/ws) + rankings (/api, saved in data/)
worker.js            Cloudflare: static assets + Lobby (/ws) and Scores (/api) Durable Objects
rooms.js             room logic shared by server.js and worker.js
scores.js            leaderboard logic shared by server.js and worker.js
wrangler.jsonc       Cloudflare config
public/index.html    menus and HUD
public/css/style.css
public/js/level.js   level generator (seeded, 1 solution guaranteed) + train simulation
public/js/models.js  low-poly 3D models: track, trains, stations, trees, houses…
public/js/world.js   Board: one 3D diorama, train animation, particles, camera framing
public/js/voice.js   browser speech recognition + phrase parser
public/js/voice-offline.js  offline speech (Vosk) limited to the game's words
public/models/       offline English voice model, split into <25 MB parts (joined by server.js / worker.js)
public/sw.js         service worker (offline play); manifest.webmanifest + icons/ for Add to Home Screen
public/js/audio.js   synthesised sound effects (no audio files), the mixer and the volumes
public/js/music.js   background music made up note by note: a mood per world and time of day
public/js/scenery3.js  Harbour City and Spooky Hollow: scenery and everything that moves
public/js/scenery4.js  Funfair: scenery, big-top tunnels, the rides, fairy lights and popcorn
public/js/engines2.js  the Rocket and Dragon engines and their wagons
public/js/ground.js  the painted island: grass, sand, snow, water's edge
public/js/weather.js rain, snow and fog; which level has which
public/js/post.js    the soft glow at night on High
public/js/photo.js   the photo button's picture
public/js/arcade.js  mini-games: the list, and the host that runs one (its first comment is the contract for a new game)
public/js/arcade/    one file per mini-game, with its rules in a *-core.js that needs no browser
public/js/i18n.js    translations: English text is the key; dictionaries in public/js/i18n/
public/js/net.js     WebSocket client, getting a lost connection back
public/js/roomui.js  emoji reactions and the "Reconnecting…" pill
public/js/progress.js  par times and stars, coins, check-in, garage items, add-ons, repairs, reading and checking the save, export / import
public/js/focus.js   moving the focus with arrow keys or a gamepad, keeping Tab inside a window
public/js/main.js    game modes, input, UI
```

## Tests

```bash
npm test             # everything, one after the other
npm run test:fast    # the same tests in parallel; JOBS=n browsers at once, ONLY=words runs matching browser tests
```

The browser tests need Chromium once: `npx playwright-core install chromium`. `tests/golden-levels.test.mjs` fails if an existing level changes: best times and rankings depend on them staying the same.

## Credits

- [three.js](https://threejs.org) (MIT) for 3D graphics.
- [vosk-browser](https://github.com/ccoreilly/vosk-browser) and the [Vosk](https://alphacephei.com/vosk/) small English model `vosk-model-small-en-us-0.15` (Apache 2.0) for offline voice. The model in `public/models/` has the large free-speech language model removed and its word list kept, because the game only listens for a few words.

## Licence

Rail Quest is free to use, change and share under the [MIT License](LICENSE). The parts made by others keep their own licences: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

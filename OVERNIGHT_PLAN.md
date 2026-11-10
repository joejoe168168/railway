# Overnight upgrade plan: Rail Quest

Branch: `overnight-upgrade`. Each step is committed on its own. Tests (`npm test`) must pass before every commit.

## Audit (round 1, start)

Screenshots taken with headless Chromium (Playwright) at 390×844, 844×390 and 1440×900.

**What already works well**
- Puzzle generator: seeded, solutions are checked, 9 worlds × 10 levels, Quick Play, Rush, Daily Challenge, missions, stickers, garage, gadgets.
- Voice in Cantonese, English and Mandarin (browser and offline Vosk), keyboard, gamepad, local split screen, online rooms, Cloudflare worker.
- Low-poly three.js diorama with PCF soft shadows, ACES tone mapping, steam puffs, confetti, swaying trees, windmills, bobbing sheep.

**Problems found**
| # | Area | Problem |
|---|---|---|
| 1 | Mobile landscape | At 844×390 the control panel covers about 60% of the screen height and the board is a small thumbnail. |
| 2 | Mobile portrait | Clouds float in front of the board; a lot of empty sky above it; the title in the top bar is cut off. |
| 3 | Mobile | No `viewport-fit=cover` or safe-area insets (notch, home bar). Some touch targets are under 48px. Pinch zoom is not fully blocked. |
| 4 | Performance | 2048² shadow map and full effects on every device. No quality tiers, no FPS-based fallback. |
| 5 | Split screen | Always side-by-side columns, so 2–3 players on a portrait phone get very thin slivers. |
| 6 | Graphics | Flat 4-pixel gradient sky, no sun or horizon glow, still water, no outlines, the train has no character, no camera move at level start, small win effect. |
| 7 | Touch | Pieces can only be placed with buttons or by tapping (which cycles through the options). No drag/swipe to draw track. |
| 8 | Pre-readers | Onboarding is text toasts only. |
| 9 | Tests | No automated tests at all. |

## Plan (ordered by visible impact)

### Round 1
1. **Test harness**: `npm test` = node unit tests (generator determinism, one solution, simulate, campaign params for every level) + Playwright smoke test (loads, no page errors, a level starts and can be won, portrait/landscape/desktop). `tests/shots.mjs` saves screenshots for visual review.
2. **Mobile layout**
   - `viewport-fit=cover`, safe-area padding on the top bar, panels and menus.
   - Landscape phones: the control panel docks to the side as a column; the board fills the rest.
   - Split screen: stacked rows in portrait, side by side in landscape.
   - Block pinch/double-tap zoom and overscroll; all buttons at least 48px.
   - Orientation change re-lays out without restarting the game.
3. **Quality tiers**: `high` / `medium` / `low` picked from device (touch, cores, memory, screen) and lowered automatically if FPS drops. Controls DPR cap (2 / 1.5 / 1), shadow map size, outlines, particle counts, antialias.
4. **Graphics pass**
   - Shader sky dome: soft gradient, sun glow, horizon haze; themed per world.
   - Clouds kept behind and below the board so they never cover the track.
   - Animated water shader (ripples and sparkles) for ponds; lava glows.
   - Toon outlines (inverted hull) on the train, stations and houses (off on low tier).
   - A cute train: eyes that blink and look around, little bounce when idle, cheeks.
   - Passengers on the platforms who bob, wave and jump when the train arrives.
   - Camera fly-in at the start of a level; gentle zoom on arrival.
   - Win: sparkles and star burst plus confetti. Better steam that grows and drifts.
   - Juicier UI: button pop, chip bounce when filled.
5. **Swipe-to-draw**: drag from the glowing gap towards the next tile to lay that piece (straight / left / right worked out from the drag direction). Tap still works.

### Round 2 (if time)
6. **New worlds**: 🌊 Coral Reef (underwater: bubbles, seaweed, fish) and 🚀 Star Station (space: planets, stars, craters), each with 10 levels and new scenery.
7. **Daily variety**: "Today's Trip" = 3 seeded puzzles a day, picked from the player's level (adaptive difficulty from recent wins, crashes and times).
8. **Picture-only onboarding**: first launch shows an animated hand demo (tap or swipe the glowing tile, press the green train), no reading needed.
9. **Day/night**: evening and night variants of themes with lit windows and lamps (night on some levels and in Daily).
10. README and help screen updated.

## Constraints kept
- Voice (Cantonese / English / Mandarin), keyboard, gamepad, online rooms, Cloudflare `worker.js` deploy unchanged.
- No large downloads; all new art is code (three.js geometry, canvas and inline SVG).
- Saved progress format is extended only, never reset.

## Progress log
(updated after each commit)
- Round 2: Coral Reef and Star Station tunnel hills are round rocks now (coral lumps under the sea, craters on the moon) instead of flat boxes. Phone portrait looks down more steeply (64° instead of 52°) so the board fills more of the tall screen.
- Round 3: every world's tunnel hills (not the city's) are round domes now: green hills with snowy peaks in Misty Mountains, ice-cream scoops with sprinkles in Candy Land.
- Round 4: Quick Play buttons on phones keep their labels readable on top of the pictures (they used to be covered); ranking tabs stay on one line.
- Round 5: on a landscape phone (about 390 px tall) the whole title screen fits without scrolling: tighter buttons, one-line missions, the four small buttons on one row.
- Round 6: checked turning the phone mid-level (portrait → landscape → portrait): the pieces, the level and the layout all survive, and the camera matches a fresh landscape start. Added this as a smoke test (14 tests).
- Round 7: Lava Ridge ground is a lighter warm ash, so the brown track stands out (it was brown on dark brown, hard to follow, worst at sunset).
- Round 8: on a landscape phone the level-complete window was taller than the screen (the Levels button was cut off). Result and crash windows are compact there now, with the buttons in one row (46 px tall), and scroll if ever needed.
- Round 9: checked the check-in and repair windows on phones (both fit). On a portrait phone the seven check-in days wrapped unevenly; they are even one-line boxes now.
- Round 10: played all three Today's Trip stops on phones (results fit, bonus paid). Fixed: in Rush on a portrait phone the 2-minute countdown was hidden (the compact top bar hides the clock); it shows during Rush now.
- Round 11: Super mode with a full gadget belt and 3-player split screen look right on phones. The Time freeze gadget used ⏸️, which looks like a pause button on the belt; it is an ice cube 🧊 now (belt, frozen clock, help, README).
- Round 12: scanned every phone screen for small tap targets. The GO button was only 30 px tall in portrait; it is 48 px now. Mission swap, Repair, ranking tabs and the on/off toggles are at least 40–44 px. (Settings checkboxes are small but their whole label row is tappable.)
- Round 13: fewer draw calls. Still scenery is merged into one mesh per material, and swaying/bobbing objects are merged inside themselves. Trees sway on the high tier only. Meshes drawn per board: high 457–990 (was 694–1290), medium 356–709, low 262–597; most phone boards are now under the ~500 budget. Screenshots unchanged.
- Round 14: on medium/low quality kelp and aliens stand still like trees (merged), and glowing crystals merge but keep glowing. Coral Reef and Star Station on medium went from ~600-700 meshes to 471-564; every board is now ≤564 on medium and ≤475 on low.
- Round 15 (plan item 10): README and How to play updated for tonight's work: 110 levels / 11 worlds with Coral Reef and Star Station, Today's Trip, swipe-to-draw and the picture coach, phone portrait/landscape layouts, and the Graphics setting (what Medium/Low change).
- Round 16: re-checked gadgets after the merge work (trap detector flashes the dead ends, X-ray shows inside hills); no new bugs.

- Round 17: pop-up messages (hints, stickers, missions) used to appear over the middle of the board, covering the gaps; in a level they now sit under the top bar (in the empty sky on portrait phones, beside the panel in landscape).

- Round 18: on a portrait phone the Online screen's card was 520 px wide on a 390 px screen, cutting off Create a room and Join. Cards are capped at the screen width now, and a new smoke test checks every menu card fits at 390 px (15 tests).

- Round 19: small phones (360 and 320 px wide): the Today's Trip dots stuck out of the button and the title ran into them, and the level grid and world cards overflowed at 320 px. Grids shrink to fit now and the trip button is smaller there; every menu fits at 844×390, 360×740 and 320×568.

- Round 20: on the smallest landscape phone (568×320, iPhone SE) the side control panel was too tall: the piece chips overlapped the buttons and GO was cut off. A tighter panel there fits everything; 320×568 portrait was already fine.

- Round 21: on small landscape phones (568×320, 667×375) the Today's Trip button ran past the screen edge and the small buttons didn't fit; Play and Trip now share the row, the pills wrap, and the trip button is compact there (the title screen scrolls a little at 320 px tall).

### Round 2 (second night): polish, phone bugs, performance, a new world
- Phone screenshots (390×844, 844×390) fixed: the Today's Trip title ran into its dots on a 390 px phone; distant floating islands showed up behind the top bar or as a blurred smudge behind the control panel (now hidden for that camera framing); the gadget count badge was clipped in the landscape side panel; portrait levels sit the board right above the panel, with the sky (and pop-ups) above it, instead of an empty band between board and panel.
- 3D models: the engine has a face (big shiny eyes that blink, rosy cheeks, a smile; the cow-catcher sits lower so it doesn't hide the smile). The passenger coach's roof was turned the wrong way (an arch across the coach); it is a proper arched roof along the coach with eaves now.
- Phone performance: shadow maps are redrawn every other frame on medium/low (every frame on high); the menu background runs at 30 fps on medium/low; the low tier uses the cheaper shadow filter; the timer only touches the page when its number changes. Fewer draw calls: tunnel hills are merged (a bamboo hill was ~40 meshes), ponds join the merged scenery, rockets/dishes/koi merge everything but their moving part, and crystals are solid so they merge. Medium: every board measured is ≤ 493 drawn meshes (level 110 was 556).
- New world 🌸 Blossom Garden, levels 111–120 (old levels unchanged; tested): peach blossom trees, bamboo, red lanterns that glow (and light up at night), hexagonal pavilions, koi ponds (the koi swim on high), bamboo-topped tunnel hills and blossom petals drifting over the board. 4–5 pieces with a crossing and a tunnel. Also in Quick Play, online rooms and Today's Trip.
- Bug: online rooms silently refused Reef and Space puzzles (the server's list and the lobby menu were never updated). Fixed, plus Garden, with a unit test that every difficulty is accepted.

### Round 3 (third night): scenery polish, framing, new engines
- Phone screenshots fixed: in landscape the Today's Trip title was cut off by its dots; on a landscape (and portrait) phone the waiting train at the start could be cut off by the screen edge, since the tight framing only looked at the grid (the start and goal tracks are now part of the framing); pop-up messages were capped at half the screen width (left: 50%), so on a portrait phone they wrapped into narrow 3-line boxes.
- 3D models: clouds have flat bellies and shade from a bright top to a cooler underside; the island's rocky underside was almost black and is now readable rock (and one mesh instead of 15; night mode no longer mistakes it for a lit window); houses have framed windows with crosses, flower boxes, side windows, a door frame with a brass knob and a step, and a roof ridge; windmills have lattice sails on wooden spars, a cap ring, a door and a window.
- Performance: windmills are merged (tower in one go, the sails inside their turning hub), so the extra detail costs nothing: level 1 on medium went from 365 to 352 drawn meshes.
- New content: two new engines in the Garage, 🚋 Tram (🪙 150: boxy, window band, pantograph, no steam) and 🚄 Bullet (earned with 100 stars: long smooth nose, windscreen, sleek matching coaches). All three engines share the blinking face. Saves gain `owned.engines` / `skin.engine` (old saves get Steam; unit-tested).

### Round 4 (fourth night): phone flows, lighter celebrations, weather
- Scripted more phone flows at 390×844 and 844×390 (every menu screen, a crash, the level-complete window, a night level, Rush). Fixed: on a landscape phone the crash window covered a "New sticker" pop-up that appeared at the same moment (half hidden behind it). Reward pop-ups (stickers, missions) now wait while a window is open and show when it closes; passing hints are not replayed.
- Bug: the animated water shader has ice, lava and candy styles, but no world asked for them, so on medium/high quality frozen ponds, lava pools and candy ponds were all blue water (low quality, without the shader, was right). Fixed, with a smoke test.
- Performance: confetti and sparkle stars were one mesh/sprite each (up to ~130 extra draw calls at the moment of winning). They are two instanced meshes now: a win adds ~7 draw calls. Measured on medium (390×844, 3× screen, DPR capped at 1.5): level 1 ≈ 350 calls idle and driving, 357 at the win; level 115 ≈ 402–412. `__rq.renderInfo` shows the live numbers.
- 3D: bigger confetti and a second shower of confetti and stars from high above the goal, so the win reads on a phone.
- New: weather drifting over the board (not on low quality): maple leaves in Maple Hills, snowflakes in Snowy Peaks, embers rising at Lava Ridge (Blossom Garden's petals now use the same one-draw-call code). Two new stickers: 🚋 Ding ding! (buy the Tram) and 🚉 Engine shed (have all three engines): 50 stickers.

### Round 5 (fifth night): online and Super mode on phones, stations, split screen, horns
- Scripted an online room with two phones (host portrait, guest landscape), Super mode and the X-ray gadget. Fixed: in a landscape online race the opponent's card sat on top of the docked control panel's header (it now goes top-left, under the top bar); in Super mode the "👀 3" look-countdown was hidden behind the level pop-up (pop-ups now sit below it while it counts).
- Portrait split screen: every row now has the same room for its board (the first row used to lose the top bar's height, so Player 1's board was smaller in a 3-player race), and wide, short rows use a lower camera so the board fills the width.
- 3D: stations have window frames, a bench under the canopy, lamps at the platform ends (they light up at night), a rounded scalloped trim on the canopy, planters by the door, and hands on the goal clock. Each station is merged (only its flag waves), so draw calls went down: level 1 on medium 350 → 344.
- New: tap your train to toot its horn. The steam engine whistles and puffs a big cloud, the 🚋 Tram rings its bell, the 🚄 Bullet train plays a station chime and sparkles; the engine hops and the passengers wave. Secret sticker 📯 Toot toot! (51 stickers). Tapping a gap still places a piece (smoke-tested).

### Round 6 (sixth night): Toy Town
- Checked phone screenshots (levels 3, 47, 115 portrait/landscape) and draw calls: every board is ≤473 meshes on medium and ≤388 on low, so performance was already in budget.
- New world 🧸 Toy Town, levels 121–130 (old levels 1–120 and all old Quick Play seeds checked unchanged; every new level and 300 random Toy Town puzzles have exactly one answer): a playroom with a mint play mat and a yellow toy-box border, block towers, teddy bears, spinning tops that twirl, balloons that float on their strings, paddling pools with a rubber duck going round, and pink play-dough tunnel hills topped with blocks. 5–6 pieces with a crossing and a tunnel, between Master and Ultimate in Today's Trip. In Quick Play, online rooms (server list and lobby), the world sticker (52 stickers), README. Also fixed: the world list had no colour for Blossom Garden (its level buttons fell back to the default) and no top-bar badge colour.
- Round 7: checked Toy Town and Blossom Garden at sunset and night. Toy Town's bright yellow border turned heavy orange at sunset and olive at night; it is a paler butter yellow now. New: soap bubbles float up over Toy Town (one draw call, not on low quality, like the other weather).
- Round 8: with 13 worlds the Adventure screen on a phone was a whole screen of world cards, and the level buttons started below the bottom edge (976 px on an 844 px phone). On phones the worlds are now a sideways strip (the chosen world is wider, shows its description and stays in view), so the levels sit right under it; in landscape all ten levels are in one row. The whole screen fits at 390×844 and 844×390.
- Round 9: tap a toy in Toy Town (teddy, spinning top, balloon) and it hops and spins with a squeaky boing; secret sticker 🧸 Big hug for tapping a teddy (53 stickers). Each tappable toy is merged inside itself, so Toy Town stays at ≤473 meshes on medium and ≤383 on low.
- Round 10: How to play has a new card on tapping your train (horn) and the Toy Town toys. Checked the Garage on a phone with all three engines (fine).
- Round 11: the 🚋 Tram pulled the steam train's coach and brown cargo wagon; it now has two matching tram sections (body colour, light stripe, window band, roof), like the Bullet train's matching coaches. Checked in the Garage and in a level (crash and win).
- Round 12: three new daily missions (16 in the pool): toot your train's horn 3 times, finish a puzzle under the stars (a night puzzle), finish a Today's Trip stop. The win event now says whether the puzzle was at night and part of the Trip.
- Round 13: checked the new missions on the phone title screen (fit in both orientations). The coins/stars/streak/repair chips wrapped onto two lines on a portrait phone; they are on one row now at 390, 360 and 320 px.
- Round 14: two new stickers (55): ✨ Stargazer for finishing a puzzle at night, 🧭 Day tripper for finishing all three stops of a Today's Trip.
- Round 15: on a portrait phone the board sat right on the control panel, so a goal station in the bottom row touched it; a 12 px gap now keeps the near edge and its station clear.
- Round 16: on the narrowest phones (≤360 px, e.g. 320×568) the Hint button wrapped onto a row of its own, so the panel took over half the screen; all six buttons now share one row and the board is bigger.
- Round 18 (final): checked safe areas (top bar, menus, pop-ups and panels all use them; viewport-fit=cover), all 22 tests pass, deployed with `wrangler deploy` to https://railway.tszwing.net (HTTP 200; the live files include Toy Town and the new stickers and missions; /api/top answers 200). Not merged to main.

### Round 19
- Life in the air (new `critters.js`, one instanced mesh per kind, so a whole flock is one draw call): butterflies flutter over Green Valley, Blossom Garden and Candy Land (unlit, so their colours stay bright; tap one and it zooms off: new sticker 🦋 Butterfly friend and mission "Tap a butterfly in Green Valley"); a loose V of birds loops in the sky beyond the far edge of the board (they first flew past the camera as big black shapes, so they keep to the far side); tumbleweeds bounce round the edge of Sunny Canyon. New weather: sand blowing across Sunny Canyon and multicoloured sprinkles falling on Candy Land. No birds, sand or sprinkles on Low (butterflies stay, fewer); no butterflies or birds at night. Level 1 on medium: 347 draw calls (budget ~500).
- Content: four new daily missions (20 in the pool): 3 Quick Play puzzles, a level with 5+ pieces, a puzzle at sunset, tap a butterfly. Two new stickers (57): 🦋 Butterfly friend, 🌅 Golden hour (finish a sunset puzzle). The win event now says whether it was sunset and which world.
- Phones: on the smallest landscape phone (568×320) in Super mode, "Remember the track!" was centred on the whole screen and half hidden behind the docked panel; it is centred in the free space now. In a portrait online race (320×568) the Super mode "👀 3" countdown was hidden behind the opponent's card (it now sits left of it), and the top bar cut "Online race" to "Onl…" (the title is "🌐 Race" and the round chip is compact on narrow phones). Checked 320×568 and 568×320 levels, the online lobby and race: nothing off screen, no sideways scroll.
- New smoke test: butterflies and birds over the meadow, tumbleweeds in the desert, none at night, and tapping a butterfly earns its sticker without placing a piece (23 tests).
- All 23 tests pass; pushed and deployed with `wrangler deploy` to https://railway.tszwing.net (HTTP 200, the live files include `critters.js` and the new stickers; /api/top answers 200). Not merged to main.

### Round 20
- More life, building on `critters.js` (each kind one instanced, vertex-coloured mesh): ducks paddle round the ponds in Green Valley and Maple Hills (tap one: it quacks and flaps up); penguins waddle round the edge of Snowy Peaks with the odd belly slide, turning back before any track, gap or station (the first try walked right through the waiting train); hot-air balloons with striped envelopes drift in the far sky over Green Valley, Maple Hills, Blossom Garden and Sunny Canyon, filling the empty sky above the board on portrait phones (first placed too high, behind the top bar). Draw calls on medium: level 1 352, level 21 331 (budget ~500).
- Content: three new daily missions (23): finish 5 levels, 2 levels without a hint, tap 3 animals. Two new stickers (59): 🐧 Penguin pal, 🦆 Quack!
- Phones: split-screen races on a 320 px phone showed the title as "R." between the round chip and the mic; it steps aside there now. In split-screen Super mode the "👀 3" countdown sat in the middle of each board, over the track you are trying to remember; it is in each player's panel header now. Checked Rush, split screen (portrait and landscape), Garage, Sticker book, Quick Play and the title at 320×568 and 568×320: nothing off screen, no sideways scroll.
- New smoke tests: penguins never come within a cell of the track and hop when tapped, ducks quack when tapped (stickers, no piece placed); the split-screen countdown is in the panels (25 tests).
- All 25 tests pass; pushed and deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

### Round 21
- Merged origin/main into this branch first (only the voice near-miss commits, which this branch already had; nothing lost).
- Night sky (new `nightsky.js`): a big sleepy moon with a face (closed eyes, rosy cheeks) and a soft glow on every night puzzle outside the reef and space. It is placed for each camera framing in sky that is actually free: clear of the board's outline on screen, the top bar and the panel (above the board on a portrait phone, tucked in the corner of the sky beside the board in landscape, hidden on the smallest phones where there is no free sky). Tap it: it wakes up with big eyes and a smile, bounces, a few shooting stars streak away from it and it plays a twinkle; shooting stars also cross its part of the sky every few seconds (not on Low). The "new sticker" pop-up waits until the moon has woken up, since it would cover it.
- Toy Town: tap a block tower and it topples over with a wooden clatter, lies there a moment, then springs back up with a wobble. It always falls sideways on screen (one falling away from the camera looked just like one standing up from the steep view).
- Performance: each tappable toy's parts are now one vertex-coloured mesh (a four-colour tower was four draw calls). Medium: Toy Town 443–470 calls (was ≤473; the first try with tappable towers was 533), level 10 at night 344; Low: Toy Town 384.
- Content: two stickers (61): 🧱 Timber! (knock over a block tower), 🌝 Hello, Moon (tap the sleepy moon). Two daily missions (25): play with 3 toys in Toy Town, wake up the Moon on a night puzzle.
- New smoke test: the moon is up and in open sky on a portrait and a landscape phone, tapping it earns the sticker (after it wakes) without placing a piece; a tapped block tower tips right over and stands back up (26 tests).

### Round 22
- origin/main had nothing new.
- Screens: swept 360×780, 780×360, 412×915, 915×412, 932×430, 667×375, 768×1024, 820×1180 and 1180×820 (nothing off screen, no sideways scroll). Fixed on a portrait tablet (820×1180, 768×1024): the board floated in the middle with an empty band of ~185 px above the control panel; it now sits on the panel with the sky above, from a slightly steeper camera, so it is bigger. Touch-only tablets no longer show the keyboard-shortcuts row in the panel (a tablet with a trackpad still does).
- Toy Town: wind-up toy biplanes (red body, yellow and blue wings, a pilot in a leather cap, a brass wind-up key, a whirring propeller) circle the far sky, in the open band above the board on a portrait phone. Tap one and it does a loop-the-loop with a wind-up whirr. Two draw calls for all of them (body and propellers instanced); Toy Town medium 450. The sticker pop-up waits until the loop is done (like the moon's).
- Content: sticker ✈️ Loop the loop (62); the "play with 3 toys" mission counts planes.
- New smoke tests: planes are in the sky below the top bar and loop when tapped (sticker, no piece placed); on a portrait tablet the board sits just above the panel and there is no keyboard row (28 tests).

### Round 23
- origin/main had nothing new.
- Trains: the steam engine has coupling rods, a steel bar along each side joining crank pins on its three wheels, going round with them as it drives (the wheels, rods and anything else that rolls now move through one `train.roll(distance)`).
- New engine 🧸 Toy Train, earned by finishing 5 Toy Town levels: a wooden wind-up engine (plank base, painted boiler, peg chimney with a ball on top, block cab, big round wooden wheels, a brass wind-up key at the back that turns as it drives, the same blinking face) pulling two wooden wagons in its paint colour, one with a stack of building blocks and one with three peg people. Its horn is a squeaky toot-toot. Medium: level 3 with it is 319 draw calls (steam 349).
- Saves: the 🚉 Engine shed sticker was "every engine"; it now names the first three (Steam, Tram, Bullet), so adding an engine does not make it harder. New sticker 🪀 Wind it up! for earning the Toy Train (63).
- Phones: with four engines the Garage buttons wrapped into uneven rows (three rows at 320 px); they are an even grid now (2×2 on phones, one row in landscape), and long "earn it" notes wrap.
- Tests: a unit test (the Toy Train comes with the 5th Toy Town level, the Engine shed still means the first three), and a smoke test (the Toy Train wins a level with its key turning; the steam engine has a rod each side) (30 tests).

### Round 24
- origin/main had nothing new.
- Safe areas: desktop and headless browsers always report 0, so notches could never be checked. New testing aid `?safe=top,right,bottom,left` (px) pretends to be a notched phone; the CSS now reads `var(--sa-*, env(safe-area-inset-*))`, so real phones are unchanged. Checked a portrait iPhone (47 top, 34 bottom) and landscape with the notch left/right (47) and the home bar (21): top bar, panel, level pop-ups and the win state all stay clear; menus scroll inside their safe padding.
- Title screen: when the menu backdrop is a night board, the moon sat half-hidden behind the title card, and because the backdrop is reframed every frame while it turns, the moon's free-sky search ran every frame. The backdrop has no moon now (and no search).
- Worlds: 🚁 a little yellow helicopter (bubble window, tail rotor, skids, spinning blades; two instanced meshes) hovers in a lazy figure of eight in Junction City's sky; tap it and it hops and spins round with a wokka-wokka. Misty Mountains finally has mist: soft lumpy sheets drifting slowly across, low over the board (one instanced mesh, not on Low), faint enough that the track stays clear. Draw calls on medium: level 63 356, level 73 405.
- Content: stickers 🚁 Whirlybird (tap the helicopter) and 🎺 Band practice (toot all four engines' horns; toots now say which engine, counted in `tally.horns`, which old saves start empty) (65). Mission: tap something flying, a toy plane, the helicopter or the Moon (26).
- Tests: unit test for the horn tally on an old save; smoke test for the helicopter, the mist and a notched landscape phone via `?safe=` (32 tests).

### Round 25
- origin/main had nothing new.
- Notches, the rest of the game: with `?safe=` checked Rush, the pause menu and 2- and 3-player split screen in portrait and landscape (notch 47, home bar 21/34): every bar, panel, pop-up and countdown stays clear. Found: a 3-player race on a landscape phone has columns ~220–265 px wide (narrower still beside a notch), and the button labels ran into each other ("Straigh|Right"). Panels narrower than 280 px now show big arrows only (GO keeps its word); 2-player and portrait races are unchanged.
- Lava Ridge: a volcano on its own floating island in the far sky, leaning back a little so the steep camera sees its side (first try it was a brown dome seen from above): a dark cone with glowing lava streaks painted into its faces, a glowing crater, and smoke puffing straight up. Tap it: it rumbles, the crater flares, a dark plume and a shower of lava blobs fly out and fall back. Four draw calls; level 53 on medium 369. Lava Ridge also gets the circling birds (dark).
- Content: sticker 🔥 Lava show (66). The sticker pop-up waits for the eruption, like the moon's and the planes'.
- Test: the volcano is in the open sky on a portrait phone and erupts when tapped (sticker, no piece placed); a notched 3-player landscape race has arrow-only buttons with nothing overlapping (33 tests).

### Round 26
- origin/main had nothing new.
- Stone Quarry, the last world with nothing going on: a little yellow dump truck (cab, six wheels, an orange tipping bed full of rocks, a beacon on the roof). It drives along the very edge of the island, outside the scenery, on the longest free stretch: the board passes it where every track, gap, station and piece of scenery stands, and it backs up slowly with its beacon flashing amber before any of them (round corners it turns smoothly). If no stretch is 3 units long there is no truck (7 of the 10 quarry levels have one). Tap it: beep beep, the bed tips back and the rocks rattle. Three draw calls.
- Night: animals are asleep at night, but the volcano and the truck now stay out on night levels; at Lava Ridge's night level the glowing volcano and the moon take opposite sides of the sky.
- Landscape: the volcano's crater sat behind the top bar and only its dark underside peeked out under the title chip (by day too). For each framing it is now hidden (smoke and all, and not tappable) when its crater would be behind the top bar.
- Content: sticker 🚚 Dump truck (67).
- Test: the truck never comes within 1.5 of the track while driving, and tips its load when tapped (sticker, no piece placed) (34 tests).

### Round 27
- origin/main had nothing new.
- Toy Town: one or two jack-in-the-boxes on empty bits of the floor (clear of track and scenery, towards the front so they are on screen): a red box with yellow and blue stripes and a brass crank, which gives a little shake every few seconds. Tap one: a music-box tune, then POP, the lid flies open (hinged at the back, so it opens away from the camera; first try it flipped towards the camera and hid the clown) and a clown with a frilly collar, red nose and pointed hat springs out, leaning towards the camera so its face shows, bobs on its spring and ducks back in. Three draw calls for all of them; they stay out at night (toys don't sleep). Placed from the world's own random numbers, so levels and saves are untouched. Toy Town on medium: 435–496 draw calls across its 10 levels (budget ~500).
- How to play was out of date: it said 45 stickers (now counted live, 68) and only listed the Tram and Bullet engines. New card "👀 Tap everything!" lists what reacts to a tap in each world; the horn card includes the Toy Train's squeak.
- Content: sticker 🎁 Surprise! (68); the "play with 3 toys" mission counts jack-in-the-boxes.
- Test: a jack-in-the-box is on screen by day and at night and pops when tapped (sticker, no piece placed); How to play shows the real sticker count (35 tests).

### Round 28
- origin/main had nothing new.
- Performance: Toy Town had reached 496 draw calls on Medium (budget ~500), so before adding anything I broke the count down by object. The scenery was not the problem: the player's train alone was 139 draw calls on every level of every world (dozens of little parts, each with its own material instance and, on Medium and High, its own outline), and each waiting passenger ~12. Now each car's still parts are merged into a few meshes with their colours baked into the vertices (glowing windows and lamps merged by colour and glow, so night mode still lights them); wheels, coupling rods, the blinking eyes, the Toy Train's key and the driver stay separate, each merged within itself. Passengers: body, hat and cheeks in one mesh, eyes in another, arms on their own. Merged meshes get one dark ink outline. The outline pass now skips parts hidden by a merge, and the scenery merge skips them too.
- Medium (390×844): level 1 362 → 255 draw calls, level 10 (night) 354 → 246, Toy Town 121 458 → 349, 126 496 → 387, 130 485 → 377. High (desktop) Toy Town 126: 632. Garage close-ups and levels look the same.
- New test: on Medium, level 1 stays ≤ 300 draw calls, Toy Town 126 ≤ 440, and the train is ≤ 40 meshes (36 tests).

### Round 29
- First committed Round 28's work (it had been left uncommitted; all 36 tests passed) and merged nothing from origin/main (already in).
- Wins: a daytime win now brings a rainbow (one mesh, seven bands baked into vertex colours) arching up beyond the far edge of the board while the confetti falls; it fades after ~7 s. First try it reached up behind the top bar and its feet hung in mid-air above the board; it now stands with its feet behind the island and shrinks until its top clears the top of the view. A landscape phone or a desktop has no sky above the board, so there it doesn't appear. A night win sets off five fireworks from behind the board: a rising trail of sparks, then a burst of one colour, with a thump and crackle (they share the confetti stars' instanced mesh, whose pool went 160 → 320). First try they burst too low and small.
- Toy Town: a toy xylophone (wooden frame, six coloured bars, a pair of mallets) on an empty bit of floor clear of track, scenery and the jack-in-the-boxes, on 6 of the 10 levels. The bars are ~6 px apart on a phone, too small to aim at, so every tap anywhere near it plays the next note of Twinkle, Twinkle, Little Star and lights that bar up; a long pause starts the tune again. (The test first tapped right between two bars and missed, so the whole instrument is a round tap area.) Two draw calls; Toy Town 126 on medium 388.
- Content: stickers 🎶 Ding dong! (tap the xylophone) and secret 🎼 Twinkle, twinkle (play the whole tune) (70). Missions: finish 5 levels without crashing, solve 8 puzzles in one Rush (28); the "play with 3 toys" mission counts the xylophone.
- New smoke test: the xylophone is on screen and 14 taps play the tune (both stickers, no piece placed); a day win shows the rainbow, a night win fills the sky with fireworks (37 tests).
- All 37 tests pass; pushed, offline cache bumped to railquest-v17 and deployed with `wrangler deploy` to https://railway.tszwing.net (Rounds 28 and 29 together). Not merged to main.

### Round 30
- origin/main had nothing new.
- Candy Land: a gingerbread man (a flat cookie with white icing eyes, smile, buttons and cuffs, and a red bow tie) runs round the edge of the island, turning back before any track, gap or station, two of them on Medium and High. A flat cookie seen side-on is just a brown stick (the first try, running along the sides), so he always faces the camera and rocks from foot to foot as he runs. Tap him: a giggle, a big jump with a spin, and he runs off twice as fast. One draw call; level 85 on medium 327. The penguins' walk round the edge is now a shared `edgeRing()`.
- Star Station: a flying saucer (silver disc, glass dome with a little green pilot, a ring of coloured lights) drifts about the far sky. Tap it: a rising hum, it wobbles and shines a green tractor beam down, then whooshes off to one side and back. Two draw calls (the beam is additive and only drawn while it shines). Like the helicopter it is up in the sky above the board, so on a landscape phone it is above the view.
- Checked a day win on the smallest portrait phone (320×568): there is no sky above the board, so no rainbow, as intended.
- Content: stickers 🛸 Beam me up! and 🍪 Can't catch me! (72); the "tap something flying" mission counts the saucer.
- New smoke test: the gingerbread man never comes within a cell of the track and jumps when tapped; the saucer is on screen and beams when tapped (stickers, no piece placed) (38 tests).
- All 38 tests pass; pushed, offline cache railquest-v18, deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

### Round 31
- origin/main had nothing new.
- Coral Reef: a sea turtle (domed shell with darker plates, pale belly, head, four flippers) swims slow loops in the open water beyond the reef, rolling gently as it paddles. Tap it: a string of bubbly blubs and a head-over-heels somersault. One draw call; level 91 on medium 345.
- Misty Mountains: a little white mountain goat (woolly body, curled horns, a beard, dark legs) bounds round the edge of the island on the shared `edgeRing()`, turning back before any track, gap or station, and now and then stops to look about. Tap it: a wobbly bleat and a big leap. One draw call; level 71 on medium 273.
- Content: stickers 🐢 Turtle twirl and 🐐 Mountain goat (74). New mission: tap 5 things that move on the boards (29); the "tap 3 animals" mission counts goats and turtles.
- New smoke test: the goat never comes within a cell of the track and leaps when tapped; the turtle is on screen and somersaults (stickers, no piece placed) (39 tests).
- All 39 tests pass; pushed, offline cache railquest-v19, deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

### Round 32
- origin/main had nothing new.
- Night: the engine shines a soft beam of light ahead of it, from the lamp forward and down onto the track (one additive cone that flickers very slightly; on every graphics setting, including Low where there is no spotlight). Level 10 at night on medium: 252 draw calls.
- Phones: a little buzz in the hand: a tiny tick when a piece is placed (buttons, tapping a gap, swipe-to-draw), a bump on a crash and a happy pattern on a win. A new Settings switch "Buzz on a phone" (on by default) turns it off; it only shows on touch devices that can vibrate. The voice-control buzzes were already there.
- Content: sticker 🌙 Night owl for finishing 5 puzzles at night, counted in `tally.nights` (old saves start at 0) (75).
- Tests: smoke test (the engine has one headlight beam at night; placing a piece buzzes, and doesn't with Buzz off) and a unit test (the fifth night win earns Night owl, a day win doesn't count) (41 tests).
- All 41 tests pass; pushed, offline cache railquest-v20, deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

### Round 33
- origin/main had nothing new.
- Phones, a real bug: on the smallest landscape phone (568×320) with a notch, a Candy Land level with six pieces and a full gadget belt in Super mode pushed GO out of the docked panel (only its top edge showed; the panel had to scroll). On screens under 360 px tall the six buttons now share one row with icons only (GO keeps its word), gadget buttons are 40 px, and the panel takes 45% of the width instead of 40%, so every button stays ≥ 36 px. Checked 640×360, 568×320 (notched) and 360×640: GO inside the panel, no scrolling, nothing overlapping.
- Blossom Garden: tap one of the red lanterns and a glowing paper sky lantern grows out of it and floats up and away, swaying, then fades (up to four at once, one draw call; by day and at night, when it is prettiest). Its lantern positions come from the scenery, so nothing new is placed.
- Sunny Canyon: the tumbleweeds can be tapped: one great bounce.
- Content: stickers 🏮 Sky lantern and 🌵 Tumble! (77).
- New smoke tests: GO fits the panel on a notched 568×320 phone with six pieces and four gadgets (buttons ≥ 34 px); a tapped lantern sends up a sky lantern and a tapped tumbleweed bounces (stickers, no piece placed) (43 tests).
- All 43 tests pass; pushed, offline cache railquest-v21, deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

### Round 34
- origin/main had nothing new.
- New world 🦕 Dino Valley, levels 131–140 (levels 1–130 and every old Quick Play difficulty checked identical to before, seed by seed; all ten new levels have exactly one answer): a warm jungle sky, ferns, little cycad palms with scaly trunks, palms, nests of big spotted dinosaur eggs, boulders on the rails (rocks 0.75) and mossy jungle tunnel hills topped with cycads or ferns. 5–6 pieces with a crossing and a tunnel, like Toy Town. A friendly long-neck dinosaur (sky blue: the first, mint green one vanished into the grass) plods round the edge of the island on `edgeRing()`, stopping to look about; tap it and it rears up on its hind legs with a deep roar. Medium: 269–290 draw calls.
- Wired in everywhere a world goes: Quick Play button, both race difficulty menus, the online server's list, Today's Trip (between Toy Town and Ultimate), the world colour and the top-bar badge, "140 levels" on the title.
- Content: stickers 🦖 Roar! and the Dino Valley world sticker (79); the "tap 3 animals" mission counts the dinosaur.
- Tests: unit test (levels 131 and 140 are Dino Valley); smoke test (the dinosaur never comes within a cell of the track and roars when tapped; sticker, no piece placed) (44 tests).
- All 44 tests pass; pushed, offline cache railquest-v22, deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

### Round 35
- origin/main had nothing new.
- Dino Valley: tap a nest of eggs and a baby dinosaur pops up out of it with a crack and a squeak, a scrap of eggshell pushed back on its head, looks left and right, and ducks back in after a couple of seconds. First try it faced forward like the grown-up, and from the steep camera all you saw was the white top of its shell, which looked like one more egg; it now leans back so its face looks up at you, and it is bigger and rises higher. Nest positions come from the scenery (like the Blossom Garden lanterns); one draw call for every baby in the level.
- The birds circling Dino Valley are pterosaurs now: bigger (×1.8) and plum-brown.
- Phones: checked a six-piece Dino Valley level with four gadgets in Super mode on 640×360, a notched 568×320 and 360×640: GO inside the panel, no scrolling, nothing overlapping, every button ≥ 36 px.
- Content: sticker 🐣 Hatchling (80).
- New smoke test: a nest near the front is on screen and tapping it hatches exactly one baby (sticker, no piece placed) (45 tests).
- All 45 tests pass; pushed, offline cache railquest-v23, deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

### Round 36
- origin/main had nothing new.
- New engine 🦕 Dino Train, earned by finishing 5 Dino Valley levels (like the Toy Train with Toy Town): a painted boiler body with orange plates along its back, a long neck curving up from the front to a smiling head with nostrils, from which it puffs its steam, and a tail behind the cab. It pulls its own wagons: a nest of big spotted eggs on straw, and a baby dinosaur having a ride. Its horn is the dinosaur's roar. First try its face sat inside the head (a red blob); it is on the front of the head now. Level 1 on medium: 248 draw calls (steam 255).
- Garage: with five engines the grid went 2, 2, 1 on a phone and 4, 1 in landscape; the odd one out now takes the whole last row, so it stays even.
- Content: sticker 🦕 Dino express for earning it (81). Band practice still means the first four horns.
- Test: unit test (the Dino Train comes with the 5th Dino Valley level; Toy Town levels don't count) (46 tests).
- All 46 tests pass; pushed, offline cache railquest-v24, deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

### Round 37
- origin/main had nothing new.
- Night: animals used to just vanish on night puzzles. Now the Dino Valley dinosaur and the Misty Mountains goat lie asleep at the front edge of the island (clear of the track, as near the middle as it can be; the first try put them in the bottom-left corner, half off a phone's screen), legs tucked under, breathing slowly, with three "Z"s rising, drifting and fading in turn (sprites from one shared canvas texture). Tap one: a long wobbly yawn, it half gets up and turns towards you, then settles back down. Medium: level 140 272 draw calls, level 80 296.
- Content: sticker 😴 Sleepyhead (82).
- New smoke test: on levels 140 and 80 the sleeper is the right animal, it is night, it is on screen, and tapping it earns the sticker without placing a piece (47 tests).
- All 47 tests pass; pushed, offline cache railquest-v25, deployed with `wrangler deploy` to https://railway.tszwing.net. Not merged to main.

## Notes for Joe (roadmap work kept apart from this branch)
This branch (`overnight-upgrade`) has Phase 1 of the roadmap (sticker book, Rush; PR #7) plus tonight's work. It does **not** have:
- **Phase 2** on local branch `phase2` (`b56aa21`, not pushed): switches, rivers, cows + whistle, night levels (levels 91–130), boss levels with two trains, engine shed, player cards, drone view, tilt, rumble, break reminder, ghost race, weekly cup, move to a new phone. Unit-tested after merging; the full browser pass was not finished.
- **Phase 3**, unfinished (stopped at the usage limit), uncommitted in `.claude/worktrees/agent-*` (party mode/team play, track builder, story + portal/passenger worlds, replays/home station, reminder/toy train).
- **Clash to sort out:** tonight added Coral Reef and Star Station as levels 91–110 and sunsets/nights; Phase 2 also adds worlds from level 91 and night levels. Later rounds appended Blossom Garden (levels 111–120) and Toy Town (121–130), so this branch now has 130 levels, the same count as Phase 2 but different worlds after level 90. Merging needs one level order (old levels must not change) and one night style.
- `.claude/worktrees/*` were committed as gitlinks in `7203e4c` by the first overnight step; they should be removed from git and ignored.

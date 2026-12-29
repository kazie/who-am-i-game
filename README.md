# Who Am I?

A browser party game. Everyone gets a secret identity that the whole table can see, except
you. Ask yes/no questions out loud (in the room or on a video call) until you work out who you are.

## How a game goes

Every player has the same buttons, and the group decides together. The player who created the
room is also the **host**: if someone forgets to press a button or drops out, the host can move
their turn on or remove them. If the host's tab leaves or goes quiet, hosting passes to the
player whose tab takes over running the room (see "How it works"), so there is always a host.

1. **Create a room.** Someone picks a theme ("Famous scientists", "Animals", …) and shares the
   5-letter room code or link. Short on ideas, or time? Pick a **ready-made pack** instead
   (Big cats, Animals, Famous scientists, Landmarks, Famous paintings): everyone gets a random
   card from it, with a Wikipedia picture, and nobody has to write.
2. **Lobby.** Players join with the code and their name. While they wait, a short "How to play"
   card explains the game. When everyone is in, anyone starts the writing round (with a pack,
   anyone hands out the cards and the game skips to step 4).
3. **Writing.** Each player writes **one** card for the theme, **for someone else**: the cards
   are shuffled, so you never get the one you wrote. Adding a picture link is
   optional but strongly encouraged. Any of these work:
   - a Wikipedia article, e.g. `https://en.wikipedia.org/wiki/Marie_Curie` (its main picture is used)
   - a picture on Wikipedia, i.e. the link you get after clicking an image
     (`…/wiki/Red_fox#/media/File:….jpg`), or a Commons `File:` page
   - a direct image URL, e.g. `https://upload.wikimedia.org/…jpg`
4. **Playing.** Anyone presses **Hand out identities** once all entries are in. Entries are
   shuffled so nobody gets the one they wrote. You see everyone else's card and picture, but
   your own says "Who am I?".
   - The first time a browser sees a deal, the others' cards stay covered until the player taps
     **Got it** on a short note: never say what's on someone else's card. (A first-time player
     once read the cards out loud.) The **How to play** button shows the rules again any time.
   - Whose turn it is stays stuck to the top of the screen, with that player's card named, so
     you can answer without scrolling. Below it are **their cards**; your own card and your
     notes sit in a column beside them on a computer, or in a dock at the bottom of a phone.
   - The app rotates turns. On your turn, ask one yes/no question out loud, then press
     **Done, next player**. Turns pass over players who are away.
   - Think you know? Press **I want to guess** and say it out loud. You can't see your own
     card, so the **others vote**: a majority of the players who are around (away players
     don't block it) decides whether it's **Correct** or **Not quite**.
   - A correct guess reveals your card and scores points: with N players, the first correct
     guess of the round earns **N-1**, the next N-2, and so on down to 0. A wrong guess just
     passes the turn, and you keep playing.
   - If the active player has gone away, anyone can skip their turn. The host can skip anyone's
     turn at any time, even during a vote (after an "are you sure").
   - The host can remove any player, even mid-round (after an "are you sure"). The card a
     removed (or departed) player wrote stays in play for whoever has to guess it. Leaving
     mid-round takes you out of the round for good, so the app asks first.
   - When it becomes your turn, or a guess needs your vote, your phone beeps and vibrates and
     a background tab shows it in its title. **Alerts** switches the sound and vibration off.
     (Browsers only allow the sound after you have tapped or clicked somewhere on the page.)
   - **My notes**: jot down what you've learned about your card ("Am I an animal?" Yes), with
     the answer in one tap. Notes are grouped by answer (Yes, No, Not sure, not answered yet);
     tap a note to move it up or down in its group, edit it or remove it. Only you see them, on
     your own device, and they start over each round.
   - The app counts each player's turns this round. Solved cards show how many it took
     ("Solved in 4 turns").
5. **Round over.** The round ends when everyone has guessed theirs, or early if a majority votes
   to end it (anyone still guessing gets 0). All cards are revealed.
6. **Again, or finish.** Anyone can start the next round with a new theme or a pack. Points add
   up over rounds. When the group has had enough, a majority votes to finish, and the player
   with the most points wins (ties share the win).

### The presentation screen

Every room has a **Presentation screen** link (`#/room/<CODE>/screen`). Open it on a TV,
or share that window in your video call. It shows how to join (a QR code that opens the room
on a phone, plus the site's address and the room code for typing in by hand), whose turn it
is, the live vote, the points and, at the end, the winner. It only watches and never joins as
a player.

Everyone can see the screen, including the person whose card it would show, so it **never
shows an unsolved card**. Cards appear there once they are guessed, or when the round ends.
Each player still sees the others' cards on their own device.

### See an example first

The start page links to **See an example game** (`#/example`). Five friends play two rounds
of "Big cats" (lion, tiger, serval, caracal, puma, …) with real Wikipedia pictures. You can
step through it and look at any player's phone next to the presentation screen. The example is
played by the real game rules (`src/example/bigCats.ts`), so it never goes out of date.

## Running it

The game needs [event-bridge](https://github.com/kazie/event-bridge) as its message relay:

```sh
# in a checkout of event-bridge
nix develop --command just dev              # ws://localhost:8080/ws
```

Then, in this repo. With [Nix](https://nixos.org), `nix develop` (or `direnv allow`, thanks to
`.envrc`) gives you Node and pnpm. Otherwise install Node 22+ and pnpm yourself.

```sh
pnpm install
cp .env.example .env   # optional: point VITE_BRIDGE_URL somewhere else
pnpm dev
```

Open the app in a few tabs or browsers to play against yourself. Each tab is its own player.

| Script             | What it does                     |
| ------------------ | -------------------------------- |
| `pnpm dev`         | Vite dev server                  |
| `pnpm build`       | Production build into `dist/`    |
| `pnpm test`        | Unit tests (Vitest)              |
| `pnpm lint`        | ESLint + Prettier check          |
| `pnpm typecheck`   | vue-tsc                          |
| `pnpm story:dev`   | Histoire component stories       |
| `pnpm story:build` | Static stories into `.histoire/` |

To play a round over a running bridge as part of the tests:

```sh
BRIDGE_URL=ws://localhost:8080/ws pnpm test
```

### Design

The look (index cards on a table, two typefaces, no emoji icons) is written down in
[DESIGN.md](DESIGN.md), and `src/design.test.ts` checks the rules it can. Read it before
changing anything visual.

### Stories

`pnpm story:dev` opens Histoire with a story for every component and view, in folders
(Basics, Start, Room, Presentation screen):

- every state of the room screen (join form, connecting, removed, closed, each phase, warning
  banners), built from fixed states with `src/example/staticRoom.ts`;
- the presentation screen in every phase;
- a live game over an in-memory bridge;
- the whole Big cats walkthrough, step by step.

`src/stories.test.ts` fails if a component or view has no story, and if a story would lay
out for Histoire's window instead of the preview: with `iframe: false`, or in a grid (which
has no iframe) when it uses media queries or `vw`. Helpers made only for stories end in
`.stories.ts`, and ESLint keeps them and Histoire out of the game. In Histoire,
`histoire.config.ts` scopes `style.css` to the stories so it doesn't restyle Histoire itself,
and `src/histoire.css` lays the previews on the table.

To host the game publicly over `https`, the bridge needs TLS: browsers only let an `https`
page connect to a `wss://` bridge. Build with `VITE_BRIDGE_URL=wss://your-bridge/ws`.

## How it works

- Each room is one bridge topic, `who-am-i/<CODE>`. Nothing else on the bridge is touched.
  The connection, with its reconnecting, is event-bridge's own client,
  [`@kazie/event-bridge-client`](https://github.com/kazie/event-bridge/blob/master/client/README.md).
- The bridge only relays live messages: it has no history, presence or auth. Because of
  that, **one player's tab is the relay** and holds the state: the creator's, to begin with.
  That player is also the host: the reducer lets the host skip any turn and remove any player,
  and otherwise it applies the same rules to its own clicks as to everyone else's.
  Players send small messages (`hello`, `submit`, `deal`, `guess`, `vote`, `pass`,
  `endVote`, …). The relay runs them through a pure reducer
  (`src/game/reducer.ts`) and broadcasts a full state snapshot after every change and every
  10 s. Players keep saying `hello` until a snapshot lists them, because the
  bridge drops anything sent before the relay subscribed.
- A player that hasn't been heard from for 75 s shows as _away_ (hidden tabs only get timers about once a minute, so a tab also checks in as soon as it is visible again). Players also see a
  warning when the relay tab goes quiet. Anyone can remove a player who is watching, or who
  went away before the cards were dealt; the host (the relay) can remove anyone. Removed players stay out unless they join again as a new
  player. A player removed, or leaving, while the cards are out leaves the card they wrote
  behind (`departed` in the state) until the next round, so nobody loses the card they are
  guessing.
- **The relay moves on when its tab does.** If the relay player leaves, their tab hands the
  room to the next player who is around (in seat order; spectators never relay). If the relay
  tab goes quiet instead (crashed, closed, laptop asleep), the first player in line takes
  over after about 75–85 s, the next one 20 s later if that didn't happen, and so on. Every
  change of relay bumps the snapshot version, and every tab, the relay's included, follows
  the highest version (ties go to the lower player id). So a relay tab that comes back
  late sees the newer snapshots and steps down instead of rolling the room back. The room
  only ends when the relay leaves and nobody else is around.
- Seats live in `sessionStorage`. Reloading a tab keeps your seat, and a reloaded relay
  tab resumes the room, if it is still the relay. The app reminds whoever relays to keep
  their tab open.
- The relay's tab, every player during a round, and the presentation screen ask the browser
  to keep the screen on (Screen Wake Lock, on `https` or `localhost`), so a device going to
  sleep doesn't stall the room. The app has a web app manifest, so phones can install it
  ("Add to Home Screen").
- Every client receives every assignment and the UI hides your own. Someone could peek
  in devtools, which is fine for a party game.
- **Trust:** the bridge has no authentication, so the game trusts everyone who can
  publish on the bridge. Incoming messages are checked for shape and safe links, so a broken
  or malicious message can't crash the page or plant a `javascript:` link. But anyone on the
  bridge can impersonate the relay: a fake snapshot with a higher version that names any
  player as relay takes over or freezes a room. Run the bridge where only your players can
  reach it. Fixing this properly needs publish rights in the bridge (only the relay may
  publish snapshots to its room) or signed snapshots. Right after a takeover, two tabs may
  relay for a moment; they settle within a heartbeat, and a click that reached only the
  losing one is lost.
- Anyone can join while entries are still being written. Anyone who joins after the cards are dealt watches as a spectator until the next round.

```
src/
  bridge/      getBridge (this tab's connection) and its stand-in for stories
  game/        protocol types, reducer, assignment, packs, Wikipedia lookup, useRoom, alerts
  components/  UI components plus *.story.vue for Histoire
  views/       Home and Room routes
```

## CI and deployment

`.github/workflows/ci.yml` runs lint, typecheck, tests, the app build and the story build on
every push and pull request. On `master` it publishes the **Histoire stories** to **GitHub
Pages**. The game itself is not deployed: it needs a running bridge.

One-time setup in the GitHub repository: **Settings → Pages → Build and deployment →
Source:** choose **GitHub Actions**.

The stories need no server: inside Histoire `src/bridge/getBridge.ts` is swapped for a stand-in
that refuses to connect (`histoire.config.ts`), and stories use the in-memory `MemoryHub` from
`@kazie/event-bridge-client/memory`. Preview the published site with
`pnpm story:build && pnpm story:preview`.

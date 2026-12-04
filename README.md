# Sliced Fruit 🍉

A smooth, cartoony 3D fruit-slicing betting game (PWA) — Fruit Ninja mechanics
with real-stakes framing, played as **Single Shot** rounds through the
[Rollerz SDK](https://rollerz.dev). Place a bet, then swipe to slice: the
rolling prize above each fruit lands like a slot reel and adds to (or takes
from) your round total, which lands exactly on the server's payout when the
timer ends. Disguised bombs blow a hole in the total when it runs hot.

Works on mobile (finger swipe) and desktop (mouse / trackpad swipe) and
installs as a PWA.

## Running

It's a static site — serve the repo root over HTTP (ES modules and the service
worker don't run from `file://`):

```bash
npm start          # python3 -m http.server 8000
```

Then open `http://localhost:8000`. Real rounds need the Rollerz SDK script
configured (see below); for offline development, set
`backend.provider: 'practice'` in [`js/config.js`](js/config.js).

## Game flow

1. **Menu** — a night-sky attract screen: the blender sits centre stage under
   a light beam, confetti drifts, and whole fruit and pre-sliced halves tumble
   past. The balance and the bet stepper come from the server; the stepper
   only offers the play amounts the server allows.
2. **Play** — pressing the button sends one Single Shot `play(stake)` during
   the 3-2-1 countdown. Before any fruit flies, the server has debited the
   stake and fixed the round's payout (`totalWinAmount` = multiplier × stake).
3. **30-second round** — every sliced (or blended) fruit adds a share of the
   stake, positive or negative, and the total travels to that payout.
4. **Settle** — at time-up the total lands exactly on the payout (any small
   remainder comes out of the blender as a final blend), then `collect()`
   settles the round. The results screen shows the bet, the server's
   multiplier, the payout, the net and the balance after settlement.

## Where the math lives

**The server decides every payout.** The page never computes, sends or
influences an outcome: the SDK sends no engine parameters from the page, and
`play()` returns the payout before the round starts. Everything the game does
afterwards — the paytables, the director, bombs, golden fruit, frenzy, the
blender — only choreographs how the round total travels to that number.

- **The director** (`js/rng.js`) works in integer minor units, like the SDK.
  It tilts each fruit's paytable toward whatever value closes the gap to the
  payout by the final second: gently early, firmly late. Heavy slicing that
  runs the total hot draws disguised bombs; a lagging total draws big wins.
  When it is further off course than a paytable can steer, it pays the needed
  value directly. Its pace estimate counts slices over a sliding window, so a
  swipe through three fruit doesn't read as twenty slices a second.
- **Exact landing.** When the timer runs out, `settle()` snaps the total onto
  the payout and the remainder is shown as the final blend, so the total on
  screen always ends on what the server pays. Measured remainders: 0.4–2.3%
  of the round under heavy slicing, under 9% with no input at all.
- **The blender makes the result reachable without input.** It patrols the
  bottom of the screen and catches falling fruit through the same director,
  so an idle player still watches the total travel to the payout.
- **Golden fruit** only appear while the total has real room to grow, and the
  multiplier (×1.5/×2/×3) is picked among those that won't overshoot the
  payout by much.
- **Frenzy** is a rare mid-round window: the sky goes dark, fruit glows, and
  far more of it flies up. Its values come from the same director, so it adds
  spectacle without changing the payout.

## Rollerz SDK integration

`js/backend.js` runs each round as one Single Shot play, following the SDK's
types (`@rollerz/sdk` / `@rollerz/types` 0.2.0, installed as dev dependencies
for editor autocomplete via `jsconfig.json`):

| Step | Call | Notes |
| --- | --- | --- |
| Start | `init(gameId, { engineId: Engines.SINGLE_SHOT })` | A platform launch names the game itself; `gameId` is the fallback. |
| Open | `openGame()` | Balance, currency, play amounts (choice `shot`), demo/real mode. |
| Resume | `collect(resume.roundId)` | A round left open by a reload or a dropped connection is settled first; the player is told what it paid. |
| Play | `play(stake, { choice: 'shot' })` | `stake` must be one of `getPlayAmounts()`. Returns `totalWinAmount` and `data.multiple`. |
| Settle | `collect(roundId)` | Required after every round. Idempotent, so it is retried with backoff. |

**Errors** are mapped to what the player sees (`classifyError`):

| Situation | Codes | What happens |
| --- | --- | --- |
| Session over | `SESSION_EXPIRED`, `PLAYER_UNAUTHORIZED`, `SERVER_UNAUTHORIZED`, `LAUNCH_CREDENTIAL_MISSING` | "Session ended" with a link back to the launch's lobby. |
| Outcome unknown | `CLIENT_TIMEOUT` on play, `ROUND_OPEN`, `PLAY_IN_PROGRESS`, `RECOVER_REQUIRED` | The stake is **never** re-sent. "Reload to finish settling"; the reload resumes and pays the round. |
| Never sent | `BRIDGE_NOT_READY` | Retried automatically. |
| No backend | `BRIDGE_READY_TIMEOUT`, `OPEN_TIMEOUT`, `ENGINE_NOT_AVAILABLE`, script missing | "Can't reach the game server". There is no silent fallback to fake money. |
| Refused | anything else (e.g. insufficient balance) | A message; the balance refreshes from the error when it carries one. |

**Other safeguards:** the SDK script must load over https (SRI supported via
`integrity`); the service worker never caches cross-origin requests, so the
SDK can't be pinned to a stale build and no money call is ever answered from
a cache; the platform's `GAME_CLOSE_REQUESTED` closes the SDK session; demo
and practice sessions are badged on screen; `window.game` is only exposed with
`?debug`, and even then can only change visuals, never a balance or payout.

**To finish setup:** set `backend.rollerz.scriptUrl` in `js/config.js` to the
SDK script for the target environment, from the Rollerz docs. The npm
package's `dist/sdk.global.js` is a *development* build wired to a localhost
bridge — it is for types and local tooling, not for shipping.

## Tuning

Everything lives in [`js/config.js`](js/config.js):

| Knob | What it does |
| --- | --- |
| `backend.provider` | `'rollerz'` (real rounds) or `'practice'` (offline, fake money, badged). |
| `backend.rollerz.*` | SDK script URL, SRI hash, logging, collect retries. |
| `backend.practice.*` | The practice backend's balance, play amounts and local multiplier ladder. |
| `director.*` | How hard/late results are steered toward the payout. |
| `fruits[].paytable` | Per-fruit value shapes (`mult` × share); negative entries are the bombs. Presentation only. |
| `fruits[].valueFactor` / `weight` | Per-fruit value swing size and spawn frequency. |
| `golden`, `frenzy` | Bonus feature frequency and feel. |
| `blender.*` | Catch mouth size, patrol/hunt speed, and how eagerly it steps in. |
| `spawn`, `physics`, `swipe` | Pacing, arcs, and slice feel. |

## Building for another host

There is no bundler — the game is plain ES modules with Three.js vendored in —
so the build just assembles the runtime files into `dist/`:

```bash
npm run build      # -> dist/
npm run preview    # serve dist/ at http://localhost:8000
```

Upload the **contents** of `dist/` so `index.html` sits at the top level. All
paths are relative, so serving it from a subfolder works too. The manifest is
named `manifest.json` (not `.webmanifest`) for hosts that reject that
extension. `node_modules/` (the SDK types) is never part of the build.

## Stack

Vanilla ES modules + [Three.js](https://threejs.org) (vendored in `lib/`,
MIT — see `lib/THREE-LICENSE`). No bundler, no runtime dependencies, and no
image assets: every fruit is procedural geometry (`js/fruits.js`) wearing
textures painted to canvases at load time (`js/textures.js`).

The title, countdown and frenzy banner use the
[Bungee](https://github.com/djrrb/Bungee) display face (SIL OFL, vendored in
`fonts/` with its licence) so the lettering is identical on every device.

`npm run build` emits only web-safe file extensions — hosts often reject
unknown or extensionless uploads — and inlines the Three.js MIT notice into the
top of its bundle, so `lib/THREE-LICENSE` stays in the repo but never needs to
be uploaded. Anything skipped is listed in the build output.

The project also carries the Rollerz agent skill in `.claude/skills/` (from
`npx @rollerz/sdk install`), which points coding agents at the Rollerz docs.

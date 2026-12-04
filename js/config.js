// ============================================================================
// Sliced Fruit — central tuning file.
//
// The money lives on the server. With the `rollerz` backend, every round is
// one Single Shot play: the server debits the stake, decides the multiplier,
// and pays `totalWinAmount` (= multiplier × stake) at collect. Nothing in this
// file can change what a round pays. The paytables, director and bonuses below
// only choreograph HOW the round total travels to that server-decided amount.
// ============================================================================

export const CONFIG = {
  backend: {
    // 'rollerz' — real Single Shot rounds through the Rollerz SDK.
    // 'practice' — offline, local, fake money, for development only. It is
    //   labelled PRACTICE on screen and is never chosen automatically: if the
    //   Rollerz SDK can't load, the game shows an error instead of falling back.
    provider: 'rollerz',

    rollerz: {
      // Fallback id only: a platform launch names the game itself (`gameId=`).
      gameId: 'sliced-fruit',
      // The scripts for the environment the game targets, loaded in this
      // order: the SDK, then Ragency (the SDK extension that checks the win
      // shown on screen against the win paid). Each SDK build fixes its own
      // environment and bridge, so these are the TESTING environment's; take
      // the production URLs from the production docs at launch. The npm
      // package's dist/sdk.global.js is a development build wired to a
      // localhost bridge, for types only. `global` is the name each script
      // defines; one the host page already loaded is not loaded again.
      // `integrity` takes an optional Subresource Integrity hash ('sha384-…').
      scripts: [
        { src: 'https://test.rollerz.dev/sdk/sdk.global.js', global: 'RollerzSDK', integrity: '' },
        { src: 'https://test.rollerz.dev/ragency/ragency.global.js', global: 'ragency', integrity: '' },
      ],
      // Single Shot preset (its ladder of bands): '' keeps the engine's
      // default, 'classic' (0, 0.5, 1, 2, 5, 20). Others: 'steady' (0–3),
      // 'spiky' (0–100), 'always-pays' (0.2–5), 'ragency' (0–49.98).
      preset: '',
      // Testing only: force every round's outcome — 'NO_WIN', 'TOP_BAND', or
      // 'BAND_0' to 'BAND_11'. Honoured only where the server allows test
      // outcomes; anywhere else every play is refused. Keep '' to ship.
      testOutcome: '',
      enableLogging: false,
      // collect() is idempotent, so a failed collect is retried this many
      // times with backoff before asking the player to reload.
      collectAttempts: 6,
      // How long to wait for the SDK script to load before giving up.
      scriptTimeoutMs: 15000,
    },

    practice: {
      // Everything here is in major units (dollars) for readability.
      startingBalance: 1000,
      playAmounts: [1, 5, 10, 20, 50],
      defaultPlayAmount: 10,
      // Target return-to-player of the local stand-in for the server roll.
      rtp: 1.0,
      // Local stand-in for the server's multiplier ladder. Weights are
      // free-form: rng.js rescales `t` so the expected value equals `rtp`.
      roundOutcomes: [
        { t: 0.0, w: 8 },
        { t: 0.3, w: 22 },
        { t: 0.6, w: 20 },
        { t: 0.9, w: 18 },
        { t: 1.2, w: 14 },
        { t: 1.8, w: 10 },
        { t: 2.5, w: 5 },
        { t: 4.0, w: 2.4 },
        { t: 8.0, w: 0.6 },
      ],
    },
  },

  roundSeconds: 30,

  // How hard the director pulls slice outcomes toward the round target.
  director: {
    expectedSlices: 18,// slices a typical round is budgeted for — one average
                       // slice is worth bet/expectedSlices before multipliers
    minBias: 0.12,     // steering strength at the start of the round
    maxBias: 1.9,      // steering strength in the final seconds
    ramp: 1.6,         // >1 = stays subtle early, tightens late
    minSliceRate: 0.4, // assumed slices/sec floor when estimating what's left
    rateWindow: 6,     // seconds of recent slicing used to estimate the pace
    jitter: 0.35,      // random wobble on the desired per-slice value
  },

  // Fruit catalogue. Per fruit:
  //   weight      — relative spawn frequency
  //   valueFactor — how big this fruit's value swings are relative to the
  //                 baseline slice share (bigger fruit, bigger swings)
  //   paytable    — possible outcomes as multiples of this fruit's share.
  //                 Negative entries are the disguised bombs. Free-form:
  //                 rng.js rescales mults so every fruit's EV matches,
  //                 keeping the game non-skill-based across fruit choice.
  fruits: [
    {
      id: 'watermelon', name: 'Watermelon',
      weight: 16, valueFactor: 2.0, radius: 1.15,
      skin: 0x2f9e44, flesh: 0xff5d5d, rind: 0xd8f5c9, accent: 0x1e6f30,
      paytable: [
        { mult: -2.0, w: 14 }, { mult: 0.0, w: 16 }, { mult: 0.8, w: 30 },
        { mult: 2.0, w: 22 }, { mult: 5.0, w: 14 }, { mult: 10.0, w: 4 },
      ],
    },
    {
      id: 'orange', name: 'Orange',
      weight: 18, valueFactor: 1.0, radius: 0.72,
      skin: 0xff922b, flesh: 0xffc078, rind: 0xfff4e6, accent: 0xe8590c,
      paytable: [
        { mult: -1.5, w: 12 }, { mult: 0.5, w: 30 }, { mult: 1.0, w: 30 },
        { mult: 1.8, w: 18 }, { mult: 3.5, w: 10 },
      ],
    },
    {
      id: 'apple', name: 'Apple',
      weight: 18, valueFactor: 1.0, radius: 0.68,
      skin: 0xe03131, flesh: 0xf8f0d0, rind: 0xfff0f0, accent: 0x862e2e,
      paytable: [
        { mult: -1.0, w: 15 }, { mult: 0.5, w: 25 }, { mult: 1.0, w: 30 },
        { mult: 2.0, w: 20 }, { mult: 3.2, w: 10 },
      ],
    },
    {
      id: 'banana', name: 'Banana',
      weight: 20, valueFactor: 0.5, radius: 0.8,
      skin: 0xffd43b, flesh: 0xfff3bf, rind: 0xf5e089, accent: 0xb08d1a,
      paytable: [
        { mult: -1.0, w: 10 }, { mult: 0.6, w: 34 }, { mult: 1.0, w: 32 },
        { mult: 1.6, w: 16 }, { mult: 2.5, w: 8 },
      ],
    },
    {
      id: 'pineapple', name: 'Pineapple',
      weight: 16, valueFactor: 1.5, radius: 1.0,
      skin: 0xe8b12e, flesh: 0xffe066, rind: 0xf7d97c, accent: 0x2f9e44,
      paytable: [
        { mult: -2.0, w: 13 }, { mult: 0.0, w: 15 }, { mult: 0.8, w: 28 },
        { mult: 1.8, w: 24 }, { mult: 4.0, w: 15 }, { mult: 8.0, w: 5 },
      ],
    },
    {
      id: 'lemon', name: 'Lemon',
      weight: 16, valueFactor: 0.75, radius: 0.6,
      skin: 0xffdd33, flesh: 0xfdf3a6, rind: 0xfffbe0, accent: 0xe0b000,
      paytable: [
        { mult: -1.0, w: 10 }, { mult: 0.6, w: 32 }, { mult: 1.0, w: 30 },
        { mult: 1.5, w: 18 }, { mult: 2.2, w: 10 },
      ],
    },
    {
      id: 'passionfruit', name: 'Passionfruit',
      weight: 12, valueFactor: 1.0, radius: 0.62,
      skin: 0x6b2d5c, flesh: 0xffb340, rind: 0xf3e2c7, accent: 0x3d1a35,
      paytable: [
        { mult: -2.5, w: 12 }, { mult: 0.0, w: 16 }, { mult: 0.8, w: 26 },
        { mult: 2.0, w: 22 }, { mult: 6.0, w: 18 }, { mult: 12.0, w: 6 },
      ],
    },
    {
      id: 'pomegranate', name: 'Pomegranate',
      weight: 12, valueFactor: 1.25, radius: 0.78,
      skin: 0xc0273d, flesh: 0xff4d6d, rind: 0xf7d6c4, accent: 0x7a1024,
      paytable: [
        { mult: -2.0, w: 13 }, { mult: 0.5, w: 24 }, { mult: 1.0, w: 26 },
        { mult: 2.5, w: 20 }, { mult: 5.0, w: 12 }, { mult: 9.0, w: 5 },
      ],
    },
    {
      id: 'avocado', name: 'Avocado',
      weight: 12, valueFactor: 1.5, radius: 0.85,
      skin: 0x3f5d28, flesh: 0xbcd97e, rind: 0x2c4519, accent: 0x7a5230,
      paytable: [
        { mult: -1.5, w: 14 }, { mult: 0.4, w: 22 }, { mult: 1.0, w: 30 },
        { mult: 2.0, w: 22 }, { mult: 4.0, w: 12 },
      ],
    },
  ],

  // Golden bonus fruit: rare, unmistakably golden, never a bomb. Slicing one
  // multiplies the current round total (or grants a flat bonus share if the
  // total is at/below zero, so it always feels like a win).
  golden: {
    chance: 0.05,        // probability per spawned fruit
    cutoffSeconds: 10,   // never spawns in the last N seconds (gives the
                         // director time to re-balance after a multiplier)
    multipliers: [
      { m: 1.5, w: 60 }, { m: 2, w: 30 }, { m: 3, w: 10 },
    ],
  },

  // Frenzy: a rare mid-round bonus period — the sky goes dark, fruit glows,
  // and way more of it flies up for a few seconds. Values still come from the
  // same director budget, so frenzy adds spectacle and action, not free EV.
  frenzy: {
    chance: 0.3,             // probability a round gets a frenzy at all
    duration: 10,            // seconds
    earliestStart: 6,        // seconds into the round
    latestEndMargin: 4,      // must finish this many seconds before time-up
    spawnIntervalScale: 0.38,// spawn much faster…
    extraBatch: 2,           // …and more per batch…
    maxConcurrent: 12,       // …with a higher on-screen cap
  },

  // The blender patrolling the bottom of the screen. It is what makes the
  // round's rolled result reachable without player input: caught fruit run
  // through the same director as sliced fruit, so the total still travels to
  // its target if the player never touches the screen. It only hunts when the
  // total drifts off the pace, so active players rarely lose fruit to it.
  blender: {
    enabled: true,
    radius: 0.95,          // catch mouth half-width, in world units
    rimOffset: 2.95,       // mouth height above the bottom of the view
    patrolSpeed: 2.2,      // drifting speed when the round is on pace
    huntSpeed: 8.0,        // speed when it is chasing a landing spot
    catchCooldown: 0.85,   // min seconds between catches
    hungerThreshold: 1.1,  // hunt once |off-pace| exceeds this × slice share
    lateSeconds: 7,        // in the last N seconds, hunt to close any gap
    lateThreshold: 0.4,    // …once the remaining gap exceeds this × share
    ambientCatchChance: 0.55, // menu attract loop: catch some fruit for show
  },

  spawn: {
    // In-round pacing: interval eases from `startInterval` to `endInterval`
    // over the round, batch size ramps too.
    startInterval: 1.5,
    endInterval: 0.8,
    minBatch: 1,
    maxBatch: 3,
    maxConcurrent: 7,
    // Menu (ambient) pacing — the attract loop behind the menu.
    ambientInterval: 1.6,
    ambientBatch: 3,
    ambientMaxConcurrent: 7,
    decorChance: 0.45,   // chance each ambient batch also launches a pre-sliced fruit
  },

  // Menu dressing.
  menu: {
    confetti: 150,       // drifting coloured cubes filling the menu sky
  },

  physics: {
    gravity: 13.5,
    launchYMin: 12.0,   // vertical launch speed range
    launchYMax: 16.5,
    driftX: 2.6,        // max horizontal drift speed
    spin: 2.2,          // max angular speed (rad/s)
    killY: -4,          // despawn when below this and falling
  },

  swipe: {
    minSpeed: 0.22,     // px per ms below which a drag doesn't slice
    pad: 14,            // extra slice hit padding in px
    trailMs: 130,       // how long the blade trail persists
  },
};

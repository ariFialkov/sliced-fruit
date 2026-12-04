// ============================================================================
// Backends: where a round's money is decided.
//
// The game talks to one interface and never computes a payout itself:
//
//   connect()       -> { balance, currency, mode, playAmounts, defaultPlayAmount, ladder, resumed }
//   play(amount)    -> { roundId, stake, payout, multiple, band, ladder, balance }  (balance after the debit)
//   collect(round)  -> { balance, payout }                                         (balance after the payout)
//   showWin(roundId, total)        — the round total on screen changed
//   reportPlayedOut(roundId, win)  — the round's result has been fully shown
//   resetShownWin()                — the HUD went back to zero between rounds
//   formatMoney(minorUnits) -> string
//
// Every amount is an integer in minor units (cents), exactly as the SDK uses
// them. `payout` is the server's totalWinAmount: the stake times `multiple`.
//
// RollerzBackend runs each round as one Single Shot play (a single-request
// engine) through the Rollerz SDK, and reports what the game shows to
// Ragency, the SDK extension that checks the win on screen against the win
// paid. PracticeBackend is an offline, fake-money stand-in for development;
// it is only ever used when config.backend.provider says so.
//
// Errors reach the game as BackendError with a `kind` the UI acts on:
//   'retry'         — nothing happened on the server; trying again is safe
//   'recover'       — the outcome is unknown or a round is open on the server;
//                     reload, and openGame() resumes and settles it
//   'session-ended' — the launch is over; send the player back to the lobby
//   'unavailable'   — the game can't reach its backend at all
//   'rejected'      — the server refused this request (shown as a message)
// ============================================================================

/** @typedef {import('@rollerz/types').GameSession} GameSession */
/** @typedef {import('@rollerz/types').Currency} Currency */
/** @typedef {import('@rollerz/types').SingleShotRound} SingleShotRound */
/** @typedef {import('@rollerz/types').GamePlayResult<SingleShotRound>} SingleShotResult */

import { pickWeighted } from './rng.js';

export class BackendError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.name = 'BackendError';
    this.kind = kind;
    Object.assign(this, extra);
  }
}

// From @rollerz/types: the codes after which the launch is over.
const SESSION_END_CODES = new Set([
  'SESSION_EXPIRED', 'PLAYER_UNAUTHORIZED', 'SERVER_UNAUTHORIZED', 'LAUNCH_CREDENTIAL_MISSING',
]);

const SINGLE_SHOT = 'single-shot';
const SINGLE_SHOT_CHOICE = 'shot';
// GAME_CHEAT_NAME_PATTERN in @rollerz/types: letters, digits and _ : , . -
const TEST_OUTCOME_PATTERN = /^[A-Za-z0-9_:,.-]{1,64}$/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Maps an SDK error to what the game should do about it. `during` matters:
// a play that timed out may or may not have been placed, so it is never
// retried blindly; a collect is idempotent, so it always may be.
export function classifyError(err, during) {
  const code = err?.code;
  const msg = err?.message || 'Unexpected error';
  const extra = { code, status: err?.status, balance: err?.balance, lobbyUrl: err?.lobbyUrl, exitTarget: err?.exitTarget };
  if (code && SESSION_END_CODES.has(code)) {
    return new BackendError('session-ended', 'Your session has ended.', extra);
  }
  switch (code) {
    case 'BRIDGE_NOT_READY':
      // The request was never sent.
      return new BackendError('retry', 'Connection not ready.', extra);
    case 'CLIENT_TIMEOUT':
      // The request may have reached the server. For a play that means the
      // stake may be debited: never play again, recover the round instead.
      return during === 'collect'
        ? new BackendError('retry', 'The server took too long to answer.', extra)
        : new BackendError('recover', 'The connection timed out mid-round.', extra);
    case 'PLAY_IN_PROGRESS':
    case 'ROUND_OPEN':
    case 'RECOVER_REQUIRED':
      return new BackendError('recover', 'A round is still open on the server.', extra);
    case 'BRIDGE_READY_TIMEOUT':
    case 'OPEN_TIMEOUT':
    case 'ENGINE_NOT_AVAILABLE':
      return new BackendError('unavailable', msg, extra);
    default:
      if (during === 'connect') return new BackendError('unavailable', msg, extra);
      // A 5xx or a network failure (no status) on collect is worth retrying.
      if (during === 'collect' && (!err?.status || err.status >= 500)) {
        return new BackendError('retry', msg, extra);
      }
      return new BackendError('rejected', msg, extra);
  }
}

// --- money formatting ---------------------------------------------------------

const USD = { code: 'USD', prefix: '$', suffix: '', grouping: ',', decimal: '.', precision: 2 };

function groupDigits(intStr, sep) {
  return sep ? intStr.replace(/\B(?=(\d{3})+(?!\d))/g, sep) : intStr;
}

/**
 * Formats integer minor units with the session's currency: 10^precision minor
 * units per major unit. Falls back to USD when the session names none.
 * @param {number} minor
 * @param {Currency} [currency]
 */
export function formatMinor(minor, currency) {
  const c = currency || USD;
  const precision = Number.isInteger(c.precision) && c.precision >= 0 ? c.precision : 2;
  const neg = minor < 0;
  const fixed = (Math.abs(minor) / 10 ** precision).toFixed(precision);
  const [int, frac] = fixed.split('.');
  const body = groupDigits(int, c.grouping ?? ',') + (frac ? (c.decimal ?? '.') + frac : '');
  return `${neg ? '−' : ''}${c.prefix ?? ''}${body}${c.suffix ?? ''}`;
}

// The ladder of multiples a Single Shot preset can land in, read defensively
// from engine params ({ payouts: [...] }).
function ladderFrom(params) {
  const list = params && (params.payouts ?? params.bands);
  return Array.isArray(list) && list.length && list.every((v) => Number.isFinite(v)) ? [...list] : null;
}

// --- script loading -------------------------------------------------------------

// Loads one script unless the host page already provided its global. Only
// https scripts are accepted (plus localhost for a local sdk-server).
function loadScript({ src, global, integrity }, timeoutMs) {
  if (window[global]) return Promise.resolve();
  if (!src) {
    return Promise.reject(new BackendError('unavailable',
      `The ${global} script is not configured (config.backend.rollerz.scripts).`));
  }
  let url;
  try {
    url = new URL(src, window.location.href);
  } catch {
    return Promise.reject(new BackendError('unavailable', `The ${global} script URL is invalid.`));
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    return Promise.reject(new BackendError('unavailable', `The ${global} script must load over https.`));
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url.href;
    if (integrity) {
      s.integrity = integrity;
      s.crossOrigin = 'anonymous';
    }
    const timer = setTimeout(() => reject(new BackendError('unavailable', `The ${global} script took too long to load.`)), timeoutMs);
    s.onload = () => {
      clearTimeout(timer);
      if (window[global]) resolve();
      else reject(new BackendError('unavailable', `The ${global} script loaded but did not start.`));
    };
    s.onerror = () => {
      clearTimeout(timer);
      reject(new BackendError('unavailable', `The ${global} script could not be loaded.`));
    };
    document.head.appendChild(s);
  });
}

// --- Rollerz SDK ----------------------------------------------------------------

export class RollerzBackend {
  constructor(cfg, { onCloseRequested } = {}) {
    this.cfg = cfg;
    this.onCloseRequested = onCloseRequested;
    this.sdk = null;
    /** @type {GameSession|null} */
    this.session = null;
    this.currency = null;
    this.choice = SINGLE_SHOT_CHOICE;
    this.playAmounts = [];
    this.ladder = null;
    this.openRoundId = null;
  }

  formatMoney(minor) {
    return formatMinor(minor, this.currency);
  }

  // Ragency never throws or blocks by contract; guard anyway so reporting can
  // never take the game down.
  ragency(method, arg) {
    try {
      return window.ragency?.[method]?.(arg);
    } catch {
      return undefined;
    }
  }

  async connect() {
    if (this.cfg.testOutcome && !TEST_OUTCOME_PATTERN.test(this.cfg.testOutcome)) {
      throw new BackendError('unavailable', 'config.backend.rollerz.testOutcome is not a valid outcome name.');
    }
    try {
      // In order: the SDK, then Ragency, which registers itself with the SDK
      // and must be in place before init/open lists the extensions.
      for (const script of this.cfg.scripts) await loadScript(script, this.cfg.scriptTimeoutMs);
      this.sdk = window.RollerzSDK;
      const sdk = this.sdk;
      if (this.cfg.enableLogging) this.ragency('setLogging', true);
      await sdk.init(this.cfg.gameId, {
        engineId: sdk.Engines?.SINGLE_SHOT ?? SINGLE_SHOT,
        enableLogging: !!this.cfg.enableLogging,
        platformEvents: {
          // The platform asks the game to close: stop and end the session.
          GAME_CLOSE_REQUESTED: () => {
            sdk.close();
            this.onCloseRequested?.();
          },
        },
      });
      this.session = await sdk.openGame();
    } catch (err) {
      throw err instanceof BackendError ? err : classifyError(err, 'connect');
    }

    const s = this.session;
    if (s.engineId && s.engineId !== SINGLE_SHOT) {
      throw new BackendError('unavailable', `The session opened engine "${s.engineId}", not Single Shot.`);
    }
    this.currency = s.currency || USD;

    const choices = this.sdk.getChoices();
    this.choice = choices.includes(SINGLE_SHOT_CHOICE) ? SINGLE_SHOT_CHOICE : this.sdk.getDefaultChoice();
    if (!this.choice) throw new BackendError('unavailable', 'This game has no playable choice right now.');
    this.playAmounts = this.sdk.getPlayAmounts({ choice: this.choice });
    if (!this.playAmounts.length) throw new BackendError('unavailable', 'This game has no play amounts right now.');
    const info = s.choices?.find((c) => c.choice === this.choice);

    // A round left unfinished by a reload or a dropped connection: settle it
    // before anything else, so the player is paid and the next play is free.
    let resumed = null;
    let balance = s.balance;
    if (s.resume?.roundId) {
      const settled = await this.collect(s.resume.roundId);
      resumed = { payout: settled.payout };
      balance = settled.balance;
    }

    // An optional preset (classic, steady, spiky, always-pays, ragency); the
    // session opens on the engine's default. Switching is refused while a
    // round is open, which is why it comes after the resume above.
    const want = this.cfg.preset;
    if (want && s.presets && want in s.presets && s.preset !== want) {
      try {
        await this.sdk.setPreset(want);
      } catch (err) {
        throw classifyError(err, 'connect');
      }
    }
    const preset = this.sdk.getSession()?.preset ?? s.preset;
    this.ladder = ladderFrom(s.presets?.[preset]);

    return {
      balance,
      currency: this.currency,
      mode: s.mode,
      playAmounts: [...this.playAmounts],
      defaultPlayAmount: info?.defaultPlayAmount ?? this.playAmounts[0],
      ladder: this.ladder,
      resumed,
    };
  }

  async play(amount) {
    if (this.openRoundId) {
      throw new BackendError('recover', 'The last round has not been settled yet.');
    }
    if (!this.playAmounts.includes(amount)) {
      throw new BackendError('rejected', 'That bet amount is not available.');
    }
    const options = { choice: this.choice };
    // A forced outcome for testing (NO_WIN, TOP_BAND, BAND_0…): honoured only
    // where the server allows test outcomes, refused everywhere else.
    if (this.cfg.testOutcome) options.cheat = this.cfg.testOutcome;

    /** @type {SingleShotResult} */
    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await this.sdk.play(amount, options);
        break;
      } catch (err) {
        const e = classifyError(err, 'play');
        // Only a request that provably never left the page is sent again.
        if (e.kind === 'retry' && attempt < 2) {
          await sleep(400 * (attempt + 1));
          continue;
        }
        throw e;
      }
    }

    // The server is the authority; still refuse to animate something malformed.
    const payout = res.totalWinAmount;
    if (typeof res.roundId !== 'string' || !Number.isInteger(payout) || payout < 0 ||
        !Number.isInteger(res.balance)) {
      // The stake may be debited, so this is a recover, not a retry.
      throw new BackendError('recover', 'The server returned an unexpected round.');
    }
    this.openRoundId = res.roundId;
    const stake = res.playAmount > 0 ? res.playAmount : amount;
    const data = res.data || {};
    return {
      roundId: res.roundId,
      stake,
      payout,
      multiple: Number.isFinite(data.multiple) ? data.multiple : payout / stake,
      band: Number.isInteger(data.band) ? data.band : null,
      ladder: ladderFrom(data.params) ?? this.ladder,
      balance: res.balance,
    };
  }

  // Settles a round. Idempotent on the server ("a collect sent again for a
  // round already settled answers the same result"), so it is retried with
  // backoff until it lands or the session is over.
  async collect(roundId) {
    const attempts = Math.max(1, this.cfg.collectAttempts | 0);
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await this.sdk.collect(roundId);
        if (this.openRoundId === roundId) this.openRoundId = null;
        return { balance: res.balance, payout: res.result?.totalWinAmount ?? null };
      } catch (err) {
        const e = classifyError(err, 'collect');
        if (e.kind === 'session-ended' || attempt >= attempts) {
          if (e.kind !== 'session-ended') e.kind = 'recover';
          throw e;
        }
        await sleep(Math.min(8000, 500 * 2 ** (attempt - 1)));
      }
    }
  }

  // --- Ragency: what the player sees ----------------------------------------------
  // The round total can dip below zero mid-round (bombs); the payout that a
  // total stands for never does, so winAmount is the total floored at zero and
  // the raw figure on screen goes in `score` (recorded, not checked).

  showWin(roundId, total) {
    this.ragency('updateWin', { roundId, winAmount: Math.max(0, total), score: total });
  }

  reportPlayedOut(roundId, win) {
    return this.ragency('reportResult', { roundId, winAmount: win, score: win });
  }

  resetShownWin() {
    this.ragency('updateWin', { winAmount: 0 });
  }
}

// --- practice (offline, fake money) ---------------------------------------------

const PRACTICE_KEY = 'sliced-fruit-practice-balance';

export class PracticeBackend {
  constructor(cfg) {
    this.cfg = cfg;
    this.currency = USD;
    this.rounds = new Map();
    this.counter = 0;
    this.ladder = cfg.roundOutcomes.map((e) => Math.round(e.t * 100) / 100);
    const saved = Number(localStorage.getItem(PRACTICE_KEY));
    this.balance = Number.isInteger(saved) && saved > 0 ? saved : cfg.startingBalance * 100;
  }

  formatMoney(minor) {
    return formatMinor(minor, this.currency);
  }

  save() {
    try { localStorage.setItem(PRACTICE_KEY, String(this.balance)); } catch { /* private mode */ }
  }

  async connect() {
    const playAmounts = this.cfg.playAmounts.map((a) => Math.round(a * 100));
    if (this.balance < playAmounts[0]) this.balance = this.cfg.startingBalance * 100;
    this.save();
    return {
      balance: this.balance,
      currency: this.currency,
      mode: 'practice',
      playAmounts,
      defaultPlayAmount: Math.round(this.cfg.defaultPlayAmount * 100),
      ladder: this.ladder,
      resumed: null,
    };
  }

  async play(amount) {
    if (amount > this.balance) throw new BackendError('rejected', 'Not enough balance for that bet.');
    const outcomes = this.cfg.roundOutcomes;
    const hit = pickWeighted(outcomes, (e) => e.w);
    const payout = Math.round(amount * hit.t);
    this.balance -= amount;
    this.save();
    const roundId = `practice-${++this.counter}`;
    this.rounds.set(roundId, payout);
    return {
      roundId, stake: amount, payout, multiple: hit.t,
      band: outcomes.indexOf(hit), ladder: this.ladder, balance: this.balance,
    };
  }

  async collect(roundId) {
    const payout = this.rounds.get(roundId) ?? 0;
    if (this.rounds.delete(roundId)) {
      this.balance += payout;
      this.save();
    }
    return { balance: this.balance, payout };
  }

  showWin() {}
  reportPlayedOut() {}
  resetShownWin() {}
}

export function createBackend(cfg, hooks) {
  return cfg.provider === 'practice'
    ? new PracticeBackend(cfg.practice)
    : new RollerzBackend(cfg.rollerz, hooks);
}

// ============================================================================
// RNG helpers + the round "director".
//
// The director never decides what a round pays. It is handed the round's
// payout up front (from the server's Single Shot play, or the practice
// backend's local stand-in) and choreographs the round total toward it:
// every sliced or blended fruit adds a share of the stake, positive or
// negative, sampled from that fruit's paytable with the odds tilted toward
// whatever value closes the gap by the final second — gently early, firmly
// late. Heavy slicing that runs the total hot draws disguised bombs; a total
// that lags draws big wins.
//
// All amounts are integer minor units (cents), like every SDK amount, so the
// total can land on the payout exactly: when the timer runs out, settle()
// hands back whatever small remainder is left, and the game shows it as a
// final blend. The total on screen at the end always equals the payout.
// ============================================================================

export function rand(min = 0, max = 1) {
  return min + Math.random() * (max - min);
}

export function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function pickWeighted(items, weightOf) {
  let total = 0;
  for (const it of items) total += weightOf(it);
  let r = Math.random() * total;
  for (const it of items) {
    r -= weightOf(it);
    if (r <= 0) return it;
  }
  return items[items.length - 1];
}

function expectedValue(entries, valueOf, weightOf) {
  let ev = 0, tw = 0;
  for (const e of entries) { ev += valueOf(e) * weightOf(e); tw += weightOf(e); }
  return tw > 0 ? ev / tw : 0;
}

// Scale a table's values so its EV equals `targetEV`, so weights and values
// can be edited freely in config.js.
function normalize(entries, valueOf, setValue, weightOf, targetEV) {
  const ev = expectedValue(entries, valueOf, weightOf);
  if (ev <= 0) return; // degenerate table — leave as-is rather than divide by zero
  const k = targetEV / ev;
  for (const e of entries) setValue(e, valueOf(e) * k);
}

export function prepareConfig(cfg) {
  const practice = cfg.backend.practice;
  normalize(practice.roundOutcomes, e => e.t, (e, v) => { e.t = v; }, e => e.w, practice.rtp);
  // Fruit paytables average out to one share each, so no fruit is a better
  // target than another. Presentation only: the payout is decided elsewhere.
  for (const fruit of cfg.fruits) {
    normalize(fruit.paytable, e => e.mult, (e, v) => { e.mult = v; }, e => e.w, 1);
  }
  return cfg;
}

export class RoundDirector {
  constructor(cfg) {
    this.cfg = cfg;
    this.reset();
  }

  reset() {
    this.stake = 0;         // minor units
    this.targetTotal = 0;   // minor units: the round's payout
    this.runningTotal = 0;  // minor units: what the HUD shows
    this.slices = 0;
    this.recent = [];       // times of recent value events, for the pace estimate
    this.elapsed = 0;
    this.settled = false;
  }

  // `stake` and `payout` are integer minor units decided by the backend.
  startRound(stake, payout) {
    this.reset();
    this.stake = stake;
    this.targetTotal = payout;
  }

  tick(elapsedSeconds) {
    this.elapsed = elapsedSeconds;
  }

  get remaining() {
    return Math.max(0, this.cfg.roundSeconds - this.elapsed);
  }

  // The baseline value one average fruit is worth. It scales with the larger
  // of stake and payout, so a big multiplier still has room to build up
  // through ordinary slices instead of arriving as one giant final blend.
  get share() {
    return Math.max(this.stake, this.targetTotal) / this.cfg.director.expectedSlices;
  }

  // Called when the player slices `fruitDef` (or the blender catches it).
  // Returns { mult, value } — value is the signed amount in minor units.
  onSlice(fruitDef) {
    if (this.settled) return { mult: 0, value: 0 };
    const d = this.cfg.director;

    // How fast is fruit being scored? Counted over a sliding window rather
    // than from the gap between events, so one swipe through three fruit
    // doesn't read as twenty slices a second.
    const now = this.elapsed;
    this.recent.push(now);
    while (this.recent.length && now - this.recent[0] > d.rateWindow) this.recent.shift();
    const observedRate = this.recent.length / Math.min(d.rateWindow, Math.max(1, now));
    this.slices++;

    // This fruit's baseline value, before the multiplier roll.
    const unit = Math.max(1, this.share * fruitDef.valueFactor);

    // Where should the total be heading, and how much per event to get there?
    const gap = this.targetTotal - this.runningTotal;
    const rate = Math.max(d.minSliceRate, observedRate);
    const slicesLeft = Math.max(1, rate * this.remaining);
    const jitter = 1 + rand(-d.jitter, d.jitter);
    const desiredMult = (gap / slicesLeft / unit) * jitter;

    // Further off course than this fruit's whole paytable can steer: pay the
    // needed value directly (a big win, or a big bomb when running hot), so
    // the remainder left for the final blend stays small.
    let lo = Infinity, hi = -Infinity;
    for (const e of fruitDef.paytable) { lo = Math.min(lo, e.mult); hi = Math.max(hi, e.mult); }
    if (desiredMult > hi || desiredMult < lo) {
      const value = Math.round(desiredMult * unit);
      this.runningTotal += value;
      return { mult: desiredMult, value };
    }

    // Steering strength ramps over the round.
    const p = Math.min(1, this.elapsed / this.cfg.roundSeconds);
    const bias = d.minBias + (d.maxBias - d.minBias) * Math.pow(p, d.ramp);

    const outcome = pickWeighted(
      fruitDef.paytable,
      e => e.w * Math.exp(-bias * Math.abs(e.mult - desiredMult)),
    );

    const value = Math.round(outcome.mult * unit);
    this.runningTotal += value;
    return { mult: outcome.mult, value };
  }

  // Goldens only appear while the total still has real room to grow, so a
  // multiplier never launches the total far past the payout.
  canSpawnGolden() {
    if (this.settled) return false;
    const gap = this.targetTotal - this.runningTotal;
    return gap > Math.max(this.share, this.runningTotal * 0.5);
  }

  // Picks a golden multiplier (weighted, from config) among those that won't
  // overshoot the payout by much; the smallest one if none fits.
  pickGoldenMult(options) {
    const gap = this.targetTotal - this.runningTotal;
    const gain = (m) => (this.runningTotal > 0 ? this.runningTotal * (m - 1) : this.share * m);
    const fits = options.filter((o) => gain(o.m) <= gap * 1.15);
    if (fits.length) return pickWeighted(fits, (o) => o.w).m;
    return options.reduce((a, b) => (b.m < a.m ? b : a)).m;
  }

  // Golden fruit: multiply the current total (later steering pulls the round
  // back toward its payout). On a total at or below zero a multiplier would
  // feel like nothing, so it grants a flat bonus share instead.
  applyGolden(mult) {
    if (this.settled) return 0;
    const add = this.runningTotal > 0
      ? Math.round(this.runningTotal * (mult - 1))
      : Math.round(this.share * mult);
    this.runningTotal += add;
    return add;
  }

  // Ends the round's value events: snaps the total onto the payout and
  // returns the remainder that took (shown to the player as the final blend).
  settle() {
    const remainder = this.targetTotal - this.runningTotal;
    this.runningTotal = this.targetTotal;
    this.settled = true;
    return remainder;
  }
}

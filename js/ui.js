// ============================================================================
// DOM layer: HUD, menu (with the bet stepper), countdown, results, notices
// and toasts. It shows what the flow and the game tell it and forwards button
// presses to `handlers` (set by flow.js); it never touches money itself.
// Amounts are integer minor units, formatted by the backend's currency.
// ============================================================================

import { CONFIG } from './config.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor() {
    this.el = {
      hud: $('hud'),
      balance: $('hud-balance'),
      timer: $('hud-timer'),
      timerFill: $('timer-fill'),
      total: $('hud-total'),
      hudBet: $('hud-bet'),
      vignette: $('vignette'),
      frenzyGlow: $('frenzy-glow'),
      frenzyBanner: $('frenzy-banner'),
      toast: $('toast'),
      modeBadge: $('mode-badge'),
      menu: $('menu'),
      menuBalance: $('menu-balance'),
      betDown: $('bet-down'),
      betUp: $('bet-up'),
      betAmount: $('bet-amount'),
      btnPlay: $('btn-play'),
      countdown: $('countdown'),
      countNum: $('count-num'),
      results: $('results'),
      resBet: $('res-bet'),
      resMult: $('res-mult'),
      resLadder: $('res-ladder'),
      menuMax: $('menu-max'),
      resPayout: $('res-payout'),
      resNet: $('res-net'),
      resBalance: $('res-balance'),
      btnAgain: $('btn-again'),
      btnMenu: $('btn-menu'),
      notice: $('notice'),
      noticeTitle: $('notice-title'),
      noticeMsg: $('notice-msg'),
      noticeActions: $('notice-actions'),
    };
    this.handlers = {};
    this.format = (minor) => (minor / 100).toFixed(2);
    this.playAmounts = [];
    this.betIndex = 0;
    this.connecting = true;
    this.toastTimer = null;
    this.countdownToken = 0;
  }

  formatMoney(minor) {
    return this.format(minor);
  }

  setFormatter(fn) {
    this.format = fn;
  }

  // Callbacks handed to the Game.
  callbacks() {
    return {
      formatMoney: (v) => this.formatMoney(v),
      onHud: (s) => this.renderHud(s),
      onRoundEnd: (summary) => this.handlers.onRoundEnd?.(summary),
      onBomb: () => this.flashVignette(),
      onFrenzy: (on) => this.setFrenzy(on),
      onWinChange: (total) => this.handlers.onWinChange?.(total),
    };
  }

  bind(game) {
    this.game = game;
    this.el.betDown.addEventListener('click', () => this.stepBet(-1));
    this.el.betUp.addEventListener('click', () => this.stepBet(1));
    this.el.btnPlay.addEventListener('click', () => this.handlers.onPlay?.());
    this.el.btnAgain.addEventListener('click', () => {
      this.hide(this.el.results);
      this.handlers.onPlay?.();
    });
    this.el.btnMenu.addEventListener('click', () => {
      this.hide(this.el.results);
      this.showMenu();
    });
    this.showMenu();
  }

  show(el) { el.classList.remove('hidden'); }
  hide(el) { el.classList.add('hidden'); }

  // --- connection & mode --------------------------------------------------------

  setConnecting(on) {
    this.connecting = on;
    this.refreshMenu();
  }

  // 'real' shows nothing; 'demo' and 'practice' are labelled so nobody
  // mistakes them for real money.
  setMode(mode) {
    const text = mode === 'demo' ? 'Demo' : mode === 'practice' ? 'Practice · not real money' : '';
    this.el.modeBadge.textContent = text;
    this.el.modeBadge.classList.toggle('hidden', !text);
  }

  // The preset's top band, as a teaser on the menu.
  setLadder(ladder) {
    const top = ladder?.length ? Math.max(...ladder) : null;
    this.el.menuMax.textContent = top ? `Win up to ×${Number(top.toFixed(2))}` : '';
    this.el.menuMax.classList.toggle('hidden', !top);
  }

  // --- bet stepper ----------------------------------------------------------------

  setPlayAmounts(amounts, defaultAmount) {
    this.playAmounts = amounts;
    const i = amounts.indexOf(defaultAmount);
    this.betIndex = i >= 0 ? i : 0;
    this.game.setBet(amounts[this.betIndex]);
    this.refreshMenu();
  }

  stepBet(dir) {
    if (!this.playAmounts.length) return;
    this.betIndex = Math.max(0, Math.min(this.playAmounts.length - 1, this.betIndex + dir));
    this.game.setBet(this.playAmounts[this.betIndex]);
    this.refreshMenu();
  }

  // --- menu -----------------------------------------------------------------------

  showMenu() {
    this.show(this.el.menu);
    this.hide(this.el.hud);
    this.refreshMenu();
  }

  refreshMenu() {
    const ready = !this.connecting && this.playAmounts.length > 0;
    const bet = this.game?.selectedBet ?? 0;
    this.el.menuBalance.textContent = ready ? this.formatMoney(this.game.balance) : '—';
    this.el.betAmount.textContent = ready ? this.formatMoney(bet) : '—';
    this.el.betDown.disabled = !ready || this.betIndex === 0;
    this.el.betUp.disabled = !ready || this.betIndex >= this.playAmounts.length - 1;

    const cantAfford = ready && this.game.balance < bet;
    this.el.btnPlay.disabled = !ready || cantAfford;
    this.el.btnPlay.classList.toggle('loading', this.connecting);
    this.el.btnPlay.textContent = this.connecting
      ? 'Connecting…'
      : !ready ? 'Unavailable'
      : cantAfford ? 'Balance too low for this bet'
      : `Bet ${this.formatMoney(bet)} · Play ${CONFIG.roundSeconds}s`;
  }

  enterRound() {
    this.hide(this.el.menu);
    this.hide(this.el.results);
    this.show(this.el.hud);
  }

  // --- countdown ------------------------------------------------------------------

  // Resolves when "SLICE!" has shown; cancelCountdown() stops it early.
  runCountdown() {
    const token = ++this.countdownToken;
    const seq = ['3', '2', '1', 'SLICE!'];
    this.show(this.el.countdown);
    return new Promise((resolve) => {
      let i = 0;
      const step = () => {
        if (token !== this.countdownToken) return resolve(false);
        if (i >= seq.length) {
          this.hide(this.el.countdown);
          return resolve(true);
        }
        this.el.countNum.textContent = seq[i];
        this.el.countNum.classList.remove('pop');
        void this.el.countNum.offsetWidth; // restart the pop animation
        this.el.countNum.classList.add('pop');
        i++;
        setTimeout(step, i === seq.length ? 550 : 750);
      };
      step();
    });
  }

  cancelCountdown() {
    this.countdownToken++;
    this.hide(this.el.countdown);
  }

  // --- HUD ------------------------------------------------------------------------

  renderHud(s) {
    this.el.balance.textContent = this.formatMoney(s.balance);
    this.el.timer.textContent = Math.ceil(s.timeLeft);
    this.el.timerFill.style.width = `${(s.timeLeft / CONFIG.roundSeconds) * 100}%`;
    this.el.total.textContent = this.formatMoney(s.total);
    this.el.total.classList.toggle('neg', s.total < 0);
    this.el.hudBet.textContent = `Bet ${this.formatMoney(s.bet)}`;
  }

  setFrenzy(on) {
    this.el.frenzyGlow.classList.toggle('hidden', !on);
    if (on) {
      this.show(this.el.frenzyBanner);
      this.el.frenzyBanner.classList.remove('pop');
      void this.el.frenzyBanner.offsetWidth;
      this.el.frenzyBanner.classList.add('pop');
      clearTimeout(this.frenzyBannerTimer);
      this.frenzyBannerTimer = setTimeout(() => this.hide(this.el.frenzyBanner), 2200);
    } else {
      this.hide(this.el.frenzyBanner);
    }
  }

  // --- results --------------------------------------------------------------------

  // Shown as soon as the total lands; `balance` null means the collect is
  // still settling, and "Play again" waits for it.
  showResults({ stake, payout, multiple, band, ladder, balance }) {
    const net = payout - stake;
    this.el.resBet.textContent = this.formatMoney(stake);
    this.el.resMult.textContent = `×${Number(multiple.toFixed(2))}`;
    // The preset's bands, low to high, with the one this shot landed in lit.
    const bands = Array.isArray(ladder) ? ladder : [];
    this.el.resLadder.replaceChildren(...bands.map((m, i) => {
      const chip = document.createElement('span');
      chip.className = 'band' + (i === band ? ' hit' : '');
      chip.textContent = `×${Number(m.toFixed(2))}`;
      return chip;
    }));
    this.el.resLadder.classList.toggle('hidden', !bands.length);
    this.el.resPayout.textContent = this.formatMoney(payout);
    this.el.resNet.textContent = (net > 0 ? '+' : '') + this.formatMoney(net);
    this.el.resNet.classList.toggle('neg', net < 0);
    this.setResultsBalance(balance);
    this.hide(this.el.hud);
    this.show(this.el.results);
  }

  setResultsBalance(balance) {
    const settled = balance !== null && balance !== undefined;
    this.el.resBalance.textContent = settled ? this.formatMoney(balance) : 'Settling…';
    this.el.btnAgain.disabled = !settled;
    this.el.btnMenu.disabled = !settled;
  }

  // --- notices --------------------------------------------------------------------

  // A blocking message with buttons: [{ label, primary, onClick }].
  showNotice(title, message, actions = []) {
    this.el.noticeTitle.textContent = title;
    this.el.noticeMsg.textContent = message;
    this.el.noticeActions.replaceChildren(...actions.map((a) => {
      const b = document.createElement('button');
      b.className = a.primary ? 'btn-primary' : 'btn-ghost';
      b.textContent = a.label;
      b.addEventListener('click', a.onClick);
      return b;
    }));
    this.hide(this.el.hud);
    this.hide(this.el.results);
    this.hide(this.el.countdown);
    this.show(this.el.notice);
  }

  hideNotice() {
    this.hide(this.el.notice);
  }

  flashVignette() {
    this.el.vignette.classList.remove('flash');
    void this.el.vignette.offsetWidth;
    this.el.vignette.classList.add('flash');
  }

  showToast(msg, ms = 1800) {
    this.el.toast.textContent = msg;
    this.show(this.el.toast);
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.hide(this.el.toast), ms);
  }
}

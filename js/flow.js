// ============================================================================
// Round flow: the order of operations between the backend (money), the game
// (the 30-second show) and the UI. One round at a time:
//
//   boot     connect → settle any round a reload left open → menu
//   play     play(stake) runs during the 3-2-1 countdown → the server has
//            debited the stake and fixed the payout before any fruit flies
//   show     the round total travels to that payout and lands on it exactly
//   collect  settle the round (required, retried) → balance after payout
//
// If anything fails mid-round the stake is never re-sent: a reload resumes
// the open round through openGame() and settles it.
// ============================================================================

export class Flow {
  constructor({ game, ui, backend }) {
    this.game = game;
    this.ui = ui;
    this.backend = backend;
    this.busy = false;  // a round is between play() and a finished collect()
    this.round = null;  // { roundId, stake, payout, multiple, balance }
    this.closed = false;
    ui.handlers = {
      onPlay: () => this.startRound(),
      onRoundEnd: (summary) => this.finishRound(summary),
      // Every change to the total on screen goes to Ragency with the round.
      onWinChange: (total) => this.round && this.backend.showWin(this.round.roundId, total),
    };
  }

  fmt(minor) {
    return this.backend.formatMoney(minor);
  }

  async boot() {
    this.ui.setConnecting(true);
    let s;
    try {
      s = await this.backend.connect();
    } catch (err) {
      this.ui.setConnecting(false);
      return this.handleError(err);
    }
    this.ui.setFormatter((m) => this.fmt(m));
    this.ui.setMode(s.mode);
    this.game.setBalance(s.balance);
    this.ui.setPlayAmounts(s.playAmounts, s.defaultPlayAmount);
    this.ui.setLadder(s.ladder);
    this.ui.setConnecting(false);
    if (s.resumed) {
      const paid = s.resumed.payout;
      this.ui.showToast(
        paid === null || paid === undefined
          ? 'Your unfinished round has been settled.'
          : `Your unfinished round has been settled: ${this.fmt(paid)} paid.`,
        4500,
      );
    }
  }

  async startRound() {
    if (this.busy || this.closed) return;
    const stake = this.game.selectedBet;
    if (!stake || this.game.balance < stake) {
      this.ui.showMenu();
      return;
    }
    this.busy = true;
    this.ui.enterRound();
    this.game.beginCountdown();
    this.backend.resetShownWin(); // the HUD total is back at zero

    // The play runs while the countdown shows, hiding the round trip.
    const play = this.backend.play(stake);
    play.catch(() => {}); // handled below; avoid an unhandled-rejection report
    const countdown = this.ui.runCountdown();

    let round;
    try {
      round = await play;
    } catch (err) {
      this.ui.cancelCountdown();
      this.game.abortCountdown();
      this.busy = false;
      this.ui.showMenu();
      return this.handleError(err);
    }
    await countdown;
    if (this.closed) return;
    this.round = round;
    this.game.startRound(round);
  }

  // The game has landed the total on the payout: report the played-out
  // result to Ragency, then settle it for real.
  async finishRound() {
    const r = this.round;
    if (!r) return;
    this.backend.reportPlayedOut(r.roundId, r.payout);
    this.ui.showResults({ stake: r.stake, payout: r.payout, multiple: r.multiple, band: r.band, ladder: r.ladder, balance: null });
    try {
      const settled = await this.backend.collect(r.roundId);
      this.game.setBalance(settled.balance);
      this.ui.setResultsBalance(settled.balance);
      this.round = null;
      this.busy = false;
    } catch (err) {
      this.handleError(err);
    }
  }

  // The platform asked the game to close (the SDK session is already closed).
  onCloseRequested() {
    this.closed = true;
    this.ui.showNotice('Game closed', 'This game session has ended.', []);
  }

  handleError(err) {
    const kind = err?.kind;
    const reload = { label: 'Reload', primary: true, onClick: () => window.location.reload() };

    if (kind === 'session-ended') {
      this.closed = true;
      const actions = [];
      if (err.lobbyUrl) {
        const target = err.exitTarget === 'parent' ? '_parent' : '_self';
        actions.push({ label: 'Back to lobby', primary: true, onClick: () => window.open(err.lobbyUrl, target) });
      }
      return this.ui.showNotice('Session ended', 'Your session is over. Relaunch the game from the lobby to keep playing.', actions);
    }
    if (kind === 'recover') {
      // Never re-send the stake: a reload resumes the open round on the
      // server and settles it, paying anything it won.
      return this.ui.showNotice(
        'Connection problem',
        'Your round is safe on the server. Reload to finish settling it; any winnings are paid when it resumes.',
        [reload],
      );
    }
    if (kind === 'unavailable' || !kind) {
      return this.ui.showNotice("Can't reach the game server", err?.message || 'Please try again in a moment.', [reload]);
    }
    // 'rejected' (or a 'retry' that ran out): the server said no to this play.
    if (Number.isInteger(err.balance)) this.game.setBalance(err.balance);
    this.ui.refreshMenu();
    this.ui.showToast(err.message || 'That play was refused.', 3500);
  }
}

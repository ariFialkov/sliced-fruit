import { CONFIG } from './config.js';
import { Game } from './game.js';
import { UI } from './ui.js';
import { Flow } from './flow.js';
import { createBackend } from './backend.js';

const ui = new UI();
const game = new Game({
  container: document.getElementById('game'),
  sceneCanvas: document.getElementById('scene'),
  trailCanvas: document.getElementById('trail'),
  callbacks: ui.callbacks(),
});
ui.bind(game);

let flow = null;
const backend = createBackend(CONFIG.backend, {
  onCloseRequested: () => flow?.onCloseRequested(),
});
flow = new Flow({ game, ui, backend });
flow.boot();

// Console access for tuning visuals. Harmless to money either way: balances
// and payouts come from the backend, never from the page.
if (new URLSearchParams(window.location.search).has('debug')) {
  window.game = game;
  window.flow = flow;
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // offline support is a nice-to-have; the game runs fine without it
    });
  });
}

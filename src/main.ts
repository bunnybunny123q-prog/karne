import './styles.css';
import { PenaltyGame } from './game.js';
import { mountMatchButton } from './match.js';
import { mountSkinButton } from './skin.js';

// Prevent accidental pinch-zoom gestures on mobile Chrome/Android
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 1) {
      e.preventDefault();
    }
  },
  { passive: false }
);

// Boot game
const game = new PenaltyGame();
mountMatchButton();
mountSkinButton();
window.addEventListener('beforeunload', () => game.dispose());

// Register Service Worker for PWA offline modes (AI, 2P local, Training)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration is optional during local dev
    });
  });
}

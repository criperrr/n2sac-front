import { flushSync } from 'react-dom';
import { prefersReducedMotion } from './motion';

/**
 * Screen-level M3 transition patterns run through the View Transitions API, so the outgoing
 * screen animates out while the incoming one animates in (the CSS for each kind lives in
 * index.css under `html[data-vt="<kind>"]`).
 *
 * - `fade-through`: top-level destinations (tabs via tap).
 * - `swipe-next` / `swipe-prev`: top-level destinations switched via horizontal swipe gesture.
 * - `axis-x-forward` / `axis-x-backward`: moving deeper / back in a hierarchy.
 * - `axis-z-forward` / `axis-z-backward`: entering / leaving a level (login <-> app).
 */
export type ScreenTransition =
  | 'fade-through'
  | 'swipe-next'
  | 'swipe-prev'
  | 'axis-x-forward'
  | 'axis-x-backward'
  | 'axis-z-forward'
  | 'axis-z-backward';

type DocumentWithViewTransition = Document & {
  startViewTransition?: (update: () => void) => {
    ready: Promise<void>;
    finished: Promise<void>;
    skipTransition?: () => void;
  };
};

/** True when screen changes will animate through the View Transitions API. */
export function canRunScreenTransition(): boolean {
  return Boolean((document as DocumentWithViewTransition).startViewTransition) && !prefersReducedMotion();
}

export function runScreenTransition(kind: ScreenTransition, update: () => void): void {
  const doc = document as DocumentWithViewTransition;
  if (!doc.startViewTransition || !canRunScreenTransition()) {
    update();
    return;
  }
  const root = document.documentElement;
  root.dataset.vt = kind;
  const transition = doc.startViewTransition(() => flushSync(update));
  transition.finished.finally(() => {
    if (root.dataset.vt === kind) delete root.dataset.vt;
  });
}

export type CircularOrigin =
  | HTMLElement
  | { clientX: number; clientY: number }
  | null
  | undefined;

/**
 * Radial View Transition theme expansion (matching `/inicio`): expands the new theme
 * outward in a circle starting from the exact clicked button / pointer coordinates.
 */
export function runCircularThemeTransition(
  origin: CircularOrigin,
  update: () => void
): void {
  const doc = document as DocumentWithViewTransition;
  if (!doc.startViewTransition || prefersReducedMotion()) {
    update();
    return;
  }

  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  if (origin && 'getBoundingClientRect' in origin) {
    const rect = origin.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }
  } else if (origin && typeof origin.clientX === 'number' && typeof origin.clientY === 'number') {
    if (origin.clientX > 0 || origin.clientY > 0) {
      x = origin.clientX;
      y = origin.clientY;
    }
  }

  const maxR = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );

  const root = document.documentElement;
  root.style.setProperty('--vt-x', `${x}px`);
  root.style.setProperty('--vt-y', `${y}px`);
  root.classList.add('nsac-theme-ripple');

  try {
    const vt = doc.startViewTransition(() => flushSync(update));

    // View Transitions paint a frozen raster snapshot over the viewport, which visually hides
    // live scroll movement until the transition ends. Immediately yield to real scrolling if
    // the user scrolls/swipes mid-ripple so scrolling is never visually frozen.
    const yieldToScroll = () => {
      try {
        vt.skipTransition?.();
      } catch {
        // ignore if already finished
      }
    };
    window.addEventListener('scroll', yieldToScroll, { capture: true, passive: true, once: true });
    window.addEventListener('wheel', yieldToScroll, { passive: true, once: true });
    window.addEventListener('touchmove', yieldToScroll, { passive: true, once: true });

    vt.ready
      .then(() => {
        root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${maxR.toFixed(0)}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 540,
            easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
            pseudoElement: '::view-transition-new(root)',
            fill: 'both',
          }
        );
      })
      .catch(() => {
        // ignore aborted transitions
      });
    vt.finished.finally(() => {
      window.removeEventListener('scroll', yieldToScroll, { capture: true });
      window.removeEventListener('wheel', yieldToScroll);
      window.removeEventListener('touchmove', yieldToScroll);
      root.classList.remove('nsac-theme-ripple');
    });
  } catch {
    root.classList.remove('nsac-theme-ripple');
    update();
  }
}

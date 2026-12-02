import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react';

/**
 * Software keyboard geometry, published as CSS variables on `<html>`:
 *
 * - `--nsac-vv-top` / `--nsac-vv-height`: the visual viewport (the part of the page actually on
 *   screen). Depending on the WebView/browser, the keyboard either shrinks it or not, and the
 *   engine may scroll it to reveal the focused field. Full-screen surfaces (the chat) follow it
 *   so their header never leaves the screen.
 * - `--nsac-ime-inset`: keyboard height still covering the visual viewport (only when the engine
 *   did NOT shrink it, e.g. edge-to-edge WebViews). Added as bottom padding by those surfaces.
 * - `--nsac-ime-height`: keyboard overlap on the layout viewport, for ordinary pages and dialogs.
 *
 * Sources: the Android bridge (`MainActivity`, `nsac:ime`, frame by frame while the keyboard
 * animates) and `visualViewport`. Counting both naively doubles the offset, which pushed the
 * chat composer to the middle of the screen and the header off the top.
 *
 * Focused fields outside `[data-ime-managed]` are scrolled into view once the keyboard settles.
 */

type Listener = () => void;

let nativeOverlap: number | null = null;
let imeHeight = 0;
let keyboardAnimating = false;
let animEndTimer = 0;
let baseViewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight;
let lastViewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth;
const listeners = new Set<Listener>();
let installed = false;
let lastKey = '';

function revealFocusedField(): void {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return;
  if (!el.matches('input, textarea, select, [contenteditable="true"]')) return;
  if (el.closest('[data-ime-managed]')) return;
  window.requestAnimationFrame(() => {
    const g = geometry;
    if (g.total <= 0) return;
    const rect = el.getBoundingClientRect();
    const visibleBottom = (g.vvTop || 0) + (g.vvHeight || window.innerHeight) - g.inset - 14;
    // Only scroll if the keyboard actually covers the focused field; never push already-visible inputs upward.
    if (rect.bottom > visibleBottom) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
}

export interface KeyboardGeometry {
  /** Visual viewport offset/height (CSS px). */
  vvTop: number;
  vvHeight: number;
  /** Keyboard still covering the visual viewport. */
  inset: number;
  /** Keyboard overlap on the layout viewport. */
  total: number;
}

let geometry: KeyboardGeometry = { vvTop: 0, vvHeight: typeof window === 'undefined' ? 0 : window.innerHeight, inset: 0, total: 0 };
let publishTimer = 0;

/**
 * Root CSS variables are written only once the keyboard stops moving: changing a custom property
 * on `<html>` restyles the whole document, which at 60–120 Hz made the keyboard animation crawl.
 * Surfaces that must follow every frame (the chat) subscribe and write their own inline style.
 */
function publishRootVars(): void {
  const root = document.documentElement;
  const g = geometry;
  root.style.setProperty('--nsac-vv-top', `${g.vvTop}px`);
  root.style.setProperty('--nsac-vv-height', `${g.vvHeight}px`);
  root.style.setProperty('--nsac-ime-inset', `${g.inset}px`);
  root.style.setProperty('--nsac-ime-height', `${g.total}px`);
  root.classList.toggle('nsac-ime-open', g.total > 0);
}

function update(settled: boolean): void {
  const vv = window.visualViewport;
  const layoutWidth = window.innerWidth;
  const layoutHeight = window.innerHeight;
  const vvTop = vv ? Math.max(0, vv.offsetTop) : 0;
  const vvHeight = vv ? vv.height : layoutHeight;
  const visibleBottom = vvTop + vvHeight;

  if (Math.abs(layoutWidth - lastViewportWidth) > 2) {
    lastViewportWidth = layoutWidth;
    baseViewportHeight = Math.max(layoutHeight, visibleBottom);
  } else if ((nativeOverlap === null || nativeOverlap === 0) && visibleBottom >= baseViewportHeight - 10) {
    baseViewportHeight = Math.max(layoutHeight, visibleBottom);
  } else {
    baseViewportHeight = Math.max(baseViewportHeight, layoutHeight, visibleBottom);
  }

  // Part of the viewport the engine already shrank (either visualViewport alone OR both
  // layoutHeight and visualViewport on Android adjustResize WebViews).
  const gapBelow = Math.max(0, layoutHeight - visibleBottom);
  const engineShrunk = Math.max(gapBelow, Math.max(0, baseViewportHeight - visibleBottom));
  const keyboard = nativeOverlap ?? (engineShrunk > 60 ? engineShrunk : 0);
  const insideVisual = Math.max(0, keyboard - engineShrunk);
  const total = Math.max(keyboard, engineShrunk > 60 ? engineShrunk : 0);

  const round = (n: number) => Math.round(n * 10) / 10;
  const key = `${round(vvTop)}|${round(vvHeight)}|${round(insideVisual)}|${round(total)}`;
  if (key !== lastKey) {
    lastKey = key;
    geometry = { vvTop: round(vvTop), vvHeight: round(vvHeight), inset: round(insideVisual), total: round(total) };
    imeHeight = geometry.total;
    keyboardAnimating = !settled;
    window.clearTimeout(animEndTimer);
    if (!settled) {
      animEndTimer = window.setTimeout(() => {
        keyboardAnimating = false;
        listeners.forEach((l) => l());
      }, 180);
    }
    listeners.forEach((l) => l());
    window.clearTimeout(publishTimer);
    publishTimer = window.setTimeout(publishRootVars, settled ? 0 : 160);
  } else if (settled && keyboardAnimating) {
    window.clearTimeout(animEndTimer);
    keyboardAnimating = false;
    listeners.forEach((l) => l());
  }
  if (settled && total > 0) revealFocusedField();
}

export function getKeyboardGeometry(): KeyboardGeometry {
  return geometry;
}

export function installKeyboardInsets(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('nsac:ime', (ev) => {
    const detail = (ev as CustomEvent<{ height: number; animating: boolean }>).detail;
    if (!detail) return;
    nativeOverlap = detail.height;
    update(!detail.animating);
  });
  const nativeInitial = (window as unknown as { __nsacImeHeight?: number }).__nsacImeHeight;
  if (typeof nativeInitial === 'number') nativeOverlap = nativeInitial;

  const vv = window.visualViewport;
  vv?.addEventListener('resize', () => update(true));
  vv?.addEventListener('scroll', () => update(false));
  window.addEventListener('resize', () => update(false));
  update(false);
  publishRootVars();
}

export function getKeyboardInset(): number {
  return imeHeight;
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Keyboard overlap on the layout viewport, in CSS px (0 when closed). */
export function useKeyboardInset(): number {
  return useSyncExternalStore(subscribe, getKeyboardInset, () => 0);
}

/** True while the Android software keyboard is actively sliding open or closed. */
export function isKeyboardAnimating(): boolean {
  return keyboardAnimating;
}

/** Subscribes outside React (e.g. to keep a scroll position pinned every animation frame). */
export function onKeyboardInsetChange(listener: Listener): () => void {
  return subscribe(listener);
}

/**
 * Reads the resolved bottom safe-area inset (CSS px) already applied beneath a pinned bar
 * (from `.nsac-chat-root`'s `padding-bottom: env(safe-area-inset-bottom, 0px)` or the typed
 * `--nsac-safe-bottom` CSS property). Called once on mount and on viewport resize/orientation
 * change — never inside per-frame keyboard animation ticks.
 */
function readSafeAreaBottom(bar: HTMLElement | null): number {
  if (typeof window === 'undefined') return 0;
  const parent = bar?.parentElement;
  if (parent) {
    const pb = parseFloat(window.getComputedStyle(parent).paddingBottom);
    if (Number.isFinite(pb) && pb > 0) return pb;
  }
  const raw = window.getComputedStyle(document.documentElement).getPropertyValue('--nsac-safe-bottom').trim();
  const parsed = parseFloat(raw);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return 0;
}

/**
 * Generic keyboard pinning for bottom input bars (e.g. DM chat & classroom chat composers).
 * Instead of resizing or pushing the entire app/page upward, the app stays fixed under the
 * keyboard overlay and ONLY the pinned bar (plus optional companion floating overlays like
 * scroll-to-bottom FABs / notice banners) translates above the keyboard on the GPU compositor,
 * while the companion scroll container gets matching bottom padding so the latest messages
 * remain visible above the bar.
 *
 * When `g.inset > 0`, the bottom safe-area inset already offsetting the bar from the screen
 * bottom is subtracted (clamped `>= 0`) so there is no ~24px empty chin above the keyboard.
 */
export function useKeyboardPinnedBar(
  barRef: RefObject<HTMLElement | null>,
  scrollRef?: RefObject<HTMLElement | null>,
  stickRef?: RefObject<boolean>,
  extraPinnedRefs?: ReadonlyArray<RefObject<HTMLElement | null>>
): void {
  const extraRefsRef = useRef(extraPinnedRefs);
  extraRefsRef.current = extraPinnedRefs;

  useLayoutEffect(() => {
    let pendingRaf = 0;
    let measuredBar = false;
    let safeBottom = 0;

    const refreshSafeBottom = () => {
      const bar = barRef.current;
      safeBottom = readSafeAreaBottom(bar);
      if (bar) measuredBar = true;
    };

    const applyNow = () => {
      pendingRaf = 0;
      const bar = barRef.current;
      if (bar && !measuredBar) {
        refreshSafeBottom();
      }
      const g = getKeyboardGeometry();
      const offset = g.inset > 0 ? Math.max(0, Math.round((g.inset - safeBottom) * 10) / 10) : 0;
      const transform = offset > 0 ? `translate3d(0, ${-offset}px, 0)` : '';
      const willChange = keyboardAnimating || offset > 0 ? 'transform' : '';

      if (bar) {
        bar.style.transform = transform;
        bar.style.willChange = willChange;
      }
      const extras = extraRefsRef.current;
      if (extras) {
        for (let i = 0; i < extras.length; i += 1) {
          const el = extras[i]?.current;
          if (el) {
            el.style.transform = transform;
            el.style.willChange = willChange;
          }
        }
      }
      const list = scrollRef?.current;
      if (list) {
        list.style.paddingBottom = offset > 0 ? `${offset}px` : '';
        if (stickRef?.current) {
          list.scrollTop = list.scrollHeight;
        }
      }
    };

    const schedule = () => {
      if (!pendingRaf) pendingRaf = requestAnimationFrame(applyNow);
    };

    const onViewportChange = () => {
      refreshSafeBottom();
      schedule();
    };

    refreshSafeBottom();
    applyNow();
    const off = onKeyboardInsetChange(schedule);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);

    return () => {
      off();
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('orientationchange', onViewportChange);
      if (pendingRaf) cancelAnimationFrame(pendingRaf);
      const bar = barRef.current;
      if (bar) {
        bar.style.transform = '';
        bar.style.willChange = '';
      }
      const extras = extraRefsRef.current;
      if (extras) {
        for (let i = 0; i < extras.length; i += 1) {
          const el = extras[i]?.current;
          if (el) {
            el.style.transform = '';
            el.style.willChange = '';
          }
        }
      }
      const list = scrollRef?.current;
      if (list) list.style.paddingBottom = '';
    };
  }, [barRef, scrollRef, stickRef]);
}

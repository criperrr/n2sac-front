import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Palette, Sparkles, Undo2 } from 'lucide-react';
import { useBackLayer } from '../navigation/backStack';
import { MONET_SCHEME_OPTIONS } from '../theme/materialYou';
import { EASING, prefersReducedMotion } from '../theme/motion';
import { usePageScrollLock } from '../theme/scrollLock';
import { useM3Theme } from '../theme/ThemeContext';
import { useIsDesktop } from './ExpressiveNavigation';
import type { ModalMorphRect } from './expressive/ExpressiveModal';
import { EnhancedMorphButton } from './expressive/ExpressivePrimitives';
import { ProfileAvatar } from './profile/ProfileAvatar';
import { useProfileViewer } from './profile/ProfileViewer';

export const THEME_TRIAL_ORB_SIZE = 56;
const EDGE_MARGIN = 14;
const CARD_MAX_WIDTH = 328;
const CARD_RADIUS = 28;
const TAP_SLOP_PX = 7;
const CORNER_MAGNET_PX = 42;

interface DockAnchor {
  edge: 'left' | 'right';
  yRatio: number;
}

// Persisted in memory across opens/trials during the session so the orb remembers the user's side.
let persistedDockAnchor: DockAnchor = { edge: 'right', yRatio: 0.62 };

function getVerticalBounds(isDesktop: boolean): { top: number; bottom: number } {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const top = isDesktop ? 24 : 76;
  const bottomMargin = isDesktop ? 24 : 104;
  const bottom = Math.max(top, vh - bottomMargin - THEME_TRIAL_ORB_SIZE);
  return { top, bottom };
}

function resolveOrbXY(anchor: DockAnchor, isDesktop: boolean): { x: number; y: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
  const { top, bottom } = getVerticalBounds(isDesktop);
  const x =
    anchor.edge === 'left'
      ? EDGE_MARGIN
      : Math.max(EDGE_MARGIN, vw - THEME_TRIAL_ORB_SIZE - EDGE_MARGIN);
  const y = Math.round(top + (bottom - top) * Math.max(0, Math.min(1, anchor.yRatio)));
  return { x, y };
}

/**
 * Returns the exact viewport rect where the floating Theme Trial orb will dock,
 * allowing `ProfileViewer` (`ExpressiveModal`) to morph directly into the orb seamlessly.
 */
export function getThemeTrialDockTargetRect(backgroundColor?: string): ModalMorphRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
  const isDesktop = vw >= 920;
  const { x, y } = resolveOrbXY(persistedDockAnchor, isDesktop);
  return {
    left: x,
    top: y,
    width: THEME_TRIAL_ORB_SIZE,
    height: THEME_TRIAL_ORB_SIZE,
    borderRadius: 50,
    backgroundColor,
  };
}

const WAVE_BASE_SIZE = 256;

/**
 * Pure GPU radial theme-fill confirmation wave emanating from the Apply button center.
 * Uses a fixed 256x256px circle scaled on the GPU compositor (~60x less GPU texture
 * memory than rasterizing a full-viewport 2000x2000px layer on low-end Android WebViews).
 */
export function spawnCircularThemeFillWave(
  originEl: HTMLElement | null,
  primaryHex: string,
  primaryContainerHex: string
): void {
  if (typeof document === 'undefined' || prefersReducedMotion()) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let cx = vw / 2;
  let cy = vh / 2;
  if (originEl) {
    const r = originEl.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
    }
  }
  const maxR = Math.hypot(Math.max(cx, vw - cx), Math.max(cy, vh - cy)) * 1.12;
  const half = WAVE_BASE_SIZE / 2;
  const targetScale = Math.max(1, maxR / half);

  const wave = document.createElement('div');
  wave.setAttribute('aria-hidden', 'true');
  Object.assign(wave.style, {
    position: 'fixed',
    left: `${cx - half}px`,
    top: `${cy - half}px`,
    width: `${WAVE_BASE_SIZE}px`,
    height: `${WAVE_BASE_SIZE}px`,
    borderRadius: '50%',
    pointerEvents: 'none',
    zIndex: '10200',
    background: `radial-gradient(circle, ${primaryHex}38 0%, ${primaryContainerHex}52 55%, ${primaryHex}70 84%, transparent 100%)`,
    transform: 'translate3d(0, 0, 0) scale(0.15)',
    opacity: '0.95',
    willChange: 'transform, opacity',
  });
  document.body.appendChild(wave);

  const anim = wave.animate(
    [
      { transform: 'translate3d(0, 0, 0) scale(0.15)', opacity: 0.95, offset: 0 },
      {
        transform: `translate3d(0, 0, 0) scale(${(targetScale * 0.72).toFixed(3)})`,
        opacity: 0.55,
        offset: 0.55,
      },
      {
        transform: `translate3d(0, 0, 0) scale(${(targetScale * 1.06).toFixed(3)})`,
        opacity: 0,
        offset: 1,
      },
    ],
    {
      duration: 520,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards',
    }
  );
  anim.finished
    .catch(() => {})
    .finally(() => {
      anim.cancel();
      wave.remove();
    });
}

function getStyleLabel(style: string): string {
  if (style === 'editorial') return 'Editorial';
  return MONET_SCHEME_OPTIONS.find((opt) => opt.id === style)?.label ?? 'Fidelidade';
}

/**
 * Interactive floating Theme Trial Dock:
 * - Default state: lively, draggable 56x56 M3 Expressive orb with Android PiP velocity
 *   projection + magnetic edge/corner spring snap (non-blocking).
 * - Tap orb: iOS Dynamic Island-style GPU FLIP + blur-unblur expansion into a clean M3 card.
 * - Minimize (`−`) or tap outside: reverse blur-morph back into the orb with top-to-bottom icon drop.
 * - `Voltar`: smoothly restores the previous theme AND morphs directly back into the colleague's Profile modal.
 * - `Usar e Salvar`: circular fill expansion from the Apply button + commits & persists the theme.
 */
export const ThemeTrialBar: React.FC<{
  token?: string | null;
}> = ({ token = null }) => {
  const { activeTrial, cancelThemeTrial, commitThemeTrial, tokens, isMaterialYou } = useM3Theme();
  const { openProfile, showNotice } = useProfileViewer();
  const isDesktop = useIsDesktop();

  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<'cancel' | 'commit' | 'collapsing' | null>(null);
  const [applied, setApplied] = useState(false);
  const [viewportTick, setViewportTick] = useState(0);

  const orbContainerRef = useRef<HTMLDivElement>(null);
  const orbVisualRef = useRef<HTMLDivElement>(null);
  const orbIconRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const cardContentRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  // Live imperative physics coordinates (zero React re-renders during drag or spring snap!)
  const posRef = useRef<{ x: number; y: number }>(resolveOrbXY(persistedDockAnchor, isDesktop));
  const springRafRef = useRef<number>(0);
  const orbTransitionCleanupTimerRef = useRef<number>(0);
  const lastPointerHandledAtRef = useRef<number>(0);
  const pendingFlipFromOrbRef = useRef<ModalMorphRect | null>(null);
  const pendingIconDropRef = useRef<boolean>(false);
  const prevAwaitingRef = useRef<boolean>(false);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    moved: boolean;
    samples: Array<{ x: number; y: number; t: number }>;
  }>({
    active: false,
    pointerId: -1,
    startClientX: 0,
    startClientY: 0,
    startX: 0,
    startY: 0,
    moved: false,
    samples: [],
  });

  const applyOrbTransform = useCallback((x: number, y: number) => {
    posRef.current = { x, y };
    if (orbContainerRef.current) {
      orbContainerRef.current.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
  }, []);

  const stopSpring = useCallback(() => {
    if (springRafRef.current) {
      cancelAnimationFrame(springRafRef.current);
      springRafRef.current = 0;
    }
  }, []);

  const playOrbIconDropIn = useCallback(() => {
    if (prefersReducedMotion()) return;
    const iconEl = orbIconRef.current;
    const visualEl = orbVisualRef.current;
    if (iconEl) {
      iconEl.getAnimations().forEach((a) => a.cancel());
      iconEl.animate(
        [
          { transform: 'translate3d(0, -22px, 0) scale(0.55) rotate(-18deg)', opacity: 0, offset: 0 },
          { transform: 'translate3d(0, 4px, 0) scale(1.12) rotate(6deg)', opacity: 1, offset: 0.62 },
          { transform: 'translate3d(0, -1px, 0) scale(0.97) rotate(-2deg)', opacity: 1, offset: 0.84 },
          { transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)', opacity: 1, offset: 1 },
        ],
        {
          duration: 420,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        }
      );
    }
    if (visualEl) {
      visualEl.getAnimations().forEach((a) => a.cancel());
      visualEl.animate(
        [
          { transform: 'scale3d(0.88, 1.12, 1)', offset: 0 },
          { transform: 'scale3d(1.06, 0.95, 1)', offset: 0.45 },
          { transform: 'scale3d(1, 1, 1)', offset: 1 },
        ],
        {
          duration: 340,
          easing: EASING.emphasizedDecelerate,
        }
      );
    }
  }, []);

  const playScreenChangeBounce = useCallback(() => {
    if (prefersReducedMotion()) return;
    const visualEl = orbVisualRef.current;
    const iconEl = orbIconRef.current;
    if (visualEl) {
      visualEl.animate(
        [
          { transform: 'translate3d(0, 0, 0) scale3d(1, 1, 1)', offset: 0 },
          { transform: 'translate3d(0, -7px, 0) scale3d(1.09, 0.93, 1)', offset: 0.34 },
          { transform: 'translate3d(0, 1px, 0) scale3d(0.95, 1.06, 1)', offset: 0.68 },
          { transform: 'translate3d(0, 0, 0) scale3d(1, 1, 1)', offset: 1 },
        ],
        { duration: 430, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
    if (iconEl) {
      iconEl.animate(
        [
          { transform: 'rotate(0deg) scale(1)', offset: 0 },
          { transform: 'rotate(-16deg) scale(1.16)', offset: 0.36 },
          { transform: 'rotate(8deg) scale(0.96)', offset: 0.72 },
          { transform: 'rotate(0deg) scale(1)', offset: 1 },
        ],
        { duration: 430, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
  }, []);

  // Reset UI state whenever a brand-new trial starts or ends
  useEffect(() => {
    if (!activeTrial) {
      stopSpring();
      setExpanded(false);
      setBusy(null);
      setApplied(false);
      prevAwaitingRef.current = false;
      return;
    }
    const { x, y } = resolveOrbXY(persistedDockAnchor, isDesktop);
    applyOrbTransform(x, y);
  }, [activeTrial?.ownerAccountId, isDesktop, applyOrbTransform, stopSpring]);

  // Detect arrival from ProfileViewer modal morph (`awaitingOrbArrival: true -> false`)
  // and immediately trigger the top-to-bottom icon drop-in!
  useLayoutEffect(() => {
    if (!activeTrial) return;
    const awaiting = Boolean(activeTrial.awaitingOrbArrival);
    if (!awaiting && (prevAwaitingRef.current || pendingIconDropRef.current)) {
      pendingIconDropRef.current = false;
      const { x, y } = resolveOrbXY(persistedDockAnchor, isDesktop);
      applyOrbTransform(x, y);
      playOrbIconDropIn();
    }
    prevAwaitingRef.current = awaiting;
  }, [activeTrial, activeTrial?.awaitingOrbArrival, expanded, isDesktop, applyOrbTransform, playOrbIconDropIn]);

  // Re-clamp orb & recompute expanded card placement safely on viewport resize / rotation
  useEffect(() => {
    if (!activeTrial) return;
    const onResize = () => {
      stopSpring();
      const { x, y } = resolveOrbXY(persistedDockAnchor, isDesktop);
      applyOrbTransform(x, y);
      setViewportTick((t) => t + 1);
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, [activeTrial, isDesktop, applyOrbTransform, stopSpring]);

  // Animate the docked orb playfully whenever the user switches screens/tabs
  useEffect(() => {
    if (!activeTrial) return;
    const onScreenChange = () => {
      if (expanded || dragRef.current.active || activeTrial.awaitingOrbArrival) return;
      playScreenChangeBounce();
    };
    window.addEventListener('n2sac:screen-change', onScreenChange);
    return () => window.removeEventListener('n2sac:screen-change', onScreenChange);
  }, [activeTrial, expanded, playScreenChangeBounce]);

  // Cleanup spring rAF & inline transition timer on unmount
  useEffect(
    () => () => {
      stopSpring();
      if (orbTransitionCleanupTimerRef.current) {
        window.clearTimeout(orbTransitionCleanupTimerRef.current);
        orbTransitionCleanupTimerRef.current = 0;
      }
    },
    [stopSpring]
  );

  // 2D Hooke's Law spring snap to nearest edge / corner (Android PiP physics)
  const snapOrbWithPhysics = useCallback(
    (vxPxPerMs: number, vyPxPerMs: number) => {
      stopSpring();
      const vw = window.innerWidth;
      const { top, bottom } = getVerticalBounds(isDesktop);
      const minX = EDGE_MARGIN;
      const maxX = Math.max(EDGE_MARGIN, vw - THEME_TRIAL_ORB_SIZE - EDGE_MARGIN);
      const cur = posRef.current;

      // Velocity projection (Android PiP fling feel)
      const projX = cur.x + vxPxPerMs * 170;
      const projY = cur.y + vyPxPerMs * 170;

      let targetEdge: 'left' | 'right';
      if (Math.abs(vxPxPerMs) > 0.42) {
        targetEdge = vxPxPerMs < 0 ? 'left' : 'right';
      } else {
        targetEdge = projX + THEME_TRIAL_ORB_SIZE / 2 < vw / 2 ? 'left' : 'right';
      }

      const targetX = targetEdge === 'left' ? minX : maxX;

      let targetY = Math.max(top, Math.min(bottom, projY));
      // Magnetic corner pull when landing close to top or bottom safe edge
      if (targetY - top < CORNER_MAGNET_PX) targetY = top;
      else if (bottom - targetY < CORNER_MAGNET_PX) targetY = bottom;

      const span = Math.max(1, bottom - top);
      persistedDockAnchor = {
        edge: targetEdge,
        yRatio: Math.max(0, Math.min(1, (targetY - top) / span)),
      };

      if (prefersReducedMotion()) {
        applyOrbTransform(targetX, targetY);
        return;
      }

      // Smoothly damped Android SpringForce (stiffness 320, dampingRatio 0.94 -> glides to a clean stop without bouncing)
      const stiffness = 320;
      const dampingRatio = 0.94;
      const damping = dampingRatio * 2 * Math.sqrt(stiffness);

      let x = cur.x;
      let y = cur.y;
      let vx = Math.max(-2400, Math.min(2400, vxPxPerMs * 1000));
      let vy = Math.max(-2400, Math.min(2400, vyPxPerMs * 1000));
      let lastT = performance.now();

      const step = (now: number) => {
        const dt = Math.max(0, Math.min(0.032, (now - lastT) / 1000));
        lastT = now;

        const ax = -stiffness * (x - targetX) - damping * vx;
        const ay = -stiffness * (y - targetY) - damping * vy;
        vx += ax * dt;
        vy += ay * dt;
        x += vx * dt;
        y += vy * dt;

        // Strictly clamp within left/right and top/bottom safe wall bounds on every tick
        if (x < minX) {
          x = minX;
          if (vx < 0) vx = 0;
        } else if (x > maxX) {
          x = maxX;
          if (vx > 0) vx = 0;
        }
        if (y < top) {
          y = top;
          if (vy < 0) vy = 0;
        } else if (y > bottom) {
          y = bottom;
          if (vy > 0) vy = 0;
        }

        applyOrbTransform(x, y);

        const settled =
          Math.abs(x - targetX) < 0.45 &&
          Math.abs(y - targetY) < 0.45 &&
          Math.abs(vx) < 12 &&
          Math.abs(vy) < 12;

        if (settled) {
          springRafRef.current = 0;
          applyOrbTransform(targetX, targetY);
          return;
        }
        springRafRef.current = requestAnimationFrame(step);
      };

      springRafRef.current = requestAnimationFrame(step);
    },
    [isDesktop, applyOrbTransform, stopSpring]
  );

  // Expand from orb into M3 Expressive menu (pure GPU FLIP + scale/opacity cross-morph)
  const expandFromOrb = useCallback(() => {
    if (busy || expanded) return;
    stopSpring();
    const { x, y } = posRef.current;
    pendingFlipFromOrbRef.current = {
      left: x,
      top: y,
      width: THEME_TRIAL_ORB_SIZE,
      height: THEME_TRIAL_ORB_SIZE,
      borderRadius: 50,
    };
    setExpanded(true);
  }, [busy, expanded, stopSpring]);

  // Run pure GPU FLIP + scale/opacity entrance on the expanded card right after mount (zero filter: blur!)
  useLayoutEffect(() => {
    if (!expanded) return;
    const from = pendingFlipFromOrbRef.current;
    pendingFlipFromOrbRef.current = null;
    const card = cardRef.current;
    const content = cardContentRef.current;
    const backdrop = backdropRef.current;
    if (!card || !from || prefersReducedMotion()) return;

    const to = card.getBoundingClientRect();
    if (to.width <= 0 || to.height <= 0) return;

    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const sx = Math.max(0.14, from.width / to.width);
    const sy = Math.max(0.14, from.height / to.height);
    const duration = 300;
    const smoothEasing = 'cubic-bezier(0.22, 1, 0.36, 1)';
    const activeAnims: Animation[] = [];

    card.style.willChange = 'transform, opacity';
    const cardAnim = card.animate(
      [
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
          opacity: 0.88,
        },
        {
          transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
          opacity: 1,
        },
      ],
      { duration, easing: smoothEasing, fill: 'backwards' }
    );
    activeAnims.push(cardAnim);
    cardAnim.finished
      .catch(() => {})
      .finally(() => {
        cardAnim.cancel();
        card.style.willChange = '';
      });

    if (content) {
      content.style.willChange = 'transform, opacity';
      const contentAnim = content.animate(
        [
          { opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.95)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        ],
        { duration: 240, delay: 40, easing: smoothEasing, fill: 'backwards' }
      );
      activeAnims.push(contentAnim);
      contentAnim.finished
        .catch(() => {})
        .finally(() => {
          contentAnim.cancel();
          content.style.willChange = '';
        });
    }

    if (backdrop) {
      const backdropAnim = backdrop.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 200,
        easing: EASING.standardDecelerate,
        fill: 'backwards',
      });
      activeAnims.push(backdropAnim);
      backdropAnim.finished
        .catch(() => {})
        .finally(() => {
          backdropAnim.cancel();
        });
    }

    return () => {
      activeAnims.forEach((a) => a.cancel());
      card.style.willChange = '';
      if (content) content.style.willChange = '';
    };
  }, [expanded]);

  // Minimize menu back into the docked orb (pure GPU FLIP + scale/opacity + icon drop-in on arrival!)
  const collapseToOrb = useCallback(() => {
    if (!expanded || busy) return;
    const card = cardRef.current;
    const content = cardContentRef.current;
    const backdrop = backdropRef.current;

    if (!card || prefersReducedMotion()) {
      pendingIconDropRef.current = true;
      setExpanded(false);
      return;
    }

    setBusy('collapsing');
    const from = card.getBoundingClientRect();
    const { x, y } = posRef.current;
    const dx = x + THEME_TRIAL_ORB_SIZE / 2 - (from.left + from.width / 2);
    const dy = y + THEME_TRIAL_ORB_SIZE / 2 - (from.top + from.height / 2);
    const sx = Math.max(0.14, THEME_TRIAL_ORB_SIZE / Math.max(1, from.width));
    const sy = Math.max(0.14, THEME_TRIAL_ORB_SIZE / Math.max(1, from.height));
    const duration = 270;
    const activeAnims: Animation[] = [];

    if (backdrop) {
      backdrop.style.pointerEvents = 'none';
      activeAnims.push(
        backdrop.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 170,
          easing: EASING.standardAccelerate,
          fill: 'forwards',
        })
      );
    }

    card.style.willChange = 'transform, opacity';
    card.style.pointerEvents = 'none';
    activeAnims.push(
      card.animate(
        [
          {
            transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
            opacity: 1,
            offset: 0,
          },
          {
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
            opacity: 0.9,
            offset: 1,
          },
        ],
        {
          duration,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'forwards',
        }
      )
    );

    if (content) {
      content.style.willChange = 'transform, opacity';
      activeAnims.push(
        content.animate(
          [
            { opacity: 1, transform: 'scale(1)', offset: 0 },
            { opacity: 0, transform: 'scale(0.92)', offset: 0.45 },
            { opacity: 0, transform: 'scale(0.88)', offset: 1 },
          ],
          { duration, easing: EASING.standardAccelerate, fill: 'forwards' }
        )
      );
      window.setTimeout(() => {
        if (content) content.style.visibility = 'hidden';
      }, Math.round(duration * 0.5));
    }

    window.setTimeout(() => {
      activeAnims.forEach((a) => a.cancel());
      pendingIconDropRef.current = true;
      setBusy(null);
      setExpanded(false);
    }, duration - 10);
  }, [expanded, busy]);

  // Page scroll lock, Android predictive back, and Escape dismissal while menu is expanded
  usePageScrollLock(Boolean(activeTrial && expanded));

  useBackLayer(
    Boolean(activeTrial && expanded),
    (source) => {
      if (source === 'gesture') {
        pendingIconDropRef.current = true;
        setBusy(null);
        setExpanded(false);
      } else {
        collapseToOrb();
      }
    },
    { kind: 'modal', surfaceRef: cardRef, scrimRef: backdropRef }
  );

  useEffect(() => {
    if (!activeTrial || !expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        collapseToOrb();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTrial, expanded, collapseToOrb]);

  // Pointer handlers for Android PiP dragging & tap-to-expand on the orb
  const handleOrbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busy || expanded) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    stopSpring();
    if (orbTransitionCleanupTimerRef.current) {
      window.clearTimeout(orbTransitionCleanupTimerRef.current);
      orbTransitionCleanupTimerRef.current = 0;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: posRef.current.x,
      startY: posRef.current.y,
      moved: false,
      samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }],
    };
    if (orbVisualRef.current) {
      orbVisualRef.current.style.transition = 'transform 140ms cubic-bezier(0.2, 0, 0, 1)';
      orbVisualRef.current.style.transform = 'scale3d(0.92, 0.92, 1)';
    }
  };

  const handleOrbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startClientX;
    const dy = e.clientY - d.startClientY;

    if (!d.moved && Math.hypot(dx, dy) >= TAP_SLOP_PX) {
      d.moved = true;
      if (orbVisualRef.current) {
        // Disable CSS transition while dragging so per-frame rotate(tilt) never fights a 160ms transition.
        orbVisualRef.current.style.transition = 'none';
        orbVisualRef.current.style.transform = 'scale3d(1.08, 1.08, 1)';
      }
    }

    if (!d.moved) return;

    const now = performance.now();
    d.samples.push({ x: e.clientX, y: e.clientY, t: now });
    while (d.samples.length > 2 && now - d.samples[0]!.t > 70) {
      d.samples.shift();
    }

    const vw = window.innerWidth;
    const { top, bottom } = getVerticalBounds(isDesktop);
    const rawX = d.startX + dx;
    const rawY = d.startY + dy;

    // Gentle rubber-band past vertical safe bounds
    let clampedY = rawY;
    if (rawY < top) clampedY = top - Math.min(26, (top - rawY) * 0.35);
    else if (rawY > bottom) clampedY = bottom + Math.min(26, (rawY - bottom) * 0.35);

    const clampedX = Math.max(-6, Math.min(vw - THEME_TRIAL_ORB_SIZE + 6, rawX));
    applyOrbTransform(clampedX, clampedY);

    // Subtle organic tilt in drag direction (instantaneous while transition === 'none')
    if (orbVisualRef.current && d.samples.length >= 2) {
      const oldest = d.samples[0]!;
      const dt = Math.max(1, now - oldest.t);
      const vx = (e.clientX - oldest.x) / dt;
      const tilt = Math.max(-8, Math.min(8, vx * 10));
      orbVisualRef.current.style.transition = 'none';
      orbVisualRef.current.style.transform = `scale3d(1.08, 1.08, 1) rotate(${tilt.toFixed(1)}deg)`;
    }
  };

  const finishOrbPointer = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    d.active = false;
    lastPointerHandledAtRef.current = performance.now();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }

    const visualEl = orbVisualRef.current;
    if (visualEl) {
      visualEl.style.transition = 'transform 200ms cubic-bezier(0.2, 0, 0, 1)';
      visualEl.style.transform = 'scale3d(1, 1, 1)';
      if (orbTransitionCleanupTimerRef.current) {
        window.clearTimeout(orbTransitionCleanupTimerRef.current);
      }
      orbTransitionCleanupTimerRef.current = window.setTimeout(() => {
        orbTransitionCleanupTimerRef.current = 0;
        if (orbVisualRef.current && !dragRef.current.active) {
          orbVisualRef.current.style.transition = '';
          orbVisualRef.current.style.transform = '';
        }
      }, 210);
    }

    if (!d.moved && !cancelled) {
      expandFromOrb();
      return;
    }

    // Compute smoothed release velocity over the last ~70ms window
    let vx = 0;
    let vy = 0;
    if (d.samples.length >= 2) {
      const first = d.samples[0]!;
      const last = d.samples[d.samples.length - 1]!;
      const dt = Math.max(8, last.t - first.t);
      vx = (last.x - first.x) / dt;
      vy = (last.y - first.y) / dt;
    }
    snapOrbWithPhysics(vx, vy);
  };

  // Compute safe expanded card coordinates anchored to the orb's side and vertical zone
  const expandedPlacement = useMemo<React.CSSProperties>(() => {
    if (!expanded || typeof window === 'undefined') return {};
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(CARD_MAX_WIDTH, vw - EDGE_MARGIN * 2);
    const estCardH = 228;
    const { x, y } = posRef.current;
    const isLeft = persistedDockAnchor.edge === 'left';

    const left = isLeft
      ? Math.max(EDGE_MARGIN, Math.min(vw - cardW - EDGE_MARGIN, x))
      : Math.max(EDGE_MARGIN, Math.min(vw - cardW - EDGE_MARGIN, x + THEME_TRIAL_ORB_SIZE - cardW));

    const minTop = isDesktop ? 20 : 68;
    const maxTop = Math.max(minTop, vh - (isDesktop ? 24 : 98) - estCardH);
    const preferredTop = y + THEME_TRIAL_ORB_SIZE / 2 - estCardH / 2;
    const top = Math.round(Math.max(minTop, Math.min(maxTop, preferredTop)));

    return {
      position: 'fixed',
      left,
      top,
      width: cardW,
    };
  }, [expanded, isDesktop, viewportTick]);

  if (!activeTrial) return null;

  const ownerFirstName = activeTrial.ownerName.trim().split(/\s+/)[0] || activeTrial.ownerName;
  const themeName = activeTrial.theme.name?.trim() || 'Tema personalizado';
  const styleLabel = getStyleLabel(activeTrial.theme.palette_style);
  const orbHidden = Boolean(activeTrial.awaitingOrbArrival);

  // `Voltar`: fades out the trial bar's own backdrop & card immediately (preventing double-backdrop
  // stacking with `ExpressiveModal`), opens the colleague's Profile modal from `originRect`, and
  // reverts `:root` cleanly AFTER the 440ms modal enter animation settles (with `nsac-instant-theme`).
  const handleBackToProfile = async (btnEl: HTMLElement) => {
    if (busy) return;
    setBusy('cancel');
    const cardRectRaw = cardRef.current?.getBoundingClientRect();
    const originRect: ModalMorphRect | null = cardRectRaw
      ? {
          left: cardRectRaw.left,
          top: cardRectRaw.top,
          width: cardRectRaw.width,
          height: cardRectRaw.height,
          borderRadius: CARD_RADIUS,
        }
      : {
          left: posRef.current.x,
          top: posRef.current.y,
          width: THEME_TRIAL_ORB_SIZE,
          height: THEME_TRIAL_ORB_SIZE,
          borderRadius: 28,
        };

    const previewToRestore = {
      accountId: activeTrial.ownerAccountId,
      label: activeTrial.ownerName,
      avatarUrl: activeTrial.ownerAvatarUrl ?? null,
      classCode: activeTrial.ownerClassCode ?? null,
      rank: activeTrial.ownerRank ?? null,
      average: activeTrial.ownerAverage ?? null,
      onCompare: activeTrial.onCompare,
      initialTheme: activeTrial.theme,
    };

    if (backdropRef.current) {
      backdropRef.current.style.pointerEvents = 'none';
      if (prefersReducedMotion()) {
        backdropRef.current.style.opacity = '0';
      } else {
        backdropRef.current.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 120,
          easing: EASING.standardAccelerate,
          fill: 'forwards',
        });
      }
    }
    if (cardRef.current) {
      cardRef.current.style.pointerEvents = 'none';
      if (prefersReducedMotion()) {
        cardRef.current.style.opacity = '0';
      } else {
        cardRef.current.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 100,
          easing: EASING.standardAccelerate,
          fill: 'forwards',
        });
      }
    }

    try {
      openProfile(previewToRestore, null, originRect);
      await new Promise<void>((r) => window.setTimeout(r, prefersReducedMotion() ? 0 : 450));
      await cancelThemeTrial(btnEl, { skipCircularTransition: true });
    } finally {
      setBusy(null);
    }
  };

  // `Usar e Salvar`: fires a lightweight 256x256 GPU circular theme-fill wave from the Apply button
  // and smoothly fades out the expanded card (~180ms) before committing & unmounting the trial bar.
  const handleCommit = async (btnEl: HTMLElement) => {
    if (busy) return;
    setBusy('commit');
    setApplied(true);
    spawnCircularThemeFillWave(btnEl, tokens.primary, tokens.primaryContainer);
    const card = cardRef.current;
    const backdrop = backdropRef.current;
    const fadeOutPromise =
      card && !prefersReducedMotion()
        ? Promise.all([
            (() => {
              card.style.pointerEvents = 'none';
              return card
                .animate(
                  [
                    { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
                    { transform: 'translate3d(0, -6px, 0) scale(0.95)', opacity: 0 },
                  ],
                  { duration: 180, easing: EASING.standardAccelerate, fill: 'forwards' }
                )
                .finished.catch(() => {});
            })(),
            backdrop
              ? (() => {
                  backdrop.style.pointerEvents = 'none';
                  return backdrop
                    .animate([{ opacity: 1 }, { opacity: 0 }], {
                      duration: 180,
                      easing: EASING.standardAccelerate,
                      fill: 'forwards',
                    })
                    .finished.catch(() => {});
                })()
              : Promise.resolve(),
          ])
        : Promise.resolve();
    try {
      await fadeOutPromise;
      await commitThemeTrial(token);
      setExpanded(false);
      showNotice('Tema aplicado e salvo em Meus designs!');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {/* Collapsed Draggable Magnetic Orb (default state — non-blocking!) */}
      {!expanded && (
        <div
          ref={orbContainerRef}
          role="button"
          tabIndex={0}
          aria-label={`Testando tema de ${activeTrial.ownerName}. Toque para abrir opções ou arraste para mover.`}
          onPointerDown={handleOrbPointerDown}
          onPointerMove={handleOrbPointerMove}
          onPointerUp={(e) => finishOrbPointer(e, false)}
          onPointerCancel={(e) => finishOrbPointer(e, true)}
          onClick={() => {
            if (performance.now() - lastPointerHandledAtRef.current < 350) return;
            expandFromOrb();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              expandFromOrb();
            }
          }}
          style={{
            position: 'fixed',
            left: 0,
            top: 0,
            width: THEME_TRIAL_ORB_SIZE,
            height: THEME_TRIAL_ORB_SIZE,
            zIndex: 9960,
            transform: `translate3d(${posRef.current.x.toFixed(1)}px, ${posRef.current.y.toFixed(1)}px, 0)`,
            opacity: orbHidden ? 0 : 1,
            pointerEvents: orbHidden ? 'none' : 'auto',
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            cursor: 'grab',
            willChange: 'transform',
          }}
        >
          <div
            ref={orbVisualRef}
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              background: `linear-gradient(145deg, ${tokens.primaryContainer} 0%, ${tokens.surfaceContainerHigh} 100%)`,
              border: `1.5px solid ${tokens.primary}66`,
              boxShadow:
                '0 12px 30px rgba(0, 0, 0, 0.32), 0 2px 8px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.16)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <div
              ref={orbIconRef}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
              }}
            >
              <Palette size={21} strokeWidth={2.2} color={tokens.onPrimaryContainer} />
              <div
                aria-hidden="true"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                }}
              >
                {[tokens.primary, tokens.secondary, tokens.tertiary].map((swatch, idx) => (
                  <span
                    key={idx}
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 999,
                      backgroundColor: swatch,
                      boxShadow: '0 0 0 1px rgba(0,0,0,0.12)',
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Expanded M3 Expressive Card (iOS blur-morph from/to orb) */}
      {expanded && (
        <>
          {/* Soft click-away dismiss layer (minimizes smoothly into the orb) */}
          <div
            ref={backdropRef}
            aria-hidden="true"
            onClick={collapseToOrb}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9955,
              backgroundColor: 'rgba(0, 0, 0, 0.24)',
              touchAction: 'none',
            }}
          />

          <div
            ref={cardRef}
            role="region"
            aria-label={`Testando tema de ${activeTrial.ownerName}`}
            style={{
              ...expandedPlacement,
              zIndex: 9960,
              borderRadius: isMaterialYou ? CARD_RADIUS : 18,
              backgroundColor: tokens.surfaceContainerHigh,
              backgroundImage: `linear-gradient(155deg, ${tokens.primaryContainer}3d 0%, ${tokens.surfaceContainerHigh} 56%)`,
              color: tokens.onSurface,
              border: `1px solid ${tokens.outlineVariant}`,
              boxShadow: '0 22px 56px rgba(0, 0, 0, 0.38), 0 4px 14px rgba(0, 0, 0, 0.18)',
              overflow: 'hidden',
              boxSizing: 'border-box',
            }}
          >
            <div
              ref={cardContentRef}
              style={{
                padding: '15px 15px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 13,
              }}
            >
              {/* Header: Avatar + Eyebrow/Title + Minimize (−) */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0, flex: 1 }}>
                  <ProfileAvatar
                    name={activeTrial.ownerName}
                    image={activeTrial.ownerAvatarUrl ?? null}
                    size={40}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: '0.66rem',
                        fontWeight: 800,
                        letterSpacing: '0.07em',
                        textTransform: 'uppercase',
                        color: tokens.primary,
                        marginBottom: 2,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 999,
                          backgroundColor: tokens.primary,
                          display: 'inline-block',
                        }}
                      />
                      Testando tema
                    </div>
                    <div
                      title={`Tema de ${activeTrial.ownerName}`}
                      style={{
                        fontSize: '0.96rem',
                        fontWeight: 800,
                        color: tokens.onSurface,
                        letterSpacing: '-0.01em',
                        lineHeight: 1.2,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Tema de {ownerFirstName}
                    </div>
                    <div
                      style={{
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        color: tokens.onSurfaceVariant,
                        marginTop: 2,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {themeName} • {styleLabel}
                    </div>
                  </div>
                </div>

                {/* Minimize to Orb button (−) */}
                <button
                  type="button"
                  aria-label="Minimizar"
                  title="Minimizar para bolinha"
                  disabled={busy !== null}
                  className="dev-pill-press"
                  onClick={collapseToOrb}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 999,
                    border: `1px solid ${tokens.outlineVariant}`,
                    backgroundColor: tokens.surfaceContainerHighest,
                    color: tokens.onSurfaceVariant,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: busy ? 'default' : 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <Minus size={16} strokeWidth={2.5} />
                </button>
              </div>

              {/* Adaptive M3 Tone Preview Bar */}
              <div
                aria-hidden="true"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1.45fr 1fr 1fr 0.85fr',
                  gap: 6,
                  padding: 6,
                  borderRadius: isMaterialYou ? 16 : 10,
                  backgroundColor: tokens.surfaceContainerLow,
                  border: `1px solid ${tokens.outlineVariant}`,
                }}
              >
                {[
                  { bg: tokens.primary, label: 'Primária' },
                  { bg: tokens.secondary, label: 'Secundária' },
                  { bg: tokens.tertiary, label: 'Terciária' },
                  { bg: tokens.primaryContainer, label: 'Container' },
                ].map((tone, idx) => (
                  <div
                    key={idx}
                    title={tone.label}
                    style={{
                      height: 16,
                      borderRadius: isMaterialYou ? 999 : 6,
                      backgroundColor: tone.bg,
                      boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.12)',
                    }}
                  />
                ))}
              </div>

              {/* Action Row: Voltar (morphs back to Profile) & Usar e Salvar (circular theme fill) */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.25fr', gap: 8 }}>
                <div
                  onClick={(e) => {
                    if (!busy) void handleBackToProfile(e.currentTarget);
                  }}
                >
                  <EnhancedMorphButton
                    size="sm"
                    fullWidth
                    variant="tonal"
                    disabled={busy !== null}
                    icon={<Undo2 size={14} />}
                  >
                    Voltar
                  </EnhancedMorphButton>
                </div>
                <div
                  onClick={(e) => {
                    if (!busy) void handleCommit(e.currentTarget);
                  }}
                >
                  <EnhancedMorphButton
                    size="sm"
                    fullWidth
                    variant="filled"
                    disabled={busy !== null}
                    icon={applied ? <Check size={14} strokeWidth={2.8} /> : <Sparkles size={14} />}
                  >
                    {applied ? 'Aplicado!' : 'Usar e Salvar'}
                  </EnhancedMorphButton>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
};

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePageScrollLock } from '../../theme/scrollLock';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useM3Theme } from '../../theme/ThemeContext';
import { IconShapeContainer } from './ExpressivePrimitives';
import { ShimmerVeil } from './ShimmerVeil';
import { useBackLayer } from '../../navigation/backStack';
import { DURATION, EASING, PATTERN, prefersReducedMotion, spring } from '../../theme/motion';
import { animateElementSizeMorph } from '../../theme/contentSizeMorph';

const EXIT_ANIMATION_MS = 160;
const SURFACE_RADIUS = 32;

function isLowEndDevice(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('n2sac-low-end');
}

/**
 * Compositor-only container transform keyframes (GPU `transform` + `opacity`, no `clip-path`).
 * Animating `clip-path: inset(... round ...)` on a full-viewport modal forces Android WebView
 * Skia OpenGL to re-rasterize the rounded mask, shadow, and inner layers on every frame.
 */
function containerKeyframes(origin: HTMLElement, surface: HTMLElement): [Keyframe, Keyframe] {
  const from = origin.getBoundingClientRect();
  const to = surface.getBoundingClientRect();
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const ratio = to.width > 0 && to.height > 0 ? Math.min(from.width / to.width, from.height / to.height) : 0.88;
  const startScale = Math.max(0.84, Math.min(0.96, Number.isFinite(ratio) ? ratio : 0.88));
  return [
    { transform: `translate3d(${dx * 0.35}px, ${dy * 0.35}px, 0) scale(${startScale})`, opacity: 0.2 },
    { transform: 'translate3d(0px, 0px, 0) scale(1)', opacity: 1 },
  ];
}

/**
 * Computes a pre-scale elliptical border-radius (`rx / ry`) that compensates for non-uniform
 * `scale(sx, sy)` during FLIP container morphs, preventing ~4px rectangular corner squash
 * when morphing between a tall modal and a small circular orb or pill card.
 */
function compensatedBorderRadius(
  targetRadius: number,
  targetWidth: number,
  targetHeight: number,
  sx: number,
  sy: number
): string {
  const clamped = Math.max(0, Math.min(targetRadius, targetWidth / 2, targetHeight / 2));
  const rx = clamped / Math.max(0.05, sx);
  const ry = clamped / Math.max(0.05, sy);
  return `${rx.toFixed(1)}px / ${ry.toFixed(1)}px`;
}

export interface ModalMorphRect {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius?: number;
  backgroundColor?: string;
}

export interface ModalCloseOptions {
  /** Smoothly morphs the dialog surface into this target rect while blurring & discarding content. */
  morphToRect?: ModalMorphRect;
}

/**
 * Centered portal dialog sharing the exact look & motion of the subject details popup
 * (`m3-modal-*` enter/exit animations, blurred scrim, Escape + scrim dismissal, body scroll lock).
 *
 * `children` receives `close(next?, options?)`: it plays the exit animation, then runs `next`
 * (or `onClose` when omitted), so in-dialog actions never cut the animation short.
 */
export const ExpressiveModal: React.FC<{
  ariaLabel: string;
  onClose: () => void;
  maxWidth?: number;
  zIndex?: number;
  dismissible?: boolean;
  /**
   * Element the dialog was opened from (card, row, button). When given, the dialog uses the M3
   * container transform: it grows out of the element and shrinks back into it on close.
   * Otherwise it uses the M3 fade pattern.
   */
  originEl?: HTMLElement | null;
  /**
   * Explicit viewport rect to morph FROM on mount (e.g. when returning from a floating trial dock
   * whose DOM node unmounts during handoff). Runs a full GPU FLIP + iOS blur-unblur entrance.
   */
  originRect?: ModalMorphRect | null;
  /**
   * When set, covers the entire dialog surface with the Circle-to-Search loading veil while true
   * (smoothly braking out when false), keeping the close button layered on top of the veil.
   */
  loadingVeil?: boolean;
  /** Optional inline styles merged onto the dialog surface container (e.g. scoped profile theme colors). */
  surfaceStyle?: React.CSSProperties;
  children: (close: (next?: () => void, options?: ModalCloseOptions) => void) => React.ReactNode;
}> = ({
  ariaLabel,
  onClose,
  maxWidth = 720,
  zIndex = 9999,
  dismissible = true,
  originEl = null,
  originRect = null,
  loadingVeil,
  surfaceStyle,
  children,
}) => {
  const { tokens } = useM3Theme();
  const [closingMode, setClosingMode] = useState<'none' | 'css' | 'waapi'>('none');
  const isClosing = closingMode !== 'none';
  // Delay showing the loading veil by 140ms so fast responses (<140ms) never mount/unmount
  // oversized shimmer layers mid-opening animation.
  const [delayedVeilActive, setDelayedVeilActive] = useState(false);
  const [veilVisible, setVeilVisible] = useState(false);
  const closingRef = useRef(false);
  const openingRef = useRef(!prefersReducedMotion());
  const surfaceRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const heightMorphAnimRef = useRef<Animation | null>(null);
  const morphRafRef = useRef(0);
  const lastSurfaceHeightRef = useRef<number | null>(null);

  useEffect(() => {
    if (!loadingVeil) {
      setDelayedVeilActive(false);
      return;
    }
    const timer = window.setTimeout(() => setDelayedVeilActive(true), 140);
    return () => window.clearTimeout(timer);
  }, [loadingVeil]);
  // Freeze the opening origin for this dialog's lifetime so parent re-renders or inner clicks
  // never drop `originEl` / `originRect` and re-trigger the CSS fade-enter animation mid-session.
  const [capturedOrigin] = useState<HTMLElement | null>(() => originEl);
  const [capturedOriginRect] = useState<ModalMorphRect | null>(() => originRect);
  const useContainerTransform = Boolean(capturedOrigin || capturedOriginRect) && !prefersReducedMotion();

  // Container transform, enter:
  // - From explicit `originRect` (e.g. ThemeTrialDock -> Profile modal): pure GPU FLIP morph
  //   with compensated corner radius (zero per-frame blur filter stalls, zero `fill: 'both'` lock).
  // - From `originEl`: standard M3 spatial container transform.
  // - Standard CSS enter: tracks opening completion so ResizeObserver height morph stays gated off
  //   until the entrance settles.
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || prefersReducedMotion()) {
      openingRef.current = false;
      return;
    }

    const markOpened = () => {
      openingRef.current = false;
      if (surface.isConnected && !closingRef.current) {
        lastSurfaceHeightRef.current = surface.offsetHeight;
      }
    };

    if (!useContainerTransform) {
      const onEnd = (e: AnimationEvent) => {
        if (e.target === surface) markOpened();
      };
      surface.addEventListener('animationend', onEnd);
      const fallback = window.setTimeout(markOpened, 380);
      return () => {
        surface.removeEventListener('animationend', onEnd);
        window.clearTimeout(fallback);
      };
    }

    if (capturedOriginRect) {
      const to = surface.getBoundingClientRect();
      if (to.width > 0 && to.height > 0) {
        const dx = capturedOriginRect.left + capturedOriginRect.width / 2 - (to.left + to.width / 2);
        const dy = capturedOriginRect.top + capturedOriginRect.height / 2 - (to.top + to.height / 2);
        const sx = Math.max(0.12, capturedOriginRect.width / to.width);
        const sy = Math.max(0.12, capturedOriginRect.height / to.height);
        const { easing, duration: springDur } = spring('defaultSpatial');
        const duration = Math.min(420, Math.max(320, springDur));
        const lowEnd = isLowEndDevice();

        const fromFrame: Keyframe = {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
          opacity: 0.94,
        };
        const toFrame: Keyframe = {
          transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
          opacity: 1,
        };
        if (!lowEnd) {
          fromFrame.borderRadius = compensatedBorderRadius(
            capturedOriginRect.borderRadius ?? SURFACE_RADIUS,
            capturedOriginRect.width,
            capturedOriginRect.height,
            sx,
            sy
          );
          toFrame.borderRadius = `${SURFACE_RADIUS}px / ${SURFACE_RADIUS}px`;
        }
        if (capturedOriginRect.backgroundColor && !lowEnd) {
          fromFrame.backgroundColor = capturedOriginRect.backgroundColor;
          toFrame.backgroundColor = getComputedStyle(surface).backgroundColor;
        }

        surface.style.willChange = 'transform, opacity';
        const surfaceAnim = surface.animate([fromFrame, toFrame], {
          duration,
          easing,
          fill: 'backwards',
        });
        surfaceAnim.finished
          .catch(() => {})
          .finally(() => {
            surface.style.willChange = '';
            markOpened();
          });

        const content = contentRef.current;
        if (content) {
          content.style.willChange = 'transform, opacity';
          const contentAnim = content.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.96)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            { duration: Math.round(duration * 0.85), easing: EASING.emphasizedDecelerate, fill: 'backwards' }
          );
          contentAnim.finished
            .catch(() => {})
            .finally(() => {
              content.style.willChange = '';
            });
        }
      } else {
        markOpened();
      }
      return;
    }

    if (!capturedOrigin) {
      markOpened();
      return;
    }
    const { easing, duration } = spring('defaultSpatial');
    surface.style.willChange = 'transform, opacity';
    const surfaceAnim = surface.animate(containerKeyframes(capturedOrigin, surface), {
      duration,
      easing,
      fill: 'backwards',
    });
    surfaceAnim.finished
      .catch(() => {})
      .finally(() => {
        surface.style.willChange = '';
        markOpened();
      });
    contentRef.current?.animate(
      [{ opacity: 0 }, { opacity: 1, offset: PATTERN.containerFadeInEnd }, { opacity: 1 }],
      { duration, easing: EASING.linear, fill: 'backwards' }
    );
    // Mount-only: the transform belongs to the opening of this dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Targeted M3 Expressive height morph on `surfaceRef` (1 single ResizeObserver on `contentRef`).
  // Inner children stay opted out via `data-no-size-morph` (zero per-node observer overhead), while
  // the dialog box itself springs smoothly whenever content grows/shrinks (e.g. loading -> ready,
  // Profile <-> Followers/Following, or confirmBlock banners).
  // All DOM height mutations are deferred into `requestAnimationFrame` and gated off during
  // opening/closing so ResizeObserver never triggers synchronous layout feedback loops.
  useEffect(() => {
    const surface = surfaceRef.current;
    const content = contentRef.current;
    if (!surface || !content || typeof ResizeObserver === 'undefined') return;

    lastSurfaceHeightRef.current = surface.offsetHeight;
    let firstObservation = true;

    const scheduleMorph = () => {
      if (morphRafRef.current) {
        cancelAnimationFrame(morphRafRef.current);
      }
      morphRafRef.current = requestAnimationFrame(() => {
        morphRafRef.current = 0;
        if (closingRef.current || !surface.isConnected) return;
        if (openingRef.current) {
          lastSurfaceHeightRef.current = surface.offsetHeight;
          return;
        }

        const activeAnim = heightMorphAnimRef.current;
        let fromH: number | null = lastSurfaceHeightRef.current;
        if (activeAnim && activeAnim.playState === 'running') {
          const liveH = parseFloat(getComputedStyle(surface).height);
          if (Number.isFinite(liveH) && liveH > 0) {
            fromH = liveH;
          }
          heightMorphAnimRef.current = null;
          activeAnim.cancel();
        }

        const toH = surface.offsetHeight;
        lastSurfaceHeightRef.current = toH;

        if (prefersReducedMotion()) return;
        if (fromH === null || fromH <= 0 || toH <= 0 || Math.abs(toH - fromH) < 2) return;

        const w = surface.offsetWidth;
        const anim = animateElementSizeMorph(surface, { w, h: fromH }, { w, h: toH });
        if (!anim) return;
        heightMorphAnimRef.current = anim;
        const clearIfCurrent = () => {
          if (heightMorphAnimRef.current === anim) {
            heightMorphAnimRef.current = null;
          }
        };
        anim.finished.catch(() => {}).finally(clearIfCurrent);
      });
    };

    const ro = new ResizeObserver(() => {
      if (closingRef.current || !surface.isConnected) return;
      if (firstObservation) {
        firstObservation = false;
        lastSurfaceHeightRef.current = surface.offsetHeight;
        return;
      }
      if (openingRef.current) {
        lastSurfaceHeightRef.current = surface.offsetHeight;
        return;
      }
      scheduleMorph();
    });

    ro.observe(content);
    return () => {
      ro.disconnect();
      if (morphRafRef.current) {
        cancelAnimationFrame(morphRafRef.current);
        morphRafRef.current = 0;
      }
      heightMorphAnimRef.current?.cancel();
      heightMorphAnimRef.current = null;
    };
  }, []);

  const close = useCallback(
    (next?: () => void, options?: ModalCloseOptions) => {
      if (closingRef.current) return;
      closingRef.current = true;
      openingRef.current = false;
      if (morphRafRef.current) {
        cancelAnimationFrame(morphRafRef.current);
        morphRafRef.current = 0;
      }

      const finish = next ?? onClose;
      const surface = surfaceRef.current;
      const scrim = scrimRef.current;

      // Freeze live height when closing mid-morph so cancelling the height animation never snaps.
      const activeMorph = heightMorphAnimRef.current;
      heightMorphAnimRef.current = null;
      if (activeMorph && activeMorph.playState === 'running' && surface) {
        const liveH = surface.getBoundingClientRect().height;
        activeMorph.cancel();
        if (Number.isFinite(liveH) && liveH > 0) {
          surface.style.height = `${liveH}px`;
        }
      } else {
        activeMorph?.cancel();
      }

      if (surface) surface.style.pointerEvents = 'none';
      if (scrim) scrim.style.pointerEvents = 'none';

      // Parallel morph-to-orb exit (e.g. ProfileViewer -> Floating Theme Trial Orb):
      // Surface shrinks via pure GPU FLIP + compensated circular borderRadius into the target
      // orb rect while inner content fades cleanly via opacity/scale (zero per-frame blur).
      if (options?.morphToRect && surface && !prefersReducedMotion()) {
        const to = options.morphToRect;
        const from = surface.getBoundingClientRect();
        const duration = 360;

        if (from.width > 0 && from.height > 0) {
          setClosingMode('waapi');

          if (scrim) {
            for (const a of scrim.getAnimations()) a.cancel();
            scrim.animate([{ opacity: 1 }, { opacity: 0 }], {
              duration: 200,
              easing: EASING.standardAccelerate,
              fill: 'forwards',
            });
          }

          const dx = to.left + to.width / 2 - (from.left + from.width / 2);
          const dy = to.top + to.height / 2 - (from.top + from.height / 2);
          const sx = Math.max(0.08, to.width / from.width);
          const sy = Math.max(0.08, to.height / from.height);
          const lowEnd = isLowEndDevice();
          const startFrame: Keyframe = {
            transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
            opacity: 1,
            offset: 0,
          };
          const endFrame: Keyframe = {
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
            opacity: lowEnd || !to.backgroundColor ? 0 : 1,
            offset: 1,
          };
          if (!lowEnd) {
            const computed = getComputedStyle(surface);
            const endRadius = compensatedBorderRadius(
              to.borderRadius ?? SURFACE_RADIUS,
              to.width,
              to.height,
              sx,
              sy
            );
            startFrame.borderRadius = `${SURFACE_RADIUS}px / ${SURFACE_RADIUS}px`;
            startFrame.borderColor = computed.borderColor;
            endFrame.borderRadius = endRadius;
            endFrame.borderColor = 'transparent';
            if (to.backgroundColor) {
              startFrame.backgroundColor = computed.backgroundColor;
              endFrame.backgroundColor = to.backgroundColor;
            }
          }

          surface.style.willChange = 'transform, opacity';
          for (const a of surface.getAnimations()) a.cancel();
          const surfaceAnim = surface.animate([startFrame, endFrame], {
            duration,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'forwards',
          });

          const content = contentRef.current;
          if (content) {
            content.style.willChange = 'transform, opacity';
            content.animate(
              [
                { opacity: 1, transform: 'scale(1)', offset: 0 },
                { opacity: 0, transform: 'scale(0.92)', offset: 0.45 },
                { opacity: 0, transform: 'scale(0.9)', offset: 1 },
              ],
              {
                duration,
                easing: EASING.standardAccelerate,
                fill: 'forwards',
              }
            );
            window.setTimeout(() => {
              if (content.isConnected) content.style.visibility = 'hidden';
            }, Math.round(duration * 0.48));
          }

          let done = false;
          const complete = () => {
            if (done) return;
            done = true;
            finish();
          };
          surfaceAnim.finished.catch(() => {}).finally(complete);
          window.setTimeout(complete, duration + 40);
          return;
        }
      }

      // Container transform, return: shrink back into the origin if it is still on screen,
      // fading smoothly to opacity 0 synchronized with a single WAAPI scrim fade.
      if (useContainerTransform && capturedOrigin?.isConnected && surface) {
        setClosingMode('waapi');
        const [collapsed, expanded] = containerKeyframes(capturedOrigin, surface);
        const duration = DURATION.medium1;

        if (scrim) {
          for (const a of scrim.getAnimations()) a.cancel();
          scrim.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration,
            easing: EASING.standardAccelerate,
            fill: 'forwards',
          });
        }

        for (const a of surface.getAnimations()) a.cancel();
        const surfaceAnim = surface.animate([expanded, { ...collapsed, opacity: 0 }], {
          duration,
          easing: EASING.emphasizedAccelerate,
          fill: 'forwards',
        });
        contentRef.current?.animate([{ opacity: 1 }, { opacity: 0, offset: 0.4 }, { opacity: 0 }], {
          duration,
          fill: 'forwards',
        });

        let done = false;
        const complete = () => {
          if (done) return;
          done = true;
          finish();
        };
        surfaceAnim.finished.catch(() => {}).finally(complete);
        window.setTimeout(complete, duration + 40);
        return;
      }

      // Standard modal exit (or fallback when opened from `originRect` / disconnected origin).
      setClosingMode('css');
      if (useContainerTransform && surface && !prefersReducedMotion()) {
        surface.animate(
          [
            { transform: 'translate3d(0px, 0px, 0) scale(1)', opacity: 1 },
            { transform: 'translate3d(0px, 12px, 0) scale(0.94)', opacity: 0 },
          ],
          { duration: EXIT_ANIMATION_MS, easing: EASING.emphasizedAccelerate, fill: 'forwards' }
        );
      }
      window.setTimeout(finish, prefersReducedMotion() ? 0 : EXIT_ANIMATION_MS);
    },
    [onClose, capturedOrigin, useContainerTransform]
  );

  // Predictive back: the gesture previews the dialog and fades the scrim; a committed gesture
  // has already animated the dialog out, so it is removed without replaying the exit.
  useBackLayer(
    true,
    (source) => {
      if (source === 'gesture') {
        closingRef.current = true;
        if (morphRafRef.current) {
          cancelAnimationFrame(morphRafRef.current);
          morphRafRef.current = 0;
        }
        heightMorphAnimRef.current?.cancel();
        heightMorphAnimRef.current = null;
        onClose();
      } else {
        close();
      }
    },
    { kind: dismissible ? 'modal' : 'blocking', surfaceRef, scrimRef }
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible) close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [close, dismissible]);
  usePageScrollLock();

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        // Keep the dialog centered without pushing it upward when the software keyboard overlays.
        padding:
          'calc(16px + env(safe-area-inset-top, 0px)) 16px calc(16px + env(safe-area-inset-bottom, 0px))',
        pointerEvents: isClosing ? 'none' : 'auto',
      }}
    >
      <div
        ref={scrimRef}
        aria-hidden="true"
        onClick={dismissible ? () => close() : undefined}
        className={
          closingMode === 'css'
            ? 'm3-modal-backdrop-exit'
            : closingMode === 'none'
              ? 'm3-modal-backdrop'
              : undefined
        }
        style={{
          position: 'absolute',
          inset: 0,
          // M3 scrim: plain dim, no blur. A backdrop blur under a scrolling dialog has to be
          // re-composited on every scroll frame (measured: ~35 dropped frames per 2s at 4x CPU).
          backgroundColor: 'rgba(0, 0, 0, 0.74)',
          pointerEvents: isClosing ? 'none' : 'auto',
        }}
      />
      <div
        ref={surfaceRef}
        className={[
          'm3-modal-surface',
          useContainerTransform
            ? undefined
            : closingMode === 'css'
              ? 'm3-modal-dialog-exit'
              : closingMode === 'none'
                ? 'm3-modal-dialog-enter'
                : undefined,
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth,
          maxHeight:
            'calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 32px)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxSizing: 'border-box',
          borderRadius: SURFACE_RADIUS,
          backgroundColor: tokens.surfaceContainerLow,
          color: tokens.onSurface,
          border: `1px solid ${tokens.outlineVariant}`,
          boxShadow: '0 28px 72px rgba(0, 0, 0, 0.55)',
          transition: 'background-color 220ms ease, border-color 220ms ease',
          ...surfaceStyle,
        }}
      >
        <div
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: loadingVeil ? 'hidden' : 'auto',
            overflowX: 'hidden',
            overscrollBehavior: 'contain',
            boxSizing: 'border-box',
            padding: '22px 24px calc(28px + var(--nsac-ime-height, 0px))',
          }}
        >
          <div ref={contentRef} data-no-size-morph>
            {children(close)}
          </div>
        </div>
        {loadingVeil !== undefined && (delayedVeilActive || veilVisible) && (
          <div
            data-no-size-morph
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 2,
              pointerEvents: 'none',
              borderRadius: 'inherit',
              overflow: 'hidden',
            }}
          >
            <ShimmerVeil
              active={delayedVeilActive}
              radius={SURFACE_RADIUS}
              surface
              onMountedChange={setVeilVisible}
            />
          </div>
        )}
        {loadingVeil !== undefined && veilVisible && dismissible && (
          <div
            data-no-size-morph
            style={{
              position: 'absolute',
              top: 22,
              right: 24,
              zIndex: 3,
            }}
          >
            <ModalIconButton label="Fechar" onClick={() => close()}>
              <X size={18} />
            </ModalIconButton>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

/** Round tonal icon button used in dialog/page headers (close, expand, back). */
export const ModalIconButton: React.FC<{
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ label, onClick, children }) => {
  const { tokens } = useM3Theme();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      style={{
        width: 38,
        height: 38,
        borderRadius: 999,
        border: `1px solid ${tokens.outlineVariant}`,
        backgroundColor: tokens.surfaceContainerHigh,
        color: tokens.onSurface,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        flexShrink: 0,
      }}
    >
      {children}
    </button>
  );
};

/** Header row: shaped icon + eyebrow + title on the left, actions (close by default) on the right. */
export const ModalHeader: React.FC<{
  icon: React.ReactNode;
  eyebrow: React.ReactNode;
  title: React.ReactNode;
  onClose?: () => void;
  actions?: React.ReactNode;
}> = ({ icon, eyebrow, title, onClose, actions }) => {
  const { tokens } = useM3Theme();
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
        <IconShapeContainer size={46} active>
          {icon}
        </IconShapeContainer>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: '0.76rem',
              fontWeight: 700,
              color: tokens.primary,
              textTransform: 'uppercase',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {eyebrow}
          </div>
          <h2
            style={{
              margin: '4px 0 0',
              fontFamily: 'Outfit, sans-serif',
              fontSize: '1.45rem',
              fontWeight: 800,
              overflowWrap: 'anywhere',
            }}
          >
            {title}
          </h2>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
        {actions}
        {onClose && (
          <ModalIconButton label="Fechar" onClick={onClose}>
            <X size={18} />
          </ModalIconButton>
        )}
      </div>
    </div>
  );
};

/**
 * Summary metric tile from the subject details popup (label / big value / caption),
 * shared so every dialog renders its KPIs with the same shape and type scale.
 */
export const MetricTile: React.FC<{
  label: React.ReactNode;
  value: React.ReactNode;
  caption?: React.ReactNode;
  background: string;
  color: string;
  borderColor?: string;
  labelColor?: string;
  captionColor?: string;
  compactValue?: boolean;
}> = ({ label, value, caption, background, color, borderColor, labelColor, captionColor, compactValue = false }) => (
  <div
    style={{
      padding: '14px 16px',
      borderRadius: 22,
      backgroundColor: background,
      color,
      border: borderColor ? `1px solid ${borderColor}` : undefined,
      minWidth: 0,
    }}
  >
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 5,
        fontSize: '0.7rem',
        fontWeight: 700,
        textTransform: 'uppercase',
        color: labelColor,
      }}
    >
      {label}
    </div>
    <div
      style={{
        fontFamily: 'Outfit, sans-serif',
        fontSize: compactValue ? '1.02rem' : '1.75rem',
        fontWeight: 800,
        marginTop: compactValue ? 6 : 4,
      }}
    >
      {value}
    </div>
    {caption !== undefined && (
      <div style={{ fontSize: '0.74rem', marginTop: 2, opacity: captionColor ? 1 : 0.85, color: captionColor }}>
        {caption}
      </div>
    )}
  </div>
);

/** Container transform origins by priority: the whole card/row reads better than the button in it. */
const ORIGIN_SELECTORS = ['[data-transform-origin]', '.m3-segmented-card', 'tr', '[role="button"]', 'button'];

/**
 * Remembers the card/row/button the user last clicked inside a screen, so a dialog opened by
 * that click can grow out of it (container transform) without threading refs through every
 * call site. Attach `onClickCapture` to the screen root and pass `originRef.current` as `originEl`.
 */
export function useTransformOrigin(): {
  originRef: React.MutableRefObject<HTMLElement | null>;
  onClickCapture: (event: React.MouseEvent) => void;
} {
  const originRef = useRef<HTMLElement | null>(null);
  const onClickCapture = useCallback((event: React.MouseEvent) => {
    const target = event.target as HTMLElement | null;
    // Portaled dialogs bubble React events to the screen root; never let inner clicks overwrite
    // the card/row that originally opened the dialog.
    if (target?.closest('[role="dialog"]')) return;
    originRef.current = null;
    for (const selector of ORIGIN_SELECTORS) {
      const match = target?.closest<HTMLElement>(selector);
      if (match) {
        originRef.current = match;
        break;
      }
    }
  }, []);
  return { originRef, onClickCapture };
}

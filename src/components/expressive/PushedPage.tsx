import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft } from 'lucide-react';
import { useBackLayer } from '../../navigation/backStack';
import { usePageScrollLock } from '../../theme/scrollLock';
import { EASING, prefersReducedMotion } from '../../theme/motion';
import { useM3Theme } from '../../theme/ThemeContext';

function isLowEndDevice(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('n2sac-low-end');
}

/**
 * Smooth pushed-page slide transition:
 * - Standard devices animate corner radius (`24px <-> 0px`) and elevation shadow smoothly in WAAPI
 *   so there is zero hard corner snap when slide-in finishes or slide-out begins.
 * - Low-end devices (`html.n2sac-low-end`) use pure GPU-composited `transform` + `opacity` with
 *   no corner-radius/box-shadow repaint overhead.
 */
function animatePushedPageTransition(el: HTMLElement, role: 'enter' | 'leave'): Animation {
  el.style.transformOrigin = 'center center';
  el.style.willChange = 'transform, opacity';
  const shift = `${Math.round((typeof window !== 'undefined' ? window.innerWidth : 400) * 0.3)}px`;
  const lowEnd = isLowEndDevice();

  if (role === 'enter') {
    const duration = lowEnd ? 280 : 340;
    const spatial = el.animate(
      [
        { transform: `translate3d(${shift}, 0, 0) scale(0.88)` },
        { transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      { duration, easing: EASING.emphasizedDecelerate, fill: 'backwards' }
    );
    el.animate(
      [
        { opacity: 0, offset: 0 },
        { opacity: 1, offset: 0.32 },
        { opacity: 1, offset: 1 },
      ],
      { duration, easing: EASING.linear, fill: 'backwards' }
    );
    if (!lowEnd) {
      el.animate(
        [
          { borderRadius: '24px', boxShadow: '0 14px 36px rgba(0, 0, 0, 0.28)', offset: 0 },
          { borderRadius: '24px', boxShadow: '0 14px 36px rgba(0, 0, 0, 0.16)', offset: 0.65 },
          { borderRadius: '0px', boxShadow: '0 0 0 rgba(0, 0, 0, 0)', offset: 1 },
        ],
        { duration, easing: EASING.standardDecelerate, fill: 'none' }
      );
    }
    spatial.finished
      .catch(() => {})
      .finally(() => {
        el.style.willChange = '';
        el.style.transformOrigin = '';
      });
    return spatial;
  }

  const leaveDuration = lowEnd ? 200 : 230;
  const leaveKeyframes: Keyframe[] = lowEnd
    ? [
        { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
        { transform: `translate3d(${shift}, 0, 0) scale(0.88)`, opacity: 0 },
      ]
    : [
        {
          transform: 'translate3d(0, 0, 0) scale(1)',
          opacity: 1,
          borderRadius: '0px',
          boxShadow: '0 0 0 rgba(0, 0, 0, 0)',
          offset: 0,
        },
        {
          transform: `translate3d(${Math.round((typeof window !== 'undefined' ? window.innerWidth : 400) * 0.12)}px, 0, 0) scale(0.95)`,
          opacity: 0.85,
          borderRadius: '24px',
          boxShadow: '0 14px 36px rgba(0, 0, 0, 0.24)',
          offset: 0.38,
        },
        {
          transform: `translate3d(${shift}, 0, 0) scale(0.88)`,
          opacity: 0,
          borderRadius: '24px',
          boxShadow: '0 10px 24px rgba(0, 0, 0, 0.1)',
          offset: 1,
        },
      ];

  const leaveAnim = el.animate(leaveKeyframes, {
    duration: leaveDuration,
    easing: 'cubic-bezier(0.1, 0.1, 0, 1)',
    fill: 'forwards',
  });
  leaveAnim.finished
    .catch(() => {})
    .finally(() => {
      el.style.willChange = '';
    });
  return leaveAnim;
}

/**
 * Transition + back behavior of a page pushed above the app (the chat, Configurações, Turma):
 * enters from the right as the exact inverse of the Android predictive-back exit, leaves with the
 * matching exit animation on `close()`, and registers a `page` back layer so the predictive back
 * gesture shrinks this surface and reveals the real screen underneath. Returns `close()`.
 */
export function usePushedPage(
  surfaceRef: React.RefObject<HTMLElement | null>,
  onClose: () => void,
  options?: { beforeClose?: () => boolean }
): () => void {
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const beforeCloseRef = useRef(options?.beforeClose);
  beforeCloseRef.current = options?.beforeClose;

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (surface && !prefersReducedMotion()) animatePushedPageTransition(surface, 'enter');
  }, [surfaceRef]);

  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    const surface = surfaceRef.current;
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (!surface || prefersReducedMotion()) {
      onCloseRef.current();
      return;
    }
    surface.style.pointerEvents = 'none';
    const anim = animatePushedPageTransition(surface, 'leave');
    anim.finished
      .then(() => onCloseRef.current())
      .catch(() => {});
  }, [surfaceRef]);

  useBackLayer(
    true,
    (source) => {
      if (source === 'gesture') {
        // The preview already animated the surface out.
        closingRef.current = true;
        onCloseRef.current();
      } else {
        close();
      }
    },
    {
      kind: 'page',
      surfaceRef,
      beforeCommit: () => (beforeCloseRef.current ? beforeCloseRef.current() : true),
    }
  );

  usePageScrollLock();
  return close;
}

/**
 * Full-screen page with a top app bar (back + title). On desktop it covers the content area
 * only, so the rail stays usable. `children` receives `close()`.
 */
export const PushedPage: React.FC<{
  title: string;
  /** Hide the title in the bar when the page renders its own large heading. */
  showTitle?: boolean;
  onClose: () => void;
  /** Optional guard called before closing via top bar Back, Predictive Back, or Escape; return `false` to cancel. */
  beforeClose?: () => boolean;
  /** Stacking layer for nested pushed pages (default 60). */
  zIndex?: number;
  /** Lets the owner trigger the animated close from outside (e.g. switching tabs on the rail). */
  closeRef?: React.MutableRefObject<(() => void) | null>;
  children: React.ReactNode;
}> = ({ title, showTitle = true, onClose, beforeClose, zIndex = 60, closeRef, children }) => {
  const { tokens } = useM3Theme();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const close = usePushedPage(surfaceRef, onClose, { beforeClose });
  const beforeCloseRef = useRef(beforeClose);
  beforeCloseRef.current = beforeClose;
  const lowEnd = isLowEndDevice();

  const requestClose = useCallback(() => {
    if (beforeCloseRef.current && !beforeCloseRef.current()) return;
    close();
  }, [close]);

  if (closeRef) closeRef.current = close;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]:not(.nsac-pushed-page)')) return;
      const pages = document.querySelectorAll('.nsac-pushed-page');
      if (pages.length > 0 && pages[pages.length - 1] !== surfaceRef.current) return;
      e.preventDefault();
      requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);

  return createPortal(
    <div
      ref={surfaceRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="nsac-pushed-page"
      style={{
        backgroundColor: tokens.background,
        color: tokens.onBackground,
        zIndex,
        contain: 'layout style paint',
      }}
    >
      <div className="nsac-pushed-page-scroll">
        <header
          className="nsac-pushed-page-bar"
          style={
            {
              '--nsac-bar-bg-glass': lowEnd ? tokens.surface : `${tokens.surface}99`,
              ...(lowEnd
                ? {
                    backgroundColor: tokens.surface,
                    backdropFilter: 'none',
                    WebkitBackdropFilter: 'none',
                  }
                : {}),
              color: tokens.onSurface,
            } as React.CSSProperties
          }
        >
          <button type="button" aria-label="Voltar" title="Voltar" onClick={requestClose} className="nsac-chat-icon-btn" style={{ color: tokens.onSurface }}>
            <ArrowLeft size={22} />
          </button>
          {showTitle && <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800 }}>{title}</h1>}
        </header>
        <div className="nsac-pushed-page-content">{children}</div>
      </div>
    </div>,
    document.body
  );
};

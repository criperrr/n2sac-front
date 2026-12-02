import { ProfileViewerProvider } from './components/profile/ProfileViewer';
import { ThemeTrialBar } from './components/ThemeTrialBar';
import { PushedPage } from './components/expressive/PushedPage';
import { PushOnboardingModal } from './components/PushOnboardingModal';
import {
  markSharePromptShown,
  ShareAppPromptModal,
  shouldTriggerRareSharePrompt,
} from './components/ShareAppPromptModal';
import {
  GoogleNamePromptModal,
  hasSeenGoogleNamePrompt,
  markGoogleNamePromptSeen,
} from './components/GoogleNamePromptModal';
import { QuickSurveyBanner } from './components/survey/QuickSurveyBanner';
import {
  trackFeatureUsage,
  trackNotificationOpen,
  trackNotificationReceived,
  trackScreenChange,
  updateUsageAccountPrefs,
} from './telemetry/usageTelemetry';
import {
  consumeNativeAccumulatedGrades,
  consumePendingAppPushOpen,
  initializePushNotifications,
  type AppPushEventDetail,
} from './notifications/pushService';
import { unregisterCurrentWebPush } from './notifications/webPushService';
import {
  detectNewGradesAndUpdateSeen,
  markHighlightsAsSeen,
  mergeGradeHighlights,
  seedSeenGradesIfMissing,
} from './utils/seenGrades';
import React, { lazy, startTransition, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  checkServerHealth,
  fetchAccountProfile,
  fetchAtrasos,
  fetchBoletim,
  fetchFichaList,
  fetchHomeInfo,
  fetchRankingPreferences,
  fetchSaidas,
  fetchUserProfile,
  loadCachedResource,
  loadStoredSession,
  logoutNsacSession,
  NsacApiClientError,
  updateRankingPreferences,
} from './api/nsacClient';
import type {
  AccountProfileResponse,
  AllYearsResponse,
  AtrasoRecord,
  FeedbackArea,
  FeedbackKind,
  FichaAvaliacaoEntry,
  HomeInfo,
  LoginResponse,
  RankingPreferences,
  SaidaRecord,
} from './api/types';
import {
  ExpressiveNavigationShell,
  type AppTabId,
} from './components/ExpressiveNavigation';
import { RankingConsentModal } from './components/RankingConsentModal';
import { MorphingLoadingState } from './components/expressive/ShapeMorph';
import { prefersReducedMotion } from './theme/motion';
import { FreezeThemeContext, useM3Theme } from './theme/ThemeContext';
import { useBackLayer } from './navigation/backStack';
import { useTabSwipeGesture } from './navigation/useTabSwipeGesture';
import { WifiOff } from 'lucide-react';
import { formatOfflineAge, useOnlineStatus } from './offline/offlineStore';
import { canRunScreenTransition, runScreenTransition, type ScreenTransition } from './theme/viewTransition';

const loadBoletimScreen = () =>
  import('./screens/BoletimScreen').then((m) => ({ default: m.BoletimScreen }));
const loadTurmaScreen = () =>
  import('./screens/TurmaScreen').then((m) => ({ default: m.TurmaScreen }));
const loadRankingScreen = () =>
  import('./screens/RankingScreen').then((m) => ({ default: m.RankingScreen }));
const loadFrequenciaScreen = () =>
  import('./screens/FrequenciaScreen').then((m) => ({ default: m.FrequenciaScreen }));
const loadSentinelaScreen = () =>
  import('./screens/SentinelaScreen').then((m) => ({ default: m.SentinelaScreen }));
const loadProfileScreen = () =>
  import('./screens/ProfileScreen').then((m) => ({ default: m.ProfileScreen }));
const loadAdaptiveStudioScreen = () =>
  import('./screens/AdaptiveStudioScreen').then((m) => ({ default: m.AdaptiveStudioScreen }));
const loadLoginScreen = () =>
  import('./screens/LoginScreen').then((m) => ({ default: m.LoginScreen }));
const loadGradeNotificationModal = () =>
  import('./components/GradeNotificationModal').then((m) => ({ default: m.GradeNotificationModal }));
const loadNotificationSettingsSection = () =>
  import('./components/settings/NotificationSettings').then((m) => ({ default: m.NotificationSettingsSection }));
const loadFeedbackSettingsSection = () =>
  import('./components/settings/FeedbackSettings').then((m) => ({ default: m.FeedbackSettingsSection }));
const loadFeedbackQuickHubModal = () =>
  import('./components/settings/FeedbackSettings').then((m) => ({ default: m.FeedbackQuickHubModal }));

const BoletimScreen = lazy(loadBoletimScreen);
const TurmaScreen = lazy(loadTurmaScreen);
const RankingScreen = lazy(loadRankingScreen);
const FrequenciaScreen = lazy(loadFrequenciaScreen);
const SentinelaScreen = lazy(loadSentinelaScreen);
const ProfileScreen = lazy(loadProfileScreen);
const AdaptiveStudioScreen = lazy(loadAdaptiveStudioScreen);
const LoginScreen = lazy(loadLoginScreen);
const GradeNotificationModal = lazy(loadGradeNotificationModal);
const NotificationSettingsSection = lazy(loadNotificationSettingsSection);
const FeedbackSettingsSection = lazy(loadFeedbackSettingsSection);
const FeedbackQuickHubModal = lazy(loadFeedbackQuickHubModal);

const MANUAL_REFRESH_COOLDOWN_SECS = 60;

export const App: React.FC = () => {
  const { applyCourseClassCode, tokens, isMaterialYou } = useM3Theme();
  const isOnline = useOnlineStatus();
  const prevOnlineRef = useRef<boolean>(isOnline);
  const offlineWarmupAccountRef = useRef<number | null>(null);

  // Single consolidated synchronous boot read: avoids 11x loadStoredSession() + 6x boletim JSON.parse.
  const bootRef = useRef<{
    session: LoginResponse | null;
    boletimCache: ReturnType<typeof loadCachedResource<AllYearsResponse>> | null;
    fichas: FichaAvaliacaoEntry[];
    atrasos: AtrasoRecord[];
    saidas: SaidaRecord[];
    homeInfo: HomeInfo | null;
  } | null>(null);
  if (bootRef.current === null) {
    const storedSession = loadStoredSession();
    bootRef.current = {
      session: storedSession,
      boletimCache: storedSession
        ? loadCachedResource<AllYearsResponse>('boletim', storedSession.account_id)
        : null,
      fichas: storedSession
        ? loadCachedResource<FichaAvaliacaoEntry[]>('ficha_list', storedSession.account_id)?.data ?? []
        : [],
      atrasos: storedSession
        ? loadCachedResource<AtrasoRecord[]>('atrasos', storedSession.account_id)?.data ?? []
        : [],
      saidas: storedSession
        ? loadCachedResource<SaidaRecord[]>('saidas', storedSession.account_id)?.data ?? []
        : [],
      homeInfo: storedSession
        ? loadCachedResource<HomeInfo>('home', storedSession.account_id)?.data ?? null
        : null,
    };
  }
  const boot = bootRef.current;

  const [session, setSession] = useState<LoginResponse | null>(boot.session);
  const [activeTab, setActiveTab] = useState<AppTabId>('boletim');
  // Configurações & Alertas/Sentinela are pages pushed above the current tab, so the active
  // tab (Turma, Ranking, Frequência, Perfil, Boletim) stays mounted underneath and pressing
  // Back ALWAYS returns straight to where the user was.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsExiting, setSettingsExiting] = useState(false);
  const [monetStudioOpen, setMonetStudioOpen] = useState(false);
  const [monetStudioExiting, setMonetStudioExiting] = useState(false);
  const [settingsBelowFoldReady, setSettingsBelowFoldReady] = useState(false);
  const [settingsFocusTarget, setSettingsFocusTarget] = useState<
    'discord' | 'notifications' | 'feedback' | 'personalization' | null
  >(null);
  const [sentinelaOpen, setSentinelaOpen] = useState(false);
  const [sentinelaExiting, setSentinelaExiting] = useState(false);
  const [feedbackHub, setFeedbackHub] = useState<{ open: boolean; kind: FeedbackKind | null }>({
    open: false,
    kind: null,
  });
  const settingsCloseRef = useRef<(() => void) | null>(null);
  const sentinelaCloseRef = useRef<(() => void) | null>(null);
  const tabSurfaceRef = useRef<HTMLDivElement>(null);
  const [gradeNotifDetail, setGradeNotifDetail] = useState<AppPushEventDetail | null>(null);
  const [highlightAnnouncementId, setHighlightAnnouncementId] = useState<number | null>(null);
  /**
   * How the current page arrived, so it animates exactly once:
   * - `vt`: a View Transition already animated it (no CSS entry animation, no card stagger);
   * - `css`: fallback fade-through entry animation (no View Transitions / first load);
   * - `none`: predictive back already previewed the swap.
   */
  const [pageEntry, setPageEntry] = useState<
    'vt' | 'css' | 'axis-x-forward' | 'axis-x-backward' | 'swipe-next' | 'swipe-prev' | 'none'
  >('none');
  const pageAnimRef = useRef<Animation | null>(null);
  const isFirstTabPaintRef = useRef(true);

  const isLowEndDevice =
    typeof document !== 'undefined' && document.documentElement.classList.contains('n2sac-low-end');

  // Smooth non-flashing tab transition on a persistent container (no unmount flash, no opacity: 0 blank frame).
  useLayoutEffect(() => {
    if (isFirstTabPaintRef.current) {
      isFirstTabPaintRef.current = false;
      return;
    }
    const el = tabSurfaceRef.current;
    if (!el) return;
    pageAnimRef.current?.cancel();
    pageAnimRef.current = null;
    if (pageEntry === 'vt' || pageEntry === 'none' || isLowEndDevice || prefersReducedMotion()) {
      return;
    }
    let keyframes: Keyframe[];
    let duration = 220;
    if (pageEntry === 'swipe-next') {
      keyframes = [
        { opacity: 0.65, transform: 'translate3d(18%, 0, 0)' },
        { opacity: 1, transform: 'none' },
      ];
      duration = 200;
    } else if (pageEntry === 'swipe-prev') {
      keyframes = [
        { opacity: 0.65, transform: 'translate3d(-18%, 0, 0)' },
        { opacity: 1, transform: 'none' },
      ];
      duration = 200;
    } else if (pageEntry === 'axis-x-forward') {
      keyframes = [
        { opacity: 0.7, transform: 'translate3d(20px, 0, 0)' },
        { opacity: 1, transform: 'none' },
      ];
      duration = 240;
    } else if (pageEntry === 'axis-x-backward') {
      keyframes = [
        { opacity: 0.7, transform: 'translate3d(-20px, 0, 0)' },
        { opacity: 1, transform: 'none' },
      ];
      duration = 240;
    } else {
      keyframes = [
        { opacity: 0.78, transform: 'translate3d(0, 6px, 0)' },
        { opacity: 1, transform: 'none' },
      ];
      duration = 190;
    }
    if (typeof el.animate === 'function') {
      const anim = el.animate(keyframes, {
        duration,
        easing: 'cubic-bezier(0.05, 0.7, 0.1, 1)',
      });
      pageAnimRef.current = anim;
      anim.onfinish = () => {
        if (pageAnimRef.current === anim) pageAnimRef.current = null;
      };
    }
  }, [activeTab, pageEntry, isLowEndDevice]);

  // Notify floating micro-widgets (e.g. ThemeTrialBar orb) whenever the visible screen actually changes.
  // Deduplicates rail tab switches while Settings is closing so the Trial Orb never double-bounces.
  const currentScreen = monetStudioOpen
    ? 'monet-studio'
    : settingsOpen
      ? 'settings'
      : sentinelaOpen
        ? 'sentinela'
        : activeTab;
  const lastDispatchedScreenRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastDispatchedScreenRef.current === null) {
      lastDispatchedScreenRef.current = currentScreen;
      return;
    }
    if (lastDispatchedScreenRef.current === currentScreen) {
      return;
    }
    lastDispatchedScreenRef.current = currentScreen;
    window.dispatchEvent(new CustomEvent('n2sac:screen-change', { detail: { screen: currentScreen } }));
  }, [currentScreen]);

  // Unfreeze / unhide the underlying surface as soon as a predictive back gesture starts
  // or commits on Settings / Sentinela / MonetStudio (preventing old-theme or blank reveal).
  useEffect(() => {
    if (!settingsOpen && !sentinelaOpen && !monetStudioOpen) return;
    const onNativeBack = (ev: Event) => {
      const phase = (ev as CustomEvent<{ phase?: string }>).detail?.phase;
      if (!phase) return;
      const isExiting = phase === 'start' || phase === 'commit';
      const isCancelled = phase === 'cancel';
      if (!isExiting && !isCancelled) return;
      if (monetStudioOpen) {
        setMonetStudioExiting(isExiting);
      } else if (settingsOpen) {
        setSettingsExiting(isExiting);
      } else if (sentinelaOpen) {
        setSentinelaExiting(isExiting);
      }
    };
    window.addEventListener('nsac:back', onNativeBack);
    return () => window.removeEventListener('nsac:back', onNativeBack);
  }, [settingsOpen, sentinelaOpen, monetStudioOpen]);

  // Single staggered idle preloader of lazy screen chunks after login so tab switches never
  // stall on chunk download/parse and boot never burst-parses all chunks in one frame.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    let idleId: number | null = null;
    let stepTimer: number | null = null;
    const loaders = [
      loadRankingScreen,
      loadTurmaScreen,
      loadProfileScreen,
      loadAdaptiveStudioScreen,
      loadFrequenciaScreen,
      loadSentinelaScreen,
    ];
    let idx = 0;
    const scheduleNext = () => {
      if (cancelled || idx >= loaders.length) return;
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(pump, { timeout: 1800 });
      } else {
        stepTimer = window.setTimeout(pump, 220);
      }
    };
    const pump = () => {
      idleId = null;
      stepTimer = null;
      if (cancelled || idx >= loaders.length) return;
      void loaders[idx++]!().catch(() => {});
      scheduleNext();
    };
    const startTimer = window.setTimeout(scheduleNext, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      if (stepTimer !== null) window.clearTimeout(stepTimer);
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [session?.account_id]);

  useEffect(() => {
    const onOpenFeedback = (ev: Event) => {
      const detail = (ev as CustomEvent<{ kind?: FeedbackKind }>).detail;
      setFeedbackHub({ open: true, kind: detail?.kind ?? null });
    };
    window.addEventListener('n2sac:open-feedback', onOpenFeedback);
    return () => window.removeEventListener('n2sac:open-feedback', onOpenFeedback);
  }, []);

  // Defer below-the-fold Settings sections until after the 360ms PushedPage entrance animation
  // (or immediately when deep-linked via settingsFocusTarget or when the user scrolls).
  useEffect(() => {
    if (!settingsOpen) {
      setSettingsBelowFoldReady(false);
      setSettingsExiting(false);
      setMonetStudioOpen(false);
      setMonetStudioExiting(false);
      return;
    }
    if (settingsFocusTarget !== null) {
      setSettingsBelowFoldReady(true);
      return;
    }
    const timer = window.setTimeout(() => setSettingsBelowFoldReady(true), 380);
    const onScroll = () => setSettingsBelowFoldReady(true);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true, once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, [settingsOpen, settingsFocusTarget]);

  useEffect(() => {
    if (!monetStudioOpen) {
      setMonetStudioExiting(false);
    }
  }, [monetStudioOpen]);

  useEffect(() => {
    if (!sentinelaOpen) {
      setSentinelaExiting(false);
    }
  }, [sentinelaOpen]);

  // Top-level destinations: back returns to Boletim ONLY when no pushed page or modal is open.
  useBackLayer(
    activeTab !== 'boletim' && !settingsOpen && !sentinelaOpen && !gradeNotifDetail,
    (source) => {
      if (source === 'gesture') {
        startTransition(() => {
          setPageEntry('none');
          setActiveTab('boletim');
        });
      } else {
        selectTab('boletim');
      }
    },
    { kind: 'tab', surfaceRef: tabSurfaceRef }
  );

  // M3 transition patterns: live-DOM choreography wrapped in startTransition so Suspense never
  // unmounts the outgoing tab into a 1-frame empty background flash.
  const navigateTab = useCallback(
    (tab: AppTabId, overrideKind?: ScreenTransition) => {
      if (tab === activeTab) return;
      const kind: ScreenTransition =
        overrideKind ??
        (tab === 'settings' ? 'axis-x-forward' : activeTab === 'settings' ? 'axis-x-backward' : 'fade-through');
      startTransition(() => {
        if (kind === 'axis-x-forward' || kind === 'axis-x-backward') {
          setPageEntry(kind);
        } else if (kind === 'swipe-next' || kind === 'swipe-prev') {
          setPageEntry(kind);
        } else {
          setPageEntry('css');
        }
        setActiveTab(tab);
      });
    },
    [activeTab]
  );

  const openSettingsAt = useCallback(
    (target: 'discord' | 'notifications' | 'feedback' | 'personalization' | null = null) => {
      setSettingsExiting(false);
      setSettingsFocusTarget(target);
      setSettingsOpen(true);
    },
    []
  );

  // AOSP Settings deep-link: after Configurações finishes entering, smoothly scroll to the
  // target section and play the standard AOSP highlight pulse to draw the user's eye.
  useEffect(() => {
    if (!settingsOpen || !settingsFocusTarget) return;
    let highlightTimer: number | null = null;
    let cleanupTimer: number | null = null;
    let attempts = 0;

    const tryFocus = () => {
      const el = document.getElementById(`settings-section-${settingsFocusTarget}`);
      if (!el) {
        if (attempts++ < 10) {
          highlightTimer = window.setTimeout(tryFocus, 100);
        }
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('nsac-aosp-highlight');
      void el.offsetWidth;
      el.classList.add('nsac-aosp-highlight');
      cleanupTimer = window.setTimeout(() => {
        el.classList.remove('nsac-aosp-highlight');
        setSettingsFocusTarget(null);
      }, 2100);
    };

    highlightTimer = window.setTimeout(tryFocus, 320);
    return () => {
      if (highlightTimer !== null) window.clearTimeout(highlightTimer);
      if (cleanupTimer !== null) window.clearTimeout(cleanupTimer);
    };
  }, [settingsOpen, settingsFocusTarget]);

  const selectTab = useCallback(
    (tab: AppTabId) => {
      if (tab === 'settings') {
        openSettingsAt(null);
        return;
      }
      if (tab === 'sentinela') {
        if (settingsOpen) {
          setSettingsExiting(true);
          settingsCloseRef.current?.();
        }
        setSentinelaExiting(false);
        setSentinelaOpen(true);
        return;
      }
      if (settingsOpen) {
        setSettingsExiting(true);
        settingsCloseRef.current?.();
      }
      if (sentinelaOpen) {
        setSentinelaExiting(true);
        sentinelaCloseRef.current?.();
      }
      navigateTab(tab);
    },
    [navigateTab, openSettingsAt, settingsOpen, sentinelaOpen]
  );

  const handleSwipeTab = useCallback(
    (tab: AppTabId, direction: 'next' | 'prev') => {
      if (tab === activeTab) return;
      // Direct directional slide wrapped in startTransition (no blank unmount flash).
      startTransition(() => {
        setPageEntry(direction === 'next' ? 'swipe-next' : 'swipe-prev');
        setActiveTab(tab);
      });
    },
    [activeTab]
  );

  useTabSwipeGesture(tabSurfaceRef, activeTab, handleSwipeTab, Boolean(session));
  const [serverHealthy, setServerHealthy] = useState<boolean | null>(null);

  // Instant 0ms Stale-While-Revalidate Local Cache Initialization
  const [boletim, setBoletim] = useState<AllYearsResponse | null>(boot.boletimCache?.data ?? null);
  const [boletimEtag, setBoletimEtag] = useState<string | null>(boot.boletimCache?.etag ?? null);
  const [lastStatus, setLastStatus] = useState<200 | 304 | null>(boot.boletimCache?.lastStatus ?? null);
  const [cachedAt, setCachedAt] = useState<number | null>(boot.boletimCache?.cachedAt ?? null);
  const [nextPollHintSecs, setNextPollHintSecs] = useState<number>(
    boot.session ? (boot.boletimCache?.nextPollHintSecs ?? 300) : 300
  );
  const nextPollHintSecsRef = useRef(nextPollHintSecs);
  nextPollHintSecsRef.current = nextPollHintSecs;
  const [nextPollAt, setNextPollAt] = useState<number | null>(() => {
    if (!boot.session) return null;
    const hint = boot.boletimCache?.nextPollHintSecs ?? 300;
    return Date.now() + hint * 1000;
  });
  const remainingPollMsRef = useRef<number>(nextPollHintSecs * 1000);
  const prevVisibleRef = useRef<boolean>(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  );

  const [accountProfile, setAccountProfile] = useState<AccountProfileResponse | null>(null);
  const [sharePromptOpen, setSharePromptOpen] = useState(false);
  const sharePromptTimerRef = useRef<number | null>(null);

  const cancelSharePromptTimer = useCallback(() => {
    if (sharePromptTimerRef.current !== null) {
      window.clearTimeout(sharePromptTimerRef.current);
      sharePromptTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        cancelSharePromptTimer();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      cancelSharePromptTimer();
    };
  }, [cancelSharePromptTimer]);

  const handleCloseGradeNotification = useCallback(() => {
    setGradeNotifDetail(null);
    cancelSharePromptTimer();
    if (!shouldTriggerRareSharePrompt()) return;
    sharePromptTimerRef.current = window.setTimeout(() => {
      sharePromptTimerRef.current = null;
      if (document.visibilityState !== 'visible') return;
      markSharePromptShown();
      setSharePromptOpen(true);
    }, 3000);
  }, [cancelSharePromptTimer]);
  const [rankingPrefs, setRankingPrefs] = useState<RankingPreferences | null>(null);
  const rankingPrefsLoadedAccountRef = useRef<number | null>(null);
  const [savingRankingConsent, setSavingRankingConsent] = useState(false);

  // Fetch ranking preferences ONCE per login/session (for first-time consent modal & PrivacySettingsCard),
  // instead of re-fetching on every background Sentinel boletim poll.
  useEffect(() => {
    if (!session) {
      rankingPrefsLoadedAccountRef.current = null;
      setRankingPrefs(null);
      return;
    }
    if (rankingPrefsLoadedAccountRef.current === session.account_id) return;
    rankingPrefsLoadedAccountRef.current = session.account_id;
    let cancelled = false;
    fetchRankingPreferences(session.token)
      .then((prefs) => {
        if (!cancelled) setRankingPrefs(prefs);
      })
      .catch(() => {
        if (!cancelled) rankingPrefsLoadedAccountRef.current = null;
      });
    return () => {
      cancelled = true;
    };
  }, [session]);
  const [googleNamePrompt, setGoogleNamePrompt] = useState<{
    currentName: string;
    needsVerification: boolean;
  } | null>(null);

  useEffect(() => {
    if (!session) {
      setGoogleNamePrompt(null);
      return;
    }
    if (hasSeenGoogleNamePrompt(session.account_id)) return;
    let cancelled = false;
    fetchUserProfile(session.token)
      .then((p) => {
        if (cancelled) return;
        if (p.verified_official_name || !p.official_name_needs_verification) {
          markGoogleNamePromptSeen(session.account_id);
          return;
        }
        setGoogleNamePrompt({
          currentName: p.display_name?.trim() || p.first_name,
          needsVerification: true,
        });
      })
      .catch(() => {
        // ignore transient errors; will try again next launch
      });
    return () => {
      cancelled = true;
    };
  }, [session]);
  const [fichas, setFichas] = useState<FichaAvaliacaoEntry[]>(boot.fichas);
  const [atrasos, setAtrasos] = useState<AtrasoRecord[]>(boot.atrasos);
  const [saidas, setSaidas] = useState<SaidaRecord[]>(boot.saidas);
  const [homeInfo, setHomeInfo] = useState<HomeInfo | null>(boot.homeInfo);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [tabChildRefreshing, setTabChildRefreshing] = useState(false);
  const [rankingRefreshSignal, setRankingRefreshSignal] = useState(0);
  const [turmaRefreshSignal, setTurmaRefreshSignal] = useState(0);
  const [pendingRoomChannel, setPendingRoomChannel] = useState<'chat' | 'off_topic' | null>(null);
  const [pendingAnnouncementTab, setPendingAnnouncementTab] = useState<'turma' | 'dev' | null>(null);
  const [highlightDevAnnouncementId, setHighlightDevAnnouncementId] = useState<number | null>(null);
  const [profileRefreshSignal, setProfileRefreshSignal] = useState(0);
  const [refreshCooldownUntil, setRefreshCooldownUntil] = useState<number | null>(null);
  const [isPageVisible, setIsPageVisible] = useState(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  );

  const syncInFlightRef = useRef(false);

  // Reset child tab busy indicator whenever switching tabs so a previous tab never leaves it stuck
  useEffect(() => {
    setTabChildRefreshing(false);
  }, [activeTab]);

  // Check backend health
  useEffect(() => {
    checkServerHealth().then(setServerHealthy);
  }, []);

  // Track page foreground/background visibility (`document.visibilityState`)
  useEffect(() => {
    const onVisChange = () => {
      setIsPageVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  // Single-shot timeout for manual refresh anti-spam cooldown (zero 1s App re-renders)
  useEffect(() => {
    if (refreshCooldownUntil === null) return;
    const delayMs = Math.max(0, refreshCooldownUntil - Date.now());
    const timer = window.setTimeout(() => {
      setRefreshCooldownUntil(null);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [refreshCooldownUntil]);

  useEffect(() => {
    if (!session?.token) return;
    void initializePushNotifications(session.token);
  }, [session?.token]);

  const handleLogout = useCallback(async () => {
    if (session) {
      await unregisterCurrentWebPush(session.token).catch(() => {});
      await logoutNsacSession(session.token);
    }
    // Leaving the app level: backward shared axis Z back to the login screen.
    runScreenTransition('axis-z-backward', () => {
      setSession(null);
      setBoletim(null);
      setAccountProfile(null);
      setRankingPrefs(null);
      setNextPollAt(null);
    });
  }, [session]);

  const synchronizeAllData = useCallback(
    async (forceBackendRefresh = false) => {
      if (!session || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setIsRefreshing(true);

      try {
        const [boletimRes, profileRes] = await Promise.all([
          fetchBoletim(session.token, session.account_id, forceBackendRefresh),
          fetchAccountProfile(session.token).catch(() => null),
        ]);

        setBoletim(boletimRes.data);
        setBoletimEtag(boletimRes.etag);
        setLastStatus(boletimRes.lastStatus);
        setCachedAt(boletimRes.cachedAt);
        setNextPollHintSecs(boletimRes.nextPollHintSecs);
        const pollDelayMs = Math.max(1000, boletimRes.nextPollHintSecs * 1000);
        remainingPollMsRef.current = pollDelayMs;
        setNextPollAt(Date.now() + pollDelayMs);

        // Detect newly posted grades since the student's last seen boletim snapshot
        // and surface the exact same summary/detail popup ("enquanto você estava fora").
        const detectedWhileAway = detectNewGradesAndUpdateSeen(session.account_id, boletimRes.data);
        if (detectedWhileAway.length > 0) {
          window.NsacAndroidPush?.clearAccumulatedGradeNotifications?.();
          const detectedClass = profileRes?.class_code ?? session.class_code ?? undefined;
          setGradeNotifDetail((prev) => {
            if (prev) {
              const merged = mergeGradeHighlights(prev.highlights ?? [], detectedWhileAway);
              return { ...prev, highlights: merged };
            }
            const first = detectedWhileAway[0]!;
            return {
              kind: 'grade_update',
              source: 'while_away',
              title:
                detectedWhileAway.length >= 2
                  ? 'Algumas notas novas saíram enquanto você estava fora'
                  : 'Uma nota nova saiu enquanto você estava fora',
              body: '',
              classCode: detectedClass,
              subjects: detectedWhileAway.map((h) => h.subject),
              bimesters: Array.from(new Set(detectedWhileAway.map((h) => h.bimester))),
              primarySubject: first.subject,
              primaryBimester: first.bimester,
              primaryYear: first.year,
              primaryGrade: first.personal_grade,
              primaryClassAvg: first.class_average,
              highlights: detectedWhileAway,
            };
          });
        }

        if (profileRes) {
          setAccountProfile(profileRes);
          if (profileRes.class_code) {
            applyCourseClassCode(profileRes.class_code);
          }
        }
      } catch (err) {
        if (err instanceof NsacApiClientError && err.status === 401) {
          await handleLogout();
        } else {
          const fallbackDelayMs = Math.max(1000, nextPollHintSecsRef.current * 1000);
          remainingPollMsRef.current = fallbackDelayMs;
          setNextPollAt(Date.now() + fallbackDelayMs);
        }
      } finally {
        setIsRefreshing(false);
        syncInFlightRef.current = false;
      }
    },
    [session, applyCourseClassCode, handleLogout]
  );

  // Route taps on grade, announcement and classroom-chat push notifications to the right screen/modal.
  useEffect(() => {
    trackScreenChange(!session ? 'login' : settingsOpen ? 'settings' : sentinelaOpen ? 'sentinela' : activeTab);
  }, [session, settingsOpen, sentinelaOpen, activeTab]);

  useEffect(() => {
    if (!rankingPrefs) return;
    updateUsageAccountPrefs({
      ranking_opted_in: rankingPrefs.opted_in,
      ranking_hide_name: rankingPrefs.hide_name,
      public_profile: rankingPrefs.public_profile,
      invisible: rankingPrefs.invisible,
      show_avatar: rankingPrefs.show_avatar,
      show_followers_list: rankingPrefs.show_followers_list ?? true,
      show_following_list: rankingPrefs.show_following_list ?? true,
    });
  }, [rankingPrefs]);

  useEffect(() => {
    if (!session) return;
    const handleAppPushOpen = (detail: AppPushEventDetail, isColdLaunch = false) => {
      trackNotificationOpen(detail.kind, isColdLaunch);
      if (detail.kind === 'grade_update') {
        if (detail.highlights?.length) {
          markHighlightsAsSeen(session.account_id, detail.highlights);
        }
        setGradeNotifDetail(detail);
        void synchronizeAllData(false);
      } else if (detail.kind === 'dev_announcement') {
        selectTab('turma');
        setPendingAnnouncementTab('dev');
        setTurmaRefreshSignal((n) => n + 1);
        if (detail.announcementId) {
          setHighlightDevAnnouncementId(detail.announcementId);
        }
      } else if (detail.kind === 'class_announcement' || detail.kind === 'representative_vote') {
        selectTab('turma');
        setPendingAnnouncementTab('turma');
        setTurmaRefreshSignal((n) => n + 1);
        if (detail.announcementId) {
          setHighlightAnnouncementId(detail.announcementId);
        }
      } else if (detail.kind === 'room_chat' || detail.kind === 'room_offtopic') {
        selectTab('turma');
        setPendingRoomChannel(detail.channelKind ?? (detail.kind === 'room_offtopic' ? 'off_topic' : 'chat'));
      }
    };
    const onAppPush = (ev: Event) => {
      const detail = (ev as CustomEvent<AppPushEventDetail>).detail;
      if (!detail) return;
      trackNotificationReceived(detail.kind);
      if (detail.kind === 'grade_update') {
        void synchronizeAllData(false);
      } else if (
        detail.kind === 'class_announcement' ||
        detail.kind === 'dev_announcement' ||
        detail.kind === 'representative_vote' ||
        detail.kind === 'room_chat' ||
        detail.kind === 'room_offtopic'
      ) {
        setTurmaRefreshSignal((n) => n + 1);
      }
    };
    const onAppPushOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<AppPushEventDetail>).detail;
      if (detail) handleAppPushOpen(detail, false);
    };
    window.addEventListener('n2sac:app-push', onAppPush);
    window.addEventListener('n2sac:app-push-open', onAppPushOpen);

    // Drain any cold-start notification tap captured before this effect registered.
    const pending = consumePendingAppPushOpen();
    if (pending) {
      handleAppPushOpen(pending, true);
    } else {
      // User opened the app directly: if unread grade notifications accumulated while away,
      // show them immediately in the exact same "enquanto você estava fora" popup!
      const unreadWhileAway = consumeNativeAccumulatedGrades();
      if (unreadWhileAway) {
        handleAppPushOpen(unreadWhileAway, true);
      }
    }

    return () => {
      window.removeEventListener('n2sac:app-push', onAppPush);
      window.removeEventListener('n2sac:app-push-open', onAppPushOpen);
    };
  }, [session, selectTab, synchronizeAllData]);

  // Initial Stale-While-Revalidate check on login or startup
  useEffect(() => {
    if (!session) return;
    // Hydrate from local cache in 0ms first
    const cachedBoletim = loadCachedResource<AllYearsResponse>('boletim', session.account_id);
    if (cachedBoletim) {
      seedSeenGradesIfMissing(session.account_id, cachedBoletim.data);
      setBoletim(cachedBoletim.data);
      setBoletimEtag(cachedBoletim.etag);
      setLastStatus(cachedBoletim.lastStatus);
      setCachedAt(cachedBoletim.cachedAt);
      setNextPollHintSecs(cachedBoletim.nextPollHintSecs);
      const pollDelayMs = Math.max(1000, cachedBoletim.nextPollHintSecs * 1000);
      remainingPollMsRef.current = pollDelayMs;
      setNextPollAt(Date.now() + pollDelayMs);
    }
    if (session.class_code) {
      applyCourseClassCode(session.class_code);
    }
    synchronizeAllData(false);
  }, [session, synchronizeAllData, applyCourseClassCode]);

  // Smart Sentinel single-shot scheduler (zero 1s App re-renders; pauses when tab is backgrounded)
  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    prevVisibleRef.current = isPageVisible;

    if (!session) return;

    if (!isPageVisible) {
      if (nextPollAt !== null) {
        remainingPollMsRef.current = Math.max(1000, nextPollAt - Date.now());
      }
      return;
    }

    if (!wasVisible) {
      // Returning from background: surface any unread accumulated grades immediately
      // and check ETag/304 for newly posted grades while the user was away.
      const unreadWhileAway = consumeNativeAccumulatedGrades();
      if (unreadWhileAway) {
        if (unreadWhileAway.highlights?.length) {
          markHighlightsAsSeen(session.account_id, unreadWhileAway.highlights);
        }
        setGradeNotifDetail((prev) =>
          prev
            ? { ...prev, highlights: mergeGradeHighlights(prev.highlights ?? [], unreadWhileAway.highlights ?? []) }
            : unreadWhileAway
        );
      }
      void synchronizeAllData(false);
      const resumedTarget = Date.now() + Math.max(1000, remainingPollMsRef.current);
      setNextPollAt(resumedTarget);
      return;
    }

    if (nextPollAt === null) return;
    const delayMs = Math.max(1000, nextPollAt - Date.now());
    const timer = window.setTimeout(() => {
      const nextMs = Math.max(1000, nextPollHintSecs * 1000);
      remainingPollMsRef.current = nextMs;
      setNextPollAt(Date.now() + nextMs);
      void synchronizeAllData(false);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [session, isPageVisible, nextPollAt, nextPollHintSecs, synchronizeAllData]);

  const refreshActiveTabData = useCallback(
    async (forceBackendRefresh = false) => {
      if (!session) return;

      // 1. Turma tab: reload class announcements, chat previews & representatives
      if (activeTab === 'turma') {
        setTurmaRefreshSignal((n) => n + 1);
        return;
      }

      // 2. Ranking tab: reload the leaderboard & active peer comparison (also syncs `my_preferences`)
      if (activeTab === 'ranking') {
        setRankingRefreshSignal((n) => n + 1);
        return;
      }

      // 2. Fichas & Frequência tab: reload Fichas, Atrasos, Saídas, and Portal NSAC (HomeInfo)
      if (activeTab === 'frequencia') {
        if (syncInFlightRef.current) return;
        syncInFlightRef.current = true;
        setIsRefreshing(true);
        try {
          await Promise.allSettled([
            fetchFichaList(session.token, session.account_id, forceBackendRefresh).then((r) =>
              setFichas(r.data)
            ),
            fetchAtrasos(session.token, session.account_id, forceBackendRefresh).then((r) =>
              setAtrasos(r.data)
            ),
            fetchSaidas(session.token, session.account_id, forceBackendRefresh).then((r) =>
              setSaidas(r.data)
            ),
            fetchHomeInfo(session.token, session.account_id, forceBackendRefresh).then((r) =>
              setHomeInfo(r.data)
            ),
          ]);
        } finally {
          setIsRefreshing(false);
          syncInFlightRef.current = false;
        }
        return;
      }

      // 3. Perfil tab: reload user profile, social hub (friends/requests/search), privacy prefs, and account info
      if (activeTab === 'profile') {
        setProfileRefreshSignal((n) => n + 1);
        window.dispatchEvent(new CustomEvent('n2sac:social-refresh'));
        setIsRefreshing(true);
        try {
          const [profileRes, prefsRes] = await Promise.all([
            fetchAccountProfile(session.token).catch(() => null),
            fetchRankingPreferences(session.token).catch(() => null),
          ]);
          if (profileRes) {
            setAccountProfile(profileRes);
            if (profileRes.class_code) {
              applyCourseClassCode(profileRes.class_code);
            }
          }
          if (prefsRes) {
            setRankingPrefs(prefsRes);
          }
        } finally {
          setIsRefreshing(false);
        }
        return;
      }

      // 4. Alertas & Conta (sentinela), Boletim, Configurações (settings), or any fallback tab:
      // reload grades/boletim + account status (same as default synchronizeAllData).
      await synchronizeAllData(forceBackendRefresh);
    },
    [session, activeTab, applyCourseClassCode, synchronizeAllData]
  );

  const frequenciaHydratedAccountRef = useRef<number | null>(null);

  // Lazy-load auxiliary NSAC routes (fichas, atrasos, saídas, home) ONLY when the user
  // actually navigates to the Frequência tab, from backend cache/ETag (refresh=false).
  useEffect(() => {
    if (!session || activeTab !== 'frequencia') return;
    if (frequenciaHydratedAccountRef.current === session.account_id) return;
    frequenciaHydratedAccountRef.current = session.account_id;
    void refreshActiveTabData(false);
  }, [session, activeTab, refreshActiveTabData]);

  // Gentle idle offline warmup (1x per session, refresh=false + ETag/304, zero NSAC scraping):
  // populates Frequência & Home in IndexedDB so all core tabs work immediately if signal drops.
  useEffect(() => {
    if (!session || !isOnline) return;
    if (offlineWarmupAccountRef.current === session.account_id) return;
    const timer = window.setTimeout(() => {
      offlineWarmupAccountRef.current = session.account_id;
      void Promise.allSettled([
        fetchHomeInfo(session.token, session.account_id, false).then((r) => setHomeInfo(r.data)),
        fetchAtrasos(session.token, session.account_id, false).then((r) => setAtrasos(r.data)),
        fetchSaidas(session.token, session.account_id, false).then((r) => setSaidas(r.data)),
        fetchFichaList(session.token, session.account_id, false).then((r) => setFichas(r.data)),
      ]);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [session, isOnline]);

  // Auto-revalidate active data seamlessly when recovering from offline -> online.
  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (!wasOnline && isOnline && session) {
      void refreshActiveTabData(false);
    }
  }, [isOnline, session, refreshActiveTabData]);

  const handleManualRefresh = useCallback(
    (forceBackendRefresh = false) => {
      trackFeatureUsage(forceBackendRefresh ? 'manual_refresh_force' : 'manual_refresh');
      if (forceBackendRefresh) {
        if (refreshCooldownUntil !== null) {
          // Inside 60s NSAC scrape cooldown: still refresh from server cache without hitting NSAC.
          void refreshActiveTabData(false);
          return;
        }
        setRefreshCooldownUntil(Date.now() + MANUAL_REFRESH_COOLDOWN_SECS * 1000);
        // Live NSAC sync scoped strictly to the active tab:
        // - Frequência tab: refreshes only fichas/atrasos/saidas/home
        // - Boletim tab (or Sentinela button): refreshes only boletim (updating Sentinel heuristic)
        if (!settingsOpen && !sentinelaOpen && activeTab === 'frequencia') {
          void refreshActiveTabData(true);
        } else {
          void synchronizeAllData(true);
        }
        return;
      }
      void refreshActiveTabData(false);
    },
    [refreshCooldownUntil, synchronizeAllData, refreshActiveTabData, settingsOpen, sentinelaOpen, activeTab]
  );

  if (!session) {
    return (
      <Suspense
        fallback={
          <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <MorphingLoadingState label="Carregando..." />
          </div>
        }
      >
        <LoginScreen
          onLoginSuccess={(newSession) => {
            const entry = canRunScreenTransition() ? 'vt' : 'css';
            runScreenTransition('axis-z-forward', () => {
              setPageEntry(entry);
              setSession(newSession);
            });
          }}
          serverHealthy={serverHealthy}
        />
      </Suspense>
    );
  }

  const effectiveClassCode =
    accountProfile?.class_code ??
    session.class_code ??
    boletim?.data?.[boletim.data.length - 1]?.title ??
    null;

  return (
    <ProfileViewerProvider token={session.token} accountId={session.account_id}>
      <ExpressiveNavigationShell
        activeTab={settingsOpen ? 'settings' : sentinelaOpen ? 'sentinela' : activeTab}
        onSelectTab={selectTab}
        classCode={effectiveClassCode}
        nsacEmail={session.nsac_email}
        refreshCooldownUntil={refreshCooldownUntil}
        isRefreshing={isRefreshing || tabChildRefreshing}
        lastHttpStatus={lastStatus}
        onManualRefresh={() =>
          handleManualRefresh(
            !settingsOpen && !sentinelaOpen && (activeTab === 'boletim' || activeTab === 'frequencia')
          )
        }
        onOpenFeedback={() => setFeedbackHub({ open: true, kind: null })}
        onLogout={handleLogout}
      >
        {!isOnline && (
          <div
            role="status"
            aria-live="polite"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 12,
              padding: '9px 14px',
              borderRadius: isMaterialYou ? 18 : 10,
              backgroundColor: tokens.gradeWarningContainer,
              color: tokens.onGradeWarningContainer,
              border: `1px solid ${tokens.outlineVariant}`,
              fontSize: '0.78rem',
              fontWeight: 600,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <WifiOff size={15} style={{ flexShrink: 0 }} />
              <span>
                Modo offline • Exibindo dados salvos ({formatOfflineAge(cachedAt)})
              </span>
            </span>
          </div>
        )}
        <FreezeThemeContext frozen={(settingsOpen && !settingsExiting) || (sentinelaOpen && !sentinelaExiting)}>
        <QuickSurveyBanner token={session.token} />
        <div
          ref={tabSurfaceRef}
          className={
            isLowEndDevice || pageEntry === 'vt' || pageEntry === 'swipe-next' || pageEntry === 'swipe-prev'
              ? 'nsac-page-vt'
              : undefined
          }
          style={{ minHeight: 'calc(100dvh - 140px)' }}
        >
          <Suspense fallback={<MorphingLoadingState label="Carregando tela..." />}>
            {activeTab === 'boletim' && (
              <BoletimScreen boletim={boletim} loading={isRefreshing && !boletim} token={session.token} />
            )}
            {activeTab === 'turma' && (
              <TurmaScreen
                token={session.token}
                refreshSignal={turmaRefreshSignal}
                initialOpenChannel={pendingRoomChannel}
                onConsumedInitialChannel={() => setPendingRoomChannel(null)}
                initialAnnouncementChannel={pendingAnnouncementTab}
                onConsumedInitialAnnouncementChannel={() => setPendingAnnouncementTab(null)}
                highlightAnnouncementId={highlightAnnouncementId}
                onConsumedHighlightAnnouncement={() => setHighlightAnnouncementId(null)}
                highlightDevAnnouncementId={highlightDevAnnouncementId}
                onConsumedHighlightDevAnnouncement={() => setHighlightDevAnnouncementId(null)}
                onRefreshingChange={setTabChildRefreshing}
              />
            )}
            {activeTab === 'ranking' && (
              <RankingScreen
                token={session.token}
                accountId={session.account_id}
                classCode={effectiveClassCode}
                preferences={rankingPrefs}
                onPreferencesUpdated={setRankingPrefs}
                refreshSignal={rankingRefreshSignal}
                onRefreshingChange={setTabChildRefreshing}
              />
            )}
            {activeTab === 'frequencia' && (
              <FrequenciaScreen
                token={session.token}
                accountId={session.account_id}
                fichas={fichas}
                atrasos={atrasos}
                saidas={saidas}
                homeInfo={homeInfo}
              />
            )}
            {activeTab === 'sentinela' && (
              <SentinelaScreen
                token={session.token}
                accountProfile={accountProfile}
                onProfileUpdated={setAccountProfile}
                etag={boletimEtag}
                lastStatus={lastStatus}
                cachedAt={cachedAt}
                nextPollHintSecs={nextPollHintSecs}
                nextPollAt={nextPollAt}
                isPageVisible={isPageVisible}
                refreshCooldownUntil={refreshCooldownUntil}
                isRefreshing={isRefreshing}
                onManualRefresh={handleManualRefresh}
                onOpenSettings={() => openSettingsAt('discord')}
              />
            )}
            {activeTab === 'profile' && (
              <ProfileScreen
                token={session.token}
                accountId={session.account_id}
                accountProfile={accountProfile}
                detectedClassCode={effectiveClassCode}
                onLogout={handleLogout}
                refreshSignal={profileRefreshSignal}
                onRefreshingChange={setTabChildRefreshing}
                rankingPreferences={rankingPrefs}
                onRankingPreferencesUpdated={setRankingPrefs}
              />
            )}
          </Suspense>
        </div>
        </FreezeThemeContext>
        {sentinelaOpen && (
          <PushedPage
            title="Alertas & Sentinela"
            showTitle={false}
            zIndex={60}
            beforeClose={() => {
              setSentinelaExiting(true);
              return true;
            }}
            onClose={() => {
              setSentinelaOpen(false);
              setSentinelaExiting(false);
            }}
            closeRef={sentinelaCloseRef}
          >
            <Suspense fallback={<MorphingLoadingState label="Carregando alertas..." />}>
              <SentinelaScreen
                token={session.token}
                accountProfile={accountProfile}
                onProfileUpdated={setAccountProfile}
                etag={boletimEtag}
                lastStatus={lastStatus}
                cachedAt={cachedAt}
                nextPollHintSecs={nextPollHintSecs}
                nextPollAt={nextPollAt}
                isPageVisible={isPageVisible}
                refreshCooldownUntil={refreshCooldownUntil}
                isRefreshing={isRefreshing}
                onManualRefresh={handleManualRefresh}
                onOpenSettings={() => openSettingsAt('discord')}
              />
            </Suspense>
          </PushedPage>
        )}
        {settingsOpen && (
          <PushedPage
            title="Configurações"
            showTitle={false}
            zIndex={70}
            beforeClose={() => {
              setSettingsExiting(true);
              return true;
            }}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsExiting(false);
            }}
            closeRef={settingsCloseRef}
          >
            <Suspense fallback={<MorphingLoadingState label="Carregando configurações..." />}>
              <AdaptiveStudioScreen
                detectedClassCode={effectiveClassCode}
                token={session.token}
                accountId={session.account_id}
                onMonetStudioOpenChange={(open) => {
                  setMonetStudioOpen(open);
                  if (!open) setMonetStudioExiting(false);
                }}
                onMonetStudioExitingChange={setMonetStudioExiting}
              />
            </Suspense>
            <FreezeThemeContext frozen={monetStudioOpen && !monetStudioExiting}>
              <div style={{ contentVisibility: monetStudioOpen && !monetStudioExiting ? 'hidden' : undefined }}>
                {settingsBelowFoldReady ? (
                  <Suspense fallback={<div style={{ minHeight: 420 }} />}>
                    <NotificationSettingsSection
                      token={session.token}
                      accountProfile={accountProfile}
                      onProfileUpdated={setAccountProfile}
                    />
                    <FeedbackSettingsSection
                      token={session.token}
                      accountProfile={accountProfile}
                      detectedClassCode={effectiveClassCode}
                    />
                  </Suspense>
                ) : (
                  <div style={{ minHeight: 840 }} aria-hidden="true" />
                )}
              </div>
            </FreezeThemeContext>
          </PushedPage>
        )}
        {gradeNotifDetail && (
          <Suspense fallback={null}>
            <GradeNotificationModal
              detail={gradeNotifDetail}
              boletim={boletim}
              refreshing={isRefreshing}
              onOpenBoletim={() => selectTab('boletim')}
              onClose={handleCloseGradeNotification}
            />
          </Suspense>
        )}
        <ShareAppPromptModal
          open={sharePromptOpen}
          onClose={() => setSharePromptOpen(false)}
        />
        {feedbackHub.open && (
          <Suspense fallback={null}>
            <FeedbackQuickHubModal
              open={feedbackHub.open}
              directKind={feedbackHub.kind}
              initialArea={
                (settingsOpen
                  ? 'configuracoes'
                  : sentinelaOpen
                    ? 'sentinela'
                    : activeTab === 'boletim'
                      ? 'boletim'
                      : activeTab === 'ranking'
                        ? 'ranking'
                        : activeTab === 'frequencia'
                          ? 'frequencia'
                          : activeTab === 'profile'
                            ? 'social'
                            : 'geral') as FeedbackArea
              }
              token={session.token}
              accountProfile={accountProfile}
              detectedClassCode={effectiveClassCode}
              onClose={() => setFeedbackHub({ open: false, kind: null })}
              onOpenSettingsHistory={() => openSettingsAt('feedback')}
            />
          </Suspense>
        )}
        <GoogleNamePromptModal
          open={Boolean(
            googleNamePrompt &&
              !gradeNotifDetail &&
              !sharePromptOpen &&
              !(rankingPrefs && !rankingPrefs.has_decided)
          )}
          currentName={googleNamePrompt?.currentName ?? ''}
          nsacEmail={session.nsac_email}
          needsVerification={Boolean(googleNamePrompt?.needsVerification)}
          onGoToProfile={() => {
            markGoogleNamePromptSeen(session.account_id);
            setGoogleNamePrompt(null);
            selectTab('profile');
          }}
          onDismiss={() => {
            markGoogleNamePromptSeen(session.account_id);
            setGoogleNamePrompt(null);
          }}
        />
        <PushOnboardingModal
          canPresent={Boolean(
            !gradeNotifDetail &&
              !sharePromptOpen &&
              !googleNamePrompt &&
              !(rankingPrefs && !rankingPrefs.has_decided)
          )}
          accountId={session.account_id}
          token={session.token}
          accountProfile={accountProfile}
          onProfileUpdated={setAccountProfile}
        />
        <RankingConsentModal
          open={Boolean(rankingPrefs && !rankingPrefs.has_decided)}
          saving={savingRankingConsent}
          onDecide={async (optedIn, hideName) => {
            setSavingRankingConsent(true);
            try {
              const updated = await updateRankingPreferences(session.token, {
                opted_in: optedIn,
                hide_name: hideName,
              });
              setRankingPrefs(updated);
            } finally {
              setSavingRankingConsent(false);
            }
          }}
        />
      </ExpressiveNavigationShell>
      <ThemeTrialBar token={session.token} />
    </ProfileViewerProvider>
  );
};

export default App;

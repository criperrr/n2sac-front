import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  Ban,
  BookmarkPlus,
  Check,
  ChevronRight,
  Clock,
  Crown,
  Eye,
  Handshake,
  Lock,
  MessageCircle,
  Palette,
  Swords,
  Trophy,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
  X,
  Flag,
} from 'lucide-react';
import { consumePendingSocialPushOpen, type SocialPushEventDetail } from '../../notifications/pushService';
import {
  trackFeatureUsage,
  trackNotificationOpen,
  trackNotificationReceived,
} from '../../telemetry/usageTelemetry';
import {
  acceptFollowRequest,
  blockStudent,
  declineFollowRequest,
  fetchProfileFollowers,
  fetchProfileFollowing,
  fetchPublicProfile,
  fetchPublicProfilesBatch,
  followStudent,
  loadCachedUserProfile,
  NsacApiClientError,
  prewarmProfileImage,
  recordProfileThemeCopy,
  unblockStudent,
  unfollowStudent,
} from '../../api/nsacClient';
import type {
  ProfileThemePayload,
  PublicProfile,
  RelationshipStatus,
  SocialUserSummary,
} from '../../api/types';
import { MONET_SCHEME_OPTIONS, type MonetSchemeStyle } from '../../theme/materialYou';
import { computePresetPreviewsBatchOffThread } from '../../theme/monetWorkerClient';
import { addOrBumpSavedMonetPreset, loadSavedMonetPresets } from '../../theme/savedPresets';
import {
  prefetchScopedProfileTokens,
  prefetchScopedProfileTokensBatch,
  resolveProfileTheme,
  ScopedProfileTheme,
  useScopedProfileTokens,
} from '../../theme/ScopedProfileTheme';
import { useM3Theme, withInstantThemeSwap } from '../../theme/ThemeContext';
import {
  ExpressiveModal,
  MetricTile,
  ModalIconButton,
  type ModalCloseOptions,
  type ModalMorphRect,
} from '../expressive/ExpressiveModal';
import { getThemeTrialDockTargetRect, spawnCircularThemeFillWave } from '../ThemeTrialBar';
import { EnhancedMorphButton, RevealNumber } from '../expressive/ExpressivePrimitives';
import { MorphingShapeIndicator } from '../expressive/ShapeMorph';
import { ShimmerVeil } from '../expressive/ShimmerVeil';
import { ChatScreen, type ChatPeerTarget } from '../social/chat/ChatScreen';
import {
  FriendshipCelebrationModal,
  type FriendshipCelebrationTarget,
} from '../social/FriendshipCelebration';
import { ProfileAvatar, useProfileImage } from './ProfileAvatar';
import { GoogleVerifiedTag } from './BrandIcons';
import { ProfileConnectionsStrip } from './ProfileConnectionsStrip';
import { ReportSheet } from './ReportSheet';

/** What the opener already knows, shown instantly while the full profile loads. */
export interface ProfilePreview {
  accountId: number;
  label: string;
  avatarUrl?: string | null;
  classCode?: string | null;
  rank?: number | null;
  average?: number | null;
  /** Offers "Comparar" in the profile and runs it (after the sheet closes). */
  onCompare?: () => void;
  /** Optional pre-known adaptive theme (e.g. returning from Live Trial) so frame 0 has zero color flash. */
  initialTheme?: ProfileThemePayload | null;
}

interface ProfileViewerValue {
  token: string | null;
  socialRevision: number;
  bumpSocialRevision: () => void;
  openProfile: (
    preview: ProfilePreview,
    originEl?: HTMLElement | null,
    originRect?: ModalMorphRect | null
  ) => void;
  openChat: (peer: ChatPeerTarget) => void;
  celebrateFriendship: (friend: FriendshipCelebrationTarget) => void;
  showNotice: (text: string) => void;
}

const ProfileViewerContext = createContext<ProfileViewerValue>({
  token: null,
  socialRevision: 0,
  bumpSocialRevision: () => {},
  openProfile: () => {},
  openChat: () => {},
  celebrateFriendship: () => {},
  showNotice: () => {},
});

export const useProfileViewer = (): ProfileViewerValue => useContext(ProfileViewerContext);

/**
 * App-wide profile, chat and friendship celebration provider: any `ProfileAvatar`, search row, or
 * social list can open a classmate's profile, launch a friend chat, or trigger the M3 friendship
 * celebration.
 */
export const ProfileViewerProvider: React.FC<{
  token: string | null;
  accountId?: number | null;
  children: React.ReactNode;
}> = ({ token, accountId = null, children }) => {
  const [open, setOpen] = useState<{
    preview: ProfilePreview;
    origin: HTMLElement | null;
    originRect: ModalMorphRect | null;
  } | null>(null);
  const [chatPeer, setChatPeer] = useState<ChatPeerTarget | null>(null);
  const [celebration, setCelebration] = useState<FriendshipCelebrationTarget | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [socialRevision, setSocialRevision] = useState(0);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const bumpSocialRevision = useCallback(() => setSocialRevision((n) => n + 1), []);
  const showNotice = useCallback((text: string) => setToast({ id: Date.now(), text }), []);
  const openProfile = useCallback(
    (
      preview: ProfilePreview,
      originEl: HTMLElement | null = null,
      originRect: ModalMorphRect | null = null
    ) => {
      trackFeatureUsage('profile_viewer_open');
      setOpen({ preview, origin: originEl, originRect });
    },
    []
  );
  const openChat = useCallback((peer: ChatPeerTarget) => {
    trackFeatureUsage('direct_chat_open');
    setChatPeer(peer);
  }, []);
  const celebrateFriendship = useCallback((friend: FriendshipCelebrationTarget) => {
    setCelebration(friend);
  }, []);

  // React to live social push notifications (new message, new follower, friendship) and notification taps.
  useEffect(() => {
    if (!token) return;
    const onPush = (ev: Event) => {
      const detail = (ev as CustomEvent<SocialPushEventDetail>).detail;
      if (!detail) return;
      trackNotificationReceived(`social_${detail.kind}`);
      bumpSocialRevision();
      const sameChatOpen = detail.kind === 'chat_message' && detail.actorId !== null && chatPeer?.accountId === detail.actorId;
      if (!sameChatOpen) {
        const msg = detail.body ? `${detail.title}: ${detail.body}` : detail.title;
        showNotice(msg);
      }
    };
    const handleSocialPushOpen = (detail: SocialPushEventDetail, isColdLaunch = false) => {
      if (!detail || !detail.actorId) return;
      trackNotificationOpen(`social_${detail.kind}`, isColdLaunch);
      bumpSocialRevision();
      if (detail.kind === 'chat_message') {
        openChat({
          accountId: detail.actorId,
          label: detail.actorLabel,
          avatarUrl: null,
          classCode: '',
        });
      } else {
        openProfile({
          accountId: detail.actorId,
          label: detail.actorLabel,
        });
      }
    };
    const onPushOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<SocialPushEventDetail>).detail;
      if (detail) handleSocialPushOpen(detail, false);
    };
    const pendingSocial = consumePendingSocialPushOpen();
    if (pendingSocial) {
      handleSocialPushOpen(pendingSocial, true);
    }
    const onManualSocialRefresh = () => {
      bumpSocialRevision();
    };
    window.addEventListener('n2sac:social-push', onPush);
    window.addEventListener('n2sac:social-push-open', onPushOpen);
    window.addEventListener('n2sac:social-refresh', onManualSocialRefresh);
    return () => {
      window.removeEventListener('n2sac:social-push', onPush);
      window.removeEventListener('n2sac:social-push-open', onPushOpen);
      window.removeEventListener('n2sac:social-refresh', onManualSocialRefresh);
    };
  }, [token, chatPeer?.accountId, bumpSocialRevision, showNotice, openChat, openProfile]);

  const value = useMemo(
    () => ({
      token,
      socialRevision,
      bumpSocialRevision,
      openProfile,
      openChat,
      celebrateFriendship,
      showNotice,
    }),
    [token, socialRevision, bumpSocialRevision, openProfile, openChat, celebrateFriendship, showNotice]
  );

  const cachedMe = accountId ? loadCachedUserProfile(accountId) : null;
  const meLabel = cachedMe?.display_name || cachedMe?.first_name || 'Você';
  const meAvatarUrl = cachedMe?.avatar_data_url ?? null;

  return (
    <ProfileViewerContext.Provider value={value}>
      {children}
      {open && token && (
        <ProfileModalHost
          token={token}
          open={open}
          onClose={() => setOpen(null)}
          onPrivate={() => showNotice('Perfil privado')}
        />
      )}
      {chatPeer && token && (
        <ChatScreen
          token={token}
          peer={chatPeer}
          onClose={() => {
            setChatPeer(null);
            bumpSocialRevision();
          }}
          onDeleted={bumpSocialRevision}
        />
      )}
      {celebration && (
        <FriendshipCelebrationModal
          meLabel={meLabel}
          meAvatarUrl={meAvatarUrl}
          friend={celebration}
          onClose={() => setCelebration(null)}
          onMessage={(friend) => setChatPeer(friend)}
        />
      )}
      {toast && <Snackbar key={toast.id} text={toast.text} />}
    </ProfileViewerContext.Provider>
  );
};

/** M3 snackbar (inverse surface pill) at the bottom of the screen. */
const Snackbar: React.FC<{ text: string }> = ({ text }) => {
  const { tokens } = useM3Theme();
  return (
    <div
      role="status"
      className="n2sac-snackbar"
      style={{
        position: 'fixed',
        left: '50%',
        bottom: 'calc(96px + env(safe-area-inset-bottom, 0px))',
        zIndex: 10150,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        padding: '12px 18px',
        borderRadius: 999,
        backgroundColor: tokens.onSurface,
        color: tokens.background,
        fontSize: '0.86rem',
        fontWeight: 600,
        boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
      }}
    >
      <Lock size={15} />
      {text}
    </div>
  );
};

const BANNER_HEIGHT = 132;
const publicProfileCache = new Map<number, PublicProfile>();

/**
 * Warms `publicProfileCache` and `scopedTokenLru` (off-thread via `monetWorker`)
 * for a list of visible ranking classmates so tapping any profile opens in 0ms.
 */
export async function prewarmPublicProfiles(
  token: string,
  accountIds: number[],
  isDark: boolean,
  isAmoled: boolean
): Promise<void> {
  const pending = accountIds.filter((id) => Number.isFinite(id) && id > 0 && !publicProfileCache.has(id));
  if (pending.length === 0) return;

  const profiles = await fetchPublicProfilesBatch(token, pending);
  const themes: Array<ProfileThemePayload | null> = [];
  for (const p of profiles) {
    publicProfileCache.set(p.account_id, p);
    themes.push(resolveProfileTheme(p.profile_theme, p.accent_hex));
    prewarmProfileImage(token, p.avatar_url);
    prewarmProfileImage(token, p.banner_url);
  }
  if (themes.length > 0) {
    await prefetchScopedProfileTokensBatch(themes, isDark, isAmoled);
  }
}

function getInitialScopedTheme(preview: ProfilePreview): ProfileThemePayload | null {
  const cached = publicProfileCache.get(preview.accountId);
  if (cached) {
    const resolved = resolveProfileTheme(cached.profile_theme, cached.accent_hex);
    if (resolved) return resolved;
  }
  return preview.initialTheme ?? null;
}

const ProfileModalHost: React.FC<{
  token: string;
  open: { preview: ProfilePreview; origin: HTMLElement | null; originRect: ModalMorphRect | null };
  onClose: () => void;
  onPrivate: () => void;
}> = ({ token, open, onClose, onPrivate }) => {
  const [scopedThemeState, setScopedThemeState] = useState<{
    accountId: number;
    theme: ProfileThemePayload | null;
  }>(() => ({
    accountId: open.preview.accountId,
    theme: getInitialScopedTheme(open.preview),
  }));
  const [surfaceSettled, setSurfaceSettled] = useState(false);

  // Synchronously resolve from cache whenever `accountId` switches (Profile A -> Follower B)
  // so frame 0 has zero color flash and zero mid-open CSS transition burst.
  const scopedTheme =
    scopedThemeState.accountId === open.preview.accountId
      ? scopedThemeState.theme
      : getInitialScopedTheme(open.preview);

  const { tokens: modalTokens, isScoped, cssVars } = useScopedProfileTokens(scopedTheme);

  useEffect(() => {
    setScopedThemeState({
      accountId: open.preview.accountId,
      theme: getInitialScopedTheme(open.preview),
    });
  }, [open.preview.accountId, open.preview.initialTheme]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSurfaceSettled(true), 260);
    return () => window.clearTimeout(timer);
  }, []);

  const handleResolvedThemeChange = useCallback(
    (theme: ProfileThemePayload | null) => {
      setScopedThemeState({ accountId: open.preview.accountId, theme });
    },
    [open.preview.accountId]
  );

  const surfaceStyle = useMemo<React.CSSProperties>(() => {
    const base: React.CSSProperties = surfaceSettled ? {} : { transition: 'none' };
    if (!isScoped) return base;
    return {
      ...cssVars,
      ...base,
      backgroundColor: modalTokens.surfaceContainerLow,
      borderColor: modalTokens.outlineVariant,
      color: modalTokens.onSurface,
    };
  }, [isScoped, cssVars, modalTokens, surfaceSettled]);

  return (
    <ExpressiveModal
      ariaLabel={`Perfil de ${open.preview.label}`}
      onClose={onClose}
      originEl={open.origin}
      originRect={open.originRect}
      maxWidth={460}
      // Above the full-screen chat, which opens profiles from its header.
      zIndex={10120}
      surfaceStyle={surfaceStyle}
    >
      {(close) => {
        const closeAnd = (after?: () => void, options?: ModalCloseOptions) =>
          close(() => {
            onClose();
            after?.();
          }, options);
        return (
          <ScopedProfileTheme theme={scopedTheme}>
            <ProfileSheet
              token={token}
              preview={open.preview}
              close={closeAnd}
              onPrivate={() => closeAnd(onPrivate)}
              onResolvedThemeChange={handleResolvedThemeChange}
            />
          </ScopedProfileTheme>
        );
      }}
    </ExpressiveModal>
  );
};

function getStyleLabel(style: ProfileThemePayload['palette_style']): string {
  if (style === 'editorial') return 'Editorial';
  return MONET_SCHEME_OPTIONS.find((opt) => opt.id === style)?.label ?? 'Fidelidade';
}

const ProfileSheet: React.FC<{
  token: string;
  preview: ProfilePreview;
  close: (next?: () => void, options?: ModalCloseOptions) => void;
  onPrivate: () => void;
  onResolvedThemeChange?: (theme: ProfileThemePayload | null) => void;
}> = ({ token, preview, close, onPrivate, onResolvedThemeChange }) => {
  const {
    tokens,
    isMaterialYou,
    effectiveIsDark,
    effectiveIsAmoled,
    effectiveSeedHex,
    effectiveStyle,
    activeTrial,
    startThemeTrial,
    markThemeTrialOrbArrived,
    dismissThemeTrial,
    updateSettings,
  } = useM3Theme();
  const { openProfile, openChat, celebrateFriendship, bumpSocialRevision, showNotice } = useProfileViewer();
  const [profile, setProfile] = useState<PublicProfile | null>(
    () => publicProfileCache.get(preview.accountId) ?? null
  );
  const [profileAccountId, setProfileAccountId] = useState<number>(preview.accountId);
  const [state, setState] = useState<'loading' | 'ready' | 'private' | 'error'>(() =>
    publicProfileCache.has(preview.accountId) ? 'ready' : 'loading'
  );
  // Defer ShimmerVeil until after the modal opening animation settles so cached/fast opens
  // spawn zero shimmer haze/sweep/brake animations on frame 0.
  const [openSettled, setOpenSettled] = useState(false);
  const [socialBusy, setSocialBusy] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [themeSaved, setThemeSaved] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [followListTab, setFollowListTab] = useState<'followers' | 'following' | null>(null);
  const [returningFromFollowList, setReturningFromFollowList] = useState(false);
  const [followListUsers, setFollowListUsers] = useState<SocialUserSummary[]>([]);
  const [followListLoading, setFollowListLoading] = useState(false);
  const [followListError, setFollowListError] = useState<string | null>(null);

  const onResolvedThemeChangeRef = useRef(onResolvedThemeChange);
  onResolvedThemeChangeRef.current = onResolvedThemeChange;

  const polarityRef = useRef({ isDark: effectiveIsDark, isAmoled: effectiveIsAmoled });
  polarityRef.current = { isDark: effectiveIsDark, isAmoled: effectiveIsAmoled };

  const revealedAverageAccountRef = useRef<number | null>(null);
  const trialMorphingRef = useRef(false);
  const bannerImgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setOpenSettled(true), 240);
    return () => window.clearTimeout(timer);
  }, []);

  // Derive synchronously for the active `preview.accountId` so switching Profile A -> Follower B
  // never leaks Profile A's banner, bio, tags, or relationship state for even 1 render frame.
  const cachedForCurrent = publicProfileCache.get(preview.accountId) ?? null;
  const activeProfile =
    profile && profile.account_id === preview.accountId ? profile : cachedForCurrent;
  const activeState: 'loading' | 'ready' | 'private' | 'error' =
    profileAccountId === preview.accountId
      ? state
      : cachedForCurrent
        ? 'ready'
        : 'loading';

  const openFollowList = async (kind: 'followers' | 'following') => {
    revealedAverageAccountRef.current = preview.accountId;
    setReturningFromFollowList(false);
    setFollowListTab(kind);
    setFollowListLoading(true);
    setFollowListError(null);
    setFollowListUsers([]);
    try {
      const list =
        kind === 'followers'
          ? await fetchProfileFollowers(token, preview.accountId)
          : await fetchProfileFollowing(token, preview.accountId);
      setFollowListUsers(list);
    } catch (err) {
      setFollowListError(
        err instanceof NsacApiClientError ? err.message : 'Não foi possível carregar a lista.'
      );
    } finally {
      setFollowListLoading(false);
    }
  };

  const loadProfile = useCallback(async () => {
    setProfileAccountId(preview.accountId);
    setState('loading');
    try {
      const p = await fetchPublicProfile(token, preview.accountId);
      const resolved = resolveProfileTheme(p.profile_theme, p.accent_hex);
      if (resolved) {
        await prefetchScopedProfileTokens(
          resolved,
          polarityRef.current.isDark,
          polarityRef.current.isAmoled
        );
      }
      onResolvedThemeChangeRef.current?.(resolved);
      publicProfileCache.set(preview.accountId, p);
      setProfile(p);
      setProfileAccountId(preview.accountId);
      setState('ready');
    } catch (err: unknown) {
      onResolvedThemeChangeRef.current?.(null);
      setProfileAccountId(preview.accountId);
      setState(err instanceof NsacApiClientError && err.status === 404 ? 'private' : 'error');
    }
  }, [token, preview.accountId]);

  useEffect(() => {
    let cancelled = false;
    const cached = publicProfileCache.get(preview.accountId) ?? null;
    trialMorphingRef.current = false;
    setProfile(cached);
    setProfileAccountId(preview.accountId);
    setBannerLoaded(null);
    setConfirmBlock(false);
    setReportOpen(false);
    setReturningFromFollowList(false);
    if (cached) {
      setState('ready');
      onResolvedThemeChangeRef.current?.(
        resolveProfileTheme(cached.profile_theme, cached.accent_hex) ?? preview.initialTheme ?? null
      );
    } else {
      setState('loading');
      onResolvedThemeChangeRef.current?.(preview.initialTheme ?? null);
    }
    setThemeSaved(false);
    setFollowListTab(null);
    setFollowListUsers([]);
    setFollowListError(null);
    fetchPublicProfile(token, preview.accountId)
      .then(async (p) => {
        const resolved = resolveProfileTheme(p.profile_theme, p.accent_hex);
        if (resolved) {
          await prefetchScopedProfileTokens(
            resolved,
            polarityRef.current.isDark,
            polarityRef.current.isAmoled
          );
        }
        if (cancelled) return;
        publicProfileCache.set(preview.accountId, p);
        onResolvedThemeChangeRef.current?.(resolved);
        setProfile(p);
        setProfileAccountId(preview.accountId);
        setState('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        onResolvedThemeChangeRef.current?.(null);
        setProfileAccountId(preview.accountId);
        setState(err instanceof NsacApiClientError && err.status === 404 ? 'private' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [token, preview.accountId]);

  const onPrivateRef = useRef(onPrivate);
  onPrivateRef.current = onPrivate;
  useEffect(() => {
    if (activeState === 'private') onPrivateRef.current();
  }, [activeState]);

  const banner = useProfileImage(activeProfile?.banner_url ?? null);
  const [bannerLoaded, setBannerLoaded] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (banner && bannerImgRef.current?.complete && bannerImgRef.current.naturalWidth > 0) {
      setBannerLoaded(banner);
    }
  }, [banner]);
  const bannerPending =
    activeState === 'loading' ||
    (Boolean(activeProfile?.banner_url) &&
      (banner === undefined || (banner !== null && bannerLoaded !== banner)));
  const label = activeProfile?.display_label ?? preview.label;
  const avatar = activeProfile?.avatar_url ?? preview.avatarUrl ?? null;
  const classCode = activeProfile?.class_code ?? preview.classCode ?? null;
  const isMe = activeProfile?.is_me ?? false;
  const rel: RelationshipStatus | null = activeProfile?.relationship ?? null;

  const applyRelationship = (nextRel: RelationshipStatus, followersDelta = 0) => {
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            relationship: nextRel,
            followers_count: Math.max(0, (prev.followers_count ?? 0) + followersDelta),
          }
        : prev
    );
    bumpSocialRevision();
  };

  const handleFollowAction = async () => {
    if (!rel || socialBusy) return;
    setSocialBusy(true);
    try {
      if (rel.outgoing === 'accepted' || rel.outgoing === 'pending') {
        const wasAccepted = rel.outgoing === 'accepted';
        const updated = await unfollowStudent(token, preview.accountId);
        applyRelationship(updated, wasAccepted ? -1 : 0);
        showNotice(wasAccepted ? 'Você deixou de seguir' : 'Solicitação cancelada');
      } else {
        const res = await followStudent(token, preview.accountId);
        applyRelationship(res.relationship, res.status === 'accepted' ? 1 : 0);
        if (res.became_friends) {
          celebrateFriendship({
            accountId: res.peer_account_id,
            label: res.peer_label,
            avatarUrl: res.peer_avatar_url,
            classCode: res.peer_class_code,
          });
        } else if (res.status === 'pending') {
          showNotice('Solicitação enviada — aguardando aprovação');
        } else {
          showNotice(`Você está seguindo ${label.split(' ')[0]}`);
        }
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Não foi possível concluir a ação');
    } finally {
      setSocialBusy(false);
    }
  };

  const handleAcceptIncoming = async () => {
    if (socialBusy) return;
    setSocialBusy(true);
    try {
      const res = await acceptFollowRequest(token, preview.accountId);
      applyRelationship(res.relationship);
      if (res.became_friends) {
        celebrateFriendship({
          accountId: res.peer_account_id,
          label: res.peer_label,
          avatarUrl: res.peer_avatar_url,
          classCode: res.peer_class_code,
        });
      } else {
        showNotice('Pedido aceito');
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Não foi possível aceitar agora');
    } finally {
      setSocialBusy(false);
    }
  };

  const handleDeclineIncoming = async () => {
    if (socialBusy) return;
    setSocialBusy(true);
    try {
      const updated = await declineFollowRequest(token, preview.accountId);
      applyRelationship(updated);
      showNotice('Pedido recusado');
    } catch {
      showNotice('Não foi possível recusar agora');
    } finally {
      setSocialBusy(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!rel || socialBusy) return;
    if (!rel.blocked_by_me && !confirmBlock) {
      setConfirmBlock(true);
      return;
    }
    setSocialBusy(true);
    try {
      if (rel.blocked_by_me) {
        await unblockStudent(token, preview.accountId);
        setConfirmBlock(false);
        bumpSocialRevision();
        showNotice('Aluno desbloqueado');
        await loadProfile();
      } else {
        await blockStudent(token, preview.accountId);
        setConfirmBlock(false);
        bumpSocialRevision();
        close(() => showNotice(`${label.split(' ')[0]} foi bloqueado`));
      }
    } catch {
      showNotice('Não foi possível atualizar o bloqueio');
    } finally {
      setSocialBusy(false);
    }
  };

  const effectiveProfileTheme = useMemo(
    () => resolveProfileTheme(activeProfile?.profile_theme, activeProfile?.accent_hex),
    [activeProfile?.profile_theme, activeProfile?.accent_hex]
  );
  const firstName = useMemo(() => label.trim().split(/\s+/)[0] || label, [label]);

  const alreadySavedInDesigns = useMemo(() => {
    if (!effectiveProfileTheme) return false;
    const monetStyle: MonetSchemeStyle =
      effectiveProfileTheme.palette_style === 'editorial'
        ? 'fidelity'
        : effectiveProfileTheme.palette_style;
    const normalizedSeed = effectiveProfileTheme.seed_hex.toUpperCase();
    return loadSavedMonetPresets().some(
      (p) =>
        p.seedHex.toUpperCase() === normalizedSeed &&
        p.paletteStyle === monetStyle &&
        p.contrastLevel === effectiveProfileTheme.contrast_level &&
        p.monetChromaScale === effectiveProfileTheme.chroma_scale &&
        p.monetHueShift === effectiveProfileTheme.hue_shift &&
        p.monetToneShift === effectiveProfileTheme.tone_shift &&
        p.monetHarmonizeGrades === effectiveProfileTheme.harmonize_grades
    );
  }, [effectiveProfileTheme, themeSaved]);

  const trialBtnWrapRef = useRef<HTMLDivElement>(null);
  const applyBtnWrapRef = useRef<HTMLDivElement>(null);

  const handleTrialTheme = () => {
    if (!effectiveProfileTheme || trialMorphingRef.current) return;
    trialMorphingRef.current = true;
    const rect = trialBtnWrapRef.current?.getBoundingClientRect();
    const originPoint =
      rect && (rect.width > 0 || rect.height > 0)
        ? { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }
        : undefined;
    const morphTarget = getThemeTrialDockTargetRect(tokens.primaryContainer);
    const precomputedTokens =
      effectiveSeedHex === effectiveProfileTheme.seed_hex &&
      effectiveStyle === effectiveProfileTheme.palette_style
        ? tokens
        : undefined;
    let morphFinished = false;

    // Parallel choreography:
    // 1) Switch the underlying app theme synchronously via `withInstantThemeSwap` (0 CSS
    //    transitions, reusing precomputed scoped tokens when available).
    // 2) Simultaneously morph this Profile modal into the docked 56x56 orb; when it arrives,
    //    reveal the orb + drop its icon top-to-bottom.
    void startThemeTrial(preview.accountId, label, effectiveProfileTheme, originPoint, {
      avatarUrl: avatar,
      classCode,
      rank: preview.rank ?? null,
      average: preview.average ?? null,
      onCompare: preview.onCompare,
      tokens: precomputedTokens,
      skipCircularTransition: true,
      awaitOrbArrival: true,
    }).then(() => {
      if (morphFinished) markThemeTrialOrbArrived();
    });

    close(
      () => {
        morphFinished = true;
        markThemeTrialOrbArrived();
      },
      { morphToRect: morphTarget }
    );
  };

  const handleApplySavedTheme = (originEl?: HTMLElement | null) => {
    if (!effectiveProfileTheme) return;
    const isEditorial = effectiveProfileTheme.palette_style === 'editorial';
    const monetStyle: MonetSchemeStyle =
      effectiveProfileTheme.palette_style === 'editorial'
        ? 'fidelity'
        : effectiveProfileTheme.palette_style;
    const normalizedSeed = effectiveProfileTheme.seed_hex.toUpperCase();
    const matchedPreset = loadSavedMonetPresets().find(
      (p) =>
        p.seedHex.toUpperCase() === normalizedSeed &&
        p.paletteStyle === monetStyle &&
        p.contrastLevel === effectiveProfileTheme.contrast_level &&
        p.monetChromaScale === effectiveProfileTheme.chroma_scale &&
        p.monetHueShift === effectiveProfileTheme.hue_shift &&
        p.monetToneShift === effectiveProfileTheme.tone_shift &&
        p.monetHarmonizeGrades === effectiveProfileTheme.harmonize_grades
    );
    spawnCircularThemeFillWave(originEl ?? null, tokens.primary, tokens.primaryContainer);
    close(() => {
      withInstantThemeSwap(() => {
        if (activeTrial) {
          dismissThemeTrial();
        }
        updateSettings({
          designSystem: isEditorial ? 'default' : 'material-you',
          ...(matchedPreset ? { presetId: matchedPreset.id } : {}),
          seedHex: effectiveProfileTheme.seed_hex,
          useSystemDynamicColor: false,
          autoCourseSeed: false,
          paletteStyle: effectiveProfileTheme.palette_style,
          contrastLevel: effectiveProfileTheme.contrast_level,
          monetChromaScale: effectiveProfileTheme.chroma_scale,
          monetHueShift: effectiveProfileTheme.hue_shift,
          monetToneShift: effectiveProfileTheme.tone_shift,
          monetHarmonizeGrades: effectiveProfileTheme.harmonize_grades,
        });
      });
      showNotice('Tema aplicado!');
    });
  };

  const handleSaveTheme = async () => {
    if (!effectiveProfileTheme || savingTheme) return;
    setSavingTheme(true);
    try {
      const monetStyle: MonetSchemeStyle =
        effectiveProfileTheme.palette_style === 'editorial'
          ? 'fidelity'
          : effectiveProfileTheme.palette_style;
      const batchInput = [
        {
          id: 'copied',
          seedHex: effectiveProfileTheme.seed_hex,
          paletteStyle: monetStyle,
          contrastLevel: effectiveProfileTheme.contrast_level,
          monetChromaScale: effectiveProfileTheme.chroma_scale,
          monetHueShift: effectiveProfileTheme.hue_shift,
          monetToneShift: effectiveProfileTheme.tone_shift,
          monetHarmonizeGrades: effectiveProfileTheme.harmonize_grades,
        },
      ];
      const [lightMap, darkMap] = await Promise.all([
        computePresetPreviewsBatchOffThread(batchInput, false),
        computePresetPreviewsBatchOffThread(batchInput, true),
      ]);
      addOrBumpSavedMonetPreset({
        name: (effectiveProfileTheme.name?.trim() || `Tema de ${firstName}`).slice(0, 32),
        seedHex: effectiveProfileTheme.seed_hex,
        paletteStyle: monetStyle,
        contrastLevel: effectiveProfileTheme.contrast_level,
        monetChromaScale: effectiveProfileTheme.chroma_scale,
        monetHueShift: effectiveProfileTheme.hue_shift,
        monetToneShift: effectiveProfileTheme.tone_shift,
        monetHarmonizeGrades: effectiveProfileTheme.harmonize_grades,
        previewLight: lightMap.copied,
        previewDark: darkMap.copied,
      });
      setThemeSaved(true);
      showNotice('Tema salvo em Meus designs!');
      void recordProfileThemeCopy(token, preview.accountId)
        .then((res) => {
          if (res.theme_copies_count > 0) {
            setProfile((prev) =>
              prev ? { ...prev, theme_copies_count: res.theme_copies_count } : prev
            );
          }
        })
        .catch(() => {});
    } catch {
      showNotice('Não foi possível salvar o tema agora');
    } finally {
      setSavingTheme(false);
    }
  };

  const canViewFollowers = activeProfile ? (activeProfile.can_view_followers ?? true) : false;
  const canViewFollowing = activeProfile ? (activeProfile.can_view_following ?? true) : false;

  if (followListTab !== null) {
    return (
      <div key={`fl-${followListTab}`} className="m3-page-axis-x-forward" style={{ margin: '-4px -4px 0' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            paddingBottom: 12,
            marginBottom: 12,
            borderBottom: `1px solid ${tokens.outlineVariant}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <ModalIconButton
              label="Voltar ao perfil"
              onClick={() => {
                setReturningFromFollowList(true);
                setFollowListTab(null);
              }}
            >
              <ArrowLeft size={17} />
            </ModalIconButton>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: '1rem', color: tokens.onSurface }}>
                {followListTab === 'followers' ? 'Seguidores' : 'Seguindo'}
              </div>
              <div
                style={{
                  fontSize: '0.75rem',
                  color: tokens.onSurfaceVariant,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {label}
              </div>
            </div>
          </div>
          <ModalIconButton label="Fechar" onClick={() => close()}>
            <X size={17} />
          </ModalIconButton>
        </div>

        {followListLoading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 28 }}>
            <MorphingShapeIndicator size={28} label="Carregando lista" />
          </div>
        ) : followListError ? (
          <div
            style={{
              padding: 16,
              borderRadius: 14,
              backgroundColor: tokens.errorContainer,
              color: tokens.onErrorContainer,
              fontSize: '0.84rem',
              fontWeight: 600,
              textAlign: 'center',
            }}
          >
            {followListError}
          </div>
        ) : followListUsers.length === 0 ? (
          <div
            style={{
              padding: 24,
              borderRadius: 16,
              backgroundColor: tokens.surfaceContainer,
              color: tokens.onSurfaceVariant,
              fontSize: '0.84rem',
              textAlign: 'center',
            }}
          >
            {followListTab === 'followers'
              ? 'Nenhum seguidor visível ainda.'
              : 'Não segue ninguém visível ainda.'}
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              maxHeight: '58dvh',
              overflowY: 'auto',
              paddingRight: 2,
            }}
          >
            {followListUsers.map((u, idx) => (
              <button
                key={u.account_id}
                type="button"
                className="dev-list-item-in dev-pill-press"
                disabled={!u.has_public_profile}
                onClick={() => {
                  if (!u.has_public_profile) return;
                  openProfile({
                    accountId: u.account_id,
                    label: u.display_label,
                    avatarUrl: u.avatar_url,
                    classCode: u.class_code,
                  });
                }}
                style={{
                  animationDelay: `${Math.min(idx * 20, 180)}ms`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '9px 11px',
                  borderRadius: isMaterialYou ? 16 : 12,
                  border: `1px solid ${tokens.outlineVariant}`,
                  backgroundColor: tokens.surfaceContainerHigh,
                  color: tokens.onSurface,
                  cursor: u.has_public_profile ? 'pointer' : 'default',
                  textAlign: 'left',
                  width: '100%',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <ProfileAvatar name={u.display_label} image={u.avatar_url} size={38} />
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: '0.88rem',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {u.display_label}
                    </div>
                    <div style={{ fontSize: '0.73rem', color: tokens.onSurfaceVariant }}>
                      {u.class_code}
                      {u.is_friend
                        ? ' • Amigos'
                        : u.outgoing === 'accepted'
                          ? ' • Seguindo'
                          : u.outgoing === 'pending'
                            ? ' • Solicitado'
                            : ''}
                    </div>
                  </div>
                </div>
                {u.has_public_profile && <ChevronRight size={16} color={tokens.onSurfaceVariant} />}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      key={returningFromFollowList ? `profile-back-${preview.accountId}` : `profile-${preview.accountId}`}
      className={returningFromFollowList ? 'm3-page-axis-x-backward' : undefined}
      style={{ margin: '-4px -4px 0' }}
    >
      {/* Banner with the avatar overlapping its bottom edge */}
      <div
        style={{
          position: 'relative',
          height: BANNER_HEIGHT,
          flexShrink: 0,
          borderRadius: isMaterialYou ? 24 : 12,
          background: `linear-gradient(135deg, ${tokens.primaryContainer}, ${tokens.tertiaryContainer})`,
          border: effectiveProfileTheme ? `1px solid ${tokens.outlineVariant}` : undefined,
        }}
      >
        {/* Clipped layer: image + loading veil (the avatar below overflows the banner on purpose). */}
        <div style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', overflow: 'hidden' }}>
          {banner && (
            <img
              ref={bannerImgRef}
              src={banner}
              alt=""
              draggable={false}
              onLoad={() => setBannerLoaded(banner)}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                opacity: bannerLoaded === banner ? 1 : 0,
                transition: bannerLoaded === banner ? 'opacity 220ms cubic-bezier(0.2, 0, 0, 1)' : 'none',
              }}
            />
          )}
          <ShimmerVeil active={openSettled && bannerPending} />
        </div>
        <div style={{ position: 'absolute', top: 10, right: 10, zIndex: 2, display: 'flex', gap: 6 }}>
          {!isMe && activeState === 'ready' && (
            <ModalIconButton label="Denunciar perfil" onClick={() => setReportOpen(true)}>
              <Flag size={16} />
            </ModalIconButton>
          )}
          {reportOpen && (
            <ReportSheet
              token={token}
              accountId={preview.accountId}
              label={label}
              onClose={() => setReportOpen(false)}
              onDone={(message) => {
                setReportOpen(false);
                showNotice(message);
              }}
            />
          )}
          {!isMe && activeState === 'ready' && rel && (
            <ModalIconButton
              label={rel.blocked_by_me ? 'Desbloquear aluno' : confirmBlock ? 'Confirmar bloqueio' : 'Bloquear aluno'}
              onClick={() => void handleToggleBlock()}
            >
              <Ban size={16} color={confirmBlock || rel.blocked_by_me ? tokens.error : undefined} />
            </ModalIconButton>
          )}
          <ModalIconButton label="Fechar" onClick={() => close()}>
            <X size={17} />
          </ModalIconButton>
        </div>
        <div
          style={{
            position: 'absolute',
            left: 20,
            bottom: -40,
            zIndex: 2,
            padding: 4,
            borderRadius: isMaterialYou ? '50%' : 28,
            backgroundColor: tokens.surfaceContainerLow,
          }}
        >
          <ProfileAvatar name={label} image={avatar} size={84} rank={preview.rank ?? null} />
        </div>
      </div>

      <div style={{ padding: '50px 4px 4px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, letterSpacing: '-0.01em' }}>{label}</h2>
          {classCode && (
            <span
              style={{
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: '0.72rem',
                fontWeight: 700,
                backgroundColor: effectiveProfileTheme
                  ? tokens.primaryContainer
                  : tokens.surfaceContainerHighest,
                color: effectiveProfileTheme
                  ? tokens.onPrimaryContainer
                  : tokens.onSurfaceVariant,
                border: effectiveProfileTheme ? `1px solid ${tokens.outlineVariant}` : undefined,
              }}
            >
              {classCode}
            </span>
          )}
          {isMe && (
            <span
              style={{
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: '0.72rem',
                fontWeight: 700,
                backgroundColor: tokens.primaryContainer,
                color: tokens.onPrimaryContainer,
              }}
            >
              Você
            </span>
          )}
          {!isMe && rel?.is_friend && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '2px 9px',
                borderRadius: 999,
                fontSize: '0.72rem',
                fontWeight: 800,
                backgroundColor: tokens.gradeSuccessContainer,
                color: tokens.onGradeSuccessContainer,
              }}
            >
              <Handshake size={12} />
              Amigos
            </span>
          )}
          {activeProfile?.official_name_verified && (
            <GoogleVerifiedTag officialName={activeProfile.official_name} />
          )}
          {(activeProfile?.tags ?? []).map((tg) => (
            <span
              key={tg.slug}
              title={tg.description}
              style={{
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: '0.7rem',
                fontWeight: 800,
                backgroundColor: `${tg.color_hex}22`,
                color: tg.color_hex,
                border: `1px solid ${tg.color_hex}55`,
              }}
            >
              {tg.label}
            </span>
          ))}
        </div>

        {activeState === 'ready' && activeProfile?.official_name && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              marginTop: 4,
              fontSize: '0.82rem',
              fontWeight: 600,
              color: tokens.onSurfaceVariant,
            }}
          >
            <UserRound size={13} style={{ flexShrink: 0, opacity: 0.85 }} />
            <span>{activeProfile.official_name}</span>
          </div>
        )}

        {activeState === 'ready' && activeProfile && (
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            <button
              type="button"
              disabled={!canViewFollowers}
              className={canViewFollowers ? 'dev-pill-press' : undefined}
              onClick={() => canViewFollowers && void openFollowList('followers')}
              title={canViewFollowers ? 'Ver lista de seguidores' : 'Lista oculta pelo usuário'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 12px',
                borderRadius: isMaterialYou ? 999 : 10,
                backgroundColor: tokens.surfaceContainerHigh,
                border: `1px solid ${tokens.outlineVariant}`,
                fontSize: '0.8rem',
                color: tokens.onSurfaceVariant,
                cursor: canViewFollowers ? 'pointer' : 'default',
              }}
            >
              <Users size={13} color={tokens.primary} />
              <strong style={{ color: tokens.onSurface, fontWeight: 800 }}>
                {activeProfile.followers_count ?? 0}
              </strong>
              {(activeProfile.followers_count ?? 0) === 1 ? 'seguidor' : 'seguidores'}
              {canViewFollowers ? (
                <ChevronRight size={13} style={{ opacity: 0.7 }} />
              ) : (
                <Lock size={11} style={{ opacity: 0.6 }} />
              )}
            </button>
            <button
              type="button"
              disabled={!canViewFollowing}
              className={canViewFollowing ? 'dev-pill-press' : undefined}
              onClick={() => canViewFollowing && void openFollowList('following')}
              title={canViewFollowing ? 'Ver quem esta pessoa segue' : 'Lista oculta pelo usuário'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 12px',
                borderRadius: isMaterialYou ? 999 : 10,
                backgroundColor: tokens.surfaceContainerHigh,
                border: `1px solid ${tokens.outlineVariant}`,
                fontSize: '0.8rem',
                color: tokens.onSurfaceVariant,
                cursor: canViewFollowing ? 'pointer' : 'default',
              }}
            >
              <UserCheck size={13} color={tokens.tertiary} />
              <strong style={{ color: tokens.onSurface, fontWeight: 800 }}>
                {activeProfile.following_count ?? 0}
              </strong>
              seguindo
              {canViewFollowing ? (
                <ChevronRight size={13} style={{ opacity: 0.7 }} />
              ) : (
                <Lock size={11} style={{ opacity: 0.6 }} />
              )}
            </button>
          </div>
        )}

        {confirmBlock && (
          <div
            style={{
              marginTop: 12,
              padding: '10px 12px',
              borderRadius: isMaterialYou ? 16 : 10,
              backgroundColor: tokens.errorContainer,
              color: tokens.onErrorContainer,
              fontSize: '0.78rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <span>Toque no ícone de bloqueio no topo para confirmar (desfaz amizade e impede mensagens).</span>
            <button
              type="button"
              onClick={() => setConfirmBlock(false)}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'inherit',
                fontWeight: 800,
                cursor: 'pointer',
                fontSize: '0.76rem',
                flexShrink: 0,
              }}
            >
              Cancelar
            </button>
          </div>
        )}

        {/* Incoming pending follow request banner */}
        {!isMe && activeState === 'ready' && rel?.incoming === 'pending' && (
          <div
            style={{
              marginTop: 12,
              padding: '10px 12px',
              borderRadius: isMaterialYou ? 18 : 10,
              backgroundColor: tokens.secondaryContainer,
              color: tokens.onSecondaryContainer,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: '0.8rem', fontWeight: 700 }}>Pediu para seguir você</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <EnhancedMorphButton
                size="sm"
                variant="filled"
                disabled={socialBusy}
                icon={<Check size={13} />}
                onClick={() => void handleAcceptIncoming()}
              >
                Aceitar
              </EnhancedMorphButton>
              <EnhancedMorphButton
                size="sm"
                variant="outlined"
                disabled={socialBusy}
                icon={<X size={13} />}
                onClick={() => void handleDeclineIncoming()}
              >
                Recusar
              </EnhancedMorphButton>
            </div>
          </div>
        )}

        {/* Bio skeleton: same footprint as the bio, so the sheet keeps its size while loading. */}
        {activeState === 'loading' && (
          <div style={{ marginTop: 12, display: 'grid', gap: 8 }} aria-label="Carregando perfil">
            {[92, 64].map((w) => (
              <div
                key={w}
                style={{
                  position: 'relative',
                  height: 12,
                  width: `${w}%`,
                  borderRadius: 999,
                  backgroundColor: tokens.surfaceContainerHighest,
                  overflow: 'hidden',
                }}
              >
                <ShimmerVeil active={openSettled} compact radius={999} />
              </div>
            ))}
          </div>
        )}

        {activeState === 'ready' && (
          <p style={{ margin: '10px 0 0', fontSize: '0.9rem', lineHeight: 1.5, color: activeProfile?.bio ? tokens.onSurface : tokens.onSurfaceVariant }}>
            {activeProfile?.bio ?? 'Sem bio ainda.'}
          </p>
        )}

        {activeState === 'ready' && activeProfile?.connections && activeProfile.connections.length > 0 && (
          <ProfileConnectionsStrip connections={activeProfile.connections} />
        )}

        {/* Viewed colleague's adaptive theme card (hidden when allow_theme_copy === false, while modal stays themed) */}
        {!isMe && activeState === 'ready' && effectiveProfileTheme && activeProfile?.allow_theme_copy !== false && (
          <div
            style={{
              marginTop: 14,
              padding: '12px 14px',
              borderRadius: isMaterialYou ? 20 : 12,
              backgroundColor: tokens.surfaceContainerHigh,
              border: `1px solid ${tokens.outlineVariant}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <div
                  aria-hidden="true"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '5px 7px',
                    borderRadius: 999,
                    backgroundColor: tokens.surfaceContainerLow,
                    border: `1px solid ${tokens.outlineVariant}`,
                    flexShrink: 0,
                  }}
                >
                  {[tokens.primary, tokens.secondary, tokens.tertiary].map((swatch, idx) => (
                    <span
                      key={idx}
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 999,
                        backgroundColor: swatch,
                        display: 'inline-block',
                      }}
                    />
                  ))}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: '0.84rem',
                      fontWeight: 800,
                      color: tokens.onSurface,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Tema de {firstName}
                  </div>
                  <div
                    style={{
                      fontSize: '0.73rem',
                      color: tokens.onSurfaceVariant,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {effectiveProfileTheme.name?.trim() || 'Tema personalizado'} •{' '}
                    {getStyleLabel(effectiveProfileTheme.palette_style)}
                    {(activeProfile?.theme_copies_count ?? 0) > 0 && (
                      <>
                        {' '}• {activeProfile!.theme_copies_count}{' '}
                        {activeProfile!.theme_copies_count === 1 ? 'colega usa' : 'colegas usam'}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div ref={trialBtnWrapRef}>
                <EnhancedMorphButton
                  size="sm"
                  fullWidth
                  variant="tonal"
                  icon={<Eye size={14} />}
                  onClick={handleTrialTheme}
                >
                  Testar tema
                </EnhancedMorphButton>
              </div>
              <div ref={applyBtnWrapRef}>
                <EnhancedMorphButton
                  size="sm"
                  fullWidth
                  variant="filled"
                  disabled={savingTheme}
                  icon={
                    savingTheme ? (
                      <MorphingShapeIndicator size={14} label="Salvando tema" />
                    ) : alreadySavedInDesigns ? (
                      <Palette size={14} />
                    ) : (
                      <BookmarkPlus size={14} />
                    )
                  }
                  onClick={() =>
                    alreadySavedInDesigns
                      ? handleApplySavedTheme(applyBtnWrapRef.current)
                      : void handleSaveTheme()
                  }
                >
                  {alreadySavedInDesigns ? 'Aplicar' : 'Salvar tema'}
                </EnhancedMorphButton>
              </div>
            </div>
          </div>
        )}

        {activeState === 'error' && (
          <div
            style={{
              marginTop: 14,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '12px 14px',
              borderRadius: isMaterialYou ? 18 : 10,
              backgroundColor: tokens.surfaceContainer,
              color: tokens.onSurfaceVariant,
              fontSize: '0.84rem',
            }}
          >
            <UserRound size={17} />
            Não foi possível carregar o perfil agora.
          </div>
        )}

        {(preview.rank != null || preview.average != null) && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginTop: 16 }}>
            {preview.rank != null && (
              <MetricTile
                label={<><Trophy size={13} /><span>Posição</span></>}
                value={
                  preview.rank === 1 ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      1º <Crown size={20} strokeWidth={2.4} />
                    </span>
                  ) : (
                    `${preview.rank}º`
                  )
                }
                caption="no ranking atual"
                background={preview.rank === 1 ? tokens.gradeWarningContainer : tokens.surfaceContainerHigh}
                color={preview.rank === 1 ? tokens.onGradeWarningContainer : tokens.onSurface}
              />
            )}
            {preview.average != null && (
              <MetricTile
                label="Média"
                value={
                  returningFromFollowList || revealedAverageAccountRef.current === preview.accountId ? (
                    <span data-no-size-morph style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {preview.average.toFixed(2)}
                    </span>
                  ) : (
                    <RevealNumber
                      value={preview.average}
                      decimals={2}
                      delayMs={240}
                      onReveal={() => {
                        revealedAverageAccountRef.current = preview.accountId;
                      }}
                    />
                  )
                }
                caption="no período filtrado"
                background={tokens.primaryContainer}
                color={tokens.onPrimaryContainer}
              />
            )}
          </div>
        )}

        {/* Primary social actions */}
        {!isMe && activeState === 'ready' && rel && !rel.blocked_by_me && !rel.blocked_me && (
          <div style={{ display: 'grid', gridTemplateColumns: rel.is_friend ? '1fr 1fr' : '1fr', gap: 8, marginTop: 16 }}>
            <EnhancedMorphButton
              fullWidth
              variant={rel.outgoing === 'none' ? 'filled' : 'tonal'}
              disabled={socialBusy}
              icon={
                socialBusy ? (
                  <MorphingShapeIndicator size={15} label="Atualizando" />
                ) : rel.outgoing === 'accepted' ? (
                  <UserCheck size={15} />
                ) : rel.outgoing === 'pending' ? (
                  <Clock size={15} />
                ) : (
                  <UserPlus size={15} />
                )
              }
              onClick={() => void handleFollowAction()}
            >
              {rel.outgoing === 'accepted'
                ? 'Seguindo'
                : rel.outgoing === 'pending'
                  ? 'Solicitado'
                  : rel.incoming === 'accepted'
                    ? 'Seguir de volta'
                    : 'Seguir'}
            </EnhancedMorphButton>

            {rel.is_friend && (
              <EnhancedMorphButton
                fullWidth
                variant="filled"
                icon={<MessageCircle size={15} />}
                onClick={() =>
                  close(() =>
                    openChat({
                      accountId: preview.accountId,
                      label,
                      avatarUrl: avatar,
                      classCode: classCode ?? 'CTI',
                    })
                  )
                }
              >
                Mensagem
              </EnhancedMorphButton>
            )}
          </div>
        )}

        {preview.onCompare && !isMe && (
          <div style={{ marginTop: 10 }}>
            <EnhancedMorphButton
              fullWidth
              variant="outlined"
              icon={<Swords size={15} />}
              onClick={() => close(preview.onCompare)}
            >
              Comparar comigo
            </EnhancedMorphButton>
          </div>
        )}
      </div>
    </div>
  );
};

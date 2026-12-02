import { describeMessageText } from './chat/giphy';
import React, { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Check,
  ChevronDown,
  Clock,
  Handshake,
  MessageCircle,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  acceptFollowRequest,
  declineFollowRequest,
  fetchSocialOverview,
  followStudent,
  unblockStudent,
  unfollowStudent,
} from '../../api/nsacClient';
import type { ConversationSummary, SocialOverview, SocialUserSummary } from '../../api/types';
import { useM3Theme } from '../../theme/ThemeContext';
import {
  EnhancedConnectedButtonGroup,
  EnhancedMorphButton,
  ExpressiveSegmentedCard,
} from '../expressive/ExpressivePrimitives';
import { MorphingShapeIndicator } from '../expressive/ShapeMorph';
import { ProfileAvatar } from '../profile/ProfileAvatar';
import { useProfileViewer } from '../profile/ProfileViewer';

type SocialTab = 'conversations' | 'friends' | 'requests' | 'followers' | 'following' | 'blocked';

const COLLAPSED_LIMIT = 3;
const INITIAL_TAIL_VISIBLE = 12;
const TAIL_BATCH_SIZE = 16;

const isLowEndDevice = (): boolean =>
  typeof document !== 'undefined' && document.documentElement.classList.contains('n2sac-low-end');

/**
 * Lazy-mounted collapsible tail: mounts `tail` rows ONLY when expanded, slices large lists
 * across rAF frames so expanding 100+ items never causes a LongTask, and unmounts after collapse.
 */
function CollapsibleTail<T>({
  open,
  items,
  renderItem,
}: {
  open: boolean;
  items: T[];
  renderItem: (item: T) => React.ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  const [animOpen, setAnimOpen] = useState(open);
  const [visibleCount, setVisibleCount] = useState(INITIAL_TAIL_VISIBLE);

  useEffect(() => {
    if (open) {
      setMounted(true);
      setVisibleCount(INITIAL_TAIL_VISIBLE);
      if (isLowEndDevice()) {
        setAnimOpen(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setAnimOpen(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setAnimOpen(false);
    if (isLowEndDevice()) {
      setMounted(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !mounted || visibleCount >= items.length) return;
    const raf = requestAnimationFrame(() => {
      startTransition(() => {
        setVisibleCount((n) => Math.min(items.length, n + TAIL_BATCH_SIZE));
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [open, mounted, visibleCount, items.length]);

  if (!mounted) return null;

  return (
    <div
      data-no-size-morph
      className={`nsac-collapse${animOpen ? ' is-open' : ''}`}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && !open) {
          setMounted(false);
        }
      }}
    >
      <div className="nsac-collapse-inner">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8 }}>
          {items.slice(0, visibleCount).map(renderItem)}
        </div>
      </div>
    </div>
  );
}

const SocialUserRow = React.memo<{
  user: SocialUserSummary;
  actions: React.ReactNode;
  subtitleExtra?: React.ReactNode;
  isMaterialYou: boolean;
  surfaceContainer: string;
  outlineVariant: string;
  onSurfaceVariant: string;
  onOpenProfile: (u: SocialUserSummary) => void;
}>(
  ({
    user: u,
    actions,
    subtitleExtra,
    isMaterialYou,
    surfaceContainer,
    outlineVariant,
    onSurfaceVariant,
    onOpenProfile,
  }) => {
    const canOpen = Boolean(u.has_public_profile || u.is_friend);
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '10px 12px',
          borderRadius: isMaterialYou ? 18 : 12,
          backgroundColor: surfaceContainer,
          border: `1px solid ${outlineVariant}`,
          contentVisibility: 'auto',
          containIntrinsicSize: 'auto 62px',
        }}
      >
        <div
          onClick={canOpen ? () => onOpenProfile(u) : undefined}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            minWidth: 0,
            flex: 1,
            cursor: canOpen ? 'pointer' : 'default',
          }}
        >
          <ProfileAvatar
            name={u.display_label}
            image={u.avatar_url}
            size={40}
            profile={{
              accountId: u.account_id,
              label: u.display_label,
              avatarUrl: u.avatar_url,
              classCode: u.class_code,
              canOpen,
            }}
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontWeight: 700,
                fontSize: '0.9rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {u.display_label}
            </div>
            <div
              style={{
                fontSize: '0.73rem',
                color: onSurfaceVariant,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {subtitleExtra ?? (
                <>
                  {u.class_code}
                  {u.is_friend ? ' • Amigos' : ''}
                </>
              )}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>{actions}</div>
      </div>
    );
  }
);

const SocialConversationRow = React.memo<{
  conversation: ConversationSummary;
  isMaterialYou: boolean;
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  surfaceContainer: string;
  surfaceContainerHighest: string;
  outlineVariant: string;
  onSurface: string;
  onSurfaceVariant: string;
  onOpenChat: (c: ConversationSummary) => void;
}>(
  ({
    conversation: c,
    isMaterialYou,
    primary,
    onPrimary,
    primaryContainer,
    surfaceContainer,
    surfaceContainerHighest,
    outlineVariant,
    onSurface,
    onSurfaceVariant,
    onOpenChat,
  }) => (
    <button
      type="button"
      onClick={() => onOpenChat(c)}
      style={{
        width: '100%',
        textAlign: 'left',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        padding: '10px 12px',
        borderRadius: isMaterialYou ? 18 : 12,
        backgroundColor: c.unread_count > 0 ? primaryContainer + '33' : surfaceContainer,
        border: `1px solid ${c.unread_count > 0 ? primary : outlineVariant}`,
        color: onSurface,
        cursor: 'pointer',
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 64px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
        <ProfileAvatar name={c.peer.display_label} image={c.peer.avatar_url} size={42} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                fontWeight: 700,
                fontSize: '0.9rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {c.peer.display_label}
            </span>
            {!c.is_friend && (
              <span
                style={{
                  fontSize: '0.66rem',
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: 999,
                  backgroundColor: surfaceContainerHighest,
                  color: onSurfaceVariant,
                }}
              >
                Somente leitura
              </span>
            )}
          </div>
          <div
            style={{
              fontSize: '0.76rem',
              color: onSurfaceVariant,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              marginTop: 2,
            }}
          >
            {c.last_message_preview ? describeMessageText(c.last_message_preview) : 'Toque para iniciar a conversa'}
          </div>
        </div>
      </div>

      {c.unread_count > 0 ? (
        <span
          style={{
            minWidth: 22,
            height: 22,
            padding: '0 6px',
            borderRadius: 999,
            backgroundColor: primary,
            color: onPrimary,
            fontSize: '0.72rem',
            fontWeight: 800,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          {c.unread_count}
        </span>
      ) : (
        <MessageCircle size={16} color={onSurfaceVariant} style={{ flexShrink: 0 }} />
      )}
    </button>
  )
);

export const SocialHubCard: React.FC<{ token: string }> = React.memo(({ token }) => {
  const { tokens, isMaterialYou } = useM3Theme();
  const { openProfile, openChat, celebrateFriendship, bumpSocialRevision, showNotice, socialRevision } =
    useProfileViewer();
  const [overview, setOverview] = useState<SocialOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<SocialTab>('conversations');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [cardExpanded, setCardExpanded] = useState(false);
  const [bodyMounted, setBodyMounted] = useState(false);
  const [bodyOpen, setBodyOpen] = useState(false);
  const [expandedTabs, setExpandedTabs] = useState<Partial<Record<SocialTab, boolean>>>({});

  useEffect(() => {
    if (cardExpanded) {
      setBodyMounted(true);
      if (isLowEndDevice()) {
        setBodyOpen(true);
        return;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setBodyOpen(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setBodyOpen(false);
    if (isLowEndDevice()) {
      setBodyMounted(false);
    }
  }, [cardExpanded]);

  const convByPeerId = useMemo(() => {
    const map = new Map<number, ConversationSummary>();
    for (const c of overview?.conversations ?? []) {
      map.set(c.peer.account_id, c);
    }
    return map;
  }, [overview?.conversations]);

  const sortedFriends = useMemo(() => {
    const list = [...(overview?.friends ?? [])];
    list.sort((a, b) => {
      const ca = convByPeerId.get(a.account_id);
      const cb = convByPeerId.get(b.account_id);
      const ua = ca?.unread_count ?? 0;
      const ub = cb?.unread_count ?? 0;
      if ((ub > 0) !== (ua > 0)) return ub > 0 ? 1 : -1;
      if (ub !== ua) return ub - ua;
      const ta = ca?.last_message_at ? new Date(ca.last_message_at).getTime() : 0;
      const tb = cb?.last_message_at ? new Date(cb.last_message_at).getTime() : 0;
      if (tb !== ta) return tb - ta;
      const sa = a.since ? new Date(a.since).getTime() : 0;
      const sb = b.since ? new Date(b.since).getTime() : 0;
      return sb - sa;
    });
    return list;
  }, [overview?.friends, convByPeerId]);

  const sortedConversations = useMemo(() => {
    const list = [...(overview?.conversations ?? [])];
    list.sort((a, b) => {
      if ((b.unread_count > 0) !== (a.unread_count > 0)) return b.unread_count > 0 ? 1 : -1;
      if (b.unread_count !== a.unread_count) return b.unread_count - a.unread_count;
      const ta = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
      const tb = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
      return tb - ta;
    });
    return list;
  }, [overview?.conversations]);

  const load = useCallback(async () => {
    try {
      const data = await fetchSocialOverview(token);
      setOverview(data);
    } catch {
      // keep previous overview if offline
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load, socialRevision]);

  const handleAccept = async (u: SocialUserSummary) => {
    setBusyId(u.account_id);
    try {
      const res = await acceptFollowRequest(token, u.account_id);
      bumpSocialRevision();
      await load();
      if (res.became_friends) {
        celebrateFriendship({
          accountId: res.peer_account_id,
          label: res.peer_label,
          avatarUrl: res.peer_avatar_url,
          classCode: res.peer_class_code,
        });
      } else {
        showNotice(`Pedido de ${u.display_label.split(' ')[0]} aceito`);
      }
    } catch {
      showNotice('Não foi possível aceitar agora');
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (u: SocialUserSummary) => {
    setBusyId(u.account_id);
    try {
      await declineFollowRequest(token, u.account_id);
      bumpSocialRevision();
      await load();
      showNotice('Pedido recusado');
    } catch {
      showNotice('Não foi possível recusar agora');
    } finally {
      setBusyId(null);
    }
  };

  const handleFollowBack = async (u: SocialUserSummary) => {
    setBusyId(u.account_id);
    try {
      const res = await followStudent(token, u.account_id);
      bumpSocialRevision();
      await load();
      if (res.became_friends) {
        celebrateFriendship({
          accountId: res.peer_account_id,
          label: res.peer_label,
          avatarUrl: res.peer_avatar_url,
          classCode: res.peer_class_code,
        });
      } else if (res.status === 'pending') {
        showNotice('Solicitação enviada');
      } else {
        showNotice(`Seguindo ${u.display_label.split(' ')[0]}`);
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Não foi possível seguir');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnfollow = async (u: SocialUserSummary) => {
    setBusyId(u.account_id);
    try {
      await unfollowStudent(token, u.account_id);
      bumpSocialRevision();
      await load();
      showNotice('Você deixou de seguir');
    } catch {
      showNotice('Não foi possível deixar de seguir');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnblock = async (u: SocialUserSummary) => {
    setBusyId(u.account_id);
    try {
      await unblockStudent(token, u.account_id);
      bumpSocialRevision();
      await load();
      showNotice(`${u.display_label.split(' ')[0]} desbloqueado`);
    } catch {
      showNotice('Não foi possível desbloquear');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenProfile = useCallback(
    (u: SocialUserSummary) => {
      openProfile({
        accountId: u.account_id,
        label: u.display_label,
        avatarUrl: u.avatar_url,
        classCode: u.class_code,
      });
    },
    [openProfile]
  );

  const handleOpenConversation = useCallback(
    (c: ConversationSummary) => {
      openChat({
        accountId: c.peer.account_id,
        label: c.peer.display_label,
        avatarUrl: c.peer.avatar_url,
        classCode: c.peer.class_code,
      });
    },
    [openChat]
  );

  const renderUserRow = (
    u: SocialUserSummary,
    actions: React.ReactNode,
    subtitleExtra?: React.ReactNode
  ) => (
    <SocialUserRow
      key={u.account_id}
      user={u}
      actions={actions}
      subtitleExtra={subtitleExtra}
      isMaterialYou={isMaterialYou}
      surfaceContainer={tokens.surfaceContainer}
      outlineVariant={tokens.outlineVariant}
      onSurfaceVariant={tokens.onSurfaceVariant}
      onOpenProfile={handleOpenProfile}
    />
  );

  const renderConversationRow = (c: ConversationSummary) => (
    <SocialConversationRow
      key={c.peer.account_id}
      conversation={c}
      isMaterialYou={isMaterialYou}
      primary={tokens.primary}
      onPrimary={tokens.onPrimary}
      primaryContainer={tokens.primaryContainer}
      surfaceContainer={tokens.surfaceContainer}
      surfaceContainerHighest={tokens.surfaceContainerHighest}
      outlineVariant={tokens.outlineVariant}
      onSurface={tokens.onSurface}
      onSurfaceVariant={tokens.onSurfaceVariant}
      onOpenChat={handleOpenConversation}
    />
  );

  const emptyState = (text: string) => (
    <div
      style={{
        padding: '18px 14px',
        textAlign: 'center',
        borderRadius: isMaterialYou ? 18 : 12,
        backgroundColor: tokens.surfaceContainer,
        color: tokens.onSurfaceVariant,
        fontSize: '0.82rem',
      }}
    >
      {text}
    </div>
  );

  const renderCollapsibleList = <T,>(
    items: T[],
    renderItem: (item: T) => React.ReactNode,
    listKey: SocialTab
  ) => {
    const isExpanded = Boolean(expandedTabs[listKey]);
    const head = items.slice(0, COLLAPSED_LIMIT);
    const tail = items.slice(COLLAPSED_LIMIT);

    return (
      <>
        {head.map(renderItem)}
        {tail.length > 0 && (
          <>
            <CollapsibleTail open={isExpanded} items={tail} renderItem={renderItem} />
            <button
              type="button"
              className="dev-pill-press"
              onClick={() =>
                setExpandedTabs((prev) => ({ ...prev, [listKey]: !prev[listKey] }))
              }
              style={{
                width: '100%',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '8px 12px',
                borderRadius: isMaterialYou ? 999 : 12,
                border: `1px solid ${tokens.outlineVariant}`,
                backgroundColor: tokens.surfaceContainerHigh,
                color: tokens.primary,
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <span>
                {isExpanded
                  ? 'Mostrar menos'
                  : `Mostrar mais (${tail.length})`}
              </span>
              <ChevronDown
                size={15}
                className={`nsac-chevron-spin${isExpanded ? ' is-open' : ''}`}
              />
            </button>
          </>
        )}
      </>
    );
  };

  const unreadCount = overview?.unread_messages_count ?? 0;
  const pendingCount = overview?.pending_requests_count ?? 0;

  return (
    <ExpressiveSegmentedCard
      index={0}
      total={1}
      style={{
        padding: '16px 18px',
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 74px',
      }}
    >
      <button
        type="button"
        aria-expanded={cardExpanded}
        onClick={() => setCardExpanded((prev) => !prev)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: 0,
          border: 'none',
          background: 'transparent',
          color: 'inherit',
          textAlign: 'left',
          cursor: 'pointer',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: isMaterialYou ? 12 : 10,
              backgroundColor: tokens.primaryContainer,
              color: tokens.onPrimaryContainer,
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <Users size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, fontSize: '0.96rem', color: tokens.onSurface }}>
                Amigos & Conversas
              </span>
              {unreadCount > 0 && (
                <span
                  style={{
                    padding: '1px 7px',
                    borderRadius: 999,
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    backgroundColor: tokens.primary,
                    color: tokens.onPrimary,
                  }}
                >
                  {unreadCount} {unreadCount === 1 ? 'nova' : 'novas'}
                </span>
              )}
              {pendingCount > 0 && (
                <span
                  style={{
                    padding: '1px 7px',
                    borderRadius: 999,
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    backgroundColor: tokens.tertiaryContainer,
                    color: tokens.onTertiaryContainer,
                  }}
                >
                  {pendingCount} {pendingCount === 1 ? 'pedido' : 'pedidos'}
                </span>
              )}
            </div>
            <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant }}>
              {overview
                ? `${overview.friends_count} ${overview.friends_count === 1 ? 'amigo' : 'amigos'} • ${overview.followers_count} ${overview.followers_count === 1 ? 'seguidor' : 'seguidores'}`
                : 'Conversas, amigos, seguidores e pedidos'}
            </div>
          </div>
        </div>
        <ChevronDown
          size={18}
          color={tokens.onSurfaceVariant}
          className={`nsac-chevron-spin${cardExpanded ? ' is-open' : ''}`}
          style={{ flexShrink: 0 }}
        />
      </button>

      {bodyMounted && (
      <div
        data-no-size-morph
        className={`nsac-collapse${bodyOpen ? ' is-open' : ''}`}
        onTransitionEnd={(e) => {
          if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && !cardExpanded) {
            setBodyMounted(false);
          }
        }}
      >
        <div className="nsac-collapse-inner">
          <div style={{ paddingTop: 14 }}>
      <div style={{ marginBottom: 12 }}>
        <EnhancedConnectedButtonGroup<SocialTab>
          wrap
          size="compact"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'conversations',
              label:
                overview && overview.unread_messages_count > 0
                  ? `Conversas (${overview.unread_messages_count})`
                  : 'Conversas',
              icon: <MessageCircle size={13} />,
            },
            {
              value: 'friends',
              label: overview ? `Amigos (${overview.friends_count})` : 'Amigos',
              icon: <Handshake size={13} />,
            },
            {
              value: 'requests',
              label:
                overview && overview.pending_requests_count > 0
                  ? `Pedidos (${overview.pending_requests_count})`
                  : 'Pedidos',
              icon: <Clock size={13} />,
            },
            {
              value: 'followers',
              label: overview ? `Seguidores (${overview.followers_count})` : 'Seguidores',
            },
            {
              value: 'following',
              label: overview ? `Seguindo (${overview.following_count})` : 'Seguindo',
            },
            ...(overview && overview.blocked.length > 0
              ? [{ value: 'blocked' as const, label: `Bloqueados (${overview.blocked.length})`, icon: <Ban size={13} /> }]
              : []),
          ]}
        />
      </div>

      {loading && !overview ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}>
          <MorphingShapeIndicator size={24} label="Carregando conexões" />
        </div>
      ) : !overview ? (
        emptyState('Não foi possível carregar suas conexões agora.')
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {tab === 'conversations' &&
            (sortedConversations.length > 0
              ? renderCollapsibleList(sortedConversations, renderConversationRow, 'conversations')
              : emptyState('Nenhuma conversa ainda. Siga um colega e, quando ele seguir de volta, o chat aparece aqui.'))}

          {tab === 'friends' &&
            (sortedFriends.length > 0
              ? renderCollapsibleList(
                  sortedFriends,
                  (u) => {
                    const conv = convByPeerId.get(u.account_id);
                    const unread = conv?.unread_count ?? 0;
                    const preview = conv?.last_message_preview
                      ? describeMessageText(conv.last_message_preview)
                      : null;
                    return renderUserRow(
                      u,
                      <>
                        {unread > 0 && (
                          <span
                            style={{
                              minWidth: 20,
                              height: 20,
                              padding: '0 6px',
                              borderRadius: 999,
                              backgroundColor: tokens.primary,
                              color: tokens.onPrimary,
                              fontSize: '0.7rem',
                              fontWeight: 800,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {unread}
                          </span>
                        )}
                        <EnhancedMorphButton
                          size="sm"
                          variant="filled"
                          icon={<MessageCircle size={13} />}
                          onClick={() =>
                            openChat({
                              accountId: u.account_id,
                              label: u.display_label,
                              avatarUrl: u.avatar_url,
                              classCode: u.class_code,
                            })
                          }
                        >
                          Mensagem
                        </EnhancedMorphButton>
                        <button
                          type="button"
                          title="Deixar de seguir"
                          aria-label={`Deixar de seguir ${u.display_label}`}
                          disabled={busyId === u.account_id}
                          onClick={() => void handleUnfollow(u)}
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 999,
                            border: 'none',
                            backgroundColor: tokens.surfaceContainerHigh,
                            color: tokens.onSurfaceVariant,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <UserMinus size={14} />
                        </button>
                      </>,
                      preview ? (
                        <span style={{ fontWeight: unread > 0 ? 700 : 500, color: unread > 0 ? tokens.primary : tokens.onSurfaceVariant }}>
                          {preview}
                        </span>
                      ) : undefined
                    );
                  },
                  'friends'
                )
              : emptyState('Você ainda não tem amigos mútuos. Use a busca na aba Ranking para seguir colegas.'))}

          {tab === 'requests' && (
            <>
              {overview.incoming_requests.length === 0 && overview.outgoing_requests.length === 0 &&
                emptyState('Nenhuma solicitação pendente.')}
              {overview.incoming_requests.map((u) =>
                renderUserRow(
                  u,
                  <>
                    <EnhancedMorphButton
                      size="sm"
                      variant="filled"
                      disabled={busyId === u.account_id}
                      icon={<Check size={13} />}
                      onClick={() => void handleAccept(u)}
                    >
                      Aceitar
                    </EnhancedMorphButton>
                    <EnhancedMorphButton
                      size="sm"
                      variant="outlined"
                      disabled={busyId === u.account_id}
                      icon={<X size={13} />}
                      onClick={() => void handleDecline(u)}
                    >
                      Recusar
                    </EnhancedMorphButton>
                  </>
                )
              )}
              {overview.outgoing_requests.map((u) =>
                renderUserRow(
                  u,
                  <EnhancedMorphButton
                    size="sm"
                    variant="tonal"
                    disabled={busyId === u.account_id}
                    icon={<Clock size={13} />}
                    onClick={() => void handleUnfollow(u)}
                  >
                    Cancelar
                  </EnhancedMorphButton>
                )
              )}
            </>
          )}

          {tab === 'followers' &&
            (overview.followers.length > 0
              ? renderCollapsibleList(
                  overview.followers,
                  (u) =>
                    renderUserRow(
                      u,
                      u.is_friend ? (
                        <EnhancedMorphButton
                          size="sm"
                          variant="tonal"
                          icon={<MessageCircle size={13} />}
                          onClick={() =>
                            openChat({
                              accountId: u.account_id,
                              label: u.display_label,
                              avatarUrl: u.avatar_url,
                              classCode: u.class_code,
                            })
                          }
                        >
                          Chat
                        </EnhancedMorphButton>
                      ) : u.outgoing === 'pending' ? (
                        <EnhancedMorphButton
                          size="sm"
                          variant="tonal"
                          disabled={busyId === u.account_id}
                          icon={<Clock size={13} />}
                          onClick={() => void handleUnfollow(u)}
                        >
                          Solicitado
                        </EnhancedMorphButton>
                      ) : (
                        <EnhancedMorphButton
                          size="sm"
                          variant="filled"
                          disabled={busyId === u.account_id}
                          icon={<UserPlus size={13} />}
                          onClick={() => void handleFollowBack(u)}
                        >
                          Seguir de volta
                        </EnhancedMorphButton>
                      )
                    ),
                  'followers'
                )
              : emptyState('Nenhum seguidor ainda.'))}

          {tab === 'following' &&
            (overview.following.length > 0
              ? renderCollapsibleList(
                  overview.following,
                  (u) =>
                    renderUserRow(
                      u,
                      <EnhancedMorphButton
                        size="sm"
                        variant="tonal"
                        disabled={busyId === u.account_id}
                        icon={<UserCheck size={13} />}
                        onClick={() => void handleUnfollow(u)}
                      >
                        Seguindo
                      </EnhancedMorphButton>
                    ),
                  'following'
                )
              : emptyState('Você ainda não segue ninguém.'))}

          {tab === 'blocked' &&
            overview.blocked.map((u) =>
              renderUserRow(
                u,
                <EnhancedMorphButton
                  size="sm"
                  variant="outlined"
                  disabled={busyId === u.account_id}
                  onClick={() => void handleUnblock(u)}
                >
                  Desbloquear
                </EnhancedMorphButton>
              )
            )}
        </div>
      )}
          </div>
        </div>
      </div>
      )}
    </ExpressiveSegmentedCard>
  );
});

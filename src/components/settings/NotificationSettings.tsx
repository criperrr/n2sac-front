import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Check, ChevronDown, Copy, ExternalLink, RefreshCw, Send, Settings, Share, Smartphone } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import {
  deleteAccountFcmToken,
  fetchAccountConnections,
  fetchNotificationPreferences,
  fetchWebPushSubscriptions,
  NsacApiClientError,
  startConnectionOAuth,
  updateAccountDiscordLink,
  updateAccountFcmToken,
  updateNotificationPreferences,
} from '../../api/nsacClient';
import type {
  AccountConnection,
  AccountProfileResponse,
  NotificationPreferences,
  RoomChatNotificationMode,
} from '../../api/types';
import { registerNativeFcmPush } from '../../notifications/pushService';
import {
  collectWebPushDiagnostics,
  detectWebPushEnvironment,
  getCurrentBrowserSubscription,
  preloadWebPushConfig,
  registerWebPush,
  triggerWebPushTest,
  unregisterCurrentWebPush,
  type WebPushEnvironment,
} from '../../notifications/webPushService';
import { openExternalUrl, preopenTabForWeb } from '../../platform/openExternal';
import { useM3Theme } from '../../theme/ThemeContext';
import { useMinimumBusy } from '../../theme/motion';
import { EnhancedMorphButton, ExpressiveSegmentedCard, ExpressiveSwitch, IconShapeContainer, MainSwitchPillCard } from '../expressive/ExpressivePrimitives';
import { Expandable } from '../expressive/Expandable';
import { MorphingShapeIndicator } from '../expressive/ShapeMorph';
import { DiscordIcon } from '../profile/BrandIcons';

type Feedback = { type: 'success' | 'error'; message: string } | null;

export interface NotificationProps {
  token: string;
  accountProfile: AccountProfileResponse | null;
  onProfileUpdated: (profile: AccountProfileResponse) => void;
}

/** Device push (Android Native FCM or W3C Web Push), shared by Configurações and the Alertas quick toggle. */
export function useDeviceNotifications({ token, accountProfile, onProfileUpdated }: NotificationProps) {
  const isNative = Capacitor.isNativePlatform();
  const [webEnv, setWebEnv] = useState<WebPushEnvironment>(() => detectWebPushEnvironment());
  const [webEnabled, setWebEnabled] = useState(false);
  const [webDeviceCount, setWebDeviceCount] = useState(0);
  const [serverWebPushEnabled, setServerWebPushEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const busy = useMinimumBusy(saving);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const enabled = isNative ? Boolean(accountProfile?.has_fcm_token) : webEnabled;

  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 5000);
    return () => window.clearTimeout(t);
  }, [feedback]);

  // Preload VAPID key & check current browser subscription (keeps click handler gesture-safe for Safari/Firefox).
  useEffect(() => {
    if (isNative) return;
    let cancelled = false;
    setWebEnv(detectWebPushEnvironment());
    void (async () => {
      const [cfg, localSub, serverSubs] = await Promise.all([
        preloadWebPushConfig(token),
        getCurrentBrowserSubscription(),
        fetchWebPushSubscriptions(token).catch(() => ({ subscriptions: [] })),
      ]);
      if (cancelled) return;
      setServerWebPushEnabled(cfg.enabled);
      setWebDeviceCount(serverSubs.subscriptions.length);
      setWebEnabled(Boolean(localSub && Notification.permission === 'granted'));
    })();
    return () => {
      cancelled = true;
    };
  }, [isNative, token]);

  const enable = async () => {
    setSaving(true);
    setFeedback(null);
    setLastError(null);
    try {
      if (isNative) {
        const fcmToken = await registerNativeFcmPush(token);
        if (!fcmToken) throw new Error('O Android não liberou as notificações para o n²sac.');
        onProfileUpdated(await updateAccountFcmToken(token, fcmToken));
        setFeedback({ type: 'success', message: enabled ? 'Notificações atualizadas.' : 'Notificações ativadas.' });
      } else {
        const res = await registerWebPush(token);
        setWebEnv(detectWebPushEnvironment());
        setWebEnabled(true);
        setWebDeviceCount(res.totalCount);
        setFeedback({
          type: 'success',
          message: enabled
            ? `Notificações atualizadas (${res.subscription.device_label}).`
            : `Notificações ativadas em ${res.subscription.device_label}!`,
        });
      }
    } catch (err) {
      setWebEnv(detectWebPushEnvironment());
      const msg = err instanceof Error ? err.message : 'Não foi possível ativar as notificações.';
      setLastError(msg);
      setFeedback({ type: 'error', message: msg });
    } finally {
      setSaving(false);
    }
  };

  const disable = async () => {
    setSaving(true);
    setFeedback(null);
    setLastError(null);
    try {
      if (isNative) {
        const res = await deleteAccountFcmToken(token);
        if (res.profile) onProfileUpdated(res.profile);
        else if (accountProfile) onProfileUpdated({ ...accountProfile, has_fcm_token: false });
        setFeedback({ type: 'success', message: 'Notificações desativadas neste aparelho.' });
      } else {
        await unregisterCurrentWebPush(token);
        setWebEnabled(false);
        setWebDeviceCount((c) => Math.max(0, c - 1));
        setFeedback({ type: 'success', message: 'Notificações desativadas neste navegador.' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível desativar.';
      setLastError(msg);
      setFeedback({ type: 'error', message: msg });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    if (isNative) return;
    setTesting(true);
    setFeedback(null);
    try {
      const res = await triggerWebPushTest(token);
      if (res.delivered > 0) {
        setFeedback({
          type: 'success',
          message: webEnv.isIOS
            ? 'Teste enviado pela Apple! Se não aparecer com o app aberto, bloqueie a tela ou minimize o app e teste novamente.'
            : 'Notificação de teste enviada para este navegador!',
        });
      } else if (res.gone_removed > 0) {
        setWebEnabled(false);
        setFeedback({ type: 'error', message: 'A assinatura expirou e foi limpa. Clique em Ativar novamente.' });
      } else {
        const detail = res.results[0]?.detail;
        setFeedback({
          type: 'error',
          message: detail ? `Falha ao enviar teste: ${detail}` : 'Nenhuma assinatura ativa encontrada para este navegador.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Não foi possível enviar a notificação de teste.',
      });
    } finally {
      setTesting(false);
    }
  };

  const copyDiagnostics = async () => {
    try {
      const text = await collectWebPushDiagnostics(lastError);
      await navigator.clipboard.writeText(text);
      setFeedback({ type: 'success', message: 'Diagnóstico copiado para a área de transferência.' });
    } catch {
      setFeedback({ type: 'error', message: 'Não foi possível copiar o diagnóstico.' });
    }
  };

  return {
    isNative,
    webEnv,
    webDeviceCount,
    serverWebPushEnabled,
    enabled,
    saving,
    testing,
    busy,
    feedback,
    enable,
    disable,
    sendTest,
    copyDiagnostics,
  };
}

const FeedbackLine: React.FC<{ feedback: Feedback }> = ({ feedback }) => {
  const { tokens } = useM3Theme();
  return (
    <Expandable open={Boolean(feedback)}>
      {feedback && (
        <div
          role="status"
          style={{
            marginTop: 12,
            padding: '10px 14px',
            borderRadius: 16,
            fontSize: '0.82rem',
            fontWeight: 600,
            backgroundColor: feedback.type === 'success' ? tokens.gradeSuccessContainer : tokens.errorContainer,
            color: feedback.type === 'success' ? tokens.onGradeSuccessContainer : tokens.onErrorContainer,
          }}
        >
          {feedback.message}
        </div>
      )}
    </Expandable>
  );
};

/** Alertas: one main switch; the details live in Configurações. */
export const NotificationQuickToggle: React.FC<NotificationProps & { onOpenSettings: () => void }> = ({ onOpenSettings, ...props }) => {
  const { tokens } = useM3Theme();
  const device = useDeviceNotifications(props);
  // Optimistic: the switch moves right away, then settles on the server answer.
  const [pending, setPending] = useState<boolean | null>(null);
  useEffect(() => {
    if (!device.saving) setPending(null);
  }, [device.saving]);
  const checked = pending ?? device.enabled;

  return (
    <section>
      <MainSwitchPillCard
        title={checked ? 'Avisos de notas ativados' : 'Avisos de notas desativados'}
        subtitle={
          device.busy
            ? 'Salvando…'
            : checked
              ? `Você recebe um aviso quando sair nota na turma ${props.accountProfile?.class_code ?? ''}`.trim()
              : 'Ative para ser avisado assim que sair nota nova'
        }
        checked={checked}
        icon={device.busy ? <MorphingShapeIndicator size={20} label="Salvando" /> : checked ? <Bell size={20} /> : <BellOff size={20} />}
        onChange={(next) => {
          if (device.saving) return;
          setPending(next);
          void (next ? device.enable() : device.disable());
        }}
      />
      <FeedbackLine feedback={device.feedback} />
      <button
        type="button"
        onClick={onOpenSettings}
        style={{
          marginTop: 8,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '8px 12px',
          border: 'none',
          borderRadius: 999,
          background: 'transparent',
          color: tokens.primary,
          fontFamily: 'inherit',
          fontSize: '0.82rem',
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        <Settings size={15} /> Notificações e Discord nas Configurações
      </button>
    </section>
  );
};

/** Configurações → Notificações: device push + Discord OAuth notifications. */
export const NotificationSettingsSection: React.FC<NotificationProps> = (props) => {
  const { tokens, isMaterialYou } = useM3Theme();
  const { accountProfile, token, onProfileUpdated } = props;
  const device = useDeviceNotifications(props);

  const linkedId = accountProfile?.discord_id ?? null;
  const [discordConn, setDiscordConn] = useState<AccountConnection | null>(null);
  const [savingDiscord, setSavingDiscord] = useState(false);
  const busyDiscord = useMinimumBusy(savingDiscord);
  const [discordFeedback, setDiscordFeedback] = useState<Feedback>(null);
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsExpanded, setPrefsExpanded] = useState(false);
  const [lastChatMode, setLastChatMode] = useState<'mentions' | 'all'>('mentions');
  const [lastOfftopicMode, setLastOfftopicMode] = useState<'mentions' | 'all'>('mentions');

  const loadDiscordConnection = useCallback(async () => {
    try {
      const res = await fetchAccountConnections(token);
      const found = res.connections.find((c) => c.provider === 'discord') ?? null;
      setDiscordConn(found);
    } catch {
      // ignore if offline
    }
  }, [token]);

  useEffect(() => {
    void loadDiscordConnection();
    const onFocus = () => void loadDiscordConnection();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadDiscordConnection]);

  useEffect(() => {
    let cancelled = false;
    void fetchNotificationPreferences(token)
      .then((p) => {
        if (!cancelled) {
          setPrefs(p);
          if (p.room_chat_mode !== 'muted') setLastChatMode(p.room_chat_mode);
          if (p.room_offtopic_mode !== 'muted') setLastOfftopicMode(p.room_offtopic_mode);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  const patchPrefs = async (
    patch: Partial<{
      grades_enabled: boolean;
      announcements_enabled: boolean;
      dev_announcements_enabled: boolean;
      social_enabled: boolean;
      social_messages_enabled: boolean;
      social_follows_enabled: boolean;
      room_chat_mode: RoomChatNotificationMode;
      room_offtopic_mode: RoomChatNotificationMode;
    }>
  ) => {
    const prev = prefs;
    if (patch.room_chat_mode && patch.room_chat_mode !== 'muted') {
      setLastChatMode(patch.room_chat_mode);
    }
    if (patch.room_offtopic_mode && patch.room_offtopic_mode !== 'muted') {
      setLastOfftopicMode(patch.room_offtopic_mode);
    }
    if (prev) {
      setPrefs({ ...prev, ...patch });
    }
    setSavingPrefs(true);
    try {
      const updated = await updateNotificationPreferences(token, patch);
      setPrefs(updated);
    } catch {
      if (prev) setPrefs(prev);
    } finally {
      setSavingPrefs(false);
    }
  };

  useEffect(() => {
    if (!discordFeedback) return;
    const t = window.setTimeout(() => setDiscordFeedback(null), 4500);
    return () => window.clearTimeout(t);
  }, [discordFeedback]);

  const connectDiscordOAuth = async () => {
    setSavingDiscord(true);
    setDiscordFeedback(null);
    const preopened = preopenTabForWeb();
    try {
      const { authorize_url } = await startConnectionOAuth(
        token,
        'discord',
        Capacitor.isNativePlatform() ? 'android' : 'web'
      );
      const outcome = openExternalUrl(authorize_url, preopened);
      if (outcome === 'needs-apk-update') {
        setDiscordFeedback({
          type: 'error',
          message: 'Atualize o app Android para abrir o login do Discord no navegador.',
        });
      }
    } catch (err) {
      if (preopened && !preopened.closed) preopened.close();
      setDiscordFeedback({
        type: 'error',
        message: err instanceof NsacApiClientError ? err.message : 'Não foi possível iniciar a conexão com o Discord.',
      });
    } finally {
      setSavingDiscord(false);
    }
  };

  const toggleDiscordNotifications = async (enable: boolean) => {
    const targetId = discordConn?.external_id ?? linkedId;
    if (enable && !targetId) {
      await connectDiscordOAuth();
      return;
    }
    setSavingDiscord(true);
    setDiscordFeedback(null);
    try {
      const updated = await updateAccountDiscordLink(token, enable && targetId ? targetId : '');
      onProfileUpdated(updated);
      setDiscordFeedback({
        type: 'success',
        message: enable
          ? 'Notificações no Discord ativadas.'
          : 'Notificações no Discord desativadas.',
      });
    } catch (err) {
      setDiscordFeedback({
        type: 'error',
        message: err instanceof NsacApiClientError ? err.message : 'Não foi possível atualizar as notificações do Discord.',
      });
    } finally {
      setSavingDiscord(false);
    }
  };

  const radius = isMaterialYou ? 20 : 12;
  const title: React.CSSProperties = { fontWeight: 800, fontSize: '1.02rem' };
  const sub: React.CSSProperties = { fontSize: '0.8rem', color: tokens.onSurfaceVariant, marginTop: 2, lineHeight: 1.4 };

  return (
    <section
      className="nsac-settings-deferred-section"
      style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: isMaterialYou ? 18 : 14 }}
    >
      <div style={{ fontSize: '0.74rem', fontWeight: 700, color: tokens.onSurfaceVariant, textTransform: 'uppercase', letterSpacing: '0.04em', margin: '0 4px 8px' }}>
        Notificações
      </div>

      {/* Device push */}
      <ExpressiveSegmentedCard index={0} total={2} style={{ padding: '18px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          <IconShapeContainer
            size={44}
            containerColor={device.enabled ? tokens.gradeSuccessContainer : tokens.surfaceContainerHighest}
            contentColor={device.enabled ? tokens.onGradeSuccessContainer : tokens.onSurfaceVariant}
          >
            {device.enabled ? <Bell size={19} /> : <BellOff size={19} />}
          </IconShapeContainer>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={title}>Neste aparelho</span>
              <span
                style={{
                  padding: '2px 10px',
                  borderRadius: 999,
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  backgroundColor: device.enabled ? tokens.gradeSuccessContainer : tokens.surfaceContainerHighest,
                  color: device.enabled ? tokens.onGradeSuccessContainer : tokens.onSurfaceVariant,
                }}
              >
                {device.enabled ? 'Ativo' : 'Desativado'}
              </span>
            </div>
            <div style={sub}>
              Avisos em alta prioridade quando sair nota nova ou anúncio na turma <strong>{accountProfile?.class_code ?? 'CTI'}</strong>, além de mensagens e pedidos de amizade.
            </div>
          </div>
        </div>

        {device.enabled && prefs && (() => {
          const devEnabled = prefs.dev_announcements_enabled ?? true;
          const socialMessagesEnabled = prefs.social_messages_enabled ?? prefs.social_enabled;
          const socialFollowsEnabled = prefs.social_follows_enabled ?? prefs.social_enabled;
          const chatEnabled = prefs.room_chat_mode !== 'muted';
          const offtopicEnabled = prefs.room_offtopic_mode !== 'muted';
          const activeCount = [
            prefs.grades_enabled,
            prefs.announcements_enabled,
            devEnabled,
            chatEnabled,
            offtopicEnabled,
            socialMessagesEnabled,
            socialFollowsEnabled,
          ].filter(Boolean).length;

          const rowStyle: React.CSSProperties = {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '10px 0',
          };
          const dividerStyle: React.CSSProperties = {
            borderTop: `1px solid ${tokens.outlineVariant}`,
          };
          const rowSubStyle: React.CSSProperties = {
            fontSize: '0.74rem',
            color: tokens.onSurfaceVariant,
            marginTop: 2,
            lineHeight: 1.35,
          };
          const chipStyle = (selected: boolean): React.CSSProperties => ({
            padding: '5px 12px',
            borderRadius: 999,
            border: `1px solid ${selected ? tokens.primary : tokens.outlineVariant}`,
            backgroundColor: selected ? tokens.primaryContainer : tokens.surface,
            color: selected ? tokens.onPrimaryContainer : tokens.onSurfaceVariant,
            fontFamily: 'inherit',
            fontSize: '0.74rem',
            fontWeight: 700,
            cursor: savingPrefs ? 'not-allowed' : 'pointer',
            transition: 'background-color 180ms ease, border-color 180ms ease, color 180ms ease',
          });

          return (
            <div
              style={{
                marginTop: 14,
                borderRadius: radius,
                backgroundColor: tokens.surfaceContainerHigh,
                overflow: 'hidden',
              }}
            >
              <button
                type="button"
                aria-expanded={prefsExpanded}
                onClick={() => setPrefsExpanded((open) => !open)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  border: 'none',
                  background: 'transparent',
                  color: tokens.onSurface,
                  fontFamily: 'inherit',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.84rem', fontWeight: 800 }}>Personalizar notificações</div>
                  <div style={{ fontSize: '0.74rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>
                    {activeCount === 0
                      ? 'Todas silenciadas'
                      : activeCount === 7
                        ? 'Todos os 7 tipos ativos'
                        : `${activeCount} de 7 tipos ativos`}
                  </div>
                </div>
                <ChevronDown
                  size={18}
                  color={tokens.onSurfaceVariant}
                  style={{
                    flexShrink: 0,
                    transform: prefsExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 280ms var(--m3-spring-default-spatial, cubic-bezier(0.05, 0.7, 0.1, 1))',
                  }}
                />
              </button>

              <Expandable open={prefsExpanded}>
                <div style={{ padding: '0 14px 12px', fontSize: '0.82rem' }}>
                  {/* 1. Notas do NSAC */}
                  <div style={{ ...rowStyle, ...dividerStyle }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>Notas do NSAC</div>
                      <div style={rowSubStyle}>Novas notas e recuperações (alta prioridade)</div>
                    </div>
                    <ExpressiveSwitch
                      checked={prefs.grades_enabled}
                      disabled={savingPrefs}
                      onChange={(next) => void patchPrefs({ grades_enabled: next })}
                    />
                  </div>

                  {/* 2. Anúncios da Turma */}
                  <div style={{ ...rowStyle, ...dividerStyle }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>Anúncios da Turma</div>
                      <div style={rowSubStyle}>Avisos publicados pelos representantes</div>
                    </div>
                    <ExpressiveSwitch
                      checked={prefs.announcements_enabled}
                      disabled={savingPrefs}
                      onChange={(next) => void patchPrefs({ announcements_enabled: next })}
                    />
                  </div>

                  {/* 3. Avisos do n²sac (Dev) */}
                  <div style={{ ...rowStyle, ...dividerStyle }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>Avisos do n²sac</div>
                      <div style={rowSubStyle}>Novidades e comunicados do desenvolvedor</div>
                    </div>
                    <ExpressiveSwitch
                      checked={devEnabled}
                      disabled={savingPrefs}
                      onChange={(next) => void patchPrefs({ dev_announcements_enabled: next })}
                    />
                  </div>

                  {/* 4. Chat da Turma */}
                  <div style={{ ...dividerStyle, padding: '10px 0' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700 }}>Chat da Turma</div>
                        <div style={rowSubStyle}>
                          {!chatEnabled
                            ? 'Silenciado'
                            : prefs.room_chat_mode === 'all'
                              ? 'Todas as mensagens da turma'
                              : 'Apenas respostas às suas mensagens'}
                        </div>
                      </div>
                      <ExpressiveSwitch
                        checked={chatEnabled}
                        disabled={savingPrefs}
                        onChange={(next) =>
                          void patchPrefs({ room_chat_mode: next ? lastChatMode : 'muted' })
                        }
                      />
                    </div>
                    <Expandable open={chatEnabled}>
                      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                        <button
                          type="button"
                          disabled={savingPrefs}
                          onClick={() => void patchPrefs({ room_chat_mode: 'mentions' })}
                          style={chipStyle(prefs.room_chat_mode === 'mentions')}
                        >
                          Só respostas
                        </button>
                        <button
                          type="button"
                          disabled={savingPrefs}
                          onClick={() => void patchPrefs({ room_chat_mode: 'all' })}
                          style={chipStyle(prefs.room_chat_mode === 'all')}
                        >
                          Todas
                        </button>
                      </div>
                    </Expandable>
                  </div>

                  {/* 5. Chat Off-Topic */}
                  <div style={{ ...dividerStyle, padding: '10px 0' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700 }}>Chat Off-Topic</div>
                        <div style={rowSubStyle}>
                          {!offtopicEnabled
                            ? 'Silenciado'
                            : prefs.room_offtopic_mode === 'all'
                              ? 'Todas as mensagens do off-topic'
                              : 'Apenas respostas às suas mensagens'}
                        </div>
                      </div>
                      <ExpressiveSwitch
                        checked={offtopicEnabled}
                        disabled={savingPrefs}
                        onChange={(next) =>
                          void patchPrefs({ room_offtopic_mode: next ? lastOfftopicMode : 'muted' })
                        }
                      />
                    </div>
                    <Expandable open={offtopicEnabled}>
                      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                        <button
                          type="button"
                          disabled={savingPrefs}
                          onClick={() => void patchPrefs({ room_offtopic_mode: 'mentions' })}
                          style={chipStyle(prefs.room_offtopic_mode === 'mentions')}
                        >
                          Só respostas
                        </button>
                        <button
                          type="button"
                          disabled={savingPrefs}
                          onClick={() => void patchPrefs({ room_offtopic_mode: 'all' })}
                          style={chipStyle(prefs.room_offtopic_mode === 'all')}
                        >
                          Todas
                        </button>
                      </div>
                    </Expandable>
                  </div>

                  {/* 6. Mensagens Diretas (DM) */}
                  <div style={{ ...rowStyle, ...dividerStyle }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>Mensagens Diretas</div>
                      <div style={rowSubStyle}>Novas mensagens no chat privado</div>
                    </div>
                    <ExpressiveSwitch
                      checked={socialMessagesEnabled}
                      disabled={savingPrefs}
                      onChange={(next) => void patchPrefs({ social_messages_enabled: next })}
                    />
                  </div>

                  {/* 7. Amizades e Seguidores */}
                  <div style={{ ...rowStyle, ...dividerStyle, paddingBottom: 2 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>Amizades e Seguidores</div>
                      <div style={rowSubStyle}>Novos seguidores e pedidos de amizade</div>
                    </div>
                    <ExpressiveSwitch
                      checked={socialFollowsEnabled}
                      disabled={savingPrefs}
                      onChange={(next) => void patchPrefs({ social_follows_enabled: next })}
                    />
                  </div>
                </div>
              </Expandable>
            </div>
          );
        })()}

        {/* iOS Safari Add-to-Home-Screen visual guide (required by WebKit for Web Push on iPhone/iPad) */}
        {!device.isNative && device.webEnv.status === 'ios_needs_a2hs' && (
          <div
            style={{
              marginTop: 14,
              padding: '14px 16px',
              borderRadius: radius,
              backgroundColor: tokens.primaryContainer,
              color: tokens.onPrimaryContainer,
              fontSize: '0.82rem',
              lineHeight: 1.45,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, marginBottom: 6 }}>
              <Smartphone size={16} /> Como ativar no iPhone / iPad
            </div>
            <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <li>
                Toque no botão <strong>Compartilhar</strong> <Share size={13} style={{ verticalAlign: '-2px' }} /> na barra do Safari.
              </li>
              <li>
                Escolha <strong>Adicionar à Tela de Início</strong> e toque em <strong>Adicionar</strong>.
              </li>
              <li>
                Abra o <strong>n²sac</strong> pelo novo ícone da Tela de Início, entre na sua conta e ative aqui.
              </li>
            </ol>
          </div>
        )}

        {!device.isNative && device.webEnv.status === 'in_app_browser' && (
          <div
            style={{
              marginTop: 14,
              padding: '12px 14px',
              borderRadius: radius,
              backgroundColor: tokens.surfaceContainerHigh,
              color: tokens.onSurfaceVariant,
              fontSize: '0.8rem',
              lineHeight: 1.45,
            }}
          >
            Você está usando um navegador interno de aplicativo. Abra o <strong>n²sac</strong> diretamente no <strong>Safari</strong> ou <strong>Chrome</strong> para ativar notificações.
          </div>
        )}

        {!device.isNative && device.webEnv.status === 'denied' && (
          <div
            style={{
              marginTop: 14,
              padding: '12px 14px',
              borderRadius: radius,
              backgroundColor: tokens.errorContainer,
              color: tokens.onErrorContainer,
              fontSize: '0.8rem',
              lineHeight: 1.45,
            }}
          >
            As notificações estão bloqueadas nas permissões do navegador para este site. Toque no ícone de cadeado/configurações na barra de endereço e libere <strong>Notificações</strong>.
          </div>
        )}

        {!device.isNative && device.serverWebPushEnabled === false && (
          <div
            style={{
              marginTop: 14,
              padding: '12px 14px',
              borderRadius: radius,
              backgroundColor: tokens.surfaceContainerHigh,
              color: tokens.onSurfaceVariant,
              fontSize: '0.8rem',
              lineHeight: 1.45,
            }}
          >
            Notificações de navegador (Web Push) ainda não foram ativadas no servidor (`WEB_PUSH_ENABLED`).
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: device.enabled ? '1fr 1fr' : '1fr', gap: 8, marginTop: 14 }}>
          <EnhancedMorphButton
            size="md"
            variant={device.enabled ? 'tonal' : 'filled'}
            fullWidth
            disabled={
              device.busy ||
              (!device.isNative &&
                (device.webEnv.status === 'ios_needs_a2hs' ||
                  device.webEnv.status === 'ios_too_old' ||
                  device.webEnv.status === 'in_app_browser' ||
                  device.webEnv.status === 'unsupported' ||
                  device.serverWebPushEnabled === false))
            }
            icon={device.busy ? <MorphingShapeIndicator size={16} label="Salvando" /> : device.enabled ? <RefreshCw size={15} /> : <Bell size={15} />}
            onClick={() => void device.enable()}
          >
            {device.busy
              ? 'Salvando…'
              : device.enabled
                ? 'Atualizar'
                : device.isNative
                  ? 'Ativar notificações'
                  : `Ativar em ${device.webEnv.deviceLabel}`}
          </EnhancedMorphButton>
          {device.enabled && (
            <EnhancedMorphButton size="md" variant="error" fullWidth disabled={device.busy} icon={<BellOff size={15} />} onClick={() => void device.disable()}>
              Desativar
            </EnhancedMorphButton>
          )}
        </div>

        {!device.isNative && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {device.enabled ? (
              <EnhancedMorphButton
                size="sm"
                variant="outlined"
                disabled={device.testing}
                icon={device.testing ? <MorphingShapeIndicator size={14} label="Enviando" /> : <Send size={13} />}
                onClick={() => void device.sendTest()}
              >
                {device.testing ? 'Enviando…' : 'Enviar teste'}
              </EnhancedMorphButton>
            ) : (
              <span style={{ fontSize: '0.75rem', color: tokens.onSurfaceVariant }}>
                {device.webDeviceCount > 0
                  ? `${device.webDeviceCount} navegador(es) ativo(s) na conta`
                  : device.webEnv.deviceLabel}
              </span>
            )}
            <button
              type="button"
              onClick={() => void device.copyDiagnostics()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 8px',
                border: 'none',
                borderRadius: 8,
                background: 'transparent',
                color: tokens.onSurfaceVariant,
                fontFamily: 'inherit',
                fontSize: '0.74rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <Copy size={12} /> Copiar diagnóstico
            </button>
          </div>
        )}
        <FeedbackLine feedback={device.feedback} />
      </ExpressiveSegmentedCard>

      {/* Discord */}
      <div id="settings-section-discord" style={{ borderRadius: isMaterialYou ? 28 : 14 }}>
      <ExpressiveSegmentedCard index={1} total={2} style={{ padding: '18px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          <IconShapeContainer size={44} containerColor="#5865F2" contentColor="#FFFFFF">
            <DiscordIcon size={21} />
          </IconShapeContainer>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={title}>Discord</div>
            <div style={sub}>Conecte sua conta do Discord para receber avisos de notas por mensagem direta pelo n²sac.</div>
          </div>
        </div>

        {discordConn || linkedId ? (
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '10px 14px',
                borderRadius: radius,
                backgroundColor: tokens.surfaceContainerHigh,
              }}
            >
              <span
                style={{
                  width: 28,
                  height: 28,
                  flexShrink: 0,
                  borderRadius: '50%',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: tokens.gradeSuccessContainer,
                  color: tokens.onGradeSuccessContainer,
                }}
              >
                <Check size={16} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 800 }}>Discord conectado</div>
                <div
                  style={{
                    fontSize: '0.76rem',
                    color: tokens.onSurfaceVariant,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {discordConn?.display_name || (discordConn?.handle ? `@${discordConn.handle}` : `ID ${linkedId}`)}
                </div>
              </div>
            </div>
            <MainSwitchPillCard
              title="Receber notificações no Discord"
              subtitle={linkedId ? 'Avisos de novas notas enviados por DM' : 'Ative para receber avisos por DM'}
              checked={Boolean(linkedId)}
              onChange={(next) => {
                if (!busyDiscord) void toggleDiscordNotifications(next);
              }}
            />
          </div>
        ) : (
          <div style={{ marginTop: 14 }}>
            <EnhancedMorphButton
              size="md"
              variant="filled"
              fullWidth
              disabled={busyDiscord}
              icon={busyDiscord ? <MorphingShapeIndicator size={16} label="Conectando" /> : <DiscordIcon size={17} />}
              onClick={() => void connectDiscordOAuth()}
            >
              {busyDiscord ? 'Abrindo Discord…' : 'Conectar conta do Discord'}
            </EnhancedMorphButton>
          </div>
        )}

        <FeedbackLine feedback={discordFeedback} />

        <a
          href="https://discord.com/oauth2/authorize?client_id=1391245623965126808"
          target="_blank"
          rel="noopener noreferrer"
          style={{
            marginTop: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '12px 14px',
            borderRadius: radius,
            border: `1px solid ${tokens.outlineVariant}`,
            color: tokens.onSurface,
            textDecoration: 'none',
          }}
        >
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: '0.86rem', fontWeight: 800 }}>Adicionar o n²sac a um servidor</span>
            <span style={{ display: 'block', fontSize: '0.76rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>Avisos de nota direto no servidor da sua turma</span>
          </span>
          <ExternalLink size={18} color={tokens.onSurfaceVariant} />
        </a>
      </ExpressiveSegmentedCard>
      </div>
    </section>
  );
};

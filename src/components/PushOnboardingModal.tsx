import React, { useEffect, useState } from 'react';
import { Bell, Share, Smartphone } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { updateAccountFcmToken } from '../api/nsacClient';
import type { AccountProfileResponse } from '../api/types';
import { registerNativeFcmPush } from '../notifications/pushService';
import {
  detectWebPushEnvironment,
  getCurrentBrowserSubscription,
  preloadWebPushConfig,
  registerWebPush,
  type WebPushEnvironment,
} from '../notifications/webPushService';
import { useM3Theme } from '../theme/ThemeContext';
import { ExpressiveModal, ModalHeader } from './expressive/ExpressiveModal';
import { EnhancedMorphButton, IconShapeContainer } from './expressive/ExpressivePrimitives';
import { MorphingShapeIndicator } from './expressive/ShapeMorph';

const SEEN_KEY_PREFIX = 'n2sac_push_onboarding_seen_v1:';

function hasSeenOnboarding(accountId: number): boolean {
  try {
    return localStorage.getItem(`${SEEN_KEY_PREFIX}${accountId}`) === '1';
  } catch {
    return false;
  }
}

function markSeenOnboarding(accountId: number): void {
  try {
    localStorage.setItem(`${SEEN_KEY_PREFIX}${accountId}`, '1');
  } catch {
    // ignore storage errors
  }
}

interface PushOnboardingModalProps {
  /** True only when no higher-priority modal (consent, grade reveal, etc.) is open. */
  canPresent: boolean;
  accountId: number;
  token: string;
  accountProfile: AccountProfileResponse | null;
  onProfileUpdated: (profile: AccountProfileResponse) => void;
}

/**
 * First-login prompt inviting the student to activate push notifications on this device.
 * - Android APK / Desktop / Android Browser / iOS PWA: 1-tap activation (gesture-safe).
 * - iOS Safari Tab: step-by-step "Adicionar à Tela de Início" guide (STRICTLY iOS-only; never shown on Android).
 */
export const PushOnboardingModal: React.FC<PushOnboardingModalProps> = ({
  canPresent,
  accountId,
  token,
  accountProfile,
  onProfileUpdated,
}) => {
  const { tokens, isMaterialYou } = useM3Theme();
  const [eligible, setEligible] = useState(false);
  const [env, setEnv] = useState<WebPushEnvironment>(() => detectWebPushEnvironment());
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!accountProfile) return;
    if (hasSeenOnboarding(accountId)) {
      setEligible(false);
      return;
    }

    const isNative = Capacitor.isNativePlatform();
    if (isNative) {
      if (accountProfile.has_fcm_token) {
        markSeenOnboarding(accountId);
        setEligible(false);
      } else {
        setEnv(detectWebPushEnvironment());
        setEligible(true);
      }
      return;
    }

    let cancelled = false;
    const detected = detectWebPushEnvironment();
    setEnv(detected);

    // Only prompt on web if we can either subscribe directly (`ready`) or show the iOS A2HS guide (`ios_needs_a2hs`).
    if (detected.status !== 'ready' && detected.status !== 'ios_needs_a2hs') {
      setEligible(false);
      return;
    }

    void (async () => {
      const [cfg, existingSub] = await Promise.all([
        preloadWebPushConfig(token),
        getCurrentBrowserSubscription(),
      ]);
      if (cancelled) return;
      if (!cfg.enabled) {
        setEligible(false);
        return;
      }
      if (existingSub && Notification.permission === 'granted') {
        markSeenOnboarding(accountId);
        setEligible(false);
        return;
      }
      setEligible(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [accountId, accountProfile, token]);

  const dismiss = () => {
    markSeenOnboarding(accountId);
    setEligible(false);
  };

  const activate = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (Capacitor.isNativePlatform()) {
        const fcmToken = await registerNativeFcmPush(token);
        if (!fcmToken) throw new Error('O Android não liberou as notificações.');
        const updated = await updateAccountFcmToken(token, fcmToken);
        onProfileUpdated(updated);
      } else {
        await registerWebPush(token);
      }
      markSeenOnboarding(accountId);
      setEligible(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível ativar as notificações agora.');
    } finally {
      setBusy(false);
    }
  };

  const isIosGuide = !Capacitor.isNativePlatform() && env.status === 'ios_needs_a2hs';
  const open = canPresent && eligible;
  const radius = isMaterialYou ? 20 : 14;

  if (!open) return null;

  return (
    <ExpressiveModal
      ariaLabel={isIosGuide ? 'Notificações no Safari' : 'Ativar notificações'}
      onClose={dismiss}
      maxWidth={420}
    >
      {(close) => (
        <>
          <ModalHeader
            eyebrow={isIosGuide ? 'iPhone / iPad' : 'Alertas do n²sac'}
            title={isIosGuide ? 'Notificações no Safari' : 'Ativar notificações'}
            onClose={() => close()}
            icon={
              <IconShapeContainer
                size={44}
                containerColor={tokens.primaryContainer}
                contentColor={tokens.onPrimaryContainer}
              >
                {isIosGuide ? <Smartphone size={20} /> : <Bell size={20} />}
              </IconShapeContainer>
            }
          />

          <div style={{ padding: '4px 20px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <p style={{ margin: 0, fontSize: '0.86rem', color: tokens.onSurfaceVariant, lineHeight: 1.45 }}>
              {isIosGuide
                ? 'No iOS, o Safari só libera avisos quando o n²sac está na Tela de Início.'
                : 'Receba alertas na hora quando sair nota nova, anúncio da turma ou mensagem.'}
            </p>

            {isIosGuide ? (
              <div
                style={{
                  padding: '14px 16px',
                  borderRadius: radius,
                  backgroundColor: tokens.surfaceContainerHigh,
                  color: tokens.onSurface,
                  fontSize: '0.84rem',
                  lineHeight: 1.5,
                }}
              >
                <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <li>
                    Toque no botão <strong>Compartilhar</strong>{' '}
                    <Share size={14} style={{ verticalAlign: '-2px' }} /> na barra do Safari.
                  </li>
                  <li>
                    Toque em <strong>Adicionar à Tela de Início</strong> e confirme.
                  </li>
                  <li>
                    Abra o <strong>n²sac</strong> pelo novo ícone na Tela de Início e ative as notificações.
                  </li>
                </ol>
              </div>
            ) : (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: radius,
                  backgroundColor: tokens.surfaceContainerHigh,
                  color: tokens.onSurfaceVariant,
                  fontSize: '0.82rem',
                  lineHeight: 1.45,
                }}
              >
                Você pode personalizar quais avisos quer receber (notas, anúncios da turma, chat ou amigos) a qualquer momento em <strong>Configurações → Notificações</strong>.
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                style={{
                  padding: '10px 14px',
                  borderRadius: 14,
                  backgroundColor: tokens.errorContainer,
                  color: tokens.onErrorContainer,
                  fontSize: '0.8rem',
                  fontWeight: 600,
                }}
              >
                {errorMsg}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {isIosGuide ? (
                <EnhancedMorphButton size="md" variant="filled" fullWidth onClick={() => close()}>
                  Entendi
                </EnhancedMorphButton>
              ) : (
                <>
                  <EnhancedMorphButton
                    size="md"
                    variant="filled"
                    fullWidth
                    disabled={busy}
                    icon={busy ? <MorphingShapeIndicator size={16} label="Ativando" /> : <Bell size={16} />}
                    onClick={() => void activate()}
                  >
                    {busy ? 'Ativando…' : 'Ativar notificações'}
                  </EnhancedMorphButton>
                  <EnhancedMorphButton size="md" variant="outlined" fullWidth disabled={busy} onClick={() => close()}>
                    Agora não
                  </EnhancedMorphButton>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </ExpressiveModal>
  );
};

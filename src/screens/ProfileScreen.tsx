import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { BadgeCheck, Camera, Check, ExternalLink, LogOut, Image as ImageIcon, ShieldCheck } from 'lucide-react';
import {
  fetchUserProfile,
  loadCachedUserProfile,
  startGoogleNameOAuth,
  updateUserProfile,
  verifyGoogleOfficialName,
  type UserProfileData,
} from '../api/nsacClient';
import { openExternalUrl, preopenTabForWeb } from '../platform/openExternal';
import type {
  AccountProfileResponse,
  ProfileThemePayload,
  RankingPreferences,
} from '../api/types';
import { useM3Theme } from '../theme/ThemeContext';
import {
  APERTURE_PALETTE_PRESETS,
  MONET_SCHEME_OPTIONS,
} from '../theme/materialYou';
import { loadSavedMonetPresets } from '../theme/savedPresets';
import { ScopedProfileTheme, useScopedProfileTokens } from '../theme/ScopedProfileTheme';
import {
  EnhancedConnectedButtonGroup,
  EnhancedMorphButton,
  ExpressiveSegmentedCard,
  ExpressiveSwitch,
} from '../components/expressive/ExpressivePrimitives';
import { Expandable } from '../components/expressive/Expandable';
import {
  loadProfileAccentSource,
  loadProfileMediaThemes,
  PROFILE_AVATAR_PRESET_ID,
  PROFILE_BANNER_PRESET_ID,
  saveProfileAccentSource,
  subscribeProfileMediaThemes,
  syncProfileMediaThemeFromDataUrl,
  type ProfileAccentSource,
  type ProfileMediaThemesStore,
} from '../theme/profileMediaThemes';
import { MorphingShapeIndicator } from '../components/expressive/ShapeMorph';
import { useMinimumBusy } from '../theme/motion';
import { PrivacySettingsCard } from '../components/PrivacySettingsCard';
import { ProfileConnectionsCard } from '../components/profile/ProfileConnectionsCard';
import { GoogleVerifiedTag } from '../components/profile/BrandIcons';
import { SocialHubCard } from '../components/social/SocialHubCard';
import { compressImageToDataUrl } from '../utils/imageCompress';
import {
  PrivacyDataTransparencyModal,
  TransparencyTriggerButton,
} from '../components/TransparencyModal';

export function extractFirstNameFromEmail(email?: string | null): string {
  if (!email) return 'Aluno';
  const local = email.split('@')[0]?.trim() ?? '';
  const parts = local
    .split(/[._-]/)
    .map((p) => p.replace(/\d+$/, '').trim())
    .filter(Boolean);
  if (parts.length === 0) return 'Aluno';
  const fmt = (s: string) =>
    s.length === 1 ? `${s.toUpperCase()}.` : s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  if (parts[0]!.length <= 2 && parts.length > 1) {
    return parts.map(fmt).join(' ');
  }
  return parts.map(fmt).join(' ');
}

export const ProfileScreen: React.FC<{
  token: string;
  accountId: number;
  accountProfile: AccountProfileResponse | null;
  detectedClassCode: string | null;
  onLogout: () => void;
  refreshSignal?: number;
  onRefreshingChange?: (busy: boolean) => void;
  rankingPreferences?: RankingPreferences | null;
  onRankingPreferencesUpdated?: (prefs: RankingPreferences) => void;
}> = ({
  token,
  accountId,
  accountProfile,
  detectedClassCode,
  onLogout,
  refreshSignal = 0,
  onRefreshingChange,
  rankingPreferences,
  onRankingPreferencesUpdated,
}) => {
  const {
    tokens,
    isMaterialYou,
    effectiveSeedHex,
    effectiveStyle,
    settings,
    systemDynamicColor,
  } = useM3Theme();
  const initialCached = useMemo(() => loadCachedUserProfile(accountId), [accountId]);
  const [profile, setProfile] = useState<UserProfileData | null>(initialCached);
  const [displayName, setDisplayName] = useState(initialCached?.display_name ?? '');
  const [bio, setBio] = useState(initialCached?.bio ?? '');
  const [themeEnabled, setThemeEnabled] = useState<boolean>(() => {
    if (typeof initialCached?.theme_enabled === 'boolean') return initialCached.theme_enabled;
    return Boolean(initialCached?.profile_theme || initialCached?.accent_hex);
  });
  const [accentSource, setAccentSource] = useState<ProfileAccentSource>(() => {
    const serverSrc = initialCached?.theme_source;
    if (serverSrc === 'banner' || serverSrc === 'avatar' || serverSrc === 'theme') return serverSrc;
    return loadProfileAccentSource();
  });
  const [allowThemeCopy, setAllowThemeCopy] = useState<boolean>(
    () => initialCached?.allow_theme_copy ?? true
  );
  const [mediaThemes, setMediaThemes] = useState<ProfileMediaThemesStore>(() => loadProfileMediaThemes());
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialCached?.avatar_data_url ?? null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(initialCached?.banner_data_url ?? null);

  // Progressive 3-stage below-the-fold hydration so clicking the Profile tab paints the
  // Hero + Edit form on frame 0 with minimal DOM nodes and zero LongTask:
  //   Stage 0: Hero + Edit Profile form
  //   Stage 1 (next rAF): Connections + Social Hub + background profile refresh
  //   Stage 2 (idle / 2nd rAF): PrivacySettingsCard + Transparency banner + Logout
  const [hydrateStage, setHydrateStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    let cancelled = false;
    let raf2 = 0;
    let idleId: number | null = null;
    let timer = 0;
    const raf1 = requestAnimationFrame(() => {
      if (cancelled) return;
      startTransition(() => setHydrateStage(1));
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        const finish = () => {
          if (!cancelled) startTransition(() => setHydrateStage(2));
        };
        if (typeof window.requestIdleCallback === 'function') {
          idleId = window.requestIdleCallback(finish, { timeout: 120 });
        } else {
          timer = window.setTimeout(finish, 32);
        }
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (timer) window.clearTimeout(timer);
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, []);

  useEffect(() => {
    if (hydrateStage < 1) return;
    return subscribeProfileMediaThemes(() => {
      setMediaThemes(loadProfileMediaThemes());
    });
  }, [hydrateStage]);

  useEffect(() => {
    if (hydrateStage < 1) return;
    void syncProfileMediaThemeFromDataUrl('avatar', avatarUrl);
  }, [avatarUrl, hydrateStage]);

  useEffect(() => {
    if (hydrateStage < 1) return;
    void syncProfileMediaThemeFromDataUrl('banner', bannerUrl);
  }, [bannerUrl, hydrateStage]);

  const currentThemeName = useMemo(() => {
    const saved = loadSavedMonetPresets().find((p) => p.id === settings.presetId);
    if (saved?.name?.trim()) return saved.name.trim().slice(0, 32);
    const builtin = APERTURE_PALETTE_PRESETS.find((p) => p.id === settings.presetId);
    if (builtin?.label) return builtin.label.slice(0, 32);
    if (settings.presetId === PROFILE_BANNER_PRESET_ID) return 'Banner';
    if (settings.presetId === PROFILE_AVATAR_PRESET_ID) return 'Foto de perfil';
    if (settings.useSystemDynamicColor && systemDynamicColor?.seedHex) return 'Cores do sistema';
    const styleOption = MONET_SCHEME_OPTIONS.find((o) => o.id === effectiveStyle);
    return (styleOption?.label ?? 'Meu tema').slice(0, 32);
  }, [settings.presetId, settings.useSystemDynamicColor, systemDynamicColor?.seedHex, effectiveStyle]);

  const activeProfileTheme = useMemo<ProfileThemePayload | null>(() => {
    if (!themeEnabled) return null;
    if (accentSource === 'banner') {
      return {
        v: 1,
        name: 'Banner',
        seed_hex: (mediaThemes.banner?.seedHex ?? effectiveSeedHex).toUpperCase(),
        palette_style: 'fidelity',
        contrast_level: 0,
        chroma_scale: 1,
        hue_shift: 0,
        tone_shift: 0,
        harmonize_grades: true,
      };
    }
    if (accentSource === 'avatar') {
      return {
        v: 1,
        name: 'Foto de perfil',
        seed_hex: (mediaThemes.avatar?.seedHex ?? effectiveSeedHex).toUpperCase(),
        palette_style: 'fidelity',
        contrast_level: 0,
        chroma_scale: 1,
        hue_shift: 0,
        tone_shift: 0,
        harmonize_grades: true,
      };
    }
    return {
      v: 1,
      name: currentThemeName,
      seed_hex: effectiveSeedHex.toUpperCase(),
      palette_style: effectiveStyle,
      contrast_level: settings.contrastLevel,
      chroma_scale: settings.monetChromaScale,
      hue_shift: settings.monetHueShift,
      tone_shift: settings.monetToneShift,
      harmonize_grades: settings.monetHarmonizeGrades,
    };
  }, [
    themeEnabled,
    accentSource,
    mediaThemes.banner?.seedHex,
    mediaThemes.avatar?.seedHex,
    effectiveSeedHex,
    effectiveStyle,
    currentThemeName,
    settings.contrastLevel,
    settings.monetChromaScale,
    settings.monetHueShift,
    settings.monetToneShift,
    settings.monetHarmonizeGrades,
  ]);

  const { tokens: previewThemeTokens } = useScopedProfileTokens(activeProfileTheme);
  const [saving, setSaving] = useState(false);
  const showSaving = useMinimumBusy(saving);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [showPrivacyTransparency, setShowPrivacyTransparency] = useState(false);
  const onRefreshingChangeRef = useRef(onRefreshingChange);
  onRefreshingChangeRef.current = onRefreshingChange;

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const fallbackFirstName = extractFirstNameFromEmail(accountProfile?.nsac_email);
  const mediaRestriction = profile?.restrictions?.find((r) => r.kind === 'media') ?? null;
  const textRestriction = profile?.restrictions?.find((r) => r.kind === 'text') ?? null;
  const restrictionText = (r: { until: string | null; permanent: boolean }, what: string) =>
    r.permanent || !r.until
      ? `Por denúncias repetidas da comunidade, você não pode mais alterar ${what}.`
      : `Por denúncias da comunidade, ${what} foi removido e só pode ser alterado depois de ${new Date(r.until).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`;

  useEffect(() => {
    if (hydrateStage < 1) return;
    let cancelled = false;
    onRefreshingChangeRef.current?.(true);
    void (async () => {
      try {
        const data = await fetchUserProfile(token);
        if (cancelled) return;
        setProfile((prev) =>
          prev &&
          JSON.stringify(prev.restrictions ?? []) === JSON.stringify(data.restrictions ?? []) &&
          prev.display_name === data.display_name &&
          prev.bio === data.bio &&
          prev.accent_hex === data.accent_hex &&
          prev.theme_enabled === data.theme_enabled &&
          prev.theme_source === data.theme_source &&
          prev.allow_theme_copy === data.allow_theme_copy &&
          prev.theme_copies_count === data.theme_copies_count &&
          JSON.stringify(prev.profile_theme ?? null) === JSON.stringify(data.profile_theme ?? null) &&
          JSON.stringify(prev.tags ?? []) === JSON.stringify(data.tags ?? []) &&
          prev.avatar_data_url === data.avatar_data_url &&
          prev.banner_data_url === data.banner_data_url &&
          prev.verified_official_name === data.verified_official_name &&
          prev.official_name_needs_verification === data.official_name_needs_verification &&
          prev.google_oauth_client_id === data.google_oauth_client_id
            ? prev
            : data
        );
        setDisplayName((prev) => (prev === (data.display_name ?? '') ? prev : (data.display_name ?? '')));
        setBio((prev) => (prev === (data.bio ?? '') ? prev : (data.bio ?? '')));
        const nextEnabled =
          typeof data.theme_enabled === 'boolean'
            ? data.theme_enabled
            : Boolean(data.profile_theme || data.accent_hex);
        setThemeEnabled((prev) => (prev === nextEnabled ? prev : nextEnabled));
        if (
          data.theme_source === 'banner' ||
          data.theme_source === 'avatar' ||
          data.theme_source === 'theme'
        ) {
          setAccentSource(data.theme_source);
          saveProfileAccentSource(data.theme_source);
        }
        if (typeof data.allow_theme_copy === 'boolean') {
          setAllowThemeCopy(data.allow_theme_copy);
        }
        setAvatarUrl((prev) => (prev === data.avatar_data_url ? prev : data.avatar_data_url));
        setBannerUrl((prev) => (prev === data.banner_data_url ? prev : data.banner_data_url));
      } catch {
        // fallback gracefully if server is updating
      } finally {
        if (!cancelled) {
          onRefreshingChangeRef.current?.(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      onRefreshingChangeRef.current?.(false);
    };
  }, [token, refreshSignal, hydrateStage]);

  const handlePickAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 256, 256, 0.82);
      setAvatarUrl(dataUrl);
      setStatusMsg(null);
    } catch {
      setStatusMsg('Não foi possível processar a foto de perfil.');
    }
  };

  const handlePickBanner = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 1080, 360, 0.8);
      setBannerUrl(dataUrl);
      setStatusMsg(null);
    } catch {
      setStatusMsg('Não foi possível processar o banner.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      const updated = await updateUserProfile(token, {
        display_name: displayName.trim() || null,
        bio: bio.trim() || null,
        accent_hex: activeProfileTheme ? activeProfileTheme.seed_hex : null,
        theme_enabled: themeEnabled,
        theme_source: themeEnabled ? accentSource : null,
        profile_theme: activeProfileTheme,
        allow_theme_copy: allowThemeCopy,
        avatar_data_url: avatarUrl,
        banner_data_url: bannerUrl,
      });
      setProfile(updated);
      // The server re-encodes new images: keep its version so the next save sends it unchanged.
      if (typeof updated.theme_enabled === 'boolean') {
        setThemeEnabled(updated.theme_enabled);
      }
      if (
        updated.theme_source === 'banner' ||
        updated.theme_source === 'avatar' ||
        updated.theme_source === 'theme'
      ) {
        setAccentSource(updated.theme_source);
        saveProfileAccentSource(updated.theme_source);
      }
      if (typeof updated.allow_theme_copy === 'boolean') {
        setAllowThemeCopy(updated.allow_theme_copy);
      }
      setAvatarUrl(updated.avatar_data_url);
      setBannerUrl(updated.banner_data_url);
      setStatusMsg('Perfil salvo com sucesso!');
    } catch (err) {
      setStatusMsg(err instanceof Error && err.message ? err.message : 'Erro ao salvar perfil. Tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  const shownName =
    displayName.trim() || profile?.first_name || fallbackFirstName;

  const mediaRestrictionRef = useRef(mediaRestriction);
  mediaRestrictionRef.current = mediaRestriction;

  const handlePickBannerTrigger = useCallback(() => {
    const r = mediaRestrictionRef.current;
    if (r) {
      setStatusMsg(restrictionText(r, 'sua foto e banner'));
    } else {
      bannerInputRef.current?.click();
    }
  }, []);

  const handlePickAvatarTrigger = useCallback(() => {
    const r = mediaRestrictionRef.current;
    if (r) {
      setStatusMsg(restrictionText(r, 'sua foto e banner'));
    } else {
      avatarInputRef.current?.click();
    }
  }, []);

  const handleGoogleVerified = useCallback((updated: UserProfileData) => {
    setProfile(updated);
    setStatusMsg(`Nome oficial confirmado via Google: ${updated.verified_official_name ?? updated.first_name}`);
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Hidden file inputs */}
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={(e) => void handlePickAvatar(e)}
          />
          <input
            ref={bannerInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={(e) => void handlePickBanner(e)}
          />

          {(mediaRestriction || textRestriction) && (
            <div
              role="alert"
              style={{
                padding: '14px 16px',
                borderRadius: isMaterialYou ? 20 : 12,
                backgroundColor: tokens.errorContainer,
                color: tokens.onErrorContainer,
                fontSize: '0.84rem',
                fontWeight: 600,
                lineHeight: 1.45,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {mediaRestriction && <span>{restrictionText(mediaRestriction, 'sua foto e banner')}</span>}
              {textRestriction && <span>{restrictionText(textRestriction, 'seu nome de exibição e bio')}</span>}
            </div>
          )}

          {/* Banner + Avatar Hero Card (live adaptive preview in viewer's current Light/Dark/AMOLED mode) */}
          <ScopedProfileTheme theme={activeProfileTheme}>
            <ProfileHeroCard
              bannerUrl={bannerUrl}
              avatarUrl={avatarUrl}
              shownName={shownName}
              detectedClassCode={detectedClassCode}
              profile={profile}
              nsacEmail={accountProfile?.nsac_email ?? ''}
              bio={bio}
              onPickBanner={handlePickBannerTrigger}
              onPickAvatar={handlePickAvatarTrigger}
            />
          </ScopedProfileTheme>

          {/* Official Institutional Name Verification via Google (@unesp.br) — disappears once verified */}
          {!profile?.verified_official_name && (
            <GoogleOfficialNameCard
              token={token}
              nsacEmail={accountProfile?.nsac_email ?? null}
              profile={profile}
              deferEffects={hydrateStage < 1}
              onVerified={handleGoogleVerified}
            />
          )}

          {/* Edit Profile Form */}
          <ExpressiveSegmentedCard index={0} total={1} style={{ padding: '20px 22px' }}>
            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: tokens.onSurfaceVariant, marginBottom: 6, textTransform: 'uppercase' }}>
                  Nome de Exibição (padrão: {profile?.first_name ?? fallbackFirstName})
                </label>
                <input
                  type="text"
                  maxLength={48}
                  placeholder={profile?.first_name ?? fallbackFirstName}
                  value={displayName}
                  disabled={Boolean(textRestriction)}
                  onChange={(e) => setDisplayName(e.target.value)}
                  style={{
                    width: '100%',
                    height: 42,
                    padding: '0 14px',
                    borderRadius: 12,
                    border: `1px solid ${tokens.outlineVariant}`,
                    backgroundColor: tokens.surfaceContainerLowest,
                    color: tokens.onSurface,
                    fontSize: '0.9rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: tokens.onSurfaceVariant, marginBottom: 6, textTransform: 'uppercase' }}>
                  Bio
                </label>
                <textarea
                  rows={3}
                  maxLength={240}
                  placeholder="Conte um pouco sobre você, seu curso ou metas no CTI..."
                  value={bio}
                  disabled={Boolean(textRestriction)}
                  onChange={(e) => setBio(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: 12,
                    border: `1px solid ${tokens.outlineVariant}`,
                    backgroundColor: tokens.surfaceContainerLowest,
                    color: tokens.onSurface,
                    fontSize: '0.88rem',
                    resize: 'vertical',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: isMaterialYou ? 18 : 12,
                  backgroundColor: tokens.surfaceContainer,
                  border: `1px solid ${tokens.outlineVariant}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 700, color: tokens.onSurface, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span>Tema no perfil (visível para colegas)</span>
                      {themeEnabled && activeProfileTheme && (
                        <span
                          aria-label="Prévia da paleta do perfil"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}
                        >
                          {[
                            previewThemeTokens.primary,
                            previewThemeTokens.secondary,
                            previewThemeTokens.tertiary,
                          ].map((swatch, idx) => (
                            <span
                              key={idx}
                              style={{
                                width: 11,
                                height: 11,
                                borderRadius: 999,
                                backgroundColor: swatch,
                                border: `1px solid ${tokens.outlineVariant}`,
                                display: 'inline-block',
                              }}
                            />
                          ))}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>
                      {themeEnabled
                        ? 'Adaptado automaticamente ao modo Claro, Escuro e AMOLED de quem visita.'
                        : 'Desativado • Seu perfil usa o estilo neutro padrão.'}
                    </div>
                  </div>
                  <ExpressiveSwitch
                    checked={themeEnabled}
                    onChange={(checked) => setThemeEnabled(checked)}
                  />
                </div>

                <Expandable open={themeEnabled}>
                  <div style={{ paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: '0.72rem', fontWeight: 700, color: tokens.onSurfaceVariant, textTransform: 'uppercase' }}>
                        Origem do tema do perfil
                      </div>
                      <EnhancedConnectedButtonGroup<ProfileAccentSource>
                        wrap
                        value={accentSource}
                        onChange={(nextSource) => {
                          setAccentSource(nextSource);
                          saveProfileAccentSource(nextSource);
                        }}
                        options={[
                          { value: 'banner', label: 'Banner' },
                          { value: 'avatar', label: 'Foto de perfil' },
                          { value: 'theme', label: 'Meu tema atual' },
                        ]}
                      />
                      {accentSource === 'banner' && !mediaThemes.banner && (
                        <div style={{ fontSize: '0.72rem', color: tokens.onSurfaceVariant }}>
                          Adicione um banner acima para extrair o tema automaticamente (usando seu tema atual enquanto isso).
                        </div>
                      )}
                      {accentSource === 'avatar' && !mediaThemes.avatar && (
                        <div style={{ fontSize: '0.72rem', color: tokens.onSurfaceVariant }}>
                          Adicione uma foto de perfil acima para extrair o tema automaticamente (usando seu tema atual enquanto isso).
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        borderTop: `1px solid ${tokens.outlineVariant}`,
                        paddingTop: 10,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '0.8rem', fontWeight: 700, color: tokens.onSurface }}>
                          Permitir que colegas testem e salvem meu tema
                        </div>
                        <div style={{ fontSize: '0.72rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>
                          {(profile?.theme_copies_count ?? 0) > 0
                            ? `${profile!.theme_copies_count} ${profile!.theme_copies_count === 1 ? 'colega adotou' : 'colegas adotaram'} seu tema.`
                            : allowThemeCopy
                              ? 'Colegas podem experimentar e salvar sua paleta em Meus designs.'
                              : 'Seu perfil exibe o tema, mas o botão de testar/salvar fica oculto.'}
                        </div>
                      </div>
                      <ExpressiveSwitch
                        checked={allowThemeCopy}
                        onChange={(checked) => setAllowThemeCopy(checked)}
                      />
                    </div>
                  </div>
                </Expandable>
              </div>

              {statusMsg && (
                <div style={{ fontSize: '0.8rem', fontWeight: 600, color: tokens.primary }}>
                  {statusMsg}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <EnhancedMorphButton
                  type="submit"
                  variant="filled"
                  size="md"
                  disabled={showSaving}
                  icon={showSaving ? <MorphingShapeIndicator size={16} label="Salvando perfil" /> : <Check size={15} />}
                >
                  {showSaving ? 'Salvando...' : 'Salvar Perfil'}
                </EnhancedMorphButton>
              </div>
            </form>
          </ExpressiveSegmentedCard>
      </div>

      {hydrateStage >= 1 && (
        <>
          <ProfileConnectionsCard token={token} refreshSignal={refreshSignal} />
          <SocialHubCard token={token} />
        </>
      )}

      {hydrateStage >= 2 && (
        <>
          <div style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 76px' }}>
            <PrivacySettingsCard
              token={token}
              refreshSignal={refreshSignal}
              initialPreferences={rankingPreferences}
              onPreferencesUpdated={onRankingPreferencesUpdated}
            />
          </div>

          {/* Contextual Data & Privacy Transparency Banner */}
          <ExpressiveSegmentedCard
            index={0}
            total={1}
            style={{
              padding: '14px 18px',
              contentVisibility: 'auto',
              containIntrinsicSize: 'auto 76px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: isMaterialYou ? 12 : 8,
                    backgroundColor: tokens.primaryContainer,
                    color: tokens.onPrimaryContainer,
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <ShieldCheck size={17} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: '0.88rem', color: tokens.onSurface }}>
                    Transparência & Uso de Dados
                  </div>
                  <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant, marginTop: 1 }}>
                    Veja como protegemos sua conta do NSAC, o que guardamos e o que o Modo Invisível bloqueia.
                  </div>
                </div>
              </div>
              <TransparencyTriggerButton
                label="Entender privacidade"
                onClick={() => setShowPrivacyTransparency(true)}
              />
            </div>
          </ExpressiveSegmentedCard>

          {showPrivacyTransparency && (
            <PrivacyDataTransparencyModal onClose={() => setShowPrivacyTransparency(false)} />
          )}

          {/* Mobile: logout lives at the end of the profile (desktop keeps it in the rail footer). */}
          <div className="mobile-only-btn" style={{ display: 'flex', justifyContent: 'center', paddingTop: 4 }}>
            <EnhancedMorphButton variant="error" size="md" fullWidth icon={<LogOut size={16} />} onClick={onLogout}>
              Sair da conta
            </EnhancedMorphButton>
          </div>
        </>
      )}
    </div>
  );
};

export const ProfileHeroCard: React.FC<{
  bannerUrl: string | null;
  avatarUrl: string | null;
  shownName: string;
  detectedClassCode: string | null;
  profile: UserProfileData | null;
  nsacEmail: string;
  bio: string;
  onPickBanner: () => void;
  onPickAvatar: () => void;
}> = React.memo(({
  bannerUrl,
  avatarUrl,
  shownName,
  detectedClassCode,
  profile,
  nsacEmail,
  bio,
  onPickBanner,
  onPickAvatar,
}) => {
  const { tokens, isMaterialYou } = useM3Theme();
  return (
    <div
      style={{
        borderRadius: isMaterialYou ? 28 : 16,
        overflow: 'hidden',
        backgroundColor: tokens.surfaceContainerLow,
        color: tokens.onSurface,
        border: `1px solid ${tokens.outlineVariant}`,
        transition: 'background-color 220ms ease, border-color 220ms ease',
      }}
    >
      {/* Banner */}
      <div
        onClick={onPickBanner}
        style={{
          position: 'relative',
          height: 140,
          cursor: 'pointer',
          background: bannerUrl
            ? `url(${bannerUrl}) center/cover no-repeat`
            : `linear-gradient(135deg, ${tokens.primaryContainer}, ${tokens.tertiaryContainer})`,
        }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPickBanner();
          }}
          style={{
            position: 'absolute',
            right: 12,
            bottom: 10,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '6px 12px',
            borderRadius: 999,
            border: '1px solid rgba(255,255,255,0.2)',
            backgroundColor: 'rgba(0,0,0,0.58)',
            color: '#FFFFFF',
            fontSize: '0.74rem',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          <ImageIcon size={13} />
          <span>Alterar banner</span>
        </button>
      </div>

      {/* Avatar + Name */}
      <div style={{ padding: '0 20px 20px', position: 'relative' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: -42, marginBottom: 12 }}>
          <div
            onClick={onPickAvatar}
            style={{
              position: 'relative',
              width: 84,
              height: 84,
              borderRadius: 999,
              border: `4px solid ${tokens.surfaceContainerLow}`,
              backgroundColor: tokens.primaryContainer,
              color: tokens.onPrimaryContainer,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              cursor: 'pointer',
              fontSize: '1.8rem',
              fontWeight: 800,
            }}
          >
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={shownName}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              shownName.charAt(0).toUpperCase()
            )}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                backgroundColor: 'rgba(0,0,0,0.28)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                opacity: 0.85,
              }}
            >
              <Camera size={18} color="#FFFFFF" />
            </div>
          </div>

          {detectedClassCode && (
            <span
              style={{
                padding: '5px 12px',
                borderRadius: 999,
                backgroundColor: tokens.primaryContainer,
                color: tokens.onPrimaryContainer,
                border: `1px solid ${tokens.outlineVariant}`,
                fontSize: '0.76rem',
                fontWeight: 800,
              }}
            >
              {detectedClassCode} • CTI UNESP
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, color: tokens.onSurface }}>
            {shownName}
          </h1>
          {Boolean(profile?.verified_official_name) && (
            <GoogleVerifiedTag officialName={profile?.verified_official_name} />
          )}
          {(profile?.tags ?? []).map((tg) => (
            <span
              key={tg.slug}
              title={tg.description}
              style={{
                padding: '2px 9px',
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
        <div style={{ fontSize: '0.8rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>
          {nsacEmail}
        </div>
        {bio.trim() && (
          <p style={{ margin: '10px 0 0', fontSize: '0.86rem', lineHeight: 1.5, color: tokens.onSurface }}>
            {bio}
          </p>
        )}
      </div>
    </div>
  );
});

interface GoogleIdClient {
  initialize: (cfg: {
    client_id: string;
    callback: (resp: { credential?: string }) => void;
    hosted_domain?: string;
    login_hint?: string;
    ux_mode?: 'popup' | 'redirect';
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: { theme?: string; size?: string; shape?: string; text?: string; locale?: string; width?: number }
  ) => void;
  prompt: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleIdClient;
      };
    };
  }
}

let gsiScriptPromise: Promise<void> | null = null;
function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gsiScriptPromise) return gsiScriptPromise;
  gsiScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Falha ao carregar Google Identity Services')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Falha ao carregar Google Identity Services'));
    document.head.appendChild(script);
  });
  return gsiScriptPromise;
}

const GoogleOfficialNameCard: React.FC<{
  token: string;
  nsacEmail: string | null;
  profile: UserProfileData | null;
  deferEffects?: boolean;
  onVerified: (updated: UserProfileData) => void;
}> = React.memo(({ token, nsacEmail, profile, deferEffects = false, onVerified }) => {
  const { tokens, isMaterialYou, effectiveIsDark } = useM3Theme();
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gsiReady, setGsiReady] = useState(false);
  const buttonHostRef = useRef<HTMLDivElement | null>(null);

  const isNative = Capacitor.isNativePlatform();
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const clientId =
    profile?.google_oauth_client_id?.trim() ||
    ((import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID as string | undefined)?.trim() || '');
  const verifiedName = profile?.verified_official_name?.trim() || null;
  const needsVerification = Boolean(profile?.official_name_needs_verification) && !verifiedName;

  // On Android native, reload profile when returning from Chrome after Google OAuth
  useEffect(() => {
    if (deferEffects || !isNative || verifiedName) return;
    let disposed = false;
    let listener: { remove: () => Promise<void> } | null = null;
    const refresh = () => {
      void fetchUserProfile(token)
        .then((fresh) => {
          if (!disposed && fresh.verified_official_name) {
            onVerified(fresh);
            setNoticeMsg(null);
          }
        })
        .catch(() => {});
    };
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) refresh();
    }).then((h) => {
      if (disposed) void h.remove();
      else listener = h;
    });
    return () => {
      disposed = true;
      window.removeEventListener('focus', onFocus);
      if (listener) void listener.remove();
    };
  }, [deferEffects, isNative, verifiedName, token, onVerified]);

  const handleNativeGoogleOAuth = async () => {
    setVerifying(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      // Check first if this account was already verified (e.g. just returned from Chrome or verified elsewhere)
      const fresh = await fetchUserProfile(token);
      if (fresh.verified_official_name?.trim()) {
        onVerified(fresh);
        return;
      }
      const preopened = preopenTabForWeb();
      try {
        const { authorize_url } = await startGoogleNameOAuth(token);
        const outcome = openExternalUrl(authorize_url, preopened);
        if (outcome === 'needs-apk-update') {
          setErrorMsg('Atualize o aplicativo Android para abrir o login do Google no navegador.');
          return;
        }
        setNoticeMsg('Conclua o login com sua conta @unesp.br no navegador e volte para o n²sac.');
      } catch (innerErr) {
        if (preopened && !preopened.closed) preopened.close();
        throw innerErr;
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível iniciar o login com o Google.');
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (deferEffects || isNative || verifiedName || !clientId) return;
    let cancelled = false;
    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled) return;
        const gsi = window.google?.accounts?.id;
        if (!gsi || !buttonHostRef.current) return;
        gsi.initialize({
          client_id: clientId,
          hosted_domain: 'unesp.br',
          login_hint: nsacEmail ?? undefined,
          ux_mode: 'popup',
          callback: (resp) => {
            if (!resp.credential) {
              setErrorMsg('Não recebemos a credencial do Google. Tente novamente.');
              return;
            }
            setVerifying(true);
            setErrorMsg(null);
            void verifyGoogleOfficialName(token, resp.credential)
              .then((updated) => {
                onVerified(updated);
              })
              .catch((err) => {
                setErrorMsg(
                  err instanceof Error
                    ? err.message
                    : 'Não foi possível confirmar o nome oficial com o Google.'
                );
              })
              .finally(() => {
                setVerifying(false);
              });
          },
        });
        buttonHostRef.current.innerHTML = '';
        gsi.renderButton(buttonHostRef.current, {
          theme: effectiveIsDark ? 'filled_black' : 'outline',
          size: 'large',
          shape: isMaterialYou ? 'pill' : 'rectangular',
          text: 'continue_with',
          locale: 'pt-BR',
        });
        setGsiReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Erro ao carregar login do Google.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [deferEffects, verifiedName, clientId, nsacEmail, token, onVerified, effectiveIsDark, isMaterialYou]);

  if (verifiedName) {
    return (
      <ExpressiveSegmentedCard index={0} total={1} style={{ padding: '14px 18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: isMaterialYou ? 12 : 8,
              backgroundColor: tokens.gradeSuccessContainer,
              color: tokens.onGradeSuccessContainer,
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <BadgeCheck size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: tokens.gradeSuccess, textTransform: 'uppercase' }}>
              Nome oficial confirmado via Google (@unesp.br)
            </div>
            <div style={{ fontSize: '0.92rem', fontWeight: 800, color: tokens.onSurface, marginTop: 1 }}>
              {verifiedName}
            </div>
          </div>
        </div>
      </ExpressiveSegmentedCard>
    );
  }

  return (
    <ExpressiveSegmentedCard
      index={0}
      total={1}
      style={{
        padding: '16px 18px',
        border: needsVerification ? `1px solid ${tokens.primary}` : undefined,
        backgroundColor: needsVerification ? tokens.primaryContainer + '28' : undefined,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: isMaterialYou ? 12 : 8,
            backgroundColor: tokens.primaryContainer,
            color: tokens.onPrimaryContainer,
            display: 'grid',
            placeItems: 'center',
            flexShrink: 0,
          }}
        >
          <ShieldCheck size={17} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: '0.9rem', color: tokens.onSurface }}>
            {needsVerification
              ? 'Seu e-mail institucional abrevia seu nome'
              : 'Confirmar nome oficial com Google (@unesp.br)'}
          </div>
          <div style={{ fontSize: '0.78rem', color: tokens.onSurfaceVariant, lineHeight: 1.45, marginTop: 2 }}>
            {needsVerification
              ? 'Confirme em 1 toque com sua conta Google da UNESP para puxar seu nome completo oficial automaticamente — sem precisar pedir aprovação manual.'
              : 'Use sua conta Google institucional (@unesp.br) para sincronizar seu nome oficial completo e acentuado no ranking e nas eleições da turma.'}
          </div>
        </div>
      </div>

      {clientId ? (
        isNative ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <EnhancedMorphButton
              variant="filled"
              size="md"
              fullWidth
              disabled={verifying}
              icon={<ExternalLink size={15} />}
              onClick={() => void handleNativeGoogleOAuth()}
            >
              {verifying ? 'Abrindo Google…' : 'Confirmar com Google (@unesp.br)'}
            </EnhancedMorphButton>
            {noticeMsg && (
              <div style={{ fontSize: '0.76rem', fontWeight: 600, color: tokens.primary }}>
                {noticeMsg}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div ref={buttonHostRef} style={{ minHeight: 40 }} />
            {!gsiReady && !errorMsg && (
              <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant }}>
                Carregando verificação do Google...
              </div>
            )}
            {verifying && (
              <div style={{ fontSize: '0.78rem', fontWeight: 600, color: tokens.primary }}>
                Validando conta @unesp.br com o Google...
              </div>
            )}
          </div>
        )
      ) : (
        <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant }}>
          Aguardando configuração de <code>GOOGLE_OAUTH_CLIENT_ID</code> no servidor para ativar a confirmação via Google.
        </div>
      )}

      {errorMsg && (
        <div style={{ fontSize: '0.78rem', fontWeight: 600, color: tokens.error, marginTop: 8 }}>
          {errorMsg}
        </div>
      )}
    </ExpressiveSegmentedCard>
  );
});

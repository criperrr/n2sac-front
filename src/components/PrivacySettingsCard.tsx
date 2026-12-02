import React, { useEffect, useState } from 'react';
import { Camera, ChevronDown, EyeOff, Globe, ShieldCheck, UserCheck, UserSearch, Users } from 'lucide-react';
import { fetchRankingPreferences, getCachedRankingPreferences, updatePrivacy } from '../api/nsacClient';
import type { RankingPreferences } from '../api/types';
import { useM3Theme } from '../theme/ThemeContext';
import { ExpressiveSegmentedCard } from './expressive/ExpressivePrimitives';
import { PrivacyToggle } from './PrivacyToggle';

/**
 * Account-wide exposure (Perfil tab):
 * - "Ser encontrado na busca": findable by name/e-mail even without showing the name in the ranking.
 * - "Modo invisível": never exposed anywhere — leaves the ranking, search, photo and public profile.
 */
export const PrivacySettingsCard: React.FC<{
  token: string;
  refreshSignal?: number;
  initialPreferences?: RankingPreferences | null;
  onPreferencesUpdated?: (prefs: RankingPreferences) => void;
}> = ({
  token,
  refreshSignal = 0,
  initialPreferences,
  onPreferencesUpdated,
}) => {
  const { tokens, isMaterialYou } = useM3Theme();
  const [prefs, setPrefs] = useState<RankingPreferences | null>(
    () => initialPreferences ?? getCachedRankingPreferences(token)
  );
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialPreferences) {
      setPrefs(initialPreferences);
    }
  }, [initialPreferences]);

  useEffect(() => {
    // Avoid duplicate mount fetches when App already hydrated preferences; still refresh on explicit pull-to-refresh
    // when rendered standalone (without parent-driven `initialPreferences`).
    if (refreshSignal === 0 && (initialPreferences || getCachedRankingPreferences(token))) {
      return;
    }
    if (refreshSignal > 0 && initialPreferences !== undefined) {
      return;
    }
    let cancelled = false;
    fetchRankingPreferences(token)
      .then((p) => {
        if (!cancelled) {
          setPrefs(p);
          onPreferencesUpdated?.(p);
        }
      })
      .catch(() => !cancelled && setError('Não foi possível carregar suas configurações de privacidade.'));
    return () => {
      cancelled = true;
    };
  }, [token, refreshSignal, initialPreferences, onPreferencesUpdated]);

  const save = async (patch: {
    discoverable?: boolean;
    invisible?: boolean;
    public_profile?: boolean;
    show_avatar?: boolean;
    show_followers_list?: boolean;
    show_following_list?: boolean;
  }) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await updatePrivacy(token, patch);
      setPrefs(updated);
      onPreferencesUpdated?.(updated);
    } catch {
      setError('Não foi possível salvar agora. Tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  const invisible = prefs?.invisible ?? false;
  const namedInRanking = Boolean(prefs?.opted_in && !prefs.hide_name);
  const findable = !invisible && (namedInRanking || Boolean(prefs?.discoverable));
  const publicProfile = !invisible && (namedInRanking || Boolean(prefs?.public_profile));
  const showAvatar = !invisible && Boolean(prefs?.show_avatar);
  const showFollowersList = prefs?.show_followers_list ?? true;
  const showFollowingList = prefs?.show_following_list ?? true;

  const statusBadge = invisible
    ? { label: 'Invisível', bg: tokens.errorContainer, fg: tokens.onErrorContainer }
    : publicProfile
      ? { label: 'Público', bg: tokens.primaryContainer, fg: tokens.onPrimaryContainer }
      : { label: 'Restrito', bg: tokens.surfaceContainerHigh, fg: tokens.onSurfaceVariant };

  return (
    <ExpressiveSegmentedCard index={0} total={1} style={{ padding: '16px 18px' }}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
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
              backgroundColor: invisible ? tokens.errorContainer : tokens.secondaryContainer,
              color: invisible ? tokens.onErrorContainer : tokens.onSecondaryContainer,
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <ShieldCheck size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, fontSize: '0.96rem', color: tokens.onSurface }}>
                Privacidade
              </span>
              {prefs && (
                <span
                  style={{
                    padding: '1px 7px',
                    borderRadius: 999,
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    backgroundColor: statusBadge.bg,
                    color: statusBadge.fg,
                  }}
                >
                  {statusBadge.label}
                </span>
              )}
            </div>
            <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant }}>
              {invisible
                ? 'Você não aparece no ranking, na busca nem com perfil público.'
                : findable
                  ? 'Outros alunos podem te encontrar na busca • toque para configurar'
                  : 'Ninguém te encontra na busca • toque para configurar'}
            </div>
          </div>
        </div>
        <ChevronDown
          size={18}
          color={tokens.onSurfaceVariant}
          className={`nsac-chevron-spin${expanded ? ' is-open' : ''}`}
          style={{ flexShrink: 0 }}
        />
      </button>

      <div data-no-size-morph className={`nsac-collapse${expanded ? ' is-open' : ''}`}>
        <div className="nsac-collapse-inner">
          <div style={{ paddingTop: 14 }}>
      <div style={{ display: 'grid', gap: 10 }}>
        <PrivacyToggle
          icon={<UserSearch size={18} />}
          title="Ser encontrado na busca"
          caption={
            invisible
              ? 'Indisponível no modo invisível'
              : namedInRanking
                ? 'Você já aparece porque mostra seu nome no ranking'
                : 'Por nome ou pelo seu e-mail completo'
          }
          checked={findable}
          disabled={!prefs || saving || invisible || namedInRanking}
          onChange={(next) => save({ discoverable: next })}
        />
        <PrivacyToggle
          icon={<Globe size={18} />}
          title="Perfil público"
          caption={
            invisible
              ? 'Indisponível no modo invisível'
              : namedInRanking
                ? 'Ativo automaticamente por estar visível no ranking'
                : 'Permite que colegas abram seu perfil fora do ranking'
          }
          checked={publicProfile}
          disabled={!prefs || saving || invisible || namedInRanking}
          onChange={(next) => save({ public_profile: next, discoverable: next ? true : undefined })}
        />
        <PrivacyToggle
          icon={<Camera size={18} />}
          title="Foto e banner visíveis para não-amigos"
          caption={
            invisible
              ? 'Indisponível no modo invisível'
              : 'Amigos sempre veem sua foto; ative para mostrar a todos no perfil'
          }
          checked={showAvatar}
          disabled={!prefs || saving || invisible}
          onChange={(next) => save({ show_avatar: next })}
        />
        <PrivacyToggle
          icon={<Users size={18} />}
          title="Mostrar lista de seguidores"
          caption="Permite que quem visitar seu perfil veja quem te segue"
          checked={showFollowersList}
          disabled={!prefs || saving || invisible}
          onChange={(next) => save({ show_followers_list: next })}
        />
        <PrivacyToggle
          icon={<UserCheck size={18} />}
          title="Mostrar quem eu sigo"
          caption="Permite que quem visitar seu perfil veja quem você segue"
          checked={showFollowingList}
          disabled={!prefs || saving || invisible}
          onChange={(next) => save({ show_following_list: next })}
        />
        <PrivacyToggle
          icon={<EyeOff size={18} />}
          title="Modo invisível"
          caption={
            invisible
              ? 'Ativo: fora do ranking, da busca e sem perfil público'
              : 'Sai do ranking e esconde você de toda a plataforma'
          }
          checked={invisible}
          disabled={!prefs || saving}
          onChange={(next) => save({ invisible: next })}
        />
      </div>

      {error && <div style={{ marginTop: 10, fontSize: '0.8rem', color: tokens.error }}>{error}</div>}
          </div>
        </div>
      </div>
    </ExpressiveSegmentedCard>
  );
};

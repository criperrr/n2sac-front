import React, { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bug,
  Check,
  Code2,
  CornerDownRight,
  Edit3,
  Eye,
  Image as ImageIcon,
  Lightbulb,
  Megaphone,
  MessageCircle,
  MessageSquareHeart,
  Pin,
  PinOff,
  Plus,
  Search,
  Send,
  Share2,
  SmilePlus,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useM3Theme } from '../../theme/ThemeContext';
import {
  createDevAnnouncement,
  createDevAnnouncementComment,
  deleteDevAnnouncement,
  deleteDevAnnouncementComment,
  fetchDevAnnouncementComments,
  fetchDevAnnouncements,
  markDevAnnouncementRead,
  NsacApiClientError,
  toggleDevAnnouncementCommentPin,
  toggleDevAnnouncementReaction,
  updateDevAnnouncement,
  voteDevAnnouncementPoll,
} from '../../api/nsacClient';
import type {
  DevAnnouncementComment,
  DevAnnouncementItem,
} from '../../api/types';
import {
  EnhancedMorphButton,
  ExpressiveSegmentedCard,
  IconShapeContainer,
  RevealNumber,
} from '../expressive/ExpressivePrimitives';
import { Expandable } from '../expressive/Expandable';
import { MorphingLoadingState, MorphingShapeIndicator } from '../expressive/ShapeMorph';
import { ProfileAvatar } from '../profile/ProfileAvatar';
import { useProfileViewer } from '../profile/ProfileViewer';
import { AnimatedImageLightbox } from './AnimatedImageLightbox';
import { openExternalUrl } from '../../platform/openExternal';

const DEV_TAGS = ['novidade', 'versão', 'correção', 'aviso', 'manutenção'] as const;
const QUICK_EMOJIS = ['👍', '❤️', '🔥', '🎉', '👀'] as const;
const EXTRA_EMOJIS = ['🚀', '💯', '🐛', '💡', '🫡', '👏', '⚡', '💜'] as const;

async function compressHighQualityImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const maxDim = 2048;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Falha ao preparar imagem.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const webp = canvas.toDataURL('image/webp', 0.92);
  if (webp.startsWith('data:image/webp')) return webp;
  return canvas.toDataURL('image/jpeg', 0.92);
}

function formatDatePt(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function isEditedPost(createdAt: string, updatedAt: string): boolean {
  const c = new Date(createdAt).getTime();
  const u = new Date(updatedAt).getTime();
  return Number.isFinite(c) && Number.isFinite(u) && u - c > 5000;
}

type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'link'; href: string }
  | { type: 'bold'; value: string }
  | { type: 'code'; value: string }
  | { type: 'italic'; value: string };

type ParsedLine =
  | { type: 'blank' }
  | { type: 'quote'; tokens: InlineToken[] }
  | { type: 'bullet'; tokens: InlineToken[] }
  | { type: 'paragraph'; tokens: InlineToken[] };

type ParsedBlock =
  | { type: 'code'; code: string }
  | { type: 'lines'; lines: ParsedLine[] };

function tokenizeInline(line: string): InlineToken[] {
  const tokenRegex = /(https?:\/\/[^\s)]+)|(\*\*[^*]+\*\*)|(`[^`]+`)|(\*[^*\n]+\*)/g;
  const out: InlineToken[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      out.push({ type: 'text', value: line.slice(lastIdx, match.index) });
    }
    const token = match[0];
    if (match[1]) {
      out.push({ type: 'link', href: match[1] });
    } else if (match[2]) {
      out.push({ type: 'bold', value: token.slice(2, -2) });
    } else if (match[3]) {
      out.push({ type: 'code', value: token.slice(1, -1) });
    } else if (match[4]) {
      out.push({ type: 'italic', value: token.slice(1, -1) });
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < line.length) {
    out.push({ type: 'text', value: line.slice(lastIdx) });
  }
  return out;
}

function parseDevRichBody(text: string): ParsedBlock[] {
  const rawBlocks = text.split(/(```[\s\S]*?```)/g);
  return rawBlocks.map((block): ParsedBlock => {
    if (block.startsWith('```') && block.endsWith('```')) {
      return {
        type: 'code',
        code: block.slice(3, -3).replace(/^[a-zA-Z0-9_-]*\n/, ''),
      };
    }
    const lines = block.split('\n').map((line): ParsedLine => {
      const trimmed = line.trim();
      if (!trimmed) return { type: 'blank' };
      if (trimmed.startsWith('> ')) {
        return { type: 'quote', tokens: tokenizeInline(trimmed.slice(2)) };
      }
      if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
        return { type: 'bullet', tokens: tokenizeInline(trimmed.slice(2)) };
      }
      return { type: 'paragraph', tokens: tokenizeInline(line) };
    });
    return { type: 'lines', lines };
  });
}

/** Lightweight rich renderer for dev posts: fenced code blocks, callouts, lists, bold, italic, inline code, URLs. */
export const DevRichBody: React.FC<{ text: string; color: string; accentColor: string; surfaceBg: string }> = memo(
  ({ text, color, accentColor, surfaceBg }) => {
    const parsedBlocks = useMemo(() => parseDevRichBody(text), [text]);

    const renderTokens = (inlineTokens: InlineToken[], keyPrefix: string): React.ReactNode[] =>
      inlineTokens.map((tok, idx) => {
        if (tok.type === 'text') return tok.value;
        if (tok.type === 'link') {
          const href = tok.href;
          return (
            <a
              key={`${keyPrefix}-a-${idx}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                void openExternalUrl(href);
              }}
              style={{
                color: accentColor,
                textDecoration: 'underline',
                textUnderlineOffset: 3,
                fontWeight: 600,
                wordBreak: 'break-all',
              }}
            >
              {href}
            </a>
          );
        }
        if (tok.type === 'bold') {
          return (
            <strong key={`${keyPrefix}-b-${idx}`} style={{ fontWeight: 700 }}>
              {tok.value}
            </strong>
          );
        }
        if (tok.type === 'code') {
          return (
            <code
              key={`${keyPrefix}-c-${idx}`}
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: '0.82em',
                padding: '1px 5px',
                borderRadius: 6,
                backgroundColor: surfaceBg,
                color: accentColor,
              }}
            >
              {tok.value}
            </code>
          );
        }
        return <em key={`${keyPrefix}-i-${idx}`}>{tok.value}</em>;
      });

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.9rem', lineHeight: 1.56, color }}>
        {parsedBlocks.map((block, bIdx) => {
          if (block.type === 'code') {
            return (
              <pre
                key={`cb-${bIdx}`}
                style={{
                  margin: '4px 0',
                  padding: '10px 12px',
                  borderRadius: 12,
                  backgroundColor: surfaceBg,
                  overflowX: 'auto',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: '0.79rem',
                  lineHeight: 1.45,
                }}
              >
                <code>{block.code}</code>
              </pre>
            );
          }

          return (
            <div key={`tx-${bIdx}`} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {block.lines.map((line, lIdx) => {
                if (line.type === 'blank') return <div key={lIdx} style={{ height: 4 }} />;
                if (line.type === 'quote') {
                  return (
                    <blockquote
                      key={lIdx}
                      style={{
                        margin: '3px 0',
                        padding: '6px 10px',
                        borderLeft: `3px solid ${accentColor}`,
                        backgroundColor: surfaceBg,
                        borderRadius: '0 10px 10px 0',
                        fontSize: '0.86rem',
                      }}
                    >
                      {renderTokens(line.tokens, `${bIdx}-${lIdx}`)}
                    </blockquote>
                  );
                }
                if (line.type === 'bullet') {
                  return (
                    <div key={lIdx} style={{ display: 'flex', alignItems: 'flex-start', gap: 7, paddingLeft: 2 }}>
                      <span style={{ color: accentColor, fontWeight: 800, lineHeight: 1.5 }}>•</span>
                      <span style={{ flex: 1, minWidth: 0 }}>{renderTokens(line.tokens, `${bIdx}-${lIdx}`)}</span>
                    </div>
                  );
                }
                return (
                  <p key={lIdx} style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {renderTokens(line.tokens, `${bIdx}-${lIdx}`)}
                  </p>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  }
);
DevRichBody.displayName = 'DevRichBody';

/* --------------------------------------------------------------------------
 * Extracted Composer (only mounted while Expandable is open)
 * -------------------------------------------------------------------------- */
const DevAnnouncementComposer: React.FC<{
  token: string;
  editingItem: DevAnnouncementItem | null;
  radius: number;
  onSaved: (item: DevAnnouncementItem, isEdit: boolean) => void;
  onCancel: () => void;
  onError: (msg: string | null) => void;
}> = ({ token, editingItem, radius, onSaved, onCancel, onError }) => {
  const { tokens } = useM3Theme();

  const [title, setTitle] = useState(() => editingItem?.title ?? '');
  const [body, setBody] = useState(() => editingItem?.body ?? '');
  const [tag, setTag] = useState<string>(() => editingItem?.tag ?? 'novidade');
  const [versionTag, setVersionTag] = useState(() => editingItem?.version_tag ?? '');
  const [highlights, setHighlights] = useState<string[]>(() => editingItem?.highlights ?? []);
  const [highlightDraft, setHighlightDraft] = useState('');
  const [pinned, setPinned] = useState(() => editingItem?.pinned ?? false);
  const [sendPush, setSendPush] = useState(true);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(() => editingItem?.image_data_url ?? null);
  const [removeExistingImage, setRemoveExistingImage] = useState(false);
  const [pollEnabled, setPollEnabled] = useState(false);
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const editingId = editingItem?.id ?? null;

  useEffect(() => {
    setTitle(editingItem?.title ?? '');
    setBody(editingItem?.body ?? '');
    setTag(editingItem?.tag ?? 'novidade');
    setVersionTag(editingItem?.version_tag ?? '');
    setHighlights(editingItem?.highlights ?? []);
    setHighlightDraft('');
    setPinned(editingItem?.pinned ?? false);
    setSendPush(true);
    setImageDataUrl(editingItem?.image_data_url ?? null);
    setRemoveExistingImage(false);
    setPollEnabled(false);
    setPollOptions(['', '']);
  }, [editingItem]);

  const handleAddHighlight = () => {
    const clean = highlightDraft.trim();
    if (!clean || highlights.length >= 10) return;
    setHighlights((prev) => [...prev, clean]);
    setHighlightDraft('');
  };

  const handlePickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressHighQualityImage(file);
      setImageDataUrl(dataUrl);
      setRemoveExistingImage(false);
    } catch {
      onError('Não foi possível processar a imagem selecionada.');
    }
  };

  const handlePublishOrSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim() || submitting) return;
    setSubmitting(true);
    onError(null);
    try {
      if (editingId !== null) {
        const updated = await updateDevAnnouncement(token, editingId, {
          title: title.trim(),
          body: body.trim(),
          tag,
          version_tag: versionTag.trim() || null,
          clear_version_tag: !versionTag.trim(),
          highlights,
          pinned,
          image_data_url: removeExistingImage ? null : imageDataUrl,
          remove_image: removeExistingImage,
        });
        onSaved(updated, true);
      } else {
        const cleanedPoll = pollEnabled ? pollOptions.map((o) => o.trim()).filter(Boolean) : [];
        const created = await createDevAnnouncement(token, {
          title: title.trim(),
          body: body.trim(),
          tag,
          version_tag: versionTag.trim() || null,
          highlights,
          pinned,
          send_push: sendPush,
          image_data_url: imageDataUrl,
          poll_options: cleanedPoll,
        });
        onSaved(created, false);
      }
    } catch (err) {
      onError(err instanceof NsacApiClientError ? err.message : 'Falha ao salvar anúncio.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handlePublishOrSave}
      style={{
        padding: 16,
        borderRadius: radius,
        backgroundColor: tokens.surfaceContainerLow,
        border: `1.5px solid ${tokens.primary}55`,
        display: 'flex',
        flexDirection: 'column',
        gap: 11,
        marginBottom: 4,
      }}
    >
      <div
        key={editingId ?? 'new'}
        className="nsac-composer-banner-in"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <span style={{ fontSize: '0.82rem', fontWeight: 800, color: tokens.primary }}>
          {editingId !== null ? `Editando anúncio #${editingId}` : 'Novo anúncio oficial'}
        </span>
        {editingId !== null && (
          <button
            type="button"
            onClick={onCancel}
            style={{
              border: 'none',
              background: 'transparent',
              color: tokens.onSurfaceVariant,
              fontSize: '0.75rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Cancelar edição
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Título do anúncio (máx. 140 caracteres)"
          maxLength={140}
          required
          style={{
            flex: '1 1 200px',
            padding: '10px 14px',
            borderRadius: 14,
            border: `1px solid ${tokens.outlineVariant}`,
            backgroundColor: tokens.surfaceContainer,
            color: tokens.onSurface,
            fontSize: '0.9rem',
            fontWeight: 600,
          }}
        />
        <input
          type="text"
          value={versionTag}
          onChange={(e) => setVersionTag(e.target.value)}
          placeholder="Versão (ex: v1.6.12)"
          maxLength={24}
          style={{
            flex: '0 1 150px',
            padding: '10px 12px',
            borderRadius: 14,
            border: `1px solid ${tokens.outlineVariant}`,
            backgroundColor: tokens.surfaceContainer,
            color: tokens.onSurface,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '0.82rem',
            fontWeight: 700,
          }}
        />
      </div>

      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Escreva a atualização... (suporta **negrito**, `código`, > destaque, - listas e links)"
        rows={4}
        maxLength={4000}
        required
        style={{
          padding: '10px 14px',
          borderRadius: 14,
          border: `1px solid ${tokens.outlineVariant}`,
          backgroundColor: tokens.surfaceContainer,
          color: tokens.onSurface,
          fontSize: '0.88rem',
          resize: 'vertical',
          fontFamily: 'inherit',
        }}
      />

      {/* Release Highlights Builder */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: 10,
          borderRadius: 14,
          backgroundColor: tokens.surfaceContainer,
          border: `1px solid ${tokens.outlineVariant}`,
        }}
      >
        <span style={{ fontSize: '0.74rem', fontWeight: 700, color: tokens.onSurfaceVariant }}>
          Destaques rápidos da versão (opcional, até 10):
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            type="text"
            value={highlightDraft}
            onChange={(e) => setHighlightDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddHighlight();
              }
            }}
            placeholder="Ex: Novo perfil com seguidores/seguindo"
            maxLength={160}
            style={{
              flex: 1,
              padding: '7px 11px',
              borderRadius: 10,
              border: `1px solid ${tokens.outlineVariant}`,
              backgroundColor: tokens.surfaceContainerLow,
              color: tokens.onSurface,
              fontSize: '0.82rem',
            }}
          />
          <button
            type="button"
            onClick={handleAddHighlight}
            disabled={!highlightDraft.trim() || highlights.length >= 10}
            style={{
              padding: '7px 12px',
              borderRadius: 10,
              border: 'none',
              backgroundColor: tokens.primaryContainer,
              color: tokens.onPrimaryContainer,
              fontWeight: 700,
              fontSize: '0.78rem',
              cursor: 'pointer',
            }}
          >
            + Add
          </button>
        </div>
        {highlights.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
            {highlights.map((hl, idx) => (
              <div
                key={`${hl}-${idx}`}
                className="dev-list-item-in"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '5px 10px',
                  borderRadius: 10,
                  backgroundColor: tokens.surfaceContainerLow,
                  fontSize: '0.8rem',
                  color: tokens.onSurface,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={12} color={tokens.primary} /> {hl}
                </span>
                <button
                  type="button"
                  onClick={() => setHighlights((prev) => prev.filter((_, i) => i !== idx))}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: tokens.onSurfaceVariant,
                    cursor: 'pointer',
                    padding: 2,
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tag selector */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {DEV_TAGS.map((t) => (
          <button
            key={t}
            type="button"
            className="dev-pill-press"
            onClick={() => setTag(t)}
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              border: `1px solid ${tag === t ? tokens.primary : tokens.outlineVariant}`,
              backgroundColor: tag === t ? tokens.primaryContainer : 'transparent',
              color: tag === t ? tokens.onPrimaryContainer : tokens.onSurfaceVariant,
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            #{t}
          </button>
        ))}
      </div>

      {/* Image attachment */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handlePickImage}
          style={{ display: 'none' }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="dev-pill-press"
            onClick={() => fileInputRef.current?.click()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 999,
              border: `1px solid ${tokens.outlineVariant}`,
              backgroundColor: tokens.surfaceContainer,
              color: tokens.onSurface,
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <ImageIcon size={14} /> {imageDataUrl ? 'Trocar imagem' : 'Anexar imagem'}
          </button>
          {imageDataUrl && (
            <button
              type="button"
              onClick={() => {
                setImageDataUrl(null);
                setRemoveExistingImage(true);
              }}
              style={{
                padding: '6px 10px',
                borderRadius: 999,
                border: 'none',
                backgroundColor: tokens.errorContainer,
                color: tokens.onErrorContainer,
                fontSize: '0.76rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Remover imagem
            </button>
          )}
        </div>
        {imageDataUrl && (
          <img
            src={imageDataUrl}
            alt="Prévia do anexo"
            decoding="async"
            className="dev-list-item-in"
            style={{
              width: '100%',
              maxHeight: 240,
              objectFit: 'contain',
              borderRadius: 14,
              backgroundColor: tokens.surfaceContainerLowest,
              border: `1px solid ${tokens.outlineVariant}`,
            }}
          />
        )}
      </div>

      {/* Poll builder (only on create) */}
      {editingId === null && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: 10,
            borderRadius: 14,
            backgroundColor: tokens.surfaceContainer,
            border: `1px solid ${tokens.outlineVariant}`,
          }}
        >
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: '0.8rem',
              fontWeight: 700,
              color: tokens.onSurface,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={pollEnabled}
              onChange={(e) => setPollEnabled(e.target.checked)}
            />
            <BarChart3 size={14} /> Adicionar enquete (2 a 6 opções)
          </label>
          {pollEnabled && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {pollOptions.map((opt, idx) => (
                <div key={idx} className="dev-list-item-in" style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) =>
                      setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                    }
                    placeholder={`Opção ${idx + 1}`}
                    maxLength={100}
                    style={{
                      flex: 1,
                      padding: '8px 12px',
                      borderRadius: 10,
                      border: `1px solid ${tokens.outlineVariant}`,
                      backgroundColor: tokens.surfaceContainerLow,
                      color: tokens.onSurface,
                      fontSize: '0.84rem',
                    }}
                  />
                  {pollOptions.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                      style={{
                        border: 'none',
                        borderRadius: 10,
                        padding: '0 10px',
                        backgroundColor: tokens.errorContainer,
                        color: tokens.onErrorContainer,
                        cursor: 'pointer',
                      }}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              ))}
              {pollOptions.length < 6 && (
                <button
                  type="button"
                  onClick={() => setPollOptions((prev) => [...prev, ''])}
                  style={{
                    alignSelf: 'flex-start',
                    padding: '5px 10px',
                    borderRadius: 999,
                    border: `1px dashed ${tokens.outlineVariant}`,
                    background: 'transparent',
                    color: tokens.primary,
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  + Adicionar opção
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 14,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: '0.8rem',
              color: tokens.onSurfaceVariant,
              cursor: 'pointer',
            }}
          >
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            Fixar no topo
          </label>
          {editingId === null && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: '0.8rem',
                color: tokens.onSurfaceVariant,
                cursor: 'pointer',
              }}
            >
              <input type="checkbox" checked={sendPush} onChange={(e) => setSendPush(e.target.checked)} />
              Enviar notificação push
            </label>
          )}
        </div>
        <EnhancedMorphButton
          type="submit"
          size="md"
          variant="filled"
          disabled={submitting || !title.trim() || !body.trim()}
          icon={submitting ? <MorphingShapeIndicator size={16} /> : <Send size={15} />}
        >
          {submitting ? 'Salvando...' : editingId !== null ? 'Salvar alterações' : 'Publicar anúncio'}
        </EnhancedMorphButton>
      </div>
    </form>
  );
};

/* --------------------------------------------------------------------------
 * Extracted Comments Thread (only mounted while Expandable is open; local draft & replyTarget)
 * -------------------------------------------------------------------------- */
const DevCommentsThread: React.FC<{
  postId: number;
  token: string;
  canPublish: boolean;
  comments: DevAnnouncementComment[] | undefined;
  loading: boolean;
  onCommentsUpdated: (postId: number, updater: (prev: DevAnnouncementComment[]) => DevAnnouncementComment[]) => void;
  onCommentCountDelta: (postId: number, delta: number) => void;
  onError: (msg: string) => void;
}> = memo(({
  postId,
  token,
  canPublish,
  comments,
  loading,
  onCommentsUpdated,
  onCommentCountDelta,
  onError,
}) => {
  const { tokens } = useM3Theme();
  const [draft, setDraft] = useState('');
  const [replyTarget, setReplyTarget] = useState<DevAnnouncementComment | null>(null);
  const [posting, setPosting] = useState(false);

  const list = comments ?? [];

  const handleCreateComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || posting) return;
    setPosting(true);
    try {
      const created = await createDevAnnouncementComment(token, postId, text, replyTarget?.id ?? null);
      onCommentsUpdated(postId, (prev) => [...prev, created]);
      setDraft('');
      setReplyTarget(null);
      onCommentCountDelta(postId, 1);
    } catch (err) {
      onError(err instanceof NsacApiClientError ? err.message : 'Falha ao enviar comentário.');
    } finally {
      setPosting(false);
    }
  };

  const handleToggleCommentPin = async (commentId: number) => {
    try {
      const res = await toggleDevAnnouncementCommentPin(token, commentId);
      onCommentsUpdated(postId, (prev) =>
        prev
          .map((c) => (c.id === commentId ? { ...c, pinned: res.pinned } : c))
          .sort(
            (a, b) =>
              Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
              a.created_at.localeCompare(b.created_at)
          )
      );
    } catch {
      // ignore
    }
  };

  const handleDeleteComment = async (commentId: number) => {
    try {
      await deleteDevAnnouncementComment(token, commentId);
      onCommentsUpdated(postId, (prev) => prev.filter((c) => c.id !== commentId));
      onCommentCountDelta(postId, -1);
    } catch {
      // ignore
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        paddingTop: 10,
        marginTop: 4,
        borderTop: `1px dashed ${tokens.outlineVariant}`,
      }}
    >
      {loading ? (
        <div style={{ fontSize: '0.8rem', color: tokens.onSurfaceVariant }}>Carregando comentários...</div>
      ) : list.length === 0 ? (
        <div style={{ fontSize: '0.8rem', color: tokens.onSurfaceVariant }}>
          Seja o primeiro a comentar nesta atualização.
        </div>
      ) : (
        list.map((c, cIdx) => {
          const isDevComment = c.author_role === 'dev';
          return (
            <div
              key={c.id}
              className={`dev-list-item-in${c.pinned ? ' dev-pinned-shimmer' : ''}`}
              style={{
                animationDelay: `${Math.min(cIdx * 20, 160)}ms`,
                padding: '9px 11px',
                borderRadius: 14,
                backgroundColor: isDevComment ? `${tokens.primaryContainer}55` : tokens.surfaceContainer,
                border: `1px solid ${
                  isDevComment || c.pinned ? `${tokens.primary}55` : `${tokens.outlineVariant}`
                }`,
                borderLeft: c.pinned ? `3px solid ${tokens.primary}` : undefined,
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <ProfileAvatar
                    name={c.author_name}
                    image={c.author_avatar_url ?? null}
                    size={26}
                    profile={{
                      accountId: c.account_id,
                      label: c.author_name,
                      avatarUrl: c.author_avatar_url ?? null,
                      canOpen: Boolean(c.author_can_open_profile),
                    }}
                  />
                  <span style={{ fontSize: '0.78rem', fontWeight: 800, color: tokens.onSurface }}>
                    {c.author_name}
                  </span>
                  {isDevComment && (
                    <span
                      style={{
                        padding: '1px 6px',
                        borderRadius: 999,
                        fontSize: '0.62rem',
                        fontWeight: 800,
                        backgroundColor: tokens.primary,
                        color: tokens.onPrimary,
                      }}
                    >
                      DEV
                    </span>
                  )}
                  {c.pinned && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        fontSize: '0.66rem',
                        fontWeight: 700,
                        color: tokens.primary,
                      }}
                    >
                      <Pin size={10} /> Fixado
                    </span>
                  )}
                </div>

                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <span style={{ fontSize: '0.68rem', color: tokens.onSurfaceVariant }}>
                    {formatDatePt(c.created_at)}
                  </span>
                  <button
                    type="button"
                    title="Responder"
                    onClick={() => setReplyTarget(c)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: tokens.onSurfaceVariant,
                      cursor: 'pointer',
                      padding: 2,
                      display: 'inline-flex',
                    }}
                  >
                    <CornerDownRight size={13} />
                  </button>
                  {canPublish && (
                    <button
                      type="button"
                      title={c.pinned ? 'Desafixar comentário' : 'Fixar comentário'}
                      onClick={() => void handleToggleCommentPin(c.id)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: c.pinned ? tokens.primary : tokens.onSurfaceVariant,
                        cursor: 'pointer',
                        padding: 2,
                        display: 'inline-flex',
                      }}
                    >
                      {c.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                    </button>
                  )}
                  {(c.is_mine || canPublish) && (
                    <button
                      type="button"
                      aria-label="Apagar comentário"
                      onClick={() => void handleDeleteComment(c.id)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: tokens.error,
                        cursor: 'pointer',
                        padding: 2,
                        display: 'inline-flex',
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>

              {c.reply_to_author_name && c.reply_to_preview && (
                <div
                  style={{
                    padding: '4px 8px',
                    borderLeft: `2px solid ${tokens.primary}`,
                    borderRadius: '0 8px 8px 0',
                    backgroundColor: tokens.surfaceContainerLow,
                    fontSize: '0.73rem',
                    color: tokens.onSurfaceVariant,
                  }}
                >
                  <strong style={{ color: tokens.onSurface }}>{c.reply_to_author_name}:</strong>{' '}
                  {c.reply_to_preview}
                </div>
              )}

              <p
                style={{
                  margin: 0,
                  fontSize: '0.84rem',
                  color: tokens.onSurface,
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.44,
                }}
              >
                {c.body}
              </p>
            </div>
          );
        })
      )}

      {replyTarget && (
        <div
          className="nsac-composer-banner-in"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '6px 10px',
            borderRadius: 10,
            backgroundColor: `${tokens.primaryContainer}66`,
            fontSize: '0.75rem',
            color: tokens.onSurface,
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Respondendo a <strong>{replyTarget.author_name}</strong>: {replyTarget.body}
          </span>
          <button
            type="button"
            onClick={() => setReplyTarget(null)}
            style={{
              border: 'none',
              background: 'transparent',
              color: tokens.onSurfaceVariant,
              cursor: 'pointer',
              padding: 2,
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <form onSubmit={(e) => void handleCreateComment(e)} style={{ display: 'flex', gap: 6, marginTop: 2 }}>
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={
            replyTarget ? `Responder a ${replyTarget.author_name}...` : 'Escreva um comentário...'
          }
          maxLength={1000}
          style={{
            flex: 1,
            padding: '8px 13px',
            borderRadius: 999,
            border: `1px solid ${tokens.outlineVariant}`,
            backgroundColor: tokens.surfaceContainer,
            color: tokens.onSurface,
            fontSize: '0.84rem',
          }}
        />
        <button
          type="submit"
          className="dev-pill-press"
          disabled={posting || !draft.trim()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 36,
            height: 36,
            borderRadius: 999,
            border: 'none',
            backgroundColor: tokens.primary,
            color: tokens.onPrimary,
            cursor: 'pointer',
            opacity: !draft.trim() ? 0.45 : 1,
          }}
        >
          <Send size={15} />
        </button>
      </form>
    </div>
  );
});
DevCommentsThread.displayName = 'DevCommentsThread';

/* --------------------------------------------------------------------------
 * Extracted Announcement Card (React.memo + memoized derived fields)
 * -------------------------------------------------------------------------- */
const DevAnnouncementCard: React.FC<{
  item: DevAnnouncementItem;
  idx: number;
  total: number;
  token: string;
  canPublish: boolean;
  isMaterialYou: boolean;
  isUnreadNew: boolean;
  isFlashing: boolean;
  isCopied: boolean;
  isDeleting: boolean;
  isPickerOpen: boolean;
  bouncedEmoji: string | null;
  isCommentsOpen: boolean;
  comments: DevAnnouncementComment[] | undefined;
  loadingComments: boolean;
  onOpenProfile: (opts: { accountId: number; label: string; avatarUrl: string | null }) => void;
  onShare: (item: DevAnnouncementItem) => void;
  onTogglePin: (item: DevAnnouncementItem) => void;
  onEdit: (item: DevAnnouncementItem) => void;
  onDelete: (id: number) => void;
  onOpenLightbox: (src: string, alt: string, originEl: HTMLElement) => void;
  onVotePoll: (postId: number, optionId: number) => void;
  onToggleReaction: (postId: number, emoji: string) => void;
  onTogglePicker: (postId: number) => void;
  onToggleComments: (postId: number) => void;
  onCommentsUpdated: (postId: number, updater: (prev: DevAnnouncementComment[]) => DevAnnouncementComment[]) => void;
  onCommentCountDelta: (postId: number, delta: number) => void;
  onError: (msg: string) => void;
}> = memo(
  ({
    item,
    idx,
    total,
    token,
    canPublish,
    isMaterialYou,
    isUnreadNew,
    isFlashing,
    isCopied,
    isDeleting,
    isPickerOpen,
    bouncedEmoji,
    isCommentsOpen,
    comments,
    loadingComments,
    onOpenProfile,
    onShare,
    onTogglePin,
    onEdit,
    onDelete,
    onOpenLightbox,
    onVotePoll,
    onToggleReaction,
    onTogglePicker,
    onToggleComments,
    onCommentsUpdated,
    onCommentCountDelta,
    onError,
  }) => {
    const { tokens } = useM3Theme();

    const formattedCreatedAt = useMemo(() => formatDatePt(item.created_at), [item.created_at]);
    const edited = useMemo(() => isEditedPost(item.created_at, item.updated_at), [item.created_at, item.updated_at]);
    const totalPollVotes = useMemo(
      () => item.poll_options.reduce((acc, o) => acc + o.votes, 0),
      [item.poll_options]
    );
    const { reactionMap, displayedEmojis } = useMemo(() => {
      const map = new Map(item.reactions.map((r) => [r.emoji, r]));
      const emojis = Array.from(new Set<string>([...QUICK_EMOJIS, ...item.reactions.map((r) => r.emoji)]));
      return { reactionMap: map, displayedEmojis: emojis };
    }, [item.reactions]);

    return (
      <div
        data-dev-announcement-id={item.id}
        className={`dev-post-slot${isFlashing ? ' dev-post-flash' : ''}`}
        style={{ borderRadius: isMaterialYou ? 26 : 16 }}
      >
        <ExpressiveSegmentedCard
          index={idx}
          total={total}
          staggerIndex={idx}
          variant={item.pinned ? 'default' : 'default'}
          style={{
            padding: '16px 16px 14px',
            border: `1px solid ${item.pinned ? `${tokens.primary}66` : tokens.outlineVariant}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 11,
          }}
        >
          {/* A. DEV AUTHOR IDENTITY HEADER */}
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <ProfileAvatar
                name={item.author_name}
                image={item.author_avatar_url ?? null}
                size={40}
                highlight={true}
                profile={{
                  accountId: item.author_account_id,
                  label: item.author_name,
                  avatarUrl: item.author_avatar_url ?? null,
                  canOpen: Boolean(item.author_can_open_profile),
                }}
              />
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (item.author_can_open_profile) {
                        onOpenProfile({
                          accountId: item.author_account_id,
                          label: item.author_name,
                          avatarUrl: item.author_avatar_url ?? null,
                        });
                      }
                    }}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      padding: 0,
                      fontWeight: 800,
                      fontSize: '0.9rem',
                      color: tokens.onSurface,
                      cursor: item.author_can_open_profile ? 'pointer' : 'default',
                      textAlign: 'left',
                    }}
                  >
                    {item.author_name}
                  </button>

                  {/* DEV / Platform role badge */}
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      padding: '1px 7px',
                      borderRadius: 999,
                      fontSize: '0.66rem',
                      fontWeight: 800,
                      letterSpacing: '0.04em',
                      backgroundColor: tokens.primary,
                      color: tokens.onPrimary,
                      textTransform: 'uppercase',
                    }}
                  >
                    <Code2 size={10} /> DEV
                  </span>

                  {(item.author_tags ?? [])
                    .filter((tg) => tg.slug.toLowerCase() !== 'dev')
                    .slice(0, 2)
                    .map((tg) => (
                      <span
                        key={tg.slug}
                        title={tg.description}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 999,
                          fontSize: '0.66rem',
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
                <div style={{ fontSize: '0.73rem', color: tokens.onSurfaceVariant, marginTop: 1 }}>
                  Equipe n²sac • {formattedCreatedAt}
                  {edited && ' • (editado)'}
                </div>
              </div>
            </div>

            {/* Action buttons: Share + Dev actions (Pin, Edit, Delete) */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              <button
                type="button"
                aria-label="Compartilhar anúncio"
                className="dev-pill-press"
                onClick={() => onShare(item)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '5px 8px',
                  borderRadius: 999,
                  border: 'none',
                  backgroundColor: isCopied ? tokens.primaryContainer : 'transparent',
                  color: isCopied ? tokens.onPrimaryContainer : tokens.onSurfaceVariant,
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <span key={isCopied ? 'ok' : 'sh'} className="nsac-chat-icon-swap" style={{ display: 'inline-flex' }}>
                  {isCopied ? <Check size={14} /> : <Share2 size={14} />}
                </span>
                {isCopied && <span>Copiado!</span>}
              </button>

              {canPublish && (
                <>
                  <button
                    type="button"
                    aria-label={item.pinned ? 'Desafixar' : 'Fixar no topo'}
                    onClick={() => onTogglePin(item)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: item.pinned ? tokens.primary : tokens.onSurfaceVariant,
                      cursor: 'pointer',
                      padding: 5,
                      display: 'inline-flex',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        transform: item.pinned ? 'rotate(0deg)' : 'rotate(-35deg)',
                        transition: 'transform 280ms var(--m3-spring-fast-spatial, cubic-bezier(0.2, 0.9, 0.25, 1))',
                      }}
                    >
                      {item.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Editar anúncio"
                    onClick={() => onEdit(item)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: tokens.onSurfaceVariant,
                      cursor: 'pointer',
                      padding: 5,
                      display: 'inline-flex',
                    }}
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    type="button"
                    aria-label="Remover anúncio"
                    disabled={isDeleting}
                    onClick={() => onDelete(item.id)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: tokens.error,
                      cursor: 'pointer',
                      padding: 5,
                      display: 'inline-flex',
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* B. METADATA BADGE ROW */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span
              style={{
                padding: '3px 10px',
                borderRadius: 999,
                fontSize: '0.71rem',
                fontWeight: 800,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                backgroundColor: tokens.primaryContainer,
                color: tokens.onPrimaryContainer,
              }}
            >
              #{item.tag}
            </span>

            {item.version_tag && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '3px 9px',
                  borderRadius: 999,
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  backgroundColor: tokens.tertiaryContainer,
                  color: tokens.onTertiaryContainer,
                }}
              >
                <Tag size={11} /> {item.version_tag}
              </span>
            )}

            {item.pinned && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '3px 8px',
                  borderRadius: 999,
                  fontSize: '0.71rem',
                  fontWeight: 700,
                  backgroundColor: tokens.secondaryContainer,
                  color: tokens.onSecondaryContainer,
                }}
              >
                <Pin size={11} /> Fixado
              </span>
            )}

            {isUnreadNew && (
              <span
                className="dev-novo-badge"
                style={{
                  padding: '2px 8px',
                  borderRadius: 999,
                  fontSize: '0.67rem',
                  fontWeight: 800,
                  letterSpacing: '0.05em',
                  backgroundColor: tokens.primary,
                  color: tokens.onPrimary,
                  textTransform: 'uppercase',
                }}
              >
                NOVO
              </span>
            )}
          </div>

          {/* C. TITLE, HIGHLIGHTS & RICH BODY */}
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: tokens.onSurface }}>
            {item.title}
          </h3>

          {item.highlights && item.highlights.length > 0 && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 14,
                backgroundColor: `${tokens.primaryContainer}44`,
                border: `1px solid ${tokens.primary}33`,
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <span
                style={{
                  fontSize: '0.71rem',
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: tokens.primary,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Sparkles size={12} /> Destaques da atualização
              </span>
              {item.highlights.map((hl, hIdx) => (
                <div
                  key={`${hl}-${hIdx}`}
                  className="dev-list-item-in"
                  style={{
                    animationDelay: `${Math.min(hIdx * 35, 240)}ms`,
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 7,
                    fontSize: '0.83rem',
                    color: tokens.onSurface,
                    lineHeight: 1.4,
                  }}
                >
                  <Check size={13} color={tokens.primary} style={{ marginTop: 3, flexShrink: 0 }} />
                  <span>{hl}</span>
                </div>
              ))}
            </div>
          )}

          <DevRichBody
            text={item.body}
            color={tokens.onSurface}
            accentColor={tokens.primary}
            surfaceBg={tokens.surfaceContainerHigh}
          />

          {item.image_data_url && (
            <button
              type="button"
              onClick={(e) => onOpenLightbox(item.image_data_url!, item.title, e.currentTarget)}
              style={{
                padding: 0,
                border: `1px solid ${tokens.outlineVariant}`,
                borderRadius: 16,
                overflow: 'hidden',
                backgroundColor: tokens.surfaceContainerLowest,
                cursor: 'zoom-in',
                display: 'block',
                width: '100%',
              }}
            >
              <img
                src={item.image_data_url}
                alt={item.title}
                loading="lazy"
                decoding="async"
                style={{
                  width: '100%',
                  maxHeight: 380,
                  objectFit: 'contain',
                  display: 'block',
                }}
              />
            </button>
          )}

          {/* D. INTERACTIVE POLL WITH GPU SCALE-X SPRING FILL */}
          {item.poll_options.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                padding: 10,
                borderRadius: 16,
                backgroundColor: tokens.surfaceContainer,
                border: `1px solid ${tokens.outlineVariant}`,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  color: tokens.onSurfaceVariant,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <BarChart3 size={13} /> Enquete
                </span>
                <span>
                  <RevealNumber value={totalPollVotes} decimals={0} />{' '}
                  {totalPollVotes === 1 ? 'voto' : 'votos'}
                </span>
              </div>
              {item.poll_options.map((opt) => {
                const pct = totalPollVotes > 0 ? Math.round((opt.votes / totalPollVotes) * 100) : 0;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className="dev-pill-press"
                    onClick={() => onVotePoll(item.id, opt.id)}
                    style={{
                      position: 'relative',
                      overflow: 'hidden',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '9px 12px',
                      borderRadius: 12,
                      border: `1px solid ${opt.voted_by_me ? tokens.primary : tokens.outlineVariant}`,
                      backgroundColor: tokens.surfaceContainerLow,
                      color: tokens.onSurface,
                      fontSize: '0.84rem',
                      fontWeight: opt.voted_by_me ? 800 : 600,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <div
                      className="dev-poll-fill"
                      style={{
                        position: 'absolute',
                        inset: 0,
                        transform: `scaleX(${pct / 100})`,
                        backgroundColor: opt.voted_by_me ? `${tokens.primary}38` : `${tokens.outlineVariant}`,
                        pointerEvents: 'none',
                      }}
                    />
                    <span
                      style={{
                        position: 'relative',
                        zIndex: 1,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      {opt.voted_by_me && (
                        <span className="nsac-chat-icon-swap" style={{ display: 'inline-flex', color: tokens.primary }}>
                          <Check size={14} />
                        </span>
                      )}
                      {opt.label}
                    </span>
                    <span
                      style={{
                        position: 'relative',
                        zIndex: 1,
                        fontSize: '0.76rem',
                        color: tokens.onSurfaceVariant,
                        fontWeight: 700,
                      }}
                    >
                      <RevealNumber value={pct} decimals={0} suffix="%" /> ({opt.votes})
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* E. ENGAGEMENT FOOTER: REACTIONS + '+' PICKER + VIEWS + COMMENTS */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingTop: 8,
              borderTop: `1px solid ${tokens.outlineVariant}`,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center', position: 'relative' }}>
              {displayedEmojis.map((emoji) => {
                const existing = reactionMap.get(emoji);
                const count = existing?.count ?? 0;
                const active = existing?.reacted_by_me ?? false;
                const bounce = bouncedEmoji === emoji;
                return (
                  <button
                    key={emoji}
                    type="button"
                    className={`dev-pill-press${bounce ? ' dev-reaction-bounce' : ''}`}
                    onClick={() => onToggleReaction(item.id, emoji)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '4px 9px',
                      borderRadius: 999,
                      border: `1px solid ${active ? tokens.primary : tokens.outlineVariant}`,
                      backgroundColor: active ? tokens.primaryContainer : tokens.surfaceContainer,
                      color: active ? tokens.onPrimaryContainer : tokens.onSurfaceVariant,
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    <span>{emoji}</span>
                    {count > 0 && <span>{count}</span>}
                  </button>
                );
              })}

              {/* '+' Expanded Reaction Picker */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  aria-label="Mais reações"
                  className="dev-pill-press"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePicker(item.id);
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 30,
                    height: 28,
                    borderRadius: 999,
                    border: `1px dashed ${tokens.outlineVariant}`,
                    backgroundColor: isPickerOpen ? tokens.primaryContainer : 'transparent',
                    color: isPickerOpen ? tokens.onPrimaryContainer : tokens.onSurfaceVariant,
                    cursor: 'pointer',
                  }}
                >
                  <SmilePlus size={14} />
                </button>

                {isPickerOpen && (
                  <div
                    className="nsac-action-menu-in"
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      position: 'absolute',
                      bottom: 'calc(100% + 6px)',
                      left: 0,
                      zIndex: 20,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '6px 8px',
                      borderRadius: 999,
                      backgroundColor: tokens.surfaceContainerHighest,
                      border: `1px solid ${tokens.outlineVariant}`,
                      boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
                      transformOrigin: 'bottom left',
                    }}
                  >
                    {EXTRA_EMOJIS.map((em, eIdx) => (
                      <button
                        key={em}
                        type="button"
                        className="nsac-chat-reaction-pick"
                        style={{
                          animationDelay: `${eIdx * 22}ms`,
                          border: 'none',
                          background: 'transparent',
                          fontSize: '1.15rem',
                          padding: '3px 4px',
                          cursor: 'pointer',
                        }}
                        onClick={() => onToggleReaction(item.id, em)}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              {typeof item.read_count === 'number' && (
                <span
                  title="Visualizações únicas"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    color: tokens.onSurfaceVariant,
                  }}
                >
                  <Eye size={13} />
                  <RevealNumber value={item.read_count} decimals={0} />
                </span>
              )}

              <button
                type="button"
                className="dev-pill-press"
                onClick={() => onToggleComments(item.id)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '5px 11px',
                  borderRadius: 999,
                  border: `1px solid ${isCommentsOpen ? tokens.primary : tokens.outlineVariant}`,
                  backgroundColor: isCommentsOpen ? tokens.primaryContainer : 'transparent',
                  color: isCommentsOpen ? tokens.onPrimaryContainer : tokens.onSurfaceVariant,
                  fontSize: '0.77rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <MessageCircle size={14} />
                <span>
                  {item.comment_count} {item.comment_count === 1 ? 'comentário' : 'comentários'}
                </span>
              </button>
            </div>
          </div>

          {/* F. ANIMATED COLLAPSIBLE COMMENTS THREAD (mounted only while open via Expandable) */}
          <div data-no-size-morph>
            <Expandable open={isCommentsOpen}>
              <DevCommentsThread
                postId={item.id}
                token={token}
                canPublish={canPublish}
                comments={comments}
                loading={loadingComments}
                onCommentsUpdated={onCommentsUpdated}
                onCommentCountDelta={onCommentCountDelta}
                onError={onError}
              />
            </Expandable>
          </div>
        </ExpressiveSegmentedCard>
      </div>
    );
  }
);
DevAnnouncementCard.displayName = 'DevAnnouncementCard';

/* --------------------------------------------------------------------------
 * Main DevAnnouncementsPanel
 * -------------------------------------------------------------------------- */
export const DevAnnouncementsPanel: React.FC<{
  token: string;
  refreshSignal: number;
  highlightAnnouncementId?: number | null;
  onConsumedHighlightAnnouncement?: () => void;
  onUnreadCountChange?: (unread: number) => void;
}> = ({
  token,
  refreshSignal,
  highlightAnnouncementId = null,
  onConsumedHighlightAnnouncement,
  onUnreadCountChange,
}) => {
  const { tokens, isMaterialYou } = useM3Theme();
  const { openProfile } = useProfileViewer();

  const [items, setItems] = useState<DevAnnouncementItem[]>([]);
  const [canPublish, setCanPublish] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Session-preserved unread IDs so newly arrived posts keep a glowing "NOVO" badge while reading
  const [initialUnreadIds, setInitialUnreadIds] = useState<Set<number>>(() => new Set());
  const capturedInitialUnreadRef = useRef(false);

  // Filter & Search
  const [activeTagFilter, setActiveTagFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Composer / Edit state (form fields live inside DevAnnouncementComposer when open)
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<DevAnnouncementItem | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Interactions: emoji picker popover, bounced emoji, copied share id, lightbox
  const [pickerPostId, setPickerPostId] = useState<number | null>(null);
  const [bouncedReaction, setBouncedReaction] = useState<{ postId: number; emoji: string } | null>(null);
  const [copiedPostId, setCopiedPostId] = useState<number | null>(null);
  const [flashingId, setFlashingId] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string; originEl: HTMLElement | null } | null>(null);

  // Comments cache & open map (draft/replyTarget live locally inside DevCommentsThread)
  const [openComments, setOpenComments] = useState<Record<number, boolean>>({});
  const [commentsByPost, setCommentsByPost] = useState<Record<number, DevAnnouncementComment[]>>({});
  const [loadingComments, setLoadingComments] = useState<Record<number, boolean>>({});
  const commentsByPostRef = useRef(commentsByPost);
  commentsByPostRef.current = commentsByPost;
  const openCommentsRef = useRef(openComments);
  openCommentsRef.current = openComments;

  const load = useCallback(async () => {
    setLoading((prev) => prev && items.length === 0);
    setError(null);
    try {
      const res = await fetchDevAnnouncements(token, 50);
      setItems(res.items);
      setCanPublish(res.can_publish);
      onUnreadCountChange?.(res.unread_count);

      const unreadItems = res.items.filter((i) => !i.read_by_me);
      if (!capturedInitialUnreadRef.current && unreadItems.length > 0) {
        capturedInitialUnreadRef.current = true;
        setInitialUnreadIds(new Set(unreadItems.map((i) => i.id)));
      }
      if (unreadItems.length > 0) {
        void Promise.all(unreadItems.map((i) => markDevAnnouncementRead(token, i.id).catch(() => {}))).then(() => {
          onUnreadCountChange?.(0);
        });
      }
    } catch (err) {
      setError(err instanceof NsacApiClientError ? err.message : 'Não foi possível carregar os anúncios de desenvolvimento.');
    } finally {
      setLoading(false);
    }
  }, [token, onUnreadCountChange, items.length]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  // Deep-link scroll & flash when opened from a dev_announcement push notification
  useEffect(() => {
    if (!highlightAnnouncementId || loading) return;
    const el = document.querySelector(`[data-dev-announcement-id="${highlightAnnouncementId}"]`) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setFlashingId(highlightAnnouncementId);
      const t = window.setTimeout(() => setFlashingId(null), 1500);
      onConsumedHighlightAnnouncement?.();
      return () => window.clearTimeout(t);
    }
    onConsumedHighlightAnnouncement?.();
  }, [highlightAnnouncementId, loading, onConsumedHighlightAnnouncement]);

  // Close emoji popover on outside click
  useEffect(() => {
    if (pickerPostId === null) return;
    const close = () => setPickerPostId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [pickerPostId]);

  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = { all: items.length };
    for (const item of items) {
      counts[item.tag] = (counts[item.tag] ?? 0) + 1;
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (activeTagFilter !== 'all' && item.tag !== activeTagFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q) ||
        item.author_name.toLowerCase().includes(q) ||
        (item.version_tag ?? '').toLowerCase().includes(q) ||
        (item.highlights ?? []).some((h) => h.toLowerCase().includes(q))
      );
    });
  }, [items, activeTagFilter, deferredSearchQuery]);

  const handleOpenEdit = useCallback((item: DevAnnouncementItem) => {
    setEditingItem(item);
    setComposerOpen(true);
  }, []);

  const handleComposerSaved = useCallback((saved: DevAnnouncementItem, isEdit: boolean) => {
    if (isEdit) {
      setItems((prev) =>
        prev
          .map((it) => (it.id === saved.id ? saved : it))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.created_at.localeCompare(a.created_at))
      );
    } else {
      setItems((prev) =>
        [saved, ...prev].sort(
          (a, b) => Number(b.pinned) - Number(a.pinned) || b.created_at.localeCompare(a.created_at)
        )
      );
    }
    setEditingItem(null);
    setComposerOpen(false);
  }, []);

  const handleComposerCancel = useCallback(() => {
    setEditingItem(null);
    setComposerOpen(false);
  }, []);

  const handleTogglePin = useCallback(
    async (item: DevAnnouncementItem) => {
      try {
        const updated = await updateDevAnnouncement(token, item.id, { pinned: !item.pinned });
        setItems((prev) =>
          prev
            .map((it) => (it.id === updated.id ? updated : it))
            .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.created_at.localeCompare(a.created_at))
        );
      } catch (err) {
        setError(err instanceof NsacApiClientError ? err.message : 'Falha ao atualizar fixação.');
      }
    },
    [token]
  );

  const handleDelete = useCallback(
    async (id: number) => {
      setDeletingId(id);
      try {
        await deleteDevAnnouncement(token, id);
        setItems((prev) => prev.filter((i) => i.id !== id));
      } catch (err) {
        setError(err instanceof NsacApiClientError ? err.message : 'Falha ao remover anúncio.');
      } finally {
        setDeletingId(null);
      }
    },
    [token]
  );

  const handleToggleReaction = useCallback(
    async (postId: number, emoji: string) => {
      setPickerPostId(null);
      setBouncedReaction({ postId, emoji });
      window.setTimeout(
        () => setBouncedReaction((cur) => (cur && cur.postId === postId && cur.emoji === emoji ? null : cur)),
        350
      );
      try {
        const reactions = await toggleDevAnnouncementReaction(token, postId, emoji);
        setItems((prev) => prev.map((it) => (it.id === postId ? { ...it, reactions } : it)));
      } catch {
        // ignore transient error
      }
    },
    [token]
  );

  const handleVotePoll = useCallback(
    async (postId: number, optionId: number) => {
      try {
        const poll_options = await voteDevAnnouncementPoll(token, postId, optionId);
        setItems((prev) => prev.map((it) => (it.id === postId ? { ...it, poll_options } : it)));
      } catch {
        // ignore transient error
      }
    },
    [token]
  );

  const handleSharePost = useCallback(async (item: DevAnnouncementItem) => {
    const versionPrefix = item.version_tag ? `[${item.version_tag}] ` : '';
    const text = `${versionPrefix}${item.title}\n\n${item.body}\n\n— ${item.author_name} (n²sac Dev)`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${versionPrefix}${item.title}`, text });
      } else {
        await navigator.clipboard.writeText(text);
      }
      setCopiedPostId(item.id);
      window.setTimeout(() => setCopiedPostId((cur) => (cur === item.id ? null : cur)), 1800);
    } catch {
      // user cancelled share
    }
  }, []);

  const handleTogglePicker = useCallback((postId: number) => {
    setPickerPostId((cur) => (cur === postId ? null : postId));
  }, []);

  const handleOpenLightbox = useCallback((src: string, alt: string, originEl: HTMLElement) => {
    setLightbox({ src, alt, originEl });
  }, []);

  const handleToggleComments = useCallback(
    async (postId: number) => {
      const nextOpen = !openCommentsRef.current[postId];
      setOpenComments((prev) => ({ ...prev, [postId]: nextOpen }));
      if (nextOpen && !commentsByPostRef.current[postId]) {
        setLoadingComments((prev) => ({ ...prev, [postId]: true }));
        try {
          const list = await fetchDevAnnouncementComments(token, postId);
          setCommentsByPost((prev) => ({ ...prev, [postId]: list }));
        } catch {
          // ignore
        } finally {
          setLoadingComments((prev) => ({ ...prev, [postId]: false }));
        }
      }
    },
    [token]
  );

  const handleCommentsUpdated = useCallback(
    (postId: number, updater: (prev: DevAnnouncementComment[]) => DevAnnouncementComment[]) => {
      setCommentsByPost((prev) => ({ ...prev, [postId]: updater(prev[postId] ?? []) }));
    },
    []
  );

  const handleCommentCountDelta = useCallback((postId: number, delta: number) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === postId ? { ...it, comment_count: Math.max(0, it.comment_count + delta) } : it
      )
    );
  }, []);

  const openFeedback = (kind: 'bug' | 'suggestion' | 'feedback') => {
    window.dispatchEvent(new CustomEvent('n2sac:open-feedback', { detail: { kind } }));
  };

  const radius = isMaterialYou ? 26 : 16;

  return (
    <div data-dev-channel style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* 1. CHANNEL HEADER CARD */}
      <ExpressiveSegmentedCard index={0} total={1} variant="default" style={{ padding: '18px 18px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 13, minWidth: 0 }}>
            <IconShapeContainer
              shapeVariant="cookie6"
              size={48}
              active={composerOpen}
              morphing={loading}
              containerColor={tokens.primaryContainer}
              contentColor={tokens.onPrimaryContainer}
            >
              <Code2 size={22} />
            </IconShapeContainer>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: tokens.onSurface }}>
                  Canal de Desenvolvimento
                </h2>
                <span
                  style={{
                    fontSize: '0.68rem',
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: 999,
                    backgroundColor: tokens.primaryContainer,
                    color: tokens.onPrimaryContainer,
                    letterSpacing: '0.04em',
                    textTransform: 'uppercase',
                  }}
                >
                  Oficial
                </span>
              </div>
              <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: tokens.onSurfaceVariant }}>
                Novidades, changelogs, enquetes e bastidores direto dos devs do n²sac
              </p>
            </div>
          </div>

          {canPublish && (
            <EnhancedMorphButton
              size="md"
              variant={composerOpen ? 'tonal' : 'filled'}
              icon={composerOpen ? <X size={16} /> : <Plus size={16} />}
              onClick={() => {
                if (composerOpen) {
                  setEditingItem(null);
                  setComposerOpen(false);
                } else {
                  setEditingItem(null);
                  setComposerOpen(true);
                }
              }}
            >
              {composerOpen ? 'Fechar' : 'Publicar'}
            </EnhancedMorphButton>
          )}
        </div>

        {/* Feedback quick actions */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            marginTop: 14,
            paddingTop: 12,
            borderTop: `1px solid ${tokens.outlineVariant}`,
          }}
        >
          <button
            type="button"
            className="dev-pill-press"
            onClick={() => openFeedback('bug')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 999,
              border: `1px solid ${tokens.error}44`,
              backgroundColor: `${tokens.errorContainer}88`,
              color: tokens.onErrorContainer,
              fontWeight: 700,
              fontSize: '0.77rem',
              cursor: 'pointer',
            }}
          >
            <Bug size={14} /> Reportar bug
          </button>
          <button
            type="button"
            className="dev-pill-press"
            onClick={() => openFeedback('suggestion')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 999,
              border: `1px solid ${tokens.primary}44`,
              backgroundColor: `${tokens.primaryContainer}88`,
              color: tokens.onPrimaryContainer,
              fontWeight: 700,
              fontSize: '0.77rem',
              cursor: 'pointer',
            }}
          >
            <Lightbulb size={14} /> Sugerir recurso
          </button>
          <button
            type="button"
            className="dev-pill-press"
            onClick={() => openFeedback('feedback')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 999,
              border: `1px solid ${tokens.outlineVariant}`,
              backgroundColor: tokens.surfaceContainerHigh,
              color: tokens.onSurface,
              fontWeight: 700,
              fontSize: '0.77rem',
              cursor: 'pointer',
            }}
          >
            <MessageSquareHeart size={14} /> Enviar feedback
          </button>
        </div>
      </ExpressiveSegmentedCard>

      {/* 2. COLLAPSIBLE COMPOSER / EDIT FORM (mounted via Expandable only when open) */}
      {canPublish && (
        <div data-no-size-morph>
          <Expandable open={composerOpen}>
            <DevAnnouncementComposer
              token={token}
              editingItem={editingItem}
              radius={radius}
              onSaved={handleComposerSaved}
              onCancel={handleComposerCancel}
              onError={setError}
            />
          </Expandable>
        </div>
      )}

      {/* 3. FILTER & SEARCH BAR */}
      {items.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div
            className="dev-search-pill"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '7px 12px',
              borderRadius: isMaterialYou ? 999 : 12,
              backgroundColor: tokens.surfaceContainerLow,
              border: `1px solid ${tokens.outlineVariant}`,
            }}
          >
            <Search size={15} color={tokens.onSurfaceVariant} style={{ flexShrink: 0 }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por título, versão, dev ou conteúdo..."
              style={{
                flex: 1,
                border: 'none',
                outline: 'none',
                background: 'transparent',
                color: tokens.onSurface,
                fontSize: '0.84rem',
              }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Limpar busca"
                className="nsac-chat-icon-swap"
                onClick={() => setSearchQuery('')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: tokens.onSurfaceVariant,
                  cursor: 'pointer',
                  padding: 2,
                  display: 'inline-flex',
                }}
              >
                <X size={15} />
              </button>
            )}
          </div>

          <div className="nsac-scroll-strip" style={{ gap: 6, paddingBottom: 2 }}>
            {(['all', ...DEV_TAGS] as const).map((t) => {
              const count = tagCounts[t] ?? 0;
              if (t !== 'all' && count === 0) return null;
              const active = activeTagFilter === t;
              return (
                <button
                  key={t}
                  type="button"
                  className="dev-pill-press"
                  onClick={() => setActiveTagFilter(t)}
                  style={{
                    flex: '0 0 auto',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    height: 30,
                    padding: '0 11px',
                    borderRadius: 999,
                    border: `1px solid ${active ? tokens.primary : tokens.outlineVariant}`,
                    backgroundColor: active ? tokens.primary : tokens.surfaceContainerHigh,
                    color: active ? tokens.onPrimary : tokens.onSurfaceVariant,
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>{t === 'all' ? 'Todos' : `#${t}`}</span>
                  <span
                    style={{
                      padding: '0 5px',
                      borderRadius: 999,
                      fontSize: '0.68rem',
                      backgroundColor: active ? tokens.onPrimary : tokens.surfaceContainerHighest,
                      color: active ? tokens.primary : tokens.onSurface,
                    }}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div
          className="dev-list-item-in"
          style={{
            padding: '10px 14px',
            borderRadius: 14,
            backgroundColor: tokens.errorContainer,
            color: tokens.onErrorContainer,
            fontSize: '0.84rem',
            fontWeight: 600,
          }}
        >
          {error}
        </div>
      )}

      {/* 4. FEED (ALL posts rendered, no pagination/hiding) */}
      {loading ? (
        <MorphingLoadingState label="Carregando atualizações do n²sac..." />
      ) : filteredItems.length === 0 ? (
        <ExpressiveSegmentedCard
          index={0}
          total={1}
          style={{ padding: 28, textAlign: 'center', color: tokens.onSurfaceVariant }}
        >
          <Megaphone size={28} style={{ opacity: 0.55, marginBottom: 8 }} />
          <div style={{ fontWeight: 700, color: tokens.onSurface }}>
            {items.length === 0 ? 'Nenhum anúncio ainda' : 'Nenhum resultado para esse filtro'}
          </div>
          <div style={{ fontSize: '0.82rem', marginTop: 4 }}>
            {items.length === 0
              ? 'Quando os desenvolvedores publicarem novidades ou correções, elas aparecerão aqui.'
              : 'Tente limpar a busca ou escolher outra categoria.'}
          </div>
        </ExpressiveSegmentedCard>
      ) : (
        <div data-no-size-morph style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {initialUnreadIds.size > 0 && activeTagFilter === 'all' && !searchQuery && (
            <div
              className="dev-list-item-in"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '4px 4px',
              }}
            >
              <div style={{ flex: 1, height: 1, backgroundColor: `${tokens.primary}44` }} />
              <span
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  color: tokens.primary,
                  padding: '2px 10px',
                  borderRadius: 999,
                  backgroundColor: `${tokens.primaryContainer}88`,
                  letterSpacing: '0.03em',
                }}
              >
                {initialUnreadIds.size === 1
                  ? '1 novo anúncio'
                  : `${initialUnreadIds.size} novos anúncios`}
              </span>
              <div style={{ flex: 1, height: 1, backgroundColor: `${tokens.primary}44` }} />
            </div>
          )}

          {filteredItems.map((item, idx) => (
            <DevAnnouncementCard
              key={item.id}
              item={item}
              idx={idx}
              total={filteredItems.length}
              token={token}
              canPublish={canPublish}
              isMaterialYou={isMaterialYou}
              isUnreadNew={initialUnreadIds.has(item.id)}
              isFlashing={flashingId === item.id}
              isCopied={copiedPostId === item.id}
              isDeleting={deletingId === item.id}
              isPickerOpen={pickerPostId === item.id}
              bouncedEmoji={bouncedReaction?.postId === item.id ? bouncedReaction.emoji : null}
              isCommentsOpen={Boolean(openComments[item.id])}
              comments={commentsByPost[item.id]}
              loadingComments={Boolean(loadingComments[item.id])}
              onOpenProfile={openProfile}
              onShare={handleSharePost}
              onTogglePin={handleTogglePin}
              onEdit={handleOpenEdit}
              onDelete={handleDelete}
              onOpenLightbox={handleOpenLightbox}
              onVotePoll={handleVotePoll}
              onToggleReaction={handleToggleReaction}
              onTogglePicker={handleTogglePicker}
              onToggleComments={handleToggleComments}
              onCommentsUpdated={handleCommentsUpdated}
              onCommentCountDelta={handleCommentCountDelta}
              onError={setError}
            />
          ))}
        </div>
      )}

      {/* 5. LIGHTBOX */}
      {lightbox && (
        <AnimatedImageLightbox
          token={token}
          src={lightbox.src}
          alt={lightbox.alt}
          originEl={lightbox.originEl}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
};

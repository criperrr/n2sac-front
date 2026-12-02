import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Send,
  Sparkles,
} from 'lucide-react';
import { fetchSurveyStatus, submitSurveyResponse } from '../../api/nsacClient';
import type { SurveyMaterialYouUsage, SurveyScoreValue } from '../../api/types';
import { trackFeatureUsage } from '../../telemetry/usageTelemetry';
import { useM3Theme } from '../../theme/ThemeContext';
import { ExpressiveModal, ModalHeader } from '../expressive/ExpressiveModal';
import {
  EnhancedMorphButton,
  ExpressiveSegmentedCard,
} from '../expressive/ExpressivePrimitives';
import { MorphingShapeIndicator } from '../expressive/ShapeMorph';

export const ACTIVE_SURVEY_ID = 'pulse_2026_design_v1';

const ANSWERED_STORAGE_KEY = `nsac_survey_answered_${ACTIVE_SURVEY_ID}`;

interface SurveyQuestionDef {
  key: string;
  prompt: string;
  hint: string;
}

const RATING_OPTIONS: {
  value: SurveyScoreValue;
  label: string;
  tone: 'success' | 'primary' | 'neutral' | 'warning' | 'error';
}[] = [
  { value: 2, label: 'Muito satisfeito', tone: 'success' },
  { value: 1, label: 'Satisfeito', tone: 'primary' },
  { value: 0, label: 'Médio', tone: 'neutral' },
  { value: -1, label: 'Insatisfeito', tone: 'warning' },
  { value: -2, label: 'Muito insatisfeito', tone: 'error' },
];

const MATERIAL_YOU_CHOICES: { value: SurveyMaterialYouUsage; label: string }[] = [
  { value: 'always', label: 'Uso sempre o Material You' },
  { value: 'tried_prefer_default', label: 'Já testei, mas prefiro o Padrão' },
  { value: 'never_tried', label: 'Nunca testei' },
];

function readAnsweredLocally(): boolean {
  try {
    return localStorage.getItem(ANSWERED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function detectClientPlatform(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const hasAndroidBridge =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { NsacAndroidTheme?: unknown }).NsacAndroidTheme);
  if (hasAndroidBridge) return 'android_apk';
  if (/Android/i.test(ua)) return 'android_web';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'web';
}

export const QuickSurveyBanner: React.FC<{ token: string }> = ({ token }) => {
  const { tokens, isMaterialYou, settings, effectiveIsDark, effectiveIsAmoled } = useM3Theme();
  const [visible, setVisible] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [scores, setScores] = useState<Record<string, SurveyScoreValue>>({});
  const [materialYouUsage, setMaterialYouUsage] = useState<SurveyMaterialYouUsage | null>(null);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!token) return;
    if (readAnsweredLocally()) {
      setVisible(false);
      return;
    }
    let cancelled = false;
    fetchSurveyStatus(token, ACTIVE_SURVEY_ID)
      .then((res) => {
        if (cancelled) return;
        if (res.answered) {
          try {
            localStorage.setItem(ANSWERED_STORAGE_KEY, '1');
          } catch {
            // ignore storage errors
          }
          setVisible(false);
        } else {
          setVisible(true);
        }
      })
      .catch(() => {
        // Stay hidden if offline or older server without survey routes.
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
      }
    };
  }, []);

  const currentThemeCaption = useMemo(() => {
    const ds = isMaterialYou ? 'Material You' : 'Visual Padrão';
    const shade = effectiveIsAmoled ? 'AMOLED' : effectiveIsDark ? 'Escuro' : 'Claro';
    return `Atualmente no seu aparelho: ${ds} (${shade})`;
  }, [isMaterialYou, effectiveIsAmoled, effectiveIsDark]);

  const questions: SurveyQuestionDef[] = useMemo(
    () => [
      {
        key: 'design',
        prompt: 'O que você acha do visual e design geral do n²sac?',
        hint: 'Cores, organização, leitura e botões',
      },
      {
        key: 'theme_satisfaction',
        prompt: 'O que você acha do tema que está usando hoje?',
        hint: currentThemeCaption,
      },
      {
        key: 'boletim',
        prompt: 'Como está a experiência no Boletim, notas e frequência?',
        hint: 'Visualização de notas, médias e faltas',
      },
      {
        key: 'ranking',
        prompt: 'O que você acha do Ranking e comparação com a turma?',
        hint: 'Filtros, posições e comparativo',
      },
      {
        key: 'social_turma',
        prompt: 'Como está a parte de Perfil, amigos, chat e aba Turma?',
        hint: 'Conversas, avisos, conexões e personalização',
      },
      {
        key: 'performance',
        prompt: 'Como está a velocidade e fluidez no seu celular?',
        hint: 'Abertura de telas, animações e carregamento',
      },
    ],
    [currentThemeCaption]
  );

  const totalSteps = questions.length + 1; // 6 rating steps + 1 final step
  const isFinalStep = step === questions.length;
  const currentQuestion = !isFinalStep ? questions[step] : null;
  const currentValue = currentQuestion ? scores[currentQuestion.key] : undefined;

  const resolveToneColors = (
    tone: (typeof RATING_OPTIONS)[number]['tone'],
    selected: boolean
  ) => {
    switch (tone) {
      case 'success':
        return {
          dot: tokens.gradeSuccess,
          bg: selected ? tokens.gradeSuccessContainer : tokens.surfaceContainer,
          fg: selected ? tokens.onGradeSuccessContainer : tokens.onSurface,
          border: selected ? tokens.gradeSuccess : tokens.outlineVariant,
        };
      case 'primary':
        return {
          dot: tokens.primary,
          bg: selected ? tokens.primaryContainer : tokens.surfaceContainer,
          fg: selected ? tokens.onPrimaryContainer : tokens.onSurface,
          border: selected ? tokens.primary : tokens.outlineVariant,
        };
      case 'warning':
        return {
          dot: tokens.gradeWarning,
          bg: selected ? tokens.gradeWarningContainer : tokens.surfaceContainer,
          fg: selected ? tokens.onGradeWarningContainer : tokens.onSurface,
          border: selected ? tokens.gradeWarning : tokens.outlineVariant,
        };
      case 'error':
        return {
          dot: tokens.error,
          bg: selected ? tokens.errorContainer : tokens.surfaceContainer,
          fg: selected ? tokens.onErrorContainer : tokens.onSurface,
          border: selected ? tokens.error : tokens.outlineVariant,
        };
      case 'neutral':
      default:
        return {
          dot: tokens.onSurfaceVariant,
          bg: selected ? tokens.surfaceContainerHighest : tokens.surfaceContainer,
          fg: tokens.onSurface,
          border: selected ? tokens.outline : tokens.outlineVariant,
        };
    }
  };

  const handlePickScore = (questionKey: string, value: SurveyScoreValue) => {
    setScores((prev) => ({ ...prev, [questionKey]: value }));
    setErrorMsg(null);
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
    }
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      setStep((curr) => Math.min(questions.length, curr + 1));
    }, 180);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await submitSurveyResponse(token, ACTIVE_SURVEY_ID, {
        scores,
        material_you_usage: materialYouUsage,
        comment: comment.trim() || null,
        theme_snapshot: {
          design_system: settings.designSystem,
          mode: settings.mode,
          preset: settings.presetId,
          seed_hex: settings.seedHex,
          dynamic_color: settings.useSystemDynamicColor,
          dark: effectiveIsDark,
          amoled: effectiveIsAmoled,
          platform: detectClientPlatform(),
          viewport_width: typeof window !== 'undefined' ? window.innerWidth : null,
        },
      });
      try {
        localStorage.setItem(ANSWERED_STORAGE_KEY, '1');
      } catch {
        // ignore storage errors
      }
      trackFeatureUsage('survey_submit');
      setSubmitted(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível enviar agora. Tente novamente.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!visible && !modalOpen) return null;

  const progressPct = Math.round(((Math.min(step, totalSteps - 1) + 1) / totalSteps) * 100);

  return (
    <>
      {visible && (
        <div ref={cardRef} style={{ marginBottom: 14 }}>
          <ExpressiveSegmentedCard index={0} total={1} style={{ padding: '12px 14px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 180px' }}>
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: isMaterialYou ? 12 : 9,
                    backgroundColor: tokens.primaryContainer,
                    color: tokens.onPrimaryContainer,
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Sparkles size={17} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: '0.88rem', color: tokens.onSurface }}>
                    Pesquisa rápida do n²sac (~30s)
                  </div>
                  <div style={{ fontSize: '0.75rem', color: tokens.onSurfaceVariant, marginTop: 1 }}>
                    Avalie o visual e as funções para decidirmos o que melhorar.
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <EnhancedMorphButton
                  size="sm"
                  variant="filled"
                  onClick={() => {
                    trackFeatureUsage('survey_open');
                    setSubmitted(false);
                    setErrorMsg(null);
                    setModalOpen(true);
                  }}
                >
                  Responder
                </EnhancedMorphButton>
              </div>
            </div>
          </ExpressiveSegmentedCard>
        </div>
      )}

      {modalOpen && (
        <ExpressiveModal
          ariaLabel="Pesquisa rápida sobre o n²sac"
          maxWidth={460}
          originEl={cardRef.current}
          onClose={() => {
            setModalOpen(false);
            if (submitted) setVisible(false);
          }}
        >
          {(close) => (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <ModalHeader
                icon={<Sparkles size={20} />}
                eyebrow={
                  submitted
                    ? 'Pesquisa concluída'
                    : `Pesquisa rápida • ${step + 1} de ${totalSteps}`
                }
                title={submitted ? 'Obrigado!' : 'Como está o n²sac?'}
                onClose={() =>
                  close(() => {
                    setModalOpen(false);
                    if (submitted) setVisible(false);
                  })
                }
              />

              {!submitted && (
                <div
                  aria-hidden="true"
                  style={{
                    height: 6,
                    width: '100%',
                    borderRadius: 999,
                    backgroundColor: tokens.surfaceContainerHighest,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      width: `${progressPct}%`,
                      borderRadius: 999,
                      backgroundColor: tokens.primary,
                      transition: 'width 240ms cubic-bezier(0.2, 0, 0, 1)',
                    }}
                  />
                </div>
              )}

              {submitted ? (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    textAlign: 'center',
                    gap: 10,
                    padding: '16px 8px 6px',
                  }}
                >
                  <div
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: 999,
                      backgroundColor: tokens.gradeSuccessContainer,
                      color: tokens.onGradeSuccessContainer,
                      display: 'grid',
                      placeItems: 'center',
                    }}
                  >
                    <CheckCircle2 size={28} />
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '1.02rem', color: tokens.onSurface }}>
                    Sua avaliação foi registrada!
                  </div>
                  <div style={{ fontSize: '0.84rem', color: tokens.onSurfaceVariant, lineHeight: 1.45 }}>
                    Valeu demais por responder — isso ajuda diretamente nas próximas atualizações do app.
                  </div>
                  <div style={{ width: '100%', marginTop: 8 }}>
                    <EnhancedMorphButton
                      variant="filled"
                      size="md"
                      fullWidth
                      onClick={() =>
                        close(() => {
                          setModalOpen(false);
                          setVisible(false);
                        })
                      }
                    >
                      Voltar para o app
                    </EnhancedMorphButton>
                  </div>
                </div>
              ) : currentQuestion ? (
                <div key={currentQuestion.key} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <div
                      style={{
                        fontSize: '1.02rem',
                        fontWeight: 800,
                        color: tokens.onSurface,
                        lineHeight: 1.35,
                      }}
                    >
                      {currentQuestion.prompt}
                    </div>
                    <div
                      style={{
                        fontSize: '0.78rem',
                        color: tokens.onSurfaceVariant,
                        marginTop: 4,
                      }}
                    >
                      {currentQuestion.hint}
                    </div>
                  </div>

                  <div
                    role="radiogroup"
                    aria-label={currentQuestion.prompt}
                    style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                  >
                    {RATING_OPTIONS.map((opt) => {
                      const selected = currentValue === opt.value;
                      const c = resolveToneColors(opt.tone, selected);
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className="dev-pill-press"
                          onClick={() => handlePickScore(currentQuestion.key, opt.value)}
                          style={{
                            width: '100%',
                            minHeight: 46,
                            padding: '10px 14px',
                            borderRadius: isMaterialYou ? 18 : 12,
                            border: `1.5px solid ${c.border}`,
                            backgroundColor: c.bg,
                            color: c.fg,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            fontSize: '0.9rem',
                            fontWeight: selected ? 800 : 600,
                            textAlign: 'left',
                            cursor: 'pointer',
                            transition: 'background-color 140ms ease, border-color 140ms ease',
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            <span
                              aria-hidden="true"
                              style={{
                                width: 10,
                                height: 10,
                                borderRadius: 999,
                                backgroundColor: c.dot,
                                flexShrink: 0,
                              }}
                            />
                            <span>{opt.label}</span>
                          </span>
                          {selected && <Check size={17} strokeWidth={2.8} style={{ flexShrink: 0 }} />}
                        </button>
                      );
                    })}
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 4,
                    }}
                  >
                    <EnhancedMorphButton
                      variant="outlined"
                      size="sm"
                      disabled={step === 0}
                      icon={<ArrowLeft size={14} />}
                      onClick={() => setStep((s) => Math.max(0, s - 1))}
                    >
                      Voltar
                    </EnhancedMorphButton>

                    <EnhancedMorphButton
                      variant="tonal"
                      size="sm"
                      disabled={currentValue === undefined}
                      icon={<ArrowRight size={14} />}
                      onClick={() => setStep((s) => Math.min(questions.length, s + 1))}
                    >
                      Próxima
                    </EnhancedMorphButton>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div>
                    <div style={{ fontSize: '0.94rem', fontWeight: 800, color: tokens.onSurface }}>
                      Você já usou o tema Material You?
                    </div>
                    <div style={{ fontSize: '0.76rem', color: tokens.onSurfaceVariant, marginTop: 2 }}>
                      Opcional • ajuda a decidir quais temas manter e evoluir
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 8 }}>
                      {MATERIAL_YOU_CHOICES.map((choice) => {
                        const selected = materialYouUsage === choice.value;
                        return (
                          <button
                            key={choice.value}
                            type="button"
                            className="dev-pill-press"
                            onClick={() =>
                              setMaterialYouUsage((prev) =>
                                prev === choice.value ? null : choice.value
                              )
                            }
                            style={{
                              width: '100%',
                              minHeight: 42,
                              padding: '8px 13px',
                              borderRadius: isMaterialYou ? 16 : 10,
                              border: `1.5px solid ${selected ? tokens.primary : tokens.outlineVariant}`,
                              backgroundColor: selected
                                ? tokens.primaryContainer
                                : tokens.surfaceContainer,
                              color: selected ? tokens.onPrimaryContainer : tokens.onSurface,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              fontSize: '0.84rem',
                              fontWeight: selected ? 800 : 600,
                              textAlign: 'left',
                              cursor: 'pointer',
                            }}
                          >
                            <span>{choice.label}</span>
                            {selected && <Check size={15} strokeWidth={2.8} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="quick-survey-comment"
                      style={{
                        display: 'block',
                        fontSize: '0.82rem',
                        fontWeight: 800,
                        color: tokens.onSurface,
                        marginBottom: 6,
                      }}
                    >
                      Se pudesse mudar uma ou mais coisas no site, o que seria? (opcional)
                    </label>
                    <textarea
                      id="quick-survey-comment"
                      rows={3}
                      maxLength={500}
                      placeholder="Ex: mais opções no ranking, tema diferente, algo no boletim..."
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: 12,
                        border: `1px solid ${tokens.outlineVariant}`,
                        backgroundColor: tokens.surfaceContainerLowest,
                        color: tokens.onSurface,
                        fontSize: '0.86rem',
                        resize: 'vertical',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>

                  {errorMsg && (
                    <div
                      style={{
                        padding: '8px 12px',
                        borderRadius: 10,
                        backgroundColor: tokens.errorContainer,
                        color: tokens.onErrorContainer,
                        fontSize: '0.78rem',
                        fontWeight: 600,
                      }}
                    >
                      {errorMsg}
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 2,
                    }}
                  >
                    <EnhancedMorphButton
                      variant="outlined"
                      size="sm"
                      disabled={submitting}
                      icon={<ArrowLeft size={14} />}
                      onClick={() => setStep(questions.length - 1)}
                    >
                      Voltar
                    </EnhancedMorphButton>

                    <EnhancedMorphButton
                      variant="filled"
                      size="md"
                      disabled={submitting || Object.keys(scores).length === 0}
                      icon={
                        submitting ? (
                          <MorphingShapeIndicator size={15} label="Enviando pesquisa" />
                        ) : (
                          <Send size={14} />
                        )
                      }
                      onClick={() => void handleSubmit()}
                    >
                      {submitting ? 'Enviando...' : 'Enviar pesquisa'}
                    </EnhancedMorphButton>
                  </div>
                </div>
              )}
            </div>
          )}
        </ExpressiveModal>
      )}
    </>
  );
};

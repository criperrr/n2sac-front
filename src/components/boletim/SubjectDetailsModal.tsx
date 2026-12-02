import React from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { UnifiedBimesterData } from '../../api/types';
import { useM3Theme } from '../../theme/ThemeContext';
import {
  CTI_MAX_POINTS_TOTAL,
  formatPtBr,
  type SubjectAcademicAnalysis,
} from '../../utils/boletimHelpers';
import { renderSubjectIcon, stripAccents } from '../../utils/subjectIcons';
import { ExpressiveModal, MetricTile, ModalHeader } from '../expressive/ExpressiveModal';
import {
  ExpressiveGradeCompareBar,
  ExpressiveSegmentedCard,
} from '../expressive/ExpressivePrimitives';
import { GradeRevealScore } from '../GradeRevealScore';

/**
 * CENTERED PORTAL MODAL FOR DETAILED SUBJECT BREAKDOWN
 * Rendered via `createPortal(..., document.body)` so it is NEVER trapped inside
 * any transformed parent container and always centers cleanly in the viewport.
 */
export interface SubjectNewGradeBanner {
  bimester: number;
  personalGrade: number | null;
  classAverage: number | null;
  previousGrade: number | null;
  eyebrow?: string;
  headline?: string;
  allSubjects?: { subject: string; bimester: number; personal_grade: number | null }[];
  onSelectSubject?: (subject: string, bimester: number) => void;
}

export const SubjectEvolutionMiniChart: React.FC<{
  bimesters: UnifiedBimesterData[];
  highlightBimester?: number | null;
}> = ({ bimesters, highlightBimester = null }) => {
  const { tokens } = useM3Theme();
  const sorted = [...bimesters].sort((a, b) => a.bimester - b.bimester);
  const postedAny = sorted.some((b) => b.personal.grade !== null || b.class.averageGrade !== null);
  if (!postedAny) return null;

  const width = 320;
  const height = 116;
  const padL = 24;
  const padR = 16;
  const padT = 14;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xOf = (idx: number) => padL + (sorted.length > 1 ? (idx / (sorted.length - 1)) * plotW : plotW / 2);
  const yOf = (val: number) => padT + (1 - Math.max(0, Math.min(10, val)) / 10) * plotH;

  const personalPts = sorted
    .map((b, i) => (b.personal.grade !== null ? { x: xOf(i), y: yOf(b.personal.grade), val: b.personal.grade, bi: b.bimester } : null))
    .filter((p): p is { x: number; y: number; val: number; bi: number } => p !== null);
  const classPts = sorted
    .map((b, i) => (b.class.averageGrade !== null ? { x: xOf(i), y: yOf(b.class.averageGrade), val: b.class.averageGrade, bi: b.bimester } : null))
    .filter((p): p is { x: number; y: number; val: number; bi: number } => p !== null);

  const linePath = (pts: { x: number; y: number }[]) =>
    pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

  return (
    <div
      style={{
        padding: '12px 14px 10px',
        borderRadius: 18,
        backgroundColor: tokens.surfaceContainerHigh,
        border: `1px solid ${tokens.outlineVariant}`,
        marginBottom: 16,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.74rem', fontWeight: 800, color: tokens.onSurface, textTransform: 'uppercase', letterSpacing: '0.02em' }}>
          Evolução Bimestral
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.7rem', color: tokens.onSurfaceVariant, fontWeight: 700 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: 99, backgroundColor: tokens.primary }} /> Sua nota
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: 99, backgroundColor: tokens.outline }} /> Sala (M.T.)
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}>
        {[0, 6, 10].map((tick) => {
          const y = yOf(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke={tick === 6 ? tokens.gradeWarning : tokens.outlineVariant}
                strokeWidth={tick === 6 ? 1.1 : 0.7}
                strokeDasharray={tick === 6 ? '4 3' : undefined}
                opacity={tick === 6 ? 0.75 : 0.5}
              />
              <text
                x={padL - 5}
                y={y + 3}
                textAnchor="end"
                fontSize="9"
                fill={tick === 6 ? tokens.gradeWarning : tokens.onSurfaceVariant}
                fontWeight={tick === 6 ? 800 : 600}
              >
                {tick}
              </text>
            </g>
          );
        })}

        {classPts.length >= 2 && (
          <path d={linePath(classPts)} fill="none" stroke={tokens.outline} strokeWidth={2} strokeDasharray="4 3" strokeLinecap="round" />
        )}
        {personalPts.length >= 2 && (
          <path d={linePath(personalPts)} fill="none" stroke={tokens.primary} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" />
        )}

        {classPts.map((p) => (
          <circle key={`c-${p.bi}`} cx={p.x} cy={p.y} r={3} fill={tokens.surfaceContainerHigh} stroke={tokens.outline} strokeWidth={1.8} />
        ))}

        {personalPts.map((p) => {
          const isNew = highlightBimester === p.bi;
          return (
            <g key={`p-${p.bi}`}>
              {isNew && <circle cx={p.x} cy={p.y} r={8} fill={tokens.primary} opacity={0.22} />}
              <circle cx={p.x} cy={p.y} r={isNew ? 4.8 : 3.8} fill={tokens.primary} stroke={tokens.surfaceContainerHigh} strokeWidth={1.8} />
              <text
                x={p.x}
                y={p.y - 8}
                textAnchor="middle"
                fontSize="9.5"
                fontWeight={800}
                fill={tokens.onSurface}
              >
                {formatPtBr(p.val, 1)}
              </text>
            </g>
          );
        })}

        {sorted.map((b, i) => (
          <text
            key={`lbl-${b.bimester}`}
            x={xOf(i)}
            y={height - 4}
            textAnchor="middle"
            fontSize="9.5"
            fontWeight={highlightBimester === b.bimester ? 800 : 600}
            fill={highlightBimester === b.bimester ? tokens.primary : tokens.onSurfaceVariant}
          >
            {b.bimester}º Bim
          </text>
        ))}
      </svg>
    </div>
  );
};

export const SubjectDetailsModal: React.FC<{
  analysis: SubjectAcademicAnalysis;
  classCode: string;
  year: number;
  originEl: HTMLElement | null;
  onClose: () => void;
  newGradeBanner?: SubjectNewGradeBanner | null;
}> = ({ analysis, classCode, year, originEl, onClose, newGradeBanner = null }) => {
  const { tokens } = useM3Theme();
  const { subject } = analysis;
  const goalPositive = analysis.goalStatus === 'passed_24' || analysis.goalStatus === 'completed_pass';
  const goalNegative = analysis.goalStatus === 'needs_recovery' || analysis.goalStatus === 'completed_fail';
  const goalColor = goalPositive
    ? tokens.onGradeSuccessContainer
    : goalNegative
      ? tokens.onErrorContainer
      : tokens.onGradeWarningContainer;

  const bannerBimesterData = newGradeBanner
    ? subject.bimesters.find((b) => b.bimester === newGradeBanner.bimester) ?? null
    : null;
  const bannerGrade = newGradeBanner?.personalGrade ?? bannerBimesterData?.personal.grade ?? analysis.latestGrade;
  const bannerClassAvg = newGradeBanner?.classAverage ?? bannerBimesterData?.class.averageGrade ?? analysis.classAvg;
  const bannerPrevGrade = newGradeBanner?.previousGrade ?? analysis.previousGrade;
  const bannerDiffClass =
    bannerGrade !== null && bannerClassAvg !== null ? bannerGrade - bannerClassAvg : null;
  const bannerEvolution =
    bannerGrade !== null && bannerPrevGrade !== null ? bannerGrade - bannerPrevGrade : null;

  return (
    <ExpressiveModal ariaLabel={`Detalhes de ${subject.subjectName}`} onClose={onClose} originEl={originEl}>
      {(close) => (
      <>
        <ModalHeader
          icon={renderSubjectIcon(subject.subjectName, 21)}
          eyebrow={
            newGradeBanner
              ? newGradeBanner.eyebrow || `Nova nota lançada • ${classCode} • ${year}`
              : `${classCode} • Ano Letivo ${year}`
          }
          title={subject.subjectName}
          onClose={() => close()}
        />

        {newGradeBanner && (
          <div
            style={{
              marginTop: 14,
              padding: '14px 16px',
              borderRadius: 20,
              backgroundColor: tokens.primaryContainer,
              color: tokens.onPrimaryContainer,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {newGradeBanner.headline && (
              <div style={{ fontSize: '0.8rem', fontWeight: 700, opacity: 0.92 }}>
                {newGradeBanner.headline}
              </div>
            )}
            {newGradeBanner.allSubjects && newGradeBanner.allSubjects.length > 1 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {newGradeBanner.allSubjects.map((item) => {
                  const active =
                    stripAccents(item.subject) === stripAccents(subject.subjectName) &&
                    item.bimester === newGradeBanner.bimester;
                  return (
                    <button
                      key={`${item.subject}-${item.bimester}`}
                      type="button"
                      onClick={() => newGradeBanner.onSelectSubject?.(item.subject, item.bimester)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 999,
                        border: 'none',
                        backgroundColor: active ? tokens.primary : 'rgba(0,0,0,0.14)',
                        color: active ? tokens.onPrimary : tokens.onPrimaryContainer,
                        fontSize: '0.74rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      {item.subject}
                      {item.personal_grade !== null ? `: ${formatPtBr(item.personal_grade, 1)}` : ''}
                    </button>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', opacity: 0.85 }}>
                  {newGradeBanner.bimester}º Bimestre • Nova Nota
                </div>
                <div style={{ marginTop: 2 }}>
                  <GradeRevealScore target={bannerGrade} phase="counting" size="hero" />
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                {bannerDiffClass !== null && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '4px 10px',
                      borderRadius: 999,
                      backgroundColor: 'rgba(0,0,0,0.14)',
                      fontSize: '0.74rem',
                      fontWeight: 800,
                    }}
                  >
                    <Users size={12} /> Sala {formatPtBr(bannerClassAvg!, 1)} ({bannerDiffClass >= 0 ? '+' : ''}
                    {formatPtBr(bannerDiffClass, 1)})
                  </span>
                )}
                {bannerEvolution !== null && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '4px 10px',
                      borderRadius: 999,
                      backgroundColor: 'rgba(0,0,0,0.14)',
                      fontSize: '0.74rem',
                      fontWeight: 800,
                    }}
                  >
                    {bannerEvolution >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                    Evolução: {formatPtBr(bannerPrevGrade!, 1)} → {formatPtBr(bannerGrade!, 1)} (
                    {bannerEvolution >= 0 ? '+' : ''}
                    {formatPtBr(bannerEvolution, 1)})
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Summary Metrics Grid: Média, Soma de Pontos / 24, Meta p/ Aprovação Direta, Total de Faltas */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 10,
            marginTop: 18,
            marginBottom: 16,
          }}
        >
          <MetricTile
            label="Média Atual / Final"
            value={analysis.personalAvg !== null ? analysis.personalAvg.toFixed(2) : 'Em curso'}
            caption={`Sala (M.T.): ${analysis.classAvg !== null ? analysis.classAvg.toFixed(2) : '—'}`}
            background={tokens.primaryContainer}
            color={tokens.onPrimaryContainer}
          />
          <MetricTile
            label="Pontos Acumulados"
            value={
              <>
                {analysis.accumulatedPoints.toFixed(1)}{' '}
                <span style={{ fontSize: '0.95rem', fontWeight: 600 }}>/ 24,0</span>
              </>
            }
            caption={`Máximo anual: ${CTI_MAX_POINTS_TOTAL.toFixed(0)} pts`}
            background={tokens.secondaryContainer}
            color={tokens.onSecondaryContainer}
          />
          <MetricTile
            label={
              <>
                <Target size={13} />
                <span>Projeção (Média 6,0)</span>
              </>
            }
            value={analysis.goalBadgeText}
            caption={analysis.goalDetailText}
            compactValue
            background={
              goalPositive
                ? tokens.gradeSuccessContainer
                : goalNegative
                  ? tokens.errorContainer
                  : tokens.gradeWarningContainer
            }
            color={goalColor}
            captionColor={goalColor}
          />
          <MetricTile
            label="Total de Faltas"
            value={`${subject.results.totalAbsences} aulas`}
            caption={
              analysis.absenceSharePercent > 0
                ? `${analysis.absenceSharePercent.toFixed(1)}% das suas faltas no ano`
                : 'Nenhuma falta registrada'
            }
            background={tokens.surfaceContainerHigh}
            color={tokens.onSurface}
            borderColor={tokens.outlineVariant}
            labelColor={tokens.onSurfaceVariant}
            captionColor={tokens.onSurfaceVariant}
          />
        </div>

        {/* Bimester Evolution Sparkline Chart */}
        <SubjectEvolutionMiniChart
          bimesters={subject.bimesters}
          highlightBimester={newGradeBanner?.bimester ?? null}
        />

        {/* 4 Bimesters Segmented Breakdown */}
        <div style={{ fontSize: '0.78rem', fontWeight: 800, color: tokens.primary, marginBottom: 10, textTransform: 'uppercase' }}>
          Desempenho Detalhado nos 4 Bimestres (Sua Nota M.B. vs Média da Sala M.T.)
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {subject.bimesters.map((bi, idx) => {
            const pGrade = bi.personal.grade;
            const cGrade = bi.class.averageGrade;
            const diff = pGrade !== null && cGrade !== null ? pGrade - cGrade : null;
            const recCode = bi.personal.recoveryCode ?? 'NAC';
            const recMsg = bi.personal.recoveryMessage ?? 'Não Aconteceu';
            const isHighlightedNew = newGradeBanner?.bimester === bi.bimester;

            return (
              <ExpressiveSegmentedCard
                key={bi.bimester}
                index={idx}
                total={subject.bimesters.length}
                selected={isHighlightedNew}
                style={{ padding: '16px 18px' }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    marginBottom: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <Calendar size={18} color={tokens.primary} />
                    <span style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 800, fontSize: '1.05rem' }}>
                      {bi.bimester}º Bimestre
                    </span>
                    {isHighlightedNew && (
                      <span
                        style={{
                          padding: '2px 9px',
                          borderRadius: 999,
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          backgroundColor: tokens.primary,
                          color: tokens.onPrimary,
                          letterSpacing: '0.03em',
                        }}
                      >
                        NOVA NOTA
                      </span>
                    )}
                    <span
                      style={{
                        padding: '2px 9px',
                        borderRadius: 999,
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        backgroundColor: tokens.surfaceContainerHighest,
                        color: tokens.onSurfaceVariant,
                      }}
                    >
                      {bi.personal.absences} falta(s)
                    </span>
                  </div>

                  {/* Recovery Status Chip */}
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 11px',
                      borderRadius: 999,
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      backgroundColor:
                        recCode === 'SAT'
                          ? tokens.gradeWarningContainer
                          : recCode === 'INS' || recCode === 'NC'
                            ? tokens.errorContainer
                            : tokens.surfaceContainerHighest,
                      color:
                        recCode === 'SAT'
                          ? tokens.onGradeWarningContainer
                          : recCode === 'INS' || recCode === 'NC'
                            ? tokens.onErrorContainer
                            : tokens.onSurfaceVariant,
                    }}
                  >
                    {recCode === 'SAT' ? (
                      <CheckCircle2 size={14} />
                    ) : recCode === 'INS' || recCode === 'NC' ? (
                      <AlertTriangle size={14} />
                    ) : null}
                    <span>
                      Rec: {recCode} ({recMsg})
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 8,
                    marginBottom: 12,
                  }}
                >
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 14,
                      backgroundColor: tokens.surfaceContainerLowest,
                    }}
                  >
                    <div style={{ fontSize: '0.7rem', color: tokens.onSurfaceVariant }}>Sua Nota (M.B.)</div>
                    <div style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.25rem', fontWeight: 800 }}>
                      {pGrade !== null ? pGrade.toFixed(1) : '—'}
                      {bi.personal.recovery ? ' *' : ''}
                    </div>
                  </div>

                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 14,
                      backgroundColor: tokens.surfaceContainerLowest,
                    }}
                  >
                    <div style={{ fontSize: '0.7rem', color: tokens.onSurfaceVariant }}>Média Sala (M.T.)</div>
                    <div style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.25rem', fontWeight: 800 }}>
                      {cGrade !== null ? cGrade.toFixed(1) : '—'}
                    </div>
                  </div>

                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 14,
                      backgroundColor: tokens.surfaceContainerLowest,
                    }}
                  >
                    <div style={{ fontSize: '0.7rem', color: tokens.onSurfaceVariant }}>Diferença vs Sala</div>
                    <div
                      style={{
                        fontFamily: 'Outfit, sans-serif',
                        fontSize: '1.25rem',
                        fontWeight: 800,
                        color:
                          diff === null
                            ? tokens.onSurfaceVariant
                            : diff >= 0
                              ? tokens.gradeSuccess
                              : tokens.error,
                      }}
                    >
                      {diff !== null ? `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}` : '—'}
                    </div>
                  </div>
                </div>

                <ExpressiveGradeCompareBar
                  personalGrade={pGrade}
                  classAverage={cGrade}
                  isRecovered={bi.personal.recovery}
                />
              </ExpressiveSegmentedCard>
            );
          })}
        </div>
      </>
      )}
    </ExpressiveModal>
  );
};

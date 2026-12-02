import type { FullGrades, UnifiedBimesterData, YearInfo } from '../api/types';
import { stripAccents } from './subjectIcons';

export const CTI_PASSING_POINTS_TOTAL = 24.0;
export const CTI_MAX_POINTS_TOTAL = 40.0;
export const CTI_PASSING_AVERAGE = 6.0;

export interface SubjectAcademicAnalysis {
  subject: FullGrades;
  postedCount: number;
  remainingBimesters: number;
  accumulatedPoints: number;
  guaranteedAnnualAvg: number;
  extraAvgPoints: number;
  pointsRemainingTo24: number;
  requiredGradePerRemaining: number;
  personalAvg: number | null;
  classAvg: number | null;
  deltaVsClass: number | null;
  latestBimester: number | null;
  latestGrade: number | null;
  previousBimester: number | null;
  previousGrade: number | null;
  trendDelta: number | null;
  totalAbsences: number;
  absenceSharePercent: number;
  hasSatRecovery: boolean;
  hasFailedRecovery: boolean;
  hasAnyRecovery: boolean;
  goalStatus:
    | 'passed_24'
    | 'comfortable'
    | 'attention'
    | 'needs_recovery'
    | 'completed_pass'
    | 'completed_fail'
    | 'pending';
  goalBadgeText: string;
  goalDetailText: string;
}

/**
 * In NSAC Online, when a bimester has NOT been posted yet by the teacher,
 * NSAC returns `0,0` for the student's grade (`M.B. = 0.0`) AND `0,0` for the
 * class average (`M.T. = 0.0`), with `recovery = false` and `recoveryCode = 'NAC'`.
 * Treating those `0.0` placeholders as posted grades would falsely fail in-progress
 * students, create fake `-10.0` trend drops, and drag down annual averages.
 */
export function isBimesterPosted(bi: UnifiedBimesterData): boolean {
  const pGrade = bi.personal.grade;
  const cGrade = bi.class.averageGrade;
  if (pGrade === null || pGrade === undefined) return false;
  if (
    pGrade === 0 &&
    (cGrade === null || cGrade === undefined || cGrade === 0) &&
    !bi.personal.recovery &&
    (!bi.personal.recoveryCode || bi.personal.recoveryCode === 'NAC')
  ) {
    return false;
  }
  return true;
}

export function normalizeYearInfo(yr: YearInfo): YearInfo {
  return {
    ...yr,
    grades: yr.grades.map((subj) => {
      const normalizedBimesters = subj.bimesters.map((bi) => {
        const posted = isBimesterPosted(bi);
        const classPosted =
          bi.class.averageGrade !== null &&
          bi.class.averageGrade !== undefined &&
          (bi.class.averageGrade > 0 || posted);
        return {
          ...bi,
          personal: {
            ...bi.personal,
            grade: posted ? bi.personal.grade : null,
          },
          class: {
            ...bi.class,
            averageGrade: classPosted ? bi.class.averageGrade : null,
          },
        };
      });
      return {
        ...subj,
        bimesters: normalizedBimesters,
      };
    }),
  };
}

export function formatPtBr(num: number, decimals: number): string {
  return num.toFixed(decimals).replace('.', ',');
}

export function analyzeSubject(
  subject: FullGrades,
  yearTotalAbsences: number,
  yearStatus: string
): SubjectAcademicAnalysis {
  const sortedBimesters = [...subject.bimesters].sort((a, b) => a.bimester - b.bimester);
  const postedBimesters = sortedBimesters.filter((b) => isBimesterPosted(b));
  const postedClassBimesters = sortedBimesters.filter(
    (b) => b.class.averageGrade !== null && b.class.averageGrade > 0
  );

  const postedCount = postedBimesters.length;
  const remainingBimesters = Math.max(0, 4 - postedCount);

  const accumulatedPoints = postedBimesters.reduce(
    (acc, b) => acc + (b.personal.grade ?? 0),
    0
  );
  const guaranteedAnnualAvg = accumulatedPoints / 4;
  const extraAvgPoints = Math.max(0, (accumulatedPoints - CTI_PASSING_POINTS_TOTAL) / 4);
  const pointsRemainingTo24 = Math.max(0, CTI_PASSING_POINTS_TOTAL - accumulatedPoints);
  const requiredGradePerRemaining =
    remainingBimesters > 0 ? pointsRemainingTo24 / remainingBimesters : 0;

  // While bimesters are still remaining (`remainingBimesters > 0`), NSAC's `results.grade`
  // divides accumulated points by 4 prematurely (e.g. 19.5 / 4 = 4.9 after 2 bimesters).
  // Use the true average of posted bimesters while in progress.
  const personalAvg =
    remainingBimesters === 0 && subject.results.grade !== null && subject.results.grade > 0
      ? subject.results.grade
      : postedCount > 0
        ? accumulatedPoints / postedCount
        : null;

  const classAvg =
    postedClassBimesters.length > 0
      ? postedClassBimesters.reduce((acc, b) => acc + (b.class.averageGrade ?? 0), 0) /
        postedClassBimesters.length
      : null;

  const deltaVsClass =
    personalAvg !== null && classAvg !== null ? personalAvg - classAvg : null;

  const latestPosted = postedBimesters[postedBimesters.length - 1] ?? null;
  const prevPosted =
    postedBimesters.length >= 2 ? (postedBimesters[postedBimesters.length - 2] ?? null) : null;

  const latestBimester = latestPosted?.bimester ?? null;
  const latestGrade = latestPosted?.personal.grade ?? null;
  const previousBimester = prevPosted?.bimester ?? null;
  const previousGrade = prevPosted?.personal.grade ?? null;
  const trendDelta =
    latestGrade !== null && previousGrade !== null ? latestGrade - previousGrade : null;

  const totalAbsences = subject.results.totalAbsences;
  const absenceSharePercent =
    yearTotalAbsences > 0 ? (totalAbsences / yearTotalAbsences) * 100 : 0;

  const hasSatRecovery = sortedBimesters.some(
    (b) => b.personal.recoveryCode === 'SAT' || b.personal.recovered === true
  );
  const hasFailedRecovery = sortedBimesters.some(
    (b) => b.personal.recoveryCode === 'INS' || b.personal.recoveryCode === 'NC'
  );
  const hasAnyRecovery = sortedBimesters.some(
    (b) =>
      b.personal.recovery ||
      (b.personal.recoveryCode !== undefined && b.personal.recoveryCode !== 'NAC')
  );

  const isCompletedYear =
    !stripAccents(yearStatus).includes('cursando') && remainingBimesters === 0;

  let goalStatus: SubjectAcademicAnalysis['goalStatus'];
  let goalBadgeText: string;
  let goalDetailText: string;

  if (postedCount === 0) {
    goalStatus = 'pending';
    goalBadgeText = 'Aguardando lançamento';
    goalDetailText = 'Nenhum bimestre lançado até o momento';
  } else if (accumulatedPoints >= CTI_PASSING_POINTS_TOTAL - 0.001) {
    const extraFormatted = formatPtBr(extraAvgPoints, 2);
    const guaranteedFormatted = formatPtBr(guaranteedAnnualAvg, 2);
    const badgeSuffix =
      extraAvgPoints >= 0.01
        ? `+${extraFormatted} na média`
        : 'média 6,00 garantida';

    if (remainingBimesters === 0 || isCompletedYear) {
      goalStatus = 'completed_pass';
      goalBadgeText = `Aprovado (${badgeSuffix})`;
      goalDetailText = `Média final: ${guaranteedFormatted} (+${extraFormatted} acima de 6,0 • ${formatPtBr(accumulatedPoints, 1)}/40 pts)`;
    } else {
      goalStatus = 'passed_24';
      goalBadgeText = `Aprovado (${badgeSuffix})`;
      goalDetailText = `Média anual garantida: ${guaranteedFormatted} (+${extraFormatted} acima de 6,0 com ${postedCount} bim.)`;
    }
  } else if (remainingBimesters === 0) {
    const finalPass = (personalAvg ?? 0) >= CTI_PASSING_AVERAGE && !hasFailedRecovery;
    goalStatus = finalPass ? 'completed_pass' : 'completed_fail';
    goalBadgeText = finalPass ? 'Aprovado' : 'Exame / Retido';
    goalDetailText = `Média anual: ${formatPtBr(guaranteedAnnualAvg, 2)} (${formatPtBr(accumulatedPoints, 1)} / 24,0 pts)`;
  } else if (requiredGradePerRemaining <= 6.0) {
    goalStatus = 'comfortable';
    goalBadgeText = `Precisa de ${formatPtBr(requiredGradePerRemaining, 1)}/bim (${remainingBimesters} restantes)`;
    goalDetailText = `Faltam ${formatPtBr(pointsRemainingTo24, 1)} pts (+${formatPtBr(pointsRemainingTo24 / 4, 2)} na média anual) p/ fechar 24,0`;
  } else if (requiredGradePerRemaining <= 10.0) {
    goalStatus = 'attention';
    goalBadgeText = `Precisa de ${formatPtBr(requiredGradePerRemaining, 1)}/bim p/ média 6,0`;
    goalDetailText = `Faltam ${formatPtBr(pointsRemainingTo24, 1)} pts em ${remainingBimesters} bimestre(s) p/ fechar 24,0`;
  } else {
    goalStatus = 'needs_recovery';
    goalBadgeText = `Exige Recuperação (faltam ${formatPtBr(pointsRemainingTo24, 1)} pts)`;
    goalDetailText = `Meta por bimestre (${formatPtBr(requiredGradePerRemaining, 1)}) supera 10,0`;
  }

  return {
    subject,
    postedCount,
    remainingBimesters,
    accumulatedPoints,
    guaranteedAnnualAvg,
    extraAvgPoints,
    pointsRemainingTo24,
    requiredGradePerRemaining,
    personalAvg,
    classAvg,
    deltaVsClass,
    latestBimester,
    latestGrade,
    previousBimester,
    previousGrade,
    trendDelta,
    totalAbsences,
    absenceSharePercent,
    hasSatRecovery,
    hasFailedRecovery,
    hasAnyRecovery,
    goalStatus,
    goalBadgeText,
    goalDetailText,
  };
}

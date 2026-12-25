import { DEFAULT_GRADE_SCALE } from '../config.js';

export const SPECIAL_STATUSES = ['HADIR', 'TH', 'PM', 'PK', 'KC'];

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function mapMarkToGrade(roundedMark, scale = DEFAULT_GRADE_SCALE) {
  const m = Math.max(0, Math.min(100, Math.round(Number(roundedMark) || 0)));
  for (const band of scale.bands) {
    if (m >= band.min && m <= band.max) {
      return { grade: band.grade, gradePoint: band.point, label: band.label || '' };
    }
  }
  return { grade: 'G', gradePoint: 9, label: 'Gagal' };
}

/**
 * Pengiraan markah:
 * - Wajaran ketepatan 2 titik perpuluhan per kertas.
 * - Bundarkan ke nombor bulat pada jumlah akhir sahaja sebelum dipetakan ke skala gred.
 */
export function calculateStudentScore(studentRow, papers, scale = DEFAULT_GRADE_SCALE) {
  const status = SPECIAL_STATUSES.includes(studentRow.attendanceStatus)
    ? studentRow.attendanceStatus
    : 'HADIR';

  const paperScores = {};
  let weightedSum2dp = 0;

  for (const paper of papers) {
    const rawVal = studentRow.rawMarks?.[paper.paperId];
    const hasRaw = rawVal !== '' && rawVal !== null && rawVal !== undefined && !Number.isNaN(Number(rawVal));
    const clampedRaw = hasRaw ? Math.max(0, Math.min(paper.maxMarks, Number(rawVal))) : null;

    let weighted = 0;
    if ((status === 'HADIR' || status === 'PM') && clampedRaw !== null && paper.maxMarks > 0) {
      weighted = round2((clampedRaw / paper.maxMarks) * paper.weightPct);
    }

    paperScores[paper.paperId] = {
      raw: clampedRaw,
      max: paper.maxMarks,
      weighted2dp: weighted,
      status
    };
    weightedSum2dp = round2(weightedSum2dp + weighted);
  }

  if (status === 'TH' || status === 'PK' || status === 'KC') {
    return {
      attendanceStatus: status,
      paperScores,
      weightedSum2dp: 0,
      finalRoundedMark: 0,
      grade: status,
      gradePoint: -1,
      isPass: false
    };
  }

  const finalRoundedMark = Math.round(weightedSum2dp);
  const mapped = mapMarkToGrade(finalRoundedMark, scale);
  return {
    attendanceStatus: status,
    paperScores,
    weightedSum2dp,
    finalRoundedMark,
    grade: mapped.grade,
    gradePoint: mapped.gradePoint,
    isPass: mapped.grade !== 'G'
  };
}

export function calculateClassStats(computedRows, policy = { excludeTHFromGPMP: true, excludeTHFromAverage: true }) {
  let candidateCount = computedRows.length;
  let presentCount = 0;
  let thCount = 0;
  let pmCount = 0;
  let pkCount = 0;
  let kcCount = 0;

  let avgSum = 0;
  let avgDenom = 0;
  let gpmpSum = 0;
  let gpmpDenom = 0;
  let passCount = 0;

  for (const row of computedRows) {
    const st = row.attendanceStatus;
    if (st === 'TH') thCount++;
    else if (st === 'PM') pmCount++;
    else if (st === 'PK') pkCount++;
    else if (st === 'KC') kcCount++;
    else presentCount++;

    // PK & KC dikecualikan daripada statistik; PM & HADIR disertakan
    if (st === 'PK' || st === 'KC') continue;

    if (st === 'TH') {
      if (!policy.excludeTHFromAverage) {
        avgDenom++;
      }
      if (!policy.excludeTHFromGPMP) {
        gpmpSum += 9;
        gpmpDenom++;
      }
      continue;
    }

    avgSum += row.finalRoundedMark;
    avgDenom++;
    gpmpSum += row.gradePoint;
    gpmpDenom++;
    if (row.isPass) passCount++;
  }

  const avgScore = avgDenom > 0 ? round2(avgSum / avgDenom) : 0;
  const gpmp = gpmpDenom > 0 ? round2(gpmpSum / gpmpDenom) : 0;
  const passPct = avgDenom > 0 ? round2((passCount / avgDenom) * 100) : 0;

  return {
    candidateCount,
    presentCount: presentCount + pmCount,
    thCount,
    pmCount,
    pkCount,
    kcCount,
    avgScore,
    gpmp,
    passCount,
    passPct
  };
}

export function normalizeStudentName(name) {
  return String(name || '')
    .toUpperCase()
    .replace(/\b(BIN|BINTI|B\.|BT\.|A\/L|A\/P)\b/g, ' ')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function generateStudentId(name) {
  const slug = normalizeStudentName(name).slice(0, 18).replace(/\s+/g, '-').toLowerCase() || 'murid';
  const rand = Math.random().toString(36).slice(2, 6);
  return `stu_${slug}_${rand}`;
}

/**
 * Kira jarak persamaan ringkas (Dice coefficient bigram) untuk cadangan Merge/Remap nama mirip.
 */
export function nameSimilarity(a, b) {
  const na = normalizeStudentName(a);
  const nb = normalizeStudentName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const bigrams = (str) => {
    const out = new Map();
    for (let i = 0; i < str.length - 1; i++) {
      const bg = str.slice(i, i + 2);
      out.set(bg, (out.get(bg) || 0) + 1);
    }
    return out;
  };

  const mapA = bigrams(na);
  const mapB = bigrams(nb);
  let overlap = 0;
  for (const [bg, count] of mapA.entries()) {
    if (mapB.has(bg)) overlap += Math.min(count, mapB.get(bg));
  }
  return (2 * overlap) / (na.length - 1 + (nb.length - 1));
}

export function mergeStudentRecords(rows, sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return rows;
  const source = rows.find((r) => r.studentId === sourceId);
  const target = rows.find((r) => r.studentId === targetId);
  if (!source || !target) return rows;

  const mergedAliases = Array.from(
    new Set([...(target.aliases || []), source.studentName, ...(source.aliases || [])])
  ).filter((n) => n && n !== target.studentName);

  const mergedRawMarks = { ...source.rawMarks, ...target.rawMarks };
  const mergedHistory = [...(source.history || []), ...(target.history || [])];

  return rows
    .filter((r) => r.studentId !== sourceId)
    .map((r) =>
      r.studentId === targetId
        ? {
            ...r,
            aliases: mergedAliases,
            rawMarks: mergedRawMarks,
            history: mergedHistory
          }
        : r
    );
}

import { APP_CONFIG } from '../config.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildProgressSvg(points) {
  const w = 520;
  const h = 115;
  const padL = 34;
  const padR = 16;
  const padT = 14;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const safePoints = points.length > 0 ? points : [{ label: 'Semasa', mark: 0 }];
  const stepX = safePoints.length > 1 ? plotW / (safePoints.length - 1) : 0;

  const coords = safePoints.map((pt, i) => {
    const x = safePoints.length > 1 ? padL + i * stepX : padL + plotW / 2;
    const clamped = Math.max(0, Math.min(100, Number(pt.mark) || 0));
    const y = padT + plotH - (clamped / 100) * plotH;
    return { x, y, label: pt.label, mark: clamped };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

  const gridLines = [0, 40, 70, 100]
    .map((val) => {
      const y = padT + plotH - (val / 100) * plotH;
      return `
        <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#E2E8F0" stroke-width="1"/>
        <text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9" fill="#64748B">${val}</text>
      `;
    })
    .join('');

  const dots = coords
    .map(
      (c) => `
      <circle cx="${c.x}" cy="${c.y}" r="3.5" fill="#0F172A"/>
      <text x="${c.x}" y="${c.y - 6}" text-anchor="middle" font-size="9" font-weight="600" fill="#0F172A">${c.mark}</text>
      <text x="${c.x}" y="${h - 5}" text-anchor="middle" font-size="8.5" fill="#475569">${escapeHtml(c.label)}</text>
    `
    )
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" width="100%" height="115" role="img" aria-label="Graf Kemajuan Murid">
      ${gridLines}
      ${coords.length > 1 ? `<polyline fill="none" stroke="#2563EB" stroke-width="2" points="${polyline}"/>` : ''}
      ${dots}
    </svg>
  `;
}

export function renderIndividualPrintA4(container, { exam, student, computed, stats }) {
  const historyPoints = [
    ...(student.history || []),
    { label: exam.examCode || 'Semasa', mark: computed.finalRoundedMark }
  ];

  const paperRows = exam.papers
    .map((p) => {
      const entry = computed.paperScores[p.paperId] || {};
      const rawText = entry.raw === null || entry.raw === undefined ? '-' : entry.raw;
      return `
        <tr>
          <td>${escapeHtml(p.paperId)} — ${escapeHtml(p.name)}</td>
          <td class="num">${rawText} / ${p.maxMarks}</td>
          <td class="num">${p.weightPct}%</td>
          <td class="num">${Number(entry.weighted2dp || 0).toFixed(2)}</td>
        </tr>
      `;
    })
    .join('');

  const remark = student.aiRemark || student.teacherRemark || 'Tiada ulasan direkodkan.';

  container.innerHTML = `
    <div>
      <div class="print-header print-block">
        <div>
          <h1>LAPORAN ANALISIS PENCAPAIAN MURID</h1>
          <p>${escapeHtml(APP_CONFIG.schoolName)} · ${escapeHtml(exam.examTitle)} (${escapeHtml(exam.year)})</p>
        </div>
        <div style="text-align:right;font-size:9pt;">
          <div><strong>Kelas:</strong> ${escapeHtml(exam.className)}</div>
          <div><strong>Subjek:</strong> ${escapeHtml(exam.subjectName)}</div>
        </div>
      </div>

      <div class="print-meta-grid print-block">
        <div><strong>Nama Murid</strong>${escapeHtml(student.studentName)}</div>
        <div><strong>Status</strong>${escapeHtml(computed.attendanceStatus)}</div>
        <div><strong>Markah Akhir</strong><span class="num">${computed.finalRoundedMark}% (${computed.weightedSum2dp.toFixed(2)})</span></div>
        <div><strong>Gred / Nilai</strong><span class="num">${escapeHtml(computed.grade)} (${computed.gradePoint >= 0 ? computed.gradePoint : '-'})</span></div>
      </div>

      <div class="print-block">
        <table class="print-table">
          <thead>
            <tr>
              <th>Kertas Peperiksaan</th>
              <th class="num">Markah Mentah</th>
              <th class="num">Wajaran</th>
              <th class="num">Skor Wajaran (2 t.p.)</th>
            </tr>
          </thead>
          <tbody>
            ${paperRows}
            <tr>
              <td colspan="3"><strong>Jumlah Wajaran (2 t.p.) → Bundar Akhir</strong></td>
              <td class="num"><strong>${computed.weightedSum2dp.toFixed(2)} → ${computed.finalRoundedMark}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="print-chart-box print-block">
        <h3>Graf Kemajuan Merentas Peperiksaan</h3>
        ${buildProgressSvg(historyPoints)}
      </div>

      <div class="print-meta-grid print-block">
        <div><strong>Purata Kelas</strong><span class="num">${stats.avgScore.toFixed(2)}%</span></div>
        <div><strong>GPMP Kelas</strong><span class="num">${stats.gpmp.toFixed(2)}</span></div>
        <div><strong>Peratus Lulus</strong><span class="num">${stats.passPct.toFixed(2)}%</span></div>
        <div><strong>Calon Hadir / TH</strong><span class="num">${stats.presentCount} / ${stats.thCount}</span></div>
      </div>

      <div class="print-remark-box print-block">
        <h3>Ulasan Guru / AI</h3>
        <p style="margin:0;">${escapeHtml(remark)}</p>
      </div>
    </div>

    <div class="print-footer print-block">
      <span>${escapeHtml(APP_CONFIG.footerCredit)}</span>
      <span>Dicetak: ${new Date().toLocaleDateString('ms-MY')}</span>
    </div>
  `;
}

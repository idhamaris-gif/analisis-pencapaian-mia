import { APP_CONFIG, DEFAULT_GRADE_SCALE } from './config.js';
import { verifyAdminPin } from './core/admin-lock.js';
import { detectIframeMode, listenParentMessages, requestExpand } from './core/iframe-bridge.js';
import { SPECIAL_STATUSES, calculateClassStats, calculateStudentScore } from './core/grading.js';
import {
  generateStudentId,
  mergeStudentRecords,
  nameSimilarity,
  normalizeStudentName
} from './core/student-identity.js';
import { initFirebase, signInWithGoogle, signOutUser } from './services/firebase.js';
import {
  callAiOcr,
  callAiOpr,
  callAiRemark,
  getGasWebhookSecret,
  getGasWebhookUrl,
  postToGas,
  setGasWebhookSecret,
  setGasWebhookUrl
} from './services/gas-client.js';
import { SyncEngine } from './services/sync-engine.js';
import { renderIndividualPrintA4 } from './ui/print-report.js';

const STORAGE_STATE_KEY = 'mia_analisis_state_v1';

const DEFAULT_STATE = {
  isUnlocked: false,
  isExpanded: false,
  exam: {
    year: '2026',
    classId: '5-BESTARI',
    className: '5 Bestari',
    examId: 'PPT-2026',
    examCode: 'PPT',
    examTitle: 'Peperiksaan Pertengahan Tahun',
    subjectCode: 'BM',
    subjectName: 'Bahasa Melayu',
    specialStatusPolicy: {
      excludeTHFromGPMP: true,
      excludeTHFromAverage: true
    },
    papers: [
      { paperId: 'K1', name: 'Kertas 1', maxMarks: 100, weightPct: 50 },
      { paperId: 'K2', name: 'Kertas 2', maxMarks: 100, weightPct: 50 }
    ]
  },
  students: [
    {
      studentId: 'stu_ahmad-danial_101',
      studentName: 'Ahmad Danial bin Razak',
      aliases: [],
      attendanceStatus: 'HADIR',
      rawMarks: { K1: 78, K2: 84 },
      aiConfidenceFlag: 'NONE',
      teacherRemark: 'Prestasi konsisten dan kemas dalam penulisan karangan.',
      aiRemark: '',
      history: [
        { label: 'U1', mark: 72 },
        { label: 'U2', mark: 76 }
      ]
    },
    {
      studentId: 'stu_nur-aisyah_102',
      studentName: 'Nur Aisyah binti Karim',
      aliases: [],
      attendanceStatus: 'HADIR',
      rawMarks: { K1: 91, K2: 88 },
      aiConfidenceFlag: 'NONE',
      teacherRemark: '',
      aiRemark: '',
      history: [
        { label: 'U1', mark: 86 },
        { label: 'U2', mark: 89 }
      ]
    },
    {
      studentId: 'stu_muhammad-hafiz_103',
      studentName: 'Muhammad Hafiz bin Ismail',
      aliases: [],
      attendanceStatus: 'TH',
      rawMarks: { K1: '', K2: '' },
      aiConfidenceFlag: 'NONE',
      teacherRemark: 'Tidak hadir dengan surat sakit.',
      aiRemark: '',
      history: [{ label: 'U1', mark: 54 }]
    },
    {
      studentId: 'stu_siti-hajar_104',
      studentName: 'Siti Hajar binti Osman',
      aliases: [],
      attendanceStatus: 'PM',
      rawMarks: { K1: 64, K2: 59 },
      aiConfidenceFlag: 'YELLOW',
      teacherRemark: 'Murid pindah masuk — semak markah K2.',
      aiRemark: '',
      history: []
    }
  ],
  oprSummary: ''
};

let state = loadState();
let selectedStudentId = state.students[0]?.studentId || '';
let syncEngine = null;

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_STATE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      isUnlocked: false // Sentiasa berkunci semasa muat semula demi keselamatan
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveStateLocal() {
  try {
    const { isUnlocked, isExpanded, ...persistable } = state;
    localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(persistable));
  } catch {}
}

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

function updateLockUi() {
  const pill = $('lockStatusPill');
  const btn = $('btnToggleLock');
  if (state.isUnlocked) {
    pill.dataset.state = 'unlocked';
    pill.textContent = 'Admin: Terbuka';
    btn.textContent = 'Kunci Semula';
  } else {
    pill.dataset.state = 'locked';
    pill.textContent = 'Admin: Terkunci';
    btn.textContent = 'Buka Kunci (MIA-3341)';
  }
  $('btnInitExamTab').disabled = !state.isUnlocked;
  $('btnAddStudent').disabled = !state.isUnlocked;
  $('btnOpenMerge').disabled = !state.isUnlocked;
  $('chkExcludeTH').disabled = !state.isUnlocked;
}

function updateSyncUi({ state: syncState, detail }) {
  const pill = $('syncStatusPill');
  const retryBtn = $('btnRetrySync');
  const map = {
    IDLE: { attr: 'done', label: 'Sedia' },
    WAITING: { attr: 'waiting', label: 'Menunggu (3s)' },
    SYNCING: { attr: 'syncing', label: 'Menyegerak...' },
    DONE: { attr: 'done', label: 'Selesai' },
    FAILED: { attr: 'failed', label: 'Gagal' }
  };
  const info = map[syncState] || map.IDLE;
  pill.dataset.state = info.attr;
  pill.textContent = `Auto-Sync: ${info.label}`;
  pill.title = detail || '';
  retryBtn.hidden = syncState !== 'FAILED';
}

function buildSyncPayload() {
  const computedRows = state.students.map((stu) => {
    const calc = calculateStudentScore(stu, state.exam.papers, DEFAULT_GRADE_SCALE);
    return {
      studentId: stu.studentId,
      studentName: stu.studentName,
      attendanceStatus: calc.attendanceStatus,
      paperScores: calc.paperScores,
      weightedSum2dp: calc.weightedSum2dp,
      finalRoundedMark: calc.finalRoundedMark,
      grade: calc.grade,
      gradePoint: calc.gradePoint,
      teacherRemark: stu.teacherRemark || '',
      aiRemark: stu.aiRemark || ''
    };
  });

  return {
    year: state.exam.year,
    classId: state.exam.classId,
    className: state.exam.className,
    examId: state.exam.examId,
    examCode: state.exam.examCode,
    examTitle: state.exam.examTitle,
    papers: state.exam.papers,
    rows: computedRows
  };
}

function triggerAutoSync() {
  saveStateLocal();
  if (!getGasWebhookUrl()) {
    updateSyncUi({ state: 'IDLE', detail: 'URL GAS (/exec) belum ditetapkan; disimpan setempat.' });
    return;
  }
  syncEngine.scheduleSync(buildSyncPayload());
}

function renderAll() {
  $('toolbarExamName').textContent = `${state.exam.examTitle} · ${state.exam.className} (${state.exam.year})`;
  $('chkExcludeTH').checked = Boolean(state.exam.specialStatusPolicy.excludeTHFromGPMP);
  updateLockUi();

  const computedList = state.students.map((stu) => ({
    student: stu,
    computed: calculateStudentScore(stu, state.exam.papers, DEFAULT_GRADE_SCALE)
  }));

  const stats = calculateClassStats(
    computedList.map((item) => item.computed),
    state.exam.specialStatusPolicy
  );

  $('kpiAvg').textContent = `${stats.avgScore.toFixed(2)}%`;
  $('kpiGpmp').textContent = stats.gpmp.toFixed(2);
  $('kpiPass').textContent = `${stats.passPct.toFixed(1)}%`;
  $('kpiPresent').textContent = `${stats.presentCount}/${stats.candidateCount}`;
  $('kpiSpecial').textContent = `TH:${stats.thCount} · PM:${stats.pmCount} · PK:${stats.pkCount} · KC:${stats.kcCount}`;

  renderTable(computedList, stats);
}

function renderTable(computedList, stats) {
  const thead = $('scoreTableHead');
  const tbody = $('scoreTableBody');

  const paperHeaders = state.exam.papers
    .map((p) => `<th class="num">${escapeHtml(p.paperId)} (/${p.maxMarks}, ${p.weightPct}%)</th>`)
    .join('');

  thead.innerHTML = `
    <tr>
      <th class="col-sticky">Nama Murid</th>
      <th>Status</th>
      ${paperHeaders}
      <th class="num">Wajaran (2 t.p.)</th>
      <th class="num">Akhir</th>
      <th>Gred</th>
      <th>Tindakan</th>
    </tr>
  `;

  tbody.innerHTML = computedList
    .map(({ student, computed }) => {
      const rowClass =
        student.aiConfidenceFlag === 'RED'
          ? 'ocr-red'
          : student.aiConfidenceFlag === 'YELLOW'
          ? 'ocr-yellow'
          : '';

      const ocrBadge =
        student.aiConfidenceFlag === 'RED'
          ? '<span class="ocr-tag red">SEMAK MERAH</span>'
          : student.aiConfidenceFlag === 'YELLOW'
          ? '<span class="ocr-tag yellow">SEMAK KUNING</span>'
          : '';

      const statusOptions = SPECIAL_STATUSES.map(
        (st) => `<option value="${st}" ${student.attendanceStatus === st ? 'selected' : ''}>${st}</option>`
      ).join('');

      const disabledAttr = state.isUnlocked ? '' : 'disabled';
      const disableScore = !state.isUnlocked || ['TH', 'PK', 'KC'].includes(student.attendanceStatus) ? 'disabled' : '';

      const paperInputs = state.exam.papers
        .map((p) => {
          const val = student.rawMarks?.[p.paperId] ?? '';
          return `
            <td class="num">
              <input
                type="number"
                class="score-input"
                min="0"
                max="${p.maxMarks}"
                step="0.5"
                value="${escapeHtml(val)}"
                data-student-id="${escapeHtml(student.studentId)}"
                data-paper-id="${escapeHtml(p.paperId)}"
                ${disableScore}
              />
            </td>
          `;
        })
        .join('');

      const gradeClass = ['TH', 'PK', 'KC'].includes(computed.grade)
        ? ''
        : computed.isPass
        ? 'pass'
        : 'fail';

      return `
        <tr class="${rowClass}">
          <td class="col-sticky">
            <strong>${escapeHtml(student.studentName)}</strong>${ocrBadge}
            <span class="student-meta">${escapeHtml(student.studentId)}</span>
          </td>
          <td>
            <select class="status-select" data-status-student="${escapeHtml(student.studentId)}" ${disabledAttr}>
              ${statusOptions}
            </select>
          </td>
          ${paperInputs}
          <td class="num">${computed.weightedSum2dp.toFixed(2)}</td>
          <td class="num"><strong>${computed.finalRoundedMark}</strong></td>
          <td><span class="badge-grade ${gradeClass}">${escapeHtml(computed.grade)}</span></td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn btn-light" data-print-student="${escapeHtml(student.studentId)}">PDF 1 A4</button>
              <button type="button" class="btn btn-light" data-ai-remark="${escapeHtml(student.studentId)}">Ulasan AI</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  // Kemas kini pratonton cetak lalai untuk murid dipilih
  const chosen =
    computedList.find((x) => x.student.studentId === selectedStudentId) || computedList[0];
  if (chosen) {
    selectedStudentId = chosen.student.studentId;
    renderIndividualPrintA4($('printSheet'), {
      exam: state.exam,
      student: chosen.student,
      computed: chosen.computed,
      stats
    });
  }
}

function handleCsvImport(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const lines = String(reader.result || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return;

    const added = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const name = cols[0];
      if (!name) continue;
      const status = SPECIAL_STATUSES.includes((cols[1] || '').toUpperCase())
        ? cols[1].toUpperCase()
        : 'HADIR';
      const rawMarks = {};
      state.exam.papers.forEach((p, idx) => {
        const num = cols[2 + idx];
        rawMarks[p.paperId] = num !== undefined && num !== '' ? Number(num) : '';
      });
      added.push({
        studentId: generateStudentId(name),
        studentName: name,
        aliases: [],
        attendanceStatus: status,
        rawMarks,
        aiConfidenceFlag: 'NONE',
        teacherRemark: '',
        aiRemark: '',
        history: []
      });
    }

    if (added.length > 0) {
      state.students = [...state.students, ...added];
      renderAll();
      triggerAutoSync();
    }
  };
  reader.readAsText(file);
}

function openDrawer(show) {
  $('aiDrawer').hidden = !show;
  $('drawerBackdrop').hidden = !show;
}

function openPinModal(show) {
  $('pinModal').hidden = !show;
  $('pinError').hidden = true;
  if (show) {
    $('pinInput').value = '';
    $('pinInput').focus();
  }
}

function openMergeModal(show) {
  $('mergeModal').hidden = !show;
  if (!show) return;

  const opts = state.students
    .map((s) => `<option value="${escapeHtml(s.studentId)}">${escapeHtml(s.studentName)} (${escapeHtml(s.studentId)})</option>`)
    .join('');
  $('mergeSourceSelect').innerHTML = opts;
  $('mergeTargetSelect').innerHTML = opts;
  if (state.students.length > 1) {
    $('mergeTargetSelect').selectedIndex = 1;
  }

  // Cadangan pasangan nama mirip
  const hints = [];
  for (let i = 0; i < state.students.length; i++) {
    for (let j = i + 1; j < state.students.length; j++) {
      const sim = nameSimilarity(state.students[i].studentName, state.students[j].studentName);
      if (sim >= 0.55) {
        hints.push(`${state.students[i].studentName} ↔ ${state.students[j].studentName} (${Math.round(sim * 100)}%)`);
      }
    }
  }
  $('mergeHints').textContent = hints.length
    ? `Nama mirip dikesan: ${hints.join(' | ')}`
    : 'Tiada pasangan nama terlalu mirip dikesan. Anda masih boleh Merge/Remap secara manual.';
}

async function runOcrUpload(file) {
  const notice = $('ocrNotice');
  notice.hidden = false;
  notice.className = 'inline-notice';
  notice.textContent = 'Menghantar lampiran ke proxy AI GAS...';

  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca fail lampiran.'));
    reader.readAsDataURL(file);
  });

  try {
    const res = await callAiOcr(base64, file.type || 'image/jpeg', state.exam.papers);
    const extracted = Array.isArray(res?.result?.rows) ? res.result.rows : [];
    if (extracted.length === 0) {
      throw new Error('Tiada baris markah dikesan daripada lampiran.');
    }

    const mapped = extracted.map((row) => {
      const name = String(row.studentName || 'Murid Tanpa Nama').trim();
      const rawMarks = {};
      let flag = ['NONE', 'YELLOW', 'RED'].includes(row.confidence) ? row.confidence : 'YELLOW';

      for (const p of state.exam.papers) {
        const val = row.paperRaw?.[p.paperId];
        if (val !== undefined && val !== null && val !== '') {
          const n = Number(val);
          if (Number.isNaN(n) || n < 0 || n > p.maxMarks) flag = 'RED';
          rawMarks[p.paperId] = Number.isNaN(n) ? '' : n;
        } else {
          rawMarks[p.paperId] = '';
        }
      }

      return {
        studentId: generateStudentId(name),
        studentName: name,
        aliases: [],
        attendanceStatus: SPECIAL_STATUSES.includes(row.attendanceStatus) ? row.attendanceStatus : 'HADIR',
        rawMarks,
        aiConfidenceFlag: flag,
        teacherRemark: row.note || '',
        aiRemark: '',
        history: []
      };
    });

    state.students = [...state.students, ...mapped];
    notice.textContent = `${mapped.length} baris OCR dimuatkan untuk semakan (kuning/merah). Sila semak dalam jadual.`;
    renderAll();
    triggerAutoSync();
  } catch (err) {
    // Fallback manual segera jika API AI gagal atau kuota habis
    notice.className = 'inline-notice is-warn';
    notice.textContent = `Proxy AI tidak tersedia (${err.message}). Fallback manual aktif: sila masukkan/edit markah terus pada jadual atau muat naik CSV.`;
  }
}

function bindEvents() {
  // Kunci/Buka Kunci Admin MIA-3341
  $('btnToggleLock').addEventListener('click', () => {
    if (state.isUnlocked) {
      state.isUnlocked = false;
      renderAll();
    } else {
      openPinModal(true);
    }
  });

  $('btnCancelPin').addEventListener('click', () => openPinModal(false));
  $('pinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = await verifyAdminPin($('pinInput').value);
    if (ok) {
      state.isUnlocked = true;
      openPinModal(false);
      renderAll();
    } else {
      $('pinError').hidden = false;
      $('pinError').textContent = 'Kod Admin tidak sah. Sila cuba semula.';
    }
  });

  // Mod iframe expand
  $('btnExpandIframe').addEventListener('click', () => {
    state.isExpanded = !state.isExpanded;
    requestExpand(state.isExpanded);
    $('btnExpandIframe').textContent = state.isExpanded ? 'Kecilkan' : 'Skrin Penuh';
  });

  // Cetak 1 A4
  $('btnPrintA4').addEventListener('click', () => window.print());

  // Retry Auto-Sync
  $('btnRetrySync').addEventListener('click', () => syncEngine.retryLast());

  // Polisi TH dikecualikan daripada GPMP & purata
  $('chkExcludeTH').addEventListener('change', (e) => {
    state.exam.specialStatusPolicy.excludeTHFromGPMP = e.target.checked;
    state.exam.specialStatusPolicy.excludeTHFromAverage = e.target.checked;
    renderAll();
    triggerAutoSync();
  });

  // Tambah murid manual
  $('btnAddStudent').addEventListener('click', () => {
    const name = window.prompt('Masukkan nama penuh murid:');
    if (!name || !name.trim()) return;
    const clean = name.trim();
    state.students.push({
      studentId: generateStudentId(clean),
      studentName: clean,
      normalizedName: normalizeStudentName(clean),
      aliases: [],
      attendanceStatus: 'HADIR',
      rawMarks: {},
      aiConfidenceFlag: 'NONE',
      teacherRemark: '',
      aiRemark: '',
      history: []
    });
    renderAll();
    triggerAutoSync();
  });

  // Muat naik CSV
  $('csvFileInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleCsvImport(file);
    e.target.value = '';
  });

  // Webhook init_exam (auto-jana tab Sheets & folder Drive)
  $('btnInitExamTab').addEventListener('click', async () => {
    try {
      updateSyncUi({ state: 'SYNCING', detail: 'Menjana tab Sheets & folder Drive...' });
      const res = await postToGas('init_exam', {
        year: state.exam.year,
        classId: state.exam.classId,
        className: state.exam.className,
        examId: state.exam.examId,
        examCode: state.exam.examCode,
        examTitle: state.exam.examTitle,
        papers: state.exam.papers
      });
      updateSyncUi({ state: 'DONE', detail: `Tab dijana: ${res.tabName}` });
    } catch (err) {
      updateSyncUi({ state: 'FAILED', detail: err.message });
    }
  });

  // Delegasi perubahan dalam jadual markah
  $('scoreTableBody').addEventListener('input', (e) => {
    const input = e.target.closest('input.score-input');
    if (!input) return;
    const stu = state.students.find((s) => s.studentId === input.dataset.studentId);
    if (!stu) return;
    stu.rawMarks = stu.rawMarks || {};
    stu.rawMarks[input.dataset.paperId] = input.value === '' ? '' : Number(input.value);
    stu.aiConfidenceFlag = 'NONE';
    renderAll();
    triggerAutoSync();
  });

  $('scoreTableBody').addEventListener('change', (e) => {
    const sel = e.target.closest('select.status-select');
    if (!sel) return;
    const stu = state.students.find((s) => s.studentId === sel.dataset.statusStudent);
    if (!stu) return;
    stu.attendanceStatus = sel.value;
    renderAll();
    triggerAutoSync();
  });

  $('scoreTableBody').addEventListener('click', async (e) => {
    const printBtn = e.target.closest('[data-print-student]');
    if (printBtn) {
      selectedStudentId = printBtn.dataset.printStudent;
      renderAll();
      window.print();
      return;
    }

    const aiBtn = e.target.closest('[data-ai-remark]');
    if (aiBtn) {
      const stu = state.students.find((s) => s.studentId === aiBtn.dataset.aiRemark);
      if (!stu) return;
      openDrawer(true);
      const calc = calculateStudentScore(stu, state.exam.papers, DEFAULT_GRADE_SCALE);
      $('aiOutputBox').value = 'Menjana ulasan AI...';
      try {
        const res = await callAiRemark(
          { studentName: stu.studentName, status: stu.attendanceStatus },
          { finalRoundedMark: calc.finalRoundedMark, grade: calc.grade }
        );
        stu.aiRemark = String(res.result || '').trim();
        $('aiOutputBox').value = stu.aiRemark;
        renderAll();
        triggerAutoSync();
      } catch (err) {
        $('aiOutputBox').value = `Fallback manual (AI gagal: ${err.message}). Sila taip ulasan di sini.`;
      }
    }
  });

  // Laci AI
  $('btnOpenAiDrawer').addEventListener('click', () => openDrawer(true));
  $('btnCloseDrawer').addEventListener('click', () => openDrawer(false));
  $('drawerBackdrop').addEventListener('click', () => openDrawer(false));

  $('gasUrlInput').value = getGasWebhookUrl();
  $('gasSecretInput').value = getGasWebhookSecret();
  $('btnSaveGasConfig').addEventListener('click', () => {
    setGasWebhookUrl($('gasUrlInput').value);
    setGasWebhookSecret($('gasSecretInput').value);
    $('ocrNotice').hidden = false;
    $('ocrNotice').className = 'inline-notice';
    $('ocrNotice').textContent = 'Tetapan URL GAS (/exec) disimpan.';
  });

  $('ocrFileInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) runOcrUpload(file);
    e.target.value = '';
  });

  $('btnGenerateOpr').addEventListener('click', async () => {
    const computedList = state.students.map((s) =>
      calculateStudentScore(s, state.exam.papers, DEFAULT_GRADE_SCALE)
    );
    const stats = calculateClassStats(computedList, state.exam.specialStatusPolicy);
    $('aiOutputBox').value = 'Menjana rumusan OPR...';
    try {
      const res = await callAiOpr(
        {
          year: state.exam.year,
          className: state.exam.className,
          examTitle: state.exam.examTitle
        },
        stats
      );
      state.oprSummary = String(res.result || '').trim();
      $('aiOutputBox').value = state.oprSummary;
      saveStateLocal();
    } catch (err) {
      $('aiOutputBox').value =
        `Fallback OPR Manual (AI gagal: ${err.message}):\n` +
        `Purata ${stats.avgScore.toFixed(2)}%, GPMP ${stats.gpmp.toFixed(2)}, Lulus ${stats.passPct.toFixed(1)}% (${stats.presentCount} hadir, ${stats.thCount} TH).`;
    }
  });

  // Modal Merge / Remap
  $('btnOpenMerge').addEventListener('click', () => openMergeModal(true));
  $('btnCancelMerge').addEventListener('click', () => openMergeModal(false));
  $('btnConfirmMerge').addEventListener('click', () => {
    const src = $('mergeSourceSelect').value;
    const dst = $('mergeTargetSelect').value;
    if (!src || !dst || src === dst) return;
    state.students = mergeStudentRecords(state.students, src, dst);
    openMergeModal(false);
    renderAll();
    triggerAutoSync();
  });

  // Firebase Auth Google Sign-In
  $('btnGoogleSignIn').addEventListener('click', async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      window.alert(err.message);
    }
  });

  $('btnGoogleSignOut').addEventListener('click', async () => {
    await signOutUser();
  });
}

async function bootstrap() {
  registerServiceWorker();

  // Kesan mod iframe e-BRM
  const isIframe = detectIframeMode();
  if (isIframe) {
    document.body.classList.add('is-iframe');
  }
  $('btnExpandIframe').hidden = !isIframe;

  // Dengar mesej dua hala daripada PWA e-BRM induk
  listenParentMessages((msg) => {
    if (msg.type === 'SET_EXAM_CONTEXT' && msg.payload) {
      state.exam = { ...state.exam, ...msg.payload };
      renderAll();
    }
  });

  syncEngine = new SyncEngine(updateSyncUi);
  bindEvents();
  renderAll();
  updateSyncUi({ state: 'IDLE', detail: 'Sedia' });

  // Mulakan Firebase Auth (Google Sign-In)
  await initFirebase((user, meta) => {
    const badge = $('authUserLabel');
    if (user) {
      badge.textContent = user.email || user.displayName || 'Log Masuk';
      $('btnGoogleSignIn').hidden = true;
      $('btnGoogleSignOut').hidden = false;
    } else if (meta.mode === 'local-offline') {
      badge.textContent = 'Mod Setempat (Isi Firebase di config.js)';
      $('btnGoogleSignIn').hidden = false;
      $('btnGoogleSignOut').hidden = true;
    } else {
      badge.textContent = 'Belum log masuk';
      $('btnGoogleSignIn').hidden = false;
      $('btnGoogleSignOut').hidden = true;
    }
  });
}

bootstrap();

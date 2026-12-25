#!/usr/bin/env node
/**
 * Skrip Pengujian & Semakan Silang Fasa 4 — Analisis Pencapaian Murid MIA
 * Jalankan:
 *   node scripts/verify-integration.mjs
 *   node scripts/verify-integration.mjs --gas-url "https://script.google.com/macros/s/.../exec"
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { APP_CONFIG, DEFAULT_GRADE_SCALE } from '../js/config.js';
import { verifyAdminPin } from '../js/core/admin-lock.js';
import { calculateClassStats, calculateStudentScore } from '../js/core/grading.js';
import {
  mergeStudentRecords,
  nameSimilarity,
  normalizeStudentName
} from '../js/core/student-identity.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}\n         ${err.message}`);
    failed++;
  }
}

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

console.log('=== 1. SEMAKAN SILANG (FIRESTORE, GAS & SERVICE WORKER) ===');

await test('Firestore Rules: Google Sign-In, /app_config_private admin-only & arkib read-only', () => {
  const rules = read('firestore.rules');
  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /request\.auth\s*!=\s*null/);
  assert.match(rules, /match\s+\/app_config_private\/\{configId\}/);
  assert.match(rules, /isYearOpen\(year\)/);
  assert.doesNotMatch(rules, /allow\s+read,\s*write:\s*if\s+true/);
  JSON.parse(read('firestore.indexes.json'));
});

await test('GAS Code.gs: PropertiesService sahaja (tiada sk- hardcoded), sanitasi <= 95 & syncLock', () => {
  const gas = read('gas/Code.gs');
  assert.match(gas, /PropertiesService\.getScriptProperties\(\)/);
  assert.match(gas, /CLAUDE_API_KEY/);
  assert.match(gas, /GEMINI_API_KEY/);
  assert.doesNotMatch(gas, /sk-[a-zA-Z0-9]{20,}/, 'Kunci API tidak boleh wujud secara hardcoded!');
  assert.match(gas, /MAX_TAB_LENGTH\s*=\s*95/);
  assert.match(gas, /LockService\.getScriptLock\(\)/);
  assert.match(gas, /CacheService\.getScriptCache\(\)/);

  // Simulasi sanitasi tab Sheets tepat seperti Code.gs
  const sanitize = (raw) =>
    String(raw).replace(/[\\\/\?\*\[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 95).trim();
  const sample = sanitize('2026 / 5 Bestari : [PPT?*] ' + 'A'.repeat(100));
  assert.ok(sample.length <= 95);
  assert.doesNotMatch(sample, /[\\\/\?\*\[\]:]/);
});

await test('Service Worker: versi sepadan config.js, Network-First & semua aset statik wujud', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes(APP_CONFIG.cacheVersion), 'Versi cache sw.js mesti sepadan APP_CONFIG.cacheVersion');
  assert.match(sw, /isNetworkFirstRequest/);

  const match = sw.match(/STATIC_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(match, 'STATIC_ASSETS tidak ditemui dalam sw.js');
  const assets = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const rel of assets) {
    if (rel === './') continue;
    const full = path.join(ROOT, rel.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(full), `Aset SW hilang: ${rel}`);
  }
});

console.log('\n=== 2. UJIAN TERAS (PIN, IFRAME, GRADING, MERGE, SYNC & CETAK 1 A4) ===');

await test('Lock/Unlock Admin: SHA-256 MIA-3341 (trim + uppercase)', async () => {
  assert.equal(await verifyAdminPin('MIA-3341'), true);
  assert.equal(await verifyAdminPin('  mia-3341  '), true);
  assert.equal(await verifyAdminPin('MIA-0000'), false);
  assert.equal(await verifyAdminPin(''), false);
});

await test('Pengiraan Wajaran 2 t.p., bundar akhir & status khas TH/PM/PK/KC', () => {
  const papers = [
    { paperId: 'K1', name: 'K1', maxMarks: 40, weightPct: 30 },
    { paperId: 'K2', name: 'K2', maxMarks: 100, weightPct: 70 }
  ];

  // (31/40)*30 = 23.25; (73/100)*70 = 51.10; jumlah = 74.35 -> bundar 74 -> A- (point 2)
  const hadir = calculateStudentScore(
    { attendanceStatus: 'HADIR', rawMarks: { K1: 31, K2: 73 } },
    papers,
    DEFAULT_GRADE_SCALE
  );
  assert.equal(hadir.weightedSum2dp, 74.35);
  assert.equal(hadir.finalRoundedMark, 74);
  assert.equal(hadir.grade, 'A-');
  assert.equal(hadir.gradePoint, 2);

  const th = calculateStudentScore({ attendanceStatus: 'TH', rawMarks: { K1: 0, K2: 0 } }, papers);
  const pm = calculateStudentScore({ attendanceStatus: 'PM', rawMarks: { K1: 20, K2: 50 } }, papers);
  const pk = calculateStudentScore({ attendanceStatus: 'PK', rawMarks: { K1: 20, K2: 50 } }, papers);
  const kc = calculateStudentScore({ attendanceStatus: 'KC', rawMarks: { K1: 20, K2: 50 } }, papers);
  assert.equal(th.grade, 'TH');
  assert.equal(pk.grade, 'PK');
  assert.equal(kc.grade, 'KC');
  assert.equal(pm.finalRoundedMark, 50);

  // Lalai: TH dikecualikan daripada GPMP & purata (hanya HADIR & PM dikira -> purata (74+50)/2 = 62)
  const statsExclTH = calculateClassStats([hadir, th, pm, pk, kc], {
    excludeTHFromGPMP: true,
    excludeTHFromAverage: true
  });
  assert.equal(statsExclTH.avgScore, 62);
  assert.equal(statsExclTH.gpmp, 4); // (2 + 6) / 2
  assert.equal(statsExclTH.thCount, 1);

  // Jika TH disertakan dalam GPMP & purata
  const statsInclTH = calculateClassStats([hadir, th, pm, pk, kc], {
    excludeTHFromGPMP: false,
    excludeTHFromAverage: false
  });
  assert.equal(statsInclTH.avgScore, 41.33);
  assert.equal(statsInclTH.gpmp, 5.67); // (2 + 9 + 6) / 3
});

await test('Identiti Murid & Merge/Remap manual', () => {
  assert.equal(normalizeStudentName('Ahmad Danial bin Razak'), 'AHMAD DANIAL RAZAK');
  assert.ok(nameSimilarity('Ahmad Danial bin Razak', 'Ahmad Daniyal b. Razak') > 0.7);

  const merged = mergeStudentRecords(
    [
      { studentId: 's1', studentName: 'Ahmad Daniyal', rawMarks: { K1: 70 }, history: [{ label: 'U1', mark: 65 }] },
      { studentId: 's2', studentName: 'Ahmad Danial', rawMarks: { K2: 80 }, history: [{ label: 'U2', mark: 75 }] }
    ],
    's1',
    's2'
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].studentId, 's2');
  assert.deepEqual(merged[0].rawMarks, { K1: 70, K2: 80 });
  assert.ok(merged[0].aliases.includes('Ahmad Daniyal'));
});

await test('Mod iframe e-BRM, postMessage (SYNC_DONE, REQUEST_EXPAND) & Auto-Sync Retry', async () => {
  const posted = [];
  globalThis.window = {
    location: { search: '?embed=1' },
    self: {},
    top: {},
    parent: { postMessage: (msg, origin) => posted.push({ msg, origin }) },
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  globalThis.localStorage = {
    _map: new Map([['mia_analisis_gas_url', 'https://script.google.com/macros/s/TEST/exec']]),
    getItem(k) { return this._map.get(k) ?? null; },
    setItem(k, v) { this._map.set(k, v); }
  };

  const { detectIframeMode, requestExpand } = await import('../js/core/iframe-bridge.js');
  const { SyncEngine } = await import('../js/services/sync-engine.js');

  assert.equal(detectIframeMode(), true);
  requestExpand(true);
  assert.equal(posted.at(-1).msg.type, 'REQUEST_EXPAND');

  // Simulasi gagal sekali kemudian berjaya pada Retry
  let attempt = 0;
  globalThis.fetch = async () => {
    attempt++;
    if (attempt === 1) {
      return { ok: false, status: 503, text: async () => JSON.stringify({ ok: false, error: 'Sementara sibuk' }) };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, tabName: '2026 5 Bestari PPT', pdfIds: [], upserted: 2, error: null })
    };
  };

  const states = [];
  const engine = new SyncEngine((s) => states.push(s.state));
  const payload = { year: '2026', classId: '5B', examId: 'PPT', rows: [] };
  const key = engine.makeLockKey(payload);
  engine.pendingPayloads.set(key, payload);
  await engine.executeSync(key);
  assert.equal(states.at(-1), 'FAILED');

  engine.retryLast();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(states.at(-1), 'DONE');
  assert.equal(posted.at(-1).msg.type, 'SYNC_DONE');
});

await test('Cetak PDF 1 A4: @page A4 portrait, margin 10mm, break-inside & footer MIA', () => {
  const css = read('css/print-a4.css');
  assert.match(css, /size:\s*A4\s+portrait/);
  assert.match(css, /margin:\s*10mm/);
  assert.match(css, /break-inside:\s*avoid/);
  assert.ok(read('index.html').includes('Cikgu Idham Aris (SMK Bagan Terap) · MIA'));
  assert.ok(read('js/ui/print-report.js').includes('APP_CONFIG.footerCredit'));
});

// Pilihan: ujian sihat URL GAS langsung jika --gas-url diberikan
const gasArgIdx = process.argv.indexOf('--gas-url');
if (gasArgIdx !== -1 && process.argv[gasArgIdx + 1]) {
  const liveUrl = process.argv[gasArgIdx + 1];
  console.log('\n=== 3. UJIAN SAMBUNGAN LANGSUNG GAS (/exec) ===');
  await test(`GET ${liveUrl}`, async () => {
    const res = await fetch(liveUrl);
    const json = await res.json();
    assert.equal(json.ok, true);
  });
}

console.log(`\nKeputusan: ${passed} lulus, ${failed} gagal.`);
process.exit(failed > 0 ? 1 : 0);

/**
 * Analisis Pencapaian Murid MIA (SMK Bagan Terap)
 * Backend Proxy AI & Webhook Google Sheets / Drive (Google Apps Script Web App)
 *
 * PENTING (KESELAMATAN):
 * - JANGAN letak API key di dalam fail ini atau repo GitHub.
 * - Tetapkan nilai berikut di Apps Script:
 *   Project Settings > Script Properties:
 *     - CLAUDE_API_KEY         : <API key dari space.stationine.com atau Anthropic>
 *     - CLAUDE_BASE_URL        : https://space.stationine.com
 *     - CLAUDE_MODEL           : claude-sonnet-4-5   (atau claude-haiku-4-5 / claude-sonnet-4-6)
 *     - GEMINI_API_KEY         : <pilihan: fallback Gemini API key>
 *     - GEMINI_MODEL           : gemini-2.5-flash
 *     - MASTER_SPREADSHEET_ID  : <ID Google Sheets induk>
 *     - REKOD_MURID_FOLDER_ID  : <ID folder Google Drive "Rekod Murid" e-BRM>
 *     - WEBHOOK_SECRET         : <pilihan: token ringkas pengesahan panggilan>
 */

var MAX_TAB_LENGTH = 95;
var LOCK_TIMEOUT_MS = 25000;
var IDEMPOTENCY_TTL_SEC = 120;

function doGet() {
  return jsonResponse_({
    ok: true,
    service: 'Analisis Pencapaian Murid MIA - GAS Proxy & Webhook',
    tabName: '',
    pdfIds: [],
    error: null
  });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, tabName: '', pdfIds: [], error: 'Payload JSON kosong.' });
    }

    var body = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();

    // Pengesahan WEBHOOK_SECRET jika dikonfigurasi dalam Script Properties
    var expectedSecret = props.getProperty('WEBHOOK_SECRET');
    if (expectedSecret && body.secret !== expectedSecret) {
      return jsonResponse_({ ok: false, tabName: '', pdfIds: [], error: 'Akses tidak dibenarkan (secret tidak sah).' });
    }

    var action = String(body.action || '').trim();
    if (!action) {
      return jsonResponse_({ ok: false, tabName: '', pdfIds: [], error: 'Medan "action" diperlukan.' });
    }

    // Semakan idempotency ringkas (elak duplikasi apabila client retry)
    var idempotencyKey = buildIdempotencyKey_(action, body);
    var cache = CacheService.getScriptCache();
    if (idempotencyKey) {
      var cached = cache.get(idempotencyKey);
      if (cached) {
        return ContentService.createTextOutput(cached).setMimeType(ContentService.MimeType.JSON);
      }
    }

    // Tindakan proxy AI tidak memerlukan ScriptLock panjang
    if (action === 'ai_ocr' || action === 'ai_remark' || action === 'ai_opr') {
      var aiResult = handleAiProxy_(action, body, props);
      return cacheAndReturn_(cache, idempotencyKey, aiResult);
    }

    // Tindakan tulis Sheets/Drive gunakan syncLock
    lockAcquired = lock.tryLock(LOCK_TIMEOUT_MS);
    if (!lockAcquired) {
      return jsonResponse_({
        ok: false,
        tabName: '',
        pdfIds: [],
        error: 'Sistem sedang menyegerak (syncLock aktif). Sila cuba semula sebentar lagi.'
      });
    }

    var result;
    if (action === 'init_exam') {
      result = handleInitExam_(body, props);
    } else if (action === 'sync_scores') {
      result = handleSyncScores_(body, props);
    } else if (action === 'save_pdfs') {
      result = handleSavePdfs_(body, props);
    } else {
      result = { ok: false, tabName: '', pdfIds: [], error: 'Tindakan tidak dikenali: ' + action };
    }

    return cacheAndReturn_(cache, idempotencyKey, result);
  } catch (err) {
    return jsonResponse_({
      ok: false,
      tabName: '',
      pdfIds: [],
      error: err && err.message ? err.message : String(err)
    });
  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}

/* ============================================================================
 * 1. WEBHOOK: AUTO-JANA TAB SHEETS, SUB-FOLDER DRIVE & SYNC MARKAH
 * ============================================================================ */

function handleInitExam_(body, props) {
  var year = String(body.year || '').trim();
  var className = String(body.className || body.classId || '').trim();
  var examTitle = String(body.examTitle || body.examCode || '').trim();
  if (!year || !className || !examTitle) {
    return { ok: false, tabName: '', pdfIds: [], error: 'year, className, dan examTitle diperlukan.' };
  }

  var spreadsheetId = String(body.spreadsheetId || props.getProperty('MASTER_SPREADSHEET_ID') || '').trim();
  var tabName = sanitizeSheetTabName_(body.tabKey || (year + ' ' + className + ' ' + examTitle));
  var ss = openSpreadsheet_(spreadsheetId);
  var sheet = ensureExamSheet_(ss, tabName, body.papers || []);

  var folderInfo = ensureDriveHierarchy_(props, body.rekodMuridFolderId, year, className, examTitle);

  return {
    ok: true,
    tabName: sheet.getName(),
    pdfIds: [],
    folderId: folderInfo.examFolder.getId(),
    folderUrl: folderInfo.examFolder.getUrl(),
    error: null
  };
}

function handleSyncScores_(body, props) {
  var year = String(body.year || '').trim();
  var className = String(body.className || body.classId || '').trim();
  var examId = String(body.examId || body.examCode || '').trim();
  var examTitle = String(body.examTitle || examId).trim();
  var rows = Array.isArray(body.rows) ? body.rows : [];
  var papers = Array.isArray(body.papers) ? body.papers : [];

  if (!year || !className || !examId) {
    return { ok: false, tabName: '', pdfIds: [], error: 'year, className, dan examId diperlukan.' };
  }

  var spreadsheetId = String(body.spreadsheetId || props.getProperty('MASTER_SPREADSHEET_ID') || '').trim();
  var tabName = sanitizeSheetTabName_(body.tabKey || (year + ' ' + className + ' ' + examTitle));
  var ss = openSpreadsheet_(spreadsheetId);
  var sheet = ensureExamSheet_(ss, tabName, papers);

  var upsertCount = upsertStudentRows_(sheet, year, examId, papers, rows);
  var folderInfo = ensureDriveHierarchy_(props, body.rekodMuridFolderId, year, className, examTitle);

  return {
    ok: true,
    tabName: sheet.getName(),
    pdfIds: [],
    upserted: upsertCount,
    folderId: folderInfo.examFolder.getId(),
    error: null
  };
}

function handleSavePdfs_(body, props) {
  var year = String(body.year || '').trim();
  var className = String(body.className || body.classId || '').trim();
  var examTitle = String(body.examTitle || body.examCode || '').trim();
  var pdfs = Array.isArray(body.pdfs) ? body.pdfs : [];

  if (!year || !className || !examTitle || pdfs.length === 0) {
    return { ok: false, tabName: '', pdfIds: [], error: 'year, className, examTitle, dan pdfs[] diperlukan.' };
  }

  var folderInfo = ensureDriveHierarchy_(props, body.rekodMuridFolderId, year, className, examTitle);
  var saved = [];

  for (var i = 0; i < pdfs.length; i++) {
    var item = pdfs[i];
    if (!item || !item.base64) continue;

    var rawName = item.fileName || (
      item.type === 'class_summary'
        ? ('Ringkasan Kelas ' + className + ' - ' + examTitle + ' ' + year + '.pdf')
        : ((item.studentName || 'Murid') + ' - ' + examTitle + ' ' + year + '.pdf')
    );
    var cleanName = sanitizeDriveName_(rawName);
    if (!/\.pdf$/i.test(cleanName)) {
      cleanName += '.pdf';
    }

    var file = saveOrReplacePdf_(folderInfo.examFolder, cleanName, item.base64);
    saved.push({
      id: file.getId(),
      name: file.getName(),
      type: item.type || 'individual',
      studentId: item.studentId || '',
      url: file.getUrl()
    });
  }

  return {
    ok: true,
    tabName: sanitizeSheetTabName_(body.tabKey || (year + ' ' + className + ' ' + examTitle)),
    pdfIds: saved.map(function (s) { return s.id; }),
    files: saved,
    folderId: folderInfo.examFolder.getId(),
    error: null
  };
}

/* ============================================================================
 * 2. PROXY AI (CLAUDE / STATIONINE + FALLBACK GEMINI)
 * ============================================================================ */

function handleAiProxy_(action, body, props) {
  var claudeKey = props.getProperty('CLAUDE_API_KEY');
  var geminiKey = props.getProperty('GEMINI_API_KEY');

  if (!claudeKey && !geminiKey) {
    return {
      ok: false,
      tabName: '',
      pdfIds: [],
      error: 'Tiada CLAUDE_API_KEY atau GEMINI_API_KEY dalam Script Properties. Gunakan mod input manual.'
    };
  }

  var promptData = buildAiPrompt_(action, body);
  var lastErr = '';

  // Utama: Claude (serasi https://space.stationine.com & Anthropic API)
  if (claudeKey) {
    try {
      var claudeText = callClaudeProxy_(props, claudeKey, promptData, body);
      return {
        ok: true,
        tabName: '',
        pdfIds: [],
        provider: 'claude',
        result: action === 'ai_ocr' ? tryParseJsonText_(claudeText) : claudeText,
        error: null
      };
    } catch (eClaude) {
      lastErr = 'Claude gagal: ' + (eClaude.message || String(eClaude));
    }
  }

  // Fallback: Gemini API jika tersedia
  if (geminiKey) {
    try {
      var geminiText = callGeminiProxy_(props, geminiKey, promptData, body);
      return {
        ok: true,
        tabName: '',
        pdfIds: [],
        provider: 'gemini',
        result: action === 'ai_ocr' ? tryParseJsonText_(geminiText) : geminiText,
        error: null
      };
    } catch (eGemini) {
      lastErr += (lastErr ? ' | ' : '') + 'Gemini gagal: ' + (eGemini.message || String(eGemini));
    }
  }

  return {
    ok: false,
    tabName: '',
    pdfIds: [],
    error: lastErr || 'Panggilan AI gagal.'
  };
}

function buildAiPrompt_(action, body) {
  if (action === 'ai_ocr') {
    return {
      system: 'Anda pembantu pengekstrakan markah peperiksaan sekolah Malaysia. Balas dalam JSON sah sahaja tanpa markdown fence.',
      user: 'Ekstrak senarai murid dan markah dari lampiran ini. ' +
            'Kertas peperiksaan: ' + JSON.stringify(body.papers || []) + '. ' +
            'Gunakan format JSON: {"rows":[{"studentName":"","attendanceStatus":"HADIR|TH|PM|PK|KC","paperRaw":{"K1":0},"confidence":"NONE|YELLOW|RED","note":""}]}. ' +
            'Tandakan "YELLOW" jika tulisan kurang jelas dan "RED" jika markah meragukan atau melebihi markah penuh.'
    };
  }

  if (action === 'ai_remark') {
    return {
      system: 'Anda guru kelas SMK di Malaysia. Tulis ulasan ringkas, membina, profesional dalam Bahasa Melayu baku (2 hingga 3 ayat sahaja).',
      user: 'Maklumat murid: ' + JSON.stringify(body.student || {}) + '. ' +
            'Pencapaian peperiksaan: ' + JSON.stringify(body.score || {}) + '. ' +
            'Berikan ulasan individu untuk slip laporan 1 halaman A4.'
    };
  }

  return {
    system: 'Anda pentadbir akademik SMK di Malaysia. Ringkaskan analisis peperiksaan dalam format OPR padat Bahasa Melayu (maksimum 180 patah perkataan).',
    user: 'Ringkasan kelas: ' + JSON.stringify(body.statsSummary || {}) + '. ' +
          'Peperiksaan: ' + String(body.examTitle || '') + ' (' + String(body.className || '') + ', ' + String(body.year || '') + '). ' +
          'Sertakan: Kekuatan, Isu Utama, dan Cadangan Intervensi.'
  };
}

function callClaudeProxy_(props, apiKey, promptData, body) {
  var baseUrl = String(props.getProperty('CLAUDE_BASE_URL') || 'https://space.stationine.com').replace(/\/+$/, '');
  var model = String(props.getProperty('CLAUDE_MODEL') || 'claude-sonnet-4-5').trim();
  var endpoint = baseUrl + '/v1/messages';

  var content = [];
  if (body.fileBase64 && body.mimeType) {
    var cleanB64 = stripDataUrlPrefix_(body.fileBase64);
    var isPdf = body.mimeType === 'application/pdf';
    content.push({
      type: isPdf ? 'document' : 'image',
      source: {
        type: 'base64',
        media_type: body.mimeType,
        data: cleanB64
      }
    });
  }
  content.push({ type: 'text', text: promptData.user });

  var payload = {
    model: model,
    max_tokens: body.action === 'ai_ocr' ? 4096 : 600,
    system: promptData.system,
    messages: [{ role: 'user', content: content }]
  };

  var res = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: {
      'x-api-key': apiKey,
      'Authorization': 'Bearer ' + apiKey,
      'anthropic-version': '2023-06-01'
    },
    payload: JSON.stringify(payload)
  });

  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('HTTP ' + code + ': ' + text.slice(0, 300));
  }

  var parsed = JSON.parse(text);
  if (parsed.content && parsed.content.length > 0 && parsed.content[0].text) {
    return parsed.content[0].text;
  }
  throw new Error('Format respons Claude tidak mengandungi teks.');
}

function callGeminiProxy_(props, apiKey, promptData, body) {
  var model = String(props.getProperty('GEMINI_MODEL') || 'gemini-2.5-flash').trim();
  var endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(apiKey);

  var parts = [];
  if (body.fileBase64 && body.mimeType) {
    parts.push({
      inline_data: {
        mime_type: body.mimeType,
        data: stripDataUrlPrefix_(body.fileBase64)
      }
    });
  }
  parts.push({ text: promptData.system + '\n\n' + promptData.user });

  var res = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({
      contents: [{ parts: parts }]
    })
  });

  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('HTTP ' + code + ': ' + text.slice(0, 300));
  }

  var parsed = JSON.parse(text);
  var candidate = parsed.candidates && parsed.candidates[0];
  if (candidate && candidate.content && candidate.content.parts && candidate.content.parts[0].text) {
    return candidate.content.parts[0].text;
  }
  throw new Error('Format respons Gemini tidak mengandungi teks.');
}

/* ============================================================================
 * 3. UTILITI SHEETS, DRIVE & SANITASI
 * ============================================================================ */

function sanitizeSheetTabName_(rawName) {
  var cleaned = String(rawName || 'Rekod Peperiksaan')
    .replace(/[\\\/\?\*\[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) cleaned = 'Rekod Peperiksaan';
  if (cleaned.length > MAX_TAB_LENGTH) {
    cleaned = cleaned.slice(0, MAX_TAB_LENGTH).trim();
  }
  return cleaned;
}

function sanitizeDriveName_(rawName) {
  return String(rawName || 'Dokumen')
    .replace(/[\\\/\?\*\[\]:<>|"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function openSpreadsheet_(spreadsheetId) {
  if (!spreadsheetId) {
    throw new Error('MASTER_SPREADSHEET_ID belum ditetapkan dalam Script Properties.');
  }
  return SpreadsheetApp.openById(spreadsheetId);
}

function ensureExamSheet_(ss, tabName, papers) {
  var sheet = ss.getSheetByName(tabName);
  var headers = buildSheetHeaders_(papers);

  if (!sheet) {
    sheet = ss.insertSheet(tabName);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function buildSheetHeaders_(papers) {
  var headers = ['Kunci Rekod', 'Tahun', 'ID Peperiksaan', 'ID Murid', 'Nama Murid', 'Status'];
  for (var i = 0; i < papers.length; i++) {
    var p = papers[i];
    headers.push((p.paperId || ('K' + (i + 1))) + ' (Wajaran)');
  }
  headers.push('Jumlah 2 t.p.', 'Markah Akhir', 'Gred', 'Nilai Gred', 'Ulasan', 'Kemaskini');
  return headers;
}

function upsertStudentRows_(sheet, year, examId, papers, rows) {
  if (!rows || rows.length === 0) return 0;

  var headers = buildSheetHeaders_(papers);
  var lastCol = Math.max(sheet.getLastColumn(), headers.length);
  if (sheet.getLastColumn() < headers.length) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  }

  var lastRow = sheet.getLastRow();
  var keyToRow = {};
  if (lastRow >= 2) {
    var existingKeys = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var r = 0; r < existingKeys.length; r++) {
      var k = String(existingKeys[r][0] || '').trim();
      if (k) keyToRow[k] = r + 2;
    }
  }

  var nowIso = new Date().toISOString();
  var toAppend = [];
  var count = 0;

  for (var i = 0; i < rows.length; i++) {
    var rec = rows[i];
    var studentId = String(rec.studentId || '').trim();
    if (!studentId) continue;

    var recordKey = year + '|' + examId + '|' + studentId;
    var rowValues = [
      recordKey,
      year,
      examId,
      studentId,
      String(rec.studentName || '').trim(),
      String(rec.attendanceStatus || 'HADIR').trim()
    ];

    var pScores = rec.paperScores || {};
    for (var pIdx = 0; pIdx < papers.length; pIdx++) {
      var pId = papers[pIdx].paperId || ('K' + (pIdx + 1));
      var entry = pScores[pId];
      rowValues.push(entry && typeof entry.weighted2dp === 'number' ? Number(entry.weighted2dp.toFixed(2)) : '');
    }

    rowValues.push(
      typeof rec.weightedSum2dp === 'number' ? Number(rec.weightedSum2dp.toFixed(2)) : '',
      typeof rec.finalRoundedMark === 'number' ? Math.round(rec.finalRoundedMark) : '',
      String(rec.grade || ''),
      typeof rec.gradePoint === 'number' ? rec.gradePoint : '',
      String(rec.teacherRemark || rec.aiRemark || ''),
      nowIso
    );

    if (keyToRow[recordKey]) {
      sheet.getRange(keyToRow[recordKey], 1, 1, rowValues.length).setValues([rowValues]);
    } else {
      toAppend.push(rowValues);
    }
    count++;
  }

  if (toAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, toAppend[0].length).setValues(toAppend);
  }

  return count;
}

function ensureDriveHierarchy_(props, overrideRootId, year, className, examTitle) {
  var rootId = String(overrideRootId || props.getProperty('REKOD_MURID_FOLDER_ID') || '').trim();
  var rootFolder = rootId ? DriveApp.getFolderById(rootId) : getOrCreateChildFolder_(DriveApp.getRootFolder(), 'Rekod Murid');
  var yearFolder = getOrCreateChildFolder_(rootFolder, sanitizeDriveName_(year));
  var classFolder = getOrCreateChildFolder_(yearFolder, sanitizeDriveName_(className));
  var examFolder = getOrCreateChildFolder_(classFolder, sanitizeDriveName_(examTitle));
  return { rootFolder: rootFolder, yearFolder: yearFolder, classFolder: classFolder, examFolder: examFolder };
}

function getOrCreateChildFolder_(parentFolder, name) {
  var folders = parentFolder.getFoldersByName(name);
  if (folders.hasNext()) {
    return folders.next();
  }
  return parentFolder.createFolder(name);
}

function saveOrReplacePdf_(folder, cleanFileName, base64Data) {
  var bytes = Utilities.base64Decode(stripDataUrlPrefix_(base64Data));
  var blob = Utilities.newBlob(bytes, 'application/pdf', cleanFileName);

  // Arkibkan fail lama dengan nama sama (elak fail bertindih di Drive)
  var existing = folder.getFilesByName(cleanFileName);
  while (existing.hasNext()) {
    existing.next().setTrashed(true);
  }
  return folder.createFile(blob);
}

function stripDataUrlPrefix_(value) {
  var str = String(value || '');
  var idx = str.indexOf(',');
  return str.indexOf('data:') === 0 && idx !== -1 ? str.slice(idx + 1) : str;
}

function tryParseJsonText_(text) {
  var clean = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(clean);
  } catch (e) {
    return { rawText: text, parseError: true };
  }
}

function buildIdempotencyKey_(action, body) {
  if (!body.requestId) return '';
  return 'idem:' + action + ':' + String(body.requestId).slice(0, 80);
}

function cacheAndReturn_(cache, key, obj) {
  var str = JSON.stringify(obj);
  if (key && obj && obj.ok) {
    try {
      cache.put(key, str, IDEMPOTENCY_TTL_SEC);
    } catch (e) {}
  }
  return ContentService.createTextOutput(str).setMimeType(ContentService.MimeType.JSON);
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

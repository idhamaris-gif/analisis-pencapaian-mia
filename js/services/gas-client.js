import { APP_CONFIG } from '../config.js';

const STORAGE_GAS_URL = 'mia_analisis_gas_url';
const STORAGE_GAS_SECRET = 'mia_analisis_gas_secret';

export function getGasWebhookUrl() {
  return (localStorage.getItem(STORAGE_GAS_URL) || APP_CONFIG.defaultGasWebhookUrl || '').trim();
}

export function setGasWebhookUrl(url) {
  localStorage.setItem(STORAGE_GAS_URL, String(url || '').trim());
}

export function getGasWebhookSecret() {
  return (localStorage.getItem(STORAGE_GAS_SECRET) || '').trim();
}

export function setGasWebhookSecret(secret) {
  localStorage.setItem(STORAGE_GAS_SECRET, String(secret || '').trim());
}

export async function postToGas(action, payload = {}, { timeoutMs = 30000 } = {}) {
  const url = getGasWebhookUrl();
  if (!url) {
    throw new Error('URL GAS Web App (/exec) belum ditetapkan.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const secret = getGasWebhookSecret();
  const body = {
    action,
    requestId: payload.requestId || `${action}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...(secret ? { secret } : {}),
    ...payload
  };

  try {
    // Guna text/plain supaya panggilan GAS Web App tidak tersekat CORS preflight
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    const rawText = await res.text();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error(`Respons GAS bukan JSON sah (HTTP ${res.status}).`);
    }

    if (!res.ok || !parsed.ok) {
      throw new Error(parsed.error || `Ralat GAS (HTTP ${res.status}).`);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

export function callAiOcr(fileBase64, mimeType, papers) {
  return postToGas('ai_ocr', { fileBase64, mimeType, papers }, { timeoutMs: 45000 });
}

export function callAiRemark(student, score) {
  return postToGas('ai_remark', { student, score }, { timeoutMs: 30000 });
}

export function callAiOpr(meta, statsSummary) {
  return postToGas('ai_opr', { ...meta, statsSummary }, { timeoutMs: 30000 });
}

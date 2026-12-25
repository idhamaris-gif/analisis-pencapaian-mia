import { APP_CONFIG } from '../config.js';

export function normalizeAdminPin(rawPin) {
  return String(rawPin || '').trim().toUpperCase();
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function verifyAdminPin(rawPin, expectedHash = APP_CONFIG.adminPinSha256) {
  const normalized = normalizeAdminPin(rawPin);
  if (!normalized) return false;
  const computed = await sha256Hex(normalized);
  return computed === String(expectedHash || '').toLowerCase();
}

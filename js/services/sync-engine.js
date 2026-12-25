import { postToGas } from './gas-client.js';
import { notifySyncDone } from '../core/iframe-bridge.js';

const DEBOUNCE_MS = 3000;

/**
 * Pengurus Auto-Sync dengan debounce 3 saat + syncLock per (year, classId, examId).
 * Status: IDLE | WAITING | SYNCING | DONE | FAILED
 */
export class SyncEngine {
  constructor(onStatusChange) {
    this.onStatusChange = onStatusChange;
    this.timers = new Map();
    this.activeLocks = new Set();
    this.pendingPayloads = new Map();
    this.lastFailedKey = null;
    this.lastFailedPayload = null;
  }

  makeLockKey({ year, classId, examId }) {
    return `${year}_${classId}_${examId}`;
  }

  emit(state, detail = '') {
    if (typeof this.onStatusChange === 'function') {
      this.onStatusChange({ state, detail });
    }
  }

  scheduleSync(payload) {
    const key = this.makeLockKey(payload);
    this.pendingPayloads.set(key, payload);

    if (this.timers.has(key)) {
      clearTimeout(this.timers.get(key));
    }

    this.emit('WAITING', 'Menunggu 3s sebelum segerak...');

    const timer = setTimeout(() => {
      this.timers.delete(key);
      this.executeSync(key);
    }, DEBOUNCE_MS);

    this.timers.set(key, timer);
  }

  async executeSync(key) {
    if (this.activeLocks.has(key)) {
      // Kekalkan payload dalam giliran; akan dijalankan selepas lock sedia ada selesai
      this.emit('WAITING', 'Menunggu syncLock selesai...');
      return;
    }

    const payload = this.pendingPayloads.get(key);
    if (!payload) return;

    this.pendingPayloads.delete(key);
    this.activeLocks.add(key);
    this.emit('SYNCING', 'Menyegerak ke Sheets & Drive...');

    try {
      const result = await postToGas('sync_scores', {
        ...payload,
        requestId: `sync_${key}_${Date.now()}`
      });

      this.lastFailedKey = null;
      this.lastFailedPayload = null;
      this.emit('DONE', result.tabName ? `Tab: ${result.tabName}` : 'Disegerak');

      notifySyncDone({
        lockKey: key,
        year: payload.year,
        classId: payload.classId,
        examId: payload.examId,
        tabName: result.tabName || '',
        upserted: result.upserted || 0
      });
    } catch (err) {
      this.lastFailedKey = key;
      this.lastFailedPayload = payload;
      this.emit('FAILED', err?.message || 'Gagal menyegerak');
    } finally {
      this.activeLocks.delete(key);
      // Jika ada perubahan baharu masuk semasa syncLock aktif, jalankan semula
      if (this.pendingPayloads.has(key)) {
        this.executeSync(key);
      }
    }
  }

  retryLast() {
    if (!this.lastFailedKey || !this.lastFailedPayload) return;
    this.pendingPayloads.set(this.lastFailedKey, this.lastFailedPayload);
    this.executeSync(this.lastFailedKey);
  }
}

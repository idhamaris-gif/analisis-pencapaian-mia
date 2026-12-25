import { APP_CONFIG } from '../config.js';

const CHANNEL = 'E_BRM_ANALISIS_MIA';

export function detectIframeMode() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('embed') === '1' || params.get('iframe') === '1') {
    return true;
  }
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function postToParent(type, payload = {}) {
  if (!window.parent || window.parent === window) return false;
  const message = {
    channel: CHANNEL,
    type,
    payload,
    timestamp: new Date().toISOString()
  };
  const targetOrigin = APP_CONFIG.allowedParentOrigins.includes('*')
    ? '*'
    : APP_CONFIG.allowedParentOrigins[0];
  window.parent.postMessage(message, targetOrigin);
  return true;
}

export function notifySyncDone(meta) {
  return postToParent('SYNC_DONE', meta);
}

export function requestExpand(expanded = true) {
  return postToParent('REQUEST_EXPAND', { expanded: Boolean(expanded) });
}

export function listenParentMessages(onMessage) {
  const handler = (event) => {
    const allowed = APP_CONFIG.allowedParentOrigins;
    if (!allowed.includes('*') && !allowed.includes(event.origin)) {
      return;
    }
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.channel && data.channel !== CHANNEL) return;
    if (typeof onMessage === 'function') {
      onMessage(data, event.origin);
    }
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}

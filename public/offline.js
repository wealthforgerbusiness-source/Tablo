const SNAPSHOT_KEY = 'tablo:offline:snapshot';
const QUEUE_KEY = 'tablo:offline:queue';
const MAX_AGE_MS = 7 * 86400000;

function read(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function hasStoredSession() {
  const session = read('tablo-auth', null);
  return Boolean(session && session.refresh_token);
}

export function saveSnapshot(data) {
  write(SNAPSHOT_KEY, { ...data, savedAt: Date.now() });
}

export function loadSnapshot() {
  const snapshot = read(SNAPSHOT_KEY, null);
  if (!snapshot || !snapshot.me || !snapshot.menu || !hasStoredSession()) return null;
  if (Date.now() - snapshot.savedAt > MAX_AGE_MS) return null;
  return snapshot;
}

export function clearSnapshot() {
  try {
    window.localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    return;
  }
}

export function newClientId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const allQueued = () => read(QUEUE_KEY, []);

export const queuedOrders = (restaurantId) => allQueued().filter((order) => order.restaurantId === restaurantId);

export const enqueueOrder = (order) => write(QUEUE_KEY, [...allQueued(), order]);

export function updateQueued(clientId, patch) {
  write(QUEUE_KEY, allQueued().map((order) => (order.clientId === clientId ? { ...order, ...patch } : order)));
}

export function removeQueued(clientId) {
  write(QUEUE_KEY, allQueued().filter((order) => order.clientId !== clientId));
}

export const isNetworkError = (error) => !error || error.status === undefined || error.status === 0 || error.status === 429 || error.status >= 500;

let running = null;

export function syncQueue(restaurantId, send) {
  if (running) return running;
  const run = async () => {
    const result = { sent: 0, changed: 0 };
    for (const order of queuedOrders(restaurantId)) {
      if (order.error) continue;
      if (!queuedOrders(restaurantId).some((item) => item.clientId === order.clientId)) continue;
      try {
        const saved = await send({ ...order.body, clientId: order.clientId });
        removeQueued(order.clientId);
        result.sent += 1;
        if (Number(saved.total) !== Number(order.total)) result.changed += 1;
      } catch (error) {
        if (isNetworkError(error) || error.status === 401) break;
        updateQueued(order.clientId, { error: error.message });
      }
    }
    return result;
  };
  const locked = navigator.locks ? navigator.locks.request('tablo-sync', run) : run();
  running = Promise.resolve(locked).finally(() => {
    running = null;
  });
  return running;
}

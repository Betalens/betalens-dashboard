/** Shared bounded cache, two-request scheduler and subscriber-aware aborts. */
type Entry = { body?: unknown; bytes: number; promise?: Promise<unknown>; controller?: AbortController; refs: number; etag?: string };
const cache = new Map<string, Entry>();
let cacheBytes = 0;
const LIMIT = 32 * 1024 ** 2;
let active = 0;
const queue: Array<() => void> = [];
const cancelled = () => new DOMException('Aborted', 'AbortError');
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const abort = () => { clearTimeout(timer); reject(cancelled()); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
});

function trimCache() {
  for (const [key, old] of cache) {
    if (cacheBytes <= LIMIT) break;
    if (old.refs === 0 && !old.promise) { cache.delete(key); cacheBytes -= old.bytes; }
  }
}

async function scheduled<T>(fn: () => Promise<T>, signal: AbortSignal): Promise<T> {
  await new Promise<void>((resolve, reject) => {
    const abort = () => { const i = queue.indexOf(start); if (i >= 0) queue.splice(i, 1); reject(cancelled()); };
    const start = () => { signal.removeEventListener('abort', abort); active++; resolve(); };
    if (active < 2) start(); else { queue.push(start); signal.addEventListener('abort', abort, { once: true }); }
  });
  try { if (signal.aborted) throw cancelled(); return await fn(); }
  finally { active--; queue.shift()?.(); }
}

export async function resourceJson<T>(path: string, signal?: AbortSignal, refresh = false): Promise<T> {
  if (signal?.aborted) throw cancelled();
  let entry = cache.get(path);
  if (!entry) { entry = { bytes: 0, refs: 0 }; cache.set(path, entry); }
  cache.delete(path); cache.set(path, entry);
  const shared = entry;
  if (shared.body !== undefined && !refresh) return shared.body as T;
  shared.refs++;
  if (!shared.promise) {
    const controller = new AbortController(); shared.controller = controller;
    shared.promise = scheduled(async () => {
      const started = performance.now();
      while (true) {
        const response = await fetch(path, { signal: controller.signal,
          headers: shared.etag ? { 'If-None-Match': shared.etag } : {} });
        if (response.status === 202) {
          if (performance.now() - started > 120000) throw new Error('图表准备超时，可重试');
          await pause(200, controller.signal); continue;
        }
        if (response.status === 304 && shared.body !== undefined) return shared.body;
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail || response.status));
        const bytes = JSON.stringify(body).length * 2;
        cacheBytes -= shared.bytes;
        shared.body = body; shared.bytes = bytes; shared.etag = response.headers.get('ETag') || undefined;
        cacheBytes += bytes;
        trimCache();
        return body;
      }
    }, controller.signal).finally(() => {
      shared.promise = undefined; shared.controller = undefined;
      if (shared.body === undefined && cache.get(path) === shared) cache.delete(path);
      trimCache();
    });
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const release = () => {
      if (settled) return; settled = true; shared.refs--; trimCache(); signal?.removeEventListener('abort', abort);
      // React StrictMode remounts subscribe again before this timer fires.
      setTimeout(() => { if (shared.refs === 0 && shared.promise) shared.controller?.abort(); }, 0);
    };
    const abort = () => { release(); reject(cancelled()); };
    signal?.addEventListener('abort', abort, { once: true });
    shared.promise!.then(body => { if (!settled) { release(); resolve(body as T); } }, error => { if (!settled) { release(); reject(error); } });
  });
}

export function resourceUrl(path: string, options: Record<string, unknown> = {}) {
  const query = new URLSearchParams();
  Object.entries(options).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== '') query.set(key, String(value)); });
  return path + (query.size ? `?${query}` : '');
}

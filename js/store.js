// Lessons live in IndexedDB; keys and progress live in localStorage. Both stay on this computer.
let dbPromise;
const memory = new Map();
const db = () => dbPromise ||= new Promise((resolve, reject) => {
  const r = indexedDB.open('learning-loop', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const run = async (mode, fn) => {
  const d = await db();
  return new Promise((resolve, reject) => { const q = fn(d.transaction('kv', mode).objectStore('kv')); q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error); });
};

export const store = {
  async get(k) { try { return (await run('readonly', s => s.get(k))) ?? memory.get(k); } catch { return memory.get(k); } },
  async set(k, v) { memory.set(k, v); try { await run('readwrite', s => s.put(v, k)); } catch { /* memory copy is enough for this visit */ } },
};

export const local = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem('ll:' + k)) ?? fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem('ll:' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem('ll:' + k); } catch { /* private mode */ } },
};

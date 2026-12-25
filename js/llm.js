// One OpenAI-style client for four providers, with limit handling and automatic fail-over.
export const PROVIDERS = {
  gemini: { label: 'Google Gemini', role: 'Writes the chapters', base: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey', prefer: [/^gemini-[\d.]+-flash$/, /flash-lite$/, /flash/] },
  groq: { label: 'Groq', role: 'Fast doubts and practice checking', base: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys', prefer: [/gpt-oss-120b/, /qwen/, /gpt-oss/, /llama/] },
  openrouter: { label: 'OpenRouter (free models only)', role: 'Second opinion and backup', base: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', prefer: [/gpt-oss/, /qwen/, /gemma/, /./] },
  ollama: { label: 'Ollama (on this computer)', role: 'Offline backup, no key, no limits', base: 'http://localhost:11434/v1', keyUrl: 'https://ollama.com/download', noKey: true, prefer: [/coder/, /qwen/, /./] },
};

export const TASK_ORDER = {
  write: ['gemini', 'openrouter', 'groq', 'ollama'],
  chat: ['groq', 'gemini', 'openrouter', 'ollama'],
  check: ['openrouter', 'groq', 'gemini', 'ollama'],
};

const BAD_MODEL = /(embed|whisper|tts|image|audio|live|guard|safety|moderation|transcribe|rerank|vision-only|aqa|veo|lyria|imagen)/i;

export async function listModels(id, key, fetchFn = fetch) {
  const p = PROVIDERS[id];
  const headers = key && !p.noKey ? { Authorization: `Bearer ${key}` } : {};
  // OpenRouter lists models without a key, so the key is checked separately.
  if (id === 'openrouter') {
    const k = await fetchFn(`${p.base}/key`, { headers });
    if (!k.ok) throw new Error(`Key rejected (${k.status})`);
  }
  const r = await fetchFn(`${p.base}/models`, { headers });
  if (!r.ok) throw new Error(r.status === 400 || r.status === 401 || r.status === 403 ? `Key rejected (${r.status})` : `Error ${r.status}`);
  let ids = ((await r.json()).data || []).map(m => m.id.replace(/^models\//, '')).filter(m => !BAD_MODEL.test(m));
  if (id === 'openrouter') ids = ids.filter(m => m.endsWith(':free'));
  return ids.sort();
}

export function defaultModel(id, ids) {
  for (const re of PROVIDERS[id].prefer) {
    const hit = ids.filter(m => re.test(m)).sort().pop();
    if (hit) return hit;
  }
  return ids[0] || '';
}

export class LimitError extends Error {
  constructor(message, retryAt) { super(message); this.name = 'LimitError'; this.retryAt = retryAt; }
}

export class Router {
  // getConfig() -> { gemini: {key, model}, ... }
  constructor(getConfig, { fetchFn = (...a) => fetch(...a), now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), onStatus = () => {} } = {}) {
    Object.assign(this, { getConfig, fetchFn, now, sleep, onStatus });
    this.state = {};
  }
  ready() {
    const c = this.getConfig();
    return Object.keys(PROVIDERS).filter(id => c[id]?.model && (PROVIDERS[id].noKey || c[id]?.key));
  }
  reset() { this.state = {}; }
  status() {
    return this.ready().map(id => {
      const s = this.state[id] || {};
      return { id, used: s.used || 0, waitMs: Math.max(0, (s.until || 0) - this.now()), dead: s.dead || '' };
    });
  }
  cool(id, seconds, why) {
    (this.state[id] ||= {}).until = this.now() + seconds * 1000;
    this.onStatus(`${PROVIDERS[id].label}: ${why}. Switching.`);
  }
  async call({ task = 'write', system, user, avoid = [] }) {
    const ready = this.ready();
    if (!ready.length) throw new Error('No AI is connected. Open Settings and add at least one key.');
    let order = TASK_ORDER[task].filter(id => ready.includes(id));
    const preferred = order.filter(id => !avoid.includes(id));
    if (preferred.length) order = preferred;
    let lastError = '';
    for (let round = 0; round < 4; round++) {
      for (const id of order) {
        const s = (this.state[id] ||= {});
        if (s.dead || (s.until || 0) > this.now()) continue;
        const { key, model } = this.getConfig()[id];
        const body = { model, temperature: 0.2, max_tokens: 3500, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
        if (id === 'gemini') { body.reasoning_effort = 'low'; body.max_tokens = 8000; }
        if (id === 'groq') { body.max_tokens = 3000; if (/gpt-oss/.test(model)) body.reasoning_effort = 'low'; }
        const headers = { 'Content-Type': 'application/json' };
        if (!PROVIDERS[id].noKey) headers.Authorization = `Bearer ${key}`;
        let r;
        try { r = await this.fetchFn(`${PROVIDERS[id].base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) }); }
        catch { lastError = `${PROVIDERS[id].label}: no connection`; this.cool(id, 30, 'no connection'); continue; }
        if (r.ok) {
          const text = (await r.json()).choices?.[0]?.message?.content;
          if (text) { s.used = (s.used || 0) + 1; return { text, provider: id, model }; }
          lastError = `${PROVIDERS[id].label}: empty answer`; this.cool(id, 30, 'empty answer'); continue;
        }
        const detail = (await r.text().catch(() => '')).slice(0, 300);
        lastError = `${PROVIDERS[id].label}: error ${r.status}`;
        if (r.status === 429) {
          const after = Number(r.headers?.get?.('retry-after'));
          const daily = /per.?day|daily|PerDay/i.test(detail);
          this.cool(id, after > 0 ? after : daily ? 3600 : 60, daily ? 'daily limit reached' : 'limit reached');
        } else if (r.status === 401 || r.status === 403) { s.dead = 'key rejected'; this.onStatus(`${PROVIDERS[id].label}: key rejected. Switching.`); }
        else if (r.status === 404) { s.dead = 'model not found'; this.onStatus(`${PROVIDERS[id].label}: model not found. Pick another in Settings.`); }
        else this.cool(id, 30, `error ${r.status}`);
      }
      const waits = order.map(id => this.state[id]).filter(s => !s.dead).map(s => (s.until || 0) - this.now());
      if (!waits.length) break;
      const wait = Math.max(0, Math.min(...waits));
      if (wait > 90_000 || round === 3) throw new LimitError(`All connected AIs are at their limit. Your work is saved. Try again in about ${Math.ceil(wait / 60000)} min, or add another AI in Settings.`, this.now() + wait);
      this.onStatus(`Waiting ${Math.ceil(wait / 1000)}s for a free slot…`);
      await this.sleep(wait + 500);
    }
    throw new Error(`Could not get an answer. ${lastError}`);
  }
}

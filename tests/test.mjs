import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, libraries, wanted, rawImports } from '../js/analyze.js';
import { parseGitHubUrl, loadGitHub } from '../js/repo.js';
import { Router, LimitError, defaultModel } from '../js/llm.js';
import { splitParts, parseJson, verify, fileLesson, findLines, basicJourney } from '../js/lessons.js';

test('secrets, binaries and dependencies are never read', () => {
  for (const p of ['.env', 'api/.env.production', 'key.pem', 'node_modules/a/i.js', 'a.png', 'package-lock.json']) assert.equal(wanted(p), false, p);
  for (const p of ['.env.example', 'src/app.js', 'README.md']) assert.equal(wanted(p), true, p);
});

test('imports are connected and entry points come first', () => {
  const out = analyze([
    { path: 'src/util.js', text: 'export function add(a,b){return a+b}' },
    { path: 'src/index.js', text: "import { add } from './util';\nimport x from 'express';" },
    { path: 'app.py', text: 'from core.db import save\nimport os' },
    { path: 'core/db.py', text: 'def save():\n  pass' },
    { path: 'README.md', text: '# hi' },
  ]);
  const get = p => out.find(f => f.path === p);
  assert.deepEqual(get('src/index.js').uses, ['src/util.js']);
  assert.deepEqual(get('app.py').uses, ['core/db.py']);
  assert.deepEqual(get('core/db.py').usedBy, ['app.py']);
  assert.ok(out.indexOf(get('app.py')) < out.indexOf(get('core/db.py')));
  assert.equal(get('README.md').core, false);
  assert.deepEqual(rawImports('a.py', 'from . import models, views'), ['.', '.models', '.views']);
});

test('libraries are listed with the files that use them', () => {
  const libs = libraries([
    { path: 'package.json', text: '{"dependencies":{"express":"^5"}}' },
    { path: 'requirements.txt', text: '# c\nflask>=2\nscikit-learn\n-r other.txt' },
    { path: 'a.js', text: "const e = require('express')" },
    { path: 'b.py', text: 'from sklearn.svm import SVC' },
  ]);
  assert.deepEqual(libs.map(l => [l.name, l.usedIn]), [['express', ['a.js']], ['flask', []], ['scikit-learn', ['b.py']]]);
});

test('GitHub links', async () => {
  assert.deepEqual(parseGitHubUrl('https://github.com/a/b.git'), { owner: 'a', repo: 'b', branch: null });
  assert.equal(parseGitHubUrl('github.com/a/b/tree/dev').branch, 'dev');
  assert.equal(parseGitHubUrl('https://evil.com/a/b'), null);
  const fetchFn = async url => ({ ok: true, status: 200,
    json: async () => url.includes('/git/trees/') ? { tree: [{ type: 'blob', path: 'main.py', size: 5 }, { type: 'blob', path: '.env', size: 5 }] } : { default_branch: 'main' },
    text: async () => 'x = 1' });
  const r = await loadGitHub('https://github.com/a/b', { fetchFn });
  assert.deepEqual(r.files.map(f => f.path), ['main.py']);
});

const res = (status, content, headers = {}) => ({ ok: status === 200, status, headers: { get: k => headers[k] }, json: async () => ({ choices: [{ message: { content } }] }), text: async () => 'limit' });
const cfg = () => ({ gemini: { key: 'k', model: 'g' }, groq: { key: 'k', model: 'q' } });

test('router switches AI on a limit', async () => {
  const seen = [];
  const router = new Router(cfg, { fetchFn: async url => { seen.push(url); return url.includes('google') ? res(429) : res(200, 'ok'); } });
  assert.equal((await router.call({ system: '', user: '' })).provider, 'groq');
  await router.call({ system: '', user: '' });
  assert.equal(seen.filter(u => u.includes('google')).length, 1, 'cooling AI is not called again');
});

test('router waits for a short limit and stops on a long one', async () => {
  let t = 0, n = 0;
  const opts = { now: () => t, sleep: async ms => { t += ms; } };
  const short = new Router(cfg, { ...opts, fetchFn: async () => ++n <= 2 ? res(429, '', { 'retry-after': '20' }) : res(200, 'ok') });
  assert.equal((await short.call({ system: '', user: '' })).text, 'ok');
  const long = new Router(cfg, { ...opts, fetchFn: async () => res(429, '', { 'retry-after': '7200' }) });
  await assert.rejects(long.call({ system: '', user: '' }), LimitError);
});

test('rejected key is reported, not retried forever', async () => {
  const router = new Router(cfg, { fetchFn: async () => res(401) });
  await assert.rejects(router.call({ system: '', user: '' }), /error 401/);
});

test('default model', () => {
  assert.equal(defaultModel('gemini', ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-pro']), 'gemini-3.8-flash');
});

test('long files are split without losing a line', () => {
  const parts = splitParts(Array.from({ length: 1000 }, (_, i) => `line ${i} ${'x'.repeat(40)}`).join('\n'));
  assert.ok(parts.length > 1);
  assert.equal(parts[0].start, 1);
  assert.equal(parts.at(-1).end, 1000);
  parts.slice(1).forEach((p, i) => assert.equal(p.start, parts[i].end + 1));
});

test('wrong line numbers and invented names are caught', () => {
  const l = verify({ job: 'uses `ghostFunction` and `add`', sections: [{ start: 1, end: 99 }, { start: 50, end: 60 }] }, 'function add(){}\n// b');
  assert.deepEqual(l.sections.map(s => [s.start, s.end]), [[1, 2]]);
  assert.deepEqual(l.unverified, ['ghostFunction']);
  assert.deepEqual(parseJson('<think>{x}</think>```json\n{"a":1}\n```'), { a: 1 });
});

test('a finished lesson is never paid for twice', async () => {
  let calls = 0;
  const router = new Router(cfg, { fetchFn: async () => { calls++; return res(200, '{"job":"j","sections":[{"start":1,"end":1,"title":"t","explain":"e"}]}'); } });
  const m = new Map(), store = { get: async k => m.get(k), set: async (k, v) => m.set(k, v) };
  const file = { path: 'a.js', text: 'let a = 1', uses: [], usedBy: [] };
  await fileLesson(router, store, file, 'r');
  await fileLesson(router, store, file, 'r');
  assert.equal(calls, 1);
});

test('a UI file that calls a server route is connected and comes first', () => {
  const out = analyze([
    { path: 'app/main.py', text: '@app.post("/query")\ndef query():\n    pass' },
    { path: 'ui/app.py', text: 'import requests\nurl = f"{base}/query"\nr = requests.post(url)' },
    { path: 'other.py', text: 'import requests\n# see "/query"\nrequests.get("https://x.com/query-help")' },
  ]);
  const ui = out.find(f => f.path === 'ui/app.py');
  assert.deepEqual(ui.uses, ['app/main.py']);
  assert.deepEqual(ui.calls.map(c => [c.route, c.line]), [['/query', 2]]);
  assert.deepEqual(out.find(f => f.path === 'other.py').uses, []);
  assert.equal(basicJourney({ files: out }).stops[0].file, 'ui/app.py');
  assert.equal(basicJourney({ files: out }).stops[0].mark, 2);
});

test('code lines come from the file, not from the AI', () => {
  const code = 'import x\n\ndef a():\n    y = 1\n    return y\n\ndef b():\n    pass';
  assert.deepEqual(findLines(code, 'a'), { start: 3, end: 5, mark: 0 });
  assert.deepEqual(findLines(code, 'a', 'return y'), { start: 3, end: 5, mark: 5 });
  assert.equal(findLines(code, 'a', 'return made_up').mark, 0);
  assert.equal(findLines(code, 'nothing').start, 1);
});

import { analyze, libraries } from './analyze.js';
import { loadGitHub, loadZip } from './repo.js';
import { PROVIDERS, Router, listModels, defaultModel, LimitError } from './llm.js';
import * as L from './lessons.js';
import { store, local } from './store.js';

const $ = s => document.querySelector(s);
// Builds DOM with textContent only, so repo files and AI answers can never inject HTML.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) k in el ? el[k] = v : el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}
// Turns `code` into <code>.
const rich = text => String(text || '').split(/(`[^`\n]+`)/).map(s => s.startsWith('`') && s.endsWith('`') && s.length > 2 ? h('code', {}, s.slice(1, -1)) : s);
const p = (text, cls) => h('p', { className: cls || '' }, rich(text));

let repo = null, libs = [], city = null, current = null, tab = 'overview', queueOn = false;
let config = local.get('config', {});
const router = new Router(() => config, { onStatus: msg => say(msg) });

function say(msg, bad = false) { const s = $('#status'); s.textContent = msg; s.className = bad ? 'bad' : ''; }
const fail = e => { console.error(e); say(e.message || String(e), true); };
const doneSet = () => new Set(local.get('done:' + repo.name, []));
function setDone(path, on) {
  const s = doneSet(); on ? s.add(path) : s.delete(path);
  local.set('done:' + repo.name, [...s]); progress();
}
function progress() {
  if (!repo) return;
  const s = doneSet(), core = repo.files.filter(f => f.core);
  const n = core.filter(f => s.has(f.path)).length;
  $('#progress').textContent = `Important files understood: ${n}/${core.length}`;
  $('#bar').max = core.length || 1; $('#bar').value = n;
}
async function busy(button, work) {
  button.disabled = true;
  try { await work(); } catch (e) { fail(e); } finally { button.disabled = false; }
}

// ---------- settings ----------
function settings() {
  const box = $('#providers');
  box.replaceChildren(...Object.entries(PROVIDERS).map(([id, pr]) => {
    const c = config[id] || {};
    const key = h('input', { type: 'password', placeholder: pr.noKey ? 'No key needed' : 'Paste API key', value: c.key || '', disabled: !!pr.noKey, autocomplete: 'off' });
    const model = h('select', {}, c.model ? h('option', { value: c.model }, c.model) : h('option', { value: '' }, 'Not connected'));
    const note = h('small', {}, c.model ? 'Connected' : '');
    const save = () => { config[id] = { key: key.value.trim(), model: model.value }; local.set('config', config); router.reset(); };
    model.addEventListener('change', save);
    const connect = h('button', { type: 'button', onclick: e => busy(e.target, async () => {
      note.textContent = 'Checking…';
      try {
        const ids = await listModels(id, key.value.trim());
        if (!ids.length) throw new Error('No usable model found');
        const chosen = ids.includes(config[id]?.model) ? config[id].model : defaultModel(id, ids);
        model.replaceChildren(...ids.map(m => h('option', { value: m, selected: m === chosen }, m)));
        save(); note.textContent = `Connected. ${ids.length} models.`;
      } catch (err) {
        note.textContent = pr.noKey && err instanceof TypeError ? 'Ollama is not reachable. See the README, section "Ollama".' : err.message;
      }
    }) }, 'Connect');
    const forget = h('button', { type: 'button', className: 'ghost', onclick: () => { delete config[id]; local.set('config', config); router.reset(); settings(); } }, 'Remove');
    return h('div', { className: 'provider' },
      h('b', {}, pr.label), h('span', {}, pr.role),
      h('a', { href: pr.keyUrl, target: '_blank', rel: 'noopener' }, pr.noKey ? 'Get Ollama' : 'Get a free key'),
      key, h('div', { className: 'row' }, connect, model, forget), note);
  }));
}

// ---------- loading ----------
async function open_(loader) {
  say('Loading…');
  const got = await loader();
  queueOn = false; current = null;
  repo = { ...got, files: analyze(got.files) };
  libs = libraries(repo.files);
  $('#start').hidden = true; $('#work').hidden = false;
  $('#title').textContent = repo.name;
  say(`${repo.files.length} files loaded.` + (got.left > 0 ? ` ${got.left} more were skipped (size limit).` : '') + (got.failed ? ` ${got.failed} failed to download.` : ''));
  progress(); go('overview');
}

// ---------- views ----------
function go(name) {
  tab = name;
  city?.dispose(); city = null;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  ({ overview, map, files, libs: libraryView }[name])();
}
const view = (...kids) => $('#view').replaceChildren(...kids.flat().filter(Boolean));

function tree() {
  const root = {};
  for (const f of repo.files) {
    let node = root;
    const parts = f.path.split('/');
    parts.slice(0, -1).forEach(d => { node = node[d + '/'] ||= {}; });
    node[parts.at(-1)] = f;
  }
  const draw = node => h('ul', {}, Object.keys(node).sort((a, b) => b.endsWith('/') - a.endsWith('/') || a.localeCompare(b)).map(k =>
    k.endsWith('/') ? h('li', {}, h('details', { open: true }, h('summary', {}, k), draw(node[k])))
      : h('li', {}, h('button', { className: 'link' + (node[k].core ? ' core' : ''), onclick: () => openFile(node[k].path) }, k))));
  return draw(root);
}

async function overview() {
  const out = h('div', {});
  const show = o => out.replaceChildren(
    h('h3', {}, 'What is this project?'), p(o.what), p(o.who ? `For: ${o.who}` : ''),
    h('h3', {}, 'How to run it'), h('ol', {}, o.run.map(x => h('li', {}, rich(x)))),
    h('h3', {}, 'How it works'), h('ol', {}, o.flow.map(x => h('li', {}, rich(x)))),
    h('h3', {}, 'Folders'), h('ul', {}, Object.entries(o.folders).map(([k, v]) => h('li', {}, h('code', {}, k), ' — ', String(v)))),
    h('h3', {}, 'Learning plan'), h('ol', {}, o.plan.map(x => h('li', {}, rich(x)))),
    h('h3', {}, 'Build your own version'), h('ol', {}, (o.rebuild || []).map(x => h('li', {}, rich(x)))),
    h('h3', {}, 'Make it yours'), h('ul', {}, (o.change || []).map(x => h('li', {}, rich(x)))),
    h('small', {}, 'Written by AI from the README and file list. Confirm the run steps with the README.'));
  view(
    h('h2', {}, 'Chapter 1: The project'),
    h('p', {}, `${repo.files.length} files. ${repo.files.filter(f => f.core).length} are marked important (orange). Learn those first.`),
    h('button', { onclick: e => busy(e.target, async () => { say('Writing chapter 1…'); const o = await L.overview(router, store, repo); if (tab === 'overview') { show(o); e.target.hidden = true; } say('Ready.'); }) }, 'Explain this project'),
    out,
    h('h3', {}, 'Structure'), tree());
}

function map() {
  const host = h('div', { id: 'city' });
  view(h('h2', {}, '3D map'),
    h('p', {}, 'Each building is a file. Taller means more lines. Orange: important. Blue: other code. Grey: settings and text. Green: understood. Drag to turn, scroll to zoom, click to open.'),
    h('div', { className: 'row' },
      h('button', { onclick: e => { e.target.textContent = city?.tour() ? 'Stop tour' : 'Start guided tour'; } }, 'Start guided tour')),
    host);
  import('./city.js').then(({ buildCity }) => {
    if (tab !== 'map' || !host.isConnected) return;
    const s = doneSet();
    city = buildCity(host, repo.files, { isDone: x => s.has(x), onOpen: openFile });
    host.dataset.count = city.count;
  }).catch(e => { host.textContent = '3D is not available on this device. Use the Files tab.'; console.error(e); });
}

function openFile(path) { current = path; go('files'); }

function files() {
  const s = doneSet();
  const list = h('ol', { id: 'list' }, repo.files.map(f => h('li', {},
    h('button', { className: 'link' + (f.core ? ' core' : '') + (f.path === current ? ' on' : ''), onclick: () => openFile(f.path) }, (s.has(f.path) ? '✓ ' : '') + f.path))));
  const pane = h('section', { id: 'lesson' });
  view(h('div', { className: 'row' },
    h('button', { onclick: e => writeAll(e.target) }, queueOn ? 'Stop writing' : 'Write all important chapters'),
    h('button', { className: 'ghost', onclick: () => exportBook().catch(fail) }, 'Download my book (.md)')),
    h('div', { className: 'split' }, list, pane));
  lessonPane(pane, repo.files.find(f => f.path === current) || repo.files[0]);
}

async function writeAll(button) {
  if (queueOn) { queueOn = false; button.textContent = 'Write all important chapters'; return say('Stopping after the current file.'); }
  queueOn = true; button.textContent = 'Stop writing';
  const mine = repo, core = mine.files.filter(f => f.core);
  let i = 0, failed = 0;
  for (const f of core) {
    if (!queueOn || repo !== mine) break;
    say(`Writing ${++i}/${core.length}: ${f.path}`);
    try { await L.fileLesson(router, store, f, mine.name); }
    catch (e) {
      if (e instanceof LimitError || !router.ready().length) { queueOn = false; fail(e); if (tab === 'files') go('files'); return; }
      failed++; console.error(e);
    }
  }
  const stopped = !queueOn;
  queueOn = false;
  if (repo === mine) { say(stopped ? 'Stopped. Finished chapters are saved.' : failed ? `Done, but ${failed} files failed. Press again to retry them.` : 'All important chapters are ready.', failed > 0); if (tab === 'files') go('files'); }
}

function codeBlock(file, start, end) {
  const rows = file.text.split('\n').slice(start - 1, end);
  return h('pre', {}, rows.map((r, i) => h('div', {}, h('span', { className: 'ln' }, String(start + i)), r || ' ')));
}

async function lessonPane(pane, file) {
  if (!file) return;
  current = file.path;
  const body = h('div', {});
  const isDone = doneSet().has(file.path);
  const write = h('button', { onclick: e => busy(e.target, async () => {
    const lesson = await L.fileLesson(router, store, file, repo.name, (i, n) => say(`Writing ${file.path}: part ${i} of ${n}…`));
    say('Chapter ready.'); if (body.isConnected) { show(lesson); write.hidden = true; }
  }) }, 'Explain this file');
  const question = h('input', { placeholder: 'Ask about this file. Example: what does line 12 do?' });
  const answer = h('div', { className: 'answer' });
  const askForm = h('form', { onsubmit: e => { e.preventDefault(); if (!question.value.trim()) return; busy(e.submitter, async () => { answer.textContent = 'Thinking…'; try { answer.replaceChildren(p(await L.ask(router, file, question.value.trim()))); } catch (err) { answer.textContent = ''; throw err; } }); } },
    h('div', { className: 'row' }, question, h('button', {}, 'Ask')), answer);

  function show(lesson) {
    const checkOut = h('div', {});
    body.replaceChildren(
      p(lesson.job), lesson.analogy && p(`Think of it like: ${lesson.analogy}`, 'hint'), lesson.why && p(`Why it exists: ${lesson.why}`),
      h('small', {}, `Explains ${lesson.coverage}% of the lines. Written by ${lesson.providers.map(x => PROVIDERS[x]?.label || x).join(', ')}.`),
      lesson.unverified.length ? p(`Check these names yourself, they are not in this file: ${lesson.unverified.join(', ')}`, 'warn') : '',
      h('div', {}, lesson.sections.map(s => h('article', {}, h('h4', {}, `Lines ${s.start}–${s.end}: ${s.title}`), codeBlock(file, s.start, s.end), p(s.explain)))),
      lesson.terms.length ? h('details', {}, h('summary', {}, 'New words'), h('ul', {}, lesson.terms.map(t => h('li', {}, h('b', {}, t.word), ': ', t.meaning)))) : '',
      h('button', { className: 'ghost', onclick: e => busy(e.target, async () => {
        checkOut.textContent = 'Checking…';
        try {
          const r = await L.secondOpinion(router, file, lesson);
          checkOut.replaceChildren(r.problems.length ? h('ul', { className: 'warn' }, r.problems.map(x => h('li', {}, x))) : p(`${PROVIDERS[r.provider].label} found no mistake in the first part. AI can still be wrong.`));
        } catch (err) { checkOut.textContent = ''; throw err; }
      }) }, 'Double-check with another AI'), checkOut,
      h('h3', {}, 'Your turn: change it'),
      p('Make the change in your own copy of the project, run it, then paste your changed code here.'),
      h('div', {}, lesson.missions.map(m => {
        const box = h('textarea', { rows: 4, placeholder: 'Your changed code, or what you did' });
        const result = h('div', {});
        return h('article', {}, h('b', {}, `${m.level}: `), rich(m.task),
          h('details', {}, h('summary', {}, 'Hint'), p(m.hint)), box,
          h('button', { onclick: e => box.value.trim() && busy(e.target, async () => {
            const r = await L.checkMission(router, file, m, box.value);
            result.replaceChildren(p(r.pass ? '✓ Passed' : '✗ Not yet', r.pass ? 'ok' : 'warn'), p(r.good), p(r.fix), p(r.next, 'hint'));
          }) }, 'Check my work'), result);
      })));
  }

  pane.replaceChildren(
    h('h2', {}, file.path),
    h('p', {}, `${file.lines} lines. Uses: `, file.uses.length ? file.uses.map(x => h('button', { className: 'chip', onclick: () => openFile(x) }, x)) : 'nothing in this repo', '. Used by: ', file.usedBy.length ? file.usedBy.map(x => h('button', { className: 'chip', onclick: () => openFile(x) }, x)) : 'none'),
    h('label', {}, h('input', { type: 'checkbox', checked: isDone, onchange: e => {
      setDone(file.path, e.target.checked);
      const item = document.querySelector('#list button.on');
      if (item) item.textContent = (e.target.checked ? '✓ ' : '') + file.path;
    } }), ' I understand this file and can explain it'),
    h('div', {}, write), body,
    h('h3', {}, 'Doubt?'), askForm,
    h('details', { open: false }, h('summary', {}, 'Full code'), codeBlock(file, 1, Math.min(file.lines, 3000))));
  const saved = await store.get(`file:${L.hash(file.path + '\n' + file.text)}`);
  if (saved && body.isConnected) { show(saved); write.hidden = true; }
}

function libraryView() {
  const cells = new Map();
  const rows = libs.map(l => {
    const what = h('td', {}, '—');
    cells.set(l.name, what);
    return h('tr', {}, h('td', {}, h('b', {}, l.name), h('br'), h('small', {}, l.version)), what,
      h('td', {}, l.usedIn.length ? l.usedIn.map(x => h('button', { className: 'chip', onclick: () => openFile(x) }, x)) : h('small', {}, 'No direct import found')));
  });
  view(h('h2', {}, 'Libraries'),
    libs.length ? h('button', { onclick: e => busy(e.target, async () => {
      say('Explaining libraries…');
      const info = await L.explainLibraries(router, store, repo, libs);
      for (const [name, cell] of cells) if (info[name]) cell.replaceChildren(p(info[name].what), p(info[name].here, 'hint'));
      say('Ready.');
    }) }, 'Explain all libraries') : p('No library list (package.json, requirements.txt, pom.xml, go.mod, Cargo.toml, build.gradle) was found.'),
    libs.length ? h('div', { className: 'scroll' }, h('table', {}, h('tr', {}, h('th', {}, 'Library'), h('th', {}, 'What and why'), h('th', {}, 'Used in')), rows)) : null);
}

async function exportBook() {
  const out = [`# ${repo.name}`, ''];
  let n = 0;
  for (const f of repo.files) {
    const l = await store.get(`file:${L.hash(f.path + '\n' + f.text)}`);
    if (!l) continue;
    n++;
    out.push(`## ${f.path}`, '', l.job, '', l.why, '');
    for (const s of l.sections) out.push(`### Lines ${s.start}-${s.end}: ${s.title}`, '', '~~~~', ...f.text.split('\n').slice(s.start - 1, s.end), '~~~~', '', s.explain, '');
  }
  if (!n) return say('Write at least one chapter first.', true);
  const url = URL.createObjectURL(new Blob([out.join('\n')], { type: 'text/markdown' }));
  h('a', { href: url, download: repo.name.replace(/[^\w.-]+/g, '-') + '-book.md' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- start ----------
$('#github').addEventListener('submit', e => { e.preventDefault(); busy(e.submitter, () => open_(() => loadGitHub($('#url').value, { onProgress: (a, b) => say(`Downloading ${a}/${b}`) }))); });
$('#zip').addEventListener('change', e => { const f = e.target.files[0]; if (f) open_(() => loadZip(f, f.name, window.JSZip)).catch(fail); e.target.value = ''; });
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
$('#settingsBtn').addEventListener('click', () => { settings(); $('#settings').showModal(); });
$('#home').addEventListener('click', () => { queueOn = false; city?.dispose(); city = null; $('#work').hidden = true; $('#start').hidden = false; say(''); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
if (!router.ready().length) { settings(); $('#settings').showModal(); }

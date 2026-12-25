import { analyze, libraries, isCode } from './analyze.js';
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

let repo = null, libs = [], city = null, current = null, tab = 'world', queueOn = false;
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
  $('#progress').textContent = `Main files understood: ${n}/${core.length}`;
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
  route = null; routeFor = ''; progress(); go('world');
}

// ---------- views ----------
function go(name) {
  tab = name;
  city?.dispose(); city = null; speechSynthesis?.cancel(); clearTimeout(timer); playing = false;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  ({ overview, world, files, libs: libraryView }[name])();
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

// ---------- the 3D world ----------
let timer = 0, playing = false, stopAt = 0, voice = local.get('voice', true), route = null, routeFor = '';

function speak(text, done) {
  clearTimeout(timer); window.speechSynthesis?.cancel();
  // Without a voice, the next step waits long enough to read the subtitle.
  const wait = () => { timer = setTimeout(done, 2500 + text.length * 55); };
  if (!voice || !window.speechSynthesis) return wait();
  const parts = text.replace(/`/g, '').match(/[^.!?।]+[.!?।]*/g) || [text];
  let heard = false, left = parts.length;
  for (const part of parts) {
    const u = new SpeechSynthesisUtterance(part);
    u.lang = local.get('lang', 'English') === 'Hinglish' ? 'en-IN' : 'en-US'; u.rate = 0.95;
    u.onstart = () => { heard = true; clearTimeout(timer); };
    u.onend = () => { if (--left === 0) done(); };
    speechSynthesis.speak(u);
  }
  // Some computers have no voice installed; do not get stuck there.
  timer = setTimeout(() => { if (!heard) { speechSynthesis.cancel(); done(); } }, 2500 + text.length * 55);
}

function world() {
  const mine = repo;
  if (routeFor !== mine.name + local.get('lang', 'English')) { route = L.basicJourney(mine); routeFor = mine.name + local.get('lang', 'English'); stopAt = 0; }
  const host = h('div', { id: 'world' });
  const sub = h('p', { id: 'sub', 'aria-live': 'polite' }), head = h('b', {}), where = h('small', {}), concept = h('small', {});
  const peek = h('div', { id: 'peek' });
  const question = h('p', { className: 'hint' });
  const playBtn = h('button', { onclick: () => { playing = !playing; playBtn.textContent = playing ? '❚❚ Pause' : '▶ Play'; if (playing) show(stopAt); else { clearTimeout(timer); speechSynthesis?.cancel(); } } }, '▶ Play');
  const show = i => {
    if (!route.stops.length) { sub.textContent = 'No code files were found to travel through.'; return; }
    stopAt = (i + route.stops.length) % route.stops.length;
    const s = route.stops[stopAt], file = mine.files.find(f => f.path === s.file);
    city?.go?.(stopAt);
    question.textContent = route.basic ? route.question + '. Press "Create story" for the real journey of a user action.' : 'Journey: ' + route.question;
    where.textContent = `Stop ${stopAt + 1} of ${route.stops.length} · ${s.file}`;
    head.textContent = s.title; sub.replaceChildren(...rich(s.say)); concept.textContent = s.concept ? 'Study topic: ' + s.concept : '';
    peek.replaceChildren(h('details', {}, h('summary', {}, 'See the code here'), codeBlock(file, s.start, s.end)),
      h('button', { className: 'ghost', onclick: () => openFile(s.file) }, 'Open full chapter'));
    speechSynthesis?.cancel(); clearTimeout(timer);
    if (playing) speak(`${s.title}. ${s.say}`, () => {
      if (stopAt === route.stops.length - 1) { playing = false; playBtn.textContent = '▶ Play again'; stopAt = 0; }
      else show(stopAt + 1);
    });
  };
  const draw = mode => import('./world.js').then(({ buildJourney, buildAll }) => {
    if (tab !== 'world' || !host.isConnected) return;
    city?.dispose();
    const done = doneSet();
    if (mode === 'all') city = buildAll(host, mine.files.filter(f => isCode(f.path)), { isDone: x => done.has(x), onOpen: openFile });
    else city = buildJourney(host, route.stops, { onPick: show });
    host.dataset.count = city.count;
    if (mode !== 'all') show(stopAt);
  }).catch(e => { host.textContent = '3D is not available on this computer. The subtitles below still work.'; console.error(e); show(stopAt); });

  const player = h('div', { className: 'player' },
    where, head, sub, concept,
    h('div', { className: 'row' },
      h('button', { className: 'ghost', onclick: () => show(stopAt - 1) }, '◀ Back'), playBtn,
      h('button', { className: 'ghost', onclick: () => show(stopAt + 1) }, 'Next ▶'),
      h('label', {}, h('input', { type: 'checkbox', checked: voice, onchange: e => { voice = e.target.checked; local.set('voice', voice); if (playing) show(stopAt); else speechSynthesis?.cancel(); } }), ' Voice')),
    peek);
  view(question,
    h('div', { className: 'row' },
      h('button', { onclick: e => busy(e.target, async () => { say('Creating the story…'); const r = await L.journey(router, store, mine); if (repo !== mine) return; route = r; stopAt = 0; say('Story ready. Press Play.'); if (tab === 'world') draw('journey'); }) }, '✨ Create story'),
      h('button', { className: 'ghost', onclick: () => { player.hidden = false; draw('journey'); } }, 'Journey'),
      h('button', { className: 'ghost', onclick: () => { playing = false; playBtn.textContent = '▶ Play'; clearTimeout(timer); speechSynthesis?.cancel(); player.hidden = true; question.textContent = 'Every code file. Folders are islands. Drag to look around, click a file to open its chapter.'; draw('all'); } }, 'Explore all files'),
      h('button', { className: 'ghost', onclick: () => city?.home() }, 'See everything')),
    host, player);
  draw('journey');
}

function openFile(path) { current = path; go('files'); }

// Parts of the book: the main path first, then one part per folder.
function bookParts() {
  const code = repo.files.filter(f => isCode(f.path));
  const parts = [['Start here: the main files', code.filter(f => f.core)]];
  const folders = new Map();
  for (const f of code.filter(f => !f.core)) {
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : 'main folder';
    if (!folders.has(dir)) folders.set(dir, []);
    folders.get(dir).push(f);
  }
  for (const [dir, list] of [...folders].sort((a, b) => a[0].localeCompare(b[0]))) parts.push([dir, list]);
  return parts.filter(x => x[1].length);
}

function files() {
  const s = doneSet();
  const parts = bookParts();
  const other = repo.files.filter(f => !isCode(f.path));
  const chosen = repo.files.find(f => f.path === current) || parts[0]?.[1][0] || repo.files[0];
  const item = f => h('li', {}, h('button', { className: 'link' + (f.path === chosen.path ? ' on' : ''), title: f.path, onclick: () => openFile(f.path) }, (s.has(f.path) ? '✓ ' : '') + f.path.split('/').pop()));
  const list = h('div', { id: 'list' },
    parts.map(([name, group], i) => h('details', { open: i === 0 || group.includes(chosen) }, h('summary', {}, `Part ${i + 1}. ${name} (${group.length})`), h('ul', {}, group.map(item)))),
    other.length ? h('details', { open: other.includes(chosen) }, h('summary', {}, `Data, documents and settings (${other.length})`), h('ul', {}, other.map(item))) : null);
  const pane = h('section', { id: 'lesson' });
  view(h('div', { className: 'row' },
    h('button', { onclick: e => writeAll(e.target) }, queueOn ? 'Stop writing' : 'Write the whole book'),
    h('button', { className: 'ghost', onclick: () => exportBook().catch(fail) }, 'Download my book (.md)')),
    h('div', { className: 'split' }, list, pane));
  lessonPane(pane, chosen);
}

async function writeAll(button) {
  if (queueOn) { queueOn = false; button.textContent = 'Write the whole book'; return say('Stopping after the current file.'); }
  queueOn = true; button.textContent = 'Stop writing';
  const mine = repo, core = bookParts().flatMap(x => x[1]);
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
  if (repo === mine) { say(stopped ? 'Stopped. Finished chapters are saved.' : failed ? `Done, but ${failed} files failed. Press again to retry them.` : 'The whole book is ready.', failed > 0); if (tab === 'files') go('files'); }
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
      lesson.concept?.name ? h('article', {}, h('h4', {}, `First understand: ${lesson.concept.name}`), p(lesson.concept.explain)) : '',
      lesson.predict?.question ? h('article', {}, h('b', {}, 'Guess first (optional)'), p(lesson.predict.question), h('details', {}, h('summary', {}, 'Show answer'), p(lesson.predict.answer))) : '',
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
      p('Optional. Make the change in your own copy of the project, run it, then paste your changed code here.'),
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
  const saved = await store.get(L.lessonKey(file));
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
  const fill = async () => {
    say('Explaining libraries…');
    const info = await L.explainLibraries(router, store, repo, libs);
    for (const [name, cell] of cells) if (info[name]) cell.replaceChildren(p(info[name].what), p(info[name].here, 'hint'));
    say('Ready.');
  };
  if (libs.length && router.ready().length) fill().catch(fail);
  view(h('h2', {}, 'Libraries'),
    libs.length ? h('button', { onclick: e => busy(e.target, fill) }, 'Explain libraries') : p('No library list (package.json, requirements.txt, pom.xml, go.mod, Cargo.toml, build.gradle) was found.'),
    libs.length ? h('div', { className: 'scroll' }, h('table', {}, h('tr', {}, h('th', {}, 'Library'), h('th', {}, 'What and why'), h('th', {}, 'Used in')), rows)) : null);
}

async function exportBook() {
  const out = [`# ${repo.name}`, ''];
  let n = 0;
  for (const f of repo.files) {
    const l = await store.get(L.lessonKey(f));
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
$('#lang').value = local.get('lang', 'English'); L.setLanguage($('#lang').value);
$('#lang').addEventListener('change', e => { local.set('lang', e.target.value); L.setLanguage(e.target.value); if (repo && !$('#work').hidden) go(tab); });
$('#home').addEventListener('click', () => { queueOn = false; playing = false; clearTimeout(timer); speechSynthesis?.cancel(); city?.dispose(); city = null; $('#work').hidden = true; $('#start').hidden = false; say(''); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
if (!router.ready().length) { settings(); $('#settings').showModal(); }

import { analyze, libraries, isCode } from './analyze.js';
import { loadGitHub, loadZip } from './repo.js';
import { PROVIDERS, Router, listModels, defaultModel, LimitError } from './llm.js';
import * as L from './lessons.js';
import { store, local, projects } from './store.js';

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

let repo = null, libs = [], city = null, mapFor = '', step = 'learn', current = '', stopAt = 0, cardAt = 0;
let drawn = 0; // every new panel gets a number, so a late AI answer never lands on the wrong screen
let config = local.get('config', {});
const router = new Router(() => config, { onStatus: msg => say(msg) });

function say(msg, bad = false) { const s = $('#status'); s.textContent = msg; s.className = bad ? 'bad' : ''; }
const fail = e => { console.error(e); say(e.message || String(e), true); };
const doneSet = () => new Set(local.get('done:' + repo.name, []));
const short = path => path.split('/').pop();
const fileAt = path => repo.files.find(f => f.path === path);
const codeFiles = () => repo.files.filter(f => isCode(f.path));
const lang = () => local.get('lang', 'English');
function setDone(path, on) {
  const s = doneSet(); on ? s.add(path) : s.delete(path);
  local.set('done:' + repo.name, [...s]); progress(); city?.repaint();
}
function progress() {
  const s = doneSet(), core = repo.files.filter(f => f.core);
  $('#progress').textContent = `${core.filter(f => s.has(f.path)).length} of ${core.length} main files understood`;
}
async function busy(button, work) {
  button.disabled = true;
  try { await work(); } catch (e) { fail(e); } finally { button.disabled = false; }
}
const needAI = () => h('p', { className: 'hint' }, 'Connect an AI in "AI settings" for a simple explanation. The facts below come straight from the code.');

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
const sameLink = u => u.trim().replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();
async function open_(loader, url = '') {
  say('Loading…');
  const got = await loader();
  repo = { ...got, files: analyze(got.files) };
  libs = libraries(repo.files);
  mapFor = ''; city?.dispose(); city = null;
  $('#start').hidden = true; $('#work').hidden = false; $('#steps').hidden = false;
  $('#title').textContent = repo.name;
  say(`${repo.files.length} files loaded.` + (got.left > 0 ? ` ${got.left} skipped (size limit).` : '') + (got.failed ? ` ${got.failed} failed to download.` : ''));
  const last = local.get('last:' + repo.name, null) || {};
  current = fileAt(last.current) ? last.current : ''; stopAt = last.stopAt || 0; cardAt = last.cardAt || 0;
  $('#refresh').hidden = !url;
  $('#jump').replaceChildren(h('option', { value: '' }, 'Go to a file…'), ...codeFiles().map(f => f.path).sort().map(x => h('option', { value: x }, x)));
  await projects.save(repo, url);
  progress();
  await drawMap();
  go(['learn', 'map', 'flow'].includes(last.step) ? last.step : 'learn');
}
const remember = () => { if (repo) local.set('last:' + repo.name, { step, current, stopAt, cardAt }); };
const download = url => loadGitHub(url, { onProgress: (a, b) => say(`Downloading ${a}/${b}`) });

async function openSaved(meta) {
  const saved = await projects.load(meta.name);
  if (!saved) throw new Error('The saved copy is missing. Open the link again.');
  await open_(async () => ({ name: saved.name, files: saved.files, left: 0, failed: 0 }), saved.url);
}

function home() {
  drawn++; speechSynthesis?.cancel(); city?.dispose(); city = null; mapFor = ''; repo = null;
  $('#work').hidden = true; $('#steps').hidden = true; $('#refresh').hidden = true; $('#start').hidden = false; $('#title').textContent = ''; say('');
  const list = projects.list();
  $('#saved').replaceChildren(...(list.length ? [h('h2', {}, 'Your projects')] : []), ...list.map(m => h('div', { className: 'saved' },
    h('div', {}, h('b', {}, m.name), h('br'), h('small', {}, `${m.count} files · ${local.get('done:' + m.name, []).length} understood`)),
    h('button', { onclick: e => busy(e.target, () => openSaved(m)) }, 'Continue'),
    h('button', { className: 'quiet', onclick: async () => { if (confirm(`Remove ${m.name} from this computer?`)) { await projects.remove(m.name); home(); } } }, 'Remove'))));
}

// ---------- the map (stays on screen for all steps) ----------
async function drawMap() {
  const host = $('#world'), mine = repo;
  try {
    const { buildMap } = await import('./world.js');
    if (repo !== mine) return;
    city = buildMap(host, codeFiles(), { onPick: pickFile, isDone: x => doneSet().has(x) });
    mapFor = mine.name; host.dataset.count = city.count;
  } catch (e) {
    console.error(e);
    host.replaceChildren(h('p', {}, '3D is not available on this computer. Use "Go to a file" above; everything else works.'));
  }
}
function pickFile(path) { current = path; go('map'); }

function go(name) {
  step = name; speechSynthesis?.cancel();
  document.querySelectorAll('#steps button').forEach(b => b.classList.toggle('on', b.dataset.step === name));
  $('#jump').value = name === 'map' ? current : '';
  ({ learn, map: mapStep, flow })[name]();
  remember();
}
const panel = (...kids) => { drawn++; const el = $('#panel'); el.replaceChildren(...kids.flat().filter(Boolean)); el.scrollTop = 0; return drawn; };

// A deck of small cards: one idea at a time.
function deck(cards, at, onMove) {
  const c = cards[at];
  return [
    h('div', { className: 'dots', 'aria-hidden': 'true' }, cards.map((_, i) => h('span', { className: i <= at ? 'on' : '' }))),
    h('div', { className: 'over' }, c.over), h('h2', {}, rich(c.title)), c.body,
    h('div', { className: 'nav' },
      h('button', { className: 'quiet', disabled: at === 0, onclick: () => onMove(at - 1) }, 'Back'),
      at < cards.length - 1 ? h('button', { onclick: () => onMove(at + 1) }, 'Next') : c.last || h('span')),
  ];
}

// ---------- step 1: understand ----------
function readmeStart() {
  const readme = repo.files.find(f => /^readme(\.\w+)?$/i.test(f.path));
  const text = (readme?.text || '').replace(/```[\s\S]*?```/g, '').split(/\n\s*\n/).map(x => x.replace(/[#>*_`]|!?\[([^\]]*)\]\([^)]*\)|<[^>]+>/g, '$1').trim()).filter(x => x.length > 60);
  return text[0]?.slice(0, 400) || 'This project has no README description.';
}
function learnCards(o) {
  const cards = [];
  const add = (over, title, ...body) => cards.push({ over, title, body: h('div', {}, body) });
  if (o) {
    add('The project', 'What does it do?', p(o.what, 'big'));
    add('One real example', 'See it in action', p(o.example, 'big'));
    o.words.forEach((w, i) => add(`Word ${i + 1} of ${o.words.length}`, w.word, p(w.meaning, 'big'), w.likeness && h('div', { className: 'box' }, p(`It is like: ${w.likeness}`))));
    o.parts.forEach((x, i) => { add(`Big part ${i + 1} of ${o.parts.length}`, x.name, p(x.job, 'big'), h('div', { className: 'pills' }, x.files.map(f => h('button', { onclick: () => pickFile(f) }, short(f))))); cards.at(-1).files = x.files; });
    add('All together', 'Start to end', h('ol', {}, o.steps.map(x => h('li', {}, rich(x)))));
  } else {
    add('The project', 'What does it say about itself?', p(readmeStart(), 'big'));
    const folders = new Map();
    for (const f of codeFiles()) { const d = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : 'main folder'; folders.set(d, [...(folders.get(d) || []), f.path]); }
    for (const [dir, list] of folders) { add('Folder', dir, p(`${list.length} code file${list.length > 1 ? 's' : ''}. They are lit up on the map.`, 'big'), h('div', { className: 'pills' }, list.map(f => h('button', { onclick: () => pickFile(f) }, short(f))))); cards.at(-1).files = list; }
  }
  if (libs.length) add('Ready-made code it uses', 'Libraries', h('p', {}, `${libs.length} libraries are listed by this project.`), libraryBox());
  cards.at(-1).last = h('button', { onclick: () => go('map') }, 'Open the map');
  return cards;
}
function libraryBox() {
  const note = h('div', { className: 'box' }, h('p', { className: 'hint' }, 'Press a name to see where it is used.'));
  return h('div', {}, h('div', { className: 'pills' }, libs.map(l => h('button', { onclick: async e => {
    e.target.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.target));
    const head = [h('p', {}, h('b', {}, l.name), ' ', l.version), h('p', { className: 'hint' }, l.usedIn.length ? `Imported in: ${l.usedIn.map(short).join(', ')}` : 'No direct import found in the code.')];
    note.replaceChildren(...head); city?.mark(l.usedIn);
    if (!router.ready().length) return;
    try { const info = await L.explainLibraries(router, store, repo, [l]); if (info[l.name] && e.target.classList.contains('on')) note.replaceChildren(...head, p(info[l.name].what), p(info[l.name].here)); } catch (err) { fail(err); }
  } }, l.name))), note);
}
async function learn() {
  const mine = repo;
  let intro = null;
  const render = () => {
    const cards = learnCards(intro);
    cardAt = Math.min(cardAt, cards.length - 1);
    panel(!intro && !router.ready().length ? needAI() : null, deck(cards, cardAt, i => { cardAt = i; remember(); render(); }));
    cards[cardAt].files ? city?.mark(cards[cardAt].files) : city?.overview();
  };
  if (!router.ready().length) return render();
  const ticket = panel(h('h2', {}, 'Writing the simple introduction…'), p('This happens once per project. It is saved after that.', 'hint'));
  city?.overview();
  try { intro = await L.intro(router, store, mine); say('Ready.'); }
  catch (e) { fail(e); }
  if (ticket === drawn) render();
}

// ---------- step 2: the map ----------
function mapStep() {
  if (!current || !fileAt(current)) {
    city?.overview();
    const first = repo.files.find(f => f.core);
    return void panel(h('div', { className: 'over' }, 'The map'), h('h2', {}, 'Every building is a file'),
      p('Each island is a folder. A taller building has more lines.', 'big'), p('Click any building to see its job.', 'big'),
      first && h('div', { className: 'nav' }, h('span'), h('button', { onclick: () => pickFile(first.path) }, `Start with ${short(first.path)}`)));
  }
  fileCard(fileAt(current));
}

const ASK = [['job', 'What it does'], ['when', 'When it runs'], ['without', 'If deleted'], ['add', 'What you can add']];
function facts(file, key) {
  const names = list => list.map(short).join(', ');
  if (key === 'job') return `${file.lines} lines.` + (file.symbols.length ? ` Defines: ${file.symbols.slice(0, 8).join(', ')}.` : '');
  if (key === 'when') return file.entry ? 'This looks like a starting file: you run it directly.' : file.usedBy.length ? `When ${names(file.usedBy)} needs it.` : 'No other file imports it.';
  if (key === 'without') return file.usedBy.length ? `These files use it and would break: ${names(file.usedBy)}.` : 'No other file in this project imports it.';
  return 'Connect an AI to get an idea for this file.';
}

function fileCard(file) {
  city?.select(file.path);
  let info = null, open = 'job';
  const answer = h('div', { className: 'box' });
  const pills = h('div', { className: 'pills' });
  const show = () => {
    pills.replaceChildren(...ASK.map(([k, label]) => h('button', { className: k === open ? 'on' : '', 'aria-pressed': String(k === open), onclick: () => { open = k; show(); } }, label)));
    // "If deleted" always shows the real users of the file next to what the AI says.
    answer.replaceChildren(p(info?.[open] || facts(file, open), 'big'), info && open === 'without' ? p(facts(file, open), 'hint') : '');
  };
  const links = (title, list) => list.length ? h('div', {}, h('small', {}, title), h('div', { className: 'pills' }, list.map(x => h('button', { onclick: () => pickFile(x) }, short(x))))) : null;
  const ticket = panel(
    h('div', { className: 'over' }, file.path), h('h2', {}, short(file.path)), router.ready().length ? null : needAI(),
    pills, answer,
    links('It uses', file.uses), links('Used by', file.usedBy),
    (file.calls || []).map(c => p(`Talks to ${short(c.to)} over HTTP (${c.route}, line ${c.line}).`, 'hint')),
    h('label', {}, h('input', { type: 'checkbox', checked: doneSet().has(file.path), onchange: e => setDone(file.path, e.target.checked) }), ' I can explain this file in my own words'),
    h('div', { className: 'nav' }, h('button', { className: 'quiet', onclick: () => { current = ''; go('map'); } }, 'Back to map'), h('button', { onclick: () => codeWalk(file) }, 'Read the code')),
    askBox(file));
  show();
  if (!router.ready().length) return;
  answer.replaceChildren(p('Writing…', 'hint'));
  L.mapCard(router, store, file, repo.name).then(x => { info = x; }).catch(fail).finally(() => { if (ticket === drawn) show(); });
}

function askBox(file) {
  const q = h('input', { placeholder: 'Ask a doubt about this file', 'aria-label': 'Your question' });
  const out = h('div', {});
  return h('form', { onsubmit: e => { e.preventDefault(); if (!q.value.trim()) return; busy(e.submitter, async () => { out.replaceChildren(p('Thinking…', 'hint')); try { out.replaceChildren(h('div', { className: 'box' }, p(await L.ask(router, file, q.value.trim())))); } catch (err) { out.replaceChildren(); throw err; } }); } },
    h('div', { className: 'row', style: 'margin-top:1.2rem' }, q, h('button', {}, 'Ask')), out);
}

function codeBlock(file, start, end, mark = 0) {
  const rows = file.text.split('\n').slice(start - 1, end);
  // Shared left indentation is cut so deep code fits in the panel.
  const cut = Math.min(...rows.filter(r => r.trim()).map(r => r.match(/^\s*/)[0].length), 80);
  return h('pre', { tabIndex: 0 }, rows.map((r, i) => h('div', { className: start + i === mark ? 'mark' : '' }, h('span', { className: 'ln' }, String(start + i)), r.slice(cut) || ' ')));
}

// The code of one file, one small piece at a time.
function codeWalk(file) {
  city?.select(file.path);
  const back = () => h('button', { className: 'quiet', onclick: () => go('map') }, 'Back to the file');
  const size = 25, total = file.text.split('\n').length;
  const plain = Array.from({ length: Math.ceil(total / size) }, (_, i) => ({ start: i * size + 1, end: Math.min(total, (i + 1) * size), title: '', explain: '' }));
  let lesson = null, at = 0, mine = 0;
  const render = () => {
    const pieces = lesson?.sections || plain;
    const s = pieces[at];
    const cards = pieces.map(x => ({ over: `${short(file.path)} · lines ${x.start}–${x.end}`, title: x.title || 'The real code', body: null }));
    cards[at].body = h('div', {}, codeBlock(file, s.start, s.end),
      s.explain ? h('p', {}, h('b', {}, 'Guess first: what do these lines do?')) : null,
      s.explain ? h('details', {}, h('summary', {}, 'Show the explanation'), p(s.explain, 'big')) : null,
      lesson?.unverified.length ? p(`Check these names yourself, they are not in this file: ${lesson.unverified.join(', ')}`, 'warn') : null);
    cards[at].last = back();
    mine = panel(lesson || !router.ready().length ? null : p('Writing the explanation. You can read the code meanwhile.', 'hint'),
      deck(cards, at, i => { at = i; render(); }), askBox(file), h('div', { className: 'nav' }, back()));
  };
  render();
  if (!router.ready().length) return;
  L.fileLesson(router, store, file, repo.name, (i, n) => say(`Writing ${short(file.path)}: part ${i} of ${n}…`))
    .then(x => { say('Ready.'); if (mine === drawn) { lesson = x; at = 0; render(); } })
    .catch(fail);
}

// ---------- step 3: follow one action ----------
const storyKey = () => `story2:${lang()}:${repo.name}`;
function flow() {
  const mine = repo;
  const route = local.get(storyKey(), null) || L.basicJourney(mine);
  const stops = route.stops.filter(s => fileAt(s.file));
  if (!stops.length) return void panel(h('h2', {}, 'No code files to follow.'));
  stopAt = Math.min(stopAt, stops.length - 1);
  const s = stops[stopAt], file = fileAt(s.file), next = stops[stopAt + 1];
  stopAt ? city?.travel(stops[stopAt - 1].file, s.file) : city?.select(s.file);
  const move = i => { stopAt = i; speechSynthesis?.cancel(); go('flow'); };

  const make = h('div', { className: 'box' },
    p(route.basic ? 'This tour follows how files are connected. It is not yet the true order of one user action.' : `The action: ${route.question}`),
    router.ready().length ? h('button', { className: route.basic ? '' : 'quiet', onclick: e => busy(e.target, async () => {
      say('Writing the story…');
      const r = await L.journey(router, store, mine);
      if (repo !== mine) return;
      local.set(storyKey(), r); say('Story ready.'); stopAt = 0; if (step === 'flow') go('flow');
    }) }, route.basic ? 'Follow a real user action' : 'Write again') : needAI());

  const after = h('div', {});
  let guess = null;
  if (next && next.file !== s.file) {
    const others = codeFiles().map(f => f.path).filter(x => x !== next.file && x !== s.file)
      .sort((a, b) => L.hash(a + stopAt).localeCompare(L.hash(b + stopAt))).slice(0, 2);
    const options = [next.file, ...others].sort((a, b) => L.hash(b + s.file).localeCompare(L.hash(a + s.file)));
    const buttons = options.map(x => h('button', { onclick: e => {
      buttons.forEach(b => { b.disabled = true; });
      buttons[options.indexOf(next.file)].className = 'right';
      if (x !== next.file) e.target.className = 'wrong';
      after.replaceChildren(p(x === next.file ? 'Correct.' : `Not this one. The next stop is ${short(next.file)}.`, x === next.file ? 'ok' : 'warn'),
        h('button', { onclick: () => move(stopAt + 1) }, 'Follow it'));
    } }, x));
    guess = h('div', {}, h('p', {}, h('b', {}, 'Your guess: which file comes next?')), h('div', { className: 'choices' }, buttons), after);
  }

  panel(
    h('div', { className: 'dots', 'aria-hidden': 'true' }, stops.map((_, i) => h('span', { className: i <= stopAt ? 'on' : '' }))),
    stopAt === 0 ? make : null,
    h('div', { className: 'over' }, `Stop ${stopAt + 1} of ${stops.length} · ${s.file} · lines ${s.start}–${s.end}`),
    h('h2', {}, s.title), p(s.say, 'big'), s.concept ? p(`Study topic: ${s.concept}`, 'hint') : null,
    codeBlock(file, s.start, s.end, s.mark),
    window.speechSynthesis ? h('button', { className: 'quiet', onclick: () => { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(s.say.replace(/`/g, '')); u.lang = lang() === 'Hinglish' ? 'en-IN' : 'en-US'; speechSynthesis.speak(u); } }, 'Read aloud') : null,
    guess,
    !next ? h('p', { className: 'big' }, 'End of the path. Now say the whole route aloud without looking.') : null,
    h('div', { className: 'nav' },
      h('button', { className: 'quiet', disabled: stopAt === 0, onclick: () => move(stopAt - 1) }, 'Back'),
      next ? h('button', { className: 'quiet', onclick: () => move(stopAt + 1) }, guess ? 'Skip guess' : 'Next') : h('button', { onclick: () => move(0) }, 'Start again')));
}

// ---------- start ----------
$('#github').addEventListener('submit', e => { e.preventDefault(); const url = $('#url').value, saved = projects.list().find(m => m.url && sameLink(m.url) === sameLink(url)); busy(e.submitter, () => saved ? openSaved(saved) : open_(() => download(url), url)); });
$('#refresh').addEventListener('click', e => { const url = projects.list().find(m => m.name === repo?.name)?.url; if (url) busy(e.target, () => open_(() => download(url), url)); });
$('#zip').addEventListener('change', e => { const f = e.target.files[0]; if (f) open_(() => loadZip(f, f.name, window.JSZip)).catch(fail); e.target.value = ''; });
document.querySelectorAll('#steps button').forEach(b => b.addEventListener('click', () => go(b.dataset.step)));
$('#jump').addEventListener('change', e => { if (e.target.value) pickFile(e.target.value); });
$('#whole').addEventListener('click', () => city?.overview());
$('#settingsBtn').addEventListener('click', () => { settings(); $('#settings').showModal(); });
$('#settings').addEventListener('close', () => { if (repo) go(step); });
$('#lang').value = lang(); L.setLanguage($('#lang').value);
$('#lang').addEventListener('change', e => { local.set('lang', e.target.value); L.setLanguage(e.target.value); if (repo) go(step); });
$('#home').addEventListener('click', home);
home();
if (location.protocol.startsWith('http') && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
if (!router.ready().length) { settings(); $('#settings').showModal(); }

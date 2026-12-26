// Pure code analysis: no AI, no DOM. Everything here is covered by tests/test.mjs.
const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|out|vendor|venv|\.venv|__pycache__|\.next|target|coverage|\.idea|\.vscode)(\/|$)/;
const SKIP_FILE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|composer\.lock|\.min\.(js|css)|\.map)$/i;
const BINARY = /\.(png|jpe?g|gif|webp|ico|bmp|svg|mp[34]|wav|ogg|mov|avi|zip|gz|tar|7z|rar|pdf|docx?|xlsx?|pptx?|exe|dll|so|dylib|bin|class|jar|o|a|woff2?|ttf|eot|otf|pyc|db|sqlite|onnx|pt|h5|pkl|npy)$/i;
const SECRET = /(^|\/)(\.env(\.(?!example|sample|template)[\w-]+)?|id_rsa|id_ed25519|.*\.(pem|key|p12|pfx)|credentials\.json|serviceAccount.*\.json)$/i;

export const MAX_FILE_BYTES = 200_000;

// Secret files are never read, so they can never be sent to an AI provider.
export const wanted = (path, size = 0) =>
  !SKIP_DIR.test(path) && !SKIP_FILE.test(path) && !BINARY.test(path) && !SECRET.test(path) && size <= MAX_FILE_BYTES;

const LANG = { js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', vue: 'js', svelte: 'js', py: 'py', java: 'java', kt: 'java', c: 'c', h: 'c', cpp: 'c', cc: 'c', hpp: 'c', go: 'go', rs: 'rs', rb: 'rb', php: 'php', cs: 'cs', dart: 'dart', swift: 'swift', html: 'html', css: 'css', scss: 'css', json: 'data', yml: 'data', yaml: 'data', toml: 'data', xml: 'data', md: 'doc', txt: 'doc' };
export const langOf = p => LANG[p.split('.').pop().toLowerCase()] || 'other';

export function rawImports(path, text) {
  const out = [];
  const all = (re) => { for (const m of text.matchAll(re)) out.push(m.slice(1).find(Boolean)); };
  const lang = langOf(path);
  if (lang === 'js') {
    all(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g);
    // Electron opens its first page with loadURL or loadFile, not with an import.
    for (const m of text.matchAll(/\bload(?:File\(\s*['"]|URL\(\s*['"]app:\/\/[^/'"]+\/)([^'"\n]+\.html)['"]/g)) out.push('./' + m[1]);
  }
  else if (lang === 'py') {
    for (const m of text.matchAll(/^[ \t]*from[ \t]+([.\w]+)[ \t]+import[ \t]+\(?([\w \t,]+)/gm)) {
      out.push(m[1]);
      for (const n of m[2].split(',')) { const name = n.trim().split(/\s+/)[0]; if (name) out.push(m[1].replace(/\.?$/, '.') + name); }
    }
    for (const m of text.matchAll(/^[ \t]*import[ \t]+([\w.]+(?:[ \t]*,[ \t]*[\w.]+)*)/gm)) out.push(...m[1].split(',').map(s => s.trim()));
  } else if (lang === 'java') all(/^\s*import\s+(?:static\s+)?([\w.]+)/gm);
  else if (lang === 'c') all(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm);
  else if (lang === 'html') all(/(?:src|href)\s*=\s*["']([^"'#?]+\.(?:js|css|mjs))["']/g);
  else if (lang === 'go') all(/^\s*(?:import\s+)?(?:\w+\s+)?"([\w./-]+)"/gm);
  else if (lang === 'dart') all(/^\s*import\s+['"]([^'"]+)['"]/gm);
  return [...new Set(out)];
}

const normalize = p => {
  const s = [];
  for (const part of p.split('/')) { if (part === '..') s.pop(); else if (part && part !== '.') s.push(part); }
  return s.join('/');
};
const dirOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';

export function resolveImport(from, spec, paths) {
  const lang = langOf(from);
  const first = list => list.map(normalize).find(c => c !== from && paths.has(c));
  const bySuffix = suf => [...paths].find(p => p !== from && (p === suf || p.endsWith('/' + suf)));
  if (lang === 'js' || lang === 'html' || lang === 'dart') {
    let base;
    if (spec.startsWith('.')) base = `${dirOf(from)}/${spec}`;
    else if (spec.startsWith('@/')) base = `src/${spec.slice(2)}`;
    else if (spec.startsWith('/')) base = spec.slice(1);
    else if (lang === 'html') base = `${dirOf(from)}/${spec}`;
    else return null;
    const ext = ['', '.js', '.ts', '.jsx', '.tsx', '.mjs', '.vue', '.svelte', '/index.js', '/index.ts', '/index.jsx', '/index.tsx'];
    return first(ext.map(e => base + e)) || null;
  }
  if (lang === 'py') {
    const dots = spec.match(/^\.*/)[0].length;
    const rest = spec.slice(dots).replace(/\./g, '/');
    if (dots) {
      let d = dirOf(from);
      for (let i = 1; i < dots; i++) d = dirOf(d);
      const base = rest ? `${d}/${rest}` : d;
      return first([`${base}.py`, `${base}/__init__.py`]) || null;
    }
    return first([`${dirOf(from)}/${rest}.py`]) || bySuffix(`${rest}.py`) || bySuffix(`${rest}/__init__.py`) || null;
  }
  if (lang === 'java') { const f = spec.replace(/\./g, '/'); return bySuffix(`${f}.java`) || bySuffix(`${f}.kt`) || null; }
  if (lang === 'c') return first([`${dirOf(from)}/${spec}`]) || bySuffix(spec) || null;
  return null;
}

export function symbols(path, text) {
  const re = {
    js: /(?:\bfunction\s*\*?\s+|\bclass\s+|\b(?:const|let|var)\s+(?=[\w$]+\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|[\w$]+\s*=>)))([\w$]+)/g,
    py: /^\s*(?:async\s+)?(?:def|class)\s+(\w+)/gm,
    java: /\b(?:class|interface|enum|record|fun)\s+(\w+)/g,
    go: /^func\s+(?:\([^)]*\)\s*)?(\w+)/gm,
    rs: /\b(?:fn|struct|enum|trait)\s+(\w+)/g,
    c: /^(?:[\w:*&<>]+\s+)+\**([\w:]+)\s*\([^;]*\)\s*\{/gm,
  }[langOf(path)];
  return re ? [...new Set([...text.matchAll(re)].map(m => m[1]))].slice(0, 40) : [];
}

const ENTRY = /(^|\/)(main|index|app|server|manage|__main__|cli|run)\.(py|js|jsx|ts|tsx|go|rs|java|c|cpp|dart|html)$|(^|\/)\w*(Application|Main)\.(java|kt)$/i;
const TEST = /(^|\/)(tests?|__tests__|spec|examples?|docs?|evals?|notebooks?|scripts?|benchmarks?|tools?)(\/)|\.(test|spec)\.|\.ipynb$/i;
export const isCode = p => !['data', 'doc', 'other'].includes(langOf(p)) && !/(^|\/)(data|processed_data|datasets?|samples?|fixtures)\//i.test(p);

export function pageRank(nodes, edges, rounds = 30) {
  const n = nodes.length || 1;
  let rank = Object.fromEntries(nodes.map(x => [x, 1 / n]));
  for (let r = 0; r < rounds; r++) {
    const next = Object.fromEntries(nodes.map(x => [x, 0.15 / n]));
    let loose = 0;
    for (const x of nodes) {
      const to = edges[x] || [];
      if (!to.length) loose += rank[x];
      for (const t of to) next[t] += 0.85 * rank[x] / to.length;
    }
    for (const x of nodes) next[x] += 0.85 * loose / n;
    rank = next;
  }
  return rank;
}

// A UI file and a server file often talk over HTTP, not through imports.
export function routes(path, text) {
  const re = langOf(path) === 'py' ? /^[ \t]*@\w+\.(?:get|post|put|delete|patch|route)\(\s*["'](\/[^"']+)["']/gm
    : langOf(path) === 'js' ? /\b(?:app|router)\.(?:get|post|put|delete|patch)\(\s*["'`](\/[^"'`]+)["'`]/g : null;
  return re ? [...new Set([...text.matchAll(re)].map(m => m[1]))].filter(r => r.length > 1) : [];
}

export function httpLinks(files) {
  const servers = files.map(f => ({ path: f.path, routes: routes(f.path, f.text) })).filter(s => s.routes.length);
  const links = [];
  for (const f of files) {
    if (!isCode(f.path) || !/\b(requests|httpx|axios)\.\w+\(|\bfetch\(|\baxios\(/.test(f.text)) continue;
    const lines = f.text.split('\n');
    for (const s of servers) {
      if (s.path === f.path) continue;
      for (const route of s.routes) {
        // The path must be a whole string ending: "/query", f"{base}/query" or "http://host/query".
        const esc = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(?:["'\`]|\\}|:\\d+)${esc}(?:["'\`?])`);
        const at = lines.findIndex(l => re.test(l) && !/^\s*(#|\/\/|@)/.test(l));
        if (at >= 0) { links.push({ from: f.path, to: s.path, route, line: at + 1 }); break; }
      }
    }
  }
  return links;
}

// files: [{path, text}] -> enriched list in reading order (core files first, starting at entry points).
export function analyze(files) {
  const paths = new Set(files.map(f => f.path));
  const edges = {};
  for (const f of files) edges[f.path] = [...new Set(rawImports(f.path, f.text).map(s => resolveImport(f.path, s, paths)).filter(Boolean))];
  const links = httpLinks(files);
  for (const l of links) if (!edges[l.from].includes(l.to)) edges[l.from].push(l.to);
  const usedBy = {};
  for (const [from, tos] of Object.entries(edges)) for (const t of tos) (usedBy[t] ||= []).push(from);
  const rank = pageRank([...paths], edges);
  const out = files.map(f => {
    const lines = f.text.split('\n').length;
    const entry = ENTRY.test(f.path) && !TEST.test(f.path);
    let score = 0;
    if (isCode(f.path)) {
      score = rank[f.path] * files.length + (entry ? 3 : 0) + Math.min(lines, 400) / 200 + (usedBy[f.path]?.length || 0) * 0.5 + (edges[f.path].length) * 0.2;
      if (/(^|\/)main\.\w+$/i.test(f.path) && entry) score += 3;
      if (/__init__\.py$/.test(f.path) && lines < 15) score *= 0.2;
      if (TEST.test(f.path)) score *= 0.2;
      if (langOf(f.path) === 'css') score *= 0.4;
    }
    return { ...f, lang: langOf(f.path), lines, entry, score, symbols: symbols(f.path, f.text), uses: edges[f.path], usedBy: usedBy[f.path] || [], calls: links.filter(l => l.from === f.path) };
  });
  const code = out.filter(f => isCode(f.path)).sort((a, b) => b.score - a.score);
  const coreCount = Math.min(code.length, Math.max(5, Math.min(40, Math.ceil(code.length * 0.45))));
  const core = new Set(code.slice(0, coreCount).map(f => f.path));
  for (const f of out) f.core = core.has(f.path);

  const byPath = new Map(out.map(f => [f.path, f]));
  const order = [], seen = new Set();
  const queue = out.filter(f => f.core && f.entry).sort((a, b) => (a.usedBy.length > 0) - (b.usedBy.length > 0) || b.calls.length - a.calls.length || a.path.split('/').length - b.path.split('/').length || b.score - a.score).map(f => f.path);
  const walk = () => {
    while (queue.length) {
      const p = queue.shift();
      if (seen.has(p)) continue;
      seen.add(p); order.push(byPath.get(p));
      queue.push(...byPath.get(p).uses.filter(u => byPath.get(u).core));
    }
  };
  walk();
  for (const f of code.filter(f => f.core)) { queue.push(f.path); walk(); }
  const rest = out.filter(f => !seen.has(f.path)).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return [...order, ...rest];
}

export function libraries(files) {
  const libs = new Map();
  const add = (name, version, source) => { if (name && !libs.has(name)) libs.set(name, { name, version: version || '', source, usedIn: [] }); };
  for (const f of files) {
    const base = f.path.split('/').pop();
    try {
      if (base === 'package.json') {
        const j = JSON.parse(f.text);
        for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) for (const [n, v] of Object.entries(j[k] || {})) add(n, String(v), f.path);
      } else if (/^requirements[\w-]*\.txt$/.test(base)) {
        for (const l of f.text.split('\n')) { const m = l.trim().match(/^([A-Za-z0-9_.-]+)\s*(?:\[[^\]]*\])?\s*([<>=!~].*)?$/); if (m) add(m[1], m[2], f.path); }
      } else if (base === 'pyproject.toml') {
        for (const block of f.text.matchAll(/^dependencies\s*=\s*\[([\s\S]*?)\]\s*$/gm)) for (const m of block[1].matchAll(/["']([A-Za-z0-9_.-]+)\s*(?:\[[^\]]*\])?([^"']*)["']/g)) add(m[1], m[2], f.path);
      } else if (base === 'pom.xml') {
        for (const m of f.text.matchAll(/<dependency>[\s\S]*?<artifactId>([^<]+)<\/artifactId>(?:\s*<version>([^<]+)<\/version>)?/g)) add(m[1], m[2], f.path);
      } else if (base === 'go.mod') {
        for (const m of f.text.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[a-z]+\/[\w./-]+)\s+(v[\w.+-]+)/gm)) add(m[1], m[2], f.path);
      } else if (base === 'Cargo.toml') {
        const sec = f.text.split(/^\[/m).filter(s => /^(dev-)?dependencies\]/.test(s));
        for (const s of sec) for (const m of s.matchAll(/^([\w-]+)\s*=\s*(.+)$/gm)) add(m[1], m[2], f.path);
      } else if (/^build\.gradle(\.kts)?$/.test(base)) {
        for (const m of f.text.matchAll(/(?:implementation|api|testImplementation)\s*\(?\s*["']([\w.-]+):([\w.-]+)(?::([\w.-]+))?["']/g)) add(m[2], m[3], f.path);
      }
    } catch { /* a broken manifest is skipped, never fatal */ }
  }
  const alias = { 'opencv-python': 'cv2', 'scikit-learn': 'sklearn', pillow: 'PIL', 'beautifulsoup4': 'bs4', pyyaml: 'yaml', 'python-dotenv': 'dotenv' };
  for (const f of files) {
    if (!isCode(f.path)) continue;
    const specs = rawImports(f.path, f.text);
    for (const lib of libs.values()) {
      const n = (alias[lib.name.toLowerCase()] || lib.name).toLowerCase();
      const py = n.replace(/-/g, '_');
      const dotted = n.replace(/-/g, '.');
      if (dotted !== n && specs.some(s => s.toLowerCase() === dotted || s.toLowerCase().startsWith(dotted + '.'))) lib.usedIn.push(f.path);
      else
      if (specs.some(s => { const x = s.toLowerCase(); return x === n || x.startsWith(n + '/') || x === py || x.startsWith(py + '.'); })) lib.usedIn.push(f.path);
    }
  }
  return [...libs.values()];
}

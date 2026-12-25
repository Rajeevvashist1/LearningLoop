import { wanted } from './analyze.js';

export const MAX_FILES = 600;
const MAX_TOTAL = 8_000_000;

export function parseGitHubUrl(input) {
  const m = String(input).trim().match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^?#]+?))?\/?(?:[?#].*)?$/i);
  return m ? { owner: m[1], repo: m[2], branch: m[3] || null } : null;
}

const looksBinary = t => t.slice(0, 2000).includes('\u0000');
const depth = p => p.split('/').length;
// Shallow files first, so a very big repo keeps its most important part.
const pick = list => list.sort((a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path)).slice(0, MAX_FILES);

export async function loadGitHub(url, { fetchFn = fetch, onProgress = () => {} } = {}) {
  const ref = parseGitHubUrl(url);
  if (!ref) throw new Error('That is not a GitHub repository link. Example: https://github.com/owner/name');
  const api = async path => {
    const r = await fetchFn(`https://api.github.com/repos/${ref.owner}/${ref.repo}${path}`);
    if (r.status === 404) throw new Error('Repository or branch not found. Private repo? Download it as ZIP and upload the ZIP.');
    if (r.status === 403 || r.status === 429) throw new Error('GitHub limit reached (60 requests an hour without login). Wait, or upload a ZIP.');
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    return r.json();
  };
  let branch = ref.branch || (await api('')).default_branch;
  const getTree = () => api(`/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  // A link like /tree/main/src is a folder link: fall back to the branch name alone.
  const tree = await getTree().catch(e => { if (!branch.includes('/')) throw e; branch = branch.split('/')[0]; return getTree(); });
  const all = tree.tree.filter(e => e.type === 'blob' && wanted(e.path, e.size));
  const list = pick([...all]);
  const files = [];
  let next = 0, done = 0, total = 0, failed = 0;
  const worker = async () => {
    while (next < list.length) {
      const e = list[next++];
      if (total < MAX_TOTAL) {
        try {
          const r = await fetchFn(`https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${encodeURIComponent(branch)}/${e.path.split('/').map(encodeURIComponent).join('/')}`);
          if (!r.ok) throw new Error();
          const text = await r.text();
          if (!looksBinary(text)) { files.push({ path: e.path, text }); total += text.length; }
        } catch { failed++; }
      }
      onProgress(++done, list.length);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  if (!files.length) throw new Error('No readable code files found in this repository.');
  return { name: `${ref.owner}/${ref.repo}`, files, left: all.length - files.length + (tree.truncated ? 1 : 0), failed };
}

export async function loadZip(data, name, JSZip) {
  const zip = await JSZip.loadAsync(data);
  let entries = Object.values(zip.files).filter(e => !e.dir && !e.name.startsWith('__MACOSX/'));
  const root = entries[0]?.name.split('/')[0] + '/';
  const strip = entries.every(e => e.name.startsWith(root)) ? root.length : 0;
  const all = entries.map(e => ({ path: e.name.slice(strip), entry: e })).filter(e => wanted(e.path, e.entry._data?.uncompressedSize || 0));
  const files = [];
  let total = 0;
  for (const e of pick([...all])) {
    if (total >= MAX_TOTAL) break;
    const text = await e.entry.async('string');
    if (!looksBinary(text)) { files.push({ path: e.path, text }); total += text.length; }
  }
  if (!files.length) throw new Error('No readable code files found in this ZIP.');
  return { name: name.replace(/\.zip$/i, ''), files, left: all.length - files.length, failed: 0 };
}

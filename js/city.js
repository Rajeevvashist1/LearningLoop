// The repo as a 3D city: a folder is a block of land, a file is a building.
import * as THREE from '../lib/three.module.js';
import { OrbitControls } from '../lib/OrbitControls.js';

const COLORS = { core: 0xffb020, other: 0x5b8cff, data: 0x8a93a6, done: 0x2fbf71 };

export function buildCity(host, files, { isDone, onOpen }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.replaceChildren(renderer.domElement);
  const tip = document.createElement('div');
  tip.className = 'tip'; tip.hidden = true; host.append(tip);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e1220);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI / 2.1;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x223, 2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(30, 60, 20); scene.add(sun);

  const groups = new Map();
  for (const f of files) {
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '(main folder)';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(f);
  }
  const blocks = [...groups].sort((a, b) => b[1].length - a[1].length);
  const rowWidth = Math.max(24, Math.sqrt(files.length) * 5);
  const buildings = [];
  const textures = [];
  let x = 0, z = 0, rowDepth = 0, maxX = 0;
  for (const [dir, list] of blocks) {
    const cols = Math.ceil(Math.sqrt(list.length));
    const w = cols * 2 + 1, d = Math.ceil(list.length / cols) * 2 + 1;
    if (x && x + w > rowWidth) { x = 0; z += rowDepth + 3; rowDepth = 0; }
    const land = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, d), new THREE.MeshStandardMaterial({ color: 0x1c2338 }));
    land.position.set(x + w / 2, -0.2, z + d / 2); scene.add(land);

    const c = document.createElement('canvas'); c.width = 512; c.height = 64;
    const g = c.getContext('2d'); g.fillStyle = '#cdd6f4'; g.font = '32px system-ui'; g.textAlign = 'center';
    g.fillText(dir.length > 28 ? '…' + dir.slice(-27) : dir, 256, 42);
    const tex = new THREE.CanvasTexture(c); textures.push(tex);
    const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    sign.scale.set(8, 1, 1); sign.position.set(x + w / 2, 0.6, z + d + 0.6); scene.add(sign);

    list.forEach((f, i) => {
      const h = Math.max(0.6, Math.log2(f.lines + 1) * 0.8);
      const color = isDone(f.path) ? COLORS.done : f.core ? COLORS.core : f.score ? COLORS.other : COLORS.data;
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.3, h, 1.3), new THREE.MeshStandardMaterial({ color }));
      b.position.set(x + 1.5 + (i % cols) * 2, 0, z + 1.5 + Math.floor(i / cols) * 2);
      b.userData = { file: f, h, delay: buildings.length * 8 };
      b.scale.y = 0.001;
      scene.add(b); buildings.push(b);
    });
    x += w + 3; rowDepth = Math.max(rowDepth, d); maxX = Math.max(maxX, x);
  }
  const center = new THREE.Vector3(maxX / 2, 0, (z + rowDepth) / 2);
  const span = Math.max(maxX, z + rowDepth, 12);
  const home = () => { controls.target.copy(center); camera.position.set(center.x, span * 0.6, center.z + span * 0.75); };
  home();

  // Arrows showing what the selected file uses (yellow) and who uses it (green).
  const lines = new THREE.Group(); scene.add(lines);
  const byPath = new Map(buildings.map(b => [b.userData.file.path, b]));
  const connect = b => {
    for (const l of lines.children) { l.geometry.dispose(); l.material.dispose(); }
    lines.clear();
    if (!b) return;
    const top = m => new THREE.Vector3(m.position.x, m.userData.h, m.position.z);
    const draw = (other, color) => {
      const a = top(b), z2 = top(byPath.get(other));
      const mid = a.clone().lerp(z2, 0.5); mid.y += 6;
      const pts = new THREE.QuadraticBezierCurve3(a, mid, z2).getPoints(24);
      lines.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })));
    };
    b.userData.file.uses.forEach(p => draw(p, 0xffd24a));
    b.userData.file.usedBy.forEach(p => draw(p, 0x4ade80));
  };

  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  const hit = e => {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(mouse, camera);
    return ray.intersectObjects(buildings)[0]?.object;
  };
  const show = (b) => {
    const f = b.userData.file;
    tip.textContent = `${f.path} · ${f.lines} lines · uses ${f.uses.length} · used by ${f.usedBy.length}`;
    tip.hidden = false; connect(b);
  };
  let down = [0, 0];
  renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointermove', e => { if (touring) return; const b = hit(e); if (b) show(b); else { tip.hidden = true; connect(null); } });
  renderer.domElement.addEventListener('pointerup', e => {
    if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const b = hit(e); if (b) onOpen(b.userData.file.path);
  });

  let touring = null;
  const tour = () => {
    touring = touring ? null : { list: buildings.filter(b => b.userData.file.core).sort((a, b) => files.indexOf(a.userData.file) - files.indexOf(b.userData.file)), start: performance.now() };
    if (!touring) { home(); connect(null); tip.hidden = true; }
    return !!touring;
  };

  const resize = () => { const w = host.clientWidth || 600, h = host.clientHeight || 420; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  const watcher = new ResizeObserver(resize); watcher.observe(host); resize();
  const born = performance.now();
  let shown = -1;
  renderer.setAnimationLoop(t => {
    for (const b of buildings) {
      const k = Math.min(1, Math.max(0, (t - born - Math.min(b.userData.delay, 1500)) / 600));
      b.scale.y = Math.max(0.001, k); b.position.y = b.userData.h * k / 2;
    }
    if (touring?.list.length) {
      const i = Math.floor((t - touring.start) / 3000) % touring.list.length;
      const b = touring.list[Math.max(0, i)];
      controls.target.lerp(b.position, 0.05);
      camera.position.lerp(new THREE.Vector3(b.position.x + 6, b.userData.h + 8, b.position.z + 10), 0.04);
      if (i !== shown) { shown = i; show(b); tip.textContent = `Stop ${i + 1}: ${tip.textContent}`; }
    }
    controls.update(); renderer.render(scene, camera);
  });

  return {
    tour, home, count: buildings.length,
    dispose() {
      renderer.setAnimationLoop(null); watcher.disconnect(); controls.dispose(); connect(null);
      scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
      textures.forEach(t => t.dispose()); renderer.dispose(); renderer.forceContextLoss();
    },
  };
}

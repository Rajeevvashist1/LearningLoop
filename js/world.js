// The repository as a 3D map: folders are islands, every code file is a building.
// The same map stays on screen for every step; the app only moves the camera and the colours.
import * as THREE from '../lib/three.module.js';
import { OrbitControls } from '../lib/OrbitControls.js';

const TONE = { core: 0xffb020, other: 0x56628a, done: 0x2fbf71, on: 0x6f8bff };

function stage(host) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.replaceChildren(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e1220);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI / 2.2;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(20, 50, 30); scene.add(sun);
  const textures = [];
  // A readable name board that always faces the viewer.
  const label = (title, small, width = 7) => {
    const c = document.createElement('canvas'); c.width = 640; c.height = small ? 170 : 100;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(8,11,22,.85)'; g.beginPath(); g.roundRect(0, 0, c.width, c.height, 24); g.fill();
    g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = 'bold 56px system-ui';
    g.fillText(title.length > 20 ? title.slice(0, 19) + '…' : title, 320, 70, 610);
    if (small) { g.fillStyle = '#ffd27a'; g.font = '40px system-ui'; g.fillText(small.length > 30 ? '…' + small.slice(-29) : small, 320, 135, 610); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; textures.push(t);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false }));
    s.scale.set(width, width * c.height / c.width, 1); s.renderOrder = 2;
    return s;
  };
  const resize = () => { const w = host.clientWidth || 600, h = host.clientHeight || 420; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  const watcher = new ResizeObserver(resize); watcher.observe(host); resize();
  const clickable = (objects, onClick) => {
    const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
    let down = [0, 0];
    renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    renderer.domElement.addEventListener('pointerup', e => {
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      const r = renderer.domElement.getBoundingClientRect();
      mouse.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
      ray.setFromCamera(mouse, camera);
      const hit = ray.intersectObjects(objects)[0];
      if (hit) onClick(hit.object.userData.id);
    });
  };
  const dispose = () => {
    renderer.setAnimationLoop(null); watcher.disconnect(); controls.dispose();
    scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
    textures.forEach(t => t.dispose()); renderer.dispose(); renderer.forceContextLoss();
  };
  return { renderer, scene, camera, controls, label, clickable, dispose };
}

export function buildMap(host, files, { onPick, isDone }) {
  const s = stage(host);
  const groups = new Map();
  for (const f of files) {
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : 'main folder';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(f);
  }
  const blocks = new Map(), wide = Math.max(34, Math.sqrt(files.length) * 13);
  const few = files.length <= 60;
  let x = 0, z = 0, deep = 0, maxX = 0;
  for (const [dir, list] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    const cols = Math.ceil(Math.sqrt(list.length)), w = Math.max(cols * 7, 8), d = Math.ceil(list.length / cols) * 7 + 2;
    if (x && x + w > wide) { x = 0; z += deep + 4; deep = 0; }
    const land = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, d), new THREE.MeshStandardMaterial({ color: 0x1a2136 }));
    land.position.set(x + w / 2, -0.2, z + d / 2); s.scene.add(land);
    const sign = s.label(dir, '', Math.min(9, w)); sign.position.set(x + w / 2, 0.6, z + d + 0.9); s.scene.add(sign);
    list.forEach((f, i) => {
      const h = Math.max(0.8, Math.log2(f.lines + 1) * 0.5);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.8, h, 2.8), new THREE.MeshStandardMaterial({ roughness: 0.5 }));
      const px = x + 3.5 + (i % cols) * 7, pz = z + 3.5 + Math.floor(i / cols) * 7;
      mesh.position.set(px, h / 2, pz); mesh.userData.id = f.path; s.scene.add(mesh);
      const board = s.label(f.path.split('/').pop(), '', 5.6); board.position.set(px, h + 1 + (i % 2) * 0.7, pz); s.scene.add(board);
      blocks.set(f.path, { mesh, board, core: f.core, top: new THREE.Vector3(px, h, pz) });
    });
    x += w + 4; deep = Math.max(deep, d); maxX = Math.max(maxX, x);
  }
  const middle = new THREE.Vector3((maxX - 4) / 2, 0, (z + deep) / 2), span = Math.max(maxX, z + deep, 16);

  // The yellow ball and its arc show one file handing work to the next.
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 14), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
  ball.visible = false; s.scene.add(ball);
  let arc = null, curve = null, started = 0, selected = '', marked = new Set(), goal = null;
  const paint = () => {
    for (const [path, b] of blocks) {
      const on = path === selected || marked.has(path);
      b.mesh.material.color.setHex(on ? TONE.on : isDone(path) ? TONE.done : b.core ? TONE.core : TONE.other);
      b.mesh.material.emissive.setHex(on ? 0x223377 : 0x000000);
      b.board.visible = on || (marked.size === 0 && (few || b.core));
    }
  };
  const clearArc = () => { if (arc) { s.scene.remove(arc); arc.geometry.dispose(); arc.material.dispose(); arc = null; } curve = null; ball.visible = false; };
  const look = (point, distance) => { goal = { target: point.clone(), eye: new THREE.Vector3(point.x, distance * 0.75, point.z + distance * 0.85) }; };
  // Narrow panels need the camera further back.
  const far = () => Math.max(1, 1.3 / s.camera.aspect);
  // Far enough that the whole width and depth fit inside the panel.
  const home = () => {
    const half = Math.tan(camera.fov * Math.PI / 360), w = maxX + 2, d = z + deep + 2;
    look(middle.clone().setZ(middle.z + d * 0.08), (Math.max(w / (2 * half * camera.aspect), d * 0.7 / (2 * half)) + d * 0.3) / 1.1);
  };
  const camera = s.camera;
  s.controls.addEventListener('start', () => { goal = null; });
  paint(); home(); s.camera.position.copy(goal.eye); s.controls.target.copy(goal.target);
  s.clickable([...blocks.values()].map(b => b.mesh), onPick);
  s.renderer.setAnimationLoop(t => {
    if (goal) { s.camera.position.lerp(goal.eye, 0.08); s.controls.target.lerp(goal.target, 0.08); if (s.camera.position.distanceTo(goal.eye) < 0.05) goal = null; }
    if (curve) ball.position.copy(curve.getPoint(((t - started) % 1800) / 1800));
    s.controls.update(); s.renderer.render(s.scene, s.camera);
  });

  return {
    count: blocks.size, dispose: s.dispose, repaint: paint,
    overview() { selected = ''; marked = new Set(); clearArc(); paint(); home(); },
    select(path) { marked = new Set(); clearArc(); selected = blocks.has(path) ? path : ''; paint(); const b = blocks.get(path); if (b) look(b.top, 28 * far()); },
    mark(paths) { selected = ''; clearArc(); marked = new Set(paths.filter(p => blocks.has(p))); paint(); home(); },
    travel(from, to) {
      this.select(to || from);
      const a = blocks.get(from), b = blocks.get(to);
      if (!a || !b || a === b) return;
      marked = new Set([from]); paint();
      const mid = a.top.clone().lerp(b.top, 0.5); mid.y += 8;
      curve = new THREE.QuadraticBezierCurve3(a.top, mid, b.top);
      arc = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.14, 8), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
      s.scene.add(arc); ball.visible = true; started = performance.now();
      look(a.top.clone().lerp(b.top, 0.5), Math.max(24, a.top.distanceTo(b.top) * 1.5) * far());
    },
  };
}

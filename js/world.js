// The repository as a 3D world. "Journey": a question travels between stations (files).
// "All files": folders are islands and every code file is a labelled block.
import * as THREE from '../lib/three.module.js';
import { OrbitControls } from '../lib/OrbitControls.js';

const COLOR = { screen: 0x5b8cff, door: 0xffb020, guard: 0xff6b6b, brain: 0xb58cff, search: 0x2dd4bf, storage: 0x8a93a6, writer: 0x4ade80, tool: 0xf472b6 };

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

// A simple shape for each kind of job, so it can be recognised without reading.
function shape(kind) {
  const mat = new THREE.MeshStandardMaterial({ color: COLOR[kind], roughness: 0.45 });
  const mesh = (g, x = 0, y = 0) => { const m = new THREE.Mesh(g, mat); m.position.set(x, y, 0); return m; };
  const g = new THREE.Group();
  if (kind === 'screen') g.add(mesh(new THREE.BoxGeometry(2.6, 1.7, 0.2), 0, 1.6), mesh(new THREE.BoxGeometry(0.3, 0.7, 0.3), 0, 0.4));
  else if (kind === 'door') g.add(mesh(new THREE.TorusGeometry(1.2, 0.25, 12, 32, Math.PI), 0, 0.9), mesh(new THREE.BoxGeometry(0.5, 0.9, 0.5), -1.2, 0.45), mesh(new THREE.BoxGeometry(0.5, 0.9, 0.5), 1.2, 0.45));
  else if (kind === 'guard') g.add(mesh(new THREE.OctahedronGeometry(1.3), 0, 1.5));
  else if (kind === 'brain') g.add(mesh(new THREE.IcosahedronGeometry(1.25, 1), 0, 1.5));
  else if (kind === 'search') g.add(mesh(new THREE.TorusGeometry(0.9, 0.22, 12, 32), 0, 1.8), mesh(new THREE.BoxGeometry(0.3, 1.1, 0.3), 0, 0.5));
  else if (kind === 'storage') for (let i = 0; i < 3; i++) g.add(mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.55, 28), 0, 0.4 + i * 0.75));
  else if (kind === 'writer') g.add(mesh(new THREE.ConeGeometry(0.9, 2.4, 24), 0, 1.4));
  else g.add(mesh(new THREE.BoxGeometry(1.7, 1.7, 1.7), 0, 1.1));
  return g;
}

export function buildJourney(host, stops, { onPick }) {
  const s = stage(host);
  const PER_ROW = 4;
  // Snake path: left to right, then right to left, so the order is easy to follow.
  const at = i => { const row = Math.floor(i / PER_ROW), col = i % PER_ROW; return new THREE.Vector3((row % 2 ? PER_ROW - 1 - col : col) * 10, 0, row * 18); };
  const pads = [], models = [];
  stops.forEach((stop, i) => {
    const p = at(i);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.9, 0.5, 40), new THREE.MeshStandardMaterial({ color: 0x222b47 }));
    pad.position.copy(p); pad.userData.id = i; s.scene.add(pad); pads.push(pad);
    const model = shape(stop.kind); model.position.copy(p); model.position.y = 0.25; s.scene.add(model); models.push(model);
    model.children.forEach(c => { c.userData.id = i; });
    const board = s.label(`${i + 1}. ${stop.title}`, stop.file.split('/').pop());
    board.position.set(p.x, 4.6, p.z); s.scene.add(board);
    if (i) {
      const curve = new THREE.LineCurve3(at(i - 1).setY(0.3), at(i).setY(0.3));
      s.scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 1, 0.14, 8), new THREE.MeshBasicMaterial({ color: 0x46548a })));
    }
  });
  const packet = new THREE.Mesh(new THREE.SphereGeometry(0.55, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
  const tag = s.label('Your request', '', 4);
  s.scene.add(packet, tag);
  s.clickable([...pads, ...models.flatMap(m => m.children)], onPick);

  const rows = Math.ceil(stops.length / PER_ROW) || 1;
  const middle = new THREE.Vector3((Math.min(stops.length, PER_ROW) - 1) * 5, 0, (rows - 1) * 9);
  let active = 0, from = at(0), started = 0, follow = true;
  s.controls.addEventListener('start', () => { follow = false; });
  const home = () => { follow = false; s.controls.target.copy(middle); const d = Math.max(30, rows * 16); s.camera.position.set(middle.x, d * 0.9, middle.z + d); };
  s.controls.target.copy(at(0)); s.camera.position.set(0, 11, 15);
  packet.position.copy(at(0)).setY(2.8);

  s.renderer.setAnimationLoop(t => {
    // The fourth dimension is time: the request really travels from the last stop to this one.
    const k = Math.min(1, (t - started) / 1400), ease = k * k * (3 - 2 * k);
    packet.position.lerpVectors(from, at(active), ease);
    packet.position.y = 3 + Math.sin(Math.PI * ease) * 3 + Math.sin(t / 300) * 0.2;
    packet.position.z += 2.2;
    tag.position.copy(packet.position); tag.position.y += 1.1;
    models.forEach((m, i) => {
      m.rotation.y = i === active ? Math.sin(t / 600) * 0.5 : 0;
      m.scale.setScalar(i === active ? 1.15 + Math.sin(t / 250) * 0.05 : 1);
      pads[i].material.color.setHex(i === active ? 0x4a5ba0 : i < active ? 0x2c3d5e : 0x222b47);
    });
    if (follow) {
      const p = at(active);
      s.controls.target.lerp(p.clone().setY(1.5), 0.07);
      // Narrow screens need the camera further back.
      const far = Math.max(1, 1.4 / s.camera.aspect);
      s.camera.position.lerp(new THREE.Vector3(p.x, 11 * far, p.z + 15 * far), 0.05);
    }
    s.controls.update(); s.renderer.render(s.scene, s.camera);
  });

  return {
    count: stops.length, home, dispose: s.dispose,
    go(i) { if (i !== active) { from = at(active); active = i; started = performance.now(); } follow = true; },
  };
}

export function buildAll(host, files, { isDone, onOpen }) {
  const s = stage(host);
  const groups = new Map();
  for (const f of files) {
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : 'main folder';
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(f);
  }
  const blocks = [], wide = Math.max(34, Math.sqrt(files.length) * 10);
  let x = 0, z = 0, deep = 0, maxX = 0;
  for (const [dir, list] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    const cols = Math.ceil(Math.sqrt(list.length)), w = cols * 6, d = Math.ceil(list.length / cols) * 5 + 2;
    if (x && x + w > wide) { x = 0; z += deep + 4; deep = 0; }
    const land = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, d), new THREE.MeshStandardMaterial({ color: 0x1c2338 }));
    land.position.set(x + w / 2, -0.2, z + d / 2); s.scene.add(land);
    const sign = s.label(dir, '', Math.min(9, w + 1)); sign.position.set(x + w / 2, 0.8, z + d + 0.8); s.scene.add(sign);
    list.forEach((f, i) => {
      const h = Math.max(0.6, Math.log2(f.lines + 1) * 0.45);
      const b = new THREE.Mesh(new THREE.BoxGeometry(2.4, h, 2.4), new THREE.MeshStandardMaterial({ color: isDone(f.path) ? 0x2fbf71 : f.core ? 0xffb020 : 0x5b8cff }));
      const px = x + 3 + (i % cols) * 6, pz = z + 3 + Math.floor(i / cols) * 5;
      b.position.set(px, h / 2, pz); b.userData.id = f.path; s.scene.add(b); blocks.push(b);
      const board = s.label(f.path.split('/').pop(), '', 5.4); board.position.set(px, h + 0.9 + (i % 2) * 0.5, pz); s.scene.add(board);
    });
    x += w + 4; deep = Math.max(deep, d); maxX = Math.max(maxX, x);
  }
  const middle = new THREE.Vector3(maxX / 2, 0, (z + deep) / 2), span = Math.max(maxX, z + deep, 16);
  const home = () => { s.controls.target.copy(middle); s.camera.position.set(middle.x, span * 0.55, middle.z + span * 0.75); };
  home();
  s.clickable(blocks, onOpen);
  s.renderer.setAnimationLoop(() => { s.controls.update(); s.renderer.render(s.scene, s.camera); });
  return { count: blocks.length, home, dispose: s.dispose };
}

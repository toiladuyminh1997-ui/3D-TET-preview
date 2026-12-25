import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { MODELS } from './models.js';

const $ = id => document.getElementById(id);
const canvas = $('view');
const small = matchMedia('(max-width:820px)');
const touch = matchMedia('(pointer:coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

/* ---------- trạng thái ---------- */
const state = { light: 'sky', time: 'ngay', bg: 'normal', mat: 'color', dir: 35, pow: 100 };
try { Object.assign(state, JSON.parse(localStorage.getItem('tet3d') || '{}')); } catch {}
const save = () => { try { localStorage.setItem('tet3d', JSON.stringify(state)); } catch {} };

/* ---------- dựng khung ---------- */
// Bỏ phần trừ vùng tối của tone mapping Neutral để màu gần với chế độ "Standard" của Blender
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(/float offset = [^;]+;/, 'float offset = 0.0;');
const EXPOSURE = 1.08;
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
catch (e) { fail('Trình duyệt này không bật được đồ hoạ 3D (WebGL). Hãy thử Chrome hoặc Edge.'); throw e; }
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = EXPOSURE;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, .1, 400);
const controls = new OrbitControls(camera, canvas);
Object.assign(controls, { enableDamping: !calm, dampingFactor: .08, zoomToCursor: true, maxPolarAngle: Math.PI * .497, autoRotateSpeed: .9 });

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(touch ? 2048 : 4096);
sun.shadow.bias = -.0002; sun.shadow.normalBias = .02;
const fill = new THREE.DirectionalLight(0xffffff, 0), rim = new THREE.DirectionalLight(0xffffff, 0);
scene.add(sun, sun.target, fill, rim);

/* ---------- sàn ---------- */
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t;
}
const paving = canvasTex(1024, 1024, (g, s) => {            // gạch lát 1 m, 4 × 4 viên
  g.fillStyle = '#8f8a84'; g.fillRect(0, 0, s, s);
  let r = 7; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647;
  for (let y = 0; y < 8; y++) for (let x = -1; x < 4; x++) {
    const v = 172 + rnd() * 20, X = x * 256 + (y % 2) * 128;
    g.fillStyle = `rgb(${v},${v - 4},${v - 9})`; g.fillRect(X + 2, y * 128 + 2, 252, 124);
  }
  for (let i = 0; i < 26000; i++) { g.fillStyle = `rgba(${rnd() > .5 ? 255 : 60},${rnd() > .5 ? 250 : 55},${rnd() > .5 ? 240 : 50},.05)`; g.fillRect(rnd() * s, rnd() * s, 2, 2); }
});
paving.wrapS = paving.wrapT = THREE.RepeatWrapping; paving.repeat.set(35, 35);
const fade = canvasTex(512, 512, (g, s) => {
  const q = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  q.addColorStop(0, '#fff'); q.addColorStop(.3, '#fff'); q.addColorStop(.92, '#000'); q.addColorStop(1, '#000');
  g.fillStyle = q; g.fillRect(0, 0, s, s);
}, false);
const plane = new THREE.PlaneGeometry(140, 140).rotateX(-Math.PI / 2);
const ground = new THREE.Mesh(plane, new THREE.MeshStandardMaterial({ map: paving, alphaMap: fade, transparent: true, roughness: .85 }));
const shadowFloor = new THREE.Mesh(plane, new THREE.ShadowMaterial({ opacity: .38 }));
for (const f of [ground, shadowFloor]) { f.receiveShadow = true; f.position.y = -.004; f.renderOrder = -1; scene.add(f); }

/* ---------- nền ---------- */
const radial = (a, b) => canvasTex(1024, 640, (g, w, h) => {
  const q = g.createRadialGradient(w / 2, h * .5, 0, w / 2, h * .5, w * .62);
  q.addColorStop(0, a); q.addColorStop(1, b); g.fillStyle = q; g.fillRect(0, 0, w, h);
});
const BG = { gray: radial('#a9a9a9', '#7c7c7c'), studio: radial('#f4f1ec', '#d3cdc5') };

/* ---------- ánh sáng môi trường ---------- */
const pmrem = new THREE.PMREMGenerator(renderer);
const SKY = {                                                // hướng mặt trời đo từ file HDR
  ngay:  { u: .5947, elev: 48, color: 0xfff3e2, power: 3.3, env: .95 },
  chieu: { u: .5996, elev: 13, color: 0xffb070, power: 3.4, env: .8 },
};
const skyCache = {};
function getSky(k) {
  return skyCache[k] ??= Promise.all([
    new HDRLoader().setDataType(THREE.FloatType).loadAsync(`sky/${k}.hdr`),
    new THREE.TextureLoader().loadAsync(`sky/${k}.jpg`),
  ]).then(([hdr, jpg]) => {
    const d = hdr.image.data; for (let i = 0; i < d.length; i++) if (d[i] > 6) d[i] = 6;  // mặt trời đã có đèn riêng
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const env = pmrem.fromEquirectangular(hdr).texture; hdr.dispose();
    jpg.mapping = THREE.EquirectangularReflectionMapping; jpg.colorSpace = THREE.SRGBColorSpace;
    return { env, jpg };
  }).catch(e => { delete skyCache[k]; throw e; });
}
let studioEnv;
function getStudio() {
  if (studioEnv) return studioEnv;
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial({ color: 0x6e6e6e, side: THREE.BackSide })));
  const box = (x, y, z, w, h, p) => {                        // hộp đèn softbox
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(p, p, p), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  box(-9, 6, 9, 7, 9, 5); box(11, 4, 6, 5, 9, 2.6); box(0, 13, 0, 11, 11, 3.6); box(7, 6, -11, 3, 10, 5); box(-9, 5, -9, 3, 10, 3.4);
  return studioEnv = pmrem.fromScene(s, .02).texture;
}

/* ---------- hậu kỳ (chỉ chạy khi đứng yên) ---------- */
let composer, gtao;
if (!touch) {
  composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
  composer.addPass(new RenderPass(scene, camera));
  gtao = new GTAOPass(scene, camera, 4, 4);
  gtao.updateGtaoMaterial({ radius: .35, distanceExponent: 1.4, thickness: 1, scale: 1.15, samples: 16 });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  composer.addPass(gtao); composer.addPass(new OutputPass());
}

/* ---------- tải mô hình ---------- */
const draco = new DRACOLoader().setDecoderPath('lib/examples/jsm/libs/draco/gltf/');
try { new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); } catch { draco.setDecoderConfig({ type: 'js' }); }
const loader = new GLTFLoader().setDRACOLoader(draco);
loader.register(p => { p.textureLoader = new THREE.TextureLoader(p.options.manager); return { name: 'IMG_TAG' }; });

async function bytes(url, size, onP) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  if (!r.body) return r.arrayBuffer();
  const rd = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onP(n, size); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out.buffer;
}
function rampColor(r, x, c) {
  let i = 4; while (i < r.length - 4 && r[i] < x) i += 4;
  const t = THREE.MathUtils.clamp((x - r[i - 4]) / (r[i] - r[i - 4] || 1), 0, 1);
  return c.setRGB(...[1, 2, 3].map(k => r[i - 4 + k] * (1 - t) + r[i + k] * t));
}
const cache = new Map();
async function loadModel(m, onP) {
  if (cache.has(m.id)) return cache.get(m.id);
  const meta = await (await fetch(`models/${m.id}.json`)).json();
  const total = meta.glb + (meta.bin || 0);
  const glb = await bytes(`models/${m.id}.glb`, total, onP);
  const bin = meta.inst.length ? await bytes(`models/${m.id}_inst.bin`, total, n => onP(meta.glb + n, total)) : null;
  onP(total, total, true);
  await new Promise(r => setTimeout(r, 30));
  const root = (await loader.parseAsync(glb, '')).scene;
  const photo = new THREE.Group(), body = new THREE.Group(), parts = [];
  root.updateMatrixWorld(true);
  const M = new THREE.Matrix4(), col = new THREE.Color();
  for (const o of [...root.children]) {
    const isInst = o.name.startsWith('INST_'), isPhoto = o.name.startsWith('PHOTO_');
    const meshes = []; o.traverse(c => c.isMesh && meshes.push(c));
    if (isPhoto) {
      for (const c of meshes) { const a = c.material; c.material = new THREE.MeshBasicMaterial({ map: a.map, color: new THREE.Color().setScalar(1 / EXPOSURE), transparent: a.transparent, alphaTest: a.transparent ? .4 : 0, side: THREE.DoubleSide }); }
      photo.add(o); continue;
    }
    for (const c of meshes) for (const k of ['map', 'normalMap', 'roughnessMap']) if (c.material[k]) c.material[k].anisotropy = maxAniso;
    if (isInst) {
      const e = meta.inst.find(e => e.ten === o.userData.ten);
      const f = new Float32Array(bin, e.off, e.n * 12), rnd = new Float32Array(bin, e.off + e.n * 48, e.n), g = new THREE.Group();
      g.userData = o.userData;
      for (const c of meshes) {
        const im = new THREE.InstancedMesh(c.geometry, c.material, e.n), ramp = c.material.userData.ramp;
        for (let i = 0; i < e.n; i++) {
          const q = i * 12; M.set(f[q], f[q + 1], f[q + 2], f[q + 3], f[q + 4], f[q + 5], f[q + 6], f[q + 7], f[q + 8], f[q + 9], f[q + 10], f[q + 11], 0, 0, 0, 1);
          im.setMatrixAt(i, M); if (ramp) im.setColorAt(i, rampColor(ramp, rnd[i], col));
        }
        im.computeBoundingSphere(); g.add(im);
      }
      body.add(g); parts.push(g);
    } else { body.add(o); parts.push(o); }
  }
  const lib = new Set();
  body.traverse(c => {
    if (!c.isMesh) return;
    c.receiveShadow = true; c.castShadow = !c.material.transparent; c.userData.real = c.material; lib.add(c.material);
    c.matrixAutoUpdate = false; c.updateMatrix();
  });
  const g = new THREE.Group(); g.add(body, photo); g.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(body);
  const res = { m, g, body, photo, parts, box, size: box.getSize(new THREE.Vector3()), centre: box.getCenter(new THREE.Vector3()), hidden: [] };
  cache.set(m.id, res); return res;
}

/* ---------- áp dụng ánh sáng, nền, bề mặt ---------- */
const clay = new THREE.MeshStandardMaterial({ color: 0xcfcfcf, roughness: .75, side: THREE.DoubleSide });
let cur = null, applyId = 0;
async function apply() {
  const id = ++applyId, wantSky = state.light === 'sky';
  const bg = state.bg === 'photo' && !cur?.m.photo ? 'normal' : state.bg;
  let sky = null;
  if (wantSky || bg === 'photo') sky = await getSky(wantSky ? state.time : 'ngay');
  if (id !== applyId || !cur) return;
  const cfg = SKY[state.time], pow = state.pow / 100, a = THREE.MathUtils.degToRad(state.dir);
  const el = THREE.MathUtils.degToRad(wantSky ? cfg.elev : 42);
  const R = cur.size.length() / 2 + 1, c = cur.centre;
  const d = new THREE.Vector3(-Math.sin(a) * Math.cos(el), Math.sin(el), Math.cos(a) * Math.cos(el));  // 0° = chiếu thẳng mặt trước
  sun.position.copy(c).addScaledVector(d, R * 2.2); sun.target.position.copy(c);
  Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: R * .2, far: R * 4.4 }); sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.radius = wantSky ? 1.6 : 5;
  if (wantSky) {
    sun.color.setHex(cfg.color); sun.intensity = cfg.power * pow; fill.intensity = rim.intensity = 0;
    scene.environment = sky.env; scene.environmentIntensity = cfg.env * pow;
    const az = Math.atan2(d.z, d.x), base = (cfg.u - .5) * 2 * Math.PI;                    // xoay trời theo hướng nắng
    scene.environmentRotation.y = scene.backgroundRotation.y = base - az;
  } else {
    sun.color.setHex(0xfffaf3); sun.intensity = 2.1 * pow;
    const side = (off, h) => new THREE.Vector3(-Math.sin(a + off), h, Math.cos(a + off)).multiplyScalar(R * 2).add(c);
    fill.position.copy(side(-1.5, .3)); fill.target = sun.target; fill.color.setHex(0xeaf1ff); fill.intensity = .55 * pow;
    rim.position.copy(side(2.7, .8)); rim.target = sun.target; rim.intensity = 1.3 * pow;
    scene.environment = getStudio(); scene.environmentIntensity = .62 * pow; scene.environmentRotation.y = -a;
  }
  const realSky = (bg === 'normal' && wantSky) || bg === 'photo';
  scene.background = realSky ? sky.jpg : bg === 'gray' ? BG.gray : BG.studio;
  scene.backgroundIntensity = 1 / EXPOSURE;
  const ownFloor = bg === 'photo' && cur.m.id === 'cong';
  ground.visible = realSky && !ownFloor; shadowFloor.visible = !realSky || ownFloor;
  const y = cur.m.floor ?? cur.box.min.y; ground.position.y = y - .004; shadowFloor.position.y = y + (ownFloor ? .006 : -.004);
  shadowFloor.material.opacity = ownFloor ? .5 : bg === 'gray' ? .42 : .3;
  cur.photo.visible = bg === 'photo';
  cur.body.traverse(o => { if (o.isMesh) o.material = state.mat === 'clay' && !o.userData.real.transparent ? clayFor(o) : o.userData.real; });
  renderer.shadowMap.needsUpdate = true; syncUI(bg); draw();
}
const clayNoVC = clay;
function clayFor(o) { return o.isInstancedMesh && o.instanceColor ? clayInst(o) : clayNoVC; }
function clayInst(o) {                                       // bỏ màu ngẫu nhiên của từng bông khi xem khối xám
  if (!o.userData.clay) { const m = clay.clone(); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', ''); }; m.customProgramCacheKey = () => 'clayInst'; o.userData.clay = m; }
  return o.userData.clay;
}

/* ---------- giao diện ---------- */
function syncUI(bg = state.bg) {
  for (const s of document.querySelectorAll('.seg')) for (const b of s.children) b.setAttribute('aria-pressed', (s.dataset.key === 'bg' ? bg : state[s.dataset.key]) === b.dataset.v);
  $('timeRow').hidden = state.light !== 'sky';
  const ph = document.querySelector('[data-v=photo]'); ph.disabled = !cur?.m.photo; ph.title = ph.disabled ? 'File Blender này không có ảnh hiện trường' : '';
  $('dirLabel').textContent = state.light === 'sky' ? 'Hướng nắng' : 'Hướng đèn chính';
  $('dir').value = state.dir; $('dirOut').textContent = state.dir + '°'; $('pow').value = state.pow; $('powOut').textContent = state.pow + '%';
}
for (const s of document.querySelectorAll('.seg')) s.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  state[s.dataset.key] = b.dataset.v; save(); syncUI();
  if (b.dataset.v === 'photo') photoView();
  apply().catch(() => note('Không tải được ảnh bầu trời. Kiểm tra lại kết nối.'));
});
for (const k of ['dir', 'pow']) $(k).addEventListener('input', () => { state[k] = +$(k).value; save(); apply(); });
$('fold').onclick = () => { const o = $('fold').getAttribute('aria-expanded') !== 'true'; $('fold').setAttribute('aria-expanded', o); };
if (small.matches) $('fold').setAttribute('aria-expanded', false);

const nav = $('models');
for (const m of MODELS) {
  const b = document.createElement('button'), i = new Image(), t = document.createElement('span');
  i.src = `thumb/${m.id}.jpg`; i.alt = ''; t.textContent = m.name; b.append(i, t); b.onclick = () => open(m.id); b.dataset.id = m.id; nav.append(b);
}
function fail(t) { $('load').hidden = false; $('load').className = 'err'; $('loadName').textContent = 'Chưa mở được'; $('loadText').textContent = t; }
let noteT; function note(t) { $('sub').textContent = t; clearTimeout(noteT); noteT = setTimeout(setSub, 5000); }
const f1 = v => v.toLocaleString('vi-VN', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
function setSub() { if (cur) $('sub').textContent = `Rộng ${f1(cur.size.x)} m, sâu ${f1(cur.size.z)} m, cao ${f1(cur.size.y)} m`; }

let want = null;
async function open(id) {
  const m = MODELS.find(x => x.id === id) || MODELS[0]; want = m.id;
  for (const b of nav.children) b.setAttribute('aria-current', b.dataset.id === m.id);
  nav.querySelector('[aria-current=true]').scrollIntoView({ block: 'nearest', inline: 'center' });
  if (location.hash.slice(1) !== m.id) history.replaceState(null, '', '#' + m.id);
  $('load').className = ''; $('loadName').textContent = m.name; $('loadText').textContent = 'Đang tải…'; $('bar').style.width = '0'; $('load').hidden = cache.has(m.id);
  try {
    const r = await loadModel(m, (n, t, ready) => {
      if (want !== m.id) return;
      $('bar').style.width = Math.min(100, n / t * 100) + '%';
      $('loadText').textContent = ready ? 'Đang dựng mô hình…' : `${f1(n / 1e6)} / ${f1(t / 1e6)} MB`;
    });
    if (want !== m.id) return;
    select(null); if (cur) scene.remove(cur.g);
    cur = r; scene.add(cur.g); $('title').textContent = m.name; setSub(); syncHidden();
    controls.minDistance = .4; controls.maxDistance = Math.min(55, r.size.length() * 3.2);
    if (state.bg === 'photo' && m.photo) photoView(true); else view('start', true);
    await apply(); $('load').hidden = true;
  } catch (e) { console.error(e); if (want === m.id) fail('Không tải được mô hình. Kiểm tra kết nối rồi tải lại trang.'); }
}
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h !== want && MODELS.some(m => m.id === h)) open(h); });

/* ---------- góc nhìn ---------- */
let fly = null;
function moveTo(pos, tgt, fov = 32, now) {
  if (now || calm) { camera.position.copy(pos); controls.target.copy(tgt); camera.fov = fov; camera.updateProjectionMatrix(); controls.update(); fly = null; }
  else fly = { t: 0, p0: camera.position.clone(), p1: pos.clone(), q0: controls.target.clone(), q1: tgt.clone(), f0: camera.fov, f1: fov };
  draw();
}
function fitDist(size, az, fov = 32) {
  const w = Math.abs(size.x * Math.cos(az)) + Math.abs(size.z * Math.sin(az)), dep = Math.abs(size.x * Math.sin(az)) + Math.abs(size.z * Math.cos(az));
  const free = freeRect(), t = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  return Math.max(size.y / (2 * t * free.h / innerHeight), w / (2 * t * free.w / innerHeight)) * 1.1 + dep * .28;
}
const DIR = { start: [.42, .13], front: [0, .04], left: [-Math.PI / 2, .06], right: [Math.PI / 2, .06], back: [Math.PI, .08], top: [.0001, 1.35] };
function view(k, now) {
  if (!cur) return; const [az, el] = DIR[k];
  const s = k === 'top' ? new THREE.Vector3(cur.size.x, cur.size.z, cur.size.y) : cur.size, d = fitDist(s, az);
  const p = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(d).add(cur.centre);
  moveTo(p, cur.centre, 32, now);
}
function photoView(now) { const p = cur?.m.photo; if (p) moveTo(new THREE.Vector3(...p.pos), new THREE.Vector3(p.pos[0], cur.centre.y, 0), p.fov, now); }
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => { setSpin(false); view(b.dataset.view); };
function setSpin(v) { controls.autoRotate = v; $('spin').setAttribute('aria-pressed', v); draw(); }
$('spin').onclick = () => setSpin(!controls.autoRotate);
$('full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => note('Trình duyệt không cho mở toàn màn hình ở đây.'));
$('full').hidden = !document.fullscreenEnabled;
$('shot').hidden = !/^(localhost|127\.|.*github\.io$)/.test(location.hostname);
$('shot').onclick = () => { render(true); canvas.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${cur?.m.id}_${state.light}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }); };
addEventListener('keydown', e => {
  if (/INPUT/.test(e.target.tagName) || e.ctrlKey || e.metaKey) return;
  const step = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, -.08], ArrowDown: [0, .08] }[e.key];
  if (step && (e.target === canvas || e.target === document.body)) { const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)); s.theta += step[0]; s.phi = THREE.MathUtils.clamp(s.phi + step[1], .05, controls.maxPolarAngle); camera.position.setFromSpherical(s).add(controls.target); draw(); e.preventDefault(); }
  if (e.key === 'Escape') select(null);
});

/* ---------- bấm vào từng món ---------- */
const ray = new THREE.Raycaster(), helper = new THREE.Box3Helper(new THREE.Box3(), 0xb3201f); helper.visible = false; helper.material.toneMapped = false; scene.add(helper);
let sel = null, down = null;
canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY, performance.now()]; canvas.classList.add('drag'); fly = null; });
addEventListener('pointerup', e => {
  canvas.classList.remove('drag'); if (!down || e.target !== canvas) return;
  const quick = Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5 && performance.now() - down[2] < 500; down = null;
  if (quick) select(hit(e.clientX, e.clientY));
});
canvas.addEventListener('dblclick', e => { const h = hit(e.clientX, e.clientY); if (h) { select(h); zoomSel(); } });
function hit(x, y) {
  if (!cur) return null;
  ray.setFromCamera(new THREE.Vector2(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2), camera);
  const h = ray.intersectObjects(cur.parts.filter(p => p.visible), true)[0]; if (!h) return null;
  let o = h.object; while (!cur.parts.includes(o)) o = o.parent;
  return { o, mesh: h.object, i: h.instanceId };
}
function localBox(s) {                                       // kích thước theo trục riêng của món, không theo hướng xoay
  const b = new THREE.Box3(), list = s.i !== undefined ? s.o.children : (() => { const l = []; s.o.traverse(c => c.isMesh && l.push(c)); return l; })();
  for (const c of list) { c.geometry.boundingBox || c.geometry.computeBoundingBox(); b.union(c.geometry.boundingBox); } return b;
}
function select(s) {
  sel = s; $('part').hidden = !s; helper.visible = !!s; draw(); if (!s) return;
  const M = new THREE.Matrix4(); if (s.i !== undefined) s.mesh.getMatrixAt(s.i, M); else M.copy(s.mesh.matrixWorld);
  const sc = new THREE.Vector3().setFromMatrixScale(M), lb = localBox(s), z = lb.getSize(new THREE.Vector3()).multiply(sc);
  s.box = helper.box; s.i !== undefined ? helper.box.copy(lb).applyMatrix4(M) : helper.box.setFromObject(s.o, true);
  $('partName').textContent = s.o.userData.ten;
  const mm = v => Math.round(v * 1000).toLocaleString('vi-VN');
  $('partSize').textContent = `Rộng ${mm(z.x)}, dày ${mm(z.z)}, cao ${mm(z.y)} mm`;
  $('partHide').textContent = s.i !== undefined ? 'Ẩn cả nhóm' : 'Ẩn món này';
}
function zoomSel() {
  if (!sel) return; const c = sel.box.getCenter(new THREE.Vector3()), r = Math.max(.12, sel.box.getSize(new THREE.Vector3()).length() / 2);
  const d = camera.position.clone().sub(controls.target).normalize(); setSpin(false);
  moveTo(c.clone().addScaledVector(d, r / Math.sin(THREE.MathUtils.degToRad(16)) * 1.25), c);
}
function syncHidden() { const n = cur.hidden.length; $('unhide').hidden = !n; $('unhide').textContent = `Hiện lại ${n} món đã ẩn`; }
$('partZoom').onclick = zoomSel; $('partClose').onclick = () => select(null);
$('partHide').onclick = () => { sel.o.visible = false; cur.hidden.push(sel.o); select(null); syncHidden(); renderer.shadowMap.needsUpdate = true; draw(); };
$('unhide').onclick = () => { for (const o of cur.hidden) o.visible = true; cur.hidden = []; syncHidden(); renderer.shadowMap.needsUpdate = true; draw(); };

/* ---------- vẽ: nhẹ khi đang xoay, kỹ khi đứng yên ---------- */
function freeRect() {                                        // vùng trống giữa các bảng điều khiển
  if (small.matches) return { x: 0, w: innerWidth, y: 92, h: Math.max(200, innerHeight - 92 - 136) };
  const l = innerWidth > 1100 ? 270 : 0, r = innerWidth > 1100 ? 310 : 0; return { x: l, w: innerWidth - l - r, y: 24, h: innerHeight - 24 - 84 };
}
let W = 0, H = 0, ratio = 0, dirty = true, still = 0, polished = false, moveRatio = Math.min(devicePixelRatio, touch ? 1.5 : 1.5), slow = 0;
function setRatio(r) { if (r !== ratio) { ratio = r; renderer.setPixelRatio(r); renderer.setSize(W, H, false); } }
function resize() {
  W = innerWidth; H = innerHeight; ratio = 0; camera.aspect = W / H;
  const f = freeRect(); camera.setViewOffset(W, H, W / 2 - (f.x + f.w / 2), H / 2 - (f.y + f.h / 2), W, H);
  if (composer) { composer.setPixelRatio(1); const q = Math.min(2, Math.max(1.5, devicePixelRatio)); composer.setSize(Math.round(W * q), Math.round(H * q)); composer.q = q; }
  draw();
}
function draw() { dirty = true; }
controls.addEventListener('change', draw);
function render(fine) {
  if (fine && composer) { setRatio(composer.q); composer.render(); }
  else { setRatio(fine ? Math.min(2, devicePixelRatio) : moveRatio); renderer.render(scene, camera); }
}
let last = performance.now();
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  if (fly) {
    fly.t = Math.min(1, fly.t + dt / .9); const e = 1 - (1 - fly.t) ** 3;
    controls.target.lerpVectors(fly.q0, fly.q1, e); camera.fov = fly.f0 + (fly.f1 - fly.f0) * e; camera.updateProjectionMatrix();
    const a = new THREE.Spherical().setFromVector3(fly.p0.clone().sub(fly.q0)), b = new THREE.Spherical().setFromVector3(fly.p1.clone().sub(fly.q1));
    let th = b.theta - a.theta; th -= Math.round(th / (2 * Math.PI)) * 2 * Math.PI;
    camera.position.setFromSpherical(new THREE.Spherical(a.radius + (b.radius - a.radius) * e, a.phi + (b.phi - a.phi) * e, a.theta + th * e)).add(controls.target);
    if (fly.t === 1) fly = null; dirty = true;
  }
  controls.update(dt);
  if (!cur || document.hidden) return;
  if (dirty) {
    dirty = false; polished = false; still = now; render(false);
    slow = dt > .045 ? slow + 1 : Math.max(0, slow - .25); if (slow > 12 && moveRatio > .75) { moveRatio = Math.max(.75, moveRatio - .25); slow = 0; }
  } else if (!polished && now - still > 160) { render(true); polished = true; }
}
addEventListener('resize', resize); resize(); syncUI();
window.tet3d = { state, apply, view, photoView, select, get cur() { return cur; }, get polished() { return polished; }, renderer, camera, controls, render };
open(location.hash.slice(1)); requestAnimationFrame(tick);

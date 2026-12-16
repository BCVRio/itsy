// ITSY WebAR · Be Kind Movement
// Rebuilt as an open WebAR app: WebXR hit-test on Android, camera + gyro mode on iPhone, 3D viewer on desktop.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const EPISODES = [
  { n: 1, title: 'Lunch Time',    text: 'An augmented reality animation to show children how teasing others about appearances can affect self-esteem.' },
  { n: 2, title: 'Sticky Note',   text: 'An augmented reality animation to show children how pranks can cause upset and embarrassment.' },
  { n: 3, title: 'Running Track', text: 'An augmented reality animation to show children how judging others’ cultural background or religious beliefs is disrespectful.' },
  { n: 4, title: 'Homelessness',  text: 'An augmented reality animation to show children how laughing at others for their different social situation is uncaring.' },
  { n: 5, title: 'Cyberbullying', text: 'An augmented reality animation to show children how cyber bullying is hurtful.' },
  { n: 6, title: 'Basketball',    text: 'An augmented reality animation to show children how intimidating another person is unhelpful and unkind.' },
];
const VERSION = '1.0.1';
const FOOTPRINT = 0.6;          // metres across the widest side of the set, tabletop size
const CHIME_LEAD = 1.4;         // seconds of wind chimes before the episode audio starts
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---------- renderer / scene ----------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.xr.enabled = true;
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.01, 100);
scene.add(camera);

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f72, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;

// stage = where the episode sits in the world (placed by the user). fit = scale/centre of the Blender set.
const stage = new THREE.Group(); stage.visible = false; scene.add(stage);
const fit = new THREE.Group(); stage.add(fit);
stage.add(sun); stage.add(sun.target);
const shadowCatcher = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.28 }));
shadowCatcher.receiveShadow = true; stage.add(shadowCatcher);

// placement reticle (shared by WebXR and camera mode)
const reticle = new THREE.Group();
{
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.075, 0.09, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthTest: false }));
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.018, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xea5a43, depthTest: false }));
  ring.renderOrder = dot.renderOrder = 10; reticle.add(ring, dot);
}
reticle.matrixAutoUpdate = false; reticle.visible = false; scene.add(reticle);

// ---------- state ----------
const S = {
  mode: null,            // 'xr' | 'cam' | 'view'
  ep: null, gltf: null, mixer: null, clipDur: 0,
  placing: false, placed: false,
  xrSession: null, hitSource: null, xrSupported: false,
  audio: null, buffers: {}, srcs: [], playStart: null, epDur: 0, ended: false, paused: false,
  musicSrc: null, musicGain: null,
  loadToken: 0,
};

// ---------- audio (Web Audio keeps the animation locked to the audio clock) ----------
function audioCtx() {
  if (!S.audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    S.audio = new AC();
  }
  if (S.audio.state === 'suspended' && !S.paused) S.audio.resume();
  return S.audio;
}
async function buffer(name) {
  if (S.buffers[name]) return S.buffers[name];
  const p = fetch(`audio/${name}.m4a`).then(r => r.arrayBuffer()).then(b => new Promise((res, rej) => audioCtx().decodeAudioData(b, res, rej)));
  S.buffers[name] = p; return p;
}
async function sfx(name, gain = 0.8) {
  try {
    const ctx = audioCtx(); const b = await buffer(name);
    const s = ctx.createBufferSource(); const g = ctx.createGain(); g.gain.value = gain;
    s.buffer = b; s.connect(g).connect(ctx.destination); s.start();
    return s;
  } catch (e) { /* audio is optional */ }
}
async function musicOn() {
  if (S.musicSrc) return;
  try {
    const ctx = audioCtx(); const b = await buffer('menu-loop');
    if (S.musicSrc || S.mode) return;
    const s = ctx.createBufferSource(); const g = ctx.createGain();
    s.buffer = b; s.loop = true; g.gain.setValueAtTime(0, ctx.currentTime); g.gain.linearRampToValueAtTime(0.45, ctx.currentTime + 1.2);
    s.connect(g).connect(ctx.destination); s.start();
    S.musicSrc = s; S.musicGain = g;
  } catch (e) {}
}
function musicOff() {
  if (!S.musicSrc) return;
  const ctx = S.audio, s = S.musicSrc, g = S.musicGain; S.musicSrc = null;
  g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setValueAtTime(g.gain.value, ctx.currentTime);
  g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6); s.stop(ctx.currentTime + 0.65);
}
function stopEpisodeAudio() {
  S.srcs.forEach(s => { try { s.stop(); } catch (e) {} }); S.srcs = []; S.playStart = null; S.ended = false;
}
async function playEpisode() {
  stopEpisodeAudio();
  $('endCard').classList.add('hidden');
  const ctx = audioCtx();
  if (S.paused) { S.paused = false; await ctx.resume(); }
  const [chimes, ep] = await Promise.all([buffer('chimes'), buffer('ep' + S.ep.n)]);
  const t0 = ctx.currentTime + 0.05;
  const c = ctx.createBufferSource(); const cg = ctx.createGain(); c.buffer = chimes; c.connect(cg).connect(ctx.destination); c.start(t0);
  // the chimes file is 14 s long: let it ring in, then fade under the episode's own opening
  cg.gain.setValueAtTime(0.55, t0); cg.gain.setValueAtTime(0.55, t0 + CHIME_LEAD); cg.gain.linearRampToValueAtTime(0, t0 + CHIME_LEAD + 1.2); c.stop(t0 + CHIME_LEAD + 1.3);
  const e = ctx.createBufferSource(); e.buffer = ep; e.connect(ctx.destination); e.start(t0 + CHIME_LEAD);
  S.srcs = [c, e]; S.playStart = t0 + CHIME_LEAD; S.epDur = ep.duration; S.ended = false;
}
function episodeTime() {
  if (S.playStart == null || !S.audio) return 0;
  return Math.max(0, S.audio.currentTime - S.playStart);
}

// ---------- UI ----------
function show(id) {
  ['welcome', 'episodes', 'howto', 'hud', 'menu'].forEach(s => $(s).classList.toggle('hidden', s !== id && !(id === 'menu' && s === 'hud')));
}
let toastT;
function toast(msg, ms = 3200) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms); }
function click() { sfx('button', 0.7); }

$('epList').innerHTML = EPISODES.map(e => `
  <button class="ep" data-ep="${e.n}">
    <img src="img/ep${e.n}.png" alt="" loading="lazy">
    <span><h3>${e.title}</h3><small>Episode ${e.n}</small><p>${e.text}</p></span>
  </button>`).join('');
$('epList').addEventListener('click', ev => {
  const b = ev.target.closest('.ep'); if (!b) return;
  click(); chooseEpisode(EPISODES[+b.dataset.ep - 1]);
});
$('startBtn').addEventListener('click', async () => {
  audioCtx(); click(); musicOn();
  await askMotionPermission(); // iOS needs this inside a tap
  show('episodes');
});
$('howtoGo').addEventListener('click', () => { click(); startAR(); });
$('webBtn').addEventListener('click', () => openMenu());
$('menu').addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b) return;
  const act = b.dataset.act; sfx('menu', 0.7);
  if (act === 'close') return closeMenu();
  if (act === 'choose') { closeMenu(false); return backToEpisodes(); }
  if (act === 'restart') { closeMenu(false); return S.placed ? playEpisode() : null; }
  if (act === 'move') { closeMenu(); return beginPlacing(); }
  if (act === 'help') { closeMenu(false); return showHelpInAR(); }
  if (act === 'learn') { window.open('https://www.bekindmovement.co.uk', '_blank', 'noopener'); }
});
$('againBtn').addEventListener('click', () => { click(); playEpisode(); });
$('nextBtn').addEventListener('click', () => { click(); backToEpisodes(); });
// stop taps on buttons from also counting as an AR "select" (placement)
document.querySelectorAll('#ui button, #menu, #endCard, #howto').forEach(el => el.addEventListener('beforexrselect', e => e.preventDefault()));

function openMenu() {
  sfx('menu', 0.7);
  if (S.playStart != null && !S.ended && S.audio) { S.paused = true; S.audio.suspend(); }
  $('menu').classList.remove('hidden');
}
function closeMenu(resume = true) {
  $('menu').classList.add('hidden');
  if (S.paused) { S.paused = false; if (resume) S.audio.resume(); else { stopEpisodeAudio(); S.audio.resume(); } }
}
function showHelpInAR() {
  toast(S.mode === 'cam'
    ? 'Point your phone at a table or the floor and tap to place ITSY. Drag to turn the scene, pinch to resize.'
    : S.mode === 'xr' ? 'Move your phone slowly over a table or the floor until the ring appears, then tap to place. Drag to turn, pinch to resize.'
    : 'Drag to look around, pinch or scroll to zoom.', 6000);
}

// ---------- capabilities ----------
async function detect() {
  if (navigator.xr && navigator.xr.isSessionSupported) {
    try { S.xrSupported = await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) {}
  }
  const camOK = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  S.prefMode = params.get('mode') || (S.xrSupported ? 'xr' : (camOK && mobile ? 'cam' : 'view'));
  $('modeNote').textContent = S.prefMode === 'xr' ? 'AR ready: surface tracking' : S.prefMode === 'cam' ? 'AR ready: camera mode' : 'Desktop: 3D viewer mode';
  if (S.prefMode === 'view') $('howtoText1').textContent = 'Your episode will play in 3D. Drag to look around, pinch or scroll to zoom.';
  else if (S.prefMode === 'cam') $('howtoText1').textContent = 'Point your phone at a table or the floor. Then, tap your screen to place ITSY and start the episode.';
}
async function askMotionPermission() {
  const DOE = window.DeviceOrientationEvent;
  if (S.prefMode === 'cam' && DOE && typeof DOE.requestPermission === 'function') {
    try { S.motionOK = (await DOE.requestPermission()) === 'granted'; } catch (e) { S.motionOK = false; }
  } else S.motionOK = true;
}

// ---------- episode loading ----------
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
function disposeEpisode() {
  if (!S.gltf) return;
  fit.remove(S.gltf.scene);
  S.gltf.scene.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) [].concat(o.material).forEach(m => { for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); });
  });
  S.gltf = null; S.mixer = null;
}
function loadEpisode(ep) {
  const token = ++S.loadToken;
  disposeEpisode();
  $('loading').classList.remove('hidden'); $('loadBar').style.width = '0%';
  return new Promise((resolve, reject) => {
    loader.load(`models/ep${ep.n}.glb`, gltf => {
      if (token !== S.loadToken) return;
      $('loading').classList.add('hidden');
      const root = gltf.scene;
      root.traverse(o => {
        if (o.isMesh) {
          o.castShadow = true; o.receiveShadow = false;
          if (o.isSkinnedMesh) o.frustumCulled = false; // characters walk far from their bind pose
          [].concat(o.material).forEach(m => { if (m.map) m.map.anisotropy = 4; });
        }
      });
      S.mixer = new THREE.AnimationMixer(root);
      // Blender exports one clip per animated object; they all share the episode timeline
      S.clipDur = 0;
      gltf.animations.forEach(clip => { S.mixer.clipAction(clip).play(); S.clipDur = Math.max(S.clipDur, clip.duration); });
      // fit: frame the action (where the characters go over the episode), hide far-off scenery,
      // then centre on x/z, sit on y = 0 and scale the widest side to FOOTPRINT
      const core = new THREE.Box3(), tmp = new THREE.Box3();
      for (const f of [0.2, 0.4, 0.6, 0.8, 0.999]) { // skip frame 0: some characters wait far off-set
        S.mixer.setTime(f * S.clipDur); root.updateMatrixWorld(true);
        root.traverse(o => { if (o.isSkinnedMesh) core.union(tmp.setFromObject(o, true)); });
      }
      S.mixer.setTime(0); root.updateMatrixWorld(true);
      const box = new THREE.Box3();
      if (!core.isEmpty()) {
        const cc = core.getCenter(new THREE.Vector3()), cs = core.getSize(new THREE.Vector3());
        const reach = 2.4 * Math.max(cs.x, cs.z, 1e-3) * 0.5;
        root.traverse(o => {
          if (!o.isMesh || o.isSkinnedMesh) return; // characters can start off-set; only static scenery is trimmed
          tmp.setFromObject(o); const mc = tmp.getCenter(new THREE.Vector3());
          if (Math.hypot(mc.x - cc.x, mc.z - cc.z) > reach) o.visible = false; else box.union(tmp);
        });
        box.union(core);
      } else box.setFromObject(root, true);
      const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
      const k = FOOTPRINT / Math.max(size.x, size.z);
      root.position.set(-c.x, -box.min.y, -c.z);
      fit.scale.setScalar(k);
      fit.add(root);
      const r = 0.5 * Math.hypot(size.x, size.z) * k;
      shadowCatcher.scale.setScalar(r * 1.15);
      sun.position.set(r * 0.8, r * 3, r * 1.4); sun.target.position.set(0, 0, 0);
      const sc = sun.shadow.camera; sc.left = sc.bottom = -r * 1.3; sc.right = sc.top = r * 1.3; sc.near = 0.01; sc.far = r * 8; sc.updateProjectionMatrix();
      S.gltf = gltf;
      resolve(gltf);
    }, xhr => {
      if (xhr.total) $('loadBar').style.width = (100 * xhr.loaded / xhr.total).toFixed(0) + '%';
    }, err => { $('loading').classList.add('hidden'); toast('Sorry, that episode could not load. Check your connection and try again.'); reject(err); });
  });
}

// ---------- flow ----------
function chooseEpisode(ep) {
  S.ep = ep;
  buffer('ep' + ep.n); buffer('chimes');
  if (S.mode) { // already in AR: swap the episode in place
    stopEpisodeAudio(); $('endCard').classList.add('hidden');
    show('hud');
    const wasPlaced = S.placed;
    loadEpisode(ep).then(() => { if (wasPlaced) { stage.visible = true; playEpisode(); } else beginPlacing(); });
    return;
  }
  show('howto');
}
async function startAR() {
  musicOff();
  show('hud');
  const want = S.prefMode;
  let ok = false;
  if (want === 'xr') ok = await startXR();
  if (!ok && want !== 'view') ok = await startCam();
  if (!ok) startViewer();
  loadEpisode(S.ep).then(() => { if (S.mode === 'view') { place(); } else beginPlacing(); });
}
function backToEpisodes() {
  stopEpisodeAudio(); stage.visible = false; S.placed = false; S.placing = false; reticle.visible = false;
  $('endCard').classList.add('hidden'); $('prompt').classList.add('hidden');
  show('episodes');
  // leave AR completely so the list is readable and the menu music can play
  if (S.xrSession) S.xrSession.end(); else endMode();
}
function endMode() {
  $('hud').classList.remove('catch');
  stopCam(); if (S.controls) { S.controls.dispose(); S.controls = null; }
  S.mode = null; document.body.style.background = '';
  renderer.setClearColor(0x000000, 0);
  musicOn();
}
function beginPlacing() {
  S.placing = true;
  $('prompt').classList.remove('hidden');
  $('promptText').textContent = S.mode === 'xr' ? 'Scan the surface, then tap to place' : 'Tap to Place AR';
}
function place() {
  S.placing = false; S.placed = true;
  $('prompt').classList.add('hidden'); reticle.visible = false;
  if (S.mode !== 'view') {
    stage.matrixAutoUpdate = true;
    stage.position.setFromMatrixPosition(reticle.matrix);
    // face the viewer
    const camPos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    if (S.mode === 'xr') camPos.setFromMatrixPosition(renderer.xr.getCamera().matrixWorld);
    stage.rotation.set(0, Math.atan2(camPos.x - stage.position.x, camPos.z - stage.position.z), 0);
  }
  stage.visible = true;
  if (S.playStart == null || S.ended) playEpisode();
  const tip = $('gestureTip'); tip.classList.remove('hidden'); tip.style.opacity = 1; setTimeout(() => { tip.style.opacity = 0; }, 3500);
}

// ---------- WebXR mode (Android Chrome etc.) ----------
async function startXR() {
  try {
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'], optionalFeatures: ['dom-overlay', 'local-floor'], domOverlay: { root: $('ui') },
    });
    S.xrSession = session; S.mode = 'xr'; $('hud').classList.add('catch');
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
    const viewer = await session.requestReferenceSpace('viewer');
    S.hitSource = await session.requestHitTestSource({ space: viewer });
    session.addEventListener('select', () => { if (S.placing && reticle.visible) place(); });
    session.addEventListener('end', () => {
      S.hitSource = null; S.xrSession = null; stopEpisodeAudio(); stage.visible = false; S.placed = false; S.placing = false;
      endMode(); show('episodes');
    });
    return true;
  } catch (e) {
    console.warn('WebXR AR unavailable', e); toast('Surface tracking could not start (' + (e && e.name || 'error') + '), trying camera mode.', 5000);
    return false;
  }
}

// ---------- camera mode (iPhone Safari and anything without WebXR AR) ----------
const orient = { alpha: 0, beta: 90, gamma: 0, have: false };
function onOrient(e) { if (e.alpha == null) return; orient.alpha = e.alpha; orient.beta = e.beta; orient.gamma = e.gamma; orient.have = true; }
const CAM_HEIGHT = 0.75; // assumed phone height above the surface, metres
async function startCam() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    S.camStream = stream;
    const v = $('cam'); v.srcObject = stream; v.classList.add('on'); await v.play();
    window.addEventListener('deviceorientation', onOrient);
    S.mode = 'cam'; $('hud').classList.add('catch');
    camera.position.set(0, 0, 0); camera.fov = 62; camera.updateProjectionMatrix();
    setTimeout(() => { if (!orient.have) toast('Motion sensors are off, so the scene will stay in front of you. You can still drag and pinch it.', 5000); }, 1500);
    return true;
  } catch (e) {
    console.warn('camera unavailable', e);
    toast('Camera not available (' + (e && e.name || 'error') + '), showing the 3D viewer instead. Check camera permission for this site.', 7000);
    return false;
  }
}
function stopCam() {
  if (S.camStream) { S.camStream.getTracks().forEach(t => t.stop()); S.camStream = null; }
  $('cam').classList.remove('on'); window.removeEventListener('deviceorientation', onOrient);
}
const _e = new THREE.Euler(), _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)), _z = new THREE.Vector3(0, 0, 1);
function camPoseFromOrientation() {
  if (!orient.have) { camera.quaternion.setFromEuler(new THREE.Euler(-0.55, 0, 0)); return; } // looking down at a table
  const d = THREE.MathUtils.DEG2RAD;
  const so = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * d;
  _e.set(orient.beta * d, orient.alpha * d, -orient.gamma * d, 'YXZ');
  camera.quaternion.setFromEuler(_e).multiply(_q1).multiply(_q0.setFromAxisAngle(_z, -so));
}
const _ray = new THREE.Vector3(), _hit = new THREE.Vector3();
function camReticle() {
  camera.getWorldDirection(_ray);
  let dist;
  if (_ray.y < -0.15) dist = CAM_HEIGHT / -_ray.y; else dist = 3;
  dist = Math.min(dist, 3);
  _hit.copy(_ray).multiplyScalar(dist); _hit.y = -CAM_HEIGHT;
  reticle.matrix.makeTranslation(_hit.x, _hit.y, _hit.z);
  reticle.visible = true;
}

// ---------- desktop / fallback 3D viewer ----------
function startViewer() {
  S.mode = 'view';
  document.body.style.background = 'radial-gradient(120% 90% at 50% 20%, #5cc6ef 0%, #1ea4dc 55%, #1386b8 100%)';
  camera.position.set(0, 0.38, 0.8); camera.fov = 45; camera.updateProjectionMatrix();
  S.controls = new OrbitControls(camera, canvas);
  S.controls.target.set(0, 0.12, 0); S.controls.enableDamping = true; S.controls.minDistance = 0.25; S.controls.maxDistance = 3; S.controls.maxPolarAngle = Math.PI * 0.49;
  stage.position.set(0, 0, 0); stage.rotation.set(0, 0, 0); stage.scale.setScalar(1);
}

// ---------- gestures: drag to turn, pinch to resize (AR modes) ----------
const ptrs = new Map(); let pinch0 = null, scale0 = 1, tapStart = null;
const hud = $('hud');
hud.addEventListener('pointerdown', e => {
  if (e.target.closest('button')) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 1) tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); scale0 = stage.scale.x; tapStart = null; }
});
hud.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || S.mode === 'view' || !S.placed) return;
  const p = ptrs.get(e.pointerId), dx = e.clientX - p.x;
  p.x = e.clientX; p.y = e.clientY;
  if (ptrs.size === 1) stage.rotation.y += dx * 0.012;
  else if (ptrs.size === 2 && pinch0) {
    const [a, b] = [...ptrs.values()];
    stage.scale.setScalar(THREE.MathUtils.clamp(scale0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch0, 0.3, 4));
  }
});
const up = e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch0 = null;
  if (tapStart && ptrs.size === 0) {
    const moved = Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y), dt = performance.now() - tapStart.t;
    if (moved < 20 && dt < 700 && S.placing && S.mode === 'cam' && reticle.visible) place();
    tapStart = null;
  }
};
hud.addEventListener('pointerup', up); hud.addEventListener('pointercancel', up);

// ---------- main loop ----------
function loop(t, frame) {
  if (S.mode === 'xr' && frame && S.hitSource && S.placing) {
    const ref = renderer.xr.getReferenceSpace();
    const hits = frame.getHitTestResults(S.hitSource);
    if (hits.length) {
      const pose = hits[0].getPose(ref);
      reticle.matrix.fromArray(pose.transform.matrix);
      // keep the set upright even on slightly tilted hits
      const p = new THREE.Vector3().setFromMatrixPosition(reticle.matrix); reticle.matrix.makeTranslation(p.x, p.y, p.z);
      reticle.visible = true; $('promptText').textContent = 'Tap to Place AR';
    } else reticle.visible = false;
  }
  if (S.mode === 'cam') { camPoseFromOrientation(); if (S.placing) camReticle(); }
  if (S.mode === 'view' && S.controls) S.controls.update();

  if (S.mixer) {
    const et = S.forceTime != null ? S.forceTime : episodeTime();
    S.mixer.setTime(Math.min(et, Math.max(0, S.clipDur - 1e-3)));
    if (S.playStart != null && !S.ended && S.epDur && et >= S.epDur) {
      S.ended = true; $('endCard').classList.remove('hidden');
    }
  }
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(loop);

addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
});
document.addEventListener('visibilitychange', () => {
  if (!S.audio) return;
  if (document.hidden) S.audio.suspend(); else if (!S.paused) S.audio.resume();
});

// test hooks (used for automated preview renders, harmless in production)
window.__itsy = { S, THREE, renderer, scene, camera, stage, loadEpisode, EPISODES, setTime: t => S.mixer && S.mixer.setTime(t) };
detect();
if (params.get('ep')) { const ep = EPISODES[+params.get('ep') - 1]; if (ep && params.get('mode') === 'view') { S.ep = ep; show('hud'); startViewer(); loadEpisode(ep).then(place); } }
console.log('ITSY WebAR', VERSION);

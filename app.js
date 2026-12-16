// ITSY WebAR · Be Kind Movement
// Rebuilt as an open WebAR app: WebXR hit-test on Android, camera + gyro mode on iPhone, 3D viewer on desktop.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const META = {
  1: { tint: '#ffe3c8', lesson: 'Use kind words and make someone\u2019s day.', tips: ['Be kind and make someone\u2019s day.', 'Teasing how people look can hurt. Use kind words instead.'] },
  2: { tint: '#fff1b8', lesson: 'Build people up, don\u2019t put them down.', tips: ['Be kind and build others up.', 'Pranks can upset people. Show you care instead.'] },
  3: { tint: '#ffd5d0', lesson: 'Accept each other, whatever we believe.', tips: ['Be kind and accept one another.', 'Welcome friends from every culture and faith.'] },
  4: { tint: '#dff0d6', lesson: 'Show respect and care to everyone.', tips: ['Be kind and show respect.', 'Treat everyone with care, whatever their situation.'] },
  5: { tint: '#e7defd', lesson: 'Post kindly and think before you share.', tips: ['Be kind and responsible with what you post.', 'Keep your posts positive and encouraging.'] },
  6: { tint: '#d3efff', lesson: 'Be patient and cheer each other on.', tips: ['Be kind and support others.', 'Be patient and cheer your friends on.'] },
};
const EPISODES = [
  { n: 1, title: 'Lunch Time',    text: 'An augmented reality animation to show children how teasing others about appearances can affect self-esteem.' },
  { n: 2, title: 'Sticky Note',   text: 'An augmented reality animation to show children how pranks can cause upset and embarrassment.' },
  { n: 3, title: 'Running Track', text: 'An augmented reality animation to show children how judging others’ cultural background or religious beliefs is disrespectful.' },
  { n: 4, title: 'Homelessness',  text: 'An augmented reality animation to show children how laughing at others for their different social situation is uncaring.' },
  { n: 5, title: 'Cyberbullying', text: 'An augmented reality animation to show children how cyber bullying is hurtful.' },
  { n: 6, title: 'Basketball',    text: 'An augmented reality animation to show children how intimidating another person is unhelpful and unkind.' },
];
const VERSION = '1.3.2';
const SIZES = { table: { label: 'Table', diameter: 1.0 }, floor: { label: 'Floor', diameter: 2.6 }, life: { label: 'Life size' } };
// characters that should stay hidden until a given time (seconds) in an episode
const HIDE_UNTIL = { 3: { 'Boy D': 17.0 } };
const CHILD_HEIGHT_UNITS = 19;   // a child character in the Blender scenes is ~19 units tall
const CHILD_HEIGHT_M = 1.3;      // life size: characters at real child height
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
sun.shadow.mapSize.set(2048, 2048);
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
    S.audio = window.__itsyAudio || new AC();   // the intro unlocks one on the first tap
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
// ---------- set sound: quiet ambience bed + positional spot effects from SFX_<kind>_<sec> anchors ----------
const AMB_GAIN = 0.2, SPOT_GAIN = 0.6;
function startAmbience() {
  stopAmbience();
  const ctx = audioCtx(), n = S.ep.n;
  buffer('sfx/amb' + n).then(b => {
    if (S.playStart == null || S.ep.n !== n) return;
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = b; s.loop = true; g.gain.setValueAtTime(0, ctx.currentTime); g.gain.linearRampToValueAtTime(AMB_GAIN, ctx.currentTime + 2.5);
    s.connect(g).connect(ctx.destination); s.start(); S.amb = { s, g };
  }).catch(() => {});
}
function stopAmbience() {
  if (!S.amb) return; const { s, g } = S.amb, ctx = S.audio; S.amb = null;
  g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setValueAtTime(g.gain.value, ctx.currentTime); g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.8); s.stop(ctx.currentTime + 0.85);
}
const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3();
function setP(param, v) { if (param) param.value = v; }
function updateListener() {
  if (!S.audio) return;
  const cam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  cam.updateMatrixWorld(); cam.getWorldPosition(_v); _f.set(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion())); _u.set(0, 1, 0).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
  const L = S.audio.listener;
  if (L.positionX) { setP(L.positionX, _v.x); setP(L.positionY, _v.y); setP(L.positionZ, _v.z); setP(L.forwardX, _f.x); setP(L.forwardY, _f.y); setP(L.forwardZ, _f.z); setP(L.upX, _u.x); setP(L.upY, _u.y); setP(L.upZ, _u.z); }
  else { L.setPosition(_v.x, _v.y, _v.z); L.setOrientation(_f.x, _f.y, _f.z, _u.x, _u.y, _u.z); }
}
async function playAt(name, worldPos, gain = SPOT_GAIN) {
  try {
    const ctx = audioCtx(), b = await buffer('sfx/' + name);
    const s = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.rolloffFactor = 1.1;
    const setR = 0.5 * (S.setDiameter || 1) * fit.scale.x * stage.scale.x;
    p.refDistance = Math.max(0.05, setR * 0.35); p.maxDistance = setR * 20;
    if (p.positionX) { p.positionX.value = worldPos.x; p.positionY.value = worldPos.y; p.positionZ.value = worldPos.z; } else p.setPosition(worldPos.x, worldPos.y, worldPos.z);
    g.gain.value = gain; s.buffer = b; s.playbackRate.value = 0.94 + Math.random() * 0.12;
    s.connect(g).connect(p).connect(ctx.destination); s.start();
  } catch (e) {}
}
function tickSpots() {
  if (!S.anchors || S.playStart == null || S.ended || S.paused || !S.audio) return;
  const now = S.audio.currentTime;
  for (const a of S.anchors) {
    if (now < a.next) continue;
    a.next = now + a.every * (0.6 + Math.random() * 0.8);
    if (!a.o.visible || !stage.visible) continue;
    playAt(a.kind, a.o.getWorldPosition(new THREE.Vector3()));
  }
}

// ---------- tap ITSY for a kindness tip ----------
function findSpider(root) {
  const arm = root.getObjectByName('SpiderSkeleton');
  if (!arm) return null;
  let head = null; arm.traverse(o => { if (!head && o.isBone && o.name === 'head') head = o; });
  return { node: arm, head: head || arm, base: arm.position.clone(), hopT0: -1, tip: 0 };
}
function spiderScreenHit(x, y) {
  if (!S.spider || !stage.visible) return false;
  const cam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  const p = S.spider.head.getWorldPosition(new THREE.Vector3());
  const d = p.distanceTo(cam.getWorldPosition(new THREE.Vector3()));
  p.project(cam);
  if (p.z > 1) return false;
  const sx = (p.x + 1) / 2 * innerWidth, sy = (1 - p.y) / 2 * innerHeight;
  const setR = 0.5 * (S.setDiameter || 1) * fit.scale.x * stage.scale.x;
  const radiusPx = Math.max(60, (0.12 * setR / Math.max(d, 0.05)) * innerHeight);
  return Math.hypot(x - sx, y - sy) < radiusPx;
}
function tapItsy() {
  const sp = S.spider; if (!sp) return;
  sp.hopT0 = performance.now();
  const pos = sp.head.getWorldPosition(new THREE.Vector3());
  playAt('boing', pos, 0.9); setTimeout(() => playAt('sparkle', pos, 0.7), 250);
  const tips = META[S.ep.n].tips; $('tipText').textContent = tips[sp.tip++ % tips.length];
  const c = $('tipCard'); c.classList.remove('hidden'); c.style.animation = 'none'; void c.offsetWidth; c.style.animation = '';
  clearTimeout(S.tipT); S.tipT = setTimeout(() => c.classList.add('hidden'), 4800);
}

function stopEpisodeAudio() {
  stopAmbience();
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
  if (S.anchors) for (const a of S.anchors) a.next = S.playStart + 3 + Math.random() * a.every;
  startAmbience();
}
function episodeTime() {
  if (S.playStart == null || !S.audio) return 0;
  return Math.max(0, S.audio.currentTime - S.playStart);
}

// ---------- UI ----------
function show(id) {
  if (S.audio && (id === 'episodes' || id === 'howto')) sfx('sfx/whoosh', 0.35);
  ['welcome', 'episodes', 'howto', 'hud', 'menu'].forEach(s => $(s).classList.toggle('hidden', s !== id && !(id === 'menu' && s === 'hud')));
}
let toastT;
function toast(msg, ms = 3200) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms); }
function click() { sfx('button', 0.7); }

$('epList').innerHTML = EPISODES.map(e => `
  <button class="ep" data-ep="${e.n}" style="--tint:${META[e.n].tint}" aria-label="Story ${e.n}: ${e.title}. ${e.text}">
    <span class="art"><img src="img/ep${e.n}.png" alt="" loading="lazy"><span class="num">${e.n}</span></span>
    <span class="txt"><h3>${e.title}</h3><p>${META[e.n].lesson}</p></span>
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
$('sizeBtn').addEventListener('click', e => { e.stopPropagation(); cycleSize(); });
$('menu').addEventListener('click', ev => {
  if (ev.target === $('menu')) return closeMenu();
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
$('exitAR').addEventListener('click', () => { click(); exitAR(); });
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
  S.prefMode = params.get('mode') || (S.xrSupported ? 'xr' : (camOK && mobile ? 'slam' : 'view'));
  if (S.prefMode === 'slam') loadXR8().catch(() => {}); // start fetching the tracking engine early
  $('modeNote').textContent = S.prefMode === 'xr' ? 'AR ready: surface tracking' : S.prefMode === 'slam' ? 'AR ready: world tracking' : S.prefMode === 'cam' ? 'AR ready: camera mode' : 'Desktop: 3D viewer mode';
  if (S.prefMode === 'view') $('howtoText1').textContent = 'Your episode will play in 3D. Drag to look around, pinch or scroll to zoom.';
  else if (S.prefMode === 'cam' || S.prefMode === 'slam') $('howtoText1').textContent = 'Point your phone at a table or the floor. Then, tap your screen to place ITSY and start the episode.';
}
async function askMotionPermission() {
  const DOE = window.DeviceOrientationEvent;
  const DME = window.DeviceMotionEvent;
  S.motionOK = true;
  if ((S.prefMode === 'cam' || S.prefMode === 'slam')) {
    // iOS asks once per site; both requests must sit inside the START tap
    try { if (DME && typeof DME.requestPermission === 'function') S.motionOK = (await DME.requestPermission()) === 'granted'; } catch (e) { S.motionOK = false; }
    try { if (DOE && typeof DOE.requestPermission === 'function') S.motionOK = (await DOE.requestPermission()) === 'granted' && S.motionOK; } catch (e) { S.motionOK = false; }
  }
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
      // fit: centre on the diorama base (or the whole set), sit the floor on y = 0,
      // and scale by the chosen size mode (table / floor / life size)
      S.mixer.setTime(0); root.updateMatrixWorld(true);
      let base = null; root.traverse(o => { if (!base && o.isMesh && /^SetBase/.test(o.name)) base = o; });
      const box = base ? new THREE.Box3().setFromObject(base) : new THREE.Box3().setFromObject(root, true);
      const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
      root.position.set(-c.x, -(base ? box.max.y : box.min.y), -c.z);
      root.traverse(o => { if (o.isMesh) { o.receiveShadow = !o.isSkinnedMesh; } });
      S.anchors = [];
      root.traverse(o => { const m = /^SFX_([a-z]+)_(\d+)/.exec(o.name); if (m) S.anchors.push({ o, kind: m[1], every: +m[2], next: Infinity }); });
      S.spider = findSpider(root);
      S.hide = [];
      for (const [name, t] of Object.entries(HIDE_UNTIL[ep.n] || {})) {
        const o = root.getObjectByName(name) || root.getObjectByName(name.replace(/ /g, '_'));
        if (o) S.hide.push({ o, t });
      }
      S.setDiameter = Math.max(size.x, size.z);
      shadowCatcher.visible = !base; // the diorama base takes its own shadows
      fit.add(root);
      applySize();
      S.gltf = gltf;
      resolve(gltf);
    }, xhr => {
      if (xhr.total) $('loadBar').style.width = (100 * xhr.loaded / xhr.total).toFixed(0) + '%';
    }, err => { console.warn(err); $('loading').classList.add('hidden'); toast('Sorry, that episode could not load. Check your connection and try again.'); reject(err); });
  });
}

function applySize() {
  if (!S.setDiameter) return;
  const mode = S.mode === 'view' ? 'table' : (S.size || 'floor');
  const k = mode === 'life' ? CHILD_HEIGHT_M / CHILD_HEIGHT_UNITS : SIZES[mode].diameter / S.setDiameter;
  fit.scale.setScalar(k);
  const r = 0.5 * S.setDiameter * k;
  shadowCatcher.scale.setScalar(r * 1.05);
  sun.position.set(r * 0.7, r * 2.2, r * 1.2); sun.target.position.set(0, 0, 0);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -r * 1.15; sc.right = sc.top = r * 1.15; sc.near = r * 0.05; sc.far = r * 6; sc.updateProjectionMatrix();
  sun.shadow.normalBias = 0.004 * r; sun.shadow.bias = -0.0002;
  $('sizeBtn').textContent = 'Size: ' + SIZES[mode].label;
}
function cycleSize() {
  const order = ['table', 'floor', 'life'];
  S.size = order[(order.indexOf(S.size || 'floor') + 1) % order.length];
  stage.scale.setScalar(1); applySize(); click();
  if (S.size === 'life') toast('Life size: step back and look around. Best on the floor in a clear space.', 4000);
}

async function loadWithRetry(ep) {
  for (let i = 0; i < 3; i++) {
    try { return await loadEpisode(ep); }
    catch (e) { if (i === 2) throw e; $('loadText').textContent = 'Retrying…'; await new Promise(r => setTimeout(r, 1200)); }
  }
}

// ---------- flow ----------
function chooseEpisode(ep) {
  S.ep = ep;
  buffer('ep' + ep.n); buffer('chimes');
  if (S.mode) { // already in AR: swap the episode in place
    stopEpisodeAudio(); $('endCard').classList.add('hidden');
    show('hud');
    const wasPlaced = S.placed;
    $('exitAR').classList.add('hidden');
    loadWithRetry(ep).then(() => { if (wasPlaced) { stage.visible = true; playEpisode(); } else beginPlacing(); });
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
  if (!ok && want === 'slam') ok = await startSlam();
  if (!ok && want !== 'view') ok = await startCam();
  if (!ok) startViewer();
  loadWithRetry(S.ep).then(() => { if (S.mode === 'view') { place(); } else beginPlacing(); });
}
function backToEpisodes() {
  stopEpisodeAudio(); stage.visible = false; S.placed = false; S.placing = false; reticle.visible = false;
  $('endCard').classList.add('hidden'); $('prompt').classList.add('hidden');
  show('episodes');
  // keep the AR camera and tracking running underneath: restarting the tracker is slow and was the
  // main source of episodes failing to load. "Exit AR" on the list ends it properly.
  $('exitAR').classList.toggle('hidden', !S.mode || S.mode === 'view');
  if (S.mode === 'view') endMode();
}
function exitAR() {
  $('exitAR').classList.add('hidden');
  if (S.xrSession) S.xrSession.end(); else endMode();
}
function endMode() {
  $('sizeBtn').classList.remove('hidden');
  $('hud').classList.remove('catch');
  stopSlam(); stopCam(); if (S.controls) { S.controls.dispose(); S.controls = null; }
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

// ---------- world tracking on iPhone: 8th Wall Engine (SLAM), self-hosted in vendor/8thwall ----------
// The tracker draws the camera feed on #xrcam and gives us the phone's pose every frame;
// we render ITSY on the transparent #gl canvas above it, in the same frame.
const SLAM_HEIGHT = 1.3; // starting guess only: with absolute scale the tracker measures real metres
let xr8Promise = null;
function loadXR8() {
  if (xr8Promise) return xr8Promise;
  xr8Promise = new Promise((resolve, reject) => {
    if (window.XR8) return resolve(window.XR8);
    window.addEventListener('xrloaded', () => resolve(window.XR8), { once: true });
    const s = document.createElement('script');
    s.src = 'vendor/8thwall/xr.js'; s.async = true; s.setAttribute('data-preload-chunks', 'slam');
    s.onerror = () => reject(new Error('engine download failed'));
    document.head.appendChild(s);
    setTimeout(() => reject(new Error('engine load timed out')), 45000);
  }).then(async X => { if (X.loadChunk) await X.loadChunk('slam'); return X; });
  xr8Promise.catch(() => { xr8Promise = null; });
  return xr8Promise;
}
function sizeXrCanvas() {
  const c = $('xrcam'), dpr = Math.min(devicePixelRatio, 2);
  c.width = Math.round(innerWidth * dpr); c.height = Math.round(innerHeight * dpr);
}
async function startSlam() {
  let XR8;
  $('loading').classList.remove('hidden'); $('loadText').textContent = 'Starting world tracking…'; $('loadBar').style.width = '100%';
  try { XR8 = await loadXR8(); } catch (e) { console.warn(e); $('loading').classList.add('hidden'); toast('World tracking could not load (' + e.message + '), using camera mode.', 5000); return false; }
  const c = $('xrcam'); sizeXrCanvas(); c.classList.add('on');
  renderer.setAnimationLoop(null);
  S.mode = 'slam'; $('hud').classList.add('catch'); S.slamT0 = performance.now(); S.tracking = null;
  camera.position.set(0, SLAM_HEIGHT, 0); camera.quaternion.identity();
  return new Promise(resolve => {
    let settled = false;
    const done = ok => { if (settled) return; settled = true; $('loading').classList.add('hidden'); resolve(ok); };
    XR8.XrController.configure({ scale: 'absolute', disableWorldTracking: false });
    XR8.addCameraPipelineModules([
      XR8.GlTextureRenderer.pipelineModule(),
      XR8.XrController.pipelineModule(),
      {
        name: 'itsy',
        onStart: () => { XR8.XrController.updateCameraProjectionMatrix({ origin: { x: 0, y: SLAM_HEIGHT, z: 0 }, facing: { w: 1, x: 0, y: 0, z: 0 } }); },
        onCameraStatusChange: ({ status, reason }) => {
          if (status === 'hasVideo') done(true);
          if (status === 'failed') { toast('Camera or motion access was blocked' + (reason ? ' (' + reason + ')' : '') + '. Check Settings > Safari > Camera / Motion & Orientation.', 7000); failSlam(); done(false); }
        },
        onException: e => { console.warn('XR8 exception', e); if (!settled) { failSlam(); done(false); } },
        onUpdate: ({ processCpuResult }) => {
          const r = processCpuResult && processCpuResult.reality; if (!r) return;
          if (r.position) camera.position.set(r.position.x, r.position.y, r.position.z);
          if (r.rotation) camera.quaternion.set(r.rotation.x, r.rotation.y, r.rotation.z, r.rotation.w);
          if (r.intrinsics) { camera.projectionMatrix.fromArray(r.intrinsics); camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert(); }
          S.tracking = r.trackingStatus;
        },
        onRender: () => loop(performance.now(), null),
      },
    ]);
    try { XR8.run({ canvas: c, allowedDevices: XR8.XrConfig.device().ANY }); }
    catch (e) { console.warn(e); failSlam(); done(false); }
    setTimeout(() => { if (!settled) { toast('World tracking is taking too long, using camera mode.'); failSlam(); done(false); } }, 20000);
  });
}
function failSlam() { stopSlam(); S.mode = null; }
function stopSlam() {
  if (!$('xrcam').classList.contains('on')) return;
  try { window.XR8.stop(); window.XR8.clearCameraPipelineModules(); } catch (e) {}
  $('xrcam').classList.remove('on');
  camera.fov = 60; camera.aspect = innerWidth / innerHeight; camera.position.set(0, 0, 0); camera.quaternion.identity(); camera.updateProjectionMatrix();
  renderer.setAnimationLoop(loop);
}
const _rc = new THREE.Raycaster(), _ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), _centre = new THREE.Vector2(0, 0), _gp = new THREE.Vector3();
let _hitN = 0;
function slamReticle() {
  if (S.tracking !== 'NORMAL' && performance.now() - (S.slamT0 || 0) < 12000) { reticle.visible = false; $('promptText').textContent = 'Move your phone slowly side to side…'; return; }
  if (window.XR8 && (_hitN++ % 3 === 0)) {
    try {
      const hits = window.XR8.XrController.hitTest(0.5, 0.5, ['ESTIMATED_SURFACE', 'DETECTED_SURFACE', 'FEATURE_POINT']);
      const h = hits && hits.find(h => h.position);
      if (h) { reticle.matrix.makeTranslation(h.position.x, h.position.y, h.position.z); reticle.visible = true; $('promptText').textContent = 'Tap to Place AR'; return; }
    } catch (e) {}
  } else if (reticle.visible && _hitN % 3) return;
  camera.updateMatrixWorld();
  _rc.setFromCamera(_centre, camera);
  const hit = _rc.ray.intersectPlane(_ground, _gp);
  if (hit && _gp.distanceTo(camera.position) < 6) {
    reticle.matrix.makeTranslation(_gp.x, 0, _gp.z); reticle.visible = true;
    $('promptText').textContent = 'Tap to Place AR';
  } else { reticle.visible = false; $('promptText').textContent = 'Point at the table or floor'; }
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
  camera.position.set(0, 0.85, 1.6); camera.fov = 45; camera.updateProjectionMatrix(); $('sizeBtn').classList.add('hidden');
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
    if (moved < 20 && dt < 700 && S.placing && (S.mode === 'cam' || S.mode === 'slam') && reticle.visible) place();
    else if (moved < 20 && dt < 700 && S.placed && spiderScreenHit(e.clientX, e.clientY)) tapItsy();
    tapStart = null;
  }
};
hud.addEventListener('pointerup', up); hud.addEventListener('pointercancel', up);

['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
hud.addEventListener('touchmove', e => { if (hud.classList.contains('catch')) e.preventDefault(); }, { passive: false });
let _lastTouchEnd = 0;
document.addEventListener('touchend', e => { const n = Date.now(); if (n - _lastTouchEnd < 320 && hud.classList.contains('catch')) e.preventDefault(); _lastTouchEnd = n; }, { passive: false });

canvas.addEventListener('click', e => { if (S.mode === 'view' && S.placed && spiderScreenHit(e.clientX, e.clientY)) tapItsy(); });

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
  if (S.mode === 'slam' && S.placing) slamReticle();
  if (S.mode === 'view' && S.controls) S.controls.update();

  if (S.mixer) {
    const et = S.forceTime != null ? S.forceTime : episodeTime();
    S.mixer.setTime(Math.min(et, Math.max(0, S.clipDur - 1e-3)));
    if (S.hide) for (const h of S.hide) h.o.visible = et >= h.t;
    if (S.spider) {
      const sp = S.spider, k = sp.hopT0 < 0 ? 1 : (performance.now() - sp.hopT0) / 650;
      if (k < 1) { if (!sp.hopping) { sp.base.copy(sp.node.position); sp.hopping = true; } sp.node.position.y = sp.base.y + 4.5 * Math.sin(Math.PI * k); }
      else if (sp.hopping) { sp.node.position.copy(sp.base); sp.hopping = false; }
    }
    updateListener(); tickSpots();
    if (S.playStart != null && !S.ended && S.epDur && et >= S.epDur) {
      S.ended = true; $('endCard').classList.remove('hidden');
    }
  }
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(loop);

addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  if (S.mode === 'slam') { renderer.setSize(innerWidth, innerHeight); sizeXrCanvas(); return; } // projection comes from the tracker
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

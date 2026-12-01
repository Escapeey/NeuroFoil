// HoloForge 统一 viewer：选模型 × 选特效。
// 模型（models/<id>/）不含任何特效信息；特效（effects/<id>/effect.json）由 compile.js
// 在运行时校验并编译成 shader，按表面角色（web_front/web_edge/web_back/web_gold）绑定。
// 交互移植自旧版单卡 viewer（_archive/，仅本地保留）：拖拽/滚轮/键盘/AUTO/FLIP/RESET/SAVE/GYRO/FULL。
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {compileEffect} from './effects/compile.js';

const $ = id => document.getElementById(id);
const stage = $('stage'), loading = $('loading');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEG = Math.PI / 180, YAW_MAX = 45, PITCH_MAX = 30;

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-5, 5, 5.65, -5.65, .1, 100);
camera.position.set(0, 0, 20); camera.lookAt(0, 0, 0);

let renderer, composer, bloomPass;
let root = null, face = null, uniforms = null, materials = [];
let model = null;   // {id, json, gltf, textures}
let effect = null;  // {id, json, compiled}
let modelList = [], effectList = [];
let baseHalfH = 5.65;
let dummyWhite, dummyClear;

let auto = false, flipped = false, dragging = false, gyroOn = false, gyroBase = null;
let gyroYaw = 0, gyroPitch = 0, gyroYawS = 0, gyroPitchS = 0;
let targetX = 0.025, targetY = -0.13, targetZoom = 1, rotationX = targetX, rotationY = targetY;
let last = {x: 0, y: 0}, lastTime = 0, elapsed = 0;

async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

function makeDummy(rgba) {
  const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1, THREE.RGBAFormat);
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  t.userData.shared = true;
  return t;
}

// ---------- 特效 ----------

// 特效的 bloom 与强度滑杆由特效包定义（label/min/max/default/format）
function applyEffectUI(c) {
  bloomPass.strength = c.bloom.strength;
  bloomPass.radius = c.bloom.radius;
  bloomPass.threshold = c.bloom.threshold;
  const it = c.intensity, slider = $('foil');
  $('foil-label').textContent = it.label;
  slider.min = it.min; slider.max = it.max; slider.value = it.default;
  updateFoilOutput();
}

async function loadEffect(id) {
  const json = await fetchJSON(`/effects/${id}/effect.json`);
  if (json.id !== id) throw Error(`effect.json 的 id "${json.id}" 与文件夹 "${id}" 不一致`);
  const compiled = compileEffect(json); // 校验失败会抛 EffectError（.errors 逐条原因）
  const prev = effect;
  effect = {id, json, compiled};
  applyEffectUI(compiled);
  if (model) {
    try { rebuildMaterials(); }
    catch (err) {
      // 绑定失败回滚到旧特效：画面、滑杆、下拉框保持一致，不留半坏状态（v0.1.2）
      effect = prev;
      if (prev) { applyEffectUI(prev.compiled); rebuildMaterials(); }
      throw err;
    }
  }
  $('effect-name').textContent = compiled.name + (compiled.nameEn ? ' · ' + compiled.nameEn : '');
  $('effect-desc').textContent = compiled.description;
  $('effect-select').value = id;
  updateHash();
}

function updateFoilOutput() {
  const it = effect?.compiled.intensity;
  const v = Number($('foil').value);
  $('foil-value').value = it?.format === 'number' ? v.toFixed(2) : Math.round(v * 100) + '%';
}

// ---------- 模型 ----------

async function loadModel(id) {
  const json = await fetchJSON(`/models/${id}/model.json`);
  if (json.schema !== 1 || json.id !== id) throw Error(`model.json 契约不符（schema=1 且 id="${id}"）`);
  const base = `/models/${id}/`;
  const gltf = await new GLTFLoader().loadAsync(base + (json.geometry?.file ?? 'card.glb'));
  const textures = await loadLayers(json, base);
  disposeModel();
  model = {id, json, gltf, textures};
  root = new THREE.Group();
  root.add(gltf.scene);
  scene.add(root);
  // 表面角色属于模型，先固化到 mesh.userData：GLB 材质名只在首次绑定时可读，
  // 之后 mesh.material 会被特效材质替换（v0.1.2：修复切特效后二次绑定读不到角色）。
  gltf.scene.traverse(ob => {
    if (!ob.isMesh) return;
    const n = ob.material?.name;
    ob.userData.surface = n === 'web_front' ? 'front' : n === 'web_back' ? 'back' : n === 'web_gold' ? 'gold' : 'edge';
  });
  baseHalfH = (json.geometry?.height ?? 9.45) * 0.6;
  rebuildMaterials();
  // 视差与安全区属于"这张卡是什么"，随模型走
  const px = json.parallax ?? {}, sa = json.safeArea ?? {};
  uniforms.uScale.value = px.subjectScale ?? 1.12;
  uniforms.uDepth.value = px.subjectDepth ?? 0.4;
  uniforms.uBgDepth.value = px.backgroundDepth ?? -0.25;
  uniforms.uSafeScale.value = sa.scale ?? 1;
  uniforms.uSafeOffset.value.set(...(sa.offset ?? [0, 0]));
  uniforms.uBackPrint.value = json.backPrint ? 1 : 0;
  syncParallaxSliders();
  // 身份信息
  document.title = (json.title || id) + ' — HoloForge';
  $('card-title').textContent = json.title || id;
  $('subtitle').textContent = json.subtitle || 'COLLECTIBLE CARD';
  $('edition').textContent = json.edition || '';
  $('collection').textContent = json.collection || '';
  $('model-select').value = id;
  resize();
  updateHash();
  window.__holo = {...window.__holo, ready: true, modelId: id, effectId: effect?.id, renderer, root, uniforms, reset};
}

async function loadLayers(json, base) {
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  const out = {};
  for (const name of ['subject', 'background', 'text', 'lineart', 'back', 'frame']) {
    const rel = json.layers?.[name];
    if (!rel) {
      // 流水线保证 subject/background/text/lineart/back 必有；frame 可选。
      // [交接局部补丁] 本交付模型不含文字层：text 缺省时回退全透明 dummyClear，
      // front 的 text 合成 mix(col,text.rgb,text.a) 因 a=0 成为恒等。其余与 HEAD 一致。
      if (name === 'frame' || name === 'text') { out[name] = dummyClear; continue; }
      if (name === 'lineart') { out[name] = dummyWhite; continue; }
      throw Error(`model.json 缺少必需图层 "${name}"`);
    }
    const t = await loader.loadAsync(base + rel);
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = maxAniso;
    out[name] = t;
  }
  return out;
}

function disposeModel() {
  if (!model) return;
  if (root) scene.remove(root);
  model.gltf.scene.traverse(ob => { if (ob.isMesh) ob.geometry.dispose(); });
  for (const t of Object.values(model.textures)) if (!t.userData.shared) t.dispose();
  root = null; face = null;
}

// ---------- 编译产物 → 材质绑定 ----------

function rebuildMaterials() {
  if (!model || !effect) return;
  materials.forEach(m => m.dispose());
  const c = effect.compiled;
  // 切特效时保留当前视差滑杆值；首次绑定用 model.json 的视差/安全区。
  const px = model.json.parallax ?? {}, sa = model.json.safeArea ?? {}, prev = uniforms;
  uniforms = {
    tSubject: {value: model.textures.subject},
    tBackground: {value: model.textures.background},
    tText: {value: model.textures.text},
    tLine: {value: model.textures.lineart},
    tBack: {value: model.textures.back},
    tFrame: {value: model.textures.frame},
    uTime: {value: 0},
    uFoil: {value: Number($('foil').value)},
    uView: {value: new THREE.Vector3(0, 0, 1)},
    uScale: {value: prev ? prev.uScale.value : px.subjectScale ?? 1.12},
    uDepth: {value: prev ? prev.uDepth.value : px.subjectDepth ?? 0.4},
    uBgDepth: {value: prev ? prev.uBgDepth.value : px.backgroundDepth ?? -0.25},
    uSafeScale: {value: sa.scale ?? 1},
    uSafeOffset: {value: new THREE.Vector2(...(sa.offset ?? [0, 0]))},
    uBackPrint: {value: model.json.backPrint ? 1 : 0},
  };
  const frontMat = new THREE.ShaderMaterial({uniforms, vertexShader: c.vertex, fragmentShader: c.front, side: THREE.FrontSide});
  const edgeMat = new THREE.ShaderMaterial({uniforms, vertexShader: c.vertex, fragmentShader: c.edge});
  const backMat = new THREE.ShaderMaterial({uniforms, vertexShader: c.vertex, fragmentShader: c.back});
  const goldMat = new THREE.MeshBasicMaterial({color: new THREE.Color(...c.gold)});
  materials = [frontMat, edgeMat, backMat, goldMat];
  face = null;
  model.gltf.scene.traverse(ob => {
    if (!ob.isMesh) return;
    const role = ob.userData.surface; // loadModel 时从 GLB 材质名固化，切特效不丢失
    if (role === 'front') { ob.material = frontMat; face = ob; }
    else if (role === 'back') ob.material = backMat;
    else if (role === 'gold') ob.material = goldMat;
    else ob.material = edgeMat;
  });
  if (!face) throw Error('模型缺少 web_front 材质（表面角色契约见 docs/architecture.md）');
}

// ---------- 渲染器 / 相机 ----------

function setupRenderer() {
  renderer = new THREE.WebGLRenderer({antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance'});
  renderer.setClearColor(0xffffff, 1);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 1;
  stage.append(renderer.domElement);
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  bloomPass = new UnrealBloomPass(new THREE.Vector2(720, 1000), .18, .35, 1.0);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  dummyWhite = makeDummy([255, 255, 255, 255]);
  dummyClear = makeDummy([0, 0, 0, 0]);
}

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h || !renderer) return;
  const aspect = w / h, halfH = baseHalfH / targetZoom;
  camera.left = -halfH * aspect; camera.right = halfH * aspect;
  camera.top = halfH; camera.bottom = -halfH;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
}

// ---------- 视角 / 交互（移植旧 viewer） ----------

function setAuto(value) {
  auto = value;
  $('auto').setAttribute('aria-pressed', String(auto));
  $('auto').textContent = auto ? 'PAUSE' : 'AUTO';
}

function reset() {
  targetX = .025; targetY = -.13; targetZoom = 1;
  flipped = false; setAuto(false); gyroBase = null;
  $('flip').textContent = 'FLIP'; $('view-label').textContent = 'FRONT';
  resize();
}

function flip() {
  flipped = !flipped; setAuto(false);
  targetY = flipped ? Math.PI : 0; targetX = 0;
  $('flip').textContent = flipped ? 'FRONT' : 'FLIP';
  $('view-label').textContent = flipped ? 'BACK' : 'FRONT';
}

// 陀螺仪 = "卡贴在玻璃上"：画面不动，设备倾斜驱动虚拟视角 uView（箔面/扫光/闪星/视差都吃它）。
// 启用时重新归零，1.5° 死区杀掉 MEMS 抖动。
function orientRel(e) {
  const a = (screen.orientation && screen.orientation.angle) || 0, b = e.beta - gyroBase.b, g = e.gamma - gyroBase.g;
  if (a === 90) return {y: -b, p: g};
  if (a === 180) return {y: -g, p: -b};
  if (a === 270) return {y: b, p: -g};
  return {y: g, p: b};
}
const deadzone = v => Math.abs(v) < 1.5 ? 0 : v - Math.sign(v) * 1.5;
function onOrient(e) {
  if (!gyroOn || e.beta == null || e.gamma == null) return;
  if (!gyroBase) gyroBase = {b: e.beta, g: e.gamma};
  const r = orientRel(e);
  gyroYaw = THREE.MathUtils.clamp(deadzone(r.y), -YAW_MAX, YAW_MAX);
  gyroPitch = THREE.MathUtils.clamp(deadzone(r.p), -PITCH_MAX, PITCH_MAX);
}
function note(msg, ok) {
  const n = $('gyro-note');
  if (!msg) { n.hidden = true; n.textContent = ''; }
  else { n.hidden = false; n.textContent = msg; n.style.color = ok ? '#1a7f37' : '#9b1c1c'; }
}
function pickNote(msg) {
  const n = $('pick-note');
  if (!msg) { n.hidden = true; n.textContent = ''; }
  else { n.hidden = false; n.textContent = msg; }
}
function setGyro(v) {
  const btn = $('gyro'), fg = $('fs-gyro');
  const sync = on => {
    btn.setAttribute('aria-pressed', String(on)); btn.textContent = on ? 'GYRO ON' : 'GYRO';
    fg.setAttribute('aria-pressed', String(on)); fg.textContent = on ? 'GYRO ON' : 'GYRO';
  };
  const off = () => {
    gyroOn = false; gyroBase = null; gyroYaw = gyroPitch = gyroYawS = gyroPitchS = 0;
    window.removeEventListener('deviceorientation', onOrient); sync(false);
  };
  if (!v) { off(); note(''); return; }
  const start = () => {
    gyroOn = true; gyroBase = null; gyroYaw = gyroPitch = gyroYawS = gyroPitchS = 0; setAuto(false);
    targetY = flipped ? Math.PI : 0; targetX = 0;
    window.addEventListener('deviceorientation', onOrient); sync(true);
    const probe = () => { clearTimeout(timer); if (gyroOn) note('SENSOR OK · tilt the phone to steer the card', true); };
    const timer = setTimeout(() => { if (gyroOn) note('GYRO ON but no sensor events · secure context=' + window.isSecureContext + ' · browsers require HTTPS (or localhost) for motion sensors; use Chrome, not an in-app browser'); }, 1500);
    window.addEventListener('deviceorientation', probe, {once: true});
  };
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function')
    DeviceOrientationEvent.requestPermission().then(s => {
      if (s === 'granted') start();
      else { btn.textContent = 'GYRO N/A'; note('Motion permission ' + s + ' · allow Motion & Orientation access for this site, then press GYRO again'); }
    }).catch(err => { btn.textContent = 'GYRO N/A'; note('Motion permission error: ' + (err && err.message || err)); });
  else if ('DeviceOrientationEvent' in window) start();
  else {
    btn.textContent = 'GYRO N/A';
    note(window.isSecureContext
      ? 'This browser exposes no DeviceOrientationEvent API · open the link in Chrome/Edge instead of an in-app/scanner browser'
      : 'Not a secure context (' + location.protocol + '). Chrome hides the motion sensor API on plain http://LAN-IP · open the https:// address (accept the certificate warning) or http://127.0.0.1');
  }
}

function syncParallaxSliders() {
  for (const [id, name, label] of [['scale', 'uScale', 'scale-value'], ['depth', 'uDepth', 'depth-value'], ['bg-depth', 'uBgDepth', 'bg-depth-value']]) {
    $(id).value = uniforms[name].value;
    $(label).value = Number(uniforms[name].value).toFixed(2);
  }
}

function setupControls() {
  $('foil').addEventListener('input', () => { uniforms.uFoil.value = Number($('foil').value); updateFoilOutput(); });
  for (const [id, name, label] of [['scale', 'uScale', 'scale-value'], ['depth', 'uDepth', 'depth-value'], ['bg-depth', 'uBgDepth', 'bg-depth-value']]) {
    $(id).addEventListener('input', () => { uniforms[name].value = Number($(id).value); $(label).value = Number($(id).value).toFixed(2); });
  }
  const yaw = $('yaw'), pitch = $('pitch');
  const applyView = () => {
    setAuto(false); if (gyroOn) setGyro(false);
    targetY = (flipped ? Math.PI : 0) + Number(yaw.value) * DEG;
    targetX = Number(pitch.value) * DEG;
  };
  for (const [input, out] of [[yaw, 'yaw-value'], [pitch, 'pitch-value']])
    input.addEventListener('input', () => { applyView(); $(out).value = input.value + '°'; });

  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    dragging = true; setAuto(false); if (gyroOn) setGyro(false);
    last = {x: e.clientX, y: e.clientY};
    stage.setPointerCapture(e.pointerId); stage.focus({preventScroll: true});
  });
  stage.addEventListener('pointermove', e => {
    if (!dragging) return;
    const base = flipped ? Math.PI : 0;
    targetY = THREE.MathUtils.clamp(targetY + (e.clientX - last.x) * .006, base - .65, base + .65);
    targetX = THREE.MathUtils.clamp(targetX + (e.clientY - last.y) * .005, -.43, .43);
    last = {x: e.clientX, y: e.clientY};
  });
  const up = () => { dragging = false; };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('lostpointercapture', up);
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    targetZoom = THREE.MathUtils.clamp(targetZoom - e.deltaY * .001, .82, 1.18);
    resize();
  }, {passive: false});
  stage.addEventListener('keydown', e => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'f', 'F', 'r', 'R'].includes(e.key)) { e.preventDefault(); setAuto(false); }
    if (e.key === 'ArrowLeft') targetY -= .07;
    if (e.key === 'ArrowRight') targetY += .07;
    if (e.key === 'ArrowUp') targetX -= .06;
    if (e.key === 'ArrowDown') targetX += .06;
    if (e.key.toLowerCase() === 'f') flip();
    if (e.key.toLowerCase() === 'r') reset();
    const base = flipped ? Math.PI : 0;
    targetY = THREE.MathUtils.clamp(targetY, base - .65, base + .65);
    targetX = THREE.MathUtils.clamp(targetX, -.43, .43);
  });
  $('auto').onclick = () => { if (flipped) flip(); setAuto(!auto); };
  $('flip').onclick = flip;
  $('reset').onclick = reset;
  $('gyro').onclick = () => setGyro(!gyroOn);

  const display = stage.parentElement;
  $('full').onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else (display.requestFullscreen ? display.requestFullscreen() : Promise.reject(Error('Fullscreen API unavailable')))
      .catch(err => note('Fullscreen blocked: ' + (err && err.message || err)));
  };
  $('fs-exit').onclick = () => document.exitFullscreen();
  $('fs-gyro').onclick = () => setGyro(!gyroOn);
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    $('full').setAttribute('aria-pressed', String(on));
    $('full').textContent = on ? 'EXIT FULL' : 'FULL';
    resize();
  });
  $('save').onclick = () => {
    try {
      composer.render();
      const a = document.createElement('a');
      a.download = `${model?.json.title || model?.id || 'card'}-${effect?.id || 'holo'}.png`;
      a.href = renderer.domElement.toDataURL('image/png');
      a.click();
    } catch { $('save').textContent = 'RETRY'; }
  };

  $('model-select').addEventListener('change', async () => {
    const id = $('model-select').value;
    loading.hidden = false; loading.textContent = 'LOADING';
    try { await loadModel(id); pickNote(''); loading.hidden = true; }
    catch (err) {
      console.error(err);
      $('model-select').value = model?.id ?? '';
      pickNote('模型加载失败：' + err.message);
      loading.hidden = true;
    }
  });
  $('effect-select').addEventListener('change', async () => {
    const id = $('effect-select').value;
    try { await loadEffect(id); pickNote(''); }
    catch (err) {
      console.error(err);
      $('effect-select').value = effect?.id ?? '';
      pickNote(err.errors ? '特效编译失败：' + err.errors.join('；') : '特效切换失败：' + err.message);
    }
  });
}

function updateHash() {
  if (model && effect) history.replaceState(null, '', `#${model.id}/${effect.id}`);
}

function animate(now) {
  const dt = Math.min((now - lastTime) / 1000, .1) || 0;
  lastTime = now;
  if (!document.hidden) elapsed += dt;
  if (auto) { targetY = Math.sin(elapsed * .65) * .38; targetX = Math.sin(elapsed * .85) * .12; }
  const ease = reduced ? 1 : 1 - Math.exp(-dt * 8);
  rotationX += (targetX - rotationX) * ease;
  rotationY += (targetY - rotationY) * ease;
  root.rotation.set(rotationX, rotationY, 0);
  root.updateMatrixWorld(true);
  const yd = gyroOn ? Math.round(THREE.MathUtils.clamp(gyroYawS, -YAW_MAX, YAW_MAX)) : Math.round(THREE.MathUtils.clamp((targetY - (flipped ? Math.PI : 0)) / DEG, -YAW_MAX, YAW_MAX));
  const xd = gyroOn ? Math.round(THREE.MathUtils.clamp(gyroPitchS, -PITCH_MAX, PITCH_MAX)) : Math.round(THREE.MathUtils.clamp(targetX / DEG, -PITCH_MAX, PITCH_MAX));
  if (document.activeElement !== $('yaw')) { $('yaw').value = String(yd); $('yaw-value').value = yd + '°'; }
  if (document.activeElement !== $('pitch')) { $('pitch').value = String(xd); $('pitch-value').value = xd + '°'; }
  if (gyroOn) {
    gyroYawS += (gyroYaw - gyroYawS) * ease;
    gyroPitchS += (gyroPitch - gyroPitchS) * ease;
    const y = gyroYawS * DEG, p = gyroPitchS * DEG;
    uniforms.uView.value.set(-Math.sin(y), Math.sin(p), Math.cos(y) * Math.cos(p)).normalize();
  } else {
    uniforms.uView.value.copy(camera.position).applyMatrix4(new THREE.Matrix4().copy(root.matrixWorld).invert()).normalize();
  }
  uniforms.uTime.value = reduced && !auto ? 0 : elapsed;
  composer.render();
}

// ---------- 启动 ----------

async function init() {
  setupRenderer();
  const [mi, ei] = await Promise.all([fetchJSON('/models/index.json'), fetchJSON('/effects/index.json')]);
  modelList = mi.models ?? []; effectList = ei.effects ?? [];
  if (!modelList.length) throw Error('没有可用模型 —— 先运行 python pipeline/build.py');
  if (!effectList.length) throw Error('没有可用特效 —— 需要 effects/<id>/effect.json');
  for (const m of modelList) {
    const o = document.createElement('option');
    o.value = m.id; o.textContent = `${m.title || m.id}（${m.id}）`;
    $('model-select').append(o);
  }
  for (const x of effectList) {
    const o = document.createElement('option');
    o.value = x.id; o.textContent = `${x.name || x.id}（${x.id}）`;
    $('effect-select').append(o);
  }
  // URL hash 直达：#<model>/<effect>
  const [hm, he] = location.hash.slice(1).split('/');
  const mid = modelList.some(m => m.id === hm) ? hm : modelList[0].id;
  const eid = effectList.some(x => x.id === he) ? he : effectList[0].id;
  await loadEffect(eid);
  await loadModel(mid);
  setupControls();
  new ResizeObserver(resize).observe(stage);
  resize();
  loading.remove();
  renderer.setAnimationLoop(animate);
}

init().catch(error => {
  console.error(error);
  loading.hidden = false;
  loading.textContent = 'VIEWER UNAVAILABLE\n' + error.message;
  loading.setAttribute('role', 'alert');
  window.__holo = {ready: false, error: error.message};
});
// 平面卡「原样贴面」浏览器回归（v0.4.0）。
// 要证明的不是「看起来差不多」，而是：FOIL=0 时卡面像素 == 原图像素经过渲染链的闭式变换，
// 且转视角也不漂移（无视差）；FOIL>0 时特效确实叠得上去。
// 渲染链：贴图 NoColorSpace → 片元 pow(col,2.2) → NoToneMapping → sRGB 编码，
// 所以期望值 = sRGB_encode((v/255)^2.2)，而不是 v 本身（暗部本来就会压暗，全项目一致）。
// 运行：node tests/flat-viewer.test.mjs   （需要系统 Chrome；找不到则自动跳过）
// 自起 demo 服务（PORT=4185）与 Chrome，结束后全部回收。
import {spawn} from 'node:child_process';
import {access, mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 4185;
const sleep = ms => new Promise(r => setTimeout(r, ms));

try { await access(CHROME); } catch {
  console.log('跳过：未找到系统 Chrome（' + CHROME + '）');
  process.exit(0);
}

async function packs(dir, file) {
  const names = (await readdir(path.join(ROOT, dir), {withFileTypes: true}))
    .filter(d => d.isDirectory()).map(d => d.name).sort();
  const out = [];
  for (const id of names) {
    try {
      const doc = JSON.parse(await readFile(path.join(ROOT, dir, id, file), 'utf8'));
      if (doc.schema === 1 && (doc.id ?? id) === id) out.push({id, ...doc});
    } catch { /* 忽略不合规目录 */ }
  }
  return out;
}
const models = await packs('models', 'model.json');
const effects = await packs('effects', 'effect.json');
const flat = models.filter(m => m.flat === true);
const layered = models.find(m => m.flat !== true);
if (!flat.length) { console.log('跳过：models/ 里没有平面卡'); process.exit(0); }
if (!effects.length || !layered) { console.error('需要至少一个特效与一张分层卡'); process.exit(1); }

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.error(`  FAIL ${name}${extra ? '\n       ' + extra : ''}`); }
};

const tmp = await mkdtemp(path.join(tmpdir(), 'holo-flat-'));
const server = spawn(process.execPath, [path.join(ROOT, 'demo', 'server.mjs')], {
  env: {...process.env, PORT: String(PORT), HOST: '127.0.0.1'},
  stdio: ['ignore', 'pipe', 'pipe'],
});
let chrome = null, ws = null;
const killer = setTimeout(() => { console.error('FAIL 总超时（180s）'); cleanup().then(() => process.exit(1)); }, 180000);

async function cleanup() {
  clearTimeout(killer);
  try { if (ws && ws.readyState === 1) await send('Browser.close').catch(() => {}); } catch { /* 忽略 */ }
  try { ws?.close(); } catch { /* 忽略 */ }
  try { chrome?.kill(); } catch { /* 忽略 */ }
  try { server.kill(); } catch { /* 忽略 */ }
  await sleep(300);
  await rm(tmp, {recursive: true, force: true}).catch(() => {});
}

let base = null;
server.stdout.on('data', d => {
  const m = String(d).match(/(https?):\/\/127\.0\.0\.1:(\d+)/);
  if (m && Number(m[2]) === PORT) base = `${m[1]}://127.0.0.1:${PORT}`;
});
server.stderr.on('data', d => process.stderr.write('[server] ' + d));
for (let i = 0; i < 100 && !base; i++) await sleep(100);
if (!base) { console.error('FAIL demo 服务未就绪'); await cleanup(); process.exit(1); }

chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'profile')}`,
  '--use-angle=swiftshader', '--hide-scrollbars', '--window-size=1200,900',
  '--ignore-certificate-errors', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  'about:blank',
], {stdio: 'ignore'});
let dbgPort = null;
for (let i = 0; i < 150 && !dbgPort; i++) {
  await sleep(100);
  try { dbgPort = Number((await readFile(path.join(tmp, 'profile', 'DevToolsActivePort'), 'utf8')).split('\n')[0]); } catch { /* 还没写出 */ }
}
if (!dbgPort) { console.error('FAIL Chrome DevTools 端口未就绪'); await cleanup(); process.exit(1); }

const ver = await (await fetch(`http://127.0.0.1:${dbgPort}/json/version`)).json();
ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(Error('CDP WebSocket 连接失败')); });
let seq = 0;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const {res, rej} = pending.get(m.id); pending.delete(m.id);
    m.error ? rej(Error(m.error.message)) : res(m.result);
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push(m.params.args.map(a => a.value ?? a.description ?? '').join(' '));
  }
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, {res, rej});
  ws.send(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}));
});
const {targetId} = await send('Target.createTarget', {url: 'about:blank'});
const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
await send('Runtime.enable', {}, sessionId);
await send('Page.enable', {}, sessionId);
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}, sessionId);
  if (r.exceptionDetails) throw Error('页面求值异常：' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
  return r.result.value;
};

// 拖滑杆（真实 input 事件），等缓动收敛
const slide = (id, value) => evaluate(`(() => {
  const el = document.getElementById(${JSON.stringify(id)});
  el.value = String(${value}); el.dispatchEvent(new Event('input'));
  return el.value;
})()`);
const settle = () => sleep(900);

// 像素探针：把「发布出来的 background.png 的解码像素」与「WebGL canvas 的像素」在同一批采样点上比对。
// 采样点由正面 mesh 的 uv→局部坐标仿射映射 + 相机投影算出，所以卡片在画面里多大、转多少度都对得上。
const PROBE = `(async () => {
  const h = window.__holo;
  const doc = await (await fetch('/models/' + h.modelId + '/model.json')).json();
  const [W, H] = doc.size;
  const img = new Image();
  img.src = '/models/' + h.modelId + '/' + doc.layers.background;
  await img.decode();
  const sc = document.createElement('canvas'); sc.width = W; sc.height = H;
  const sctx = sc.getContext('2d', {willReadFrequently: true});
  sctx.drawImage(img, 0, 0);
  const src = sctx.getImageData(0, 0, W, H).data;
  const gl = h.renderer.domElement;
  const rc = document.createElement('canvas'); rc.width = gl.width; rc.height = gl.height;
  const rctx = rc.getContext('2d', {willReadFrequently: true});
  rctx.drawImage(gl, 0, 0);
  const out = rctx.getImageData(0, 0, rc.width, rc.height).data;

  let front = null;
  h.root.traverse(ob => { if (ob.isMesh && ob.userData.surface === 'front') front = ob; });
  if (!front) return {error: '找不到正面 mesh'};
  front.updateWorldMatrix(true, false);
  const pos = front.geometry.attributes.position, uv = front.geometry.attributes.uv;
  const b = {u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity};
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i), v = uv.getY(i), x = pos.getX(i), y = pos.getY(i);
    b.u0 = Math.min(b.u0, u); b.u1 = Math.max(b.u1, u);
    b.v0 = Math.min(b.v0, v); b.v1 = Math.max(b.v1, v);
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x);
    b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
  }
  const px = u => b.x0 + (u - b.u0) / (b.u1 - b.u0) * (b.x1 - b.x0);
  // glTF 约定 v=0 在卡面顶部（pipeline/geometry.py _uv），所以 v 与 y 反向
  const py = v => b.y1 - (v - b.v0) / (b.v1 - b.v0) * (b.y1 - b.y0);
  let residual = 0;
  for (let i = 0; i < pos.count; i++) {
    residual = Math.max(residual, Math.abs(px(uv.getX(i)) - pos.getX(i)), Math.abs(py(uv.getY(i)) - pos.getY(i)));
  }
  const z = pos.getZ(0);
  const enc = c => {
    const l = Math.pow(c / 255, 2.2);
    const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 0.41666) - 0.055;
    return Math.round(255 * Math.max(0, Math.min(1, s)));
  };
  const median = (cx, cy, ch) => {
    const v = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = Math.min(rc.width - 1, Math.max(0, cx + dx)), y = Math.min(rc.height - 1, Math.max(0, cy + dy));
      v.push(out[(y * rc.width + x) * 4 + ch]);
    }
    return v.sort((a, b) => a - b)[4];
  };
  // 只取「源图 5×5 邻域是纯色」的采样点：卡面在画布上是缩小的，GPU 会做 mipmap 过滤，
  // 一个画布像素本来就覆盖好几个源像素；在纯色区里过滤不改变颜色，比对才是逐值严格的。
  const uniform = (sx, sy) => {
    for (let ch = 0; ch < 3; ch++) {
      let lo = 255, hi = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = Math.min(W - 1, Math.max(0, sx + dx)), y = Math.min(H - 1, Math.max(0, sy + dy));
        const v = src[(y * W + x) * 4 + ch];
        lo = Math.min(lo, v); hi = Math.max(hi, v);
      }
      if (hi - lo > 2) return false;
    }
    return true;
  };
  const samples = [];
  let maxDev = 0, sum = 0, n = 0;
  for (const fy of [0.06, 0.2, 0.34, 0.48, 0.62, 0.76, 0.9]) for (const fx of [0.08, 0.24, 0.4, 0.56, 0.72, 0.88]) {
    const sx = Math.round(fx * (W - 1)), sy = Math.round(fy * (H - 1));
    if (!uniform(sx, sy)) continue;
    const p = front.position.clone();
    p.set(px(sx / (W - 1)), py(sy / (H - 1)), z);   // 图片第 0 行 → glTF v=0（顶点着色器再翻一次喂给 flipY 贴图）
    front.localToWorld(p); p.project(h.camera);
    const cx = Math.round((p.x * 0.5 + 0.5) * gl.width), cy = Math.round((0.5 - p.y * 0.5) * gl.height);
    if (cx < 2 || cy < 2 || cx > rc.width - 3 || cy > rc.height - 3) continue;
    const got = [0, 1, 2].map(ch => median(cx, cy, ch));
    const exp = [0, 1, 2].map(ch => enc(src[(sy * W + sx) * 4 + ch]));
    const dev = Math.max(...got.map((g, i) => Math.abs(g - exp[i])));
    maxDev = Math.max(maxDev, dev); sum += dev; n++;
    samples.push({sx, sy, got, exp, dev});
  }
  return {residual, maxDev, meanDev: n ? sum / n : null, n, samples, canvas: [gl.width, gl.height]};
})()`;

try {
  const card = flat[0];
  console.log(`平面卡像素回归：${card.id}（${base}）`);
  await send('Page.navigate', {url: `${base}/#${card.id}/${effects[0].id}`}, sessionId);
  let ready = null;
  for (let i = 0; i < 150; i++) {
    await sleep(200);
    ready = await evaluate('window.__holo ? {ready: window.__holo.ready, error: window.__holo.error ?? null} : null');
    if (ready) break;
  }
  ok('平面卡首屏加载 ready', ready?.ready === true, ready?.error ?? 'window.__holo 未出现');
  if (!ready?.ready) throw Error('首屏未就绪');

  const ui = await evaluate(`(() => {
    const ids = ['scale', 'depth', 'bg-depth'];
    const u = window.__holo.uniforms;
    return {
      disabled: ids.map(i => document.getElementById(i).disabled),
      greyed: ids.map(i => document.getElementById(i).closest('label').classList.contains('is-flat')),
      parallax: [u.uScale.value, u.uDepth.value, u.uBgDepth.value],
      safe: [u.uSafeScale.value, u.uSafeOffset.value.x, u.uSafeOffset.value.y],
    };
  })()`);
  ok('视差三滑杆已禁用', ui.disabled.every(Boolean), JSON.stringify(ui.disabled));
  ok('视差三滑杆置灰', ui.greyed.every(Boolean), JSON.stringify(ui.greyed));
  ok('视差 uniform 恒等 (1,0,0)', JSON.stringify(ui.parallax) === '[1,0,0]', JSON.stringify(ui.parallax));
  ok('安全区 uniform 恒等', JSON.stringify(ui.safe) === '[1,0,0]', JSON.stringify(ui.safe));

  await slide('foil', 0); await slide('yaw', 0); await slide('pitch', 0); await settle();
  const still = await evaluate(PROBE);
  ok('uv→坐标映射是仿射的（探针自检）', !still.error && still.residual < 1e-4, still.error ?? `残差 ${still.residual}`);
  ok('采样点足够（≥12）', still.n >= 12, `n=${still.n}`);
  ok('FOIL=0：卡面 = 原图（闭式变换 ±2）', still.maxDev <= 2,
     `最大偏差 ${still.maxDev}/255，均值 ${still.meanDev?.toFixed(2)}；` +
     JSON.stringify((still.samples ?? []).filter(s => s.dev > 2).slice(0, 3)));

  await slide('yaw', 22); await slide('pitch', -8); await settle();
  const tilted = await evaluate(PROBE);
  ok('转视角不漂移（无视差，±4 容重采样）', tilted.maxDev <= 4,
     `最大偏差 ${tilted.maxDev}/255；` + JSON.stringify((tilted.samples ?? []).filter(s => s.dev > 4).slice(0, 3)));

  await slide('yaw', 0); await slide('pitch', 0); await slide('foil', 1); await settle();
  const foiled = await evaluate(PROBE);
  ok('FOIL=1：特效确实叠上去了（均值偏差 > 3）', foiled.meanDev > 3, `均值偏差 ${foiled.meanDev?.toFixed(2)}`);

  // 切到分层卡后滑杆必须恢复可用（置灰只跟 model.json.flat 走）
  const back = await evaluate(`(async () => {
    const sel = document.getElementById('model-select');
    sel.value = ${JSON.stringify(layered.id)}; sel.dispatchEvent(new Event('change'));
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      await new Promise(r => setTimeout(r, 80));
      if (window.__holo?.modelId === ${JSON.stringify(layered.id)})
        return ['scale', 'depth', 'bg-depth'].map(i => document.getElementById(i).disabled);
    }
    return null;
  })()`);
  ok(`切回分层卡 ${layered.id} 后滑杆恢复`, Array.isArray(back) && back.every(v => v === false), JSON.stringify(back));

  const shaderErrors = consoleErrors.filter(t => /Shader Error|invalid number|program not valid/i.test(t));
  ok('全程无 shader 编译错误', shaderErrors.length === 0, shaderErrors.slice(0, 2).join('\n'));
} catch (err) {
  fail++; console.error('FAIL 测试执行异常：' + err.message);
} finally {
  await cleanup();
}
console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
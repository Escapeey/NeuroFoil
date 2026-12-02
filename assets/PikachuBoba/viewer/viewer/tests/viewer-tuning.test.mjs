// 实时调参面板回归测试（v0.3.0）。
// 覆盖：面板随特效显隐、滑条拖动 → 防抖重编译 → shader 字面量真实变化、
// FOIL 滑杆不被重置、环带/辉光滑条、恢复默认、复制参数、全程无 shader 错误。
// 运行：node tests/viewer-tuning.test.mjs   （需要系统 Chrome；找不到则自动跳过）
// 依赖：Node ≥ 22（内置 WebSocket）。自起 demo 服务（PORT=4181）与 Chrome，结束后全部回收。
import {spawn} from 'node:child_process';
import {access, mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 4181;
const sleep = ms => new Promise(r => setTimeout(r, ms));

try { await access(CHROME); } catch {
  console.log('跳过：未找到系统 Chrome（' + CHROME + '）');
  process.exit(0);
}

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.error(`  FAIL ${name}${extra ? '\n       ' + extra : ''}`); }
};

const tmp = await mkdtemp(path.join(tmpdir(), 'holo-tuning-'));
const server = spawn(process.execPath, [path.join(ROOT, 'demo', 'server.mjs')], {
  env: {...process.env, PORT: String(PORT), HOST: '127.0.0.1'},
  stdio: ['ignore', 'pipe', 'pipe'],
});
let chrome = null, ws = null;
const killer = setTimeout(() => { console.error('FAIL 总超时（120s）'); cleanup().then(() => process.exit(1)); }, 120000);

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
    m.error ? rej(Error((cmdOf.get(m.id) ?? '?') + ' → ' + m.error.message)) : res(m.result);
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push(m.params.args.map(a => a.value ?? a.description ?? '').join(' '));
  }
};
const cmdOf = new Map();
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, {res, rej}); cmdOf.set(id, method);
  ws.send(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}));
});
const {targetId} = await send('Target.createTarget', {url: 'about:blank'});
const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
await send('Runtime.enable', {}, sessionId);
await send('Page.enable', {}, sessionId);
await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]}, sessionId);
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}, sessionId);
  if (r.exceptionDetails) throw Error('页面求值异常：' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
  return r.result.value;
};

// 页面内探针
const panelState = () => evaluate(`({
  hidden: document.getElementById('tuning').hidden,
  cls: document.body.classList.contains('tuning-open'),
  sliders: document.querySelectorAll('#tuning-sliders input').length,
  freq: Number(document.getElementById('tuning-frequency')?.value ?? NaN),
})`);
const layoutState = () => evaluate(`(() => {
  const inputs = [...document.querySelectorAll('#tuning-sliders input')];
  const stage = document.getElementById('stage').getBoundingClientRect();
  return {cls: document.body.classList.contains('tuning-open'), vh: innerHeight,
    stageTop: stage.top, stageBottom: stage.bottom,
    firstTop: inputs[0].getBoundingClientRect().top,
    lastBottom: inputs[inputs.length - 1].getBoundingClientRect().bottom};
})()`);
const frontShader = () => evaluate(`(() => {
  let s = '';
  window.__holo.root.traverse(ob => { if (ob.isMesh && ob.material?.fragmentShader?.includes('tSubject')) s = ob.material.fragmentShader; });
  return s;
})()`);
const frontFoil = () => evaluate(`(() => {
  let v = null;
  window.__holo.root.traverse(ob => { if (ob.isMesh && ob.material?.uniforms?.uFoil) v = ob.material.uniforms.uFoil.value; });
  return v;
})()`);
const setSlider = (id, v) => evaluate(`(() => {
  const el = document.getElementById(${JSON.stringify(id)});
  el.value = String(${v}); el.dispatchEvent(new Event('input'));
  return el.value;
})()`);
const switchModel = id => evaluate(`(async () => {
  const want = ${JSON.stringify(id)};
  const n0 = document.getElementById('pick-note'); n0.hidden = true; n0.textContent = '';
  const sel = document.getElementById('model-select');
  sel.value = want; sel.dispatchEvent(new Event('change'));
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    await new Promise(r => setTimeout(r, 80));
    const note = document.getElementById('pick-note');
    if (!note.hidden && note.textContent) return {ok: false, reason: note.textContent};
    if (window.__holo?.modelId === want) return {ok: true};
  }
  return {ok: false, reason: '超时（15s）'};
})()`);
const presetState = () => evaluate(`({
  preset: window.__holo?.preset ?? null,
  knee: Number(document.getElementById('tuning-knee')?.value ?? NaN),
  freq: Number(document.getElementById('tuning-frequency')?.value ?? NaN),
  ramp: JSON.parse(document.getElementById('tuning-json').value).foil.ramp,
  note: document.getElementById('tuning-note').textContent,
})`);
const switchEffect = id => evaluate(`(async () => {
  const sel = document.getElementById('effect-select');
  sel.value = ${JSON.stringify(id)}; sel.dispatchEvent(new Event('change'));
  const t0 = Date.now();
  while (Date.now() - t0 < 10000) {
    await new Promise(r => setTimeout(r, 80));
    const note = document.getElementById('pick-note');
    if (!note.hidden && note.textContent) return {ok: false, reason: note.textContent};
    if (sel.value === ${JSON.stringify(id)} && document.getElementById('effect-name').textContent) return {ok: true};
  }
  return {ok: false, reason: '超时（10s）'};
})()`);

try {
  console.log(`调参面板回归（${base}）`);
  await send('Page.navigate', {url: `${base}/#mega-diancie/voronoi-laser`}, sessionId);
  let ready = null;
  for (let i = 0; i < 150; i++) {
    await sleep(200);
    ready = await evaluate('window.__holo ? {ready: window.__holo.ready, error: window.__holo.error ?? null} : null');
    if (ready) break;
  }
  ok('首屏加载 ready', ready?.ready === true, ready?.error ?? 'window.__holo 未出现');
  if (!ready?.ready) throw Error('首屏未就绪，终止');

  let st = await panelState();
  ok('voronoi-laser 面板可见', st.hidden === false);
  ok('滑条数量 ≥ 8（field 6 + 环带 2 + 浓度 + 辉光）', st.sliders >= 8, '实际 ' + st.sliders);
  ok('frequency 滑条初值 = 包默认 0.3', Math.abs(st.freq - 0.3) < 1e-9, '实际 ' + st.freq);
  const lay = await layoutState();
  ok('单屏模式：渲染区与全部滑条同屏（无需滚页）',
    lay.cls && lay.stageTop >= 0 && lay.stageBottom <= lay.vh + 1 && lay.firstTop >= 0 && lay.lastBottom <= lay.vh + 1,
    JSON.stringify(lay));

  const sw1 = await switchEffect('classic-holo');
  ok('切到 classic-holo 成功', sw1.ok, sw1.reason);
  st = await panelState();
  ok('非 voronoi 场面板隐藏且退出单屏模式', st.hidden === true && st.cls === false);
  const sw2 = await switchEffect('voronoi-laser');
  ok('切回 voronoi-laser 成功', sw2.ok, sw2.reason);
  st = await panelState();
  ok('切回后面板恢复且参数重置为包默认', st.hidden === false && st.cls === true && Math.abs(st.freq - 0.3) < 1e-9, JSON.stringify(st));

  await setSlider('foil', 0.9);
  const shader0 = await frontShader();
  await setSlider('tuning-frequency', 1.2);
  await sleep(600); // 防抖 60ms + 重编译
  const shader1 = await frontShader();
  ok('拖 frequency → shader 重编译（含 a*1.2 字面量）', shader1.includes('a*1.2') && shader1 !== shader0);
  ok('调参不重置 FOIL（滑杆 0.9）', await evaluate(`Number(document.getElementById('foil').value)`) === 0.9);
  ok('调参不重置 FOIL（材质 uFoil 0.9）', Math.abs((await frontFoil()) - 0.9) < 1e-9);

  await setSlider('tuning-bandWidth', 0.4);
  await sleep(600);
  const shader2 = await frontShader();
  ok('拖环带宽度 → ramp 字面量变化', shader2 !== shader1 && shader2.includes('a*1.2'));

  await setSlider('tuning-bloom', 0.6);
  await sleep(600);
  const snippet = JSON.parse(await evaluate(`document.getElementById('tuning-json').value`));
  ok('拖辉光 → 参数 JSON bloom.strength=0.6', Math.abs(snippet.bloom.strength - 0.6) < 1e-9);

  await evaluate(`document.getElementById('tuning-reset').click()`);
  await sleep(600);
  st = await panelState();
  const shader3 = await frontShader();
  ok('恢复默认 → frequency 回 0.3 且 shader 复原', Math.abs(st.freq - 0.3) < 1e-9 && shader3.includes('a*0.3'));
  ok('恢复默认不动 FOIL', Math.abs((await frontFoil()) - 0.9) < 1e-9);

  await evaluate(`document.getElementById('tuning-copy').click()`);
  await sleep(200);
  const copyState = await evaluate(`({
    json: document.getElementById('tuning-json').value,
    note: document.getElementById('tuning-note').textContent,
  })`);
  ok('复制参数 → JSON 含 field 且提示非空', copyState.json.includes('"frequency"') && copyState.note.length > 0, copyState.note);

  // ---------- 模型 × 特效预设（v0.5.0） ----------
  console.log('\n本卡预设');
  let ps = await presetState();
  ok('超级蒂安希没有预设（出厂包）', ps.preset === null && Math.abs(ps.knee - 0.55) < 1e-9, JSON.stringify(ps.preset) + ' knee=' + ps.knee);

  const sm1 = await switchModel('pikachu-boba');
  ok('切到皮卡丘成功', sm1.ok, sm1.reason);
  ps = await presetState();
  ok('皮卡丘自动套用本卡预设', ps.preset === 'pikachu-boba/voronoi-laser', String(ps.preset));
  ok('预设 knee = 0.55（v0.5.3 用户回调，与包同值）', Math.abs(ps.knee - 0.55) < 1e-9, '实际 ' + ps.knee);
  ok('预设 frequency 仍 0.3', Math.abs(ps.freq - 0.3) < 1e-9, '实际 ' + ps.freq);
  ok('预设环带色停 = 收窄后的六色光谱（v0.5.3）',
    JSON.stringify(ps.ramp.map(s => s[0])) === JSON.stringify([0, 0.5919, 0.6156, 0.662, 0.7082, 0.7556, 0.802, 0.8482, 0.8719, 1]),
    JSON.stringify(ps.ramp.map(s => s[0])));
  ok('预设环带首尾色 = 高饱和青 / 绿（v0.5.2）',
    ps.ramp[2][1] === '#00d0ff' && ps.ramp.at(-3)[1] === '#22e63c', JSON.stringify([ps.ramp[2], ps.ramp.at(-3)]));
  ok('微颗粒噪波进了 shader（noise(uv*140.)*0.07）', (await frontShader()).includes('noise(uv*140.0)*0.07'));
  ok('环带形状仍可解（CENTER/WIDTH 滑条还在）',
    await evaluate(`!!document.getElementById('tuning-bandCenter') && !!document.getElementById('tuning-bandWidth')`));
  ok('提示写明预设出处', ps.note.includes('presets/pikachu-boba/voronoi-laser.json'), ps.note);
  ok('预设环带位置真的进了 shader（0.5919）', (await frontShader()).includes('0.5919'));

  await setSlider('tuning-knee', 0.3);
  await sleep(600);
  ok('在预设之上还能继续调参', Math.abs((await presetState()).knee - 0.3) < 1e-9);
  await evaluate(`document.getElementById('tuning-reset').click()`);
  await sleep(600);
  ps = await presetState();
  ok('恢复默认 → knee 回本卡预设 0.55（不是刚拖的 0.3）', Math.abs(ps.knee - 0.55) < 1e-9, '实际 ' + ps.knee);
  // knee 已与包同值，"回的是预设不是包"改由环带位置证明
  ok('恢复默认 → 环带回预设 0.5919（不是包的 0.67）', Math.abs(ps.ramp[1][0] - 0.5919) < 1e-9, '实际 ' + ps.ramp[1][0]);
  ok('恢复默认的提示指向预设', ps.note.includes('已恢复本卡预设'), ps.note);

  const sm2 = await switchModel('mega-diancie');
  ok('切回超级蒂安希成功', sm2.ok, sm2.reason);
  ps = await presetState();
  ok('切回后预设撤销，参数回出厂 0.55', ps.preset === null && Math.abs(ps.knee - 0.55) < 1e-9, JSON.stringify(ps.preset) + ' knee=' + ps.knee);
  ok('切回后环带回到出厂位置',
    JSON.stringify(ps.ramp.map(s => s[0])) === JSON.stringify([0, 0.67, 0.7296, 0.7892, 0.8488, 0.915, 1]),
    JSON.stringify(ps.ramp.map(s => s[0])));
  const sw3 = await switchEffect('classic-holo');
  ok('皮卡丘之外的卡切特效仍正常', sw3.ok, sw3.reason);
  const sw4 = await switchEffect('voronoi-laser');
  ok('切回镭射晶格仍正常', sw4.ok, sw4.reason);
  ok('来回切特效后仍是出厂 0.55', Math.abs((await presetState()).knee - 0.55) < 1e-9);

  const shaderErrors = consoleErrors.filter(t => /Shader Error|invalid number|program not valid/i.test(t));
  ok('全程无 shader 编译错误', shaderErrors.length === 0, shaderErrors.slice(0, 2).join('\n'));
} catch (err) {
  fail++; console.error('FAIL 测试执行异常：' + err.message);
} finally {
  await cleanup();
}
console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
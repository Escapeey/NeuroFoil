// 模型 × 特效「切换」回归测试（v0.1.2）。
// 背景：v0.1.1 的无头截图只覆盖「刷新直达」路径；v0.1.2 的 bug（切特效后 rebuildMaterials
// 读不到表面角色）只在「已加载后再切换」时出现。本测试用 CDP 驱动系统 Chrome 无头浏览器，
// 真实点击下拉框切换，覆盖二次绑定路径。
// 运行：node tests/viewer-switch.test.mjs   （需要系统 Chrome；找不到则自动跳过）
// 依赖：Node ≥ 22（内置 WebSocket）。自起 demo 服务（PORT=4179）与 Chrome，结束后全部回收。
import {spawn} from 'node:child_process';
import {access, mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 4179;
const sleep = ms => new Promise(r => setTimeout(r, ms));

try { await access(CHROME); } catch {
  console.log('跳过：未找到系统 Chrome（' + CHROME + '）');
  process.exit(0);
}

// 从磁盘读模型/特效清单（与 compile 测试同源，不依赖网络）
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
if (!models.length || !effects.length) { console.error('models/ 或 effects/ 为空'); process.exit(1); }

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.error(`  FAIL ${name}${extra ? '\n       ' + extra : ''}`); }
};

const tmp = await mkdtemp(path.join(tmpdir(), 'holo-switch-'));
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

// --- 等 demo 服务就绪，从启动输出拿协议（有证书 https，新克隆 http） ---
let base = null;
server.stdout.on('data', d => {
  const m = String(d).match(/(https?):\/\/127\.0\.0\.1:(\d+)/);
  if (m && Number(m[2]) === PORT) base = `${m[1]}://127.0.0.1:${PORT}`;
});
server.stderr.on('data', d => process.stderr.write('[server] ' + d));
for (let i = 0; i < 100 && !base; i++) await sleep(100);
if (!base) { console.error('FAIL demo 服务未就绪'); await cleanup(); process.exit(1); }

// --- 起 Chrome 无头 + CDP ---
chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=0`, `--user-data-dir=${path.join(tmp, 'profile')}`,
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

// --- 页面内操作：真实触发下拉框 change，轮询完成/失败标志 ---
const switchEffect = id => evaluate(`(async () => {
  const want = ${JSON.stringify(id)};
  const n0 = document.getElementById('pick-note'); n0.hidden = true; n0.textContent = '';
  const sel = document.getElementById('effect-select');
  sel.value = want; sel.dispatchEvent(new Event('change'));
  const t0 = Date.now();
  while (Date.now() - t0 < 10000) {
    await new Promise(r => setTimeout(r, 80));
    const note = document.getElementById('pick-note');
    if (!note.hidden && note.textContent) return {ok: false, reason: note.textContent};
    const name = document.getElementById('effect-name').textContent;
    if (sel.value === want && name.startsWith(${JSON.stringify(effects.find(e => e.id === id).name)})) {
      let front = 0;
      window.__holo.root.traverse(ob => {
        if (ob.isMesh && ob.material?.fragmentShader?.includes('tSubject')) front++;
      });
      if (front > 0) return {ok: true, front};
    }
  }
  return {ok: false, reason: '超时（10s）'};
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

try {
  console.log(`切换矩阵：${models.length} 模型 × ${effects.length} 特效（${base}）`);
  await send('Page.navigate', {url: `${base}/#${models[0].id}/${effects[0].id}`}, sessionId);
  let ready = null;
  for (let i = 0; i < 150; i++) {
    await sleep(200);
    ready = await evaluate('window.__holo ? {ready: window.__holo.ready, error: window.__holo.error ?? null} : null');
    if (ready) break;
  }
  ok('首屏加载 ready', ready?.ready === true, ready?.error ?? 'window.__holo 未出现');
  if (!ready?.ready) throw Error('首屏未就绪，终止矩阵');

  for (const m of models) {
    if (m.id !== models[0].id) {
      const r = await switchModel(m.id);
      ok(`切模型 → ${m.id}`, r.ok, r.reason);
      if (!r.ok) continue;
    }
    for (const e of effects) {
      const r = await switchEffect(e.id);
      ok(`${m.id} × ${e.id}`, r.ok, r.reason);
    }
  }
  const shaderErrors = consoleErrors.filter(t => /Shader Error|invalid number|program not valid/i.test(t));
  ok('全程无 shader 编译错误', shaderErrors.length === 0, shaderErrors.slice(0, 2).join('\n'));
} catch (err) {
  fail++; console.error('FAIL 测试执行异常：' + err.message);
} finally {
  await cleanup();
}
console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
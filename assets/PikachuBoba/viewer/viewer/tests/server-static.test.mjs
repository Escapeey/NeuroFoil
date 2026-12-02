// demo 静态服务回归（v0.3.3）。
// 背景：server.mjs 的静态兜底服务整个 demo/ 目录，只挡了点号开头的路径段，于是
// `GET /certs/key.pem` 会 200 返回本地 HTTPS 私钥。绑 127.0.0.1 时只有本机能拿；
// 一旦 HOST 指向局域网网卡（手机/热点访问），同网段任何设备都能下载这把私钥。
// 本测试自起服务（PORT=4183，HOST=127.0.0.1），断言 certs/ 全路径 403 且响应体不含私钥材料，
// 同时确认 viewer 页面、node_modules 里的 three.js、两个实时索引与模型数据仍正常服务。
// 运行：node tests/server-static.test.mjs   （纯 Node，不需要 Chrome）
import {spawn} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4183;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
};

const server = spawn(process.execPath, [path.join(ROOT, 'demo', 'server.mjs')], {
  env: {...process.env, PORT: String(PORT), HOST: '127.0.0.1'},
  stdio: ['ignore', 'pipe', 'pipe'],
});
const killer = setTimeout(() => { console.error('FAIL 总超时（60s）'); server.kill(); process.exit(1); }, 60000);

// 服务就绪：读它自己打印的 scheme（certs/ 存在 → https，新克隆 → http）
let base = null, log = '';
server.stdout.on('data', d => {
  log += d;
  const m = log.match(/(https?):\/\/127\.0\.0\.1:(\d+)/);
  if (m && Number(m[2]) === PORT) base = `${m[1]}://127.0.0.1:${PORT}`;
});
server.stderr.on('data', d => { log += d; });
for (let i = 0; i < 100 && !base; i++) await sleep(50);
if (!base) { console.error('FAIL demo 服务未就绪：' + log); clearTimeout(killer); server.kill(); process.exit(1); }

const tls = base.startsWith('https');
const client = tls ? https : http;
const get = url => new Promise((res, rej) => {
  const req = client.get(base + url, tls ? {rejectUnauthorized: false} : {}, r => {
    const chunks = [];
    r.on('data', c => chunks.push(c));
    r.on('end', () => res({code: r.statusCode, type: r.headers['content-type'] || '', body: Buffer.concat(chunks).toString('utf8')}));
  });
  req.on('error', rej);
  req.setTimeout(8000, () => req.destroy(Error('请求超时 ' + url)));
});

console.log(`demo 静态服务回归（${base}，certs ${existsSync(path.join(ROOT, 'demo', 'certs', 'key.pem')) ? '存在' : '缺省'}）`);

// --- 1. 私钥/证书绝不对外（本版本修的洞）---
console.log('\n[1] certs/ 拒绝服务');
for (const url of ['/certs/key.pem', '/certs/cert.pem', '/certs/', '/certs', '/certs/sub/key.pem']) {
  const r = await get(url);
  ok(`${url} → 403`, r.code === 403, `实际 ${r.code}`);
}
const key = await get('/certs/key.pem');
ok('响应体不含私钥材料', !/PRIVATE KEY|BEGIN RSA/.test(key.body), key.body.slice(0, 60));

// --- 2. 绕过路径同样被挡（URL 归一化 / 百分号编码 / 点号段）---
console.log('\n[2] 绕过尝试');
const bypass = [
  ['/models/../certs/key.pem', 'URL 归一化后落回 certs/'],
  ['/effects/../certs/cert.pem', 'URL 归一化后落回 certs/'],
  ['/certs%2Fkey.pem', '百分号编码斜杠（decode 后判定）'],
  ['/models/..%2f..%2fREADME.md', '编码斜杠穿越（decode 后属点号段）'],
  ['/models/..%2f..%2fcerts%2fkey.pem', '编码斜杠穿越指向私钥'],
  ['/.git/config', '点号开头目录'],
  ['/certs/./key.pem', '中间点号段'],
];
for (const [url, why] of bypass) {
  const r = await get(url);
  ok(`${url} → 403（${why}）`, r.code === 403, `实际 ${r.code}`);
}
// %2e%2e 在 URL 解析阶段就被当作双点段归一化（早于 decodeURIComponent），
// 因此 /%2e%2e/README.md 等价于 /README.md —— 服务的是 demo/README.md，没有越界。
const norm = await get('/%2e%2e/README.md');
const plain = await get('/README.md');
ok('/%2e%2e/README.md 归一化为 /README.md（仍是 demo/ 内文件）',
  norm.code === 200 && norm.body === plain.body && norm.body.startsWith('# demo'),
  `${norm.code} / ${plain.code}，首行 ${norm.body.split('\n')[0]}`);

// --- 3. 正常服务不受影响 ---
console.log('\n[3] 正常路径仍可用');
const home = await get('/');
ok('/ → 200 html', home.code === 200 && home.type.includes('text/html'), `${home.code} ${home.type}`);
ok('/ 是 viewer 页面（含 GYRO 按钮）', home.body.includes('id="gyro"'), `body ${home.body.length} 字节`);
const three = await get('/node_modules/three/build/three.module.js');
ok('/node_modules/three/build/three.module.js → 200 js', three.code === 200 && three.type.includes('javascript'), `${three.code} ${three.type}`);
const compile = await get('/src/effects/compile.js');
ok('/src/effects/compile.js → 200 js', compile.code === 200 && compile.type.includes('javascript'), `${compile.code} ${compile.type}`);
const mi = await get('/models/index.json');
let models = null; try { models = JSON.parse(mi.body); } catch { /* 下面断言 */ }
ok('/models/index.json → 200 schema 1', mi.code === 200 && models?.schema === 1, `${mi.code}`);
ok('模型索引含 mega-diancie', !!models?.models?.some(m => m.id === 'mega-diancie'), JSON.stringify(models?.models?.map(m => m.id)));
const ei = await get('/effects/index.json');
let effects = null; try { effects = JSON.parse(ei.body); } catch { /* 下面断言 */ }
ok('/effects/index.json → 200 schema 1', ei.code === 200 && effects?.schema === 1, `${ei.code}`);
ok('特效索引含 voronoi-laser', !!effects?.effects?.some(e => e.id === 'voronoi-laser'), JSON.stringify(effects?.effects?.map(e => e.id)));
const card = await get('/models/mega-diancie/model.json');
let doc = null; try { doc = JSON.parse(card.body); } catch { /* 下面断言 */ }
ok('/models/mega-diancie/model.json → 200 schema 1', card.code === 200 && doc?.schema === 1, `${card.code}`);
const pi = await get('/presets/index.json');
let presets = null; try { presets = JSON.parse(pi.body); } catch { /* 下面断言 */ }
ok('/presets/index.json → 200 schema 1', pi.code === 200 && presets?.schema === 1, `${pi.code}`);
ok('预设索引含 pikachu-boba × voronoi-laser',
  !!presets?.presets?.some(p => p.model === 'pikachu-boba' && p.effect === 'voronoi-laser'),
  JSON.stringify(presets?.presets));
const preset = await get('/presets/pikachu-boba/voronoi-laser.json');
let presetDoc = null; try { presetDoc = JSON.parse(preset.body); } catch { /* 下面断言 */ }
// 只验"服务的是磁盘上那份真文件"，不写死调参数值 —— 否则每次调观感都要改这条静态服务测试
const presetFile = JSON.parse(readFileSync(path.join(ROOT, 'presets', 'pikachu-boba', 'voronoi-laser.json'), 'utf8'));
ok('/presets/pikachu-boba/voronoi-laser.json → 200 json 且与磁盘逐字一致',
  preset.code === 200 && preset.type.includes('json') && JSON.stringify(presetDoc) === JSON.stringify(presetFile),
  `${preset.code} knee=${presetDoc?.foil?.field?.knee}`);
const noPreset = await get('/presets/mega-diancie/voronoi-laser.json');
ok('没有预设的组合 → 404（viewer 靠索引而不是探测）', noPreset.code === 404, `实际 ${noPreset.code}`);
const missing = await get('/definitely-not-here.png');
ok('未知路径 → 404', missing.code === 404, `实际 ${missing.code}`);

clearTimeout(killer);
server.kill();
await sleep(150);
console.log(`\n静态服务回归 ${pass}/${pass + fail}${fail ? ' — FAIL' : ' — OK'}`);
process.exit(fail ? 1 : 0);
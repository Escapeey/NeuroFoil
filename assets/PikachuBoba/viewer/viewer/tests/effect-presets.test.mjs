// 模型 × 特效预设回归（v0.5.0）—— 纯 Node，不需要浏览器。
// 预设是第三样东西：模型不含特效信息、特效包不含模型信息，presets/<model>/<effect>.json 把两者绑在一起。
// 这里证明三件事：合并语义正确、每份预设合并后能编译、皮卡丘那份就是用户回传的参数字面值。
// 运行：node tests/effect-presets.test.mjs
import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileEffect, mergeEffectPatch} from '../demo/src/effects/compile.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJSON = async (...p) => JSON.parse(await readFile(path.join(ROOT, ...p), 'utf8'));

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.error(`  FAIL ${name}${extra ? '\n       ' + extra : ''}`); }
};
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want),
  `得到 ${JSON.stringify(got)}，期望 ${JSON.stringify(want)}`);

// ---------- 1. 合并语义 ----------
console.log('合并语义');
{
  const base = {id: 'x', a: {keep: 1, over: 2}, arr: [1, 2, 3], untouched: {deep: {v: 7}}};
  const patch = {a: {over: 9, add: 3}, arr: [9]};
  const out = mergeEffectPatch(base, patch);
  eq('对象递归合并：未点名的键保留', out.a, {keep: 1, over: 9, add: 3});
  eq('数组整体替换（不逐元素合并）', out.arr, [9]);
  eq('完全未触及的子树原样保留', out.untouched, {deep: {v: 7}});
  eq('base 不被改动（别的卡还要用原样的包）', base.a, {keep: 1, over: 2});
  eq('base 的数组也不被改动', base.arr, [1, 2, 3]);
  out.untouched.deep.v = 99;
  eq('结果与 base 不共享引用', base.untouched.deep.v, 7);
  out.arr.push(4);
  eq('结果与 patch 不共享引用', patch.arr, [9]);
  eq('空预设 = 原包', mergeEffectPatch(base, {}), base);
  eq('标量覆盖对象', mergeEffectPatch({a: {b: 1}}, {a: 5}).a, 5);
  eq('对象覆盖标量', mergeEffectPatch({a: 5}, {a: {b: 1}}).a, {b: 1});
}

// ---------- 2. 磁盘上的每份预设 ----------
console.log('\n已发布预设');
const presetDir = path.join(ROOT, 'presets');
const modelDirs = (await readdir(presetDir, {withFileTypes: true}).catch(() => [])).filter(d => d.isDirectory());
ok('至少发布了一份预设', modelDirs.length >= 1);
let count = 0;
for (const dir of modelDirs) {
  const model = dir.name;
  const modelDoc = await readJSON('models', model, 'model.json').catch(() => null);
  ok(`${model}: 预设指向真实存在的模型`, modelDoc !== null);
  for (const file of (await readdir(path.join(presetDir, model))).filter(f => f.endsWith('.json')).sort()) {
    const id = file.slice(0, -'.json'.length);
    const tag = `${model}/${id}`;
    const patch = await readJSON('presets', model, file);
    const pack = await readJSON('effects', id, 'effect.json').catch(() => null);
    ok(`${tag}: 预设指向真实存在的特效包`, pack !== null);
    if (!pack) continue;
    ok(`${tag}: id 与特效一致（防止贴错包）`, patch.id === undefined || patch.id === id, `patch.id=${patch.id}`);
    const merged = mergeEffectPatch(pack, patch);
    let compiled = null, error = null;
    try { compiled = compileEffect(merged); } catch (e) { error = e.errors?.join('；') ?? e.message; }
    ok(`${tag}: 合并后能编译`, compiled !== null, error ?? '');
    ok(`${tag}: 预设确实改写了包（不是空转）`, JSON.stringify(merged) !== JSON.stringify(pack));
    // 预设没点名的顶层键必须原样来自包 —— 用户回传的 JSON 通常只有 foil/bloom
    for (const key of Object.keys(pack)) {
      if (key in patch) continue;
      eq(`${tag}: 未点名的 ${key} 原样保留`, merged[key], pack[key]);
    }
    count++;
  }
}
ok('预设总数 ≥ 1', count >= 1, `count=${count}`);

// ---------- 3. 皮卡丘那份 ----------
// field / opacity / bloom 仍是用户回传的字面值；phase 与 ramp 在 v0.5.1 按「A 微颗粒 + B 连续光谱」改过，
// 六个色相的饱和度在 v0.5.2 推回原色档（中饱和版 overlay 在浅蓝卡面上发白）；
// v0.5.3 用户在手机上把 knee 调回 0.55、环带收窄到 0.5919–0.8719（带宽 0.28）。
// 注意：knee 现在与出厂包同值，"预设是否生效"要靠 ramp 位置与 phase 噪波来判别。
console.log('\n皮卡丘 × 镭射晶格');
{
  const patch = await readJSON('presets', 'pikachu-boba', 'voronoi-laser.json');
  const pack = await readJSON('effects', 'voronoi-laser', 'effect.json');
  const merged = mergeEffectPatch(pack, patch);
  eq('knee = 0.55（v0.5.3 用户手机上回调）', merged.foil.field.knee, 0.55);
  eq('环带色停 = 六色连续光谱（v0.5.3 收窄后的位置）',
    merged.foil.ramp.map(s => s[0]), [0, 0.5919, 0.6156, 0.662, 0.7082, 0.7556, 0.802, 0.8482, 0.8719, 1]);
  eq('六色色相 = 高饱和光谱（v0.5.2：中饱和版在浅蓝底上发白，已换掉）',
    merged.foil.ramp.slice(2, -2).map(s => s[1]),
    ['#00d0ff', '#0030ff', '#8a00e6', '#ff0048', '#ffa800', '#22e63c']);
  eq('环带起止 = 用户手机上定的 0.5919 / 0.8719（带宽 0.28）',
    [merged.foil.ramp[1][0], merged.foil.ramp.at(-2)[0]], [0.5919, 0.8719]);
  eq('微颗粒：noiseScale 140 / noiseAmount 0.07 / offset −0.035',
    merged.foil.phase, {stretch: 1, noiseScale: 140, noiseAmount: 0.07, offset: -0.035});
  eq('frequency 仍 0.3（超大单环不变）', merged.foil.field.frequency, 0.3);
  eq('viewShift 仍 0.89', merged.foil.field.viewShift, 0.89);
  eq('opacity 满浓度', merged.foil.opacity, {subject: 1, background: 1, frame: 1});
  eq('bloom 0.3 / 0.4 / 1.0', merged.bloom, {strength: 0.3, radius: 0.4, threshold: 1});
  ok('预设没写 glints —— 闪星/扫光仍来自包', JSON.stringify(merged.glints) === JSON.stringify(pack.glints));
  ok('预设没写 back —— 卡背仍来自包', JSON.stringify(merged.back) === JSON.stringify(pack.back));

  // 别的卡不受影响：没有预设就是出厂包
  const other = await readdir(path.join(presetDir, 'mega-diancie')).catch(() => []);
  ok('超级蒂安希没有 voronoi-laser 预设', !other.includes('voronoi-laser.json'));
  eq('超级蒂安希仍是出厂 knee 0.55', pack.foil.field.knee, 0.55);
  eq('出厂环带位置未被预设动过', pack.foil.ramp.map(s => s[0]), [0, 0.67, 0.7296, 0.7892, 0.8488, 0.915, 1]);
}

console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
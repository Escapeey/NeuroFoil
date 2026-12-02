// 复现 shader/compiled/*.glsl —— 本包的权威输入是 **合并后** 的特效 JSON。
//
//   node shader/dump.mjs                     核对：重烘并与包内 compiled/*.glsl 逐字节比对（默认，不写文件）
//   node shader/dump.mjs --write             重烘并覆盖 compiled/*.glsl
//   node shader/dump.mjs ../effect/voronoi-laser.json   换输入（例如出厂包）重烘，只核对不写
//
// 与 knee055 包的差别：那边 compiled 来自 effect/voronoi-laser.json（出厂包），
// 本包的 compiled 来自 effect/voronoi-laser.merged.json（出厂包 ⊕ presets/pikachu-boba/voronoi-laser.json）。
// 直接拿出厂包重烘会与本包 compiled 差 ramp/foilAt 两行 —— 那是预设，不是 bug。
// 编译器仍取自 viewer/demo/src/effects/compile.js（= 仓库 v0.5.3 快照），在包内任意 cwd 均可运行。
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const write = argv.includes('--write');
const input = argv.find(a => !a.startsWith('--')) ?? path.join(HERE, '..', 'effect', 'voronoi-laser.merged.json');

const {compileEffect} = await import(pathToFileURL(path.join(HERE, '..', 'viewer', 'demo', 'src', 'effects', 'compile.js')).href);
const raw = JSON.parse(await readFile(path.resolve(HERE, input), 'utf8'));
const c = compileEffect(raw);
const keys = ['vertex', 'front', 'edge', 'back'];

if (write) {
  await mkdir(path.join(HERE, 'compiled'), {recursive: true});
  for (const k of keys) await writeFile(path.join(HERE, 'compiled', k + '.glsl'), c[k], 'utf8');
  console.log(`dumped vertex/front/edge/back.glsl（输入 ${path.relative(HERE, path.resolve(HERE, input))}）`);
} else {
  let bad = 0;
  for (const k of keys) {
    const have = await readFile(path.join(HERE, 'compiled', k + '.glsl'), 'utf8');
    const same = have === c[k];
    if (!same) bad++;
    console.log(`${same ? 'ok  ' : 'FAIL'} ${k}.glsl ${same ? '逐字节一致' : '不一致'}`);
  }
  console.log(`输入 ${path.relative(HERE, path.resolve(HERE, input))} → ${keys.length - bad}/${keys.length} 一致`);
  process.exit(bad ? 1 : 0);
}
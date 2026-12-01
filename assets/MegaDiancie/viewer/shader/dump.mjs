// 复现 shader/compiled/*.glsl：node shader/dump.mjs（在包内任意 cwd 均可）
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const {compileEffect} = await import(pathToFileURL(path.join(HERE, '..', 'viewer', 'demo', 'src', 'effects', 'compile.js')).href);
const raw = JSON.parse(await readFile(path.join(HERE, '..', 'effect', 'voronoi-laser.json'), 'utf8'));
const c = compileEffect(raw);
await mkdir(path.join(HERE, 'compiled'), {recursive: true});
for (const k of ['vertex', 'front', 'edge', 'back'])
  await writeFile(path.join(HERE, 'compiled', k + '.glsl'), c[k], 'utf8');
console.log('dumped vertex/front/edge/back.glsl（effect=voronoi-laser）');
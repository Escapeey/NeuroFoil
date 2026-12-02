// HoloForge — the one demo server.
// Serves the viewer in this folder plus the repository's models/, effects/ and presets/, and produces
// the index lists live (the same contract as pipeline/manifest.py), so a freshly built model or a new
// effect pack shows up without anyone rebuilding an index by hand.
import http from 'node:http';
import https from 'node:https';
import {readFile, stat, readdir} from 'node:fs/promises';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url)); // demo/
const repo = path.resolve(root, '..');
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
};

// --- live indexes: same fields, same rules as pipeline/manifest.py ---
const MODEL_FIELDS = ['title', 'subtitle', 'edition', 'collection'];
const EFFECT_FIELDS = ['name', 'nameEn', 'description'];

async function liveIndex(dir, file, fields, key) {
  const entries = [];
  const names = await readdir(dir).catch(() => []);
  for (const name of names.sort()) {
    let doc;
    try { doc = JSON.parse(await readFile(path.join(dir, name, file), 'utf8')); } catch { continue; }
    if (!doc || typeof doc !== 'object' || doc.schema !== 1 || (doc.id ?? name) !== name) continue;
    const order = typeof doc.order === 'number' && Number.isFinite(doc.order) ? doc.order : 0;
    entries.push({id: name, ...Object.fromEntries(fields.map(f => [f, doc[f] ?? ''])), order});
  }
  entries.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {schema: 1, [key]: entries};
}

// --- presets: per-model effect overrides, indexed as (model, effect) pairs ---
// A preset is a PARTIAL effect doc merged over the pack at runtime, so it carries no schema/id of its own.
// Listing the pairs up front means the viewer never has to probe for a file that may not exist.
async function presetIndex() {
  const dir = path.join(repo, 'presets');
  const pairs = [];
  for (const model of (await readdir(dir).catch(() => [])).sort()) {
    for (const file of (await readdir(path.join(dir, model)).catch(() => [])).sort()) {
      if (!file.endsWith('.json')) continue;
      const effect = file.slice(0, -'.json'.length);
      try {
        const doc = JSON.parse(await readFile(path.join(dir, model, file), 'utf8'));
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) continue;
        if (doc.id !== undefined && doc.id !== effect) continue; // pasted the wrong effect's params
      } catch { continue; }
      pairs.push({model, effect});
    }
  }
  return {schema: 1, presets: pairs};
}

// --- static files, confined to the folder they belong to ---
function safeJoin(base, rel) {
  const file = path.resolve(base, rel);
  return file === base || file.startsWith(base + path.sep) ? file : null;
}

const send = (res, code, body, type) => {
  res.writeHead(code, {'Content-Type': type, 'Cache-Control': 'no-cache'});
  res.end(body);
};

// Scaffolding phase: until the viewer's index.html exists, / shows what the server already offers.
function statusPage(models, effects) {
  const list = (items, base, label) => items.map(m =>
    `<li><a href="${base}/${m.id}/${label}">${m.title || m.name || m.id}</a> <small>${m.id}</small></li>`).join('');
  return `<!doctype html><html lang="zh"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HoloForge · demo</title>
<style>body{font:16px/1.7 system-ui,sans-serif;max-width:640px;margin:3rem auto;padding:0 1rem;color:#222}
small{color:#888}h1{font-size:1.4rem}h2{font-size:1.05rem;margin-top:2rem}</style>
<h1>HoloForge</h1>
<p>统一 viewer（模型 / 特效切换）搭建中。模型与特效数据已经可以访问：</p>
<h2>模型 · <a href="/models/index.json">index.json</a></h2>
<ul>${list(models.models, '/models', 'model.json')}</ul>
<h2>特效 · <a href="/effects/index.json">index.json</a></h2>
<ul>${list(effects.effects, '/effects', 'effect.json')}</ul>
</html>`;
}

const handler = async (req, res) => {
  try {
    const url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (url.split('/').some(part => part.startsWith('.'))) return send(res, 403, 'Forbidden', 'text/plain');
    // certs/ holds the local HTTPS private key. It lives under demo/, so the static fallback below
    // would otherwise serve it to anyone who can reach the port — unacceptable once HOST is a LAN
    // interface (phone/hotspot access). Reject before any filesystem touch.
    if (url === '/certs' || url.startsWith('/certs/')) return send(res, 403, 'Forbidden', 'text/plain');

    if (url === '/models/index.json') {
      return send(res, 200, JSON.stringify(await liveIndex(path.join(repo, 'models'), 'model.json', MODEL_FIELDS, 'models')), types['.json']);
    }
    if (url === '/effects/index.json') {
      return send(res, 200, JSON.stringify(await liveIndex(path.join(repo, 'effects'), 'effect.json', EFFECT_FIELDS, 'effects')), types['.json']);
    }
    if (url === '/presets/index.json') {
      return send(res, 200, JSON.stringify(await presetIndex()), types['.json']);
    }
    if (url === '/' && !existsSync(path.join(root, 'index.html'))) {
      const models = await liveIndex(path.join(repo, 'models'), 'model.json', MODEL_FIELDS, 'models');
      const effects = await liveIndex(path.join(repo, 'effects'), 'effect.json', EFFECT_FIELDS, 'effects');
      return send(res, 200, statusPage(models, effects), types['.html']);
    }

    let base = root, rel = url;
    if (url.startsWith('/models/')) { base = path.join(repo, 'models'); rel = url.slice('/models'.length); }
    else if (url.startsWith('/effects/')) { base = path.join(repo, 'effects'); rel = url.slice('/effects'.length); }
    else if (url.startsWith('/presets/')) { base = path.join(repo, 'presets'); rel = url.slice('/presets'.length); }

    let file = safeJoin(base, '.' + rel);
    if (!file) return send(res, 403, 'Forbidden', 'text/plain');
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
    const data = await readFile(file);
    send(res, 200, data, types[path.extname(file).toLowerCase()] || 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
};

// HTTPS automatically when certs/key.pem + certs/cert.pem exist: motion sensors require a secure
// context on phones. The certs are local-only (gitignored); a fresh clone serves plain HTTP.
const keyPath = path.join(root, 'certs', 'key.pem');
const certPath = path.join(root, 'certs', 'cert.pem');
const useHttps = existsSync(keyPath) && existsSync(certPath);
const server = useHttps
  ? https.createServer({key: readFileSync(keyPath), cert: readFileSync(certPath)}, handler)
  : http.createServer(handler);
server.listen(port, host, () => console.log(`HoloForge demo: ${useHttps ? 'https' : 'http'}://${host}:${port}`));
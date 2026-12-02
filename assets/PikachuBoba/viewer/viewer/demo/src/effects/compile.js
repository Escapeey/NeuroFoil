// effect.json → GLSL：特效包的校验与编译都在这里（契约见 docs/effect-json.md）。
//
// 纯 JS 模块，不依赖 three —— Node 可以直接跑 tests/effects-compile.test.mjs。
// 设计：特效参数烘焙成 GLSL 常量（切特效 = 重新编译一次）；只有模型参数与动态量留作 uniform：
//   uTime uFoil uView uScale uDepth uBgDepth uSafeScale uSafeOffset uBackPrint
//   采样器 tSubject tBackground tText tLine tBack tFrame
// 缺省图层由 main.js 用哑贴图兜底（lineart→纯白，frame→全透明），shader 无需分支。
//
// front/edge/back 的数学移植自旧版单卡 viewer（_archive/，仅本地保留），
// 经典镭射包（classic-holo）与原版逐像素对齐；其余包由数据驱动同一套函数。

export class EffectError extends Error {
  constructor(errors) {
    super('effect.json 校验失败：\n' + errors.map(e => '  - ' + e).join('\n'));
    this.name = 'EffectError';
    this.errors = errors;
  }
}

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const inRange = (v, a, b) => isNum(v) && v >= a && v <= b;
const isVec = (v, n) => Array.isArray(v) && v.length === n && v.every(isNum);

// "#rgb" / "#rrggbb" / [r,g,b]（0..1）→ [r,g,b]；非法时向 errors 记一条并返回 null。
export function parseColor(v, where, errors) {
  if (typeof v === 'string') {
    const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(v.trim());
    if (!m) { errors.push(`${where}: 颜色 "${v}" 不是 #rgb / #rrggbb`); return null; }
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  }
  if (isVec(v, 3) && v.every(x => x >= 0 && x <= 1)) return v.slice();
  errors.push(`${where}: 颜色须为 #hex 或 [r,g,b]（0..1），得到 ${JSON.stringify(v)}`);
  return null;
}

const KNOWN_TOP = ['schema', 'id', 'name', 'nameEn', 'description', 'order', 'intensity',
  'foil', 'text', 'glints', 'edge', 'back', 'gold', 'bloom'];
const FIELD_TYPES = ['wave', 'ripple', 'noise', 'voronoi'];
const BLENDS = ['overlay', 'screen', 'softLight'];
const TEXT_MODES = ['print', 'foil', 'glow'];
const GLINT_TYPES = ['sweep', 'lineGlow', 'sparkle', 'pattern'];

// 单遍：校验 + 归一化（缺省值在这里兜底）。errors 非空时编译拒绝进行。
function normalize(raw) {
  const errors = [], warnings = [];
  const e = {};
  const obj = (v, where) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    errors.push(`${where}: 须为对象`);
    return {};
  };
  const color = (v, where, fallback) => parseColor(v, where, errors) ?? fallback;
  const num = (v, where, fallback, check) => {
    if (v === undefined) return fallback;
    if (!isNum(v) || (check && !check(v))) { errors.push(`${where}: 数值非法（${JSON.stringify(v)}）`); return fallback; }
    return v;
  };

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push('根: 须为 JSON 对象');
    return { e, errors, warnings };
  }
  for (const k of Object.keys(raw)) if (!KNOWN_TOP.includes(k)) warnings.push(`根: 未知字段 "${k}"（已忽略）`);

  if (raw.schema !== 1) errors.push(`schema: 须为 1，得到 ${JSON.stringify(raw.schema)}`);
  if (typeof raw.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(raw.id)) errors.push(`id: 须为小写字母/数字/连字符（与文件夹同名），得到 ${JSON.stringify(raw.id)}`);
  if (typeof raw.name !== 'string' || !raw.name.trim()) errors.push('name: 须为非空字符串');
  e.id = raw.id; e.name = raw.name;
  e.nameEn = typeof raw.nameEn === 'string' ? raw.nameEn : '';
  e.description = typeof raw.description === 'string' ? raw.description : '';

  // intensity —— 强度滑杆（uFoil）的配置
  const it = obj(raw.intensity ?? {}, 'intensity');
  e.intensity = {
    label: typeof it.label === 'string' && it.label.trim() ? it.label : 'FOIL',
    min: num(it.min, 'intensity.min', 0),
    max: num(it.max, 'intensity.max', 1.2),
    default: num(it.default, 'intensity.default', 0.65),
    format: it.format === undefined ? 'percent' : it.format,
  };
  if (e.intensity.min >= e.intensity.max) errors.push('intensity: min 须小于 max');
  if (!inRange(e.intensity.default, e.intensity.min, e.intensity.max)) errors.push('intensity.default: 须落在 [min,max] 内');
  if (!['percent', 'number'].includes(e.intensity.format)) errors.push(`intensity.format: 须为 percent/number，得到 ${JSON.stringify(e.intensity.format)}`);

  // foil —— 箔面场
  const foil = obj(raw.foil, 'foil');
  if (!raw.foil) errors.push('foil: 必填');
  const field = obj(foil.field, 'foil.field');
  if (!foil.field) errors.push('foil.field: 必填');
  const ftype = field.type ?? 'wave';
  if (!FIELD_TYPES.includes(ftype)) errors.push(`foil.field.type: 须为 ${FIELD_TYPES.join('/')}，得到 ${JSON.stringify(field.type)}`);
  const warp = obj(field.warp ?? {}, 'foil.field.warp');
  const dir = field.direction === undefined ? [0.848, -0.53] : field.direction;
  if (!isVec(dir, 2)) errors.push('foil.field.direction: 须为 [x,y]');
  const center = field.center === undefined ? [0.5, 0.5] : field.center;
  if (!isVec(center, 2)) errors.push('foil.field.center: 须为 [x,y]');
  e.field = {
    type: FIELD_TYPES.includes(ftype) ? ftype : 'wave',
    frequency: num(field.frequency, 'foil.field.frequency', 0.55, v => v > 0),
    viewShift: num(field.viewShift, 'foil.field.viewShift', 0, v => v >= 0),
    direction: isVec(dir, 2) ? dir : [0.848, -0.53],
    center: isVec(center, 2) ? center : [0.5, 0.5],
    warp: {
      amount: num(warp.amount, 'foil.field.warp.amount', 0, v => v >= 0),
      scale: num(warp.scale, 'foil.field.warp.scale', 1, v => v > 0),
    },
    // voronoi 专用：randomness 0=规则晶格（节点图随机性 0）；smooth 平滑最小半径（晶格单位分数）
    randomness: num(field.randomness, 'foil.field.randomness', 0, v => inRange(v, 0, 1)),
    smooth: num(field.smooth, 'foil.field.smooth', 0, v => inRange(v, 0, 1)),
    // 通用场后处理（对应节点图 相加+钳制 → B-样条掩码渐变）：
    // addX 叠加 X 向线性渐变后钳制到 [0,1]；knee 为掩码白点拐点，smoothstep(0,knee,·) 整形
    addX: num(field.addX, 'foil.field.addX', 0),
    knee: field.knee === undefined ? 0 : num(field.knee, 'foil.field.knee', 0, v => v > 0 && v <= 1),
  };
  if (field.frequency === undefined) errors.push('foil.field.frequency: 必填（>0）');
  if (ftype === 'wave' && field.direction === undefined) errors.push('foil.field.direction: wave 场必填');

  const phase = obj(foil.phase ?? {}, 'foil.phase');
  e.phase = {
    stretch: num(phase.stretch, 'foil.phase.stretch', 0.8, v => v > 0),
    noiseScale: num(phase.noiseScale, 'foil.phase.noiseScale', 5, v => v > 0),
    noiseAmount: num(phase.noiseAmount, 'foil.phase.noiseAmount', 0.12, v => v >= 0),
    offset: num(phase.offset, 'foil.phase.offset', 0),
  };

  // ramp：≥2 个色标，stop 升序、首 0 尾 1
  const ramp = foil.ramp;
  e.ramp = [];
  if (!Array.isArray(ramp) || ramp.length < 2) {
    errors.push('foil.ramp: 须为 ≥2 个 [stop,color] 色标');
  } else {
    let prev = -1;
    ramp.forEach((stop, i) => {
      const where = `foil.ramp[${i}]`;
      if (!Array.isArray(stop) || stop.length !== 2) { errors.push(`${where}: 须为 [stop,color]`); return; }
      const [t, c] = stop;
      if (!inRange(t, 0, 1)) errors.push(`${where}.stop: 须在 [0,1]，得到 ${JSON.stringify(t)}`);
      else if (t <= prev) errors.push(`${where}.stop: 须严格升序`);
      else prev = t;
      const rgb = parseColor(c, where + '.color', errors);
      if (rgb) e.ramp.push([t, rgb]);
    });
    if (e.ramp.length >= 2) {
      if (e.ramp[0][0] !== 0) errors.push('foil.ramp: 首个 stop 须为 0');
      if (e.ramp[e.ramp.length - 1][0] !== 1) errors.push('foil.ramp: 末个 stop 须为 1');
    }
  }

  if (!BLENDS.includes(foil.blend)) errors.push(`foil.blend: 须为 ${BLENDS.join('/')}，得到 ${JSON.stringify(foil.blend)}`);
  e.blend = BLENDS.includes(foil.blend) ? foil.blend : 'overlay';

  const opacity = obj(foil.opacity, 'foil.opacity');
  if (!foil.opacity) errors.push('foil.opacity: 必填');
  e.opacity = {
    subject: num(opacity.subject, 'foil.opacity.subject', 0.28, v => inRange(v, 0, 1)),
    background: num(opacity.background, 'foil.opacity.background', 0.36, v => inRange(v, 0, 1)),
    frame: num(opacity.frame, 'foil.opacity.frame', 0.36, v => inRange(v, 0, 1)),
  };
  if (opacity.subject === undefined) errors.push('foil.opacity.subject: 必填');
  if (opacity.background === undefined) errors.push('foil.opacity.background: 必填');

  // text —— 文字层处理
  const text = obj(raw.text ?? {}, 'text');
  const tmode = text.mode ?? 'print';
  if (!TEXT_MODES.includes(tmode)) errors.push(`text.mode: 须为 ${TEXT_MODES.join('/')}，得到 ${JSON.stringify(text.mode)}`);
  e.text = {
    mode: TEXT_MODES.includes(tmode) ? tmode : 'print',
    foil: num(text.foil, 'text.foil', 0, v => inRange(v, 0, 1)),
    glow: num(text.glow, 'text.glow', 0.3, v => inRange(v, 0, 1)),
    color: text.color === undefined ? [1, 1, 1] : color(text.color, 'text.color', [1, 1, 1]),
  };

  // glints —— 闪光列表（按数组顺序叠加）
  e.glints = [];
  const glints = raw.glints === undefined ? [] : raw.glints;
  if (!Array.isArray(glints)) errors.push('glints: 须为数组');
  else glints.forEach((g, i) => {
    const where = `glints[${i}]`;
    if (!g || typeof g !== 'object') { errors.push(`${where}: 须为对象`); return; }
    if (!GLINT_TYPES.includes(g.type)) { errors.push(`${where}.type: 须为 ${GLINT_TYPES.join('/')}，得到 ${JSON.stringify(g.type)}`); return; }
    const gain = num(g.gain, where + '.gain', 0.2, v => v >= 0);
    if (g.type === 'sweep') {
      if (!isVec(g.dir, 2)) errors.push(`${where}.dir: 须为 [x,y]`);
      const vs = g.viewShift === undefined ? [0, 0] : g.viewShift;
      if (!isVec(vs, 2)) errors.push(`${where}.viewShift: 须为 [x,y]`);
      let tint = 'foil';
      if (g.tint !== undefined && g.tint !== 'foil') tint = color(g.tint, where + '.tint', [1, 1, 1]);
      e.glints.push({
        type: 'sweep', dir: isVec(g.dir, 2) ? g.dir : [0.83, 0.35],
        viewShift: isVec(vs, 2) ? vs : [0, 0],
        sharpness: num(g.sharpness, where + '.sharpness', 12, v => v > 0),
        gain, tint,
      });
    } else if (g.type === 'lineGlow') {
      const range = g.range === undefined ? [0.06, 0.25] : g.range;
      if (!isVec(range, 2) || !(range[0] >= 0 && range[1] <= 1 && range[0] < range[1])) errors.push(`${where}.range: 须为 [a,b]，0≤a<b≤1`);
      if (g.follows !== undefined && g.follows !== 'sweep') errors.push(`${where}.follows: 目前只支持 "sweep"`);
      e.glints.push({
        type: 'lineGlow',
        color: g.color === undefined ? [1, 1, 1] : color(g.color, where + '.color', [1, 1, 1]),
        range: isVec(range, 2) ? range : [0.06, 0.25],
        gain: num(g.gain, where + '.gain', 0.2, v => v >= 0),
        follows: g.follows === 'sweep' ? 'sweep' : null,
      });
    } else if (g.type === 'sparkle') {
      e.glints.push({
        type: 'sparkle',
        color: g.color === undefined ? [1, 1, 1] : color(g.color, where + '.color', [1, 1, 1]),
        density: num(g.density, where + '.density', 100, v => v > 0),
        threshold: num(g.threshold, where + '.threshold', 0.9, v => inRange(v, 0, 1)),
        gain,
        maskSubject: num(g.maskSubject, where + '.maskSubject', 0, v => inRange(v, 0, 1)),
      });
    } else { // pattern
      const shape = g.shape ?? 'grid';
      if (shape !== 'grid') errors.push(`${where}.shape: 目前只支持 grid，得到 ${JSON.stringify(g.shape)}`);
      const space = g.space ?? 'background';
      if (!['background', 'front'].includes(space)) errors.push(`${where}.space: 须为 background/front`);
      if (g.scale === undefined) errors.push(`${where}.scale: 必填（>0）`);
      e.glints.push({
        type: 'pattern', shape: 'grid',
        scale: num(g.scale, where + '.scale', 14, v => v > 0),
        color: g.color === undefined ? [1, 1, 1] : color(g.color, where + '.color', [1, 1, 1]),
        gain, space: ['background', 'front'].includes(space) ? space : 'background',
      });
    }
  });
  // follows:"sweep" 必须真的有一道 sweep 可跟随
  const hasSweep = e.glints.some(g => g.type === 'sweep');
  e.glints.forEach((g, i) => {
    if (g.type === 'lineGlow' && g.follows === 'sweep' && !hasSweep) errors.push(`glints[${i}].follows: 包内没有 sweep 可跟随`);
  });

  // edge —— 卡边
  const edge = obj(raw.edge, 'edge');
  if (!raw.edge) errors.push('edge: 必填');
  const shade = edge.shade === undefined ? [0.8, 0.14] : edge.shade;
  if (!isVec(shade, 2)) errors.push('edge.shade: 须为 [mul,add]');
  const esrc = edge.source ?? 'field';
  if (!['field', 'foil'].includes(esrc)) errors.push(`edge.source: 须为 field/foil，得到 ${JSON.stringify(edge.source)}`);
  e.edge = {
    base: color(edge.base, 'edge.base', [0.55, 0.34, 0.1]),
    foilMix: num(edge.foilMix, 'edge.foilMix', 0.65, v => inRange(v, 0, 1)),
    foilMixGain: num(edge.foilMixGain, 'edge.foilMixGain', 0.2, v => v >= 0),
    shade: isVec(shade, 2) ? shade : [0.8, 0.14],
    source: ['field', 'foil'].includes(esrc) ? esrc : 'field',
  };
  if (edge.base === undefined) errors.push('edge.base: 必填（颜色）');

  // back —— 背面（backPrint=true 时 ink 给墨罩上色；false 时背图原样）
  const back = obj(raw.back, 'back');
  if (!raw.back) errors.push('back: 必填');
  e.back = {
    paper: color(back.paper, 'back.paper', [0.94, 0.94, 0.94]),
    ink: color(back.ink, 'back.ink', [0.04, 0.04, 0.04]),
    sheen: num(back.sheen, 'back.sheen', 0, v => v >= 0),
    pattern: null, border: null,
  };
  if (back.paper === undefined) errors.push('back.paper: 必填（颜色）');
  if (back.ink === undefined) errors.push('back.ink: 必填（颜色）');
  if (back.pattern !== undefined) {
    const p = obj(back.pattern, 'back.pattern');
    if (!['grid', 'filigree'].includes(p.type)) errors.push(`back.pattern.type: 须为 grid/filigree，得到 ${JSON.stringify(p.type)}`);
    if (p.scale === undefined) errors.push('back.pattern.scale: 必填（>0）');
    const aspect = p.aspect === undefined ? [1, 1.5] : p.aspect;
    if (!isVec(aspect, 2)) errors.push('back.pattern.aspect: 须为 [x,y]');
    e.back.pattern = {
      type: ['grid', 'filigree'].includes(p.type) ? p.type : 'filigree',
      scale: num(p.scale, 'back.pattern.scale', 90, v => v > 0),
      amount: num(p.amount, 'back.pattern.amount', 0.3, v => inRange(v, 0, 1)),
      color: p.color === undefined ? [1, 1, 1] : color(p.color, 'back.pattern.color', [1, 1, 1]),
      aspect: isVec(aspect, 2) ? aspect : [1, 1.5],
      warp: num(p.warp, 'back.pattern.warp', 4),
      warpScale: num(p.warpScale, 'back.pattern.warpScale', 15, v => v > 0),
    };
  }
  if (back.border !== undefined) {
    const b = obj(back.border, 'back.border');
    if (!(isNum(b.at) && b.at > 0 && b.at <= 0.5)) errors.push('back.border.at: 须在 (0,0.5]（距卡面中心的半边距）');
    let bc = 'foil';
    if (b.color !== undefined && b.color !== 'foil') bc = color(b.color, 'back.border.color', [1, 1, 1]);
    e.back.border = {
      at: isNum(b.at) ? b.at : 0.455,
      color: bc,
      level: num(b.level, 'back.border.level', 0.8, v => inRange(v, 0, 1)),
    };
  }

  e.gold = raw.gold === undefined ? parseColor('#bfa26b', 'gold', []) : color(raw.gold, 'gold', [0.75, 0.64, 0.42]);
  const bloom = obj(raw.bloom ?? {}, 'bloom');
  e.bloom = {
    strength: num(bloom.strength, 'bloom.strength', 0.18, v => v >= 0),
    radius: num(bloom.radius, 'bloom.radius', 0.35, v => inRange(v, 0, 1)),
    threshold: num(bloom.threshold, 'bloom.threshold', 1, v => v >= 0),
  };

  return { e, errors, warnings };
}

export function validateEffect(raw) {
  const { errors, warnings } = normalize(raw);
  return { errors, warnings };
}

// ---------- GLSL 生成 ----------

// 浮点字面量：保证带小数点（GLSL 里 7 是 int，7.0 才是 float）
const f = n => {
  let s = (+n).toFixed(4).replace(/0+$/, '');
  if (s.endsWith('.')) s += '0';
  if (s === '-0.0') s = '0.0';
  return s;
};
const v2 = a => `vec2(${f(a[0])},${f(a[1])})`;
const v3 = a => `vec3(${f(a[0])},${f(a[1])},${f(a[2])})`;

const VERTEX = `varying vec2 vUv;
void main(){vUv=vec2(uv.x,1.0-uv.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;

const NOISE = `float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float inside(vec2 p){return step(0.,p.x)*step(0.,p.y)*step(p.x,1.)*step(p.y,1.);}
vec2 parallax(vec2 p,float s,float d){return (p-.5)*s+.5+uView.xy/max(abs(uView.z),.35)*d*.14;}`;

const BLEND_GLSL = {
  overlay: 'vec3 blendOp(vec3 b,vec3 f){return mix(2.*b*f,1.-2.*(1.-b)*(1.-f),step(vec3(.5),b));}',
  screen: 'vec3 blendOp(vec3 b,vec3 f){return 1.-(1.-b)*(1.-f);}',
  softLight: 'vec3 blendOp(vec3 b,vec3 f){vec3 lo=b-(1.-2.*f)*b*(1.-b);vec3 hi=b+(2.*f-1.)*(sqrt(max(b,vec3(0.)))-b);return mix(lo,hi,step(vec3(.5),f));}',
};

function rampGLSL(stops) {
  const out = ['vec3 ramp(float t){t=fract(t);'];
  for (let i = 0; i < stops.length - 1; i++) {
    const [s0, c0] = stops[i], [s1, c1] = stops[i + 1];
    const seg = `mix(${v3(c0)},${v3(c1)},(t-${f(s0)})/${f(s1 - s0)})`;
    out.push(i === stops.length - 2 ? `return ${seg};` : `if(t<${f(s1)})return ${seg};`);
  }
  out.push('}');
  return out.join('');
}

// voronoi F1 欧氏距离场：randomness 0=规则晶格（特征点在晶格中心），>0 哈希抖动。
// smooth>0 用平滑最小（smooth-min）让晶格圆润；输出归一化到 [0,1]（除以中心到角距 √0.5）。
// warp 扰动采样坐标。smooth-min 内联在循环里，避免在 field() 内嵌套函数定义（GLSL 不允许）。
function voronoiGLSL(fd) {
  const warp = fd.warp.amount > 0
    ? `+${f(fd.warp.amount)}*vec2(noise(a*${f(fd.warp.scale)}),noise(a*${f(fd.warp.scale)}+7.31))`
    : '';
  const combine = fd.smooth > 0
    ? `float h=clamp(.5+.5*(nd-d)/${f(fd.smooth)},0.,1.);d=mix(nd,d,h)-${f(fd.smooth)}*h*(1.-h);`
    : 'd=min(d,nd);';
  const pre = `vec2 q=a*${f(fd.frequency)}${warp};vec2 id=floor(q),fr=fract(q);float d=9.;` +
    'for(int y=-1;y<=1;y++){for(int x=-1;x<=1;x++){vec2 g=vec2(float(x),float(y));' +
    `vec2 o=mix(vec2(.5),vec2(hash(id+g),hash(id+g+43.3)),${f(fd.randomness)});` +
    `float nd=length(g+o-fr);${combine}}}`;
  return {pre, expr: 'clamp(d/0.7071,0.,1.)'};
}

function fieldGLSL(fd) {
  const a = `vec2 a=p+uView.xy*${f(fd.viewShift)};`;
  const w = `${f(fd.warp.amount)}*noise(a*${f(fd.warp.scale)})`;
  let pre = '', expr;
  if (fd.type === 'wave') expr = `.5+.5*sin(dot(a,${v2(fd.direction)})*6.2831853*${f(fd.frequency)}+${w})`;
  else if (fd.type === 'ripple') expr = `.5+.5*sin(length(a-${v2(fd.center)})*6.2831853*${f(fd.frequency)}+${w})`;
  else if (fd.type === 'voronoi') ({pre, expr} = voronoiGLSL(fd));
  else {
    // noise：缓慢流动的极光场（uTime 漂移），warp 扰动采样坐标
    pre = `vec2 q=a*${f(fd.frequency)}*3.+vec2(uTime*.05,uTime*.032);q+=${f(fd.warp.amount)}*.15*vec2(noise(a*${f(fd.warp.scale)}),noise(a*${f(fd.warp.scale)}+7.31));`;
    expr = 'clamp((noise(q)+.5*noise(q*2.17+3.7))/1.5,0.,1.)';
  }
  // 通用后处理：addX（X 渐变叠加，钳制到 [0,1]）→ knee（smoothstep 掩码整形）。
  // 缺省 addX=0/knee=0 时不生成任何额外代码——旧包输出逐字节不变。
  if (fd.addX !== 0) expr = `clamp(${expr}+p.x*${f(fd.addX)},0.,1.)`;
  if (fd.knee > 0) expr = `smoothstep(0.,${f(fd.knee)},${expr})`;
  return `float field(vec2 p){${a}${pre}return ${expr};}`;
}

function starGLSL(name, density, threshold) {
  return `float ${name}(vec2 p){vec2 q=p*${f(density)},id=floor(q),f=fract(q);float first=9.,second=9.;for(int y=-1;y<=1;y++){for(int x=-1;x<=1;x++){vec2 g=vec2(float(x),float(y));vec2 o=vec2(hash(id+g),hash(id+g+43.3));float d=length(g+o-f);if(d<first){second=first;first=d;}else second=min(second,d);}}float edge=1.-smoothstep(.01,.035,second-first);float sparse=step(${f(threshold)},hash(id+8.8));float twinkle=pow(.5+.5*sin(uTime*1.8+hash(id)*30.+uView.x*27.+uView.y*21.),6.);return edge*sparse*twinkle;}`;
}

const GRID = 'float grid(vec2 p,float scale){vec2 g=abs(fract(p*scale)-.5);return max(smoothstep(.42,.5,g.x),smoothstep(.42,.5,g.y));}';

function sharedGLSL(e, needGrid) {
  const parts = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform float uTime,uFoil,uScale,uDepth,uBgDepth,uSafeScale,uBackPrint;',
    'uniform vec2 uSafeOffset;',
    'uniform vec3 uView;',
    NOISE,
    rampGLSL(e.ramp),
    fieldGLSL(e.field),
    `vec3 foilAt(vec2 uv){return ramp(field(uv)*${f(e.phase.stretch)}+noise(uv*${f(e.phase.noiseScale)})*${f(e.phase.noiseAmount)}+${f(e.phase.offset)});}`,
    BLEND_GLSL[e.blend],
  ];
  e.glints.forEach((g, i) => { if (g.type === 'sparkle') parts.push(starGLSL(`star${i}`, g.density, g.threshold)); });
  if (needGrid) parts.push(GRID);
  return parts.join('\n');
}

function frontGLSL(e) {
  const L = [];
  const sweepIdx = e.glints.findIndex(g => g.type === 'sweep');
  L.push('uniform sampler2D tSubject,tBackground,tText,tLine,tFrame;');
  L.push('void main(){');
  L.push('vec2 uv=vUv;');
  L.push('vec2 su=parallax(uv,uScale,uDepth)*uSafeScale+uSafeOffset;');
  L.push('vec2 bu=parallax(uv,1.,uBgDepth);');
  L.push('vec4 sub=texture2D(tSubject,clamp(su,0.,1.));sub.a*=inside(su);');
  L.push('vec3 bg=texture2D(tBackground,clamp(bu,0.,1.)).rgb;');
  L.push('vec3 foil=foilAt(uv);');
  e.glints.forEach((g, i) => {
    if (g.type === 'sweep') L.push(`float sweep${i}=pow(max(0.,sin((dot(uv,${v2(g.dir)})+dot(uView.xy,${v2(g.viewShift)}))*6.2831853)),${f(g.sharpness)});`);
  });
  L.push(`bg=mix(bg,blendOp(bg,foil),uFoil*${f(e.opacity.background)});`);
  e.glints.forEach((g, i) => {
    if (g.type === 'pattern' && g.space === 'background') L.push(`bg+=${v3(g.color)}*grid(uv,${f(g.scale)})*uFoil*${f(g.gain)};`);
  });
  L.push(`vec3 subject=mix(sub.rgb,blendOp(sub.rgb,foil),uFoil*${f(e.opacity.subject)});`);
  L.push('vec3 col=mix(bg,subject,sub.a);');
  // frame：边框图层（缺省时为全透明哑贴图，自然 no-op），同样吃箔面
  L.push('vec4 fr=texture2D(tFrame,uv);');
  L.push(`vec3 fc=mix(fr.rgb,blendOp(fr.rgb,foil),uFoil*${f(e.opacity.frame)});`);
  L.push('col=mix(col,fc,fr.a);');
  e.glints.forEach((g, i) => {
    if (g.type === 'pattern' && g.space === 'front') L.push(`col+=${v3(g.color)}*grid(uv,${f(g.scale)})*uFoil*${f(g.gain)};`);
    else if (g.type === 'sweep') {
      const tint = g.tint === 'foil' ? 'foil' : v3(g.tint);
      L.push(`col+=${tint}*sweep${i}*uFoil*${f(g.gain)};`);
    } else if (g.type === 'lineGlow') {
      const follow = g.follows === 'sweep' && sweepIdx >= 0 ? `sweep${sweepIdx}` : '1.';
      L.push(`float line${i}=1.-smoothstep(${f(g.range[0])},${f(g.range[1])},texture2D(tLine,clamp(su,0.,1.)).r);`);
      L.push(`col+=${v3(g.color)}*line${i}*inside(su)*sub.a*${follow}*uFoil*${f(g.gain)};`);
    } else if (g.type === 'sparkle') {
      L.push(`col+=${v3(g.color)}*star${i}(bu)*uFoil*${f(g.gain)}*(1.-sub.a*${f(g.maskSubject)});`);
    }
  });
  // text：print 原样 / foil 染箔 / glow 染箔+加色辉光（喂 bloom）
  L.push('vec4 text=texture2D(tText,uv);');
  if (e.text.mode === 'print') L.push('col=mix(col,text.rgb,text.a);');
  else {
    L.push(`vec3 tc=mix(text.rgb,foil,clamp(${f(e.text.foil)}*uFoil,0.,1.));`);
    L.push('col=mix(col,tc,text.a);');
    if (e.text.mode === 'glow') L.push(`col+=${v3(e.text.color)}*text.a*${f(e.text.glow)}*uFoil;`);
  }
  // 与原版一致：pow 2.2 保住印刷饱和度，选择性的高亮度喂 bloom
  L.push('gl_FragColor=vec4(pow(max(col,vec3(0.)),vec3(2.2)),1.);');
  L.push('#include <tonemapping_fragment>');
  L.push('#include <colorspace_fragment>');
  L.push('}');
  return L.join('\n');
}

function edgeGLSL(e) {
  const src = e.edge.source === 'field' ? 'ramp(field(vUv))' : 'foilAt(vUv)';
  return `void main(){vec3 f=${src};vec3 col=mix(${v3(e.edge.base)},f,clamp(${f(e.edge.foilMix)}+uFoil*${f(e.edge.foilMixGain)},0.,1.));gl_FragColor=vec4(col*${f(e.edge.shade[0])}+${f(e.edge.shade[1])},1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
}

function backGLSL(e) {
  const L = [];
  L.push('uniform sampler2D tBack;');
  L.push('void main(){');
  // 背面与正面共享 UV，从另一侧看需要水平镜像
  L.push('vec4 art=texture2D(tBack,vec2(1.-vUv.x,vUv.y));');
  L.push('vec2 p=vUv-.5;');
  L.push(`vec3 col=${v3(e.back.paper)};`);
  const pat = e.back.pattern;
  if (pat) {
    if (pat.type === 'filigree') {
      L.push(`float fg=.5+.5*sin(length(p*${v2(pat.aspect)})*${f(pat.scale)}+noise(p*${f(pat.warpScale)})*${f(pat.warp)});`);
      L.push(`col=mix(col,${v3(pat.color)},fg*${f(pat.amount)});`);
    } else {
      L.push(`col=mix(col,${v3(pat.color)},grid(vUv,${f(pat.scale)})*${f(pat.amount)});`);
    }
  }
  // backPrint=true：墨罩（白色字形、alpha=墨密度）由特效上色；false：自备背图原样
  L.push(`if(uBackPrint>.5){col=mix(col,${v3(e.back.ink)},art.a);}else{col=mix(col,art.rgb,art.a);}`);
  const bd = e.back.border;
  if (bd) {
    const bc = bd.color === 'foil' ? `foilAt(vUv)*${f(bd.level)}` : `${v3(bd.color)}*${f(bd.level)}`;
    L.push(`float border=step(${f(bd.at)},max(abs(p.x),abs(p.y)));`);
    L.push(`col=mix(col,${bc},border);`);
  }
  L.push(`col+=foilAt(vUv)*uFoil*${f(e.back.sheen)};`);
  L.push('gl_FragColor=vec4(pow(max(col,vec3(0.)),vec3(2.2)),1.);');
  L.push('#include <tonemapping_fragment>');
  L.push('#include <colorspace_fragment>');
  L.push('}');
  return L.join('\n');
}

// 模型 × 特效预设：把 presets/<model>/<effect>.json 深合并到特效包之上。
// 对象递归合并（预设只写要改的键，其余仍来自包）；数组整体替换（ramp 是一个整体，逐元素合并没有意义）；
// 标量覆盖。base 不被改动 —— 同一个特效包还要原样服务别的卡。
export function mergeEffectPatch(base, patch) {
  const plain = v => v && typeof v === 'object' && !Array.isArray(v);
  const merge = (a, b) => { // a 已经是私有副本，就地改写；未触及的子树也随 base 一起深拷过
    for (const [k, v] of Object.entries(b)) {
      if (plain(v) && plain(a[k])) merge(a[k], v);
      else a[k] = structuredClone(v);
    }
    return a;
  };
  return merge(structuredClone(base), patch);
}

// 校验 + 编译。校验失败抛 EffectError（.errors 为逐条原因）。
export function compileEffect(raw) {
  const { e, errors, warnings } = normalize(raw);
  if (errors.length) throw new EffectError(errors);
  const needGrid = e.glints.some(g => g.type === 'pattern') || e.back.pattern?.type === 'grid';
  const shared = sharedGLSL(e, needGrid);
  return {
    id: e.id, name: e.name, nameEn: e.nameEn, description: e.description,
    intensity: e.intensity,
    gold: e.gold,
    bloom: e.bloom,
    warnings,
    vertex: VERTEX,
    front: shared + '\n' + frontGLSL(e),
    edge: shared + '\n' + edgeGLSL(e),
    back: shared + '\n' + backGLSL(e),
  };
}
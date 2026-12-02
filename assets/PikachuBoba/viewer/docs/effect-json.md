# effect.json 契约 — 特效包是纯数据

一个特效包 = `effects/<id>/effect.json` 一个文件。它描述"怎么闪"，不引用任何模型；
viewer 在运行时校验并编译成 shader（[demo/src/effects/compile.js](../demo/src/effects/compile.js)），
按表面角色（web_front / web_edge / web_back / web_gold）绑定到当前模型上。

本文档与 compile.js 的校验规则一一对应；测试见 `tests/effects-compile.test.mjs`
（`node tests/effects-compile.test.mjs`，不依赖浏览器）。

**包是出厂默认，不是某张卡的定稿。** 若只想给某张卡改几个值，别动包 ——
存一份 `presets/<模型 id>/<特效 id>.json`，运行时深合并到包之上，见
[effect-presets.md](effect-presets.md)。

## 顶层

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schema` | ✅ | 必须为 `1` |
| `id` | ✅ | 小写字母/数字/连字符，`^[a-z0-9][a-z0-9-]*$`，与文件夹同名 |
| `name` | ✅ | 非空显示名（中文） |
| `nameEn` | — | 英文名，默认 `""` |
| `description` | — | 一句话描述，默认 `""` |
| `order` | — | 菜单排序（索引使用，编译不关心） |
| `intensity` | — | 强度滑杆配置，见下 |
| `foil` | ✅ | 箔面场，见下 |
| `text` | — | 文字层处理，见下 |
| `glints` | — | 闪光列表，默认 `[]`，按数组顺序叠加 |
| `edge` | ✅ | 卡边 |
| `back` | ✅ | 背面 |
| `gold` | — | 金色表面（web_gold）颜色，默认 `#bfa26b` |
| `bloom` | — | 泛光：`{strength:0.18, radius:0.35, threshold:1}`，strength/threshold ≥0，radius ∈ [0,1] |

未知顶层键 → **warning**（忽略，不报错）。校验错误会抛 `EffectError`，`.errors` 逐条列出原因，
viewer 拒绝切换并回退选择器。

**颜色**统一为 `"#rgb"` / `"#rrggbb"` 或 `[r,g,b]`（各分量 0..1）。

## intensity — 强度滑杆（uFoil）

```json
{"label": "FOIL", "default": 0.65, "min": 0, "max": 1.2, "format": "percent"}
```

- `min < max`；`default` 须落在 `[min,max]`；`format` 为 `percent`（显示 `65%`）或 `number`（显示 `0.65`）。
- 滑杆值即 uniform `uFoil`，几乎所有"闪"的项都乘它。

## foil — 箔面场

```json
{
  "field": {"type": "wave", "direction": [0.848, -0.53], "frequency": 0.55,
            "warp": {"amount": 7, "scale": 1.5}, "viewShift": 2.4},
  "phase": {"stretch": 0.8, "noiseScale": 5, "noiseAmount": 0.12, "offset": 0},
  "ramp": [[0, "#ff9ad5"], [0.33, "#ffe89a"], [0.66, "#9adfff"], [1, "#ffffff"]],
  "blend": "overlay",
  "opacity": {"subject": 0.28, "background": 0.36, "frame": 0.36}
}
```

- `field.type`：`wave`（条纹，`direction` 必填）/ `ripple`（涟漪，`center` 默认 `[0.5,0.5]`）/
  `noise`（随 uTime 缓慢流动的极光场）/ `voronoi`（沃罗诺伊晶格 F1 欧氏距离场，见下）。
  `frequency` 必填且 >0（voronoi 下即晶格密度，越大格子越密）。
- `field.warp`：噪波扰动，`amount` ≥0（默认 0）、`scale` >0（默认 1）。
- `field.viewShift` ≥0（默认 0）：视角移动时场的平移量（镭射"随角度流动"的关键）。
- `field.randomness` ∈ [0,1]（默认 0，**仅 voronoi**）：晶格特征点抖动。0 = 规则方格（特征点落在格中心），
  1 = 完全随机。移植自 Blender Voronoi 节点的 Randomness。
- `field.smooth` ∈ [0,1]（默认 0，**仅 voronoi**）：平滑最小半径（晶格单位分数）。0 = 硬 `min`（锐利晶格边界），
  >0 用 smooth-min 把相邻格距离柔化过渡，得到圆润的"细胞"轮廓。
- `field.addX`（任意有限值，默认 0，**通用后处理**）：在场值上叠加 X 向线性渐变 `p.x × addX` 后钳制到 [0,1]。
  对应节点图「Distance + Separate XYZ.X → Add（钳制）」。默认 0 不生成任何额外代码。
- `field.knee` ∈ (0,1]（缺省关闭，**通用后处理**）：掩码拐点，对叠加后的场值做 `smoothstep(0, knee, ·)` 整形，
  对应节点图第一道 ColorRamp（B-样条 黑@0 → 白@拐点）。缺省（不写）不生成代码；显式写 0 会报错（须 >0）。
  `addX`/`knee` 默认值保证旧特效包编译产物逐字节不变。
- `phase`：场值 → 色带相位。`stretch` >0（默认 0.8）、`noiseScale` >0（默认 5）、
  `noiseAmount` ≥0（默认 0.12）、`offset`（默认 0）。
  **`noiseScale`/`noiseAmount` 就是"颗粒感"旋钮**：噪波格子边长 ≈ 卡宽 / `noiseScale`，
  `noiseAmount` 是相位抖动幅度（相对整条色带的长度 1）。`noiseAmount: 0` = 数学上干净的边界，
  一点颗粒都没有；调到 0.05–0.08 且 `noiseScale` 100+，色带边缘会出现细密散斑（真实箔面的微观颗粒）。
  抖动是**单向抬高**（noise ∈ [0,1]），均值 `noiseAmount/2`，想保持色带原位就用 `offset: -noiseAmount/2` 抵掉。
  幅度过大（≥0.12）会把色带整条打散、观感反而变淡 —— v0.5.1 在皮卡丘上试过，见
  [archive/version/v0-5-1.md](archive/version/v0-5-1.md)。
- `ramp`：≥2 个 `[stop,color]`；stop 严格升序、首 0 尾 1；相位对 1 取模后分段线性插值。
- `blend`：`overlay` / `screen` / `softLight`（Photoshop 同名混合）。
- `opacity`：`subject`、`background` 必填，`frame` 可选（默认 0.36），均 ∈ [0,1]。
  箔面以 `uFoil × opacity` 混入对应图层。

## text — 文字层

```json
{"mode": "foil", "foil": 0.45, "glow": 0.3, "color": "#ffffff"}
```

- `mode`：`print`（原样印刷，默认）/ `foil`（文字染箔，`foil` ∈ [0,1]，默认 0）/
  `glow`（染箔 + 加色辉光喂 bloom，`glow` ∈ [0,1] 默认 0.3，`color` 默认白）。

## glints — 闪光列表（按顺序叠加）

四种类型，`gain` ≥0（默认 0.2）：

- **sweep** 扫光：`{type, dir:[x,y]必填, viewShift:[x,y]默认[0,0], sharpness>0默认12, gain, tint}`。
  `tint` 为 `"foil"`（默认，用箔面颜色）或颜色。
- **lineGlow** 线描辉光：`{type, color默认白, range:[a,b]默认[0.06,0.25]且0≤a<b≤1, gain, follows}`。
  吃 lineart 图层（白底墨线，暗线发光）；`follows:"sweep"` 时跟随包内**第一道** sweep 的相位，
  包内没有 sweep 则报错。
- **sparkle** 闪星：`{type, color默认白, density>0默认100, threshold∈[0,1]默认0.9, gain, maskSubject∈[0,1]默认0}`。
  背景网格哈希星点，随 uTime/视角闪烁；`maskSubject` 控制主体区域的抑制。
- **pattern** 网格辉光：`{type, shape:"grid"（目前唯一）, scale>0必填, color默认白, gain, space}`。
  `space` 为 `background`（默认，混在背景上）或 `front`（叠在合成后的卡面上）。

## edge — 卡边

```json
{"base": "#8c5719", "foilMix": 0.65, "foilMixGain": 0.2, "shade": [0.8, 0.14], "source": "field"}
```

- `base` 必填（底色）；`foilMix` ∈ [0,1]（默认 0.65）+ `uFoil × foilMixGain`（≥0，默认 0.2）
  决定混入多少箔色；`shade:[mul,add]`（默认 `[0.8,0.14]`）压暗提亮。
- `source`：`field`（默认，原始场值过 ramp）或 `foil`（含相位噪波的完整箔面）。

## back — 背面

```json
{"paper": "#f0f0f0", "ink": "#0a0a0a",
 "pattern": {"type": "filigree", "scale": 90, "amount": 0.3, "color": "#ffffff",
             "aspect": [1, 1.5], "warp": 4, "warpScale": 15},
 "border": {"at": 0.455, "color": "foil", "level": 0.8},
 "sheen": 0}
```

- `paper`、`ink` 必填。模型的 `backPrint=true` 时背面是墨罩（白色字形、alpha=墨密度），
  `ink` 负责上色；`false` 时背图原样展示，`ink` 不参与。
- `pattern` 可选：`grid` / `filigree`（花丝波纹）；`scale` 必填 >0；`amount` ∈ [0,1] 默认 0.3；
  `aspect` 默认 `[1,1.5]`；`warp`（默认 4）、`warpScale` >0（默认 15）只对 filigree 生效。
- `border` 可选：`at` ∈ (0,0.5]（距卡面中心的半边距），`color` 为 `"foil"`（默认，箔面动态色）
  或颜色，`level` ∈ [0,1] 默认 0.8。
- `sheen` ≥0（默认 0）：整面箔光叠加。

## 编译产物与绑定（viewer 内部契约）

`compileEffect(raw)` 返回 `{id, name, nameEn, description, intensity, gold, bloom, warnings,
vertex, front, edge, back}`。特效参数**烘焙为 GLSL 常量**（切特效 = 重新编译）；
只有模型参数与动态量是 uniform，由 main.js 绑定：

| uniform | 来源 |
| --- | --- |
| `uTime` | 动画时钟（reduced-motion 时冻结） |
| `uFoil` | intensity 滑杆 |
| `uView` | 相机相对卡片的单位视角向量（陀螺仪时来自设备倾斜） |
| `uScale` `uDepth` `uBgDepth` | model.json `parallax`（滑杆可调） |
| `uSafeScale` `uSafeOffset` | model.json `safeArea` |
| `uBackPrint` | model.json `backPrint`（0/1） |
| `tSubject` `tBackground` `tText` `tLine` `tBack` `tFrame` | model.json `layers` 对应贴图 |

缺省图层由 main.js 用哑贴图兜底：lineart → 纯白（lineGlow 自然为 0）、frame → 全透明（no-op），
shader 不需要分支。front/back 末尾保留 `pow(col, 2.2)` 与 three 的
`tonemapping_fragment` / `colorspace_fragment` include —— 与旧版 viewer 像素对齐的关键。

## 新增一个特效

1. 建 `effects/<id>/effect.json`（`schema:1`，`id` 与文件夹同名）；
2. `node tests/effects-compile.test.mjs` 验证（仓库内全部包都会被编译检查）；
3. 无需构建 —— demo 实时索引直接列出，选择即编译。
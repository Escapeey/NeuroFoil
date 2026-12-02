# viewer 快照恢复运行（HoloForge **v0.5.3**，commit `8ec9571`，branch main）

本目录是 HoloForge viewer 的**只读原样快照**，供 NeuroFoil 侧只读代码即可还原 shader / 本地跑起来核对。

**与 HEAD 无任何差异，没有交接局部补丁。** 26 个搬入文件逐字节核对通过
（文本文件按 git 口径 LF 归一后与 `HEAD:` blob 相同；仓库 `core.autocrlf=true`，工作树是 CRLF，
包内按工作树原样搬运，与 v3.x 包一致）。

> ⚠️ **不能再用 r1 / knee055 包的 viewer 快照采本卡**：那些快照没有预设机制
> （`resolveEffect` / `mergeEffectPatch` / `/presets/index.json` 都是 v0.5.0 新增），
> 用旧快照采 pikachu-boba 会**静默降级成出厂观感**（4 色窄带、无微颗粒），画面完全不同且不报错。

## 目录与挂载关系

`server.mjs` 里 `root = 本文件所在目录（demo/）`、`repo = root/..`。
所以在本包内跑时，`repo` 解析到 **`viewer/`**，需要你把交付内容摆成仓库的形状：

```text
viewer/
  demo/                       ← 已随包（index.html / style.css / server.mjs / src/ / package*.json）
  tests/                      ← 已随包（6 份 .test.mjs）
  models/pikachu-boba/        ← 放 ../model/ 的全部内容（card.glb / model.json / layers/*.png）
  effects/voronoi-laser/effect.json   ← 放 ../effect/voronoi-laser.json（**出厂包**）
  presets/pikachu-boba/voronoi-laser.json  ← 放 ../preset/voronoi-laser.json  ★ 缺了会静默降级
```

三个目录都是 `../` 相对 `demo/`，即 `viewer/models`、`viewer/effects`、`viewer/presets`。
索引 `/models/index.json`、`/effects/index.json`、`/presets/index.json` **实时生成**，不用手写。

**★ 预设是第三类产物，必须单独摆。** 只摆 merged 而不摆预设也能得到相同画面，但走的是另一条路径：

| 摆法 | `/effects/voronoi-laser/effect.json` | `/presets/pikachu-boba/voronoi-laser.json` | 画面 | `__holo.preset` |
|---|---|---|---|---|
| **推荐（与生产同路径）** | 出厂包 | 预设 | 正确 | `"pikachu-boba/voronoi-laser"` |
| 只用 merged | **merged** | 不摆 | 正确（同像素） | `null` |
| ❌ 只摆出厂包 | 出厂包 | 不摆 | **错误：出厂观感** | `null` |

推荐第一种：它同时验证了 `mergeEffectPatch` 的运行时路径，`__holo.preset` 也是验收锚点之一。
（`effect/voronoi-laser.merged.json` 是**烘焙输入与 GT 定义**，不是给 server 摆的第三份文件。）

## 恢复运行

```bash
cd viewer/demo
npm install        # 锁定 three 0.180.0（见 package-lock.json）
npm start          # = node server.mjs；PORT / HOST 环境变量可覆盖（默认 127.0.0.1:4173）
```

无 `demo/certs/` 时走 `http://127.0.0.1:PORT`。**本包不含 certs/**（私钥，禁止项）。
手机陀螺仪需要安全上下文：自己在 `demo/certs/` 放 `key.pem` + `cert.pem` 即自动切 HTTPS；
`/certs/*` 一律 **403**（v0.3.3 起），不会把私钥服出去。

直达组合：`http://127.0.0.1:PORT/#pikachu-boba/voronoi-laser`。
**换特效要强制整页加载**（同文档 hash 跳转不重读 hash），用查询串或刷新。

## 「恢复默认」回到**本卡预设**，不是出厂包

`resolveEffect`（main.js:66-76）在有预设时返回 `{json: merged, base: merged, preset: key}`——
**`base` 就是合并后的本卡预设**。于是：

- `buildTuning()` 的 `tuneBase = effect.base`、`tuned = structuredClone(tuneBase)`
  → 调参的**初值就是本卡预设值**（knee 0.55、环带 [0.5919, 0.8719] 即中心 0.7319 / 宽 0.28、
  randomness 0.24、viewShift 0.89…）；
  注意滑杆 `step` 是 0.005，**显示**会吸附到栅格（中心 0.7319 不在栅格上），
  但 `tuned` 里的数值不变——只有你真的拖动那根滑杆才会改写它；
- `#tuning-reset`「恢复默认」→ `tuned = structuredClone(tuneBase)` → **回到本卡预设**；
- `applyTuned()` 保住 `base: tuneBase` 与 `preset` 出处，所以调完再点恢复仍回预设；
- 面板提示行会写明 `本卡预设 presets/pikachu-boba/voronoi-laser.json（「恢复默认」回到这里）`。

**没有预设的组合**（例如 mega-diancie × voronoi-laser）才回到特效包出厂值。

调参面板只覆盖 `foil.field` 的若干键 + 环带中心/宽度 + opacity + bloom；
**`foil.phase`（noiseScale 140 / noiseAmount 0.07 / offset −0.035）与 ramp 的六个色值没有滑杆**，
只能改预设文件。所以拖滑杆不会把微颗粒和高饱和光谱拖没。

voronoi 特效会**自动展开调参侧栏**并给 `body` 加 `tuning-open`（`buildTuning()`，main.js:154-165），
不需要额外点击——采集钉尺寸用的就是这条选择器。

## 把 stage 钉到 718×611（采集用，v4 §4.1）

HEAD 的画布 = `stage.clientWidth/clientHeight`，**由布局决定**，自然布局给不出整数 718×611。
两步，**都只在采集期存在，不要改 `demo/style.css`**：

1. CDP `Emulation.setDeviceMetricsOverride {width:1800, height:1000, deviceScaleFactor:1, mobile:false}`；
2. 页内注入 `<style>`：

```css
body.tuning-open .display{width:718px !important;height:611px !important;min-height:0 !important;min-width:0 !important;}
```

`#stage{position:absolute;inset:0}` → stage 与 `.display` 同尺寸，`ResizeObserver` 自动触发 `resize()`。
实测 `viewport == cssViewport == [718,611]`、`pixelRatio == 1`、
ortho `halfH = 5.67`（`geometry.height 9.45 × 0.6`）、`pos = (0,0,20)`、
卡面黑色掩码 bbox **`[189,51,528,559]`（340×510 px）**。
完整配方与逐张断言见 `../reference/README.md`。

## ⚠️ 读 uniform 请读 `material.uniforms`

`rebuildMaterials()`（main.js:321）重新赋值模块级 `uniforms`，而 `window.__holo.uniforms`
只在 main.js:282 发布一次 → **任何调参面板改动之后 `__holo.uniforms` 就是死对象**。
调试/采集脚本请遍历 `__holo.root` 取 front mesh 的 `material.uniforms`。
渲染本身不受影响。详见 `../shader/SEMANTICS.md` §14。

## 测试

6 份 suite 随包，作为**可读的契约说明**：

```bash
node viewer/tests/effects-compile.test.mjs   # Node，无浏览器；遍历 effects/
node viewer/tests/effect-presets.test.mjs    # Node；校验 presets/ 与深合并语义
node viewer/tests/server-static.test.mjs     # 自起服务 PORT=4183
node viewer/tests/viewer-switch.test.mjs     # 需系统 Chrome，PORT=4179
node viewer/tests/viewer-tuning.test.mjs     # 需系统 Chrome，PORT=4181
node viewer/tests/flat-viewer.test.mjs       # 需系统 Chrome，PORT=4185
```

⚠️ **在裁剪包里跑不会全绿**，这是裁剪导致的、不是代码问题：
本包只有 **1 个模型 + 1 个特效**，而 `server-static` / `effect-presets` 断言里点名了 `mega-diancie`，
`effects-compile` 遍历全部 6 个特效包。
**要跑全绿请在完整 HoloForge 仓库 v0.5.3 上跑**（实测 **231 项全绿**：
presets 42 / tuning 39 / compile 33 / static 28 / flat-model 48 / flat-viewer 12 / switch 29；
其中 `flat-model.test.py` 需要 Python + Pillow，不在本包内）。
浏览器 suite 硬编码 Chrome 路径 `C:/Program Files/Google/Chrome/Application/chrome.exe`，换机器请改这一行。

## 权威 shader

`../shader/compiled/*.glsl` 是 `compileEffect(**merged**)` 的烘焙产物，
与浏览器实际绑定的 `fragmentShader` 一致（采集时逐张核对过）。

```bash
node ../shader/dump.mjs                              # 默认读 merged，重烘并逐字节核对（不写文件）
node ../shader/dump.mjs ../effect/voronoi-laser.json # 拿出厂包重烘 → 会差 ramp/foilAt 两行，那是预设
```

语义导读见 `../shader/SEMANTICS.md`。
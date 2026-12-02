# HoloForge → NeuroFoil 交接 v4.0：pikachu-boba（平面卡）× voronoi-laser（本卡预设）

- **日期**：2026-12-01
- **接收方**：HoloForge（`C:\Users\d00944037\workspace\holo-card-studio`）仓库内工作的 agent
- **基线**：tag `v0.5.3`（`8ec9571`），producer HEAD
- **性质**：**新卡 + 新路线**。不是单参数修订，也不是 mega-diancie 的延续。
  交付对象 = `pikachu-boba`（`flat: true`，v0.4.0 平面卡路线）× `voronoi-laser`
  **深合并 `presets/pikachu-boba/voronoi-laser.json`（v0.5.3 用户手机定稿）之后的结果**。
- **建议包目录**：`handoff/neurofoil-pikachu-laser/`（仅本地保留，不入库）
- **协议版本**：`handoffVersion: 4.0`（新增 flat 契约 + 预设契约两条语义，旧包语义不变）

---

## 1. 为什么换卡：NeuroFoil 侧的实测结论

冻结架构（8 入参：4 特征 + 2 uv + 2 视角；`Conv1x1 8→32→32→16→4`，SiLU×3 + Sigmoid，
1940 参数 + 4 通道神经纹理）在 mega-diancie 上已经测到天花板：

| 探针 | 口径 | PSNR | SSIM | 观感 |
| --- | --- | --- | --- | --- |
| E1 单帧 (0,0) | 3000 步 | **31.12 dB** | 0.9405 | 锐利，管线本身健康 |
| E2 九帧 | 8000 步 | 21.79 dB | 0.6446 | 糊 |
| E2-ext 九帧 | 27000 步（567×/帧） | 22.44 dB | 0.6614 | **平台期**，仍糊 |
| E2-warp 九帧 | 27000 步，唯一变量 = 视角 warp 采样 | 24.57 dB | 0.7958 | 部分改善（+2.13 dB） |

结论：**瓶颈不是训练量、不是纹理分辨率**（feat 64→256 只 +0.34 dB），而是
"分层 + 视差"让同一像素在不同视角下要表达**多层错位叠加**的非线性结果，
4 通道 latent + 光滑 MLP 复用不动。一阶视角 warp 只拿到部分收益，因为视差是
per-layer 的 `uView.xy/max(|uView.z|,.35)*d*.14` 再叠 `clamp` 与 `inside`，不是纯平移。

**平面卡正好把这一项删掉。** 本次实验目标：只保留镭射箔面本身的视角依赖，
验证冻结架构在"无视差、无分层"的 GT 上能到多少 dB。**NeuroFoil 侧本次不改架构、不开新旋钮。**

### 1.1 一个可检验的预测（供 producer 理解我们想要什么）

平面卡上唯一的视角依赖项是：

```glsl
field(p):  a = p + uView.xy * 0.89        // 箔面场 = 纯平移
sweep0:    dot(uv,(0.83,0.35)) + dot(uView.xy,(1.8,0.9))   // 扫光带 = 纯平移
star1(bu): twinkle 相位 += uView.x*27 + uView.y*21          // 细闪 = 亮度调制（不平移）
edge:      ramp(field(vUv))                                // 卡边环带颜色
```

箔面场是**严格的 2D 平移**，这正是 NeuroFoil 旋钮③（`uv' = uv + angle @ W`）的精确归纳偏置。
所以本次 GT 应当让 warp 拿到比 mega-diancie 大得多的收益。**请勿为了"好看"改动
`viewShift` / `frequency` / `randomness`** —— 平移量与晶格尺度就是实验自变量。

---

## 2. 交付对象：合并后的特效参数（GT 的唯一定义）

⚠️ **GT 必须是"特效包 + 本卡预设"深合并后的结果，不是出厂包。**
出厂 `effects/voronoi-laser/effect.json` 的 ramp 是 4 色窄带（0.67–0.915）、`phase` 无噪波；
皮卡丘定稿是 6 色连续光谱（0.5919–0.8719）+ 微颗粒。两者观感差别很大，用错就是错的 GT。

合并规则见 `docs/effect-presets.md`（`mergeEffectPatch`，compile.js:501）：
对象递归合并、**数组整体替换**、标量覆盖。预设只点名 `id`/`foil`/`bloom`，
其余顶层键（`intensity`/`glints`/`edge`/`back`/`text`/`gold`）**一律沿用出厂包**。

### 2.1 合并后应生效的值

| 键 | 值 | 来源 |
| --- | --- | --- |
| `foil.field` | type voronoi, frequency **0.3**, randomness **0.24**, smooth **0**, viewShift **0.89**, addX **0**, knee **0.55** | 预设（与包同值） |
| `foil.phase` | stretch **1**, noiseScale **140**, noiseAmount **0.07**, offset **−0.035** | 预设 |
| `foil.ramp` | 10 色停，见 §2.2 | 预设（整体替换） |
| `foil.blend` / `opacity` | overlay / subject 1, background 1, frame 1 | 预设（与包同值） |
| `bloom` | strength 0.3, radius 0.4, threshold 1.0 | 预设（与包同值） |
| `intensity.default` | **0.7** ← 采集用这个 FOIL 值 | 包 |
| `glints` | sweep(dir [0.83,0.35], viewShift [1.8,0.9], sharpness 16, gain 0.22, tint foil) + sparkle(#bfe6ff, density 120, threshold 0.9, gain 0.35, maskSubject 0.6) | 包 |
| `edge` | base #8a93a6, foilMix 0.4, foilMixGain 0.15, shade [0.85,0.16], **source "field"** | 包 |
| `text` / `back` / `gold` | mode foil 0.5 / 纸底 #eef1f5 等 / #bfa26b | 包 |

### 2.2 预期编译字面量（验收锚点，`f()` = compile.js:310，4 位小数去尾零）

`foilAt` 应为：

```glsl
vec3 foilAt(vec2 uv){return ramp(field(uv)*1.0+noise(uv*140.0)*0.07+-0.035);}
```

`ramp` 应为 **9 个分支**，边界依次 `t<0.5919 / 0.6156 / 0.662 / 0.7082 / 0.7556 / 0.802 / 0.8482 / 0.8719 / else`，
色值字面量（hex/255，**不做线性化**）：

| hex | 预期 vec3 |
| --- | --- |
| #808080 | `vec3(0.502,0.502,0.502)` |
| #00d0ff | `vec3(0.0,0.8157,1.0)` |
| #0030ff | `vec3(0.0,0.1882,1.0)` |
| #8a00e6 | `vec3(0.5412,0.0,0.902)` |
| #ff0048 | `vec3(1.0,0.0,0.2824)` |
| #ffa800 | `vec3(1.0,0.6588,0.0)` |
| #22e63c | `vec3(0.1333,0.902,0.2353)` |

`field()` 应与 `handoff/neurofoil-voronoi-knee055/shader/compiled/front.glsl:11` **逐字节相同**
（knee/frequency/randomness/viewShift/smooth/warp 全部同值）。

⚠️ **knee 不再是"预设已生效"的判别锚点**：皮卡丘定稿 knee 0.55 与出厂包撞值
（producer 已在 v0.5.3 §3① 记录）。请改用 **环带起点 0.5919（包为 0.67）** 与
**相位噪波字面量 `noise(uv*140.0)*0.07`** 作锚点，并在运行时断言
`window.__holo.preset === "pikachu-boba/voronoi-laser"`（main.js:282）。

### 2.3 预期 shader 差异（相对 knee055 包，供自查）

**前提（NeuroFoil 已只读核实）**：HEAD 的 `effects/voronoi-laser/effect.json` 与
`handoff/neurofoil-voronoi-knee055/effect/voronoi-laser.json` **逐字节相同**
（两者 sha256 均为 `b3f112e5e0683c4d9108aa13212e3141f67fe7596e6b42a9015933fc155e6fc9`）。
所以本次**唯一的参数差异全部来自预设**，出厂包一个字节都没动。由此可推出下表：

| 文件 | 预期 |
| --- | --- |
| `vertex.glsl` | **逐字节不变**（只做 parallax/安全区/vUv） |
| `front.glsl` | **仅 `ramp()` 与 `foilAt()` 两行变**，其余逐字节不变 |
| `edge.glsl` | **仅 `ramp()` 变**（source="field" → `ramp(field(vUv))`，不吃 phase） |
| `back.glsl` | `ramp()` + `foilAt()` 变 |
| `compile.js` | 相对 v0.3.5 **只多了 `mergeEffectPatch`（+15 行）**，GLSL 生成函数一字未动 |

---

## 3. 平面卡的渲染语义（请确认，并写进 SEMANTICS）

`model.json`：`flat: true`、`parallax {subjectScale 1, subjectDepth 0, backgroundDepth 0}`、
`safeArea {scale 1, offset [0,0]}`、`backPrint: false`、geometry 6.3×9.45、size [863,1295]。

图层实测（producer HEAD，NeuroFoil 只读核对）：

| 层 | 尺寸 | 内容 | SHA-256 前 12 位 |
| --- | --- | --- | --- |
| `background.png` | 863×1295 RGB | **整幅原图**（天蓝底 + 上下补边） | `006de954e442` |
| `back.png` | 863×1295 RGB | 与 background **逐字节相同** | `006de954e442` |
| `subject.png` | 863×1295 RGBA | **alpha ≡ 0**（全透明） | `f5179795d6da` |
| `text.png` | 863×1295 RGBA | **alpha ≡ 0**（全透明） | `f5179795d6da` |
| `lineart.png` | 863×1295 RGB | **纯白 255** | `251f3022885a` |

代入 `front.glsl`（恒等视差 + 恒等安全区）：

- `su = parallax(uv,1,0)*1+[0,0] = uv`，`bu = parallax(uv,1,0) = uv` → **`su == bu == uv`，无视差**；
- `sub.a ≡ 0` → `col = mix(bg, subject, 0) = bg`，主体项 no-op；
- `text.a ≡ 0` → 文字项 no-op；`frame` 未提供 → `dummyClear`（main.js:293）→ no-op；
- **`tLine` 在 front.glsl 里只声明、从未采样** → lineart 纯白对正面合成无影响（只是 flat 契约要求）；
- 剩下：`bg = mix(bg, blendOp(bg,foil), uFoil*1.0)`，再 `+foil*sweep0*uFoil*0.22`
  `+vec3(0.749,0.902,1.0)*star1(bu)*uFoil*0.35`，末尾 `pow(col,2.2)` → tonemapping → sRGB。

**即：卡面 = 原图 ⊕ 镭射箔面（overlay）⊕ 扫光 ⊕ 细闪，没有任何层间错位。**
请在 `poses.json` 里逐张记录 `uScale/uDepth/uBgDepth/uSafeScale/uSafeOffset` 实测值，
并在 SEMANTICS 新增一节写明 flat 退化链（上面这几条），便于 NeuroFoil 移植时逐项对齐。

### 3.1 已知风险（如实记录，不要求本次解决）

- **细闪是亚像素的**：`star1` 用 `p*120` 格（卡面 340 px 宽 → 每格 2.83 px），
  亮线宽 `1−smoothstep(.01,.035,second−first)` ≈ 0.035 格 ≈ **0.1 px**，再乘 `sparse`（10% 格）
  与 `twinkle`。它在 GT 截图里是被 GPU 过滤后的微弱贡献，**4 通道 latent 很可能学不出来**。
  本次**照常保留**（保真于用户手机定稿的观感）；若后续证明它是主要残差来源，
  NeuroFoil 会另发一份"glints 关闭"的增补请求，**本次不要预先做变体**。
- **扫光是可学的**：`sin^16` 带宽约 17 px @340 px 卡面，随视角平移，光滑。
- `uTime` 必须为 0（reduced-motion）：`twinkle` 含 `sin(uTime*1.8+…)`，
  而 NeuroFoil 的 8 入参契约**没有时间维**，任何时间动画都无法表达。

---

## 4. 采集配方（沿用 v3.1 方法 A，但有两处**必须**改）

正面朝向语义不变：**卡片永远正面朝向、轮廓固定不动，姿态只驱动 `uView`，不旋转几何体**
（viewer 陀螺仪模式，"卡贴在玻璃上"）。权威闭式（main.js:615）：

```
uView = normalize(-sin(yaw), sin(pitch), cos(yaw)*cos(pitch))
```

姿态集不变（13 姿态 × bloom on/off = **26 张**）：
`(0,0)`、`(±45,0)`、`(0,±30)`、`(±45,±30)`×4、`(±22.5,±15)`×4。单位度，pitch ±30 / yaw ±45（main.js:16）。
文件名沿用 `pose-NN_y<yaw>_p<pitch>.png`。**本次不要求加密姿态网格**
（NeuroFoil 的 1° 密集训练集由 NumPy 移植版生成，26 张只用于校准移植版）。

### 4.1 ⚠️ 必须改①：不能再用 r1 viewer 快照

r1 / knee055 包里的 viewer 快照**没有预设机制**（`resolveEffect` / `mergeEffectPatch` /
`/presets/index.json` 都是 v0.5.0 新增）。用旧快照采 pikachu 会**静默降级成出厂观感**
（v0.5.3 §5.4 已记录过这个坑）。**必须用 HEAD v0.5.3 的 viewer 快照。**

随之而来的尺寸问题：HEAD 画布 = `stage.clientWidth/clientHeight`（main.js:375），**由布局决定**，
不再天然等于 718×611。而 `baseHalfH = geometry.height * 0.6 = 9.45 * 0.6 = **5.67**`（main.js:261），
与 mega-diancie 相同。所以：

- **请把 stage 钉到 718×611 CSS px**（CDP `Emulation.setDeviceMetricsOverride` 或等价手段），
  `pixelRatio = 1`、`zoom = 1`、ortho 相机 `pos = (0,0,20)`；
- 逐张断言 `viewport == [718,611]`、`cssViewport == [718,611]`、`pixelRatio == 1`；
- **用黑色掩码几何探针断言卡面 bbox == `[189,51,528,559]`（340×510 px）**，
  与 mega-diancie 包实测完全相同（geometry 6.3×9.45 + halfH 5.67 + 同画布 → 同投影）。

这条是本次**最重要的新验收项**：NeuroFoil 的"原生宽高比密集数据集"管线
（340×510，H/W = 1.5，不做纵向压缩）是按这个 bbox 写的。
**若 HEAD 布局无法钉到 718×611 / bbox 对不上，请停下来报告，不要默默交一个不同尺寸的画布**
——那会让 NeuroFoil 侧整条数据集管线重新标定。

### 4.2 ⚠️ 必须改②：bloom-off 等价包现在需要**配套临时预设**

旧配方（knee055 `reference/README.md`）：临时建 `effects/zz-handoff-bloomoff/effect.json` =
原包仅改 `id`/`name` 与 `bloom.strength=0`，采完删除。

**在 v0.5.0 之后这样做会丢预设**：预设按 `presets/<model>/<effect>.json` 路径绑定，
临时包 id 变了 → `presets/pikachu-boba/zz-handoff-bloomoff.json` 不存在 →
`resolveEffect` 返回出厂包 → **bloom-off 的 13 张 GT 会是 4 色窄带、无微颗粒的错误观感**。

正确做法（二选一，都要有字节级证据）：

1. **临时包 + 临时预设**：建 `effects/zz-handoff-bloomoff/effect.json`（原包改 id/name + bloom.strength=0）
   **并同时建 `presets/pikachu-boba/zz-handoff-bloomoff.json`**（内容 = 皮卡丘预设，`id` 改为临时 id）；
   以 `#pikachu-boba/zz-handoff-bloomoff` 采集；**采后两个临时文件都删除**，沙箱与仓库均无残留。
2. 若调参面板可直接把 `bloom.strength` 置 0，则页内置 0 采集（bloom 是屏幕空间后处理，不进 GLSL）。

无论哪种，**必须断言**：bloom-off 与 bloom-on 的 `vertex/front/edge/back` 四份 GLSL **逐字节相同**，
且都等于包内 `shader/compiled/*.glsl`；并断言 bloom-off 采集时
`__holo.preset` 非 null、环带起点字面量为 0.5919。

### 4.3 其余配方逐条沿用（不改）

1. 无头 Chrome（`--headless=new --use-angle=swiftshader`），**导航前**
   `Emulation.setEmulatedMedia {prefers-reduced-motion: reduce}` → `uTime=0`、ease=1。
2. URL `#pikachu-boba/voronoi-laser` 直达；换特效用查询串强制整页加载。
3. FOIL 滑杆置 **0.7**（`intensity.default`）。**视差三滑杆在 flat 卡上已置灰**（main.js:469–475），
   不要试图拖动；恒等值以 `model.json` 为契约。zoom=1。
4. CDP 点 `#gyro`（桌面 Chrome 无 `requestPermission` → 直接 `start()`），断言按钮文本 `GYRO ON`；
   先 dispatch 基准 `{beta:0, gamma:0}` 设 `gyroBase`。
5. 每姿态 dispatch `{beta: sign(p)·(|p|+1.5), gamma: sign(y)·(|y|+1.5)}`（0° 用 0），
   **补偿 1.5° 死区**（main.js:416）；`screen.orientation.angle=0`。
   陀螺仪模式下 yaw/pitch 滑杆只读，未用滑杆设姿态。
6. 等 4 个 rAF → 读 `window.__holo.uniforms` 与 `root`，**截图前断言**：
   `root.rotation` 三分量全 0、`uTime==0`、`uFoil==0.7`、`uView` 与闭式误差 ≤1e-6、`|uView|==1`(±1e-6)、
   画布 718×611、pixelRatio=1、`__holo.preset=="pikachu-boba/voronoi-laser"`、
   视差/安全区 uniform 为恒等值 → `renderer.domElement.toDataURL('image/png')`（`preserveDrawingBuffer:true`）。
7. 全程收集 console error，断言无 shader 编译/链接错误。

### 4.4 可选（非阻塞，1 张）

若方便，额外给一张 `bloom-off`、pose `(0,0)`、**FOIL=0** 的截图
（建议名 `reference/bloom-off/pose-00_y0_p0_foil0.png`，并在 `poses.json` 里单列一条）。
用途：证明"平面卡卡面 == 原图"（v0.4.0 §4.1 已测最大偏差 2/255），
给 NeuroFoil 移植版一个干净的底图基准。**不做也不阻塞交付。**

---

## 5. 交付包布局（建议全量包，沿用 knee055 结构 + 预设三件套）

```text
handoff/neurofoil-pikachu-laser/
  MANIFEST.json
  docs/            architecture.md  card-json.md  effect-json.md  effect-presets.md   ← 新增第 4 份
  effect/          voronoi-laser.json              ← 出厂包（原样）
                   voronoi-laser.merged.json       ← 深合并结果（GT 的唯一定义，新增）
  preset/          voronoi-laser.json              ← presets/pikachu-boba/voronoi-laser.json 原样（新增）
  model/           card.glb  model.json
                   layers/{subject,background,lineart,text,back}.png    ← flat 五层，text 全透明也请带上
  reference/       poses.json  README.md
                   bloom-on/pose-NN_*.png  (13)
                   bloom-off/pose-NN_*.png (13)      ← GT
  shader/          SEMANTICS.md  dump.mjs
                   compiled/{vertex,front,edge,back}.glsl   ← 由 merged 烘焙
  viewer/          README.md
                   demo/{index.html,package.json,package-lock.json,server.mjs,style.css}
                   demo/src/main.js  demo/src/effects/compile.js
                   tests/{effects-compile,viewer-switch,viewer-tuning,effect-presets,server-static,flat-viewer}.test.mjs
```

- **`shader/dump.mjs` 需要最小改动**：现版本硬读 `../effect/voronoi-laser.json`（dump.mjs:7）。
  请改成读 `../effect/voronoi-laser.merged.json`（或接受 argv 指定），
  使 `node shader/dump.mjs` 能**复现包内 compiled**。compile.js 仍从
  `../viewer/demo/src/effects/compile.js` 导入（保持交叉编译可核对）。
- **`viewer/README.md` 请写明**：如何把 stage 钉到 718×611（§4.1）、如何恢复运行
  （`npm install` 后 `node demo/server.mjs`，模型放 `../models`、特效放 `../effects`、
  **预设放 `../presets`** ← 新增，缺了会静默降级）、以及"恢复默认回到本卡预设"的语义。
- **`reference/README.md`** 沿用 knee055 的结构与像素恒定性口径，但数字按新包重测；
  请写明本次两处配方改动（HEAD 快照 + 临时预设）与 flat 无视差语义。
- **`MANIFEST.json`** 请覆盖全部文件 SHA-256，并新增字段：
  `model: "pikachu-boba"`、`flat: true`、`preset: "presets/pikachu-boba/voronoi-laser.json"`、
  `effectMerged: "effect/voronoi-laser.merged.json"`、`captureMode: "front-facing"`、
  `uViewFormula`、`producer{commit,tag:v0.5.3,branch}`、`threeVersion`、`fileCount`。
  `notes` 请记录：knee 与包撞值 → 改用环带/噪波锚点；bloom-off 需临时预设；
  stage 钉尺寸的方法与实测 bbox；flat 退化链；细闪亚像素风险。

### 5.1 禁止项（沿用，逐条不变）

不含 `demo/certs/`（私钥）、任何 `node_modules/`、`tools/`（~1.3 GB Blender）、`_archive/`、
`assets/*/build/`、`assets/*/source/`（原始件 `皮卡丘.jpg` / `皮卡丘-天蓝.png`）、
任何 `*.log`、`card.blend`；`effect/` 仅 voronoi-laser（+ merged）；**不含其他模型与其他特效**。
交接包本身不入库（`.git/info/exclude` 本地保留）。

---

## 6. 验收自查清单

**合并与烘焙**
- [ ] 出厂包 sha256 == `b3f112e5e068…`（与 knee055 包逐字节相同）→ 证明"包未动，差异只来自预设"
- [ ] `effect/voronoi-laser.merged.json` == `mergeEffectPatch(出厂包, 预设)`（对象递归 / 数组整体替换 / 标量覆盖）
- [ ] `foilAt` 含 `noise(uv*140.0)*0.07` 与 `-0.035`；`ramp` 9 分支、起点 **0.5919**、六个色值字面量符合 §2.2
- [ ] `field()` 与 knee055 包 `front.glsl:11` 逐字节相同；`vertex.glsl` 与 knee055 包逐字节相同
- [ ] `front.glsl` 仅 ramp/foilAt 两行变；`edge.glsl` 仅 ramp 变（相对 knee055 包）
- [ ] `node shader/dump.mjs` 重烘 == 包内 compiled；HEAD `compile.js` + `mergeEffectPatch` 交叉编译 == 包内 compiled
- [ ] **knee 0.55 不作为"预设生效"判据**（与包撞值）；改用环带 0.5919 + 噪波 140/0.07 + `__holo.preset`

**采集**
- [ ] 26 张：逐张 uView 闭式误差 ≤1e-6、模长 1、`root.rotation` 全 0、`uTime==0`、`uFoil==0.7`
- [ ] 逐张 `viewport==[718,611]`、`pixelRatio==1`、`zoom==1`、ortho halfH **5.67** pos (0,0,20)
- [ ] **卡面 bbox == [189,51,528,559]（340×510）**，13 姿态黑色掩码逐字节相同（差 0）
- [ ] `__holo.preset == "pikachu-boba/voronoi-laser"`（bloom-off 采集时同样非 null）
- [ ] 视差/安全区 uniform 恒等（1/0/0/1/[0,0]），`su == bu == uv`
- [ ] bloom-off 四份 GLSL 与 bloom-on **逐字节相同**；bloom-off 为 GT（D3）
- [ ] bloom-off 轮廓外像素差 **0**；金边精确 sRGB `[224,209,173]`（线性 `[0.749,0.6353,0.4196]`）
- [ ] 金边恒定性用**精确色集合**口径（差 0–1 px），**不要用 `goldInnerDiff`**（1 px 宽金环腐蚀后为 0 px，空口径）
- [ ] `edge.source="field"` → 卡边环带**颜色随姿态变化是设计行为**，几何固定即可
- [ ] 无 shader 编译/链接错误；临时 bloom-off 包与临时预设**均已删除**，仓库 HEAD 无残留

**flat 契约**
- [ ] `model.json` 含 `flat:true`、`backPrint:false`、恒等 parallax/safeArea；`layers` 五层齐全
- [ ] `background.png` 与 `back.png` 逐字节相同；`subject.png`/`text.png` alpha ≡ 0；`lineart.png` 纯白
- [ ] `background.png` 与 `assets/pikachu-boba/source/皮卡丘-天蓝.png` 逐字节相同（863×1295）
- [ ] 三张老模型的 `model.json` **不含** `flat` 键、逐字节未变；6 个特效包未变

**包与仓库**
- [ ] MANIFEST 覆盖全部文件哈希；`docs/effect-presets.md` 已随包
- [ ] 无 §5.1 禁止项；`handoff/` 仅本地保留
- [ ] 仓库 suites 全绿（v0.5.3 为 231 项： presets 42 / tuning 39 / compile 33 / static 28 / flat-model 48 / flat-viewer 12 / switch 29）

---

## 7. 给 producer 的既有问题反馈（累积，本次一并处理）

1. **`SEMANTICS.md` §2 的 Y 翻转说明与实测相反**（knee055 包 SEMANTICS.md:44–45）：
   文中写"`vUv=(0,0)` 对应卡面左上"。NeuroFoil 用 26 张 viewer 截图校准 NumPy 移植版
   （`dataset_export/holo_gt.py`，mean|Δ| = **8.322/255**，PSNR 24.63 dB 为绝对地板）实测：
   **GPU 侧 `vUv.y = 0` 在卡片底边**。请更正或至少加注实测口径。
   NeuroFoil 侧统一约定（已落地，移植时以此为准）：
   `u = (x+0.5)/W`、`v = 1 − (y+0.5)/H`（顶行 v≈1）；采样文件行 `row = (1−v)*(H−1)`
   → **文件第 0 行 = 卡片顶部**，源图层无需翻转即与数据集朝向对齐。
2. **预设机制打破了旧的 bloom-off 采集配方**（§4.2）：临时等价包必须配套临时预设，
   否则 GT 静默降级成出厂观感。建议把这条写进 `docs/effect-presets.md` 的"采集/交接"小节，
   避免下次再踩。
3. **knee 撞值削弱回归判别力**（producer 已在 v0.5.3 §6.1 记录）：本次验收锚点已改用
   环带位置 + 噪波字面量 + `__holo.preset`，请保持。
4. **`goldInnerDiff` 是空口径**（knee055 MANIFEST 已勘误）：请继续用精确金色集合口径。

---

## 8. NeuroFoil 侧处理（供参考，producer 不必执行）

1. **收到包先做只读验收**：全文件 SHA-256 核对 → `dump.mjs` 重烘字节比对 →
   26 张 uView 闭式核验 → bbox/画布核验 → 预设字面量锚点核验。**验收通过后才动 NeuroFoil 侧文件。**
2. **迁入映射**（新建 `assets/PikachuBoba/`，与 MegaDiancie 平行，互不覆盖）：

   | 包内 | NeuroFoil 本地 |
   | --- | --- |
   | `model/layers/*.png` | `assets/PikachuBoba/source/`（版权，不入库） |
   | `model/model.json`、`model/card.glb` | `assets/PikachuBoba/viewer/model/` |
   | `reference/**` | `assets/PikachuBoba/reference/`（版权，不入库） |
   | `effect/*`（含 `*.merged.json`） | `assets/PikachuBoba/viewer/effect/` |
   | `preset/*` | `assets/PikachuBoba/viewer/preset/` |
   | `shader/*`、`docs/*` | `assets/PikachuBoba/viewer/shader/`、`viewer/docs/` |
   | `viewer/**` | `assets/PikachuBoba/viewer/viewer/` |
   | `MANIFEST.json` | `assets/PikachuBoba/MANIFEST.json`（迁入后重新哈希） |

   > **2026-12-02 迁入时修订**：本表原写「layers+model.json+card.glb → `source/`，
   > effect/preset/shader/docs → `studio_project/`」，与 MegaDiancie 实际落盘布局不符，已改为上表。
   > 原映射有三处硬伤：① `HoloGT` 读 `viewer/model/model.json`、`viewer/effect/…`（`holo_gt.py:150,152`）；
   > ② `dump.mjs` 的相对路径 `../effect/…merged.json`、`../viewer/demo/…compile.js` 只在该布局下解析得到；
   > ③ `studio_project/` 与 `source/*` 都被 `.gitignore` 隐藏，会把**非版权**的 shader/effect/preset 误排除入库。

3. **移植**：`dataset_export/holo_gt.py` 改读 **`viewer/effect/voronoi-laser.merged.json`**（权威），
   拿到合并后的 ramp（10 停 / 9 分支，环带起点 0.5919）+ phase（140/0.07/−0.035）。
   **flat 无需写代码分支**：视差/安全区恒等值本就从 `model.json` 读成 uniform，
   `subject/text` 层 alpha ≡ 0 使合成自动恒等，`tLine` 本就不参与正面合成 —— 已实测确认。
   对 `reference/bloom-off/` 13 张逐像素校准，目标 mean|Δ| 与 MegaDiancie 同量级（≈8/255）。
4. **数据集**：校准通过后按 1° 网格（pitch −30…30 × yaw −45…45 = 61×91 = **5551 帧**）
   生成 **340×510 原生宽高比**训练集（不做纵向压缩），存 `assets/PikachuBoba/dataset/`。
5. **训练**：用**冻结架构**（8 入参、32/32/16、1×1 conv）。本次交接**不含**任何架构改动授权，
   也不含训练/扫参授权 —— 那些由用户在看到 GT 校验结果后另行决定。
6. **版权**（仓库公开 `Escapeey/NeuroFoil`）：皮卡丘源图与拆分层 PNG、参考截图**一律不入库**。
   现有 `.gitignore` 的 `assets/*/source/*`、`assets/*/reference/*`、`assets/*/dataset/`、
   `assets/*/studio_project/`、`*.npz`、`*.pt`、`outputs/` 通配已覆盖新卡目录，**无需新增规则**。
   由这些素材派生的任何输出 PNG 同样不入库。

# SEMANTICS — mega-diancie × voronoi-laser（镭射晶格）着色语义导读

配套 `compiled/{vertex,front,edge,back}.glsl`（`compileEffect(voronoi-laser)` 的烘焙产物，
`node shader/dump.mjs` 可复现）。viewer 侧 `demo/src/main.js` 直接把 `compileEffect` 的返回值
绑为 `ShaderMaterial.vertexShader / fragmentShader`，**浏览器里跑的就是这份 GLSL**，无二次加工。
参数全部烘焙为 GLSL 常量；只有"模型是什么"与动态量走 uniform。行号指 `compiled/front.glsl`。

**版本溯源**：本包在仓库 `v0.3.5`（commit `3ff5137`）下**原地重生成**。
effect/ 与 v0.3.4 `762b926`（NeuroFoil 交接 **v3.2** 单参数修订：`foil.field.knee` **0.7 → 0.55**；
其余渲染键与 v0.3.2 `19bf817` 用户滑条定稿版逐字节一致，仅 `description` 文案同步更新）**逐字节相同**——
v0.3.5 未动特效包，四份 `compiled/*.glsl` 与 `dump.mjs` 亦逐字节未变。
v0.3.5 的唯一改动在**模型元数据**：`model.json.parallax.backgroundDepth` **−0.25 → −0.1**（§3、§13）。
viewer/ 沿用 r1 交付快照（v0.2.0 `ce7e5dd` + 文字层回退补丁，见 §12）；model/ 的 4 张图层 PNG 与 r1 逐字节同，
`card.glb` 二进制块与 r1 逐字节同、仅 `asset.generator` 改名为 `holoforge`。
`demo/src/effects/compile.js` 在 v0.2.0 ↔ v0.3.5 之间**逐字节未变**（git diff 可证），
故 r1 快照 viewer 编译本包 effect.json 的产物与 HEAD viewer 完全一致；
沿用 r1 快照也保住画布 718×611 的画廊布局（HEAD 的调参单屏布局会改变画布尺寸）。
本包参考图为**正面朝向（front-facing）采集**：卡片几何不旋转，视角只驱动 uView（§4、§13）。

## 1. uniform 清单与来源

| uniform | 类型 | 来源（main.js，r1 快照行号） | 本交付取值 |
|---|---|---|---|
| `uTime` | float | 动画循环：`reduced && !auto ? 0 : elapsed`（main.js:449） | 0（reduced-motion 采集） |
| `uFoil` | float | `#foil` 滑杆 input；初值 = 特效包 `intensity.default` | **0.7**（voronoi-laser 默认） |
| `uScale` | float | `model.json.parallax.subjectScale`，`#scale` 滑杆可改 | 1.25 |
| `uDepth` | float | `model.json.parallax.subjectDepth`，`#depth` 滑杆 | 0.4 |
| `uBgDepth` | float | `model.json.parallax.backgroundDepth`，`#bg-depth` 滑杆 | **-0.1**（v0.3.5，原 -0.25） |
| `uSafeScale` | float | `model.json.safeArea.scale` | 1.12 |
| `uSafeOffset` | vec2 | `model.json.safeArea.offset` | (-0.06, -0.085) |
| `uBackPrint` | float | `model.json.backPrint ? 1 : 0` | 1 |
| `uView` | vec3 | **陀螺仪公式（权威）**或相机反推（见 §4），每帧更新 | 随姿态，见 poses.json |
| `tSubject,tBackground,tLine,tFrame` | sampler2D | `models/mega-diancie/layers/*.png` | 随包交付 |
| `tText` | sampler2D | **本交付模型不含文字层**；viewer 回退 `dummyClear`（全透明 1×1） | a=0 → 合成恒等 |
| `tBack`（仅 back） | sampler2D | `layers/back.png` | 随包交付 |

纹理设置：`colorSpace = THREE.NoColorSpace`（不做 sRGB 解码，采样值原样进 shader），
`anisotropy = min(renderer.capabilities.getMaxAnisotropy(), 8)`。
同一组 uniform 对象被 front/edge/back 三个 ShaderMaterial 共享（main.js:186-188）。
注意：voronoi-laser 的 front **不采样 tLine**（包内无 lineGlow），tLine 仍按契约绑定但闲置。

## 2. 顶点与 vUv 的 Y 翻转

`vertex.glsl`：`vUv = vec2(uv.x, 1.0 - uv.y)`。GLB 的 uv 原点在左下、PNG 图层原点在左上，
翻转后 `vUv=(0,0)` 对应卡面左上。`gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1)`，
无顶点位移——视差完全在片元里做（§3）。

## 3. parallax() 与安全区

```glsl
vec2 parallax(vec2 p, float s, float d){
  return (p - .5) * s + .5 + uView.xy / max(abs(uView.z), .35) * d * .14;
}
```
- `(p-.5)*s+.5`：以卡面中心为锚的采样坐标缩放。
- `uView.xy / max(abs(uView.z), .35)`：视角斜率，`abs`+下限 .35 防止掠射角除零爆炸。
- `* d * .14`：深度系数 × 全局视差增益 .14。d 为负（背景）时反向移动，产生前后层次。

应用（front.glsl:19-22）：
- 主体：`su = parallax(uv, uScale, uDepth) * uSafeScale + uSafeOffset`，再 `clamp(su,0,1)` 采样，
  且 `sub.a *= inside(su)`——安全区缩放/偏移把主体采样域推出 [0,1] 的部分直接裁掉（inside 为四边 step 乘积）。
- 背景/闪星：`bu = parallax(uv, 1., uBgDepth)`，**不吃安全区**，只 clamp 采样。
- 边框/文字：直接用 `uv`，无视差（框与字必须钉死在卡面上）。

**clamp 拉丝与 v0.3.5 的 bgDepth 修订**：背景只有 `clamp` 没有 `inside` 裁剪，
所以 `bu` 越界时 clamp-to-edge 会把边缘像素沿法向拉成条纹（主体因 `inside(su)` 不会，边框因无视差不会）。
偏移闭式：`offset_x = 0.14·|uBgDepth|·tan(yaw)/cos(pitch)`、`offset_y = 0.14·|uBgDepth|·tan(pitch)/cos(yaw)`。
`|uBgDepth|` 0.25 → 0.1 把偏移收窄 **60%**：yaw 45° 时卡面正面宽 340 px（屏幕 x∈[189,528]），
clamp 带起点由 x≈517.1 内移到 x≈524.2，落进 edge 倒角（522–524）与 gold 环（525–527）之下。
实测 bloom-off `yaw45/pitch0` 右缘可见平坦带 **4 px → 0 px**（详见 `../reference/README.md`）。
注意：**拉丝并未从数学上消除**，只是收窄并被倒角/金环遮住；更大角度或更大 |bgDepth| 仍会显现。
另注：箔面场与扫光用的是**原始 uv**（`foilAt(uv)`），不吃视差——所以 clamp 带只在箔面场饱和、
sweep=0 的姿态下才表现为"颜色沿法向恒定"的可见平坦带。

## 4. uView：两条路径**不等价**，以陀螺仪公式为权威（v3.1 修正）

viewer 有两条 uView 驱动路径：

**陀螺仪路径（权威，main.js:441-445）**——"卡贴在玻璃上"：`setGyro(true)` 把 `targetX/targetY`
归零（main.js:297），`root.rotation` 恒为 0，卡片几何不动；设备倾斜（或合成事件）经
`orientRel`（screen.orientation.angle=0 时 `{y: gamma, p: beta}`，相对首个事件的 gyroBase）
与 1.5° 死区（main.js:266）后夹取到 ±YAW_MAX/±PITCH_MAX（45/30 度），再：

```
uView = normalize(-sin(yaw), sin(pitch), cos(yaw)·cos(pitch))      （yaw/pitch 为弧度）
```

**非陀螺仪路径（main.js:447）**——滑杆/拖拽旋转卡片几何：
`uView = camera.position.applyMatrix4(inverse(root.matrixWorld)).normalize()`，
相机 OrthographicCamera position (0,0,20)，`root.rotation.set(pitch, yaw, 0)`（main.js:435）。
反旋转回本地系并归一化得闭式：

```
uView = (-sin(yaw)·cos(pitch),  sin(pitch),  cos(yaw)·cos(pitch))   （已 normalize）
```

**两式不等价**：x 分量差一个 cos(pitch) 因子，组合角下归一化结果不同。
例 yaw45°/pitch30°：陀螺仪 ≈ (−0.6667, 0.4714, 0.5774)，相机闭式 = (−0.6124, 0.5000, 0.6124)。
r1 SEMANTICS §4 称两者"逐字相同、语义一致"**不准确，本包予以修正**。
单轴姿态（pitch=0 或 yaw=0）下两式恰好重合，差异只在组合角出现。

本交付参考集走**陀螺仪路径**（正面朝向采集，§13）：NeuroFoil 手机端运行时用设备倾斜驱动视角，
与该路径同构，训练/推理映射必须一致。`reference/poses.json` 逐张记录**实测** `uniforms.uView`，
与陀螺仪闭式误差 ≤1e-6、模长 = 1。yaw/pitch 滑杆单位是度；陀螺仪模式下它们是只读显示
（animate 每帧回写整数值），**不可用滑杆设姿态**。

## 5. 颜色管线（three 0.180.0）

1. 图层纹理 `NoColorSpace` → 采样值 = PNG 里存的 sRGB 编码数，**未解码**，shader 里所有 mix/加法都在这个"原始数"空间进行。
2. front/back 主函数末尾 `pow(max(col,0), vec3(2.2))`（front.glsl:36）——近似 sRGB→linear 解码，把合成结果送进线性空间。
3. `#include <tonemapping_fragment>`：renderer `NoToneMapping` → 恒等，不压高光。
4. `#include <colorspace_fragment>`：转到**当前渲染目标**的色彩空间。走 composer 时目标是线性 RenderTarget → 此处恒等；
   真正编码发生在最后的 `OutputPass`（linear→sRGB，renderer.outputColorSpace = SRGBColorSpace）。
5. bloom 在 linear 空间做（§9），阈值 1.0 只捞 >1 的线性高光。
6. 金边 `goldMat = MeshBasicMaterial({color: new THREE.Color(...c.gold)})`（main.js:191，绑定到 `surface==='gold'` 的 mesh 在 main.js:199）。
   `c.gold` = `#bfa26b` 按 `/255` 拆的 [0.749,0.635,0.420]；0.180 默认开启 ColorManagement，
   `new THREE.Color(r,g,b)` 的数值按**线性 working space** 解释（不做 sRGB 解码），
   随后 built-in colorspace 片段再编码输出。即金边 hex 数被当线性值用，比"正确解码"偏亮——这是现状行为，移植时保持一致。
   实测：材质线性色 `[0.7490,0.6353,0.4196]` → OutputPass 编码后 sRGB 字节 **`[224,209,173]`**（bloom-off 参考图中金边像素的精确值）。
7. 清屏色 `0xffffff`（白底画廊）；`pixelRatio = min(devicePixelRatio, 1.75)`；`antialias:true`、
   `preserveDrawingBuffer:true`（SAVE 与采集依赖后者）。

## 6. front 合成顺序（front.glsl:18-36）

1. `bg = texture(tBackground, bu)`；`bg = mix(bg, blendOp(bg, foil), uFoil*1.0)`（背景箔，overlay，**满浓度**，front.glsl:25）。
2. `subject = mix(sub.rgb, blendOp(sub.rgb, foil), uFoil*1.0)`（主体箔，满浓度，front.glsl:26）。
3. `col = mix(bg, subject, sub.a)`（主体 alpha 盖背景，front.glsl:27）。
4. 边框：`fc = mix(fr.rgb, blendOp(fr.rgb, foil), uFoil*1.0)`；`col = mix(col, fc, fr.a)`（front.glsl:28-30）。
   本模型无 frame 图层 → tFrame 绑全透明哑贴图 → 此步恒等。
5. 扫光：`col += foil * sweep0 * uFoil * 0.22`（front.glsl:31）。
6. 闪星：`col += vec3(.749,.902,1) * star1(bu) * uFoil * 0.35 * (1 - sub.a*0.6)`（主体上压 40%，front.glsl:32）。
7. 文字：`tc = mix(text.rgb, foil, clamp(0.5*uFoil,0,1))`；`col = mix(col, tc, text.a)`（**foil 模式**，字染箔）。
   **本交付无文字层**，`tText` 绑全透明 dummyClear → `text.a=0` → 此步恒等（见 §12）。
8. `pow(col, 2.2)` 输出（§5，front.glsl:36）。

`blendOp` = overlay：`mix(2*b*f, 1-2*(1-b)*(1-f), step(.5, b))`（逐通道按底色半区切换 multiply/screen）。

**箔面场 foilAt（front.glsl:11-12）**：`foilAt(uv) = ramp(field(uv)*1.0 + noise(uv*5)*0.0 + 0.0)`
——phase stretch=1、noiseAmount=0、offset=0，故噪声项恒零，`foilAt = ramp(field(uv))`。

**field = 沃罗诺伊 F1 距离场 + knee 整形（front.glsl:11）**：

```glsl
vec2 a = p + uView.xy*0.89;                 // 视角滑移（viewShift 0.89，最大位移约 0.70）
vec2 q = a*0.3;                             // frequency 0.3 → 格宽 ≈ 3.33 倍卡面
vec2 id = floor(q), fr = fract(q);
float d = 9.;
for (y=-1..1) for (x=-1..1) {               // 3×3 邻域
  vec2 g = vec2(x,y);
  vec2 o = mix(vec2(.5), vec2(hash(id+g), hash(id+g+43.3)), 0.24);  // randomness 0.24：环心抖动
  d = min(d, length(g + o - fr));           // smooth=0 → 硬最小（欧氏 F1）
}
return smoothstep(0., 0.55, clamp(d/0.7071, 0., 1.));  // 归一化（中心→角距 √0.5）+ knee 0.55（v3.2）
```

- `randomness 0.24`：特征点从格心向哈希抖动位置插值 24%（0=规则晶格，1=完全随机）。
- `knee 0.55`（v3.2 修订，原 0.7）：`smoothstep(0,0.55,·)` 把距离场整形成掩码——d/0.7071 ≥ 0.55 处场值饱和到 1。
  knee 只改这一个 GLSL 字面量（front/edge/back 各一处），`vertex.glsl` 与 `compile.js` 不受影响。
- `addX 0`、`warp 0`：无 X 渐变叠加、无坐标扰动（不生成额外代码）。

**ramp 七 stop（front.glsl:10，`fract(t)` 循环）**——中性灰 plateau + 宽彩虹环带：

| stop | 颜色 | shader 常量（/255 原始数） |
|---|---|---|
| 0 → 0.67 | `#808080` 灰 plateau | (0.502,0.502,0.502) |
| 0.7296 | `#003dff` 蓝 | (0.0,0.2392,1.0) |
| 0.7892 | `#70ff58` 绿 | (0.4392,1.0,0.3451) |
| 0.8488 | `#d8254b` 品红 | (0.8471,0.1451,0.2941) |
| 0.915 → 1 | `#808080` 灰 plateau | (0.502,0.502,0.502) |

环带 [0.67, 0.915] 宽 0.245；内三色相对位置 u = 0.2432/0.4865/0.7297。
灰 plateau 上 overlay 混色 ≈ 恒等（`2*b*0.502 ≈ b`），故**环外不扰画面**；
环带内满浓度（opacity 1/1/1）彩虹随 uView 明显滑动。格宽 3.33 倍卡面 + 环径约 1.9 倍卡宽 →
画面通常只露某一个环的一段弧；viewShift 0.89 + randomness 0.24 下**极限倾角可见邻环弧段**
（v0.3.2 用户定稿取向，单环保证有意放宽，非缺陷）。

**knee ↔ 环径换算（v3.2 修订依据）**：ramp 环带 t∈[0.67,0.915] 对 `smoothstep(0,k,·)` 反解
（t=3u²−2u³，u=x/k）得 u∈[0.6154,0.8206]；再由 `d=0.7071·x`、`R=d/frequency`（f=0.3）：

| knee | 环半径 R（卡宽） | 环直径（卡宽） | 环带宽度（卡宽） |
|---|---|---|---|
| 0.7（v0.3.2） | 1.015 – 1.354 | 2.03 – 2.71 | 0.339 |
| **0.55（v0.3.4 / 交接 v3.2）** | **0.798 – 1.064** | **1.60 – 2.13** | **0.266** |

即环带整体**内移并收窄约 21%**，弧段更贴近卡面中心；单环保证进一步放宽（设计取向，非缺陷）。

## 7. 闪星 star1（front.glsl:14）

- 网格 `q = p*120`（density），`id=floor(q)`、`f=fract(q)`。
- 3×3 邻域循环：每格两个 hash 抖动 `o=(hash(id+g), hash(id+g+43.3))`，求最近距 first 与次近距 second。
- `edge = 1-smoothstep(.01,.035, second-first)`：Voronoi 边界细线（胞边界处 second≈first）。
- `sparse = step(0.9, hash(id+8.8))`：约 10% 的胞才亮（threshold）。
- `twinkle = pow(.5+.5*sin(uTime*1.8 + hash(id)*30 + uView.x*27 + uView.y*21), 6)`：时间+视角双驱动闪烁。
- 返回 `edge*sparse*twinkle`，再乘 gain 0.35、颜色 #bfe6ff 与主体掩码 `(1-sub.a*0.6)`。
- 采样坐标是 `bu`（背景视差域），不吃安全区。

## 8. uTime=0 切片里仍然"活"的量

采集强制 `uTime=0`（reduced-motion 且非 AUTO）。此时**唯一含 uTime 的项**是 twinkle 的 `uTime*1.8`，
冻结为 `hash(id)*30` 相位；其余视角依赖项全部保留：
`field` 的 `uView.xy*0.89`、sweep0 的 `dot(uView.xy,(1.8,.9))`、parallax 的 `uView.xy/…`、
twinkle 的 `uView.x*27+uView.y*21`。所以 13 张姿态图差异完全来自 uView，可复现、无时间噪声。
sweep0 = `pow(max(0,sin((dot(uv,(0.83,0.35)) + dot(uView.xy,(1.8,0.9)))*2π)), 16)`（sharpness 16，tint=foil）。
voronoi 场本身**不含 uTime**（与 noise 场不同），无时间漂移项。

## 9. bloom 的位置与参数

composer 链：`RenderPass → UnrealBloomPass(Vector2(720,1000), .18, .35, 1.0) → OutputPass`（main.js:215-217）。
构造后立刻被特效包覆盖：`bloomPass.strength/radius/threshold = c.bloom.*`（main.js:53-55），
voronoi-laser = **{strength 0.3, radius 0.4, threshold 1.0}**（v0.3.2 定稿，v0.3.4 未改）。bloom 是**屏幕空间后处理**，
不在 GLSL 内，故 `compiled/*.glsl` 与 bloom 开关无关。reference/bloom-off 的采集方法见 `reference/README.md`。

## 10. edge 与 back

- edge（edge.glsl:16）：`f=ramp(field(vUv))`（source=field，**不吃 phase**）；
  `col=mix(vec3(.5412,.5765,.651), f, clamp(.4+uFoil*.15,0,1))`（base #8a93a6，foilMix 0.4 + gain 0.15）；
  输出 `col*0.85+0.16`（shade 压暗+抬底），**不 pow2.2**（直接进 colorspace 片段）。
  注意：edge 颜色随 uView 变化是**设计行为**（箔面场驱动卡边染彩）；正面朝向采集保证的是
  卡边**几何/轮廓**逐像素固定，不是卡边颜色固定（§13）。
- back（back.glsl:17-26）：`art=texture(tBack, vec2(1-vUv.x, vUv.y))`（背面镜像）；
  纸底 #eef1f5 (0.9333,0.9451,0.9608)；grid 纹 `grid(vUv,60)*0.18` 混白；
  `uBackPrint>0.5` 时只取 art.a 印墨色 #1a2233 (0.102,0.1333,0.2)，否则混 art.rgb；
  边框 `step(0.455, max(abs(p.x),abs(p.y)))` 处混 `foilAt(vUv)*0.7`（color=foil, level 0.7）；
  `col += foilAt(vUv)*uFoil*0.15`（sheen 0.15）；末尾 pow2.2。

## 11. 复现与核对

```bash
node shader/dump.mjs          # 重烘 compiled/*.glsl，应与包内逐字节一致
```
浏览器核对：`window.__holo` 暴露 renderer/root/uniforms；材质 fragmentShader 即 `compileEffect(...).front` 等。
采集配方与逐姿态元数据见 `reference/poses.json`、`reference/README.md`。
本包 compiled/ 的 front/edge/back 与 r1（classic-holo）**不同**——特效不同；
`vertex.glsl` 与 r1 **逐字节相同**（顶点着色器只做 parallax/安全区/vUv，与特效无关，哈希已核对）。
viewer/、docs/ 与 model/ 的 4 张图层 PNG 共 **17 文件**与 r1 逐字节相同，加上 vertex.glsl 共 18 文件未变；
model/ 另有 **2 文件与 r1 不同**（v0.3.5）：`model.json` 仅 `backgroundDepth` −0.25 → −0.1，
`card.glb` 二进制块逐字节相同、仅 `asset.generator` 由 `holo-card-studio` 改为 `holoforge`。
⚠️ 因此 **`card.glb` 的整文件 SHA-256 不再与 r1 / v3.1 包相等**——若 NeuroFoil 侧用整文件哈希做"几何未变"
的判据，请改为比对 GLB 的 BIN 块（或忽略 `asset.generator` 后比对 JSON 块）。

**相对 v0.3.4 包（knee 0.55 + bgDepth −0.25，本包的直接前身）的全部差异**（逐字节核对）：

| 文件 | 变化 |
|---|---|
| `model/model.json` | 仅 `parallax.backgroundDepth` −0.25 → **−0.1**（全文仅此 1 行不同） |
| `model/card.glb` | BIN 块逐字节相同；JSON 块仅 `asset.generator` 改名 |
| `reference/bloom-{on,off}/*.png`（26 张） | 重采（同配方、同姿态、同 uView）：**24 张不同**，`pose-00_y0_p0` 两张逐字节相同（零角度 → 视差偏移 0） |
| `reference/poses.json` | `parallax.backgroundDepth` 与 26 条 `captures[].parallax.uBgDepth` 记为 −0.1；**uView 逐张未变** |
| `shader/SEMANTICS.md`、`reference/README.md` | 版本溯源、`uBgDepth` 取值、§3 clamp 拉丝说明、实测像素统计更新 |
| `effect/voronoi-laser.json`、`shader/compiled/*.glsl`（4 份）、`shader/dump.mjs` | **逐字节未变** |
| `model/layers/*.png`（4 张）、`viewer/`、`docs/`（17 文件） | **逐字节未变** |

**相对 v3.1 包 `handoff/neurofoil-voronoi`（knee 0.7）的历史差异**（v3.2 修订，逐字节核对）：

| 文件 | 变化 |
|---|---|
| `effect/voronoi-laser.json` | `foil.field.knee` 0.7 → 0.55；`description` 文案同步（其余键逐字节一致） |
| `shader/compiled/{front,edge,back}.glsl` | 各一处 `smoothstep(0.,0.7,` → `smoothstep(0.,0.55,`，别无任何差异 |
| `shader/compiled/vertex.glsl`、`shader/dump.mjs` | **逐字节未变** |
| `reference/bloom-{on,off}/*.png`（26 张） | 全部重采（同配方、同姿态、同 uView），26/26 与旧包不同 |
| `reference/poses.json` | **逐字节未变**（配方与逐张 uView 完全相同） |
| `shader/SEMANTICS.md`、`reference/README.md` | knee/环径数字与实测像素统计更新（见 §6、§13） |
| `model/`、`viewer/`、`docs/`（19 文件） | **逐字节未变** |

上表描述的是 **v3.2 相对 v3.1** 的历史差异；其中"poses.json 未变""model/ 19 文件未变"两条
**已被 v0.3.5 推翻**（见上一张表），不要拿来核对当前包。

`compile.js` 未变 → NeuroFoil 侧若已移植 v3.1/v3.2 的编译/绑定路径，**只需替换 effect 数据、模型元数据与参考图**，
无需改任何代码；`node shader/dump.mjs` 可复现本包 compiled。

## 12. 交接局部变更：文字层移除（沿用 r1）

应用户要求（印刷文字难以用神经网络拟合），**本交付包**的模型不含文字层：
`model/model.json` 的 `layers` 无 `text` 键，`model/layers/` 无 `text.png`。
仓库 HEAD 的模型仍含文字层——此差异仅存在于交付包，见 MANIFEST.notes。

连带的最小 viewer 补丁（`viewer/demo/src/main.js` 的 `loadLayers`，仅此一处）：
HEAD 把 text 当必需图层（缺省抛错）；交付快照改为 `name === 'frame' || name === 'text'` 时回退
`dummyClear`（与 frame 的既有回退同构）。其余 viewer 代码与 v0.2.0 逐字节一致。

着色器**不需要改**：compile.js 的 front 恒采样 `tText`，绑全透明纹理后
`mix(col, tc, text.a)` 因 `text.a=0` 成为恒等。故 `compiled/*.glsl` 与
`compileEffect(voronoi-laser)` 仍逐字节一致、`dump.mjs` 仍可复现、浏览器绑定仍与 compiled 相同。
参考图 26 张已用"无文字层模型 + 补丁 viewer"的临时沙箱采集（沙箱已删除），卡面无印刷文字。

NeuroFoil 侧若自研 loader：把 text 视为可选图层即可（缺省 = 无文字）；若复用本快照 viewer 则已含回退。

## 13. 正面朝向（front-facing）采集语义（v3.1 新增；v3.2 knee 0.55、v0.3.5 bgDepth −0.1 均同配方重采重测）

NeuroFoil 的 GT 定义：**卡片永远正面朝向、轮廓固定不动**，视角参数只驱动 `uView` →
视差 + 炫彩特效（箔面场、扫光、闪星）。这正是 viewer 陀螺仪模式语义（§4 权威路径）。

采集驱动（方法 A，零代码改动，合成 DeviceOrientationEvent）：
1. CDP 点击 `#gyro` 启用（桌面 Chrome 无 `requestPermission` → 直接 `start()`，main.js:308）；
2. 先 dispatch 基准事件 `{beta:0, gamma:0}`（首个事件设 gyroBase，main.js:269）；
3. 每姿态 dispatch `{beta: sign(p)·(|p|+1.5), gamma: sign(y)·(|y|+1.5)}`——**补偿 1.5° 死区**
   （main.js:266 `deadzone`）；0° 用 0。`screen.orientation.angle=0` → `orientRel` 给 `{y:gamma, p:beta}`；
4. reduced-motion 下 ease=1（main.js:432），`gyroYawS/gyroPitchS` 瞬时到位；等 4 个 rAF 后读
   `window.__holo.uniforms.uView` 核对陀螺仪闭式（容差 1e-6）再截图。
   陀螺仪模式下 yaw/pitch 滑杆是**只读显示**（animate 每帧回写），不要用滑杆设姿态。

截图前断言：`root.rotation` 三分量均为 0、`uTime==0`、uView 模长 = 1。
`poses.json` 顶层与逐张新增 `captureMode:"front-facing"`、`rootRotation:[0,0,0]`、
`uViewFormula:"normalize(-sin(yaw), sin(pitch), cos(yaw)*cos(pitch))"`，并记录逐张合成事件的 beta/gamma。

验收口径与实测结果（几何探针 + 像素分析，探针只在运行时换黑色材质，不改交付文件、不产生额外交付图）：

- **轮廓/边框/金边几何逐像素固定（已证）**：13 姿态的黑色几何掩码**逐字节相同**——轮廓 172952 px、
  bbox `[189,51,528,559]`、gold 表面 1330 px，姿态间差 0；root 旋转恒 0。
- **金边颜色（bloom-off）**：13 张精确 sRGB `[224,209,173]` 像素集的**交集 = 1330 px**（= pose-00 全集），
  即金边核心 1330 px 在 13 张中颜色与位置完全一致；**并集 = 1332 px**，另有 2 个像素各只在 1 张里
  额外命中精确金色：`pose-01_y45_p0` [416,271]、`pose-03_y0_p30` [304,159]。
  gold 环带仅 1 px 宽（腐蚀 1 px 后内部 0 px），这 2 个像素是抗锯齿与**随姿态变色的 edge 环带**混合的结果，
  几何位置不变（几何掩码已证）。如实记录为"金边逐像素固定"的全部例外。
  ⚠️ 因金环只有 1 px 宽、腐蚀后内部为 0 px，探针的 `goldInnerDiff` 恒为 0——
  "金边内部逐像素恒定"是**空口径**，有效口径是上面的精确色集合（逐张差 0–1 px）。
- **轮廓外零差异（bloom-off，已证）**：12 张对比图在几何轮廓之外与 pose-00 完全一致（差 0）
  → 姿态间差异全部落在卡片几何内部。
- **卡边染彩随姿态变化（设计行为）**：`edge.source="field"` → 边缘环带颜色 = `mix(base, ramp(field(vUv)), …)`，
  实测几何边界上 240–810 px 颜色差（v3.1 knee 0.7 时为 495–893 px）。v3.1 §4"边框逐像素固定"**按几何口径成立、按颜色口径不成立**（本特效与 classic-holo 的差异）。
- **卡面内部**：视差 + 箔面场（`p + uView.xy*0.89`）+ 扫光/闪星，实测每张 **166540–167872 px** 内部差异
  （均值 **22.6–29.8**/通道，总差 166780–168682 px）。
- **bloom-on**：辉光随亮区移动 → 金边精确色像素集变化（264–1097 px，最多时整条金边被轻微抬亮）；
  轮廓外实测仍 0 差。**逐像素恒定性验收以 bloom-off 13 张为准（D3）**，bloom-on 作观感与 bloom 贡献对照。
- 逐张 uView 实测与陀螺仪闭式误差 **0.000e+0**（26/26），模长 1，`uTime=0`，`uFoil=0.7`，画布 718×611、pixelRatio=1。
- **v0.3.5 迁移比对（新 bgDepth −0.1 vs 旧 −0.25）**：`pose-00`（yaw0/pitch0）两种 bloom 下**逐像素完全相同**；
  其余 12 姿态全变（bloom-off 差 136576–139676 px，均值 17.4–23.1/通道），差异**全部在几何轮廓内**（轮廓外 0/12）；
  几何掩码与旧包完全相同 → 证明本次只改了背景视差，未动几何与特效。
  边缘 clamp 拉丝定点抽查：`yaw45/pitch0` 右缘可见平坦带 **4 px → 0 px**（§3）。
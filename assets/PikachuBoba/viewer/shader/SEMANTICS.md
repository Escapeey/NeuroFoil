# SEMANTICS — pikachu-boba × voronoi-laser（平面卡 + 本卡预设）着色语义导读

配套 `compiled/{vertex,front,edge,back}.glsl`。**本包的权威输入是 `../effect/voronoi-laser.merged.json`**
（出厂包 ⊕ 本卡预设的深合并结果），`node shader/dump.mjs` 可核对复现（§12）。
viewer 侧 `demo/src/main.js` 直接把 `compileEffect` 的返回值绑为 `ShaderMaterial.vertexShader / fragmentShader`，
**浏览器里跑的就是这份 GLSL**，无二次加工。参数全部烘焙为 GLSL 常量；只有"模型是什么"与动态量走 uniform。
行号指 `compiled/front.glsl`。

**版本溯源**：本包在仓库 **v0.5.3**（commit `8ec9571`，branch main）下生成，viewer/ 与 docs/ 是该 commit 的**原样快照**。
模型 `pikachu-boba`（皮卡丘 · 珍珠奶茶）是**平面卡**（`model.json.flat = true`）：无层级、无深度，
只有一张底图 + 特效叠加（§3）。特效 `voronoi-laser` 的**出厂包与 knee055 包逐字节相同**；
差别全部来自第三类产物 **`presets/pikachu-boba/voronoi-laser.json`**（用户在手机上滑条定稿，v0.5.3 入库）。

## 0. 本包与 knee055（v3.2）包的两处根本差别

| | knee055 / v3.2 | **本包 / v4** |
|---|---|---|
| 模型 | mega-diancie，四层 + 视差 + 安全区 | **pikachu-boba，平面卡**：`flat:true`，视差/安全区全恒等（§3） |
| 特效数据来源 | `effect/voronoi-laser.json`（出厂包） | **`effect/voronoi-laser.merged.json`**（出厂包 ⊕ 预设） |
| ramp | 5 stop，环带 [0.67, 0.915]，蓝/绿/品红三色 | **10 stop，环带 [0.5919, 0.8719]，六色高饱和光谱**（§7） |
| phase | stretch 1 / noiseAmount 0 / offset 0（噪声恒零） | **stretch 1 / noiseScale 140 / noiseAmount 0.07 / offset −0.035**（微颗粒，§7） |
| knee | 0.55 | **0.55（与出厂包相同！）** |

⚠️ **knee 0.55 与出厂包撞值**，因此"预设是否生效"**不能用 knee 判别**。有效锚点只有三个：
1. ramp 第一个分支边界 **`t<0.5919`**（出厂包是 `t<0.67`）；
2. `foilAt` 里的字面量 **`noise(uv*140.0)*0.07+-0.035`**（出厂包是 `noise(uv*5.0)*0.0+0.0`）；
3. 运行时 **`window.__holo.preset === "pikachu-boba/voronoi-laser"`**。
本包 27 张参考图逐张核对了这三条（`reference/poses.json`）。

⚠️ **合并后 JSON 的 `description` 文案是过时的**：预设没有点名 `description`，深合并沿用出厂包文案，
于是 `voronoi-laser.merged.json` 的描述仍写着"蓝→绿→品红环带""半径 0.80–1.06 卡宽"。
**以 `foil.ramp` / `foil.field` / `foil.phase` 的实际数值与 `compiled/*.glsl` 为准**，不要读 description。
本包刻意不改这段文案——merged.json 必须是 `mergeEffectPatch(出厂包, 预设)` 的**逐字节可复现输出**。

## 1. uniform 清单与来源

| uniform | 类型 | 来源（main.js，v0.5.3 行号） | 本交付取值 |
|---|---|---|---|
| `uTime` | float | 动画循环：`reduced && !auto ? 0 : elapsed` | **0**（reduced-motion 采集） |
| `uFoil` | float | `#foil` 滑杆 input（main.js:480）；初值 = 特效包 `intensity.default` | **0.7** |
| `uScale` | float | `model.json.parallax.subjectScale` | **1.0**（平面卡恒等） |
| `uDepth` | float | `model.json.parallax.subjectDepth` | **0.0** |
| `uBgDepth` | float | `model.json.parallax.backgroundDepth` | **0.0** |
| `uSafeScale` | float | `model.json.safeArea.scale` | **1.0** |
| `uSafeOffset` | vec2 | `model.json.safeArea.offset` | **(0.0, 0.0)** |
| `uBackPrint` | float | `model.json.backPrint ? 1 : 0` | **0**（本卡 backPrint:false） |
| `uView` | vec3 | **陀螺仪公式（权威）**或相机反推（§4），每帧更新 | 随姿态，见 poses.json |
| `tSubject,tBackground,tText,tLine,tFrame` | sampler2D | `model/layers/*.png` | 随包交付（§3 说明哪些是哑贴图） |
| `tBack`（仅 back） | sampler2D | `layers/back.png` | 随包交付 |

纹理设置：`colorSpace = THREE.NoColorSpace`（不做 sRGB 解码，采样值原样进 shader），
`anisotropy = min(renderer.capabilities.getMaxAnisotropy(), 8)`。
同一组 uniform 对象被 front/edge/back 三个 ShaderMaterial 共享（main.js:321-340）。
注意：voronoi-laser 的 front **不采样 `tLine`**（包内无 lineGlow），`tLine` 仍按契约绑定但闲置。

⚠️ **读 uniform 要读 `material.uniforms`，不要读 `window.__holo.uniforms`**——见 §14 的 viewer 缺陷。

## 2. 顶点与 vUv 的 Y 翻转（**修正 knee055 SEMANTICS §2**）

`vertex.glsl` 全文只有一行：

```glsl
varying vec2 vUv;
void main(){vUv=vec2(uv.x,1.0-uv.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}
```

**推导（两步，可逐行核对）**：

1. `pipeline/geometry.py:54` 生成 glTF 顶点 uv：
   ```python
   def _uv(x, y, width, height):
       return (x / width + .5, .5 - y / height)
   ```
   这里 (x, y) 是模型空间坐标、**y 向上**。卡面**顶边** y = +h/2 → `uv.y = 0.5 − 0.5 = 0`；
   **底边** y = −h/2 → `uv.y = 1`。即 **glTF 属性 `uv.y = 0` 在卡面顶部**。
2. vertex.glsl 再翻一次：`vUv.y = 1 − uv.y`。顶边 → `vUv.y = 1`；底边 → `vUv.y = 0`。

**结论：GPU 里 `vUv = (0,0)` 对应卡面左下角，`vUv.y = 1` 是卡面顶边。**

knee055 包 `SEMANTICS.md:44-45` 写"翻转后 `vUv=(0,0)` 对应卡面左上"——**方向写反了，本包予以修正**。
NeuroFoil 交接 v4 §7.1 的实测（按错误方向贴图层，mean|Δ| = 8.322/255、PSNR 24.63 dB）与此推导一致。

与 NeuroFoil 约定的对接：NeuroFoil 用 `u = (x+0.5)/W`、`v = 1 − (y+0.5)/H`，文件第 0 行 = 卡面顶部
→ 其 `v = 1` 在顶行、`v = 0` 在底行，**与 GPU 的 `vUv` 完全同向**。
所以按该约定生成的图层**不需要再翻转**；three 的 `TextureLoader` 默认 `flipY = true`，
恰好把 PNG 顶行放到 `v = 1`，两边自洽。

无顶点位移——视差完全在片元里做（§3）。`vertex.glsl` 与 knee055 包**逐字节相同**（与特效、与模型都无关）。

## 3. 平面卡的恒等退化链（**本包新增，v4 §3 要求**）

`model.json`：`flat: true`，`parallax = {subjectScale:1, subjectDepth:0, backgroundDepth:0}`，
`safeArea = {scale:1, offset:[0,0]}`，`backPrint: false`，`size = [863, 1295]`，
`geometry = {width:6.3, height:9.45, thickness:0.045, radius:0.2}`。

```glsl
vec2 parallax(vec2 p, float s, float d){
  return (p - .5) * s + .5 + uView.xy / max(abs(uView.z), .35) * d * .14;
}
```

代入本卡取值，**逐级退化**（front.glsl:19-20）：

| 量 | 一般式 | 本卡 | 结果 |
|---|---|---|---|
| `su` | `parallax(uv, uScale, uDepth) * uSafeScale + uSafeOffset` | s=1, d=0, scale=1, offset=0 | **`su == uv`** |
| `bu` | `parallax(uv, 1., uBgDepth)` | d=0 | **`bu == uv`** |
| `sub.a` | `texture(tSubject,·).a * inside(su)` | subject.png 全透明 | **恒 0** |
| `text.a` | `texture(tText, uv).a` | text.png 全透明 | **恒 0** |
| `fr.a` | `texture(tFrame, uv).a` | 无 frame 图层 → `dummyClear` | **恒 0** |

于是 front 合成塌缩成：

```
col = bg                                  // mix(bg, subject, 0) / mix(col, fc, 0) / mix(col, tc, 0) 全恒等
col = mix(bg, blendOp(bg, foilAt(uv)), uFoil)     // 唯一真正改画面的一步
col += foilAt(uv) * sweep0 * uFoil * 0.22         // 扫光
col += vec3(.749,.902,1) * star1(uv) * uFoil * 0.35   // 闪星（sub.a=0 → 掩码因子 = 1）
col = pow(col, 2.2)
```

**没有视差、没有安全区裁剪、没有 clamp 拉丝**。knee055 §3 那整段"背景 clamp-to-edge 拉成条纹"的讨论
**在本卡不存在**：`bu == uv ∈ [0,1]`，永远不越界。视角只通过 `foilAt` / `sweep0` / `star1` 里的 `uView` 改画面。

图层文件（`model/layers/`，5 张，全部 863×1295）：
- `background.png` = `back.png` = 仓库 `assets/pikachu-boba/source/皮卡丘-天蓝.png` **逐字节相同**（天蓝底皮卡丘原图）；
- `subject.png` = `text.png` **逐字节相同**，均为全透明占位（满足 viewer 的必需图层契约，合成上恒等）；
- `lineart.png` 存在但 front 不采样（`tLine` 闲置）。

viewer 侧：`syncParallaxSliders()` 在 `flat:true` 时把 `#scale / #depth / #bg-depth` 三个滑杆
`disabled = true` 并给 label 加 `.is-flat` 置灰。**采集时不要拖这三个滑杆**（拖了也无效）。

## 4. uView：两条路径**不等价**，以陀螺仪公式为权威

**陀螺仪路径（权威）**——"卡贴在玻璃上"：`setGyro(true)` 把 `targetX/targetY` 归零，
`root.rotation` 恒为 0，卡片几何不动；设备倾斜（或合成事件）经 `orientRel`
（`screen.orientation.angle = 0` 时 `{y: gamma, p: beta}`，相对首个事件的 `gyroBase`）
与 **1.5° 死区**后夹取到 ±45°/±30°，再：

```
uView = normalize(-sin(yaw), sin(pitch), cos(yaw)·cos(pitch))      （yaw/pitch 为弧度）
```

**非陀螺仪路径**——滑杆/拖拽旋转卡片几何：
`uView = camera.position.applyMatrix4(inverse(root.matrixWorld)).normalize()`，
相机 OrthographicCamera position (0,0,20)，`root.rotation.set(pitch, yaw, 0)`。闭式：

```
uView = (-sin(yaw)·cos(pitch),  sin(pitch),  cos(yaw)·cos(pitch))   （已 normalize）
```

**两式不等价**：x 分量差一个 `cos(pitch)` 因子。例 yaw45°/pitch30°：
陀螺仪 ≈ (−0.6667, 0.4714, 0.5774)，相机闭式 = (−0.6124, 0.5000, 0.6124)。
单轴姿态（pitch=0 或 yaw=0）下两式恰好重合，差异只在组合角出现。

本交付参考集走**陀螺仪路径**（正面朝向采集，§13）。`reference/poses.json` 逐张记录**实测** `uView`，
与陀螺仪闭式误差 **0.000e+0（27/27）**、模长 = 1。
yaw/pitch 滑杆单位是度；陀螺仪模式下它们是只读显示（animate 每帧回写整数值），**不可用滑杆设姿态**。

## 5. 颜色管线（three 0.180.0）

1. 图层纹理 `NoColorSpace` → 采样值 = PNG 里存的 sRGB 编码数，**未解码**，shader 里所有 mix/加法都在这个"原始数"空间进行。
2. front/back 主函数末尾 `pow(max(col,0), vec3(2.2))`（front.glsl:36、back.glsl:26）——近似 sRGB→linear 解码。
3. `#include <tonemapping_fragment>`：renderer `NoToneMapping` → 恒等，不压高光。
4. `#include <colorspace_fragment>`：转到**当前渲染目标**的色彩空间。走 composer 时目标是线性 RenderTarget → 此处恒等；
   真正编码发生在最后的 `OutputPass`（linear→sRGB，`renderer.outputColorSpace = SRGBColorSpace`）。
5. bloom 在 linear 空间做（§10），阈值 1.0 只捞 >1 的线性高光。
6. 金边 `goldMat = MeshBasicMaterial({color: new THREE.Color(...c.gold)})`，绑到 `surface === 'gold'` 的 mesh。
   `c.gold` = `#bfa26b` 按 `/255` 拆的 [0.749, 0.635, 0.420]；0.180 默认开启 ColorManagement，
   `new THREE.Color(r,g,b)` 的数值按**线性 working space** 解释（不做 sRGB 解码），随后 built-in colorspace 片段再编码输出。
   即金边 hex 数被当线性值用，比"正确解码"偏亮——**这是现状行为，移植时保持一致**。
   实测：材质线性色 `[0.7490, 0.6353, 0.4196]` → OutputPass 编码后 sRGB 字节 **`[224, 209, 173]`**。
   本包 bloom-off 13 张里该精确色像素集 **1330 px，交集 = 并集 = 1330，对称差 0**（§13）。
7. 清屏色 `0xffffff`（白底画廊）；`pixelRatio = min(devicePixelRatio, 1.75)`（采集强制 1）；
   `antialias: true`、`preserveDrawingBuffer: true`（SAVE 与采集依赖后者）。

**给 NeuroFoil 的闭式**：底图像素 `v`（0–255）在无特效处经 `pow(v/255, 2.2)` → OutputPass sRGB 编码，
往返后应回到 `v`。本包 `reference/bloom-off/pose-00_y0_p0_foil0.png`（FOIL=0）就是这条链路的底图基准。

## 6. front 合成顺序（front.glsl:17-39）

1. `bg = texture(tBackground, clamp(bu,0,1)).rgb`（:22）；`bg = mix(bg, blendOp(bg, foil), uFoil*1.0)`（:25，overlay，**满浓度**）。
2. `subject = mix(sub.rgb, blendOp(sub.rgb, foil), uFoil*1.0)`（:26）——本卡 `sub.a = 0`，下一步即恒等。
3. `col = mix(bg, subject, sub.a)`（:27）→ **本卡 = bg**。
4. 边框 `fc`（:28-30）：`tFrame` 绑全透明哑贴图 → **恒等**。
5. 扫光 `col += foil * sweep0 * uFoil * 0.22`（:31）。
6. 闪星 `col += vec3(.749,.902,1) * star1(bu) * uFoil * 0.35 * (1 - sub.a*0.6)`（:32）→ 本卡掩码因子 = 1。
7. 文字 `tc = mix(text.rgb, foil, clamp(0.5*uFoil,0,1))`；`col = mix(col, tc, text.a)`（:33-35，**foil 模式**）→ 本卡 `text.a = 0`，**恒等**。
8. `pow(col, 2.2)` 输出（:36，§5）。

`blendOp` = overlay：`mix(2*b*f, 1-2*(1-b)*(1-f), step(vec3(.5), b))`（逐通道按底色半区切换 multiply/screen）。

⚠️ **overlay 在浅底上近似 screen**：本卡底色是天蓝（亮度 > 0.5），`step(.5, b)` 多数通道取 1 →
走 `1-2(1-b)(1-f)` 分支。**中等饱和度的箔色在浅底上几乎推不动底色**——这正是 v0.5.1 泛白的根因。
本包的六个极端色（§7）是**针对皮卡丘这张浅蓝底图**调出来的，换底图必须重调，不要当通用配方。

## 7. 箔面场 foilAt / field / ramp（**预设值**）

**foilAt（front.glsl:12）**：

```glsl
vec3 foilAt(vec2 uv){return ramp(field(uv)*1.0+noise(uv*140.0)*0.07+-0.035);}
```

- `stretch = 1` → `field(uv)*1.0`。
- `noiseScale = 140`、`noiseAmount = 0.07` → **微颗粒**：在 uv×140 的高频 value-noise 上叠 ±0.07 的相位抖动，
  把 ramp 的色带边界打碎成像素斑（用户要的"真实镭射边缘像素斑"）。
- `noise()` 是 `hash` 双线性插值，**值域 0..1（非 −1..1）**，所以这一项是**单向抬升**，均值 `noiseAmount/2 = 0.035`。
  `offset = −0.035` **恰好抵掉均值**，使环带中心不漂移。改 `noiseAmount` 时必须同步改 `offset = −noiseAmount/2`，
  否则整条环带会平移。（`+-0.035` 是编译器直接拼接负数字面量的写法，GLSL 合法。）

**field = 沃罗诺伊 F1 距离场 + knee 整形（front.glsl:11）**：

```glsl
vec2 a = p + uView.xy*0.89;                 // viewShift 0.89
vec2 q = a*0.3;                             // frequency 0.3
vec2 id = floor(q), fr = fract(q);
float d = 9.;
for (y=-1..1) for (x=-1..1) {               // 3×3 邻域
  vec2 o = mix(vec2(.5), vec2(hash(id+g), hash(id+g+43.3)), 0.24);  // randomness 0.24
  d = min(d, length(g + o - fr));           // smooth=0 → 硬最小（欧氏 F1）
}
return smoothstep(0., 0.55, clamp(d/0.7071, 0., 1.));   // knee 0.55
```

- `randomness 0.24`：特征点从格心向哈希抖动位置插值 24%。
- `knee 0.55`：`d/0.7071 ≥ 0.55` 处场值饱和到 1。**与出厂包同值**（§0 的撞值提醒）。
- `addX 0`、`warp 0`：无 X 渐变叠加、无坐标扰动。
- **场在 uv 空间算，uv 是各向异性映射到卡面的**：一个晶格胞 = 1/0.3 = 3.33 uv
  → 在 340×510 的卡面上是 **1133 px 宽 × 1700 px 高**（不是正方形）。NeuroFoil 侧若按像素建场必须还原这个比例。

**ramp 10 stop（front.glsl:10，`fract(t)` 循环）**——中性灰 plateau + 窄环带六色高饱和光谱：

| stop | 颜色 | shader 常量（/255 原始数） |
|---|---|---|
| 0 → 0.5919 | `#808080` 灰 plateau | (0.502,0.502,0.502) |
| 0.6156 | `#00d0ff` 青 | (0.0,0.8157,1.0) |
| 0.662 | `#0030ff` 蓝 | (0.0,0.1882,1.0) |
| 0.7082 | `#8a00e6` 紫 | (0.5412,0.0,0.902) |
| 0.7556 | `#ff0048` 玫红 | (1.0,0.0,0.2824) |
| 0.802 | `#ffa800` 橙 | (1.0,0.6588,0.0) |
| 0.8482 | `#22e63c` 绿 | (0.1333,0.902,0.2353) |
| 0.8719 → 1 | `#808080` 灰 plateau | (0.502,0.502,0.502) |

环带 **[0.5919, 0.8719]，宽 0.28**（出厂包 [0.67, 0.915] 宽 0.245）。
灰 plateau 上 overlay ≈ 恒等（`2*b*0.502 ≈ b`），**环外不扰画面**；环带内满浓度（opacity 1/1/1）。

**knee ↔ 环径换算**：对 `smoothstep(0,k,·)` 反解（`t = 3u²−2u³`，`u = x/k`），再由 `d = 0.7071·x`、`R = d/frequency`：

| 环带 t | u | x | d | **R（卡宽）** | R（px，x 向 / y 向） |
|---|---|---|---|---|---|
| 0.5919（内缘） | 0.5616 | 0.3089 | 0.2184 | **0.7280** | 247.5 / 371.3 |
| 0.8719（外缘） | 0.7760 | 0.4268 | 0.3018 | **1.0059** | 342.0 / 513.0 |

环直径 **1.456 – 2.012 卡宽**，环带宽 **0.278 卡宽**。
（knee055 出厂包 ramp 对应 0.798 – 1.064 卡宽；本卡预设把环带**再内移收窄**，弧段更贴近卡面中心。）
格宽 3.33 倍卡面 + 环径约 1.5–2.0 倍卡宽 → 画面通常只露某一个环的一段弧；
viewShift 0.89 + randomness 0.24 下**极限倾角可见邻环弧段**（用户定稿取向，非缺陷）。

## 8. 扫光 sweep0 与闪星 star1

**sweep0（front.glsl:24）**：

```glsl
float sweep0 = pow(max(0., sin((dot(uv,vec2(0.83,0.35)) + dot(uView.xy,vec2(1.8,0.9)))*6.2831853)), 16.0);
```

梯度模长 `|(0.83,0.35)| = 0.9008` → uv 周期 1.1102；在 340×510 卡面上沿梯度方向 **像素周期 ≈ 411.5 px**，
`sin^16` 的**半高宽 ≈ 34.5 px**（`Δphase = 2·(π/2 − asin(0.5^(1/16)))`，再换算到像素）。
是一条**窄而可学**的亮带，不是亚像素结构。`tint: "foil"` → 亮带染箔色，gain 0.22。

**star1（front.glsl:14）**：

- 网格 `q = p*120`（density 120），3×3 邻域求最近距 `first` 与次近距 `second`。
- `edge = 1-smoothstep(.01,.035, second-first)`：Voronoi 胞边界细线。
- `sparse = step(0.9, hash(id+8.8))`：约 **10%** 的胞才亮。
- `twinkle = pow(.5+.5*sin(uTime*1.8 + hash(id)*30 + uView.x*27 + uView.y*21), 6)`。
- 返回 `edge*sparse*twinkle`，再乘 gain 0.35、颜色 `#bfe6ff`、掩码 `(1-sub.a*0.6)`（本卡 = 1）。

⚠️ **亚像素风险（v4 §3.1，如实保留、未做关闭变体）**：120 胞 / uv → 在 340×510 卡面上
胞尺寸 **2.83 px 宽 × 4.25 px 高**，而边界线宽只有 **0.028 – 0.099 px（x 向）**，再乘 10% 稀疏率。
即闪星在 GT 分辨率下**基本是亚像素、稀疏、随姿态闪烁的噪点**，神经网络很难拟合，
很可能被学成噪声或被平均掉。**本包按用户定稿原样保留 glints，没有预做 glints-off 变体**——
若 NeuroFoil 侧需要干净底图，用 `reference/bloom-off/pose-00_y0_p0_foil0.png`（FOIL=0，闪星与扫光同时归零）。

## 9. uTime=0 切片里仍然"活"的量

采集强制 `uTime = 0`（reduced-motion 且非 AUTO）。此时**唯一含 uTime 的项**是 twinkle 的 `uTime*1.8`，
冻结为 `hash(id)*30` 相位；其余视角依赖项全部保留：
`field` 的 `uView.xy*0.89`、`sweep0` 的 `dot(uView.xy,(1.8,.9))`、twinkle 的 `uView.x*27+uView.y*21`。
（本卡 parallax 恒等，不含活的 uView 项。）
所以 13 张姿态图的差异**完全来自 uView**，可复现、无时间噪声。
voronoi 场本身**不含 uTime**，无时间漂移项。

**已证可复现**：**四次完全独立的采集**（各自新起服务与 Chrome、新建 profile），
27 张 PNG **每次都逐字节相同（27/27）**。后两轮分别是补 `renderedNonWhite`、
补底图那条的 `canvasShot` 字段后**整轮重跑**，不是手改 `poses.json`——顺带又各证了一遍确定性。

## 10. bloom 的位置与参数

composer 链：`RenderPass → UnrealBloomPass(Vector2(720,1000), .18, .35, 1.0) → OutputPass`。
构造后立刻被特效包覆盖：`bloomPass.strength/radius/threshold = c.bloom.*`，
本包 = **{strength 0.3, radius 0.4, threshold 1.0}**。

**bloom 是屏幕空间后处理，不在 GLSL 内**，故 `compiled/*.glsl` 与 bloom 开关无关。
本包实测：bloom-off 与 bloom-on 的**四份 GLSL 逐字节相同**，且同姿态画面差 **4829 – 144480 px**
（证明 bloom 确实改了画面，不是空开关）。采集方法见 `../reference/README.md`。

## 11. edge 与 back

**edge（edge.glsl:16）**：`f = ramp(field(vUv))`（`source: "field"`，**不吃 phase**）；
`col = mix(vec3(.5412,.5765,.651), f, clamp(.4+uFoil*.15,0,1))`（base `#8a93a6`，foilMix 0.4 + gain 0.15）；
输出 `col*0.85+0.16`（shade 压暗+抬底），**不 pow2.2**（直接进 colorspace 片段）。

⚠️ **交接文档 v4 §2.3 的字节级预期少算了一行（勘误）**：文档写"edge.glsl 仅 ramp 变"。
实际上编译器把**共用的 `foilAt` 辅助函数发进每一个片元着色器**，而 edge 的 `main()` 走的是
`ramp(field(vUv))`，**根本没有调用 `foilAt`**——它在 edge.glsl 里是**死代码**。
所以相对 knee055 包，`front/edge/back` 三份**各有且仅有 2 行不同**（第 10 行 `ramp`、第 12 行 `foilAt`），
行数不变。"edge 不吃 phase"在**语义上成立**，在字节上必然多一行。
本包已另证两条：edge 的 `main()` 不含 `foilAt` 调用；edge 的 `main()` 与 knee055 包**逐字节相同**。

edge 颜色随 uView 变化是**设计行为**（箔面场驱动卡边染彩）；正面朝向采集保证的是
卡边**几何/轮廓**逐像素固定，不是卡边颜色固定（§13）。

**back（back.glsl:17-26）**：`art = texture(tBack, vec2(1-vUv.x, vUv.y))`（背面镜像）；
纸底 `#eef1f5` (0.9333,0.9451,0.9608)；grid 纹 `grid(vUv,60)*0.18` 混白；
**本卡 `uBackPrint = 0`** → 走 `col = mix(col, art.rgb, art.a)`（直接印背面彩图，**不是**印墨色分支）；
边框 `step(0.455, max(abs(p.x),abs(p.y)))` 处混 `foilAt(vUv)*0.7`；
`col += foilAt(vUv)*uFoil*0.15`（sheen 0.15）；末尾 pow2.2。
本卡 `back.png` 与 `background.png` 逐字节相同，所以背面就是同一张皮卡丘图（镜像）。

## 12. 复现与核对

```bash
node shader/dump.mjs                    # 默认：重烘并与包内 compiled/*.glsl 逐字节比对（不写文件）
node shader/dump.mjs --write            # 重烘并覆盖
node shader/dump.mjs ../effect/voronoi-laser.json    # 换输入（出厂包）重烘，只核对不写
```

**与 knee055 包的 dump.mjs 不同**：那边默认读出厂包，本包默认读 **merged**。
拿出厂包重烘会与本包 compiled 差 ramp/foilAt 两行——**那是预设，不是 bug**。
编译器仍取自 `../viewer/demo/src/effects/compile.js`（v0.5.3 快照），包内任意 cwd 均可运行。
已核对：默认输入 → **4/4 逐字节一致**。

浏览器核对：材质 `fragmentShader` 即 `compileEffect(merged).front` 等；
uniform 读 **`material.uniforms`**（§14）。采集配方与逐姿态元数据见 `../reference/poses.json`、`../reference/README.md`。

**相对 knee055（v3.2）包的字节级差异**（已逐行核对）：

| 文件 | 变化 |
|---|---|
| `shader/compiled/vertex.glsl` | **逐字节未变** |
| `shader/compiled/{front,edge,back}.glsl` | 各 **2 行**：第 10 行 `ramp`（环带+六色）、第 12 行 `foilAt`（微颗粒）；行数不变；`field()` 逐字节未变 |
| `effect/voronoi-laser.json`（出厂包） | **逐字节未变** |
| `effect/voronoi-laser.merged.json` | **新增**（本包权威输入） |
| `preset/voronoi-laser.json` | **新增**（第三类产物） |
| `model/` | 换模型：pikachu-boba，5 张图层 + 平面卡元数据 |
| `viewer/`、`docs/` | v0.5.3 快照（knee055 用的是 r1/v0.2.0 快照 + 文字层回退补丁） |

`compile.js` 在 v0.2.0 ↔ v0.5.3 之间**逐字节未变**，所以 NeuroFoil 侧若已移植 v3.x 的编译/绑定路径，
**只需替换特效数据（用 merged）、模型元数据与参考图**，无需改任何代码。

## 13. 正面朝向（front-facing）采集语义与实测

GT 定义：**卡片永远正面朝向、轮廓固定不动**，视角参数只驱动 `uView` → 炫彩特效。
本卡无视差，所以视角**只**改箔面场/扫光/闪星。

采集驱动（方法 A，零代码改动，合成 `DeviceOrientationEvent`）：
1. CDP 点击 `#gyro` 启用（桌面 Chrome 无 `requestPermission` → 直接 `start()`）；
2. 先 dispatch 基准事件 `{beta:0, gamma:0}`（首个事件设 `gyroBase`）；
3. 每姿态 dispatch `{beta: sign(p)·(|p|+1.5), gamma: sign(y)·(|y|+1.5)}`——**补偿 1.5° 死区**；0° 用 0。
   `screen.orientation.angle = 0` → `orientRel` 给 `{y:gamma, p:beta}`；
4. reduced-motion 下 ease = 1，瞬时到位；等 **4 个 rAF** 后读 `material.uniforms.uView` 核对闭式（容差 1e-6）再截图。

**画布钉法（v4 §4.1 的"等价手段"，必须披露）**：HEAD v0.5.3 的自然布局给不出整数 718×611。
采集用 `Emulation.setDeviceMetricsOverride` 1800×1000 / deviceScaleFactor 1，
再注入**仅采集期存在**的 CSS：

```css
body.tuning-open .display{width:718px !important;height:611px !important;min-height:0 !important;min-width:0 !important;}
```

`#stage{position:absolute;inset:0}` → stage 与 `.display` 同尺寸，`ResizeObserver` 自动触发 `resize()`。
该宽度在 1800×1000 下有余量（右栏 360 + 间距 48 + 左栏 424.32 → 显示列 823.68 ≥ 718；第二行 918 ≥ 611）。
**仓库 `demo/style.css` 未改，工作树全程干净。**

**实测验收（27 张，全部通过）**：

- **画布**：`viewport == cssViewport == [718,611]`，`pixelRatio == 1`，ortho `halfH = 5.67`、`pos = (0,0,20)`，zoom 1。
- **几何逐像素固定（已证）**：13 姿态黑色几何掩码**逐字节相同**，
  **172952 px**，bbox **`[189,51,528,559]`**（= 交接文档与 knee055 包的口径），姿态间差 **0**；`root.rotation` 恒 0。
  （渲染图的非白像素为 172541 px、同 bbox——差的 411 px 是抗锯齿边界上恰好渲染成纯白的几何像素。
  **轮廓口径一律用几何掩码**，用"非白"会把边界误判成轮廓外，见 `../reference/README.md`。）
- **金边颜色（bloom-off）**：精确 sRGB `[224,209,173]` 像素集 **13 张各 1330 px，交集 = 并集 = 1330，对称差 0**。
  比 knee055 包（并集 1332、2 个例外像素）**更干净**——本卡 edge 环带在这 13 个姿态下没有把任何金边像素推离精确金色。
  ⚠️ 金环仅 1 px 宽，腐蚀后内部 0 px，**`goldInnerDiff` 是空口径**，有效口径就是这个精确色集合。
- **轮廓外零差异（已证）**：bloom-off 13 张、bloom-on 13 张，在几何轮廓之外与各自 pose-00 **差 0**。
- **卡面内部随姿态变化**：bloom-off 内部差 **0 – 131594 px**（pose-00 自比 = 0），bloom-on **0 – 159555 px**。
- **bloom 贡献**：同姿态 on/off 差 **4829 – 144480 px**；bloom-on 的金边精确色像素数 **0 – 1330**
  （`pose-01_y45_p0` 整条金边被抬亮到 0 个精确命中）→ **逐像素恒定性验收以 bloom-off 13 张为准**。
- **uView**：实测与陀螺仪闭式误差 **0.000e+0（27/27）**，模长 1；`uTime = 0`、`uFoil = 0.7`（底图基准那张为 0）。
- **预设生效**：27/27 张 `__holo.preset == "pikachu-boba/voronoi-laser"`、ramp 起点 `0.5919`、
  `foilAt` 含 `noise(uv*140.0)*0.07+-0.035`；四份 GLSL 与包内 `compiled/` 逐字节相同。
- **恒等 uniform**：27/27 张 `[uScale,uDepth,uBgDepth] == [1,0,0]`、`[uSafeScale,uSafeOffset] == [1,0,0]`。
- **无 shader 编译/链接错误、无 console error**（全程收集，0 条）。
- **PNG 无损**：27 张写盘后回读解码，与采集缓冲**逐字节相同**。
- **重采可复现**：**四次完全独立的采集**，27 张 PNG 每次 **27/27 逐字节相同**；
  `poses.json` 的 `pngSha256` 与盘上文件 27/27 相符。

## 14. 已知 viewer 缺陷：`window.__holo.uniforms` 会失效（**本包新发现**）

`demo/src/main.js:321` 的 `rebuildMaterials()` **重新赋值**模块级 `uniforms`（新建一批 `{value:…}` 对象），
而 `window.__holo.uniforms` 只在 `main.js:282`（模型加载完成时）**发布一次**。
`applyTuned()`（调参面板任何滑杆改动，防抖 60 ms）会调用 `rebuildMaterials()` →
**此后 `window.__holo.uniforms` 指向的是一个不再被渲染使用的死对象**。

后果：调试/采集脚本若读 `__holo.uniforms`，会读到**冻结在改动前那一刻**的值。
本包第一轮采集就踩了：`uView` 恒为 `(0,0,1)`、`uFoil` 恒为 0.7，而画面其实一直在正确变化。

**规避（本包采用）**：一律读 **front mesh 的 `material.uniforms`**——那是真正绑进 GPU 的那份。
`poses.json` 逐张记录 `uniformsReadFrom` 与 `holoUniformsStale`（本包 27/27 均为 `true`，因为采集必然动 bloom 滑杆）。

**渲染本身不受影响**，这是调试 API 的发布时机问题。

**仓库侧已修（v0.5.4，commit `1113b37`，2026-12-01 21:23 +08:00）**：
在 `rebuildMaterials()` 末尾补了 `if (window.__holo) window.__holo.uniforms = uniforms;`，
并加 3 条回归（去掉修复时恰好这 3 条红），仓库全量 234 项全绿。

**但本包按 v4 §4.1 要求仍钉 v0.5.3 快照，包内 viewer 不含该修复** ——
所以 `poses.json` 里 27/27 的 `holoUniformsStale: true` **依然成立，不回填**。
下游若改用 v0.5.4 及之后的仓库代码采集：`holoUniformsStale` 会变 `false`，
**27 张 PNG 不受影响**（修复只动调试钩子，渲染路径、参数、GLSL 一个字节没变）。
`v0.5.3 → HEAD` 在 `demo/` 下的唯一差异就是 `demo/src/main.js` 那一行 + 3 行注释。

## 15. 给 NeuroFoil 的移植要点

1. **用 `effect/voronoi-laser.merged.json`**，不要拿出厂包直接编译（会丢掉预设，画面完全不同）。
2. **knee 0.55 撞值**：判别预设生效请用 ramp 起点 0.5919 / `noise(uv*140.0)*0.07` / `__holo.preset`（§0）。
3. **平面卡**：`flat:true` → 视差/安全区全恒等，subject/text/frame 三层 alpha 恒 0。
   自研 loader 可以把这三层当可选；复用本快照 viewer 则已按契约绑了全透明占位图。
4. **Y 翻转按 §2 的推导**（`vUv=(0,0)` 是卡面**左下**），knee055 SEMANTICS 那句是反的。
5. **场在 uv 空间**，晶格胞在 340×510 上是 1133×1700 px，不是正方形（§7）。
6. **闪星是亚像素噪点**，按原样保留；需要干净底图用 FOIL=0 那张（§8）。
7. **金边 hex 当线性值用**（§5.6），移植时保持这个"偏亮"的现状行为，否则 GT 对不上。
8. **`goldInnerDiff` 是空口径**，用精确色集合（§13）。
9. **读 uniform 读 `material.uniforms`**（§14）。
10. **merged.json 的 `description` 文案过时**，以数值与 GLSL 为准（§0）。
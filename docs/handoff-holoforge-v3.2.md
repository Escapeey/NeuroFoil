# HoloForge → NeuroFoil 交接增补 v3.2：voronoi-laser 场 knee 0.7 → 0.55（重烘焙 + 重采）

- **日期**：2026-11-30
- **接收方**：HoloForge（`C:\Users\d00944037\workspace\holo-card-studio`）仓库内工作的 agent
- **基线**：tag `v0.3.2`（`19bf817`），即 `handoff/neurofoil-voronoi` 交付包
- **性质**：单参数修订。**只改 `foil.field.knee` 0.7 → 0.55**，其余特效参数、模型、viewer 代码、
  采集方式（v3.1 正面朝向陀螺仪）全部不变。需重烘焙 effect.json + compiled GLSL，并重采 reference/。

---

## 1. 唯一改动

`effects/voronoi-laser/effect.json` 的 `foil.field`：

```json
"field": {"type": "voronoi", "frequency": 0.3, "randomness": 0.24, "smooth": 0, "viewShift": 0.89, "addX": 0, "knee": 0.55}
```

仅 `knee` 由 `0.7` 改为 `0.55`。其余所有键（intensity 0.7、phase、ramp、blend、opacity、
text、glints、edge、back、gold、bloom 0.3/0.4/1.0）与 v0.3.2 **逐字节相同**。

## 2. 预期 shader 影响（供自查）

`field()` 的距离场整形 `smoothstep(0., 0.7, clamp(d/0.7071, 0., 1.))` →
`smoothstep(0., 0.55, clamp(d/0.7071, 0., 1.))`。

- **front.glsl / edge.glsl / back.glsl 三者都烘焙了 field()**（edge.source="field"、
  back.border.color="foil" 均走 foilAt→field），故这三个编译产物都会变；
- **vertex.glsl 不变**（只做 parallax/安全区/vUv，与场无关）；
- **compile.js 不变**（v0.2.0↔HEAD 逐字节未变，本次仍不应改编译器）；dump.mjs 不变。

观感上 knee 变小使场更早饱和（d/0.7071 ≥ 0.55 即 d ≥ 0.389 处场值=1），彩环 annulus
（场值 ∈ [0.67, 0.915)）**内移、变窄**：环半径约从 1.02–1.35 卡宽变为 ~0.80–1.06 卡宽，
带宽 ~0.34 → ~0.27 卡宽，卡面上可能切到更多环。请目视确认观感符合预期。

## 3. 采集（与 neurofoil-voronoi 完全一致，不改方法）

沿用 v3.1 正面朝向陀螺仪配方（方法 A，零代码改动）：

- 无头 Chrome + SwiftShader，导航前模拟 `prefers-reduced-motion: reduce`（uTime=0、ease=1）；
- CDP 点 `#gyro` → dispatch 基准 `{beta:0,gamma:0}` → 每姿态
  `{beta: sign(p)·(|p|+1.5), gamma: sign(y)·(|y|+1.5)}`（补偿 1.5° 死区）；
- **FOIL=0.7**、zoom=1、ortho halfH=5.67 pos=(0,0,20)、画布 **718×611** pixelRatio=1；
- bloom-off 用临时 strength=0 等价包（采后删除），bloom-on 0.3/0.4/1.0；
- 无文字层模型 + r1 text 回退补丁 viewer 快照（沿用）；
- 截图前断言 `root.rotation` 三分量均 0、`uTime==0`、uView 模长=1。

姿态集不变（13 姿态 × bloom on/off = 26 张）：
`(0,0)`、`(±45,0)`、`(0,±30)`、`(±45,±30)`×4、`(±22.5,±15)`×4。pitch 维持 ±30（D4）。

uView 权威闭式不变：`normalize(-sin(yaw), sin(pitch), cos(yaw)·cos(pitch))`。
**角度未变 → 逐张 uView 实测值与 neurofoil-voronoi 完全相同**，变的只是像素。

## 4. 交付件（建议全量包，`handoff/neurofoil-voronoi-knee055/`，仅本地保留）

特效数据变了，建议仍交**全量 54 文件包**（与 neurofoil-voronoi 同布局），便于整包验收。
相对 neurofoil-voronoi 的预期变更：

- **改**：`effect/voronoi-laser.json`、`shader/compiled/{front,edge,back}.glsl`、
  `shader/SEMANTICS.md`（§6 knee 与环径数字更新）、`reference/bloom-on|off/*.png`（26 张）、
  `MANIFEST.json`（新哈希 + notes 记录本次 knee 修订）；
- **不变**：`model/*`、`viewer/*`、`docs/*`、`shader/compiled/vertex.glsl`、`shader/dump.mjs`、
  **`reference/poses.json`**（只记录角度/uView/采集元数据，与 knee 无关，应逐字节相同）、
  `reference/README.md`（若未提 knee 则不变）；
- **无删除**（effect id 仍为 voronoi-laser）。

请在 MANIFEST.notes 写明：本次仅 knee 0.7→0.55；compile.js/vertex.glsl/poses.json 未变；
viewer 快照仍沿用 r1（718×611 + text 补丁）；偏差沿用 neurofoil-voronoi（D2=0.7、D3 bloom-off=GT、
D4 ±30、edge 颜色随 uView 变化为设计行为、无文字层）。

## 5. 验收自查

- [ ] effect.json 仅 knee=0.55，其余与 v0.3.2 逐字节一致
- [ ] `node shader/dump.mjs` 重烘与包内 compiled 逐字节一致；用 HEAD compile.js 交叉编译一致
- [ ] front/edge/back.glsl 的 field() 为 `smoothstep(0.,0.55,…)`；vertex.glsl 哈希与 neurofoil-voronoi 相同
- [ ] compile.js 哈希不变；dump.mjs 不变
- [ ] 26 张正面朝向：逐张 uView 与陀螺仪闭式误差 ≤1e-6、模长=1、root 旋转恒 0、uTime=0、FOIL=0.7、718×611、pixelRatio=1
- [ ] 轮廓/边框/金边几何逐像素固定（黑色掩码探针 13 姿态差 0）；bloom-off 金边 sRGB [224,209,173]
- [ ] bloom-off 为 GT（strength=0 等价包，GLSL 与开 bloom 逐字节一致）；bloom-on 0.3/0.4/1.0
- [ ] 仍无文字层；poses.json 与 neurofoil-voronoi 逐字节相同
- [ ] SEMANTICS §6 knee/环径数字已更新；MANIFEST 覆盖全部 54 文件、未变文件哈希与 neurofoil-voronoi 一致
- [ ] 包内不含 v3 §5 禁止项；仓库 HEAD 无残留改动

## 6. NeuroFoil 侧处理（供参考，producer 不必执行）

NeuroFoil 本地 `assets/MegaDiancie/` 已**回退到 v0.3.2 验收基线（knee 0.7）**，保持
effect↔GLSL↔reference↔MANIFEST 内部一致，等待本包。收到后先做哈希 + 编译复现 + 陀螺仪 uView
核验，再按映射替换变更文件、更新 MANIFEST、重新哈希。GT 移植（v0.0.4）将以新基线
（knee 0.55、固定正面卡面 + 陀螺仪 uView 解析函数）为目标，对 `reference/bloom-off/` 逐像素校验。
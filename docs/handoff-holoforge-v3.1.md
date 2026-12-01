# HoloForge → NeuroFoil 交接增补 v3.1：参考图改为"正面朝向"采集

- **日期**：2026-11-27
- **接收方**：HoloForge（`C:\Users\d00944037\workspace\holo-card-studio`）仓库内工作的 agent
- **基线**：tag `v0.2.0`（`ce7e5dd`），与 r1 交付包（MANIFEST.handoffVersion=3）相同
- **性质**：v3 的增补修订，**只重采 reference/**。模型、特效、shader、viewer 代码均不需改动
  （沿用 r1 的无文字层模型 + text 回退补丁快照）。

---

## 1. 问题与需求

r1 参考图用**滑杆路径**采集：`root.rotation.set(pitch, yaw, 0)`（main.js:435），
卡片几何体随姿态旋转，图里卡是斜的。

NeuroFoil 的 GT 定义是：**卡片永远正面朝向、轮廓固定不动**，视角参数只驱动
`uView` → 视差 + 炫彩特效（箔面场、扫光、线描辉光、闪星）。这正是 viewer 已有的
**陀螺仪模式**语义（main.js:257 注释"卡贴在玻璃上：画面不动"）：

- `setGyro(true)` 将 `targetY/targetX` 归零（main.js:297）→ root 旋转恒为 0；
- `uView = normalize(-sin(yaw), sin(pitch), cos(yaw)·cos(pitch))`（main.js:445）。

**请按此语义重采 v3 §3.4 的同一姿态集（13 姿态 × bloom on/off = 26 张）。**

### 1.1 uView 公式以陀螺仪路径为准（并修正 SEMANTICS §4）

两条路径的公式**并不等价**：陀螺仪是 `(-sin y, sin p, cos y·cos p)` 归一化，
相机反推闭式是 `(-sin y·cos p, sin p, cos y·cos p)`（x 分量差一个 cos p）。
组合角下归一化结果不同（如 yaw45/pitch30：陀螺仪 ≈ (−0.6667, 0.4714, 0.5774)，
相机闭式 = (−0.6124, 0.5000, 0.6124)）。r1 SEMANTICS §4 称两者"逐字相同、语义一致"
**不准确，请修正**。

新参考集以**陀螺仪公式**为权威：NeuroFoil 手机端运行时用设备倾斜驱动视角，
与 viewer 陀螺仪路径同构，训练/推理映射必须一致。poses.json 逐张记录**实测**
`uniforms.uView`，并与该闭式核对。

## 2. 采集配方（在 r1 确定性配方基础上改姿态驱动方式）

不变项：无头 Chrome + SwiftShader、导航前模拟 `prefers-reduced-motion: reduce`
（uTime=0、ease=1）、FOIL=0.65、视差滑杆保持 model.json 初值、zoom=1、
ortho halfH=5.67 pos=(0,0,20)、画布 718×611 pixelRatio=1、
`#mega-diancie/<effect>` 直达、bloom-off 用临时 strength=0 等价包（采后删除）、
无文字层模型 + r1 补丁 viewer。

姿态驱动改为陀螺仪路径，两种做法任选（优先 A，零代码改动）：

**A. 合成 DeviceOrientationEvent（推荐）**
1. CDP 点击 `#gyro` 启用（桌面 Chrome 无 `requestPermission`，直接 start）；
2. 先 dispatch 基准事件 `{beta:0, gamma:0}`（首个事件设 gyroBase）；
3. 每姿态 dispatch `{beta: sign(p)·(|p|+1.5), gamma: sign(y)·(|y|+1.5)}`
   —— **补偿 1.5° 死区**（main.js:266 `deadzone`）；0° 用 0 即可。
   `screen.orientation.angle=0` 时 `orientRel` 给出 `{y: gamma, p: beta}`（main.js:264）；
4. reduced-motion 下 ease=1，`gyroYawS/gyroPitchS` 瞬时到位；等 4 个 rAF 后读
   `window.__holo.uniforms.uView` 核对闭式（容差 1e-6）再截图。
   注意：陀螺仪模式下 yaw/pitch 滑杆是**只读显示**（animate 每帧回写），不要用滑杆设姿态。

**B. 采集专用局部补丁（仅当 A 不可行）**
临时沙箱里把姿态驱动改为"root 旋转恒 0 + 直接 set uView 闭式"，做法与 r1 的
text 补丁同等要求：最小 diff、写入 MANIFEST.notes、沙箱采后删除、仓库 HEAD 无残留。

无论 A/B：截图前断言 `root.rotation` 三分量均为 0、`uTime==0`。

## 3. 交付件（增量包，建议 `handoff/neurofoil-r2/`，仅本地保留）

```text
handoff/neurofoil-r2/
├── MANIFEST.json          # 完整 54 文件清单：reference/* 与 SEMANTICS.md 更新哈希，
│                          # 其余文件哈希不变；notes 记录本次重采与 §4 修正
├── reference/             # 26 张新图 + poses.json + README.md（文件名沿用 pose-NN_y<yaw>_p<pitch>.png）
└── shader/
    └── SEMANTICS.md       # §4 修正（两路径不等价）+ 新增"正面朝向采集语义"小节
```

poses.json 要求：
- 结构沿用 r1（逐张 yaw/pitch/time/intensity/zoom/viewport/pixelRatio/bloom/bloomParams/camera/uView/parallax）；
- 顶层与逐张新增 `captureMode: "front-facing"`、`rootRotation: [0,0,0]`、
  `uViewFormula: "normalize(-sin(yaw), sin(pitch), cos(yaw)*cos(pitch))"`；
- `uView` 为实测值，与闭式误差 ≤1e-6。

姿态集不变：`(0,0)`、`(±45,0)`、`(0,±30)`、`(±45,±30)`×4、`(±22.5,±15)`×4。
pitch 维持 ±30（D4 不变）；强度 0.65（D2 不变）；bloom-off 为 GT（D3 不变）。

## 4. 验收自查

- [ ] 26 张图卡片轮廓/边框/金边**逐像素固定**（正面朝向、无几何旋转）；
      姿态间差异只出现在卡面内部（视差 + 特效）
- [ ] 逐张实测 uView 与陀螺仪闭式一致（≤1e-6），模长=1；root 旋转恒 0
- [ ] uTime=0、FOIL=0.65、zoom=1、718×611、pixelRatio=1，与 r1 相同
- [ ] bloom-off 仍用 strength=0 等价包采集，GLSL 与 classic-holo 逐字节一致
- [ ] 仍为无文字层模型；`shader/compiled/*.glsl` 哈希与 r1 完全相同（shader 未动）
- [ ] SEMANTICS §4 已修正；MANIFEST 覆盖全部 54 文件、未变文件哈希与 r1 一致
- [ ] 包内不含 v3 §5 禁止项；仓库 HEAD 无残留改动

## 5. NeuroFoil 侧处理（供参考，producer 不必执行）

收到后增量替换 `assets/MegaDiancie/reference/` 与 `viewer/shader/SEMANTICS.md`、
更新 `assets/MegaDiancie/MANIFEST.json`，重新哈希核验。GT 移植（v0.0.4）将以
"固定正面卡面 + uView 解析函数"为目标——与逐像素 Python 渲染器直接对齐。
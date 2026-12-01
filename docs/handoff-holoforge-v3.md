# HoloForge → NeuroFoil 交接文档 v3

- **日期**：2026-11-27
- **接收方**：`C:\Users\d00944037\workspace\holo-card-studio`（HoloForge）仓库内工作的 agent
- **发起方**：NeuroFoil（`C:\Users\d00944037\workspace\NeuroFoil`）
- **基线**：HoloForge tag `v0.1.2`，HEAD `6a97717`（"v0.1.2: 修复切特效后表面角色丢失"）
- **取代**：交接文档 v2（`docs/handoff-holoforge-v2.md`，基线 v0.0.1）。v2 的核心顾虑
  "viewer 未建成、无可移植 shader" 已消除：**统一 viewer 已落地（v0.1.0），
  `effect.json → GLSL` 编译器 `demo/src/effects/compile.js` 已实现并有 Node 测试**。
  本文档按 viewer 快照路线（v2 §3.2 的 A 案）重写交付要求。

---

## 0. 任务一句话

请按下文第 3 节清单，在 HoloForge 仓库内生成一个**交付件包**（建议路径
`handoff/neurofoil/`，gitignored，仅本地保留）。用户会手动把包迁移到 NeuroFoil。
**你不需要、也不应该改动 NeuroFoil 的任何文件。**

## 1. 背景：NeuroFoil 要拿它做什么

NeuroFoil 用神经渲染复现闪卡随视角变化的光学效果：离线渲染"视角 → 卡面外观"
的训练集（GT），用小网络拟合，手机上只做前向推理。因此需要：

1. **卡面图层资产**（注册后的权威版本）；
2. **几何 / 视差 / 安全区契约**（`model.json`）；
3. **特效的精确语义**——GT 渲染器要在 Python 里**逐像素复现** viewer 的卡面
   fragment shader。现在权威依据就是 `compile.js` 生成的 GLSL 本身；
4. **已知视角下的参考截图**，校验 GT 移植。

NeuroFoil 侧规格：输入为二维视角参数（俯仰/旋转），渲染分辨率 512×512，
规格书视角域为双 ±45°。**训练目标是 `uTime = 0` 的静态切片**（网络输入不含时间），
对应 viewer 的 `prefers-reduced-motion` 行为。

## 2. 基线快照（请核对一致后再动手）

### 2.1 模型与特效（自 v0.0.1 起未变）

| 项 | 值 |
| --- | --- |
| 目标模型 | `models/mega-diancie/`（`card.glb` + `model.json` + `layers/`） |
| 目标特效 | `effects/pink-diamond/effect.json`（粉钻，schema 1） |
| 图层 | subject / background / text / lineart / back，全部 1248×1744；subject、text、back 为 RGBA，background、lineart 为 RGB；无 frame |
| 几何 | 6.3 × 9.45 × 0.045，圆角 0.2（2:3 卡面，图层 5:7 拉伸贴合） |
| parallax | `{subjectScale: 1.25, subjectDepth: 0.4, backgroundDepth: -0.25}` |
| safeArea | `{scale: 1.12, offset: [-0.06, -0.085]}` |
| backPrint | `true`（背面墨罩由特效上色） |

### 2.2 viewer（v0.1.0–v0.1.2 新增，GT 移植的关键事实）

| 项 | 值（出处） |
| --- | --- |
| 编译器 | `demo/src/effects/compile.js`：纯 JS、不依赖 three，Node 可直接运行；特效参数烘焙为 GLSL 常量，动态量留 uniform |
| uniform | `uTime uFoil uView uScale uDepth uBgDepth uSafeScale uSafeOffset uBackPrint` + 采样器 `tSubject tBackground tText tLine tBack tFrame` |
| 视角范围 | yaw ±45°、**pitch ±30°**（`main.js` `YAW_MAX/PITCH_MAX`；滑杆同值）。⚠ 与 NeuroFoil 规格双 ±45° 不一致，见 D4 |
| uView（非陀螺仪） | `camera.position` 经 `inverse(root.matrixWorld)` 变换后归一化（`main.js` animate）；陀螺仪模式为 `(-sin y, sin p, cos y·cos p)` 归一化 |
| 相机 | 正交相机，`halfH = geometry.height × 0.6`（mega-diancie 为 5.67），位置 (0,0,20)，zoom 范围 0.82–1.18 |
| uTime | `reduced && !auto ? 0 : elapsed`；`prefers-reduced-motion` 时冻结为 0 且缓动系数为 1（姿态即时到位） |
| uFoil | 强度滑杆值，pink-diamond default **0.65**（range 0–1.2） |
| 色彩管线 | 贴图 `NoColorSpace`；renderer `outputColorSpace = SRGB`、`NoToneMapping`；front/back shader 末尾 `pow(col, 2.2)` 后接 `tonemapping_fragment` / `colorspace_fragment` include |
| 后处理 | EffectComposer：RenderPass → **UnrealBloomPass**（pink-diamond：strength 0.2 / radius 0.4 / threshold 0.95）→ OutputPass。⚠ bloom 是屏幕空间后处理，见 D3 |
| three 版本 | **0.180.0**（`demo/package.json`；importmap 指向本地 node_modules） |
| 调试钩子 | `window.__holo = {ready, modelId, effectId, renderer, root, uniforms, reset}`；SAVE 按钮输出 `composer.render()` 后的 PNG |
| 测试 | `tests/effects-compile.test.mjs`（Node，无浏览器）；`tests/viewer-switch.test.mjs`（CDP） |

若仓库实际状态与上表不符，以仓库为准，并在 MANIFEST.notes 注明差异。

## 3. 交付件包结构

```text
handoff/neurofoil/
├── MANIFEST.json          # 见 3.1
├── model/
│   ├── card.glb           # 复制 models/mega-diancie/card.glb
│   ├── model.json         # 复制 models/mega-diancie/model.json
│   └── layers/            # 复制 models/mega-diancie/layers/ 全部 5 张 PNG
├── effect/
│   └── pink-diamond.json  # 复制 effects/pink-diamond/effect.json
├── viewer/                # 见 3.2 —— viewer 快照（GT 移植的权威依据）
├── shader/                # 见 3.3 —— 编译产物 + 语义说明
├── reference/             # 见 3.4 —— 校验截图 + poses.json
└── docs/
    ├── card-json.md       # 复制 docs/card-json.md
    ├── architecture.md    # 复制 docs/architecture.md
    └── effect-json.md     # 复制 docs/effect-json.md（v0.1.0 新增契约）
```

### 3.1 MANIFEST.json

```jsonc
{
  "handoffVersion": 3,
  "producer": {"repo": "HoloForge", "commit": "<实际 HEAD>", "tag": "v0.1.2"},
  "model": "mega-diancie",
  "effect": "pink-diamond",
  "threeVersion": "0.180.0",
  "files": {"<相对路径>": "<SHA-256>", "...": "..."},   // 包内所有文件
  "notes": "与基线快照的差异、D2–D4 的回答、截图采集方式等"
}
```

### 3.2 `viewer/` —— viewer 快照

复制以下文件（保持相对目录结构，保证快照自洽、只读代码即可还原 shader）：

- `demo/index.html`、`demo/style.css`
- `demo/src/main.js`、`demo/src/effects/compile.js`
- `demo/package.json`、`demo/package-lock.json`（锁定 three 0.180.0 及依赖）
- `demo/server.mjs`（可选但建议：NeuroFoil 侧可能本地跑起来核对）
- `tests/effects-compile.test.mjs`、`tests/viewer-switch.test.mjs`

**不要**复制 `node_modules/`、`certs/`。在 `viewer/README.md` 里写明恢复运行方式
（`npm install && npm start`，仓库根目录需有 models/ 与 effects/）。

### 3.3 `shader/` —— 编译产物 + 语义说明

1. **`shader/compiled/`**：用 Node 运行 `compileEffect(pink-diamond 的 effect.json)`，
   把返回的 `vertex` / `front` / `edge` / `back` 四段 GLSL **原样**落盘为
   `vertex.glsl` / `front.glsl` / `edge.glsl` / `back.glsl`，附生成脚本
   `dump.mjs`（可复现）。这是烘焙后的最终 shader，NeuroFoil 移植的直接对象。
2. **`shader/SEMANTICS.md`**：代码已是权威，本文档只做"导读 + 陷阱清单"，须覆盖：
   - uniform 清单与来源（哪个来自 model.json、哪个来自滑杆、哪个逐帧计算）；
   - `vUv = (uv.x, 1-uv.y)` 的 Y 翻转；`parallax()` 公式与 safeArea 施加位置；
   - 非陀螺仪 `uView` 的推导（正交相机 + root 旋转）；
   - 色彩管线全链路：贴图 NoColorSpace → shader 内 `pow(col, 2.2)` →
     NoToneMapping → OutputPass 的 sRGB 编码；`THREE.Color(...c.gold)` 的
     色彩空间解释（three 0.180 ColorManagement 下按 linear 还是 sRGB 处理）；
   - front 的合成顺序（bg 箔化 → subject → frame → glints → text → pow2.2）；
   - sparkle 的伪随机（hash 函数、3×3 邻域、twinkle 对 uTime/uView 的依赖）；
   - `uTime = 0` 切片下哪些项仍随视角变化（应全部是 `(uv, uView)` 的解析函数）；
   - bloom 在链路中的位置与参数（配合 D3 的决定）。

### 3.4 `reference/` —— 校验截图

**确定性采集配方**（建议写入 `reference/README.md`）：

1. 浏览器模拟 `prefers-reduced-motion: reduce` → `uTime = 0`、缓动即时到位；
2. URL hash 直达 `#mega-diancie/pink-diamond`；FOIL 滑杆置 **0.65**（D2）；
   视差滑杆保持 model.json 值（scale 1.25 / depth 0.4 / bg-depth −0.25）；
3. 用 yaw/pitch 滑杆（或 `window.__holo`）设定姿态，等画面稳定后 SAVE 截图；
4. 记录每张：`{file, yaw, pitch, time: 0, intensity: 0.65, zoom, viewport: [w,h],
   pixelRatio, bloom: true|false, camera: "ortho halfH=5.67 pos=(0,0,20)"}`。

姿态集（yaw, pitch，度；pitch 按 viewer 实际范围 ±30° 取端点）：
`(0,0)`、`(±45,0)`、`(0,±30)`、`(±45,±30)` 四角、`(±22.5,±15)` 四角，共 13 张。

**bloom 双份**（配合 D3）：同一姿态集分别交付 bloom 开/关两套
（关 bloom 可临时把 strength 置 0，注明做法），子目录 `reference/bloom-on/`、
`reference/bloom-off/`，汇总 `reference/poses.json`。
NeuroFoil 的 GT 是逐像素解析函数，倾向以 **bloom-off** 为训练目标、bloom-on 仅作
视觉对照——若你同意，在 MANIFEST.notes 确认；若有异议，说明理由。

截图优先卡面区域裁剪（或记录裁剪框）；用 SAVE 原图也可，但须记录完整视口参数。

## 4. 验收清单（交付前自查）

- [ ] `model/layers/` 5 张 PNG 均 1248×1744，与 `models/mega-diancie/layers/` 逐字节一致
- [ ] `model/model.json`、`effect/pink-diamond.json` 与仓库源文件逐字节一致
- [ ] `viewer/` 快照文件与仓库 HEAD 逐字节一致；不含 node_modules / certs
- [ ] `shader/compiled/` 四段 GLSL 可由 `dump.mjs` 一键复现，且与浏览器实际绑定的
      fragmentShader 一致（可用 `window.__holo` 或 CDP 抽查）
- [ ] SEMANTICS.md 覆盖 3.3 第 2 条全部要点
- [ ] reference/ 两套各 13 张，poses.json 参数齐全、可复现
- [ ] MANIFEST.json 覆盖包内全部文件 SHA-256，commit 真实可解析，D2–D4 已回答
- [ ] 包内不含第 5 节禁止项

## 5. 禁止放入交付件

- `demo/certs/`（私钥）、任何 `node_modules/`
- `tools/`（约 1.3 GB Blender）、`assets/*/build/`、`*.log`
- `_archive/` 全部内容（旧版单卡 demo 已作废）
- `assets/mega-diancie/source/` 原始素材（**注册后的 layers/ 才是权威版本**）
- 其他模型（cyber-cat、mecha-koi）与其他特效包（本次只要 mega-diancie × pink-diamond）
- `card.blend`、Blender 渲染图

## 6. NeuroFoil 侧目标映射（供用户迁移参考，producer 不必执行）

| 交付件 | NeuroFoil 目标 |
| --- | --- |
| `model/layers/{subject,background,text,lineart}.png` | `assets/MegaDiancie/source/`（名字与 CardLayout 一致，无需改名） |
| `model/layers/back.png` | `assets/MegaDiancie/source/back.png`（新增，消费侧暂无槽位，先存放） |
| `model/{card.glb,model.json}`、`effect/`、`viewer/`、`shader/`、`docs/` | `assets/MegaDiancie/viewer/` |
| `reference/` | `assets/MegaDiancie/reference/` |

版权注意：图层 PNG 是官方宝可梦卡的拆分层，NeuroFoil 仓库公开——
`source/*.png` 与 `reference/` 不入 git（沿用既有决定）。

## 7. 与 v2 的差异摘要

1. **shader 交付从"三选一"改为快照路线**：viewer 已建成，直接交 `demo/` 快照 +
   Node 编译产物（v2 的 B/C 案作废）。
2. 新增 `docs/effect-json.md`、`tests/` 两个测试进交付件。
3. 参考截图给出确定性采集配方（reduced-motion → uTime=0），并要求 **bloom 开/关双份**。
4. 基线锚点 v0.0.1 → **v0.1.2（6a97717）**；模型/特效/图层文件自 v0.0.1 未变。
5. v2 的 D1（viewer 是否建成）已解决；D2–D4 保留如下。

## 8. 待 producer 明确回答的开放项（写入 MANIFEST.notes）

- **D2**：GT 对齐用的 `intensity` 固定值——建议 **0.65**（default），请确认。
- **D3**：bloom 是否纳入 GT 训练目标——NeuroFoil 倾向**不纳入**（屏幕空间后处理
  无法写成逐像素解析函数），以 bloom-off 为 GT、bloom-on 作对照。请确认或提出异议。
- **D4**：pitch 范围——viewer 现为 **±30°**（滑杆与 clamp 一致），NeuroFoil 规格书
  要求 **±45°**。请回答：是否计划把 pitch 扩到 ±45°？若短期不扩，NeuroFoil 将先按
  ±30° 建训练域、预留扩展；若计划扩，请给出时间点，截图姿态集按新范围补采。
  （yaw ±45° 已满足规格。）
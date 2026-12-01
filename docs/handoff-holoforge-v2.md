# HoloForge → NeuroFoil 交接文档 v2

- **日期**：2026-11-27
- **接收方**：`C:\Users\d00944037\workspace\holo-card-studio`（HoloForge）仓库内工作的 agent
- **发起方**：NeuroFoil（`C:\Users\d00944037\workspace\NeuroFoil`）
- **基线**：HoloForge tag `v0.0.1`，HEAD `55e7dc4`（"v0.0.1: 建立版本回溯体系"）
- **取代**：2026-11-26 的旧交接设计（其源头 `mega-diancie-card/` 现已移入 `_archive/`，作废）

---

## 0. 任务一句话

请按下文第 3 节的清单，在 HoloForge 仓库内生成一个**交付件包**（建议路径
`handoff/neurofoil/`，gitignored，仅本地保留）。用户会手动把包迁移到 NeuroFoil。
**你不需要、也不应该改动 NeuroFoil 的任何文件。**

## 1. 背景：NeuroFoil 要拿它做什么

NeuroFoil 用神经渲染复现闪卡随视角变化的光学效果：离线渲染"视角 → 卡面外观"
的训练集（GT），用小网络拟合，手机上只做前向推理。因此 NeuroFoil 需要：

1. **卡面图层资产**（注册后的权威版本，不是原始素材）；
2. **几何 / 视差 / 安全区契约**（`model.json`）；
3. **特效的精确语义**——GT 渲染器要在 Python 里**逐像素复现** viewer 的卡面
   fragment shader。任何"大概是这样"的描述都会变成训练集里的系统性误差；
4. **已知视角下的参考截图**，用于校验 GT 移植的正确性。

NeuroFoil 侧规格（供你理解需求，不需要你实现）：视角域俯仰/旋转各 ±45°，
渲染分辨率 512×512，输入为二维视角参数。

## 2. 基线快照（请核对一致后再动手）

| 项 | 值 |
| --- | --- |
| 目标模型 | `models/mega-diancie/`（`card.glb` + `model.json` + `layers/`） |
| 目标特效 | `effects/pink-diamond/effect.json`（粉钻，schema 1） |
| 图层 | subject / background / text / lineart / back，全部 1248×1744；subject、text、back 为 RGBA，background、lineart 为 RGB |
| 几何 | 6.3 × 9.45 × 0.045，圆角 0.2（2:3 卡面，图层 5:7 拉伸贴合） |
| parallax | `{subjectScale: 1.25, subjectDepth: 0.4, backgroundDepth: -0.25}` |
| safeArea | `{scale: 1.12, offset: [-0.06, -0.085]}` |
| backPrint | `true`（背面是生成的墨罩，由特效上色） |
| frame 图层 | 本套资产**没有**（effect.json 中 `foil.opacity.frame` 不生效） |
| viewer 状态 | **未建成**：`demo/` 只有 `server.mjs` / `package.json` / `README.md`；`index.html`、`src/main.js`、`src/effects/compile.js` 均为规划 |

若你读到的仓库与上表不符（例如 viewer 已实现），以仓库实际状态为准，并在
交付件的 `MANIFEST.json` 里注明实际 commit 与差异。

## 3. 交付件包结构

```text
handoff/neurofoil/
├── MANIFEST.json          # 见 3.1
├── model/
│   ├── card.glb           # 复制 models/mega-diancie/card.glb
│   ├── model.json         # 复制 models/mega-diancie/model.json
│   └── layers/            # 复制 models/mega-diancie/layers/ 全部 5 张 PNG
├── effect/
│   └── pink-diamond.json  # 复制 effects/pink-diamond/effect.json（改名注明特效 id）
├── shader/                # 见 3.2 —— GT 移植的唯一权威依据
├── reference/             # 见 3.3 —— 校验截图 + poses.json
└── docs/
    ├── card-json.md       # 复制 docs/card-json.md
    └── architecture.md    # 复制 docs/architecture.md
```

### 3.1 MANIFEST.json

```jsonc
{
  "handoffVersion": 2,
  "producer": {"repo": "HoloForge", "commit": "<实际 HEAD>", "tag": "v0.0.1"},
  "model": "mega-diancie",
  "effect": "pink-diamond",
  "files": {"<相对路径>": "<SHA-256>", "...": "..."},   // 包内所有文件
  "shaderSource": "viewer-snapshot | spec | reference-impl",  // 见 3.2
  "notes": "与基线快照的差异、构建命令等"
}
```

### 3.2 `shader/` —— 核心交付，三选一（按优先级）

GT 移植需要**可逐像素复现的卡面着色语义**。当前 viewer 未建成，仓库里没有
现成 shader，因此按以下优先级交付其一，并在 MANIFEST 的 `shaderSource` 标明：

**A. viewer 快照（viewer 已实现时首选）**
复制 `demo/index.html` + `demo/src/`（含 `effects/compile.js`）+ 运行所需的
最小依赖清单（three.js 版本等，**不要**复制 node_modules）。保证快照自洽：
NeuroFoil 侧只读代码即可还原 shader，不需要运行你的服务器。

**B. 参考实现（viewer 未实现时首选）**
写一个**独立、无构建依赖**的最小参考渲染器（单文件 JS 或 Python 均可），
实现 pink-diamond × mega-diancie 的卡面着色，与未来 viewer 共用同一套语义
（最好直接抽出未来 compile.js 将使用的公式）。附 `shader/README.md` 说明
运行方式与输入参数。这是目前最可验证的交付形式。

**C. 形式化规格说明（下限，不推荐单独使用）**
`shader/SPEC.md`，必须完整回答第 4 节的全部问题，精确到公式与常量。
仅当 A/B 都不可行时接受，且 NeuroFoil 侧会要求后续补参考截图核对。

无论选哪种，`shader/` 内都必须附一份 `SEMANTICS.md`：用公式逐项解释
effect.json 各字段如何映射到着色结果（field/ramp/blend、三种 glint、
edge/back/gold/bloom、text 处理），以及图层合成顺序与坐标约定。

### 3.3 `reference/` —— 校验截图

在**确定性的姿态**下渲染卡面并截图（关闭或冻结时间动画，见 4.6）：

- 建议姿态集（yaw, pitch，单位度）：
  `(0,0)`、`(±45,0)`、`(0,±45)`、`(±45,±45)` 四角、`(±22.5,±22.5)` 四角，
  共 13 张；若 viewer 实际视角范围不同，按实际范围取端点与中点并在 poses.json 注明。
- 每张截图记录：`{file, yaw, pitch, time, intensity, viewport: [w,h], camera: {fov, distance, ...}}`
  ——相机参数必须齐全，NeuroFoil 要能复现同一投影。
- 汇总为 `reference/poses.json`。
- 优先交付**卡面正对区域的裁剪图**（或说明裁剪框），减少无关页面像素。
- 若选 3.2-B，参考渲染器在上述姿态的输出图同样放入 reference/（标注来源）。

## 4. SEMANTICS.md 必须回答的问题清单

GT 是 `(uv, yaw, pitch, time)` 的解析函数，以下每一项都直接影响训练集正确性：

1. **视角映射**：页面指针/陀螺仪 → shader 的 `uView`（或等价 uniform）的精确
   公式；yaw/pitch 的定义、符号、单位、范围（旧 viewer 是 yaw ±45° / pitch ±30°，
   NeuroFoil 规格要求两者 ±45°——请明确新 viewer 的取值与映射）。
2. **箔面场**：`foil.field`（ripple：center/frequency/warp/viewShift）的标量场
   公式；`foil.phase`（stretch/noiseScale/noiseAmount/offset）如何扰动相位；
   noise 的具体算法（hash/值噪声/单纯形？种子？）。
3. **色带与混合**：`foil.ramp` 的插值方式（线性？sRGB 还是线性空间？）；
   `blend: softLight` 的精确公式；`opacity.{subject,background,frame}` 如何按
   图层掩码施加；`intensity`（FOIL，default 0.65，range 0–1.2）作用于哪一步。
4. **glints**：sweep（dir/viewShift/sharpness/gain）、lineGlow（range/follows）、
   sparkle（density/threshold/maskSubject，伪随机点位如何生成、是否随时间）
   各自的公式与叠加顺序。
5. **text 处理**：`text.mode: foil, foil: 0.45` 的含义与公式。
6. **时间**：`uTime` 的来源与单位；哪些项随时间变化；`prefers-reduced-motion`
   的行为（旧 viewer 冻结在 0）；参考截图用的 time 值。
7. **图层合成**：subject/background/lineart/text/back 的合成顺序、各自 alpha
   处理；lineart（RGB 白底墨线）如何参与；parallax 与 safeArea 在哪一步、
   以什么公式施加（属于几何/采样，还是 shader？）。
8. **edge / back / gold / bloom**：卡边着色公式；背面墨罩如何被 `back` 段上色
   （filigree pattern 公式）；gold 角色用色；bloom 是后处理吗——若是，给出
   精确参数与实现，或明确 GT 可否排除 bloom（NeuroFoil 需要知道训练目标是否含泛光）。
9. **色彩空间与输出**：working color space、tone mapping、sRGB 转换、
   three.js 版本相关的默认行为。
10. **渲染分辨率与宽高比**：卡面在视口中的投影尺寸；512×512 训练图对应的
    采样区域约定。

## 5. 验收清单（交付前自查）

- [ ] `model/layers/` 5 张 PNG 均为 1248×1744，与 `models/mega-diancie/layers/` 逐字节一致（哈希核对）
- [ ] `model/model.json`、`effect/pink-diamond.json` 与仓库源文件逐字节一致
- [ ] MANIFEST.json 覆盖包内全部文件的 SHA-256，commit 号真实可解析
- [ ] shader/ 交付形式明确（A/B/C），SEMANTICS.md 覆盖第 4 节全部 10 项
- [ ] reference/poses.json 的姿态、相机参数、time、intensity 齐全且可复现
- [ ] 包内不含第 6 节禁止项
- [ ] 若仓库状态与第 2 节基线不符，已在 MANIFEST.notes 说明

## 6. 禁止放入交付件

- `demo/certs/`（私钥）、任何 `node_modules/`
- `tools/`（约 1.3 GB Blender）、`assets/*/build/`、`*.log`
- `_archive/` 全部内容（旧版单卡 demo 已作废）
- `assets/mega-diancie/source/` 原始素材（**注册后的 layers/ 才是权威版本**）
- 其他模型（cyber-cat、mecha-koi）与其他特效包（本次只要 mega-diancie × pink-diamond）
- `card.blend`、渲染图（hero.png 等 Blender 产物）

## 7. NeuroFoil 侧目标映射（供用户迁移参考，producer 不必执行）

| 交付件 | NeuroFoil 目标 |
| --- | --- |
| `model/layers/{subject,background,text,lineart}.png` | `assets/MegaDiancie/source/`（名字与 CardLayout 一致，无需改名） |
| `model/layers/back.png` | `assets/MegaDiancie/source/back.png`（新增，消费侧暂无对应槽位，先存放） |
| `model/{card.glb,model.json}` | `assets/MegaDiancie/viewer/` |
| `effect/pink-diamond.json` | `assets/MegaDiancie/viewer/` |
| `shader/`、`docs/` | `assets/MegaDiancie/viewer/` |
| `reference/` | `assets/MegaDiancie/reference/` |

版权注意：图层 PNG 是官方宝可梦卡的拆分层，NeuroFoil 仓库是公开的——
`source/*.png` 与 `reference/` 不入 git（沿用既有决定）。

## 8. 与旧交接（v1）的差异摘要

1. 图层来源：`mega-diancie-card/assets/*.png` → **`models/mega-diancie/layers/*.png`**（注册后版本：lineart 由主体推导、text 经 luminanceAlpha、新增 back 墨罩）。
2. 特效来源：`web/card-config.json` + `app.js` 硬编码 shader → **`effects/pink-diamond/effect.json` 纯数据 + 运行时编译**。
3. 配置来源：`card-config.json` → **`model.json`**（几何/视差/安全区/图层注册）。
4. viewer 快照来源：`web/{app.js,index.html}` → **`demo/index.html + demo/src/`（尚未实现，见 3.2 的 A/B/C 安排）**。
5. 仓库已 git 化（HoloForge，tag v0.0.1），交付件须锚定 commit。

## 9. 待 producer 明确回答的开放项（写入 MANIFEST.notes 或 SEMANTICS.md）

- **D1**：viewer 当前是否已实现？据此选择 3.2 的 A/B/C。
- **D2**：参考截图与 GT 对齐用的 `intensity` 固定值（建议 default 0.65）。
- **D3**：bloom 是否纳入 GT 训练目标（见 4.8）。
- **D4**：新 viewer 的 yaw/pitch 范围与映射（见 4.1）；若尚未定，请给出计划值，NeuroFoil 规格要求 ±45°/±45°。
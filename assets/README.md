# assets —— 卡片资产目录

所有训练 / 推理 / 对比代码统一从这里读取资源，按卡片名分子目录：

```
assets/<CardName>/
├── MANIFEST.json    交接件清单（HoloForge 交付包锚点：commit / SHA-256 / 偏差说明）
├── source/          注册后的权威图层 PNG（HoloForge 交付；版权素材，不入库）
├── viewer/          HoloForge 交接快照（入库）：
│   ├── model/       card.glb + model.json（几何 / 视差 / 安全区契约；图层在 source/）
│   ├── effect/      特效数据（voronoi-laser.json；有预设的卡另含 *.merged.json = 权威）
│   ├── preset/      逐卡预设（HoloForge v0.5.0+；与出厂包深合并后才是要移植的参数）
│   ├── viewer/      demo viewer 快照 + tests（恢复运行见 viewer/README.md）
│   ├── shader/      compiled/*.glsl（权威 GT shader）+ dump.mjs + SEMANTICS.md
│   └── docs/        card-json / architecture / effect-json 契约文档
├── reference/       已知姿态参考截图 bloom-on/off × 13 + poses.json（正面朝向采集；版权素材，不入库）
├── studio_project/  （旧 card_studio 暂存，待退役；不入库）
├── html/            （旧 skill 演示 HTML，待退役；不入库）
├── dataset/         训练集：dataset_export 产出的 train.npz / val.npz（不入库）
└── outputs/         产物：training / compare 的 model.pt、metrics.json 等（不入库）
```

- **入库**：`viewer/`（代码 / 几何 / 契约文档）、`MANIFEST.json`、各目录 `.gitkeep`。
- **不入库**：`source/*.png` 与 `reference/`（官方宝可梦卡拆分层及其渲染图，仓库公开，
  见 `.gitignore`）；`studio_project/ html/ dataset/ outputs/`（运行时生成物）。
- 图层来源：HoloForge 交接 v3（`docs/handoff-holoforge-v3.md`）+ v3.1 正面朝向增补
  （`docs/handoff-holoforge-v3.1.md`）+ v3.2 knee 修订（`docs/handoff-holoforge-v3.2.md`）。
  现行交付包 `handoff/neurofoil-voronoi-knee055`（HoloForge **v0.3.5**）于 2026-11-30 验收迁入：
  特效 **voronoi-laser**（强度默认 0.7，`foil.field.knee` **0.55**）；模型背景视差
  `parallax.backgroundDepth` **−0.1**（v0.3.5 由 −0.25 收窄，减小大倾角 clamp 拉丝；仅动模型
  元数据，`uBgDepth` 是 uniform，GT shader 语义不变）。参考图为**陀螺仪正面朝向采集**
  （卡片几何固定，uView = normalize(-sin y, sin p, cos y·cos p)），bloom-off 为 GT。
  注意本卡**无 text 图层**（用户要求移除），自研 loader 须把 text 视为可选；
  `source/` 含 `back.png`（背面墨罩，backPrint）。
- 目录由 `dataset_export.layout.CardLayout(...).ensure()` 在运行时自动创建，
  代码只认 `<CardName>`，不写死路径。

## 现行卡片

### `assets/MegaDiancie/`（深度 + 视差路线，已暂缓）
mega-diancie × voronoi-laser，HoloForge **v0.3.5**，knee 0.55 / bgDepth −0.1，正面朝向参考集。
GT 移植已完成（`dataset_export/holo_gt.py`，卡面内部 mean|Δ| **8.322/255**），
1° 网格训练集 5551 帧 340×510 已导出。E1/E2 探针判定瓶颈为**角度复用容量**，
用户据此转向下面的平面卡路线。

### `assets/PikachuBoba/`（平面卡 + 纯镭射路线，现行）
pikachu-boba × voronoi-laser，HoloForge **v0.5.3 / 8ec9571**，交接 v4
（`docs/handoff-holoforge-v4.md`），2026-12-02 验收通过并迁入（63 文件重哈希全一致，
原地 `dump.mjs` 重烘 4/4 逐字节一致）。

- **`model.json` `flat: true`**：视差 `{subjectScale 1, subjectDepth 0, backgroundDepth 0}`、
  安全区 `{scale 1, offset [0,0]}` 全为恒等 → `su == bu == uv`；`subject/text` 层 **alpha ≡ 0**
  → 合成恒等；`lineart` 纯白且 `tLine` 在正面从不采样。**flat 是数据契约，不是 shader 分支** ——
  这些恒等值都从 `model.json` 读成 uniform，自研 loader 无需为 flat 写特例代码。
- **权威参数在 `viewer/effect/voronoi-laser.merged.json`，不是出厂 `voronoi-laser.json`**。
  预设 `viewer/preset/voronoi-laser.json` 经 `mergeEffectPatch` 深合并后：
  ramp **7 停 → 10 停**（环带起点 **0.67 → 0.5919**）、
  phase `(stretch 1, noiseScale 5, noiseAmount 0, offset 0)` → **`(1, 140, 0.07, −0.035)`**。
  `field`（knee 0.55 / viewShift 0.89 / randomness 0.24 / frequency 0.3）与出厂包逐字节相同。
  **移植时若读出厂包会静默拿到错误 ramp/phase** —— `holo_gt.py` 已改为优先读 merged，
  无预设的卡（MegaDiancie）回退出厂包。
- 参考集：bloom-off **14 张**（13 姿态 + 1 张 `pose-00_y0_p0_foil0.png` 箔面强度 0 基准）、
  bloom-on 13 张。陀螺仪正面朝向，uView 闭式误差 1.11e-16，bloom-off 为 GT。
- **尺寸口径**：非白 bbox `[189,51,528,559]` → **340×509**；几何投影真实 339.44×509.17 px，
  首末行覆盖率 <0.1 被抗锯齿判白。解析宽高比 9.45/6.3 = **1.5** → width 340 ⇒ height **510**，
  数据集仍用 **340×510**（`holo_gt.native_size`），两者不冲突。
- **朴素基线门槛比 MegaDiancie 高 +5.57 dB**（同 9 个网格姿态、卡面去边 15px：
  均值帧 **24.79 dB** vs MegaDiancie 19.22 dB）。**绝对 dB 不可跨卡比较，验收看「相对朴素基线的增益」**。
- 版权：皮卡丘源图与拆分层 PNG、参考截图一律不入库（现有 `.gitignore` 通配已覆盖，无需新增规则）。
- **GT 校准已完成**（2026-12-02，卡面内部 inset 8px / 159724 px / 13 姿态）：
  mean|Δ| **8.507/255**、mean PSNR **24.01 dB**、max|Δ| 241/255。MegaDiancie 回归**逐值不变**
  （8.322/255、24.63 dB），确认改读 merged 未影响无预设的卡。
- **残差主因 = GLSL `hash` 的 fp32 混沌，不是移植 bug**（已判决性验证，勿再当符号 bug 追查）：
  `hash(p)=fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453)` 在本效用量级下不可复现 ——
  `field` 的 `hash(id+g+43.3)` 处 dot≈18900，fp32 与 fp64 **0/9 逐值相同**、mean|Δ| 0.322
  ≈ 独立均匀理论 0.333；`randomness 0.24` ⇒ 特征点位移达 0.24 晶格 = **0.8 卡宽**，
  而环带半径仅 0.7–1.06 卡宽 ⇒ 环图案完全重排。证据链：
  ① 语义完全等价、只换舍入的 fp64 变体使输出改变 **mean 4.45 / max 13.32 /255**，
     占残差 **52%**，且它与 GT 的距离（8.284）和 fp32 版（8.507）一样近 —— 没有哪个舍入更接近真值；
  ② pose-00 用 FOIL=0.7 / FOIL=0 两张参考隔离出「箔面贡献」，GT 与移植 **corr = −0.31**、
     作用区 IoU 0.61，整数平移搜索 (0,0) 最优 ⇒ 不是采样/偏移约定错，是不同的环实现；
  ③ **corr(可见彩色环带面积, 误差) = +0.9807** —— ±yaw 的 10× 离散度只是环带可见面积调制
     （+45/−30 等姿态环带 **0.0%** → 误差 1.75；−45/+30 等环带 ~30% → 误差 18），
     因为 `uView.xy*0.89` 让 ±yaw 落进不同晶格元（`id=floor((p+shift)*0.3)`）；
  ④ 同一混沌在 MegaDiancie 也存在（占其残差 **35%**），只是被不透明 subject 层遮住大半；
     平面卡 subject alpha≡0 ⇒ 箔面铺满卡面，把它全暴露出来。
  预设新开的 `noise(uv*140)*0.07` 也是混沌项，但只贡献 max 3.3/255（次要）。
  **推论：环带的精确图案是设备相关的随机实现，跨 GPU 不一致；可学的是环的平滑几何
  （半径/位置随角度变化），不是特征点抖动。**
  **这一地板的适用范围（训前分析更正）**：它只作用于「移植 vs viewer 截图」这一条轴。
  训练集与验证集**都由同一个移植渲染**，是闭环自洽的；实测角度依赖高度平滑
  （见下方训前分析 C），所以**模型对移植的验收不需要扣这 8.5/255**。
  跨实现混沌 ≠ 跨角度混沌：`0.89·sin(yaw)·0.3` 在整个 ±45° 域只跨 0.38 个晶格元，
  多数像素的 `id` 不变，同一实现内图案随角度平滑演化。
- **训练集已导出**（2026-12-02，渲染源 `holo` = 权威移植读 merged）：
  `dataset/train.npz` **5551 帧** 1° 网格（pitch±30 × yaw±45 全整数角）**340×510 RGBA uint8**，
  802 MB（MegaDiancie 2.497 GB —— 平面卡无视差、静态区多，压缩率高得多）。
  核验 10/10：角度与网格逐值一致、无重复、alpha 全 255、无退化帧、动态范围 [2,255]。
- **`val.npz` 有泄漏，勿用于验收**：`sample_val_angles(5)` 的 yaw 含 3 个整数 →
  **25 帧中 15 帧逐帧就在训练集里**（同角度同渲染器，确定性），"最近网格帧"在网格上得到
  inf dB 是自己比自己。改用 **`dataset/val_offgrid.npz`（36 帧）**：
  `angles.sample_val_offgrid(6)` 把**两个轴都放在 1° 网格单元中心**（≡0.5 mod 1，
  pitch ±0.5/±14.5/±28.5、yaw ±0.5/±22.5/±44.5）⇒ 与训练集**零交集**，
  且每帧距最近训练样本恒 **(0.5°, 0.5°)**，是插值最难的位置。导出前有零重合硬断言。
  复现：`python -m dataset_export.export --card PikachuBoba --width 340 --grid-step 1 --val-only --val-offgrid 6`
- **干净朴素基线（val_offgrid 36 帧，340×510 全卡面 —— 整幅即卡面，无白边稀释）**：
  均值帧 **27.40 dB**（min 21.20 / max 35.81，mean|Δ| 6.042/255）；
  最近网格帧 **45.51 dB**（min 34.96 / max 57.49）。
  后者是「全查表」上限，**不可部署**（5551 帧原始 3.85 GB），只用来衡量角度插值本身有多难。
  **验收看相对 27.40 dB 的增益**；目标 PSNR ≥ 30 dB / SSIM ≥ 0.95（`需求说明书.md:86`，阈值待定）。
  注意这与先前报的 24.79 dB 口径不同（那是 718×611 画布 / 9 网格姿态 / 去边 15px）。
  **「~72 KB 预算」是我先前的口误，已作废**：`需求说明书.md:79,103` 明确**模型体积预算 [待定]**，
  由 size ↔ quality 曲线定工作点；71.6 KB 只是 v0.0.2 smoke test 的工作点，不是约束。
- **角度信号高度局部化**：时间 std（跨 5551 帧）p50 **10.82** / p90 17.93 / max 35.19，
  静态像素仅 0.68%。std 图显示信号集中在**深色耳尖**与左上背景 ——
  `blendOp` 对暗底走 `2·b·f`（对箔面色极敏感），米色身体走 `1−2(1−b)(1−f)`，
  b≈0.9 时输出夹在 [0.8,1.0] 几乎不动。**环带位置由 pitch 和 yaw 共同调制**（全域总览目视）：
  pitch≈0 时环带只在负 yaw 的左上角，yaw ≥ +12 基本退出卡面；pitch ≥ +20 时环带下移压到脸部，
  正 yaw 也仍可见 —— 先前「环带只在负 yaw 出现」的说法只对 pitch≈0 成立，勿以偏概全。
  目视产物 `outputs/dataset_check/`：`grid_overview.png`（7 pitch × 9 yaw 全域总览）、
  `sweep_yaw_pitch0.gif`（pitch=0 逐 1° 共 91 帧）、`sample_y{0,-45}_p0.png`（原生分辨率单帧）、
  `{contact_yaw_pitch0,contact_pitch_yaw0,temporal_std,mean_frame}.png`。
- **训前分析已完成**（2026-12-02，只读 `train.npz`，未训练）。产物 `outputs/pretrain/`：
  - **A 角度模式谱**：去均值后随机化 SVD（8000 分层抽样像素），24 个模式只解释 **62.9%** 方差，
    奇异值近乎平坦（s1..s8 = 38312→30875）。**这不是混沌** —— 与 C 合起来说明信号是
    **移动的图案**：平移在线性基下高秩、非线性下只有 1 个自由度。
    ⇒ **「4 维 latent 够不够」不能用线性秩回答**；这正是 `view_warp` 旋钮想解决的形态。
  - **B 空间带宽**：径向功率谱，均值帧 r99 = **119.5**、r99.9 = 174.3 cycles/u
    （图像自身 Nyquist = 170 ⇒ 线稿是全带宽的）。对照纹理 Nyquist
    feat64→32 / feat128→64 / feat256→128 ⇒ **feat64 差 3.75×，feat256 才刚够 r99**。
    瓶颈是**静态绘画的带宽**，不是角度。注意 MLP 拿到全精度 uv 可锐化，故这是下界不是硬界。
  - **C 角度高频地板**：5251 个内部网格帧，用 1° 四邻平均做低通预测 ——
    均值帧 **25.03 dB** → 四邻平滑 **44.05 dB**，残差 std p50 **1.07** / p90 2.10 / max 5.02 /255，
    只有时间 std 的 **11.7%**。⇒ **角度依赖高度平滑、可学**，44 dB 是「任何角度平滑模型」的天花板，
    远高于 30 dB 目标。残差集中在**高对比线稿边缘 / 耳尖 / 尾巴 / 细闪颗粒**（见热图）。
  - **D 规模**：962.5 M 像素样本/epoch（batch 65536 → 14687 steps/epoch）。
    **torch 2.15.0+cpu，无 CUDA** —— 迭代速度受 CPU 限制（v0.0.2 记录 512×512 前向 33.68 ms）。
- **已完成的训练 run**（均 feat_res 128 / hidden 32,32,16 / fourier 0 / 40000 步 /
  batch 65536 / seed 0 / CPU，验证集一律 `val_offgrid.npz` 36 帧）：

  | tag | view_warp | 参数量 | 体积 fp32 / fp16 | PSNR | SSIM |
  |---|---|---|---|---|---|
  | `feat128` | 关 | 67476 | 263.6 / 131.8 KB | 30.99 dB | 0.9478 |
  | `feat128_warp` | 开 | 67480 | 263.6 / 131.8 KB | 31.79 dB | 0.9567 |

  朴素均值帧基线 27.40 dB。`feat128_warp` 耗时 1565.8 s。
  产物 `outputs/<tag>/{model.pt, metrics.json, eval/}`（`outputs/` 已 gitignore）。
- **`view_warp` 旋钮实测未激活**：学出的 `W = [[+6.87e−5, −7.95e−5], [−1.60e−5, +9.99e−6]]`，
  |W|max **7.95e−5** ⇒ 最大 uv 位移 0.0001 ≈ **0.03 px**，采样越界 0.00%。
  把 W 强制归零后 PSNR **31.8075 vs 31.7877（+0.0198 dB）**。
  角度敏感度 base 4.90 → warp 4.92 /255（GT 8.75）。
  零初始化是鞍点：`grad_W = angleᵀ @ grad_grid`，初始化时纹理是 randn×0.1 噪声，
  grad_grid 与 angle 不相关 ⇒ 无方向；等纹理长出结构时 MLP 已吸收角度依赖。
- **同架构 run 间方差 ~0.8 dB**：两 run step 1 的 loss 与 feature 梯度**逐比特相同**
  （batch 已断言相等），step 2 Δloss 2.98e−8 / Δgrad 1.17e−8，step 30 特征权重已差 0.0135
  （init std 0.1）⇒ fp32 舍入被混沌优化放大。**单 run 亚 1 dB 的差值不可当结论，需多 seed。**
- **WebGL 查看器**（`viewer/`，2026-12-02）：`index.html` 在 fragment shader 里逐像素前向
  （128×128 RGBA32F 纹理 + 1940 个 MLP 权重走 UBO `vec4 w[485]`），两个角度滑动条
  pitch ±30 / yaw ±45，`?pitch=&yaw=&model=&bare=1` 支持无头截图。
  `python -m viewer.export_weights --card PikachuBoba --tags feat128,feat128_warp`
  导出到 `outputs/viewer/{index.html, weights.js}`（703 KB，gitignore）。
  复核：打包 vs state_dict **逐比特一致**；无头 Chrome 截图 vs torch 渲染 7 个角度
  **max|Δ| = 1/255**。
- **尚未做**：更多训练 / 扫参 / 架构改动（均未获授权）。
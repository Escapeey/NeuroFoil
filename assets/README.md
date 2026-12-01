# assets —— 卡片资产目录

所有训练 / 推理 / 对比代码统一从这里读取资源，按卡片名分子目录：

```
assets/<CardName>/
├── MANIFEST.json    交接件清单（HoloForge 交付包锚点：commit / SHA-256 / 偏差说明）
├── source/          注册后的权威图层 PNG（HoloForge 交付；版权素材，不入库）
├── viewer/          HoloForge 交接快照（入库）：
│   ├── model/       card.glb + model.json（几何 / 视差 / 安全区契约；图层在 source/）
│   ├── effect/      特效数据（voronoi-laser.json）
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

示例卡片：`assets/MegaDiancie/`（mega-diancie × voronoi-laser，HoloForge v0.3.5，knee 0.55 / bgDepth −0.1，正面朝向参考集）。
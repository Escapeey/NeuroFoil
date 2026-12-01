# 架构 — 资产 → 模型 → 演示

一条单向数据流，模型与特效彻底解耦：

```text
assets/<id>/                 pipeline/                     models/<id>/
  card.json      ──►  prepare → validate → model.publish ──►   card.glb      几何（表面角色）
  source/*.png        （图层注册/生成）  （校验）  （发布）        layers/*.png  注册后的图层
                      manifest.refresh ──────────────────►   model.json    身份/视差/安全区
                      blender/build_scene.py（可选）            index.json    模型清单
                        └─► assets/<id>/build/
                            card.blend · renders/hero.png
                                                             effects/<id>/effect.json
                                                               index.json    特效清单
                                                                     │
                                                                     ▼
                                                             demo/（唯一 viewer）
                                                             选模型 × 选特效，运行时编译绑定
```

## 目录职责

| 目录 | 内容 | 入库？ |
| --- | --- | --- |
| `assets/` | 输入：每套资产一个文件夹（`card.json` + `source/`） | ✅ 源文件入库；`build/` 是本地临时产物，不入库 |
| `pipeline/` | 构建器：Python + Pillow，可选 Blender 阶段 | ✅ |
| `models/` | 输出：无特效模型（`card.glb` + `layers/` + `model.json`）+ `index.json` | ✅ 已构建的模型随仓库分发，demo 开箱即用 |
| `effects/` | 特效包：纯数据 `effect.json` + `index.json` | ✅ |
| `demo/` | 唯一演示入口：统一 viewer（选模型 × 选特效）+ 静态服务 + 实时索引（见 `demo/README.md`） | ✅（`certs/`、`node_modules/` 除外） |
| `docs/` | 契约与架构文档；`archive/` 版本回溯（CHANGELOG.md + version/vX-Y-Z.md，约定见 CHANGELOG 头部） | ✅ |
| `tests/` | 特效编译测试（`effects-compile.test.mjs`，纯 Node）+ 模型×特效切换回归（`viewer-switch.test.mjs`，CDP 驱动无头 Chrome，无 Chrome 自动跳过） | ✅ |
| `tools/` | 本地便携 Blender（`--download-blender` 自动安装，SHA-256 校验） | ❌ 约 1.3 GB，不入库 |
| `_archive/` | 整改前的旧版 demo 与一次性脚本，仅本地保留 | ❌ |

## 解耦的边界

**模型里没有任何“怎么闪”的信息。** `model.json` 只描述：

- `geometry` — 卡体尺寸与 `card.glb`；
- `roles` — 表面角色：`web_front` / `web_edge` / `web_back` / `web_gold`。特效只按角色绑定，
  与几何细节无关（见 `pipeline/geometry.py`）；
- `layers` — 按名字引用的图层：subject / background / text / lineart / back / frame。
  特效按名字取图，不关心图层从哪来；
- `backPrint` — 背面是生成的墨罩（true，特效负责上色）还是自备背图（false，原样展示）；
- `parallax` / `safeArea` — 视差与安全区，属于“这张卡是什么”，不属于“怎么闪”。

**特效包是纯数据。** `effects/<id>/effect.json` 描述箔面场（field/ramp/blend）、文字处理、
闪光（glints）、卡边、背面、金色与泛光；由 viewer 在运行时编译成 shader
（`demo/src/effects/compile.js`，校验也在那里；契约见 [effect-json.md](effect-json.md)）。
特效参数烘焙为 GLSL 常量（切特效 = 重新编译），模型参数与动态量留作 uniform 由
`demo/src/main.js` 绑定。同一模型可配任意特效，同一特效可用于任意模型。

**两个清单是 demo 的菜单。** `models/index.json` 与 `effects/index.json` 由
`pipeline/manifest.py` 在构建时刷新，也由 `demo/server.mjs` 在请求时实时生成（规则一致）。
入库的副本供静态托管使用。

## 新增一张卡

1. 建 `assets/<id>/`，放 `card.json`（至少 `title`）与 `source/` 图片（契约见 [card-json.md](card-json.md)）；
2. `python pipeline/build.py assets/<id>`；
3. demo 里即可选到（索引自动刷新）。

## 新增一个特效

1. 建 `effects/<id>/effect.json`（`schema: 1`，`id` 与文件夹同名）；
2. 无需构建 —— demo 的实时索引直接列出；编译校验在 viewer 的 compile.js。
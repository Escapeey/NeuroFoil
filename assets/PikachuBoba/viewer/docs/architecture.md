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
                                                    presets/<model>/<effect>.json
                                                      （按卡微调，深合并到包之上）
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
| `presets/` | 本卡预设：`<模型 id>/<特效 id>.json`，运行时深合并到特效包之上的参数补丁 | ✅ |
| `demo/` | 唯一演示入口：统一 viewer（选模型 × 选特效）+ 静态服务 + 实时索引（见 `demo/README.md`） | ✅（`certs/`、`node_modules/` 除外） |
| `docs/` | 契约与架构文档；`archive/` 版本回溯（CHANGELOG.md + version/vX-Y-Z.md，约定见 CHANGELOG 头部） | ✅ |
| `tests/` | 特效编译 / 预设合并 / 静态服务（纯 Node）+ 平面卡契约（Python）+ 切换/调参/像素回归（`viewer-*.test.mjs`、`flat-viewer.test.mjs`，CDP 驱动无头 Chrome，无 Chrome 自动跳过） | ✅ |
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

**按卡微调是第三样东西。** 同一套参数放在不同卡面上并不好看，但把"皮卡丘的 knee"写进
model.json 会让模型重新沾上"怎么闪"，写进 effect.json 会让特效包沾上"哪张卡"。
所以微调单独放 `presets/<model>/<effect>.json`：只写要改的键，运行时深合并到包之上
（对象递归、数组整体替换、标量覆盖），包与模型都不被改动。没有预设文件 = 用出厂包。
契约见 [effect-presets.md](effect-presets.md)。

**三个清单是 demo 的菜单。** `models/index.json` 与 `effects/index.json` 由
`pipeline/manifest.py` 在构建时刷新，也由 `demo/server.mjs` 在请求时实时生成（规则一致）；
`presets/index.json` 只有实时版本（预设不参与构建）。入库的前两个副本供静态托管使用。

## 新增一张卡

1. 建 `assets/<id>/`，放 `card.json`（至少 `title`）与 `source/` 图片（契约见 [card-json.md](card-json.md)）；
2. `python pipeline/build.py assets/<id>`；
3. demo 里即可选到（索引自动刷新）。

**只有一张普通图片**时走平面卡路线：`card.json` 写 `"flat": true` + `source.background`，其余全免。
流水线产出中性图层（subject/text 全透明、lineart 纯白）与恒等视差，卡面逐值等于原图，特效照常叠加；
demo 的视差滑杆自动置灰。换底色 / 补边到卡的比例用 `python tools/flat_source.py 输入 输出 --background "#87CEEB" --aspect 2:3`。

## 新增一个特效

1. 建 `effects/<id>/effect.json`（`schema: 1`，`id` 与文件夹同名）；
2. 无需构建 —— demo 的实时索引直接列出；编译校验在 viewer 的 compile.js。

## 给某张卡单独调一套参数

1. demo 里选这张卡 × 这个特效，拖滑条到满意；
2. 点「复制参数」，存成 `presets/<模型 id>/<特效 id>.json`；
3. 无需构建 —— 切到这张卡自动套用，切走自动撤销，「恢复默认」回到这份预设。
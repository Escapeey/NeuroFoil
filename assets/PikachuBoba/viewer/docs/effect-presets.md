# 本卡预设 — `presets/<model>/<effect>.json`

一个特效包描述"怎么闪"，一个模型描述"这张卡是什么"，两者互不引用。
但同一套镭射参数放在不同卡面上并不好看：底色、构图、留白都不一样，
环带位置 / 整形拐点 / 色停往往要按卡微调。**预设就是这层"按卡微调"**，
它是第三样东西，不塞进 model.json，也不塞进 effect.json。

```text
presets/
  pikachu-boba/
    voronoi-laser.json     ← 皮卡丘 × 镭射晶格
  mega-diancie/            ← 没有文件 = 用出厂包
```

- 路径即绑定：`presets/<模型 id>/<特效 id>.json`。没有这个文件就用原样的特效包。
- 一个模型可以对多个特效各存一份；一个特效也可以被多张卡各存一份。
- 新增/删除预设**不需要构建**：demo 实时扫目录生成 `/presets/index.json`。

## 文件内容是"补丁"，不是完整特效包

预设写的是**要改的键**，其余全部来自特效包。合并规则（`mergeEffectPatch`，
[demo/src/effects/compile.js](../demo/src/effects/compile.js)）：

| 值的形状 | 规则 |
| --- | --- |
| 对象 | 递归合并 —— 只写 `foil.field.knee`，`frequency`/`viewShift` 等仍来自包 |
| 数组 | **整体替换** —— `ramp` 是一个整体，逐元素合并没有意义 |
| 标量 | 覆盖 |

合并结果是一份全新对象：特效包本身不被改动（同一个包还要原样服务别的卡）。
预设**不写 `schema`**（它不是独立契约）；`id` 可写可不写，写了必须等于特效 id，
否则拒绝加载 —— 防止把 A 特效的参数贴到 B 特效名下。

一份最小的预设（皮卡丘那份的开头）：

```json
{
  "id": "voronoi-laser",
  "foil": {"field": {"knee": 0.68}},
  "bloom": {"strength": 0.3}
}
```

调参面板「复制参数」导出的 JSON 可以**原样**存成预设文件：它只有 `id`/`foil`/`bloom`，
`glints`/`edge`/`back`/`text`/`gold`/`intensity` 没点名的顶层键一律沿用包。

## viewer 行为

| 时机 | 行为 |
| --- | --- |
| 切特效 | 先查 `当前模型/该特效` 有没有预设，有则合并后再编译 |
| 切模型 | 同一个特效重新解析预设 —— 参数跟着"这张卡 × 这个特效"走 |
| 调参面板 | 滑条初值 = 合并后的参数；面板提示写明 `presets/<model>/<effect>.json` |
| 恢复默认 | 回到**本卡预设**（没有预设才回到 effect.json），提示里说明回到了哪 |
| 复制参数 | 导出当前（含预设与手动微调）的 `id`/`foil`/`bloom` |

预设在改动场景**之前**解析并编译完毕：预设写坏时抛错，老模型与老特效都还在，
不会留下半坏的画面。`window.__holo.preset` 暴露当前预设键（无预设时为 `null`），供测试与排障。

## 服务端

- `GET /presets/index.json` → `{schema:1, presets:[{model, effect}, …]}`。
  索引只收录 JSON 能解析、且 `id`（若存在）与文件名一致的文件。
- `GET /presets/<model>/<effect>.json` → 原文件。目录穿越与点号段一律 403，与 models/effects 同规则。

viewer 靠索引判断"有没有预设"，不做探测式请求 —— 没有预设的组合不会打出 404。

## 新增一份预设

1. 在 demo 里选这张卡 + 这个特效，拖滑条到满意；
2. 点「复制参数」，把 JSON 存成 `presets/<模型 id>/<特效 id>.json`；
3. `node tests/effect-presets.test.mjs` —— 校验合并语义、每份预设指向真实模型与真实特效包、
   合并后能编译、未点名的键原样保留；
4. `node tests/viewer-tuning.test.mjs` —— 浏览器侧验证切卡换参数、恢复默认回到预设。

测试见 `tests/effect-presets.test.mjs`（纯 Node）与 `tests/viewer-tuning.test.mjs`（需要 Chrome）。
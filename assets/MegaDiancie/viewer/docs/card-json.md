# 资产集契约 — `assets/<id>/`

一套资产 = 一个文件夹：`card.json` + `source/`。流水线把它构建成 `models/<id>/`（与特效完全解耦的模型）。
本文档是 `pipeline/card.py` 的读取契约；字段写错会在构建开始前报错。

```text
assets/cyber-cat/
├── card.json
├── source/          # 图片资产：主体、背景、线稿、边框……（中文名也可以）
└── build/           # 构建临时产物（layers、card.blend、渲染图），本地生成，不入库
```

## card.json 字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schema` | 建议 | 目前为 `1` |
| `id` | 否 | 小写字母/数字/连字符（是 URL 路径）；缺省用文件夹名，两者必须一致 |
| `title` | **是** | 卡名，用于排版与索引 |
| `subtitle` `technique` `tagline` `edition` `collection` `description` | 否 | 身份文字；`edition` 缺省 `"001 / 001"` |
| `font` | 否 | 排版字体文件路径（相对卡目录） |
| `order` | 否 | 索引排序，整数，缺省 0 |
| `source` | 否 | 逐图层指定来源，见下 |
| `parallax` | 否 | `{subjectScale, subjectDepth, backgroundDepth}`，缺省 `{1.25, 0.4, -0.25}` |
| `safeArea` | 否 | `{scale, offset:[x,y]}`，缺省 `{1.12, [-0.06, -0.085]}` |
| `geometry` | 否 | `{width, height, thickness, radius}`，缺省 `{6.3, 9.45, 0.045, 0.2}`（2:3 卡） |

除 `title` 外全部可省略。未知字段会报错（拼写检查）。

## 六个图层

所有图层统一缩放到背景尺寸。

| 图层 | 必须提供？ | 缺失时 | 要求 |
| --- | --- | --- | --- |
| `subject` | **是** | 报错 | 真正带 alpha 的抠图（画出来的棋盘格不算透明） |
| `background` | **是** | 报错 | 整幅背景，决定成品尺寸 |
| `text` | 否 | 流水线按身份文字排版生成 | 见下方 convert |
| `lineart` | 否 | 从主体边缘推导（白底墨线） | 暗底亮线会自动反相 |
| `back` | 否 | 生成背面印刷墨罩（`backPrint: true`，由特效上色） | 自备背图则原样展示 |
| `frame` | 否 | **从不生成**，没有就没有 | 带 alpha 的抠图；固定在卡上，无视差，位于主体之上、文字之下 |

### 文件名自动识别

`source` 未点名的图层，按文件名（不区分大小写）在 `source/` 里找：

| 图层 | 识别的文件名 |
| --- | --- |
| subject | subject / 主体 / 角色 / foreground / character |
| background | background / 背景 / bg / backdrop |
| text | text / 文字 / 字体 / typography |
| lineart | lineart / 线描图 / 线稿 / line / ink |
| back | back / 背面 / cardback |
| frame | frame / border / 边框 / 边条 / overlay |

### `source.<layer>` 写法

```jsonc
"source": {
  "subject": "主体.png",                          // 字符串 = 文件名
  "text":    {"file": "文字.png", "convert": "luminanceAlpha"},
  "lineart": {"from": "subject", "mode": "edges"}, // 显式要求从主体推导
  "frame":   null                                  // 显式声明：本套资产没有边框
}
```

`convert`（仅 text 图层）：

- `auto`（缺省）：有 alpha 用 alpha；边缘暗 → `luminanceAlpha`；边缘亮 → `inverseLuminance`；判断不了就报错。
- `alpha`：直接读 alpha 通道。
- `luminanceAlpha`：黑底发光字，亮度变不透明度，保留原色。
- `inverseLuminance`：白底深色字，反相亮度变不透明度；可用 `"color": "#f4d087"` 指定填充色。

## 示例（assets/cyber-cat/card.json）

```json
{
  "schema": 1,
  "id": "cyber-cat",
  "order": 3,
  "title": "赛博猫咪",
  "subtitle": "机械义体 · 夜行",
  "technique": "霓虹潜行",
  "tagline": "雨夜巡游 · 编号 007",
  "edition": "007 / 007",
  "collection": "HOLO CARD STUDIO · 资产集示例",
  "description": "一套资产（主体、线稿、背景、边框）直接生成的示例卡，文字由流水线排版。",
  "parallax": { "subjectScale": 1.12, "subjectDepth": 0.4, "backgroundDepth": -0.25 },
  "safeArea": { "scale": 1, "offset": [0, 0] }
}
```

source/ 里放着 `主体.png`、`线稿.png`、`背景.png`、`边框.png` —— 全部按文件名自动识别，
文字与背面由流水线生成。

## 构建

```bash
python pipeline/build.py assets/cyber-cat --no-blender   # 只出模型（models/cyber-cat/）
python pipeline/build.py assets/cyber-cat                # 有 Blender 时连 card.blend 与渲染图一起出
python pipeline/build.py                                # 构建 assets/ 下所有资产集
```
# viewer 快照恢复运行

本目录是 HoloForge viewer 的只读快照，供 NeuroFoil 侧只读代码即可还原 shader / 本地跑起来核对。

**与 HEAD 的唯一差异（交接局部补丁）**：`demo/src/main.js` 的 `loadLayers` 中，
`text` 缺省时回退全透明 `dummyClear`（HEAD 视 text 为必需图层会抛错）。
原因：本交付模型不含文字层（见 `../shader/SEMANTICS.md` §12）。其余文件与 HEAD 逐字节一致。

## 恢复运行

```bash
cd viewer/demo
npm install        # 锁定 three 0.180.0（见 package-lock.json）
npm start          # node server.mjs；PORT/HOST 环境变量可覆盖
```

server.mjs 把仓库根的 `models/` 与 `effects/` 挂到 `/models/*`、`/effects/*` 并实时生成索引。
本快照只含 demo/ 与 tests/，**不含** models/ 与 effects/；本地跑起来时请把交付包的
`model/` 放到 `models/mega-diancie/`、`effect/classic-holo.json` 放到 `effects/classic-holo/effect.json`
（或直接在完整 HoloForge 仓库里跑）。无 `demo/certs/` 时走 http://127.0.0.1:PORT。

## 测试

```bash
node tests/effects-compile.test.mjs   # 需要仓库根 effects/（Node，无浏览器）
node tests/viewer-switch.test.mjs     # 需要系统 Chrome + 仓库根 models/ effects/（CDP）
```

## 权威 shader

`shader/compiled/*.glsl` 是 `compileEffect(classic-holo)` 的烘焙产物（`shader/dump.mjs` 可复现），
与浏览器实际绑定的 fragmentShader 一致；语义导读见 `shader/SEMANTICS.md`。

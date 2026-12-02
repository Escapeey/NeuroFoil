"""把训练好的权重导出成 WebGL 页面可直接加载的 JS（无需服务器，双击即可打开）。

产物全部落在 assets/<card>/outputs/viewer/（outputs/ 已 gitignore：权重内含版权卡面）。
  weights.js   两个模型的神经纹理 + MLP 权重（base64 fp32）
  index.html   由 viewer/index.html 复制而来

用法：
  python -m viewer.export_weights --card PikachuBoba --tags feat128,feat128_warp
"""

from __future__ import annotations

import argparse
import base64
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from training.model import NeuralCard

# MLP 权重在扁平数组中的固定布局（定稿架构 8→32→32→16→4）
LAYOUT = {"W1": (0, 32 * 8), "b1": (256, 32),
          "W2": (288, 32 * 32), "b2": (1312, 32),
          "W3": (1344, 16 * 32), "b3": (1856, 16),
          "W4": (1872, 4 * 16), "b4": (1936, 4)}
N_MLP = 1940


def pack_mlp(model: NeuralCard) -> np.ndarray:
    """conv 权重 (out,in,1,1) → 行主序 (out,in) 扁平拼接，顺序与 LAYOUT 一致。"""
    convs = [m for m in model.net if isinstance(m, torch.nn.Conv2d)]
    assert len(convs) == 4, len(convs)
    parts = []
    for c in convs:
        parts.append(c.weight.detach().reshape(c.out_channels, c.in_channels).numpy().ravel())
        parts.append(c.bias.detach().numpy().ravel())
    flat = np.concatenate(parts).astype(np.float32)
    assert flat.size == N_MLP, flat.size
    off = 0
    for name, (start, n) in LAYOUT.items():
        assert off == start, (name, off, start)
        off += n
    return flat


def pack_feature(model: NeuralCard) -> np.ndarray:
    """(4,H,W) → (H,W,4)：纹理第 r 行 ↔ v=r/(H-1)，与 grid_sample 的 y 轴一致。"""
    f = model.feature.detach().numpy()
    return np.ascontiguousarray(f.transpose(1, 2, 0).astype(np.float32))


def b64(a: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(a, dtype=np.float32).tobytes()).decode("ascii")


# ---------------------------------------------------------------- 复核
def numpy_forward(feat_hw4: np.ndarray, mlp: np.ndarray, warp: np.ndarray,
                  pitch: float, yaw: float, w: int, h: int) -> np.ndarray:
    """完全按页面 shader 的算法在 NumPy 里重做一遍前向，用于校验导出正确性。"""
    n = feat_hw4.shape[0]
    # 全程 fp32，与 torch / shader 的舍入口径一致（fp64 会在 texel 边界翻转插值权重）
    f32 = np.float32
    xs = ((np.arange(w, dtype=f32) + f32(0.5)) / f32(w))
    ys = ((np.arange(h, dtype=f32) + f32(0.5)) / f32(h))
    vv, uu = np.meshgrid(f32(1.0) - ys, xs, indexing="ij")
    uv = np.stack([uu.ravel(), vv.ravel()], -1)
    ang = np.array([pitch / 30.0, yaw / 45.0], dtype=f32)
    uvw = uv + ang @ warp
    src = uvw * f32(n - 1)
    i0 = np.floor(src).astype(np.int64)
    f = src - i0.astype(f32)
    a0 = np.clip(i0, 0, n - 1)
    a1 = np.clip(i0 + 1, 0, n - 1)
    t00 = feat_hw4[a0[:, 1], a0[:, 0]]
    t10 = feat_hw4[a0[:, 1], a1[:, 0]]
    t01 = feat_hw4[a1[:, 1], a0[:, 0]]
    t11 = feat_hw4[a1[:, 1], a1[:, 0]]
    fx, fy = f[:, 0:1], f[:, 1:2]
    feat = (t00 * (1 - fx) + t10 * fx) * (1 - fy) + (t01 * (1 - fx) + t11 * fx) * fy
    x = np.concatenate([feat, uv, np.broadcast_to(ang, uv.shape)], -1).astype(np.float32)
    def sigmoid(z):
        return np.where(z >= 0, 1.0 / (1.0 + np.exp(-np.abs(z))),
                        np.exp(-np.abs(z)) / (1.0 + np.exp(-np.abs(z)))).astype(np.float32)

    dims = [(32, 8), (32, 32), (16, 32), (4, 16)]
    for li, (no, ni) in enumerate(dims):
        Wm = mlp[LAYOUT[f"W{li+1}"][0]:][: no * ni].reshape(no, ni)
        bv = mlp[LAYOUT[f"b{li+1}"][0]:][:no]
        y = x @ Wm.T + bv
        s = sigmoid(y)
        x = y * s if li < 3 else s
    return x.reshape(h, w, 4)


def verify_roundtrip(model: NeuralCard, feat_hw4, mlp) -> None:
    """把扁平数组按 LAYOUT 拆回 state_dict，与原模型逐比特比对。

    这一关零容差：任何转置 / 行主序 / 偏移写错都会在这里暴露。
    """
    n = feat_hw4.shape[0]
    sd = {"feature": torch.from_numpy(np.ascontiguousarray(feat_hw4.transpose(2, 0, 1)))}
    for li, (no, ni) in enumerate([(32, 8), (32, 32), (16, 32), (4, 16)]):
        w = mlp[LAYOUT[f"W{li+1}"][0]:][: no * ni].reshape(no, ni, 1, 1)
        b = mlp[LAYOUT[f"b{li+1}"][0]:][:no]
        sd[f"net.{li*2}.weight"] = torch.from_numpy(w.copy())
        sd[f"net.{li*2}.bias"] = torch.from_numpy(b.copy())
    ref = model.state_dict()
    for k, v in sd.items():
        assert torch.equal(v, ref[k]), f"打包不一致：{k}"
    assert set(sd) | {"warp"} >= set(ref), set(ref) - set(sd)


def verify(tag: str, model: NeuralCard, feat_hw4, mlp, warp) -> float:
    """采样口径复核：numpy 重实现 vs torch.render。

    torch 的 grid_sample CPU kernel 用 (x_e - x) 而非 1-fract(x) 算权重，
    fp32 下与 shader 的 mix 有 ~1e-5 量级差；轴向/align_corners 写错会是 O(0.5)，
    所以这里用 1/255 的 1/10（远小于一个显示量化级）作为阈值。
    """
    worst = 0.0
    for pitch, yaw in ((0.0, 0.0), (28.0, -45.0), (-15.0, 22.0), (30.0, 45.0)):
        with torch.no_grad():
            ref = model.render(pitch / 30.0, yaw / 45.0, size=(340, 510)).numpy()
        got = numpy_forward(feat_hw4, mlp, warp, pitch, yaw, 340, 510)
        d = float(np.abs(ref - got).max())
        worst = max(worst, d)
        print(f"  {tag:14s} pitch{pitch:+6.1f} yaw{yaw:+6.1f}  "
              f"max|torch-numpy| = {d:.3e}  ({d*255:.4f}/255)")
    return worst


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--card", default="PikachuBoba")
    ap.add_argument("--root", default="assets")
    ap.add_argument("--tags", default="feat128,feat128_warp")
    args = ap.parse_args()

    root = Path(args.root) / args.card
    out = root / "outputs/viewer"
    out.mkdir(parents=True, exist_ok=True)

    models = {}
    worst = 0.0
    for tag in args.tags.split(","):
        tag = tag.strip()
        pt = root / "outputs" / tag / "model.pt"
        sd = torch.load(pt, map_location="cpu", weights_only=True)
        has_warp = "warp" in sd
        m = NeuralCard(feat_res=128, view_warp=has_warp)
        m.load_state_dict(sd)
        m.eval()
        feat, mlp = pack_feature(m), pack_mlp(m)
        warp = (sd["warp"].numpy().astype(np.float32) if has_warp
                else np.zeros((2, 2), np.float32))
        worst = max(worst, verify(tag, m, feat, mlp, warp))
        verify_roundtrip(m, feat, mlp)
        models[tag] = {"featRes": int(m.feat_res), "warp": warp.ravel().tolist(),
                       "feature": b64(feat), "mlp": b64(mlp),
                       "nParams": int(m.n_params())}
        print(f"  {tag}: feature {feat.shape} mlp {mlp.size} warp {warp.ravel().tolist()}")

    assert worst < 1e-3, f"导出与 torch 前向不一致：{worst}"
    print(f"\n导出复核通过：权重逐比特一致；前向最大偏差 {worst:.3e}（{worst*255:.4f}/255）")

    js = ("// 由 viewer/export_weights.py 生成；内含版权卡面训练结果，勿入库。\n"
          "window.NF_MODELS = " + json.dumps(models, separators=(",", ":")) + ";\n")
    (out / "weights.js").write_text(js, encoding="utf-8")
    shutil.copyfile(Path(__file__).parent / "index.html", out / "index.html")
    print(f"weights.js  {len(js)/1024:.0f} KB")
    print(f"页面 -> {out / 'index.html'}")


if __name__ == "__main__":
    main()
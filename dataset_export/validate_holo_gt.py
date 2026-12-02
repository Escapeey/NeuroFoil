"""验证 holo_gt 移植与 reference/bloom-off 的一致性（v0.0.4）。

把 front.glsl 的 NumPy 移植映射到 718×611 采集画布的卡面区域，与 13 个 bloom-off
参考姿态逐像素比对**卡面内部**（避开金边/倒角/圆角几何——那些不在 front.glsl 内）。

GPU（SwiftShader）与 NumPy 的差异来源（允许极小误差，非逐像素精确）：
  * fp32 hash 的 sin 误差经 ×43758 放大 → 晶格相位微移；
  * 卡面 340×509 采样 1248×1744 纹理（缩小 ~3.6×）→ GPU 用 mipmap+各向异性，
    NumPy 用基级双线性 → 纹理细节处有差；
  * pow2.2 / sRGB 编码的浮点舍入。

用法::

    .venv/Scripts/python.exe -m dataset_export.validate_holo_gt
    .venv/Scripts/python.exe -m dataset_export.validate_holo_gt --pose 0 --save

输出每姿态 mean|Δ|/max|Δ|/PSNR/超阈占比，并可选保存渲染/参考/差值热图到
``assets/<card>/outputs/gt_validate/``（不入库）。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from .holo_gt import (CANVAS_H, CANVAS_W, CENTER_X, CENTER_Y, PX_PER_UNIT,
                      HoloGT, gyro_uview, screen_to_uv)


def _face_mask(gt: HoloGT, inset_px: float = 8.0) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    """卡面内部掩码（圆角矩形 SDF 内缩 inset_px，避开金边/圆角）。返回 (全画布 bool, bbox)。"""
    geo = gt.geometry
    w, h, r = float(geo["width"]), float(geo["height"]), float(geo["radius"])
    hw, hh = w / 2 * PX_PER_UNIT, h / 2 * PX_PER_UNIT
    rad = r * PX_PER_UNIT
    x0 = int(np.floor(CENTER_X - hw)) - 2
    x1 = int(np.ceil(CENTER_X + hw)) + 2
    y0 = int(np.floor(CENTER_Y - hh)) - 2
    y1 = int(np.ceil(CENTER_Y + hh)) + 2
    ys, xs = np.mgrid[0:CANVAS_H, 0:CANVAS_W]
    px = xs.astype(np.float64) + 0.5
    py = ys.astype(np.float64) + 0.5
    # 圆角矩形 SDF（屏幕像素空间）
    dx = np.abs(px - CENTER_X) - (hw - rad)
    dy = np.abs(py - CENTER_Y) - (hh - rad)
    ax = np.maximum(dx, 0.0)
    ay = np.maximum(dy, 0.0)
    sdf = np.sqrt(ax * ax + ay * ay) + np.minimum(np.maximum(dx, dy), 0.0) - rad
    mask = sdf <= -inset_px
    return mask, (x0, y0, x1, y1)


def _load_ref_rgb(path: Path) -> np.ndarray:
    """参考 PNG → (H,W,3) float32 ∈[0,1]，透明处合成到白底。"""
    img = Image.open(path).convert("RGBA")
    a = np.asarray(img).astype(np.float32) / 255.0
    rgb = a[..., :3]
    al = a[..., 3:4]
    return rgb * al + (1.0 - al)  # 白底


def _bloom_off_captures(poses: list[dict], foil_default: float) -> list[dict]:
    """筛出可用于 GT 校准的参考帧：bloom-off 且箔面强度为包默认值。

    两代 poses.json 的 ``bloom`` 口径不同：v0.3.x 是布尔（``false`` = off），
    v0.5.x 是字符串（``"off"`` / ``"on"``）。直接写 ``not c["bloom"]`` 会把
    ``"off"`` 判成真 → 新卡一张都筛不出来，却仍报“校准通过”。故显式归一。
    另外排除箔面强度非默认的基准帧（如 ``pose-00_y0_p0_foil0.png``，intensity=0），
    否则会拿 FOIL=0 的图去比 FOIL=0.7 的渲染。
    """
    def is_off(c: dict) -> bool:
        b = c.get("bloom")
        return b is False or b == 0 or (isinstance(b, str) and b.lower() == "off")

    return [c for c in poses if is_off(c)
            and abs(float(c.get("intensity", foil_default)) - foil_default) < 1e-9]


def validate(card: str = "MegaDiancie", root: str = "assets",
             pose: int | None = None, save: bool = False,
             inset: float = 8.0) -> list[dict]:
    gt = HoloGT(card, root)
    ref_dir = Path(root) / card / "reference"
    poses = json.loads((ref_dir / "poses.json").read_text(encoding="utf-8"))["captures"]
    off = _bloom_off_captures(poses, gt.foil_default)
    if not off:
        raise ValueError(f"{card}: 没有可用的 bloom-off 参考帧（检查 poses.json 的 bloom 字段口径）")
    mask, bbox = _face_mask(gt, inset)
    x0, y0, x1, y1 = bbox
    ys, xs = np.mgrid[y0:y1, x0:x1]
    uv = screen_to_uv(xs.astype(np.float32), ys.astype(np.float32), gt.geometry)
    sub_mask = mask[y0:y1, x0:x1]
    uv_m = uv[sub_mask]
    n = int(sub_mask.sum())

    out_dir = Path(root) / card / "outputs" / "gt_validate"
    if save:
        out_dir.mkdir(parents=True, exist_ok=True)

    rows = []
    for idx, c in enumerate(off):
        if pose is not None and idx != pose:
            continue
        yaw, pitch = float(c["yaw"]), float(c["pitch"])
        ref = _load_ref_rgb(ref_dir / c["file"])
        uview = gyro_uview(yaw, pitch)
        srgb = gt.front_srgb(uv, uview)  # (bh,bw,3)
        pred_m = srgb[sub_mask]
        ref_m = ref[y0:y1, x0:x1][sub_mask]
        diff = np.abs(pred_m - ref_m)
        mean_d = float(diff.mean())
        max_d = float(diff.max())
        per_ch = diff.mean(axis=0)
        mse = float((diff ** 2).mean())
        psnr = float(10 * np.log10(1.0 / mse)) if mse > 0 else float("inf")
        over8 = float((diff.max(axis=1) > 8 / 255).mean())
        over16 = float((diff.max(axis=1) > 16 / 255).mean())
        rows.append(dict(pose=idx, file=Path(c["file"]).name, yaw=yaw, pitch=pitch,
                         n=n, mean=mean_d, max=max_d, psnr=psnr,
                         r=float(per_ch[0]), g=float(per_ch[1]), b=float(per_ch[2]),
                         over8=over8, over16=over16))
        if save:
            stem = Path(c["file"]).stem
            canvas = np.full((CANVAS_H, CANVAS_W, 3), 255, dtype=np.uint8)
            canvas[y0:y1, x0:x1] = (np.clip(srgb, 0, 1) * 255 + 0.5).astype(np.uint8)
            Image.fromarray(canvas).save(out_dir / f"{stem}_pred.png")
            ref_u8 = (np.clip(ref, 0, 1) * 255 + 0.5).astype(np.uint8)
            Image.fromarray(ref_u8).save(out_dir / f"{stem}_ref.png")
            heat = np.zeros((CANVAS_H, CANVAS_W, 3), dtype=np.uint8)
            dmap = np.zeros((CANVAS_H, CANVAS_W), dtype=np.float32)
            dmap[y0:y1, x0:x1] = np.abs(srgb - ref[y0:y1, x0:x1]).max(axis=-1)
            hn = np.clip(dmap / (32 / 255), 0, 1)
            heat[..., 0] = (hn * 255).astype(np.uint8)
            heat[..., 1] = ((1 - hn) * 60).astype(np.uint8)
            Image.fromarray(heat).save(out_dir / f"{stem}_diff.png")

    # 打印
    print(f"card={card}  face-interior pixels={n}  inset={inset}px  bbox={bbox}")
    print(f"{'pose':>4} {'yaw':>6} {'pitch':>6} {'mean|Δ|':>9} {'max|Δ|':>8} "
          f"{'PSNR':>7} {'R':>7} {'G':>7} {'B':>7} {'>8':>6} {'>16':>6}")
    for r in rows:
        print(f"{r['pose']:>4} {r['yaw']:>6.1f} {r['pitch']:>6.1f} "
              f"{r['mean']*255:>9.3f} {r['max']*255:>8.1f} {r['psnr']:>7.2f} "
              f"{r['r']*255:>7.3f} {r['g']*255:>7.3f} {r['b']*255:>7.3f} "
              f"{r['over8']*100:>5.1f}% {r['over16']*100:>5.1f}%")
    if rows:
        print(f"\nALL: mean|Δ|={np.mean([r['mean'] for r in rows])*255:.3f}/255  "
              f"mean PSNR={np.mean([r['psnr'] for r in rows]):.2f} dB  "
              f"max|Δ|={max(r['max'] for r in rows)*255:.1f}/255")
    if save:
        print(f"diagnostics → {out_dir}")
    return rows


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--card", default="MegaDiancie")
    ap.add_argument("--root", default="assets")
    ap.add_argument("--pose", type=int, default=None)
    ap.add_argument("--inset", type=float, default=8.0)
    ap.add_argument("--save", action="store_true")
    a = ap.parse_args()
    validate(a.card, a.root, a.pose, a.save, a.inset)


if __name__ == "__main__":
    main()
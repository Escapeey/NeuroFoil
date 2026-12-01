"""效果对比演示：GT 多视角拼图 + 「GT vs 模型重建」并排对比图。

读取 assets/<card>/outputs/<tag>/model.pt（架构参数从同目录 metrics.json 恢复），
用与训练集相同的渲染源重绘 GT，逐视角与模型输出并排，产出 PNG 供目检。

用法：
  python -m compare.gt_vs_model --card MegaDiancie --tag demo --source synthetic
"""

from __future__ import annotations

import argparse
import json

import numpy as np
import torch
from PIL import Image, ImageDraw

from dataset_export.angles import angles_to_norm
from dataset_export.api import make_renderer
from dataset_export.layout import CardLayout
from training.model import NeuralCard

# GT 拼图 3×3 视角（θ 行 × φ 列）
MONTAGE_ANGLES = [
    (-45, -45), (-45, 0), (-45, 45),
    (0, -45), (0, 0), (0, 45),
    (45, -45), (45, 0), (45, 45),
]
# 对比行视角
COMPARE_ANGLES = [(-40, -40), (-40, 0), (0, 0), (40, 0), (0, 40), (40, 40)]


def _load_model(layout: CardLayout, tag: str) -> NeuralCard:
    mdir = layout.model_dir(tag)
    with open(mdir / "metrics.json", "r", encoding="utf-8") as f:
        m = json.load(f)
    model = NeuralCard(feat_res=m.get("feat_res", 64),
                       hidden_dims=tuple(m.get("hidden_dims", (32, 32, 16))),
                       fourier_octaves=m.get("fourier_octaves", 0))
    model.load_state_dict(torch.load(mdir / "model.pt", map_location="cpu"))
    model.eval()
    return model


def _size(layout: CardLayout, res: int, source: str, root: str) -> tuple[int, int]:
    """holo 用卡面原生宽高比（W×H），其余方形 res×res。"""
    if source in ("auto", "holo") and layout.has_holo_assets():
        from dataset_export.holo_gt import HoloGT
        return HoloGT(layout.card, root).native_size(res)
    return res, res


def build(layout: CardLayout, tag: str, res: int, source: str, root: str) -> None:
    render, used = make_renderer(layout.card, source, root)
    model = _load_model(layout, tag)
    w, h = _size(layout, res, source, root)
    size = (w, h)

    # 1) GT 多视角拼图 3×3
    canvas = Image.new("RGBA", (w * 3, h * 3), (20, 20, 24, 255))
    for i, (t, p) in enumerate(MONTAGE_ANGLES):
        canvas.paste(Image.fromarray(render(t, p, size)),
                     ((i % 3) * w, (i // 3) * h))
    montage_path = layout.outputs / f"{tag}_gt_montage.png"
    canvas.convert("RGB").save(montage_path)

    # 2) GT vs 模型重建（左 GT，右 模型）；视角按轴归一化（pitch÷30 / yaw÷45）
    canvas2 = Image.new("RGBA", (w * 2, h * len(COMPARE_ANGLES)), (20, 20, 24, 255))
    dr = ImageDraw.Draw(canvas2)
    with torch.no_grad():
        for r, (t, p) in enumerate(COMPARE_ANGLES):
            gt = render(t, p, size)
            th_n, ph_n = angles_to_norm([t, p]).tolist()
            pr = model.render(th_n, ph_n, size=size).numpy()
            pr = (np.clip(pr, 0, 1) * 255).astype(np.uint8)
            canvas2.paste(Image.fromarray(gt), (0, r * h))
            canvas2.paste(Image.fromarray(pr), (w, r * h))
            dr.text((6, r * h + 4), "GT", fill=(255, 80, 80))
            dr.text((w + 6, r * h + 4), "MODEL", fill=(80, 255, 120))
    cmp_path = layout.outputs / f"{tag}_gt_vs_model.png"
    canvas2.convert("RGB").save(cmp_path)

    print(f"渲染源={used}  模型={tag}")
    print(f"已保存 {montage_path}")
    print(f"已保存 {cmp_path}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--card", default="MegaDiancie")
    ap.add_argument("--root", default="assets")
    ap.add_argument("--tag", default="model", help="模型子目录（outputs/<tag>/model.pt）")
    ap.add_argument("--source", default="auto", choices=["auto", "holo", "skill", "synthetic"],
                    help="需与训练集渲染源一致")
    ap.add_argument("--res", type=int, default=256)
    args = ap.parse_args()

    layout = CardLayout(args.card, args.root).ensure()
    build(layout, args.tag, args.res, args.source, args.root)


if __name__ == "__main__":
    main()

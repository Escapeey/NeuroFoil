"""导出训练集：渲染多视角 GT → assets/<card>/dataset/{train,val}.npz。

需求说明书 §6 交付物 1 的数据端。默认 auto 按资产可用性调度渲染源：
**HoloForge 权威 GT（holo_gt，front.glsl 逐像素移植）优先**，其次旧 skill 分层猜测模型，
最后回退合成占位卡。视角域 yaw±45° / pitch±30°（D4）。

用法：
  # 权威 GT，密集 1° 网格 + 原生 2:3 宽高比（每个整数角度都有训练样本）
  python -m dataset_export.export --card MegaDiancie --width 340 --grid-step 1 --val-grid 5

  # 稀疏随机训练集（旧式）
  python -m dataset_export.export --card MegaDiancie --width 340 --grid-step 0 --train 60

  # 合成占位卡（无需任何资产，链路自检；方形）
  python -m dataset_export.export --card MegaDiancie --source synthetic --width 128 --grid-step 0
"""

from __future__ import annotations

import argparse

from .angles import (sample_grid_angles, sample_train_angles, sample_val_angles,
                     save_dataset)
from .api import generate_dataset
from .layout import CardLayout


def _resolve_size(args, layout) -> tuple[int, int]:
    """按渲染源决定输出尺寸：holo 用卡面原生宽高比（W×H，H≈1.5W），其余方形。"""
    if args.source in ("auto", "holo") and layout.has_holo_assets():
        from .holo_gt import HoloGT
        return HoloGT(layout.card, args.root).native_size(args.width)
    return args.width, args.width


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--card", default="MegaDiancie", help="卡片名（assets/<card>/）")
    ap.add_argument("--root", default="assets", help="资产根目录")
    ap.add_argument("--source", default="auto", choices=["auto", "holo", "skill", "synthetic"])
    ap.add_argument("--width", type=int, default=340,
                    help="渲染宽度；holo 高度按卡面原生宽高比自动（340→510，2:3 竖版）")
    ap.add_argument("--grid-step", type=float, default=1.0,
                    help="训练集密集网格步长（度）；1=每个整数角度一帧（5551）。<=0 改用 --train 随机")
    ap.add_argument("--train", type=int, default=60, help="随机训练帧数（仅 --grid-step<=0 时生效）")
    ap.add_argument("--val-grid", type=int, default=5, help="验证网格 k（k×k 帧）")
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    layout = CardLayout(args.card, args.root).ensure()
    w, h = _resolve_size(args, layout)
    size = (w, h)

    if args.grid_step > 0:
        train_angles = sample_grid_angles(args.grid_step)
        mode = f"{args.grid_step:g}° 密集网格"
    else:
        train_angles = sample_train_angles(args.train, seed=args.seed)
        mode = f"{args.train} 随机视角"
    val_angles = sample_val_angles(args.val_grid)

    print(f"渲染训练集 {len(train_angles)} 帧（{mode}）@{w}×{h} …", flush=True)
    train_imgs, used = generate_dataset(
        train_angles, card=args.card, source=args.source,
        size=size, root=args.root, progress_every=250)
    save_dataset(layout.train_npz, train_angles, train_imgs)

    print(f"渲染验证集 {len(val_angles)} 帧 @{w}×{h} …", flush=True)
    val_imgs, _ = generate_dataset(
        val_angles, card=args.card, source=args.source,
        size=size, root=args.root)
    save_dataset(layout.val_npz, val_angles, val_imgs)

    print(f"完成（渲染源={used}）：")
    print(f"  {layout.train_npz}  {train_imgs.shape}")
    print(f"  {layout.val_npz}  {val_imgs.shape}")


if __name__ == "__main__":
    main()

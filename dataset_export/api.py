"""GT 渲染统一门面：按卡片资产可用性在「HoloForge 权威 GT」「skill 分层」「合成占位」间调度。

export / compare / preview 都通过本模块取渲染器，避免各处重复判断逻辑。

source 取值：
  - "auto"      优先 HoloForge 交接资产（holo_gt），其次 skill 分层，最后回退合成（默认）
  - "holo"      强制用 HoloForge 权威 GT（front.glsl 逐像素移植；缺失则报错）
  - "skill"     强制用旧 skill 分层猜测模型（assets/<card>/source + card-config.json）
  - "synthetic" 强制用纯合成占位卡（无需任何资产，便于自检 / CI）

渲染器签名统一 ``render(th, ph, size)``，角度元组 ``(th, ph) = (pitch, yaw)`` 度
（与 synthetic_gt 相机一致）。holo 内部映射到 ``HoloGT.render(yaw=ph, pitch=th)``。
``size`` 可为 int（方形 res×res）或 ``(W,H)`` 元组（矩形，holo 按卡面原生宽高比，
见 ``HoloGT.native_size``）；skill/synthetic 为方形占位，取 W 作 res。
"""

from __future__ import annotations

from typing import Callable

import numpy as np

from .layout import CardLayout

Renderer = Callable[[float, float, object], np.ndarray]


def _wh(size) -> tuple[int, int]:
    """int → (res,res) 方形；(W,H) 元组/列表 → (W,H)。统一渲染尺寸口径。"""
    if isinstance(size, (tuple, list)):
        return int(size[0]), int(size[1])
    return int(size), int(size)


def make_renderer(card: str | None = None, source: str = "auto",
                  root: str = "assets") -> tuple[Renderer, str]:
    """返回 (render(pitch_deg, yaw_deg, res)->uint8, 实际使用的 source)。"""
    layout = CardLayout(card, root) if card else None

    if source == "holo":
        if layout is None or not layout.has_holo_assets():
            raise FileNotFoundError(
                f"HoloForge 资产不齐备：需要 {layout.viewer if layout else '<card>'}"
                f"/model/model.json + effect/voronoi-laser.json 与 source/{{subject,background}}.png")
        use_holo = True
    elif source == "skill":
        if layout is None or not layout.has_skill_assets():
            raise FileNotFoundError(
                f"skill 分层素材不齐备：需要 {layout.source if layout else '<card>'}"
                f"/{{background,subject,lineart,text}}.png 与 card-config.json")
        use_holo = False
    elif source == "auto":
        use_holo = layout is not None and layout.has_holo_assets()
    elif source != "synthetic":
        raise ValueError(f"未知 source={source!r}（auto|holo|skill|synthetic）")
    else:
        use_holo = False

    if use_holo:
        from .holo_gt import HoloGT
        gt = HoloGT(layout.card, root)
        return (lambda th, ph, size: gt.render(yaw_deg=ph, pitch_deg=th, size=_wh(size))), "holo"

    if source == "skill" or (source == "auto" and layout is not None
                             and layout.has_skill_assets()):
        from .layer_render import load_config
        from .layer_render import render as lay_render
        cfg = load_config(layout)
        return (lambda th, ph, size: lay_render(layout, th, ph, res=_wh(size)[0], cfg=cfg)), "skill"

    from .synthetic_gt import render as syn_render
    return (lambda th, ph, size: syn_render(th, ph, res=_wh(size)[0])), "synthetic"


def generate_dataset(angles_deg: np.ndarray, card: str | None = None,
                     source: str = "auto", size=512,
                     root: str = "assets",
                     progress_every: int = 0) -> tuple[np.ndarray, str]:
    """批量渲染 GT，返回 ((N,H,W,4) uint8, 实际 source)。

    ``size`` int（方形）或 (W,H)（矩形）。输出形状由首帧推断（holo 矩形 → (N,H,W,4)）。
    ``progress_every>0`` 时每该帧数打印进度（密集网格长渲染用）。
    """
    render, used = make_renderer(card, source, root)
    n = len(angles_deg)
    first = render(float(angles_deg[0, 0]), float(angles_deg[0, 1]), size)
    out = np.empty((n,) + first.shape, dtype=np.uint8)
    out[0] = first
    for i in range(1, n):
        th, ph = angles_deg[i]
        out[i] = render(float(th), float(ph), size)
        if progress_every and (i + 1) % progress_every == 0:
            print(f"  …{i + 1}/{n} 帧", flush=True)
    return out, used

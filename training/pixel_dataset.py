"""逐像素训练数据集：把 GT 帧摊平为「帧 × 像素」矩阵供随机批采样。

角度归一化复用 dataset_export.angles，保证训练与导出端口径一致。

存储策略：图像按原生 uint8 驻留内存（GT 磁盘格式即 uint8），仅在 sample_batch
把抽中的像素惰性转 float ÷255。5551×510×340×4 帧：uint8=3.85GB vs 全量预转
float32=15.4GB（后者会 OOM）。数值与预转完全等价（uint8÷255 无损）。
"""

from __future__ import annotations

import numpy as np
import torch

from dataset_export.angles import angles_to_norm


class PixelDataset:
    """images_flat: (N, H*W, 4) uint8 ∈ [0,255]（原生存储，采样时才转 float）
    angles_norm: (N, 2) float ∈ [-1,1]
    uv_grid:     (H*W, 2) float ∈ [0,1]，u=x/W、v=1-y/H（顶行 v≈1，与 holo_gt 同约定）

    支持任意 W×H（含 2:3 竖版卡面），不再假设方形。uv 朝向与 GT 渲染器一致：
    图像顶行=卡面顶边 → vUv.y=1（GPU 实测约定，y=0 在底边）。
    """

    def __init__(self, angles_deg: np.ndarray, images: np.ndarray, device: torch.device):
        self.h, self.w = int(images.shape[1]), int(images.shape[2])
        self.angles_norm = torch.as_tensor(
            angles_to_norm(angles_deg), device=device)
        if images.dtype != np.uint8:
            # 兼容 float [0,1] 输入：量化回原生 uint8（与导出端口径一致）
            images = (np.clip(images, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
        n = images.shape[0]
        self.images_flat = torch.as_tensor(
            images.reshape(n, -1, 4), device=device)        # (N, H*W, 4) uint8
        # u 沿列(x)、v 沿行(y) 翻转：行 0(顶) → v≈1，与 holo_gt.uv_grid_wh 逐像素对齐
        xs = (torch.arange(self.w, dtype=torch.float32) + 0.5) / self.w
        ys = (torch.arange(self.h, dtype=torch.float32) + 0.5) / self.h
        vv, uu = torch.meshgrid(1.0 - ys, xs, indexing="ij")  # vv[i,j]=1-ys[i], uu[i,j]=xs[j]
        self.uv_grid = torch.stack(
            [uu.reshape(-1), vv.reshape(-1)], dim=-1).to(device)  # (H*W, 2)
        self.n_frames = n
        self.n_pixels = self.h * self.w

    def sample_batch(self, batch: int, rng: torch.Generator):
        """随机采样 (batch,) 个 (帧, 像素) 对，返回 uv、归一化视角、GT RGBA。

        GT 在此处惰性转 float ÷255（仅 batch 个像素，开销可忽略），
        与「加载时全量预转 float」数值完全等价。
        """
        frame = torch.randint(0, self.n_frames, (batch,), generator=rng)
        pix = torch.randint(0, self.n_pixels, (batch,), generator=rng)
        uv = self.uv_grid[pix]
        angle = self.angles_norm[frame]
        gt = self.images_flat[frame, pix].to(torch.float32) / 255.0
        return uv, angle, gt


def load_dataset(path, device: torch.device) -> PixelDataset:
    data = np.load(str(path))
    return PixelDataset(data["angles"], data["images"], device)

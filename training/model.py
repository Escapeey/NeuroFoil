"""神经纹理 + 逐像素 MLP（1×1 卷积形式）模型。

架构（用户定稿 2026-12-01；8 入参契约不变：4 特征 + 2 uv + 2 视角）：
  Conv1x1(8→32) + SiLU → Conv1x1(32→32) + SiLU → Conv1x1(32→16) + SiLU
  → Conv1x1(16→4) + Sigmoid
- 像素间无耦合、空间权重共享 ⇒ 逐像素 Linear ≡ 1×1 Conv2d（同权重同函数）。
- 一张可学习的 4 通道潜特征纹理 F（神经纹理），与 conv 权重联合优化。
- 两条等价前向路径：
  * forward(uv, angle)     随机像素训练路径 (N,8) → (1,8,N,1) → conv 堆栈 → (N,4)
  * forward_map / render   整帧推理路径：特征纹理上采样 ⊕ uv ⊕ 视角广播
                           → (B,8,H,W) → conv 堆栈 → (B,4,H,W)（部署友好）

输入约定（与 holo_gt.py / pixel_dataset.py 对齐）：
  - uv ∈ [0,1]²（v=1 为卡片顶部，y=0 在底边；GPU 实测约定）
  - 视角 (theta_n, phi_n) ∈ [-1,1]²，按轴归一化：pitch÷30、yaw÷45（见 angles.angles_to_norm）
"""

from __future__ import annotations

import math

import torch
import torch.nn as nn
import torch.nn.functional as F

DEFAULT_HIDDEN_DIMS = (32, 32, 16)


class NeuralCard(nn.Module):
    """可学习特征纹理 + 逐像素 MLP（1×1 conv 堆栈，SiLU×3 + Sigmoid）。

    fourier_octaves=0 时保持冻结的 8 入参（4 特征 + 2 uv + 2 视角）；
    >0 时对 uv 额外拼接傅里叶位置编码（每八度 4 维 sin/cos），
    用于对抗光滑网络的谱偏置、拟合高频细节（需求 §5.1 遗留事项，ablation 用）。
    """

    def __init__(self, feat_res: int = 128,
                 hidden_dims: tuple[int, ...] = DEFAULT_HIDDEN_DIMS,
                 fourier_octaves: int = 0,
                 view_warp: bool = False):
        super().__init__()
        self.feat_res = feat_res
        self.hidden_dims = tuple(int(d) for d in hidden_dims)
        self.fourier_octaves = fourier_octaves
        self.view_warp = view_warp
        # 4 通道潜特征纹理（体积主导项）
        self.feature = nn.Parameter(torch.randn(4, feat_res, feat_res) * 0.1)
        # 可选视角 warp（默认关，基线逐字节不变）：采样坐标 uv' = uv + angle @ W。
        # 把"随视角平移"挪到采样处，latent 存卡对齐结构、MLP 只解残余角度变化。
        # W 初始 0 ⇒ 开启瞬间也等价基线；2×2=4 参数，延迟可忽略。8 入参契约不变。
        if view_warp:
            self.warp = nn.Parameter(torch.zeros(2, 2))

        uv_dim = 2 + 4 * fourier_octaves   # 原始 uv + 每八度 4 维 sin/cos
        self.in_dim = 4 + uv_dim + 2       # 4 特征 + uv(编码后) + 2 视角
        dims = [self.in_dim, *self.hidden_dims, 4]
        layers: list[nn.Module] = []
        for i in range(len(dims) - 1):
            layers.append(nn.Conv2d(dims[i], dims[i + 1], kernel_size=1))
            layers.append(nn.SiLU() if i < len(dims) - 2 else nn.Sigmoid())
        self.net = nn.Sequential(*layers)

    # ------------------------------------------------------------------
    def _sample_feature(self, uv: torch.Tensor) -> torch.Tensor:
        """在特征纹理上对 uv 点做双线性采样。

        uv: (N, 2) ∈ [0,1]² → (N, 4) 特征。
        """
        # grid_sample 网格坐标 (x, y) ∈ [-1, 1]，align_corners=True 时 -1↔u=0, +1↔u=1
        grid = (uv * 2.0 - 1.0).reshape(1, -1, 1, 2)  # (1, N, 1, 2)
        feat = self.feature.unsqueeze(0)              # (1, 4, H, W)
        out = F.grid_sample(feat, grid, mode="bilinear",
                            padding_mode="border", align_corners=True)  # (1, 4, N, 1)
        return out[0, :, :, 0].t()                    # (N, 4)

    def _warp_uv(self, uv: torch.Tensor, angle: torch.Tensor) -> torch.Tensor:
        """视角 warp 后的采样坐标 uv' = uv + angle @ W；view_warp=False 时恒等。

        uv: (N,2)、angle: (N,2) 归一化视角。只改"读哪个 texel"，不改 MLP 的 uv/angle 入参。
        """
        if not self.view_warp:
            return uv
        return uv + angle @ self.warp

    def _encode_uv(self, uv: torch.Tensor) -> torch.Tensor:
        """uv 位置编码：原始 uv + 可选傅里叶八度（sin/cos）。

        fourier_octaves=0 时返回原始 uv（等价于冻结的 8 入参架构）。
        """
        if self.fourier_octaves <= 0:
            return uv
        parts = [uv]
        for k in range(self.fourier_octaves):
            freq = (2.0 ** k) * math.pi
            parts.append(torch.sin(freq * uv))
            parts.append(torch.cos(freq * uv))
        return torch.cat(parts, dim=-1)

    # ------------------------------------------------------------------
    def forward_map(self, x: torch.Tensor) -> torch.Tensor:
        """整帧前向：(B, in_dim, H, W) → (B, 4, H, W) RGBA ∈ [0,1]。"""
        return self.net(x)

    def forward(self, uv: torch.Tensor, angle: torch.Tensor) -> torch.Tensor:
        """逐像素前向（训练随机像素路径），与 forward_map 数学等价。

        uv:    (N, 2) ∈ [0,1]²
        angle: (2,) 或 (N, 2)，归一化视角 [theta_n, phi_n] ∈ [-1,1]²
        返回:  (N, 4) RGBA ∈ [0,1]（sigmoid 输出）
        """
        if angle.dim() == 1:
            angle = angle.unsqueeze(0).expand(uv.shape[0], -1)
        feat = self._sample_feature(self._warp_uv(uv, angle))      # (N, 4)
        x = torch.cat([feat, self._encode_uv(uv), angle], dim=-1)  # (N, in_dim)
        n = x.shape[0]
        out = self.net(x.t().reshape(1, self.in_dim, n, 1))        # (1, 4, N, 1)
        return out[0, :, :, 0].t()                                  # (N, 4)

    # ------------------------------------------------------------------
    @torch.no_grad()
    def render(self, theta_n: float, phi_n: float,
               res: int = 512, size: tuple[int, int] | None = None) -> torch.Tensor:
        """整帧渲染 (H, W, 4) 浮点 RGBA（整帧 conv 路径），用于评估 / 查看器 / 延迟基准。

        ``size=(W,H)`` 给定时按矩形渲染（与 GT 原生宽高比一致）；否则 res×res 方形。
        uv 朝向 v=1 在顶（与 pixel_dataset / holo_gt 一致）。
        特征纹理经 grid_sample 上采样到目标分辨率，与逐像素路径采样方式逐点一致。
        """
        w, h = (int(size[0]), int(size[1])) if size is not None else (res, res)
        dev = self.feature.device
        uv = make_uv_grid_wh(w, h).to(dev)               # (H*W, 2)
        angle = torch.tensor([theta_n, phi_n], dtype=uv.dtype, device=dev)
        uv_w = self._warp_uv(uv, angle.expand(uv.shape[0], -1))
        grid = (uv_w * 2.0 - 1.0).reshape(1, h, w, 2)
        feat = F.grid_sample(self.feature.unsqueeze(0), grid, mode="bilinear",
                             padding_mode="border", align_corners=True)  # (1,4,h,w)
        uv_enc = (self._encode_uv(uv).reshape(h, w, -1)
                  .permute(2, 0, 1).unsqueeze(0))        # (1, uv_dim, h, w)
        angle = angle.view(1, 2, 1, 1).expand(1, 2, h, w)
        x = torch.cat([feat, uv_enc, angle], dim=1)      # (1, in_dim, h, w)
        return self.forward_map(x)[0].permute(1, 2, 0)   # (h, w, 4)

    # ------------------------------------------------------------------
    def layer_dims(self) -> list[int]:
        """各 conv 层维度，如 [8, 32, 32, 16, 4]（供 FLOPs 统计）。"""
        convs = [m for m in self.net if isinstance(m, nn.Conv2d)]
        return [c.in_channels for c in convs] + [convs[-1].out_channels]

    def n_params(self) -> int:
        return sum(p.numel() for p in self.parameters())

    def model_bytes(self) -> int:
        """state_dict 序列化体积（fp32），近似模型文件大小。"""
        return sum(p.numel() * 4 for p in self.parameters())


def make_uv_grid_wh(w: int, h: int) -> torch.Tensor:
    """生成 (h*w, 2) 的 uv 网格：u=(x+0.5)/w、v=1-(y+0.5)/h，∈[0,1]。

    行优先（像素索引 = y*w+x），顶行 v≈1（y=0 在底边）——与 holo_gt.uv_grid_wh /
    pixel_dataset.uv_grid 逐像素对齐，保证训练采样与整帧重建朝向一致。
    """
    xs = (torch.arange(w, dtype=torch.float32) + 0.5) / w
    ys = (torch.arange(h, dtype=torch.float32) + 0.5) / h
    vv, uu = torch.meshgrid(1.0 - ys, xs, indexing="ij")
    return torch.stack([uu.reshape(-1), vv.reshape(-1)], dim=-1)


def make_uv_grid(res: int) -> torch.Tensor:
    """方形 (res*res, 2) uv 网格（兼容旧调用）；等价 ``make_uv_grid_wh(res,res)``。"""
    return make_uv_grid_wh(res, res)
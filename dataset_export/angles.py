"""视角采样与 GT npz 存取。

视角域（D4 定稿，与 HoloForge 参考姿态集一致）：**yaw ±45°、pitch ±30°**。
管线角度元组沿用 ``(th, ph) = (pitch, yaw)`` 顺序（与 synthetic_gt 相机 R_x(θ)·R_y(φ)
一致）；本模块按轴分别采样 / 归一化：第 0 列 pitch÷30、第 1 列 yaw÷45 → [-1,1]。

本模块只负责「角度 / 文件」层面的数据工程，不涉及 torch 逐像素采样
（后者见 training/pixel_dataset.py）。
"""

from __future__ import annotations

import numpy as np

from .holo_gt import PITCH_MAX_DEG, YAW_MAX_DEG

# 按轴视角域（度）。元组顺序 (pitch, yaw)。
PITCH_RANGE = PITCH_MAX_DEG   # ±30°
YAW_RANGE = YAW_MAX_DEG       # ±45°
_AXIS_RANGE = np.array([PITCH_RANGE, YAW_RANGE], dtype=np.float32)

# 兼容旧引用（synthetic/skill 的单一范围）：取 yaw 域 ±45°。
ANGLE_RANGE = YAW_RANGE


def angles_to_norm(angles_deg: np.ndarray) -> np.ndarray:
    """角度（度，(pitch,yaw)）→ 按轴归一化 [-1,1]（pitch÷30、yaw÷45）。"""
    return np.asarray(angles_deg, dtype=np.float32) / _AXIS_RANGE


def sample_train_angles(n: int, seed: int = 0) -> np.ndarray:
    """训练视角：均匀随机采样 (pitch∈±30°, yaw∈±45°)。返回 (n, 2) 度。"""
    rng = np.random.default_rng(seed)
    return ((rng.random((n, 2)) * 2.0 - 1.0) * _AXIS_RANGE).astype(np.float32)


def sample_val_angles(k: int = 5) -> np.ndarray:
    """验证视角：规则网格 k×k（pitch±30 × yaw±45，检验插值泛化）。返回 (k*k, 2) 度。"""
    pit = np.linspace(-PITCH_RANGE, PITCH_RANGE, k)
    yaw = np.linspace(-YAW_RANGE, YAW_RANGE, k)
    th, ph = np.meshgrid(pit, yaw)
    return np.stack([th.ravel(), ph.ravel()], axis=-1).astype(np.float32)


def sample_val_offgrid(k: int = 6) -> np.ndarray:
    """纯网格外验证视角：每轴 k 个对称的 **1° 网格单元中心**（≡0.5 mod 1）。

    ``sample_grid_angles(1.0)`` 的训练集是 (pitch,yaw) **双整数**网格，所以
    ``sample_val_angles`` 那种 linspace 网格会有大量帧**逐帧落在训练集里**
    （k=5 时 25 帧中有 15 帧如此）——验证指标被泄漏抬高，"最近网格帧"更是自己比自己
    得到 inf dB。本函数把两个轴都放到单元中心，既保证与训练集**零交集**，又让每个
    验证点距最近训练样本恰好 (0.5°, 0.5°)，是**插值最难**的位置。

    每轴取 ±(0.5 + j·step)，j=0..k/2-1；step 取整数度以保证全部半整数，
    并取满足 max ≤ RANGE-0.5 的最大值（pitch→14、yaw→22）。k 必须为偶数。
    返回 (k*k, 2) 度，元组 (pitch, yaw)，行优先。
    """
    if k < 2 or k % 2:
        raise ValueError(f"k 必须为 >=2 的偶数，得到 {k}")

    def axis(rng: float) -> np.ndarray:
        half = k // 2
        step = int(np.floor((rng - 1.0) / (half - 1)))
        pos = 0.5 + np.arange(half, dtype=np.float64) * step
        return np.concatenate([-pos[::-1], pos])

    pit, yaw = axis(PITCH_RANGE), axis(YAW_RANGE)
    pp, yy = np.meshgrid(pit, yaw, indexing="ij")
    return np.stack([pp.ravel(), yy.ravel()], axis=-1).astype(np.float32)


def sample_grid_angles(step: float = 1.0) -> np.ndarray:
    """密集规则网格：以 ``step`` 度为步长铺满 pitch±30 × yaw±45 整个视角域。

    返回 (N,2) 度，元组 (pitch,yaw)；行优先（外层 pitch、内层 yaw），便于按行=_pitch、
    列=yaw 拼网格图。step=1.0 → yaw 91（-45..45）× pitch 61（-30..30）= **5551 帧**，
    每个整数角度都有训练样本（替代稀疏随机采样）。
    """
    yaw = np.arange(-YAW_RANGE, YAW_RANGE + 1e-6, step)
    pit = np.arange(-PITCH_RANGE, PITCH_RANGE + 1e-6, step)
    pp, yy = np.meshgrid(pit, yaw, indexing="ij")  # pp[i,j]=pit[i], yy[i,j]=yaw[j]
    return np.stack([pp.ravel(), yy.ravel()], axis=-1).astype(np.float32)


def save_dataset(path, angles_deg: np.ndarray, images: np.ndarray) -> None:
    """保存 .npz：angles (N,2) float32 度 + images (N,res,res,4) uint8。"""
    np.savez_compressed(
        str(path),
        angles=angles_deg.astype(np.float32),
        images=images.astype(np.uint8),
    )

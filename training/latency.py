"""推理延迟与算力度量（需求说明书 §4 / §6 风险）。

PC 穿刺阶段在 CPU 上量真实墙钟 + 解析 FLOPs：
  - flops_per_pixel：单像素 MLP（1×1 conv 等价形式）的乘加数（忽略采样与激活）
  - cpu_ms_per_512：CPU 上整帧 512×512 前向的真实耗时（多次取中位数），
    走 model.render 整帧 conv 路径（含特征纹理上采样，即实际部署的推理形态）
  - est_mobile_ms：按移动端 GPU 吞吐（默认 ~400 GFLOPs）折算的帧耗时，
    用于回答「逐像素 MLP 能否在目标帧率下不掉电」。
"""

from __future__ import annotations

import time

import torch

from .model import DEFAULT_HIDDEN_DIMS, NeuralCard


def flops_per_pixel(hidden_dims: tuple[int, ...] = DEFAULT_HIDDEN_DIMS,
                    in_dim: int = 8, out_dim: int = 4) -> int:
    """单像素 MLP 乘加数（MACs×2）：in_dim→h1→h2→…→out_dim。"""
    dims = [in_dim, *hidden_dims, out_dim]
    macs = sum(dims[i] * dims[i + 1] for i in range(len(dims) - 1))
    return 2 * macs  # 乘 + 加各算一次


def measure_cpu_frame_ms(model: NeuralCard, res: int = 512,
                         device: torch.device = None, warmup: int = 3,
                         repeat: int = 5) -> float:
    """CPU 上整帧 (res×res) 前向耗时（ms），取 repeat 次中位数。

    走 model.render 整帧 conv 路径（特征上采样 + conv 堆栈），与部署形态一致。
    """
    device = device or torch.device("cpu")
    model.eval().to(device)

    with torch.no_grad():
        for _ in range(warmup):
            model.render(0.0, 0.0, res=res)
        times = []
        for _ in range(repeat):
            t0 = time.perf_counter()
            model.render(0.0, 0.0, res=res)
            times.append((time.perf_counter() - t0) * 1000.0)
    times.sort()
    return times[len(times) // 2]


def estimate_mobile_frame_ms(hidden_dims: tuple[int, ...] = DEFAULT_HIDDEN_DIMS,
                             res: int = 512, gflops: float = 400.0,
                             in_dim: int = 8) -> float:
    """按移动端 GPU 吞吐折算整帧耗时（ms）。"""
    total_flops = flops_per_pixel(hidden_dims, in_dim) * res * res
    return total_flops / (gflops * 1e9) * 1e3


def measure(model: NeuralCard, res: int = 512, device: torch.device = None) -> dict:
    """汇总延迟与算力指标。"""
    dims = model.layer_dims()          # 如 [8, 32, 32, 16, 4]
    in_dim, hidden_dims = dims[0], tuple(dims[1:-1])
    cpu_ms = measure_cpu_frame_ms(model, res, device)
    return {
        "flops_per_pixel": flops_per_pixel(hidden_dims, in_dim, dims[-1]),
        "cpu_ms_per_512": cpu_ms,
        "est_mobile_ms_400gflops": estimate_mobile_frame_ms(hidden_dims, res, in_dim=in_dim),
        "fps_cpu": 1000.0 / max(cpu_ms, 1e-9),
    }
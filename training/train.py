"""训练入口：联合优化特征纹理 + MLP，周期评估 PSNR / SSIM。

资源约定：默认从 assets/<card>/dataset 读取训练集、向 assets/<card>/outputs/<tag>
写产物；也可用 --train-npz / --val-npz / --out 显式覆盖。

用法（也可被 sweep 以函数形式调用）：
  python -m training.train --card MegaDiancie --feat-res 64 --hidden-dims 32,32,16 \
      --steps 2000 --tag demo
"""

from __future__ import annotations

import argparse
import json
import os
import time

import numpy as np
import torch
import torch.nn.functional as F

from dataset_export.layout import CardLayout

from .metrics import psnr, ssim
from .model import DEFAULT_HIDDEN_DIMS, NeuralCard
from .pixel_dataset import PixelDataset, load_dataset


def render_frame(model: NeuralCard, theta_n: float, phi_n: float,
                 h: int, w: int, device: torch.device) -> np.ndarray:
    """渲染整帧为 numpy float (h, w, 4)；走整帧 conv 路径（model.render）。

    uv 朝向 v=1 在顶（与 GT 一致）；张量建在模型所在设备上，device 参数保留兼容。
    """
    model.eval()
    return model.render(theta_n, phi_n, size=(w, h)).cpu().numpy()


def evaluate(model: NeuralCard, ds: PixelDataset, device: torch.device,
             max_frames: int | None = None) -> dict:
    """在验证集整帧渲染并计算 PSNR / SSIM（RGB 通道）。"""
    model.eval()
    images = (ds.images_flat.reshape(ds.n_frames, ds.h, ds.w, 4)
              .cpu().numpy())  # uint8（原生存储），逐帧惰性转 float
    n = ds.n_frames if max_frames is None else min(ds.n_frames, max_frames)
    ps, ss = [], []
    with torch.no_grad():
        for i in range(n):
            th_n, ph_n = ds.angles_norm[i].tolist()
            pred = render_frame(model, th_n, ph_n, ds.h, ds.w, device)
            gt = images[i].astype(np.float32) / 255.0
            ps.append(psnr(gt, pred))
            ss.append(ssim(gt, pred))
    return {
        "psnr_mean": float(np.mean(ps)),
        "ssim_mean": float(np.mean(ss)),
        "psnr_list": [float(p) for p in ps],
        "ssim_list": [float(s) for s in ss],
    }


def run_training(train_ds: PixelDataset, val_ds: PixelDataset,
                 feat_res: int, hidden_dims: tuple[int, ...] = DEFAULT_HIDDEN_DIMS,
                 fourier_octaves: int = 0, steps: int = 2000, lr: float = 1e-3,
                 batch: int = 8192, eval_every: int = 500, seed: int = 0,
                 device: torch.device = None, quiet: bool = False,
                 out_dir: str | None = None, view_warp: bool = False) -> dict:
    """训练并返回最终指标。

    ``out_dir`` 给定时每次评估都落盘 model.pt + metrics.json（长 run 中断保命，
    也便于外部查看进度）；为 None 时只由调用方在结束后保存。
    """
    device = device or torch.device("cpu")
    torch.manual_seed(seed)
    model = NeuralCard(feat_res=feat_res, hidden_dims=hidden_dims,
                       fourier_octaves=fourier_octaves,
                       view_warp=view_warp).to(device)
    opt = torch.optim.Adam(model.parameters(), lr=lr)
    rng = torch.Generator(device=device).manual_seed(seed)

    loss_hist: list[float] = []
    evals: list[dict] = []
    t0 = time.time()

    for step in range(1, steps + 1):
        model.train()
        uv, angle, gt = train_ds.sample_batch(batch, rng)
        pred = model(uv, angle)
        loss = F.mse_loss(pred, gt)
        opt.zero_grad()
        loss.backward()
        opt.step()
        loss_hist.append(loss.item())

        if step % eval_every == 0 or step == steps:
            m = evaluate(model, val_ds, device)
            m["step"] = step
            m["train_loss"] = float(np.mean(loss_hist[-eval_every:]))
            evals.append(m)
            if out_dir:
                os.makedirs(out_dir, exist_ok=True)
                torch.save(model.state_dict(), os.path.join(out_dir, "model.pt"))
                with open(os.path.join(out_dir, "metrics.json"), "w", encoding="utf-8") as f:
                    json.dump({"step": step, "feat_res": feat_res,
                               "hidden_dims": list(model.hidden_dims),
                               "view_warp": view_warp,
                               "n_params": model.n_params(),
                               "model_bytes": model.model_bytes(),
                               "elapsed_s": time.time() - t0, "evals": evals},
                              f, indent=2, ensure_ascii=False)
            if not quiet:
                print(f"[step {step:6d}] loss={m['train_loss']:.4f} "
                      f"val PSNR={m['psnr_mean']:.2f}dB SSIM={m['ssim_mean']:.4f} "
                      f"({time.time()-t0:.1f}s)", flush=True)

    final = evals[-1]
    return {
        "model": model,
        "feat_res": feat_res,
        "hidden_dims": list(model.hidden_dims),
        "view_warp": view_warp,
        "n_params": model.n_params(),
        "model_bytes": model.model_bytes(),
        "final_psnr": final["psnr_mean"],
        "final_ssim": final["ssim_mean"],
        "final_loss": final["train_loss"],
        "loss_hist": loss_hist,
        "evals": evals,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--card", default="MegaDiancie", help="卡片名（assets/<card>/）")
    ap.add_argument("--root", default="assets", help="资产根目录")
    ap.add_argument("--tag", default="model",
                    help="产物子目录名（assets/<card>/outputs/<tag>）")
    ap.add_argument("--train-npz", default=None, help="覆盖默认训练集路径")
    ap.add_argument("--val-npz", default=None, help="覆盖默认验证集路径")
    ap.add_argument("--out", default=None, help="覆盖默认产物目录")
    ap.add_argument("--feat-res", type=int, default=64)
    ap.add_argument("--hidden-dims", default="32,32,16",
                    help="隐藏层宽度（逗号分隔）；默认 32,32,16 = 用户定稿架构")
    ap.add_argument("--fourier-octaves", type=int, default=0,
                    help="uv 傅里叶位置编码八度数（0=冻结 8 入参）")
    ap.add_argument("--view-warp", action="store_true",
                    help="开启旋钮③：采样坐标 uv'=uv+angle@W（W 零初始化，+4 参数）")
    ap.add_argument("--steps", type=int, default=2000)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--batch", type=int, default=8192)
    ap.add_argument("--eval-every", type=int, default=500)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    layout = CardLayout(args.card, args.root)
    train_npz = args.train_npz or layout.train_npz
    # 默认优先纯网格外验证集：val.npz 的 linspace 网格与 1° 训练网格有 15/25 帧重合，
    # 会静默抬高验证指标（见 angles.sample_val_offgrid）。显式 --val-npz 可覆盖。
    val_npz = args.val_npz or (layout.val_offgrid_npz
                               if layout.val_offgrid_npz.exists() else layout.val_npz)
    out_dir = args.out or str(layout.model_dir(args.tag))

    device = torch.device("cpu")
    print(f"训练集 {train_npz}\n验证集 {val_npz}", flush=True)
    train_ds = load_dataset(train_npz, device)
    val_ds = load_dataset(val_npz, device)

    hidden_dims = tuple(int(s) for s in args.hidden_dims.split(","))
    result = run_training(
        train_ds, val_ds,
        feat_res=args.feat_res, hidden_dims=hidden_dims,
        fourier_octaves=args.fourier_octaves,
        steps=args.steps, lr=args.lr, batch=args.batch,
        eval_every=args.eval_every, seed=args.seed, device=device,
        out_dir=out_dir, view_warp=args.view_warp,
    )

    print(f"\n=== 结果 ===")
    print(f"模型参数: {result['n_params']}  体积: {result['model_bytes']/1024:.1f} KB")
    print(f"val PSNR: {result['final_psnr']:.2f} dB   SSIM: {result['final_ssim']:.4f}")

    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
        torch.save(result["model"].state_dict(), os.path.join(out_dir, "model.pt"))
        with open(os.path.join(out_dir, "metrics.json"), "w", encoding="utf-8") as f:
            json.dump({
                "card": args.card,
                "feat_res": result["feat_res"],
                "hidden_dims": result["hidden_dims"],
                "fourier_octaves": args.fourier_octaves,
                "view_warp": args.view_warp,
                "n_params": result["n_params"],
                "model_bytes": result["model_bytes"],
                "final_psnr": result["final_psnr"],
                "final_ssim": result["final_ssim"],
                "final_loss": result["final_loss"],
            }, f, indent=2)
        print(f"已保存模型与指标到 {out_dir}")


if __name__ == "__main__":
    main()
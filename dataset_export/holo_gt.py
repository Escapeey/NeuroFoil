"""HoloForge 权威 GT 渲染器：compiled/front.glsl 的逐像素 NumPy 移植（v0.0.4）。

替代旧的 ``layer_render`` 猜测模型（透视相机 + 解析 foil/sparkle 近似）。本模块直接
移植 HoloForge 交付的权威着色器 ``assets/<card>/viewer/shader/compiled/front.glsl``
（语义导读见同目录 ``SEMANTICS.md``），产出与 viewer 陀螺仪正面朝向采集同构的 GT：

  * **卡片永远正面朝向**：几何不旋转，视角只驱动 ``uView`` → 视差 + 箔面场 + 扫光 + 闪星。
  * **uView 权威闭式（陀螺仪路径）**：``normalize(-sin(yaw), sin(pitch), cos(yaw)*cos(pitch))``
    （SEMANTICS §4；**不**用滑杆相机反推闭式，两者在组合角下不等价）。
  * **文字层可选**：模型无 text/frame 时绑全透明哑贴图 → 合成恒等（SEMANTICS §12）。
  * **颜色管线**（SEMANTICS §5）：图层 NoColorSpace（原始 sRGB 数）→ shader 内 mix/加法 →
    ``pow(max(col,0), 2.2)``（近似 sRGB→linear）→ OutputPass 精确 linear→sRGB 编码。
    bloom-off 为 GT（bloom 是屏幕空间后处理，不在 GLSL 内）。

GT 图像 = 卡面正面 UV 域 ``[0,1]²`` 的全幅渲染（``vUv.y=0`` 为卡面**底边**、y=1 顶边，
由箔面环带方位实测定标；纹理 flipY=false，采样行序内部补偿），即网络 ``(u,v)`` 输入域
对应的逐像素外观；金边/倒角/圆角属卡面之外的几何，不在 front.glsl 内。

参数从 ``effect.json`` 读取（field/ramp/glints/opacity/intensity），与 ``compile.js`` 烘焙一致；
动态 uniform（uScale/uDepth/uBgDepth/uSafeScale/uSafeOffset）从 ``model.json`` 读取。
当前支持 ``voronoi-laser`` 的形状（field.type=voronoi、smooth=0、blend=overlay、
glints=sweep+sparkle）；其余形状显式报错，避免静默错配。

验证：``validate_holo_gt.py`` 把本渲染器映射到 718×611 画布卡面区域，与
``reference/bloom-off/`` 逐像素比对（卡面内部）。SwiftShader 浮点/滤波差异允许极小误差。
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image

# ---------------------------------------------------------------------------
# 视角域（D4：yaw ±45°、pitch ±30°；与 reference 姿态集一致）
# ---------------------------------------------------------------------------
YAW_MAX_DEG = 45.0
PITCH_MAX_DEG = 30.0

# 采集常量（poses.json / SEMANTICS §1）：uTime=0（reduced-motion）、FOIL=intensity.default
CAPTURE_TIME = 0.0


def gyro_uview(yaw_deg: float, pitch_deg: float) -> np.ndarray:
    """陀螺仪权威闭式 uView（SEMANTICS §4），返回单位 vec3 (x,y,z)。"""
    y = np.deg2rad(yaw_deg)
    p = np.deg2rad(pitch_deg)
    v = np.array([-np.sin(y), np.sin(p), np.cos(y) * np.cos(p)], dtype=np.float64)
    return (v / np.linalg.norm(v)).astype(np.float32)


# ---------------------------------------------------------------------------
# GLSL 基础函数（向量化）
# ---------------------------------------------------------------------------
def _hash(p: np.ndarray) -> np.ndarray:
    """fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453)。

    用 float32 模拟 GPU highp float：sin 误差经 ×43758 放大，fp32 与 fp64 的晶格不同，
    float32 更接近 SwiftShader/真 GPU（SEMANTICS 复现说明）。p 形状 (...,2)。
    """
    p = np.asarray(p, dtype=np.float32)
    d = p[..., 0] * np.float32(127.1) + p[..., 1] * np.float32(311.7)
    s = np.sin(d) * np.float32(43758.5453)
    return s - np.floor(s)


def _smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _fract(x: np.ndarray) -> np.ndarray:
    return x - np.floor(x)


def _hex_rgb(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255.0


# ---------------------------------------------------------------------------
# 资产加载
# ---------------------------------------------------------------------------
def _load_layer(path: Path) -> np.ndarray:
    """加载图层 PNG → (H,W,4) float32 ∈ [0,1]。RGB 图层 alpha 补 1（NoColorSpace 原始数）。"""
    img = Image.open(path)
    arr = np.asarray(img.convert("RGBA")).astype(np.float32) / 255.0
    return arr


def _dummy_clear() -> np.ndarray:
    """全透明 1×1 哑贴图（viewer 对缺失 text/frame 的回退，SEMANTICS §12）。"""
    return np.zeros((1, 1, 4), dtype=np.float32)


def _build_mips(tex: np.ndarray) -> list[np.ndarray]:
    """预建 mipmap 金字塔（逐层 2×2 盒式降采样，奇数边复制补齐），level 0 = 原图。

    GPU 缩小采样（卡面 ~340×509 采 1248×1744 纹理）走 mipmap+各向异性；基级双线性会在
    主体细黑描边处混叠出暗点。盒式降采样近似 GPU mip 生成（低通），消除该混叠。
    """
    mips = [tex]
    cur = tex
    while cur.shape[0] > 1 or cur.shape[1] > 1:
        H, W, C = cur.shape
        Hp, Wp = H + (H % 2), W + (W % 2)
        if Hp != H or Wp != W:
            pad = np.pad(cur, ((0, Hp - H), (0, Wp - W), (0, 0)), mode="edge")
        else:
            pad = cur
        cur = pad.reshape(Hp // 2, 2, Wp // 2, 2, C).mean(axis=(1, 3)).astype(np.float32)
        mips.append(cur)
    return mips


def _uv_step(uv: np.ndarray) -> tuple[float, float]:
    """规则 UV 网格的每像素步长 (du/px, dv/px)。非网格/单像素回退 0（→ lod 0 基级）。"""
    if uv.ndim >= 3 and uv.shape[0] > 1 and uv.shape[1] > 1:
        du = float(np.median(np.abs(np.diff(uv[..., 0], axis=1))))
        dv = float(np.median(np.abs(np.diff(uv[..., 1], axis=0))))
        return du, dv
    return 0.0, 0.0


def _lod(du: float, dv: float, scale: float, tex_shape: tuple) -> float:
    """纹理足迹（texels/px）→ mip lod = log2(max 足迹)，clamp >= 0。"""
    H, W = tex_shape[:2]
    fx = du * scale * W
    fy = dv * scale * H
    foot = max(fx, fy, 1e-6)
    return max(0.0, float(np.log2(foot)))


class HoloGT:
    """单卡 GT 渲染器：加载 HoloForge 资产，逐像素移植 front.glsl。

    用法::

        gt = HoloGT("MegaDiancie")                 # 默认 root=assets
        rgba = gt.render(yaw_deg=45, pitch_deg=30, res=512)   # (512,512,4) uint8
    """

    def __init__(self, card: str = "MegaDiancie", root: str | Path = "assets"):
        self.card = card
        self.root = Path(root) / card
        self.viewer = self.root / "viewer"
        self.model_json = json.loads(
            (self.viewer / "model" / "model.json").read_text(encoding="utf-8"))
        # 权威参数 = 出厂包经逐卡预设深合并后的 merged（HoloForge v0.5.0+）。
        # 读出厂包会静默拿到错误的 ramp/phase（预设只改这两处，field/glints/opacity 全继承），
        # 且不会报错 —— 故优先 merged，无预设的卡（如 MegaDiancie）回退出厂包。
        eff_dir = self.viewer / "effect"
        merged = eff_dir / "voronoi-laser.merged.json"
        self.effect_path = merged if merged.exists() else eff_dir / "voronoi-laser.json"
        self.effect_json = json.loads(self.effect_path.read_text(encoding="utf-8"))
        self._parse_effect()
        self._parse_model()
        self._load_textures()

    # --- effect.json → 烘焙常量（与 compile.js 一致）---
    def _parse_effect(self) -> None:
        e = self.effect_json
        foil = e["foil"]
        f = foil["field"]
        if f.get("type") != "voronoi" or float(f.get("smooth", 0)) != 0.0:
            raise ValueError("holo_gt 仅支持 voronoi/smooth=0 场（当前 voronoi-laser）")
        if foil.get("blend") != "overlay":
            raise ValueError("holo_gt 仅支持 overlay 混色")
        self.frequency = float(f["frequency"])
        self.randomness = float(f["randomness"])
        self.view_shift = float(f["viewShift"])
        self.knee = float(f["knee"])
        self.add_x = float(f.get("addX", 0.0))
        # ramp stops → (positions, colors)
        stops = foil["ramp"]
        self.ramp_pos = np.array([s[0] for s in stops], dtype=np.float32)
        self.ramp_col = np.array([_hex_rgb(s[1]) for s in stops], dtype=np.float32)
        ph = foil["phase"]
        self.phase_stretch = float(ph["stretch"])
        self.phase_noise_scale = float(ph["noiseScale"])
        self.phase_noise_amount = float(ph["noiseAmount"])
        self.phase_offset = float(ph["offset"])
        op = foil["opacity"]
        self.op_subject = float(op["subject"])
        self.op_background = float(op["background"])
        self.op_frame = float(op["frame"])
        self.foil_default = float(e["intensity"]["default"])
        # glints：sweep + sparkle
        self.sweep = None
        self.sparkle = None
        for g in e.get("glints", []):
            if g["type"] == "sweep":
                self.sweep = dict(dir=np.array(g["dir"], dtype=np.float32),
                                  view_shift=np.array(g["viewShift"], dtype=np.float32),
                                  sharpness=float(g["sharpness"]), gain=float(g["gain"]))
            elif g["type"] == "sparkle":
                self.sparkle = dict(color=_hex_rgb(g["color"]), density=float(g["density"]),
                                    threshold=float(g["threshold"]), gain=float(g["gain"]),
                                    mask_subject=float(g["maskSubject"]))
        self.text_mode = e.get("text", {}).get("mode", "foil")
        self.text_foil = float(e.get("text", {}).get("foil", 0.5))

    # --- model.json → 动态 uniform ---
    def _parse_model(self) -> None:
        m = self.model_json
        px = m["parallax"]
        self.u_scale = float(px["subjectScale"])
        self.u_depth = float(px["subjectDepth"])
        self.u_bg_depth = float(px["backgroundDepth"])
        sa = m["safeArea"]
        self.u_safe_scale = float(sa["scale"])
        self.u_safe_offset = np.array(sa["offset"], dtype=np.float32)
        self.geometry = m["geometry"]
        self.layer_size = tuple(m.get("size", [1248, 1744]))

    def _load_textures(self) -> None:
        layers = self.model_json.get("layers", {})
        src = self.root / "source"
        # front.glsl 采样 tSubject/tBackground/tFrame/tText；tLine 闲置（voronoi-laser 无 lineGlow）
        self.t_subject = _load_layer(src / "subject.png") if "subject" in layers else _dummy_clear()
        self.t_background = _load_layer(src / "background.png") if "background" in layers else _dummy_clear()
        # frame / text 可选：缺失 → 全透明（合成恒等）
        self.t_frame = _load_layer(src / "frame.png") if (src / "frame.png").exists() else _dummy_clear()
        self.t_text = _load_layer(src / "text.png") if "text" in layers and (src / "text.png").exists() else _dummy_clear()
        # GPU 缩小采样用 mipmap（卡面 340×509 采样 1248×1744 → ~3.6× 缩小）；
        # 基级双线性会在主体细黑描边/蝴蝶结处混叠 → 预建 mip 金字塔做三线性（见 _sample_lod）。
        self.m_subject = _build_mips(self.t_subject)
        self.m_background = _build_mips(self.t_background)
        self.m_frame = _build_mips(self.t_frame)
        self.m_text = _build_mips(self.t_text)

    # ------------------------------------------------------------------
    # 纹理采样（双线性，clamp-to-edge；flipY=false → row=(1-v)*(H-1)，vUv.y=0 → 图像底行）
    # ------------------------------------------------------------------
    @staticmethod
    def _sample(tex: np.ndarray, uv: np.ndarray) -> np.ndarray:
        # 纹理 flipY=false（原始 GL 行序）：vUv.y=0 → 图像底行，故 row=(1-v)*(H-1)。
        H, W = tex.shape[:2]
        u = np.clip(uv[..., 0], 0.0, 1.0) * (W - 1)
        v = (1.0 - np.clip(uv[..., 1], 0.0, 1.0)) * (H - 1)
        x0 = np.floor(u).astype(np.int32)
        y0 = np.floor(v).astype(np.int32)
        x1 = np.minimum(x0 + 1, W - 1)
        y1 = np.minimum(y0 + 1, H - 1)
        wx = (u - x0)[..., None]
        wy = (v - y0)[..., None]
        top = tex[y0, x0] * (1 - wx) + tex[y0, x1] * wx
        bot = tex[y1, x0] * (1 - wx) + tex[y1, x1] * wx
        return top * (1 - wy) + bot * wy

    @staticmethod
    def _sample_lod(mips: list[np.ndarray], uv: np.ndarray, lod: float) -> np.ndarray:
        """mipmap 三线性采样（GPU 缩小滤波近似）。lod=log2(每像素纹理足迹)，clamp 到金字塔。

        层内双线性沿用 ``_sample`` 的 row=(1-v)*(H-1) 约定（flipY=false）；层间按 lod 小数
        线性混合。lod<=0 → 基级双线性（放大，与 GPU mag=Linear 一致）。
        """
        last = len(mips) - 1
        lod = float(np.clip(lod, 0.0, last))
        l0 = int(np.floor(lod))
        l1 = min(l0 + 1, last)
        frac = lod - l0
        a = HoloGT._sample(mips[l0], uv)
        if l1 == l0 or frac == 0.0:
            return a
        b = HoloGT._sample(mips[l1], uv)
        return a * (1.0 - frac) + b * frac

    # ------------------------------------------------------------------
    # 箔面场 field / ramp / foilAt（front.glsl:10-12）
    # ------------------------------------------------------------------
    def _field(self, p: np.ndarray, uview: np.ndarray) -> np.ndarray:
        a = p + uview[:2] * self.view_shift
        if self.add_x:
            a = a + np.array([self.add_x, 0.0], dtype=np.float32)
        q = a * self.frequency
        id_ = np.floor(q)
        fr = _fract(q)
        d = np.full(p.shape[:-1], 9.0, dtype=np.float32)
        for gy in (-1, 0, 1):
            for gx in (-1, 0, 1):
                g = np.array([gx, gy], dtype=np.float32)
                cell = id_ + g
                h1 = _hash(cell)
                h2 = _hash(cell + 43.3)
                o = 0.5 * (1 - self.randomness) + np.stack([h1, h2], axis=-1) * self.randomness
                nd = np.sqrt(np.sum((g + o - fr) ** 2, axis=-1))
                d = np.minimum(d, nd)
        return _smoothstep(0.0, self.knee, np.clip(d / 0.7071, 0.0, 1.0))

    def _ramp(self, t: np.ndarray) -> np.ndarray:
        t = _fract(t)
        pos = self.ramp_pos
        col = self.ramp_col
        out = np.broadcast_to(col[-1], t.shape + (3,)).copy()
        # 逐段线性插值（stop i → i+1）
        for i in range(len(pos) - 1):
            lo, hi = pos[i], pos[i + 1]
            mask = (t >= lo) & (t < hi)
            if not np.any(mask):
                continue
            w = ((t[mask] - lo) / (hi - lo))[..., None]
            out[mask] = col[i] * (1 - w) + col[i + 1] * w
        return out

    def _foil_at(self, uv: np.ndarray, uview: np.ndarray) -> np.ndarray:
        fld = self._field(uv, uview)
        # 与 front.glsl:12 的加法顺序逐字一致：
        #   ramp(field(uv)*stretch + noise(uv*noiseScale)*noiseAmount + offset)
        t = fld * self.phase_stretch
        if self.phase_noise_amount:
            t = t + _noise(uv * self.phase_noise_scale) * self.phase_noise_amount
        t = t + self.phase_offset
        return self._ramp(t)

    # ------------------------------------------------------------------
    # 扫光 / 闪星（front.glsl:14, 24）
    # ------------------------------------------------------------------
    def _sweep0(self, uv: np.ndarray, uview: np.ndarray) -> np.ndarray:
        if self.sweep is None:
            return np.zeros(uv.shape[:-1], dtype=np.float32)
        s = self.sweep
        phase = (uv[..., 0] * s["dir"][0] + uv[..., 1] * s["dir"][1]
                 + uview[0] * s["view_shift"][0] + uview[1] * s["view_shift"][1])
        sn = np.sin(phase * np.float32(6.2831853))
        return np.maximum(0.0, sn) ** s["sharpness"]

    def _star1(self, p: np.ndarray, uview: np.ndarray, time: float) -> np.ndarray:
        if self.sparkle is None:
            return np.zeros(p.shape[:-1], dtype=np.float32)
        sp = self.sparkle
        q = p * sp["density"]
        id_ = np.floor(q)
        f = _fract(q)
        first = np.full(p.shape[:-1], 9.0, dtype=np.float32)
        second = np.full(p.shape[:-1], 9.0, dtype=np.float32)
        for gy in (-1, 0, 1):
            for gx in (-1, 0, 1):
                g = np.array([gx, gy], dtype=np.float32)
                cell = id_ + g
                o = np.stack([_hash(cell), _hash(cell + 43.3)], axis=-1)
                d = np.sqrt(np.sum((g + o - f) ** 2, axis=-1))
                take = d < first
                second = np.where(take, first, np.minimum(second, d))
                first = np.where(take, d, first)
        edge = 1.0 - _smoothstep(0.01, 0.035, second - first)
        sparse = (_hash(id_ + 8.8) >= sp["threshold"]).astype(np.float32)
        tw = 0.5 + 0.5 * np.sin(time * 1.8 + _hash(id_) * 30.0
                                + uview[0] * 27.0 + uview[1] * 21.0)
        twinkle = np.maximum(0.0, tw) ** 6.0
        return edge * sparse * twinkle

    # ------------------------------------------------------------------
    # front 合成（front.glsl:17-36），返回原始合成色 col（pow2.2 之前）
    # ------------------------------------------------------------------
    def front_col(self, uv: np.ndarray, uview: np.ndarray,
                  foil: float | None = None, time: float = CAPTURE_TIME) -> np.ndarray:
        """uv (...,2)（vUv，y=0 卡面底边、y=1 顶边）→ col (...,3) 原始合成色（未 pow2.2）。"""
        uv = np.asarray(uv, dtype=np.float32)
        uview = np.asarray(uview, dtype=np.float32)
        uf = self.foil_default if foil is None else float(foil)
        slope = uview[:2] / max(abs(float(uview[2])), 0.35)

        # 每像素 UV 步长 → 各层纹理足迹 → mip lod（GPU 缩小滤波）。规则网格下步长恒定。
        du, dv = _uv_step(uv)
        sub_scale = self.u_scale * self.u_safe_scale
        lod_sub = _lod(du, dv, sub_scale, self.t_subject.shape)
        lod_bg = _lod(du, dv, 1.0, self.t_background.shape)
        lod_flat = _lod(du, dv, 1.0, self.t_frame.shape)

        def parallax(p, s, d):
            return (p - 0.5) * s + 0.5 + slope * d * 0.14

        su = parallax(uv, self.u_scale, self.u_depth) * self.u_safe_scale + self.u_safe_offset
        bu = parallax(uv, 1.0, self.u_bg_depth)
        sub = self._sample_lod(self.m_subject, np.clip(su, 0.0, 1.0), lod_sub)
        inside = ((su[..., 0] >= 0) & (su[..., 0] <= 1)
                  & (su[..., 1] >= 0) & (su[..., 1] <= 1)).astype(np.float32)
        sub_a = sub[..., 3] * inside
        bg = self._sample_lod(self.m_background, np.clip(bu, 0.0, 1.0), lod_bg)[..., :3]
        foil_c = self._foil_at(uv, uview)

        def blend_op(b, f):
            return np.where(b >= 0.5, 1.0 - 2.0 * (1.0 - b) * (1.0 - f), 2.0 * b * f)

        bg = bg * (1 - uf * self.op_background) + blend_op(bg, foil_c) * (uf * self.op_background)
        subject = sub[..., :3] * (1 - uf * self.op_subject) + blend_op(sub[..., :3], foil_c) * (uf * self.op_subject)
        col = bg * (1 - sub_a[..., None]) + subject * sub_a[..., None]
        # 边框（tFrame 全透明 → 恒等）
        fr = self._sample_lod(self.m_frame, uv, lod_flat)
        fc = fr[..., :3] * (1 - uf * self.op_frame) + blend_op(fr[..., :3], foil_c) * (uf * self.op_frame)
        col = col * (1 - fr[..., 3:4]) + fc * fr[..., 3:4]
        # 扫光
        col = col + foil_c * self._sweep0(uv, uview)[..., None] * uf * (self.sweep["gain"] if self.sweep else 0.0)
        # 闪星
        if self.sparkle is not None:
            sp = self.sparkle
            col = col + sp["color"] * self._star1(bu, uview, time)[..., None] * uf * sp["gain"] * (1 - sub_a[..., None] * sp["mask_subject"])
        # 文字（tText 全透明 → 恒等；foil 模式字染箔）
        text = self._sample_lod(self.m_text, uv, _lod(du, dv, 1.0, self.t_text.shape))
        tc = text[..., :3] * (1 - np.clip(self.text_foil * uf, 0, 1)) + foil_c * np.clip(self.text_foil * uf, 0, 1)
        col = col * (1 - text[..., 3:4]) + tc * text[..., 3:4]
        return col

    def front_srgb(self, uv: np.ndarray, uview: np.ndarray,
                   foil: float | None = None, time: float = CAPTURE_TIME) -> np.ndarray:
        """col → pow2.2 → 精确 linear→sRGB 编码（OutputPass），返回 (...,3) ∈ [0,1] 屏幕色。"""
        col = self.front_col(uv, uview, foil=foil, time=time)
        lin = np.maximum(col, 0.0) ** 2.2
        return _linear_to_srgb(lin)

    # ------------------------------------------------------------------
    # 整帧渲染（卡面 UV 全幅 → W×H，原生宽高比）
    # ------------------------------------------------------------------
    def native_size(self, width: int) -> tuple[int, int]:
        """按卡面几何原生宽高比（height/width）由目标宽度推像素尺寸 (W,H)。

        卡面几何 6.3×9.45 → H/W=1.5（2:3 竖版）。width=340 → (340,510)，
        与参考卡面 ~344×515 一致，**不再把竖版卡压扁成正方形**。
        """
        g = self.geometry
        aspect = float(g["height"]) / float(g["width"])
        return int(width), int(round(width * aspect))

    def uv_grid_wh(self, w: int, h: int) -> np.ndarray:
        """W×H 像素中心 → vUv。输出图像顶行=卡面顶边 → vUv.y=1（y=0 在底边）。

        返回 (h,w,2)；u=(x+0.5)/w、v=1-(y+0.5)/h，与 ``screen_to_uv`` 同约定，渲染图正立。
        u/v 各自按 W/H 归一化 → 像素各向同性（1 世界单位在横纵向上像素数相同），无纵向压缩。
        """
        cu = (np.arange(w, dtype=np.float32) + 0.5) / w
        cv = (np.arange(h, dtype=np.float32) + 0.5) / h
        uu, vv = np.meshgrid(cu, 1.0 - cv)  # uu 沿列(x)；行 0(顶) → v=1
        return np.stack([uu, vv], axis=-1)

    def uv_grid(self, res: int) -> np.ndarray:
        """res×res 方形网格（兼容旧调用）；等价 ``uv_grid_wh(res,res)``。"""
        return self.uv_grid_wh(res, res)

    def render(self, yaw_deg: float, pitch_deg: float, res: int = 512,
               foil: float | None = None, return_float: bool = False,
               size: tuple[int, int] | None = None) -> np.ndarray:
        """渲染单帧卡面正面：(yaw,pitch) 度 → (H,W,4)。alpha 恒 1（front.glsl 输出 a=1）。

        ``size=(W,H)`` 给定时按矩形渲染（原生宽高比，见 ``native_size``）；否则 res×res 方形。
        """
        w, h = (int(size[0]), int(size[1])) if size is not None else (res, res)
        uview = gyro_uview(yaw_deg, pitch_deg)
        srgb = self.front_srgb(self.uv_grid_wh(w, h), uview, foil=foil)
        rgba = np.concatenate([srgb, np.ones(srgb.shape[:-1] + (1,), dtype=np.float32)], axis=-1)
        rgba = np.clip(rgba, 0.0, 1.0)
        if return_float:
            return rgba
        return (rgba * 255.0 + 0.5).astype(np.uint8)

    def generate_dataset(self, angles_deg: np.ndarray, res: int = 512,
                         foil: float | None = None,
                         size: tuple[int, int] | None = None) -> np.ndarray:
        """批量：angles_deg (N,2)=(yaw,pitch) 度 → (N,H,W,4) uint8。"""
        w, h = (int(size[0]), int(size[1])) if size is not None else (res, res)
        out = np.empty((len(angles_deg), h, w, 4), dtype=np.uint8)
        for i, (yaw, pitch) in enumerate(angles_deg):
            out[i] = self.render(float(yaw), float(pitch), size=(w, h), foil=foil)
        return out


def _noise(p: np.ndarray) -> np.ndarray:
    """front.glsl:7 值噪声（phase.noiseAmount>0 时才用；voronoi-laser 为 0）。"""
    i = np.floor(p)
    f = _fract(p)
    f = f * f * (3.0 - 2.0 * f)
    h00 = _hash(i)
    h10 = _hash(i + np.array([1, 0], dtype=np.float32))
    h01 = _hash(i + np.array([0, 1], dtype=np.float32))
    h11 = _hash(i + np.array([1, 1], dtype=np.float32))
    return (h00 * (1 - f[..., 0]) + h10 * f[..., 0]) * (1 - f[..., 1]) \
        + (h01 * (1 - f[..., 0]) + h11 * f[..., 0]) * f[..., 1]


def _linear_to_srgb(c: np.ndarray) -> np.ndarray:
    """three.js OutputPass 精确 linear→sRGB（LinearTosRGB），输入线性 ∈ [0,∞)。"""
    c = np.maximum(c, 0.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1.0 / 2.4) - 0.055)


# ---------------------------------------------------------------------------
# 画布几何映射（验证用）：卡面 UV ↔ 718×611 屏幕像素
# ---------------------------------------------------------------------------
# ortho halfH=5.67、pos=(0,0,20)、画布 718×611、pixelRatio=1（poses.json / SEMANTICS §13）。
CANVAS_W, CANVAS_H = 718, 611
ORTHO_HALF_H = 5.67
PX_PER_UNIT = CANVAS_H / (2.0 * ORTHO_HALF_H)   # 各向同性 ≈ 53.880 px/世界单位
CENTER_X, CENTER_Y = CANVAS_W / 2.0, CANVAS_H / 2.0


def screen_to_uv(px: np.ndarray, py: np.ndarray, geometry: dict) -> np.ndarray:
    """屏幕像素中心 (px,py) → 卡面 vUv。px/py 为像素索引（中心 +0.5）。

    卡面几何 width×height 居中，UV [0,1]² 张成卡面 bbox。
    **vUv.y=0 为卡面底边、y=1 为顶边**（vertex ``vUv=(uv.x,1-uv.y)`` + PlaneGeometry
    uv.y=0 在底 → 经实测箔面环带方位定标：环带在卡面顶侧对应 vUv.y≈1）。纹理 flipY=false，
    采样行序在 ``_sample`` 内补偿，故主体仍正立。
    """
    w = float(geometry["width"])
    h = float(geometry["height"])
    world_x = (px + 0.5 - CENTER_X) / PX_PER_UNIT
    world_y = (CENTER_Y - (py + 0.5)) / PX_PER_UNIT
    u = world_x / w + 0.5
    v = 0.5 + world_y / h
    return np.stack([u, v], axis=-1)


def render_canvas(gt: HoloGT, yaw_deg: float, pitch_deg: float,
                  foil: float | None = None) -> np.ndarray:
    """把卡面正面渲染贴到 718×611 白底画布（仅卡面 bbox 内，验证用）。

    不含圆角/金边/倒角几何（那些是 front.glsl 之外的 mesh）；卡面内部像素用于与
    reference/bloom-off 比对。返回 (611,718,3) uint8。
    """
    geo = gt.geometry
    w, h = float(geo["width"]), float(geo["height"])
    x0 = int(np.floor(CENTER_X - w / 2 * PX_PER_UNIT))
    x1 = int(np.ceil(CENTER_X + w / 2 * PX_PER_UNIT))
    y0 = int(np.floor(CENTER_Y - h / 2 * PX_PER_UNIT))
    y1 = int(np.ceil(CENTER_Y + h / 2 * PX_PER_UNIT))
    ys, xs = np.mgrid[y0:y1, x0:x1]
    uv = screen_to_uv(xs.astype(np.float32), ys.astype(np.float32), geo)
    uview = gyro_uview(yaw_deg, pitch_deg)
    srgb = gt.front_srgb(uv, uview, foil=foil)
    canvas = np.full((CANVAS_H, CANVAS_W, 3), 255, dtype=np.uint8)
    canvas[y0:y1, x0:x1] = (np.clip(srgb, 0, 1) * 255.0 + 0.5).astype(np.uint8)
    return canvas
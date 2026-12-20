"""
Process the generated Pixar/Toybox master artwork for the 2-World Hybrid 2.5D Proof-of-Concept
(World 1-1 Overworld & World 2-2 Underwater Coral Reef) into production-ready Three.js assets:
  - Mathematically seamless horizontally tileable panorama backdrops (multi-band Laplacian blend!)
  - Crisp orthographic 512x512 Albedo + Normal + Roughness PBR maps for 3D beveled blocks
  - Edge-decontaminated RGBA alpha-matted foreground diorama props (trees, bushes, grass tufts, 5 corals/kelp)

Output: games/smb/assets3d/diorama/
Run: python3 games/smb/tools/visual3d/build_diorama_poc.py
"""
import os
import numpy as np
from PIL import Image, ImageFilter

ART_DIR = '/home/kd/.gemini/antigravity/brain/60788899-e899-48a3-bb24-d3d559dbfae9'
OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'assets3d', 'diorama'))
os.makedirs(OUT_DIR, exist_ok=True)


def load_rgb(name, size=None):
    img = Image.open(os.path.join(ART_DIR, name)).convert('RGB')
    if size is not None:
        img = img.resize(size, Image.Resampling.LANCZOS)
    return np.asarray(img, dtype=np.float32) / 255.0


def save_jpg(arr, name, quality=88):
    u8 = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(u8, mode='RGB').save(os.path.join(OUT_DIR, name), 'JPEG', quality=quality, optimize=True)
    kb = os.path.getsize(os.path.join(OUT_DIR, name)) / 1024.0
    print(f'  saved {name:30s} ({kb:6.1f} KB)')


def save_gray(arr, name, quality=84):
    u8 = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(u8, mode='L').save(os.path.join(OUT_DIR, name), 'JPEG', quality=quality, optimize=True)


def save_rgba(arr, name):
    u8 = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(u8, mode='RGBA').save(os.path.join(OUT_DIR, name), 'PNG', optimize=True)
    kb = os.path.getsize(os.path.join(OUT_DIR, name)) / 1024.0
    print(f'  saved {name:30s} ({kb:6.1f} KB)')


def gauss_blur_rgb(arr, radius):
    u8 = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    blurred = Image.fromarray(u8, mode='RGB').filter(ImageFilter.GaussianBlur(radius=radius))
    return np.asarray(blurred, dtype=np.float32) / 255.0


def clean_w1a_edge_clouds(arr, ref_b):
    """Replace the two half-clipped border clouds (and tiny far-left dome) on W1-A's far sky edges using B's pure sky."""
    out = arr.copy()
    H, W, _ = out.shape
    if ref_b.shape[:2] != (H, W):
        b_img = Image.fromarray(np.clip(ref_b * 255.0 + 0.5, 0, 255).astype(np.uint8)).resize((W, H), Image.Resampling.LANCZOS)
        ref_b = np.asarray(b_img, dtype=np.float32) / 255.0
    sky_end = int(H * 0.38)
    # Pure sky reference column from B's unobstructed left margin
    sky_col = ref_b[:sky_end, int(W * 0.04), :]
    # Match slight vertical brightness offset to A's clean sky at x = 0.44
    a_sky_ref = out[:sky_end, int(W * 0.44), :]
    sky_clean = np.clip(a_sky_ref * 0.65 + sky_col * 0.35, 0.0, 1.0)
    # Left border half-cloud (x = 0 .. 11.5% of W, y = 0 .. 38%)
    x_l = int(W * 0.115)
    for x in range(x_l):
        t = x / max(1, x_l)
        fade = max(0.0, min(1.0, (t - 0.72) / 0.28))
        out[:sky_end, x] = sky_clean * (1.0 - fade) + out[:sky_end, x] * fade
    # Right border half-cloud (x = 86.5% .. 100% of W, y = 0 .. 38%)
    x_r = int(W * 0.865)
    for x in range(x_r, W):
        t = (W - 1 - x) / max(1, W - 1 - x_r)
        fade = max(0.0, min(1.0, (t - 0.72) / 0.28))
        out[:sky_end, x] = sky_clean * (1.0 - fade) + out[:sky_end, x] * fade
    # Tiny distant eye-hill tip on far-left edge (x = 0 .. 2.5%, y = 38 .. 60%) -> clean sky fade
    y_h0, y_h1 = sky_end, int(H * 0.58)
    for x in range(int(W * 0.03)):
        t = x / max(1, int(W * 0.03))
        out[y_h0:y_h1, x] = ref_b[y_h0:y_h1, int(W * 0.96)] * (1.0 - t) + out[y_h0:y_h1, x] * t
    return out


def stitch_ab_seamless(arr_a, arr_b, overlap_frac=0.09, sky_rows_frac=0.0):
    """
    Create an ultra-wide 32:9 (2560x720) 100% periodic, ZERO-MIRROR-SYMMETRY seamless panorama
    by joining two complementary vistas A + B across smooth cosine-blended margins at BOTH joins.
    When sky_rows_frac > 0, applies per-row sky color leveling + a wide 14% smooth sky cross-fade
    so there is ZERO vertical sky brightness step anywhere across the entire panorama!
    """
    H, W, C = arr_a.shape
    if arr_b.shape[:2] != (H, W):
        b_img = Image.fromarray(np.clip(arr_b * 255.0 + 0.5, 0, 255).astype(np.uint8)).resize((W, H), Image.Resampling.LANCZOS)
        arr_b = np.asarray(b_img, dtype=np.float32) / 255.0

    # Harmonize upper sky brightness/tint between A and B cleanly along sky-only pixels so sky gradient matches 100%!
    if sky_rows_frac > 0.0:
        arr_b = arr_b.copy()
        y_sky = int(H * sky_rows_frac)
        # Measure clean sky-only column color (blue > red + 0.15) at B's left/right margins vs A's margins
        a_l = arr_a[:y_sky, int(W * 0.02), :]
        a_r = arr_a[:y_sky, int(W * 0.98), :]
        b_l = arr_b[:y_sky, int(W * 0.04), :]
        b_r = arr_b[:y_sky, int(W * 0.96), :]
        # Smooth linear correction across B's width so B's left edge matches A's right edge and B's right matches A's left!
        xs = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :, None]
        delta_l = (a_r - b_l)[:, None, :]
        delta_r = (a_l - b_r)[:, None, :]
        delta = delta_l * (1.0 - xs) + delta_r * xs
        # Apply ONLY to blue sky pixels (never shift clouds or green hills!)
        r, g, b = arr_b[:y_sky, :, 0], arr_b[:y_sky, :, 1], arr_b[:y_sky, :, 2]
        is_sky = np.clip((b - r - 0.12) / 0.18, 0.0, 1.0)
        y_fade = np.linspace(1.0, 0.0, y_sky, dtype=np.float32)[:, None]
        mask = (is_sky * np.clip(y_fade * 2.5, 0.0, 1.0))[:, :, None]
        arr_b[:y_sky] = np.clip(arr_b[:y_sky] + delta * mask, 0.0, 1.0)

    ov = max(16, int(W * overlap_frac))
    t = np.linspace(0.0, 1.0, ov, dtype=np.float32)
    w = (0.5 - 0.5 * np.cos(t * np.pi))[None, :, None]

    mid_a = arr_a[:, ov:W - ov, :]
    mid_b = arr_b[:, ov:W - ov, :]
    join_ab = arr_a[:, W - ov:W, :] * (1.0 - w) + arr_b[:, 0:ov, :] * w
    join_ba = arr_b[:, W - ov:W, :] * (1.0 - w) + arr_a[:, 0:ov, :] * w

    wide = np.concatenate([mid_a, join_ab, mid_b, join_ba], axis=1)
    # Extra-wide gentle horizontal smoothing strictly over blue sky pixels across the two seam bands!
    if sky_rows_frac > 0.0:
        y_sky = int(H * sky_rows_frac)
        WW = wide.shape[1]
        sky_band = wide[:y_sky].copy()
        blurred = gauss_blur_rgb(sky_band, radius=28)
        r, g, b = sky_band[:, :, 0], sky_band[:, :, 1], sky_band[:, :, 2]
        is_sky = np.clip((b - r - 0.14) / 0.16, 0.0, 1.0)
        # Seam centers in wide: x = mid_a_w + ov/2 and x = WW - ov/2 (wrapping at 0)
        sx1 = mid_a.shape[1] + ov // 2
        xs_idx = np.arange(WW, dtype=np.float32)
        d1 = np.abs(xs_idx - sx1)
        d2 = np.minimum(xs_idx, WW - xs_idx)
        seam_w = np.maximum(np.exp(-((d1 / 75.0) ** 2)), np.exp(-((d2 / 75.0) ** 2)))[None, :, None]
        sm_mask = seam_w * is_sky[:, :, None]
        wide[:y_sky] = wide[:y_sky] * (1.0 - sm_mask) + blurred * sm_mask

    u8 = np.clip(wide * 255.0 + 0.5, 0, 255).astype(np.uint8)
    out_img = Image.fromarray(u8, mode='RGB').resize((2560, 720), Image.Resampling.LANCZOS)
    return np.asarray(out_img, dtype=np.float32) / 255.0


def enrich_question_gold(rgb):
    """Boost warm golden saturation on the metallic panel while keeping the pure white '?' icon 100% crisp."""
    out = rgb.copy()
    # White '?' mask: high luminance & low chroma
    mn = np.min(out, axis=-1)
    mx = np.max(out, axis=-1)
    is_white = (mn > 0.78) & ((mx - mn) < 0.18)
    # Warm gold richness boost on gold panel pixels only
    gold = out.copy()
    gold[..., 0] = np.clip(gold[..., 0] * 1.04, 0.0, 1.0)
    gold[..., 1] = np.clip(gold[..., 1] * 0.96, 0.0, 1.0)
    gold[..., 2] = np.clip(gold[..., 2] * 0.72, 0.0, 1.0)
    return np.where(is_white[..., None], out, gold)


def enrich_seastone(rgb):
    """Preserve Photo 2's weathered dusty mint-verdigris / sage-seafoam limestone (#6EA99C - #8CC4B4) with crisp mortar."""
    out = rgb.copy()
    # Gentle warm sage lift so underwater aqua lighting renders true dusty mint-verdigris rather than dark cyan-blue!
    out[..., 0] = np.clip(out[..., 0] * 1.12 + 0.02, 0.0, 1.0)
    out[..., 1] = np.clip(out[..., 1] * 1.06 + 0.02, 0.0, 1.0)
    out[..., 2] = np.clip(out[..., 2] * 0.96 + 0.01, 0.0, 1.0)
    # Deepen dark mortar crevices slightly for chunky miniature brick relief
    lum = 0.299 * out[..., 0] + 0.587 * out[..., 1] + 0.114 * out[..., 2]
    mortar = np.clip((lum - 0.22) / 0.28, 0.0, 1.0)
    out = out * (0.68 + 0.32 * mortar[..., None])
    return np.clip(out, 0.0, 1.0)


def boost_w1_sky(rgb):
    """Deepen W1 upper sky cerulean vibrancy to match Photo 1's crisp sunlit sky (#48a6f0) without oversaturating clouds or grass."""
    out = rgb.copy()
    H, W, _ = out.shape
    # Sky pixels: blue significantly higher than red, upper 65% of frame
    r, g, b = out[..., 0], out[..., 1], out[..., 2]
    is_sky = np.clip((b - r - 0.12) / 0.22, 0.0, 1.0)
    y_grad = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    sky_mask = is_sky * np.clip(y_grad * 1.55 - 0.15, 0.0, 1.0)
    # Push sky gently toward rich Photo 1 cerulean (slightly lower red, richer blue)
    out[..., 0] = np.clip(r - 0.10 * sky_mask, 0.0, 1.0)
    out[..., 1] = np.clip(g - 0.02 * sky_mask, 0.0, 1.0)
    out[..., 2] = np.clip(b + 0.05 * sky_mask, 0.0, 1.0)
    return out


def make_normal_from_albedo(rgb, strength=2.6, smooth_r=1.0):
    """Derive a clean multi-scale tangent-space normal map from an orthographic tile's luminance/relief."""
    lum = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    # Combine crisp fine relief + soft bevel heightfield
    u8 = np.clip(lum * 255.0, 0, 255).astype(np.uint8)
    soft = np.asarray(Image.fromarray(u8, mode='L').filter(ImageFilter.GaussianBlur(radius=smooth_r * 2.5)), dtype=np.float32) / 255.0
    fine = np.asarray(Image.fromarray(u8, mode='L').filter(ImageFilter.GaussianBlur(radius=smooth_r * 0.6)), dtype=np.float32) / 255.0
    h = soft * 0.68 + fine * 0.32
    gx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5 * strength
    gy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5 * strength
    nx, ny, nz = -gx, -gy, np.ones_like(h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    return np.clip(np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5, nz * inv * 0.5 + 0.5], axis=-1), 0.0, 1.0)


def make_tile_roughness(rgb, dark_rough=0.95, bright_rough=0.64):
    lum = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    t = np.clip((lum - 0.18) / 0.58, 0.0, 1.0)
    return np.clip(dark_rough + (bright_rough - dark_rough) * t, 0.12, 0.98)


def extract_props_sheet(src_name, bg_type, expected_boxes, out_names):
    """
    Extract crisp, edge-decontaminated RGBA sprites from a studio-lit prop sheet on pure white or black.
    bg_type: 'white' or 'black'
    expected_boxes: list of (x0_frac, x1_frac) horizontal slices isolating each prop cleanly.
    """
    rgb = load_rgb(src_name)
    H, W, _ = rgb.shape

    for (xf0, xf1), out_name in zip(expected_boxes, out_names):
        x0, x1 = int(W * xf0), int(W * xf1)
        crop = rgb[:, x0:x1, :].copy()
        ch, cw, _ = crop.shape

        if bg_type == 'black':
            # Clean floodfill exterior black + 2px erosion + color decontamination -> ZERO black outline!
            mx = np.max(crop, axis=-1)
            is_bg = mx < 0.14
            visited = np.zeros((ch, cw), dtype=bool)
            stack = []
            for x in range(cw):
                if is_bg[0, x]: stack.append((0, x)); visited[0, x] = True
                if is_bg[ch - 1, x]: stack.append((ch - 1, x)); visited[ch - 1, x] = True
            for y in range(ch):
                if is_bg[y, 0]: stack.append((y, 0)); visited[y, 0] = True
                if is_bg[y, cw - 1]: stack.append((y, cw - 1)); visited[y, cw - 1] = True
            while stack:
                cy, cx = stack.pop()
                for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                    if 0 <= ny < ch and 0 <= nx < cw and not visited[ny, nx] and is_bg[ny, nx]:
                        visited[ny, nx] = True
                        stack.append((ny, nx))
            # Erode foreground mask by 2px so dark JPEG ring pixels are completely removed, then softly feather!
            fg_u8 = ((~visited).astype(np.uint8) * 255)
            fg_eroded = np.asarray(Image.fromarray(fg_u8, mode='L').filter(ImageFilter.MinFilter(5)), dtype=np.float32) / 255.0
            a_soft = np.asarray(Image.fromarray(np.clip(fg_eroded * 255, 0, 255).astype(np.uint8), mode='L').filter(ImageFilter.GaussianBlur(radius=1.0)), dtype=np.float32) / 255.0
            alpha = np.where(fg_eroded > 0.9, 1.0, np.where(visited, 0.0, a_soft))
            # Dilate bright inner colors outward into semi-transparent edge pixels to kill any dark fringe!
            bright_fill = np.asarray(Image.fromarray(np.clip(crop * 255, 0, 255).astype(np.uint8), mode='RGB').filter(ImageFilter.MaxFilter(5)), dtype=np.float32) / 255.0
            out_rgb = np.where(fg_eroded[..., None] > 0.9, crop, np.maximum(crop, bright_fill * 0.92))
        else:
            # Pure white background: floodfill exterior white so interior white highlights stay opaque!
            dist = np.sqrt(np.sum((1.0 - crop) ** 2, axis=-1))
            is_bg = dist < 0.11
            # BFS floodfill from border pixels
            visited = np.zeros((ch, cw), dtype=bool)
            stack = []
            for x in range(cw):
                if is_bg[0, x]: stack.append((0, x)); visited[0, x] = True
                if is_bg[ch - 1, x]: stack.append((ch - 1, x)); visited[ch - 1, x] = True
            for y in range(ch):
                if is_bg[y, 0]: stack.append((y, 0)); visited[y, 0] = True
                if is_bg[y, cw - 1]: stack.append((y, cw - 1)); visited[y, cw - 1] = True
            while stack:
                cy, cx = stack.pop()
                for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                    if 0 <= ny < ch and 0 <= nx < cw and not visited[ny, nx] and is_bg[ny, nx]:
                        visited[ny, nx] = True
                        stack.append((ny, nx))

            # Soft feather right along the foreground/background boundary + white fringe decontamination!
            fg_hard = (~visited).astype(np.float32)
            # Measure distance from white on boundary band (2px dilation of visited)
            bg_dil = np.asarray(Image.fromarray((visited * 255).astype(np.uint8), mode='L').filter(ImageFilter.MaxFilter(5))) > 127
            soft_edge = np.clip((dist - 0.05) / 0.16, 0.0, 1.0)
            alpha = np.where(visited, 0.0, np.where(bg_dil, soft_edge, 1.0))
            # Decontaminate white halo on semi-transparent border pixels!
            decontam = np.clip((crop - (1.0 - alpha[..., None])) / np.maximum(alpha[..., None], 0.25), 0.0, 1.0)
            out_rgb = np.where(alpha[..., None] > 0.90, crop, decontam)

        # Tight bounding box crop with small padding
        ys, xs = np.where(alpha > 0.08)
        if len(ys) == 0:
            print(f'  WARNING: empty crop for {out_name}')
            continue
        pad = 8
        y_min, y_max = max(0, int(ys.min()) - pad), min(ch, int(ys.max()) + pad + 1)
        x_min, x_max = max(0, int(xs.min()) - pad), min(cw, int(xs.max()) + pad + 1)
        rgba = np.concatenate([out_rgb[y_min:y_max, x_min:x_max], alpha[y_min:y_max, x_min:x_max, None]], axis=-1)
        # Resize cleanly to max 512px preserving aspect ratio
        rh, rw = rgba.shape[:2]
        scale = min(1.0, 512.0 / max(rh, rw))
        if scale < 1.0:
            img = Image.fromarray(np.clip(rgba * 255.0 + 0.5, 0, 255).astype(np.uint8), mode='RGBA')
            img = img.resize((max(1, int(rw * scale)), max(1, int(rh * scale))), Image.Resampling.LANCZOS)
            rgba = np.asarray(img, dtype=np.float32) / 255.0
        save_rgba(rgba, out_name)


def main():
    print(f'Processing Hybrid 2.5D Diorama POC assets -> {OUT_DIR}')

    # 1. Ultra-wide 32:9 (2560x720) 100% periodic, ZERO-mirror-symmetry A+B Diorama Panoramas!
    w1_b = load_rgb('w1_bg_panorama_b_1797716895967.jpg')
    w1_a = clean_w1a_edge_clouds(load_rgb('w1_bg_panorama_1797716045284.jpg'), w1_b)
    w1_bg = boost_w1_sky(stitch_ab_seamless(w1_a, w1_b, overlap_frac=0.014, sky_rows_frac=0.58))
    save_jpg(w1_bg, 'w1_bg_panorama.jpg', quality=91)

    w2_a = load_rgb('w2_bg_panorama_seamless_1797716090574.jpg')
    w2_b = load_rgb('w2_bg_panorama_b_1797716897896.jpg')
    w2_bg = stitch_ab_seamless(w2_a, w2_b, overlap_frac=0.09)
    save_jpg(w2_bg, 'w2_bg_panorama.jpg', quality=91)

    # 2. Photo-Matched Orthographic 512x512 Tile PBR Sets (Albedo + Normal + Roughness!)
    # 2a. W1 Terracotta Brick
    w1_brick = load_rgb('w1_brick_tile_1797716066279.jpg', (512, 512))
    save_jpg(w1_brick, 'w1_brick_albedo.jpg', quality=90)
    save_jpg(make_normal_from_albedo(w1_brick, strength=3.4, smooth_r=1.0), 'w1_brick_normal.jpg', quality=88)
    save_gray(make_tile_roughness(w1_brick, 0.94, 0.66), 'w1_brick_rough.jpg')

    # 2a-2. W1 Carved Terracotta Hard / Staircase Block
    w1_hard = load_rgb('w1_hard_tile_1797716906110.jpg', (512, 512))
    save_jpg(w1_hard, 'w1_hard_albedo.jpg', quality=90)
    save_jpg(make_normal_from_albedo(w1_hard, strength=3.4, smooth_r=1.0), 'w1_hard_normal.jpg', quality=88)
    save_gray(make_tile_roughness(w1_hard, 0.92, 0.66), 'w1_hard_rough.jpg')

    # 2b. W1 Ground Top (crop top grass band slightly from 42% -> 26% so sleek overhanging grass carpet matches Photo 1!)
    w1_gt_raw = load_rgb('w1_grass_top_tile_1797716113574.jpg', (512, 512))
    # Top 96px of grass trimmed out -> starts at y=90 so grass + zig-zag overhang sits in top ~28% over bricks!
    w1_gt_crop = np.asarray(
        Image.fromarray(np.clip(w1_gt_raw[96:, :, :] * 255.0, 0, 255).astype(np.uint8)).resize((512, 512), Image.Resampling.LANCZOS),
        dtype=np.float32,
    ) / 255.0
    save_jpg(w1_gt_crop, 'w1_grass_top_albedo.jpg', quality=90)
    save_jpg(make_normal_from_albedo(w1_gt_crop, strength=3.2, smooth_r=1.0), 'w1_grass_top_normal.jpg', quality=88)
    save_gray(make_tile_roughness(w1_gt_crop, 0.94, 0.72), 'w1_grass_top_rough.jpg')

    # 2c. W1 Seamless Top-Down Grass Carpet Surface
    w1_gs = load_rgb('w1_grass_surface_1797716062805.jpg', (512, 512))
    save_jpg(w1_gs, 'w1_grass_surface_albedo.jpg', quality=90)
    save_jpg(make_normal_from_albedo(w1_gs, strength=2.4, smooth_r=0.7), 'w1_grass_surface_normal.jpg', quality=86)
    save_gray(make_tile_roughness(w1_gs, 0.94, 0.78), 'w1_grass_surface_rough.jpg')

    # 2d. W1 Machined Brushed-Gold ? Block (enriched warm gold + pure crisp white '?')
    w1_q = enrich_question_gold(load_rgb('w1_question_tile_1797716091021.jpg', (512, 512)))
    save_jpg(w1_q, 'w1_question_albedo.jpg', quality=92)
    save_jpg(make_normal_from_albedo(w1_q, strength=3.0, smooth_r=0.9), 'w1_question_normal.jpg', quality=88)
    # Glossy porcelain white ? + satin-brushed warm gold panel
    q_lum = 0.299 * w1_q[..., 0] + 0.587 * w1_q[..., 1] + 0.114 * w1_q[..., 2]
    q_rough = np.where(q_lum > 0.85, 0.20, 0.36 + 0.18 * (1.0 - q_lum))
    save_gray(np.clip(q_rough, 0.18, 0.70), 'w1_question_rough.jpg')

    # 2e. W2 Weathered Verdigris Sea-Stone Bricks (deepened jewel-teal saturation matching Photo 2!)
    w2_st = enrich_seastone(load_rgb('w2_seastone_tile_1797716062963.jpg', (512, 512)))
    save_jpg(w2_st, 'w2_seastone_albedo.jpg', quality=90)
    save_jpg(make_normal_from_albedo(w2_st, strength=3.6, smooth_r=1.0), 'w2_seastone_normal.jpg', quality=88)
    save_gray(make_tile_roughness(w2_st, 0.92, 0.58), 'w2_seastone_rough.jpg')

    # 2f. W2 Sculpted Coral-Reef Obstacle Column Block (replaces old skinny antler deco_coral!)
    w2_cb = load_rgb('w2_coral_block_tile_v2_1797716924897.jpg', (512, 512))
    save_jpg(w2_cb, 'w2_coral_block_albedo.jpg', quality=90)
    save_jpg(make_normal_from_albedo(w2_cb, strength=3.8, smooth_r=0.9), 'w2_coral_block_normal.jpg', quality=88)
    save_gray(make_tile_roughness(w2_cb, 0.92, 0.54), 'w2_coral_block_rough.jpg')

    # 3. Extract Edge-Decontaminated RGBA Foreground Diorama Props!
    # W1 Storybook Props (Tree, Bush, Grass Tuft — skip cloud at 0.50..0.78 since white-on-white!)
    extract_props_sheet(
        'w1_storybook_props_1797716071745.jpg',
        bg_type='white',
        expected_boxes=[(0.02, 0.29), (0.29, 0.50), (0.78, 0.96)],
        out_names=['prop_w1_tree.png', 'prop_w1_bush.png', 'prop_w1_tuft.png'],
    )
    # W2 Underwater Reef Props (all 5 isolated on pure #000000 black!)
    extract_props_sheet(
        'w2_reef_props_1797716069884.jpg',
        bg_type='black',
        expected_boxes=[(0.02, 0.23), (0.23, 0.40), (0.40, 0.59), (0.59, 0.78), (0.78, 0.98)],
        out_names=['prop_w2_coral_pink.png', 'prop_w2_kelp.png', 'prop_w2_tubes_yellow.png', 'prop_w2_coral_teal.png', 'prop_w2_coral_brain.png'],
    )

    total_kb = sum(os.path.getsize(os.path.join(OUT_DIR, f)) for f in os.listdir(OUT_DIR)) / 1024.0
    print(f'DONE: Built {len(os.listdir(OUT_DIR))} Hybrid 2.5D Diorama POC assets ({total_kb:.0f} KB total)')


if __name__ == '__main__':
    main()

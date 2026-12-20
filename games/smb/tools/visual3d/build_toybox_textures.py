"""
Synthesize a cohesive, photo-matched photographic PBR texture library for GhostRun Toybox 3D v3.
Derives seamless 512x512 Albedo, Normal, and Roughness maps from the real 2K CC0 Poly Haven
textures in games/smb/assets3d/ph/tex/ plus analytical ocean wind-wave normal spectra and
a photorealistic cratered full-moon texture.

Output: games/smb/assets3d/toybox/tex/*.jpg (~2.2 MB total)
Run: python3 games/smb/tools/visual3d/build_toybox_textures.py
"""
import math
import os
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PH_DIR = os.path.join(ROOT, 'assets3d', 'ph', 'tex')
OUT_DIR = os.path.join(ROOT, 'assets3d', 'toybox', 'tex')
os.makedirs(OUT_DIR, exist_ok=True)

SIZE = 512


def load_tex(filename, size=SIZE):
    p = os.path.join(PH_DIR, filename)
    img = Image.open(p).convert('RGB').resize((size, size), Image.Resampling.LANCZOS)
    return np.asarray(img, dtype=np.float32) / 255.0


def save_jpg(arr, name, quality=86):
    arr_u8 = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(arr_u8).save(os.path.join(OUT_DIR, name), 'JPEG', quality=quality, optimize=True)


def save_gray_jpg(arr, name, quality=84):
    arr_u8 = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(arr_u8, mode='L').save(os.path.join(OUT_DIR, name), 'JPEG', quality=quality, optimize=True)


def make_normal_from_height(h, strength=2.2):
    """Compute seamless tangent-space normal map from periodic heightfield h in [0,1]."""
    gx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5 * strength
    gy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5 * strength
    nx = -gx
    ny = -gy
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    out = np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5, nz * inv * 0.5 + 0.5], axis=-1)
    return np.clip(out, 0.0, 1.0)


def boost_normal(nor, strength=1.0):
    """Scale XY perturbation of an existing tangent-space normal map cleanly."""
    nx = (nor[..., 0] * 2.0 - 1.0) * strength
    ny = (nor[..., 1] * 2.0 - 1.0) * strength
    nz = np.maximum(0.1, nor[..., 2] * 2.0 - 1.0)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    return np.clip(np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5, nz * inv * 0.5 + 0.5], axis=-1), 0.0, 1.0)


def fbm_periodic(size, freqs, seed=1):
    """Fast periodic 2D trigonometric fBm for seamless organic micro-variation."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:size, 0:size].astype(np.float32) * (2.0 * math.pi / size)
    acc = np.zeros((size, size), dtype=np.float32)
    amp_sum = 0.0
    for f, amp in freqs:
        for _ in range(3):
            kx = int(rng.integers(-f, f + 1))
            ky = int(rng.integers(-f, f + 1))
            if kx == 0 and ky == 0:
                kx = f
            ph = float(rng.uniform(0, 2 * math.pi))
            acc += amp * np.sin(kx * x + ky * y + ph)
            amp_sum += amp
    acc = (acc / max(1e-5, amp_sum)) * 0.5 + 0.5
    return np.clip(acc, 0.0, 1.0)


def grade_to_target(diff, target_rgb, contrast=0.75, sat_keep=0.25):
    """Retain photographic luminance/micro-grain from Poly Haven diff while hitting exact target RGB."""
    lum = 0.299 * diff[..., 0] + 0.587 * diff[..., 1] + 0.114 * diff[..., 2]
    mean_lum = float(np.mean(lum)) + 1e-5
    rel = (lum - mean_lum) * contrast + 1.0
    rel = np.clip(rel, 0.55, 1.38)[..., None]
    t = np.array(target_rgb, dtype=np.float32)[None, None, :]
    # Blend a bit of original chromatic variation around target hue
    chroma = diff / np.maximum(0.08, lum[..., None])
    chroma = 1.0 + (chroma - 1.0) * sat_keep
    return np.clip(t * rel * chroma, 0.0, 1.0)


def build_pbr_set(name, src_prefix, target_rgb, rough_range=(0.65, 0.88), contrast=0.72, sat_keep=0.22, nor_strength=1.0, moss_amt=0.0, seed=1):
    diff = load_tex(f'{src_prefix}_diff.jpg')
    nor = load_tex(f'{src_prefix}_nor.jpg')
    arm = load_tex(f'{src_prefix}_arm.jpg')
    albedo = grade_to_target(diff, target_rgb, contrast=contrast, sat_keep=sat_keep)
    # Subtle micro-pore variation
    if moss_amt > 0.0:
        ao = arm[..., 0]
        moss_mask = np.clip((0.55 - ao) * 2.8, 0.0, 1.0) * fbm_periodic(SIZE, [(3, 0.6), (7, 0.4), (15, 0.25)], seed=seed)
        moss_mask = np.clip((moss_mask - 0.18) * 2.6, 0.0, 1.0) * moss_amt
        moss_col = np.array([0.28, 0.42, 0.18], dtype=np.float32)[None, None, :]
        albedo = albedo * (1.0 - moss_mask[..., None]) + moss_col * moss_mask[..., None]

    # Blend subtle cavity AO from Poly Haven ARM red channel into albedo so stone grain pops!
    ao_mul = 0.78 + 0.22 * arm[..., 0]
    albedo = np.clip(albedo * ao_mul[..., None], 0.0, 1.0)

    r_raw = arm[..., 1]
    r_min, r_max = rough_range
    rough = np.clip(r_min + (r_max - r_min) * r_raw, 0.05, 0.98)

    nor_out = boost_normal(nor, nor_strength)
    save_jpg(albedo, f'{name}_albedo.jpg', quality=86)
    save_jpg(nor_out, f'{name}_normal.jpg', quality=85)
    save_gray_jpg(rough, f'{name}_rough.jpg', quality=82)
    print(f'  built PBR set: {name}')


def build_brushed_gold():
    """Machined brushed-gold metallic micro-grain (Photo 1-8 ? blocks & gleaming coins)."""
    h_fine = fbm_periodic(SIZE, [(12, 0.35), (28, 0.35), (60, 0.30)], seed=77)
    # Horizontal brushed streaks
    rng = np.random.default_rng(78)
    streaks = rng.normal(0.5, 0.12, (SIZE, 16)).astype(np.float32)
    streaks = np.asarray(Image.fromarray(np.clip(streaks * 255, 0, 255).astype(np.uint8)).resize((SIZE, SIZE), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    h = np.clip(h_fine * 0.45 + streaks * 0.55, 0.0, 1.0)
    albedo = np.stack([
        0.96 * (0.94 + 0.10 * h),
        0.74 * (0.92 + 0.12 * h),
        0.18 * (0.88 + 0.16 * h),
    ], axis=-1)
    nor = make_normal_from_height(h, strength=1.1)
    rough = np.clip(0.18 + 0.14 * (1.0 - h), 0.12, 0.38)
    save_jpg(albedo, 'brushed_gold_albedo.jpg', quality=88)
    save_jpg(nor, 'brushed_gold_normal.jpg', quality=85)
    save_gray_jpg(rough, 'brushed_gold_rough.jpg', quality=82)
    print('  built PBR set: brushed_gold')


def build_ocean_wave_normal():
    """Seamless multi-scale ocean wind-ripple normal map (Photo 2 underside ceiling & Photo 7 shimmering ocean!)."""
    y, x = np.mgrid[0:SIZE, 0:SIZE].astype(np.float32) * (2.0 * math.pi / SIZE)
    rng = np.random.default_rng(703)
    h = np.zeros((SIZE, SIZE), dtype=np.float32)
    # Directional ocean swell + medium wind chop + crisp micro-capillary ripples
    waves = [
        (2, 1, 0.28), (3, -2, 0.22), (5, 2, 0.16), (4, -5, 0.14),
        (8, 3, 0.10), (7, -8, 0.09), (12, 5, 0.07), (11, -13, 0.06),
        (18, 7, 0.045), (16, -19, 0.04), (27, 11, 0.03), (24, -29, 0.025),
        (40, 17, 0.018), (38, -42, 0.016),
    ]
    for kx, ky, amp in waves:
        ph = float(rng.uniform(0, 2 * math.pi))
        s = np.sin(kx * x + ky * y + ph)
        # Sharp trochoidal wave crests!
        h += amp * (s + 0.22 * (s * s))
    h = (h - h.min()) / max(1e-5, h.max() - h.min())
    nor = make_normal_from_height(h, strength=6.5)
    save_jpg(nor, 'ocean_water_normal.jpg', quality=90)
    print('  built ocean_water_normal.jpg')


def build_photoreal_moon():
    """Photorealistic 512x512 full cratered moon texture using fine granular regolith + lunar maria (Photo 3!)."""
    S = 512
    sand = load_tex('snow_02_diff.jpg', size=S)
    reg_lum = 0.299 * sand[..., 0] + 0.587 * sand[..., 1] + 0.114 * sand[..., 2]
    reg_lum = (reg_lum - np.mean(reg_lum)) / (np.std(reg_lum) + 1e-5)

    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    nx = (xx / (S - 1)) * 2.0 - 1.0
    ny = (yy / (S - 1)) * 2.0 - 1.0
    r = np.sqrt(nx * nx + ny * ny)
    nz = np.sqrt(np.maximum(0.0, 1.0 - np.minimum(1.0, (r / 0.94) ** 2)))
    limb = 0.78 + 0.22 * (nz ** 0.55)

    # Organic cloudy lunar maria (Mare Imbrium, Serenitatis, Tranquillitatis, Procellarum)
    noise_m = fbm_periodic(S, [(2, 0.40), (5, 0.30), (11, 0.18), (22, 0.12)], seed=31)
    m_mask = np.zeros((S, S), dtype=np.float32)
    for cx, cy, rx, ry, w in (
        (-0.24, -0.22, 0.36, 0.30, 0.55),
        (0.18, -0.26, 0.28, 0.24, 0.52),
        (0.32, 0.04, 0.30, 0.22, 0.48),
        (-0.46, 0.06, 0.26, 0.38, 0.44),
        (0.10, -0.02, 0.22, 0.20, 0.36),
        (0.45, -0.16, 0.16, 0.16, 0.40),
        (-0.08, 0.18, 0.20, 0.16, 0.26),
    ):
        d = np.sqrt(((nx - cx) / rx) ** 2 + ((ny - cy) / ry) ** 2)
        m_mask += w * np.exp(-d * d * 2.3)
    m_mask = np.clip(m_mask * (0.45 + 1.05 * noise_m), 0.0, 0.85)

    craters = np.zeros((S, S), dtype=np.float32)
    rng = np.random.default_rng(34)
    for _ in range(36):
        cx = float(rng.uniform(-0.76, 0.76))
        cy = float(rng.uniform(-0.76, 0.76))
        cr = float(rng.uniform(0.025, 0.085))
        dx = (nx - cx) / cr
        dy = (ny - cy) / cr
        d2 = dx * dx + dy * dy
        craters += np.exp(-d2 * 1.6) * (-0.045 + 0.04 * (dx * 0.7 + dy * 0.7))

    base = np.clip((0.94 - m_mask * 0.34 + reg_lum * 0.035 + craters) * limb, 0.42, 1.0)
    R = np.clip(base * (0.91 + 0.06 * (1.0 - m_mask)), 0.0, 1.0)
    G = np.clip(base * (0.95 + 0.03 * (1.0 - m_mask)), 0.0, 1.0)
    B = np.clip(base * 1.03, 0.0, 1.0)
    edge = np.clip((0.94 - r) / 0.035, 0.0, 1.0)
    rgba = np.concatenate([np.stack([R, G, B], axis=-1) * edge[..., None], edge[..., None]], axis=-1)
    rgba_u8 = np.clip(rgba * 255.0 + 0.5, 0, 255).astype(np.uint8)
    Image.fromarray(rgba_u8, mode='RGBA').save(os.path.join(OUT_DIR, 'moon_full.png'), 'PNG', optimize=True)
    print('  built moon_full.png')


def main():
    print(f'Synthesizing photographic Toybox PBR v3 texture library -> {OUT_DIR}')
    # 1. Photo 1: Warm sun-baked terracotta clay bricks (pitted clay micro-grain, muted warm sienna)
    build_pbr_set('terracotta_clay', 'excavated_soil_wall', (0.76, 0.39, 0.23), rough_range=(0.66, 0.88), contrast=0.65, sat_keep=0.18, nor_strength=0.95, seed=1)
    # 2. Photo 1: Velvety backlit golden-sage grass turf & hills
    build_pbr_set('grass_felt', 'leafy_grass', (0.52, 0.72, 0.31), rough_range=(0.76, 0.94), contrast=0.58, sat_keep=0.22, nor_strength=0.85, seed=2)
    # 3. Photo 4: Continuous chiseled blue-slate stone grain WITH subtle mossy olive flecks (NO double brick grid!)
    build_pbr_set('slate_mossy', 'dark_rock_02', (0.48, 0.56, 0.66), rough_range=(0.68, 0.90), contrast=0.55, sat_keep=0.10, nor_strength=0.95, moss_amt=0.35, seed=4)
    # 4. Photo 2: Continuous weathered verdigris coral-stone grain (NO double brick grid!)
    build_pbr_set('sea_stone', 'coast_sand_rocks_02', (0.48, 0.72, 0.69), rough_range=(0.56, 0.80), contrast=0.52, sat_keep=0.12, nor_strength=0.88, moss_amt=0.22, seed=22)
    # 5. Photo 8: Continuous weathered charcoal-slate chiseled stone grain for sculpted castle blocks & arches
    build_pbr_set('castle_ashlar', 'dark_rock_02', (0.46, 0.45, 0.48), rough_range=(0.72, 0.92), contrast=0.62, sat_keep=0.10, nor_strength=1.05, seed=84)
    # 6. Photo 3 & 5: Fine neutral chiseled alabaster-stone grain (multiplied by ice-blue/cream/grey vertex brick colors!)
    build_pbr_set('snow_cobble', 'excavated_soil_wall', (0.91, 0.93, 0.96), rough_range=(0.62, 0.84), contrast=0.36, sat_keep=0.04, nor_strength=0.72, seed=51)
    # 7. Photo 3, 5, 6: Crisp sparkling powdery marshmallow snow
    build_pbr_set('snow_sparkle', 'snow_02', (0.97, 0.985, 1.0), rough_range=(0.44, 0.68), contrast=0.32, sat_keep=0.04, nor_strength=0.85, seed=52)
    # 8. Photo 6 & 7: Warm weathered golden cedar planks (bridges, frosty treetop decks, crates, fences)
    build_pbr_set('cedar_plank', 'brown_planks_05', (0.74, 0.51, 0.31), rough_range=(0.64, 0.88), contrast=0.82, sat_keep=0.28, nor_strength=1.15, seed=63)
    # 9. Photo 1 & 6: Rich fissured storybook oak/pine tree bark
    build_pbr_set('tree_bark', 'bark_brown_02', (0.54, 0.37, 0.24), rough_range=(0.78, 0.95), contrast=0.88, sat_keep=0.25, nor_strength=1.25, seed=64)
    # 10. Photo 1: Lush soft tactile leaf-cluster foliage
    build_pbr_set('foliage_velvet', 'sparse_grass', (0.48, 0.68, 0.30), rough_range=(0.70, 0.90), contrast=0.55, sat_keep=0.18, nor_strength=0.75, seed=11)
    # 11. Photo 4 & 8: Deep volcanic slate & limestone cavern rock
    build_pbr_set('cavern_rock', 'dark_rock_02', (0.34, 0.40, 0.49), rough_range=(0.76, 0.95), contrast=0.92, sat_keep=0.15, nor_strength=1.35, seed=42)
    # 12. Photo 2 & 7: Coastal sandstone cliff & underwater reef sand-rock
    build_pbr_set('reef_sand', 'coast_sand_rocks_02', (0.76, 0.68, 0.56), rough_range=(0.72, 0.92), contrast=0.68, sat_keep=0.22, nor_strength=1.05, seed=23)

    build_brushed_gold()
    build_ocean_wave_normal()
    build_photoreal_moon()

    total_kb = sum(os.path.getsize(os.path.join(OUT_DIR, f)) for f in os.listdir(OUT_DIR)) / 1024.0
    print(f'DONE: Generated {len(os.listdir(OUT_DIR))} photographic PBR maps ({total_kb:.0f} KB total)')


if __name__ == '__main__':
    main()

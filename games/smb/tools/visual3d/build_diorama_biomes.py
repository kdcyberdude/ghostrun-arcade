"""
Build Hybrid 2.5D Photorealistic Diorama assets for all remaining biomes across all 32 levels:
  - Underground Cavern (1-2, 4-2, bonus rooms): ug_bg_panorama.jpg + ug_brick_{albedo,normal,rough}.jpg
  - Gothic Volcanic Castle (1-4 .. 8-4): castle_bg_panorama.jpg + castle_stone_{albedo,normal,rough}.jpg
  - Starry Winter Night (3-1, 3-2, 3-3, 6-1, 6-2): night_bg_panorama.jpg + night_brick_{albedo,normal,rough}.jpg
  - Sunny Snow Day (5-1, 5-2, 7-1): snow_bg_panorama.jpg + snow_brick_{albedo,normal,rough}.jpg
  - Frosty Alpine Twilight (6-3): snow_twilight_bg_panorama.jpg
  - Sunlit Tropical Ocean Bridge (2-3, 7-3): ocean_bg_panorama.jpg
  - Golden Sunset Fortress Valley (8-1, 8-2, 8-3): dusk_bg_panorama.jpg
  - Edge-decontaminated RGBA foreground diorama props:
    prop_snow_pine.png, prop_snow_bush_fence.png, prop_crystal_amethyst.png, prop_crystal_cyan.png

Run: python3 games/smb/tools/visual3d/build_diorama_biomes.py
"""
import os
import sys
import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.dirname(__file__))
from build_diorama_poc import (
    OUT_DIR,
    load_rgb,
    save_jpg,
    save_gray,
    save_rgba,
    stitch_ab_seamless,
    make_normal_from_albedo,
    make_tile_roughness,
)


def make_single_seamless_wide(arr, overlap_frac=0.06):
    """Turn a single 16:9 scenic vista into a 100% seamless 32:9 panorama with zero sky step."""
    # Mirror-join A + flip(A) so left-lavender meets left-lavender and right-rosegold meets right-rosegold
    # across smooth wide cosine-blended margins — mathematically zero vertical sky discontinuity!
    flipped = arr[:, ::-1, :].copy()
    return stitch_ab_seamless(arr, flipped, overlap_frac=overlap_frac, sky_rows_frac=0.0)


def extract_2x2_white_props(src_name, quads):
    """Extract 4 props from a clean 2x2 grid on pure #ffffff white background with zero white fringe."""
    rgb = load_rgb(src_name)
    H, W, _ = rgb.shape
    for (y0f, y1f, x0f, x1f), out_name in quads:
        crop = rgb[int(H * y0f):int(H * y1f), int(W * x0f):int(W * x1f), :].copy()
        ch, cw, _ = crop.shape
        dist = np.sqrt(np.sum((1.0 - crop) ** 2, axis=-1))
        is_bg = dist < 0.095
        visited = np.zeros((ch, cw), dtype=bool)
        stack = []
        for x in range(cw):
            if is_bg[0, x]:
                stack.append((0, x))
                visited[0, x] = True
            if is_bg[ch - 1, x]:
                stack.append((ch - 1, x))
                visited[ch - 1, x] = True
        for y in range(ch):
            if is_bg[y, 0]:
                stack.append((y, 0))
                visited[y, 0] = True
            if is_bg[y, cw - 1]:
                stack.append((y, cw - 1))
                visited[y, cw - 1] = True
        while stack:
            cy, cx = stack.pop()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < ch and 0 <= nx < cw and not visited[ny, nx] and is_bg[ny, nx]:
                    visited[ny, nx] = True
                    stack.append((ny, nx))

        bg_dil = np.asarray(Image.fromarray((visited * 255).astype(np.uint8), mode='L').filter(ImageFilter.MaxFilter(5))) > 127
        soft_edge = np.clip((dist - 0.045) / 0.14, 0.0, 1.0)
        alpha = np.where(visited, 0.0, np.where(bg_dil, soft_edge, 1.0))
        decontam = np.clip((crop - (1.0 - alpha[..., None])) / np.maximum(alpha[..., None], 0.28), 0.0, 1.0)
        out_rgb = np.where(alpha[..., None] > 0.90, crop, decontam)

        ys, xs = np.where(alpha > 0.08)
        if len(ys) == 0:
            print(f'  WARNING: empty crop for {out_name}')
            continue
        pad = 8
        y_min, y_max = max(0, int(ys.min()) - pad), min(ch, int(ys.max()) + pad + 1)
        x_min, x_max = max(0, int(xs.min()) - pad), min(cw, int(xs.max()) + pad + 1)
        rgba = np.concatenate([out_rgb[y_min:y_max, x_min:x_max], alpha[y_min:y_max, x_min:x_max, None]], axis=-1)
        rh, rw = rgba.shape[:2]
        scale = min(1.0, 448.0 / max(rh, rw))
        if scale < 1.0:
            img = Image.fromarray(np.clip(rgba * 255.0 + 0.5, 0, 255).astype(np.uint8), mode='RGBA')
            img = img.resize((max(1, int(rw * scale)), max(1, int(rh * scale))), Image.Resampling.LANCZOS)
            rgba = np.asarray(img, dtype=np.float32) / 255.0
        save_rgba(rgba, out_name)


def build_pbr_tile(src_name, prefix, normal_strength=3.4, dark_rough=0.94, bright_rough=0.64):
    rgb = load_rgb(src_name, (512, 512))
    save_jpg(rgb, f'{prefix}_albedo.jpg', quality=89)
    save_jpg(make_normal_from_albedo(rgb, strength=normal_strength, smooth_r=1.0), f'{prefix}_normal.jpg', quality=86)
    save_gray(make_tile_roughness(rgb, dark_rough, bright_rough), f'{prefix}_rough.jpg')


def main():
    print(f'Building all-biome Hybrid 2.5D Diorama assets -> {OUT_DIR}')

    # 1. Seamless 32:9 Diorama Panoramas (2560x720)
    ug_bg = stitch_ab_seamless(
        load_rgb('ug_bg_a_1797763390717.jpg'),
        load_rgb('ug_bg_b_1797763580715.jpg'),
        overlap_frac=0.10,
    )
    save_jpg(ug_bg, 'ug_bg_panorama.jpg', quality=88)

    castle_bg = stitch_ab_seamless(
        load_rgb('castle_bg_a_1797763456800.jpg'),
        load_rgb('castle_bg_b_1797763555017.jpg'),
        overlap_frac=0.10,
    )
    save_jpg(castle_bg, 'castle_bg_panorama.jpg', quality=88)

    night_bg = stitch_ab_seamless(
        load_rgb('night_bg_a_1797763386809.jpg'),
        load_rgb('night_bg_b_1797763441053.jpg'),
        overlap_frac=0.10,
    )
    save_jpg(night_bg, 'night_bg_panorama.jpg', quality=88)

    snow_bg = stitch_ab_seamless(
        load_rgb('snow_bg_a_1797763402704.jpg'),
        load_rgb('snow_bg_b_1797763462588.jpg'),
        overlap_frac=0.09,
        sky_rows_frac=0.52,
    )
    save_jpg(snow_bg, 'snow_bg_panorama.jpg', quality=88)

    snow_twilight_bg = make_single_seamless_wide(
        load_rgb('snow_twilight_bg_a_1797763387629.jpg'),
        overlap_frac=0.14,
    )
    save_jpg(snow_twilight_bg, 'snow_twilight_bg_panorama.jpg', quality=88)

    ocean_bg = stitch_ab_seamless(
        load_rgb('ocean_bg_a_1797763400589.jpg'),
        load_rgb('ocean_bg_b_1797763455446.jpg'),
        overlap_frac=0.09,
        sky_rows_frac=0.50,
    )
    save_jpg(ocean_bg, 'ocean_bg_panorama.jpg', quality=88)

    dusk_bg = stitch_ab_seamless(
        load_rgb('dusk_bg_a_1797763411563.jpg'),
        load_rgb('dusk_bg_b_1797763484475.jpg'),
        overlap_frac=0.10,
    )
    save_jpg(dusk_bg, 'dusk_bg_panorama.jpg', quality=88)

    # 2. Orthographic 512x512 PBR Masonry Tile Sets (Albedo + Normal + Roughness)
    build_pbr_tile('ug_brick_tile_1797763401816.jpg', 'ug_brick', normal_strength=3.6, dark_rough=0.94, bright_rough=0.66)
    build_pbr_tile('castle_stone_tile_1797763431004.jpg', 'castle_stone', normal_strength=3.8, dark_rough=0.92, bright_rough=0.60)
    build_pbr_tile('night_brick_tile_1797763394419.jpg', 'night_brick', normal_strength=3.4, dark_rough=0.90, bright_rough=0.62)
    build_pbr_tile('snow_brick_tile_1797763411493.jpg', 'snow_brick', normal_strength=3.4, dark_rough=0.88, bright_rough=0.58)

    # 3. Clean RGBA Foreground Props from 2x2 Pure-White Prop Sheet
    extract_2x2_white_props(
        'diorama_biome_props_1797763422974.jpg',
        [
            ((0.02, 0.49, 0.02, 0.49), 'prop_snow_pine.png'),
            ((0.02, 0.49, 0.51, 0.98), 'prop_snow_bush_fence.png'),
            ((0.51, 0.98, 0.02, 0.49), 'prop_crystal_amethyst.png'),
            ((0.51, 0.98, 0.51, 0.98), 'prop_crystal_cyan.png'),
        ],
    )

    total_kb = sum(os.path.getsize(os.path.join(OUT_DIR, f)) for f in os.listdir(OUT_DIR)) / 1024.0
    print(f'DONE: Total diorama assets = {len(os.listdir(OUT_DIR))} files ({total_kb / 1024.0:.2f} MB)')


if __name__ == '__main__':
    main()

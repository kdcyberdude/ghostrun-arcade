"""
Build the Photographic Toybox Miniature Diorama 3D asset kit (v3) in headless Blender 4.0.2.
Features:
  - Clean cubic/triplanar UV coordinates (TEXCOORD_0) on every mesh for real photographic PBR maps!
  - TRUE 24-ray native C++ BVH raytraced hemispherical Ambient Occlusion baked into COLOR_0!
  - Semantic PBR material slots automatically bound to our 13 photographic texture sets in Three.js!
  - All 58 sculpted hero blocks, platforms, pipes, props, trees, corals, gothic arches, caverns & islands!

Run: blender --background --python games/smb/tools/visual3d/build_toybox_kit.py
"""
import bpy
import bmesh
import json
import math
import os
import random
import struct
from mathutils import Vector, Matrix

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'assets3d', 'toybox'))
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_linear(c):
    def f(x):
        return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4
    return (f(c[0]), f(c[1]), f(c[2]))


def make_mat(name, base_color=(1.0, 1.0, 1.0), roughness=0.65, metallic=0.0, coat=0.0, emission=None, emission_strength=0.0, use_vcol=False):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = 0.08
    if emission is not None and emission_strength > 0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_strength
    if use_vcol:
        attr = nt.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Col'
        nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    else:
        bsdf.inputs['Base Color'].default_value = (*base_color, 1.0)
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def shade_smooth(obj):
    if obj.type != 'MESH':
        return
    obj.data.polygons.foreach_set('use_smooth', [True] * len(obj.data.polygons))
    obj.data.update()


def shade_flat(obj):
    if obj.type != 'MESH':
        return
    obj.data.polygons.foreach_set('use_smooth', [False] * len(obj.data.polygons))
    obj.data.update()


# Precomputed 24-sample Fibonacci hemisphere directions for blazing-fast C++ BVH raytraced AO!
def _make_hemi_dirs(n=24):
    dirs = []
    ga = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        # Cosine-weighted elevation: z in [0.12, 0.99]
        u = (i + 0.5) / n
        z = math.sqrt(0.06 + 0.92 * u)
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = i * ga
        dirs.append(Vector((r * math.cos(theta), r * math.sin(theta), z)))
    return dirs


HEMI_DIRS = _make_hemi_dirs(24)


def compute_bvh_ao_for_scene(ao_dist=0.55, ao_strength=0.62, max_verts_full=4500):
    """
    Cast 24 cosine-weighted hemisphere rays per vertex against the ENTIRE scene using Blender's
    native C++ BVH raytracer! Returns dict: obj.name -> list[float] AO multiplier per vertex.
    """
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    scene = bpy.context.scene
    ao_map = {}

    for obj in list(scene.objects):
        if obj.type != 'MESH':
            continue
        mesh = obj.data
        verts = mesh.vertices
        n_verts = len(verts)
        mat_w = obj.matrix_world
        norm_m = mat_w.to_3x3().inverted_safe().transposed()
        # Use 12 rays for huge metaball meshes so total build stays <25 seconds
        dirs = HEMI_DIRS if n_verts <= max_verts_full else HEMI_DIRS[::2]
        inv_n = 1.0 / len(dirs)
        vals = [1.0] * n_verts

        for idx, v in enumerate(verts):
            wp = mat_w @ v.co
            wn = (norm_m @ v.normal).normalized()
            if wn.length < 1e-5:
                continue
            # Build orthonormal tangent basis around wn
            up = Vector((0, 0, 1)) if abs(wn.z) < 0.92 else Vector((1, 0, 0))
            tx = up.cross(wn).normalized()
            ty = wn.cross(tx)
            orig = wp + wn * 0.008
            hits = 0.0
            for d in dirs:
                rd = (tx * d.x + ty * d.y + wn * d.z)
                hit, loc, _hn, _fi, _ho, _hm = scene.ray_cast(deps, orig, rd, distance=ao_dist)
                if hit:
                    # Smooth distance falloff so close crevices darken richly like Cycles AO!
                    dist_frac = (loc - orig).length / ao_dist
                    hits += (1.0 - dist_frac) ** 1.25
            occ = hits * inv_n
            vals[idx] = max(0.32, 1.0 - occ * ao_strength * 1.65)
        ao_map[obj.name] = vals
    return ao_map


def bake_vcol_with_ao(obj, lo_rgb, hi_rgb, z_min, z_max, ao_vals=None, noise_amp=0.02, seed=1):
    """Combine vertical tint gradient + true BVH raytraced AO into linear vertex color attribute 'Col'."""
    mesh = obj.data
    if 'Col' not in mesh.color_attributes:
        mesh.color_attributes.new(name='Col', type='BYTE_COLOR', domain='CORNER')
    col_layer = mesh.color_attributes['Col'].data
    lo = srgb_to_linear(lo_rgb)
    hi = srgb_to_linear(hi_rgb)
    span = max(1e-4, z_max - z_min)
    verts = mesh.vertices
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            co = verts[vi].co
            t = max(0.0, min(1.0, (co.z - z_min) / span))
            t = t * t * (3.0 - 2.0 * t)
            h = math.sin(co.x * 13.7 + co.y * 19.3 + co.z * 7.1 + seed) * 0.5
            ao = ao_vals[vi] if ao_vals is not None else 1.0
            r = max(0.0, min(1.0, (lo[0] + (hi[0] - lo[0]) * t + h * noise_amp) * ao))
            g = max(0.0, min(1.0, (lo[1] + (hi[1] - lo[1]) * t + h * noise_amp) * ao))
            b = max(0.0, min(1.0, (lo[2] + (hi[2] - lo[2]) * t + h * noise_amp) * ao))
            col_layer[li].color = (r, g, b, 1.0)


def apply_ao_only_vcol(obj, ao_vals, tint_rgb=(1.0, 1.0, 1.0)):
    """Bake pure BVH raytraced AO (multiplied by optional uniform tint) into 'Col' so PBR albedo maps shine cleanly!"""
    mesh = obj.data
    if 'Col' not in mesh.color_attributes:
        mesh.color_attributes.new(name='Col', type='BYTE_COLOR', domain='CORNER')
    col_layer = mesh.color_attributes['Col'].data
    t = srgb_to_linear(tint_rgb)
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            ao = ao_vals[vi] if ao_vals is not None else 1.0
            col_layer[li].color = (min(1.0, t[0] * ao), min(1.0, t[1] * ao), min(1.0, t[2] * ao), 1.0)


def export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.55, ao_strength=0.65):
    """
    Pure-Python GLB 2.0 exporter with:
      - Blender Z-up -> glTF Y-up conversion
      - Clean triplanar/box-projected TEXCOORD_0 UVs (for real photographic PBR maps!)
      - Optional automatic scene-wide BVH raytraced AO baked into COLOR_0 for any mesh lacking 'Col'
      - PBR material slots
    """
    if bake_ao:
        ao_map = compute_bvh_ao_for_scene(ao_dist=ao_dist, ao_strength=ao_strength)
        for obj in list(bpy.context.scene.objects):
            if obj.type != 'MESH':
                continue
            mesh = obj.data
            ao_vals = ao_map.get(obj.name)
            if not ao_vals:
                continue
            if 'Col' in mesh.color_attributes:
                # Multiply existing vertex colors (e.g. per-brick tint or foliage gradient) by true BVH raytraced AO!
                c_data = mesh.color_attributes['Col'].data
                for poly in mesh.polygons:
                    for li in poly.loop_indices:
                        vi = mesh.loops[li].vertex_index
                        ao = ao_vals[vi]
                        cc = c_data[li].color
                        c_data[li].color = (cc[0] * ao, cc[1] * ao, cc[2] * ao, cc[3])
            else:
                apply_ao_only_vcol(obj, ao_vals, (1.0, 1.0, 1.0))

    path = os.path.join(OUT_DIR, filename)
    bin_buf = bytearray()
    buffer_views = []
    accessors = []
    materials = []
    mat_index_map = {}
    primitives = []

    def add_buffer_view(raw_bytes, target=34962):
        while len(bin_buf) % 4 != 0:
            bin_buf.append(0)
        offset = len(bin_buf)
        bin_buf.extend(raw_bytes)
        idx = len(buffer_views)
        buffer_views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(raw_bytes), 'target': target})
        return idx

    def get_mat_index(mat):
        key = mat.name if mat else 'Default'
        if key in mat_index_map:
            return mat_index_map[key]
        base = [1.0, 1.0, 1.0, 1.0]
        rough = 0.65
        metal = 0.0
        emissive = [0.0, 0.0, 0.0]
        if mat and mat.use_nodes:
            bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if bsdf:
                if not bsdf.inputs['Base Color'].is_linked:
                    c = bsdf.inputs['Base Color'].default_value
                    base = [float(c[0]), float(c[1]), float(c[2]), float(c[3])]
                rough = float(bsdf.inputs['Roughness'].default_value)
                metal = float(bsdf.inputs['Metallic'].default_value)
                es = float(bsdf.inputs['Emission Strength'].default_value)
                if es > 0.0:
                    ec = bsdf.inputs['Emission Color'].default_value
                    emissive = [float(ec[0]) * es, float(ec[1]) * es, float(ec[2]) * es]
        entry = {
            'name': key,
            'pbrMetallicRoughness': {
                'baseColorFactor': base,
                'metallicFactor': metal,
                'roughnessFactor': rough,
            },
        }
        if any(v > 1e-4 for v in emissive):
            entry['emissiveFactor'] = [min(1.0, v) for v in emissive]
        idx = len(materials)
        materials.append(entry)
        mat_index_map[key] = idx
        return idx

    deps = bpy.context.evaluated_depsgraph_get()
    for obj in list(bpy.context.scene.objects):
        if obj.type != 'MESH':
            continue
        eval_obj = obj.evaluated_get(deps)
        mesh = eval_obj.to_mesh()
        mesh.calc_loop_triangles()
        mat_world = obj.matrix_world
        norm_mat = mat_world.to_3x3().inverted_safe().transposed()
        col_attr = mesh.color_attributes.get('Col')
        col_data = col_attr.data if col_attr else None

        by_slot = {}
        for tri in mesh.loop_triangles:
            by_slot.setdefault(tri.material_index, []).append(tri)

        for slot_idx, tris in by_slot.items():
            mat = mesh.materials[slot_idx] if slot_idx < len(mesh.materials) else None
            m_idx = get_mat_index(mat)
            pos_list = []
            nor_list = []
            uv_list = []
            col_list = []
            min_p = [1e9, 1e9, 1e9]
            max_p = [-1e9, -1e9, -1e9]

            for tri in tris:
                use_smooth = tri.use_smooth
                fn = (norm_mat @ tri.normal).normalized()
                # Dominant axis for distortion-free cubic box UV mapping (in glTF Y-up space!)
                fn_gx, fn_gy, fn_gz = abs(fn.x), abs(fn.z), abs(fn.y)
                axis = 0 if (fn_gx >= fn_gy and fn_gx >= fn_gz) else (1 if fn_gy >= fn_gz else 2)

                for li in tri.loops:
                    vi = mesh.loops[li].vertex_index
                    wp = mat_world @ mesh.vertices[vi].co
                    gx, gy, gz = float(wp.x), float(wp.z), float(-wp.y)
                    pos_list.extend((gx, gy, gz))
                    if gx < min_p[0]: min_p[0] = gx
                    if gy < min_p[1]: min_p[1] = gy
                    if gz < min_p[2]: min_p[2] = gz
                    if gx > max_p[0]: max_p[0] = gx
                    if gy > max_p[1]: max_p[1] = gy
                    if gz > max_p[2]: max_p[2] = gz

                    vn = (norm_mat @ mesh.vertices[vi].normal).normalized() if use_smooth else fn
                    nor_list.extend((float(vn.x), float(vn.z), float(-vn.y)))

                    # Triplanar box UV scaled cleanly by uv_scale
                    if axis == 0:
                        u, v = gz * uv_scale, gy * uv_scale
                    elif axis == 1:
                        u, v = gx * uv_scale, gz * uv_scale
                    else:
                        u, v = gx * uv_scale, gy * uv_scale
                    uv_list.extend((u, v))

                    if col_data is not None:
                        cc = col_data[li].color
                        col_list.extend((float(cc[0]), float(cc[1]), float(cc[2])))

            count = len(pos_list) // 3
            if count == 0:
                continue
            p_bv = add_buffer_view(struct.pack(f'<{len(pos_list)}f', *pos_list))
            p_acc = len(accessors)
            accessors.append({'bufferView': p_bv, 'componentType': 5126, 'count': count, 'type': 'VEC3', 'min': min_p, 'max': max_p})

            n_bv = add_buffer_view(struct.pack(f'<{len(nor_list)}f', *nor_list))
            n_acc = len(accessors)
            accessors.append({'bufferView': n_bv, 'componentType': 5126, 'count': count, 'type': 'VEC3'})

            uv_bv = add_buffer_view(struct.pack(f'<{len(uv_list)}f', *uv_list))
            uv_acc = len(accessors)
            accessors.append({'bufferView': uv_bv, 'componentType': 5126, 'count': count, 'type': 'VEC2'})

            attrs = {'POSITION': p_acc, 'NORMAL': n_acc, 'TEXCOORD_0': uv_acc}
            if col_list:
                c_bv = add_buffer_view(struct.pack(f'<{len(col_list)}f', *col_list))
                c_acc = len(accessors)
                accessors.append({'bufferView': c_bv, 'componentType': 5126, 'count': count, 'type': 'VEC3'})
                attrs['COLOR_0'] = c_acc

            primitives.append({'attributes': attrs, 'material': m_idx})
        eval_obj.to_mesh_clear()

    while len(bin_buf) % 4 != 0:
        bin_buf.append(0)

    gltf = {
        'asset': {'version': '2.0', 'generator': 'GhostRun Toybox Photographic PBR Kit v3'},
        'scene': 0,
        'scenes': [{'nodes': [0]}],
        'nodes': [{'mesh': 0, 'name': filename[:-4]}],
        'meshes': [{'name': filename[:-4], 'primitives': primitives}],
        'materials': materials,
        'accessors': accessors,
        'bufferViews': buffer_views,
        'buffers': [{'byteLength': len(bin_buf)}],
    }
    json_bytes = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    while len(json_bytes) % 4 != 0:
        json_bytes += b' '

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_buf)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total_len))
        f.write(struct.pack('<I4s', len(json_bytes), b'JSON'))
        f.write(json_bytes)
        f.write(struct.pack('<I4s', len(bin_buf), b'BIN\x00'))
        f.write(bin_buf)

    kb = os.path.getsize(path) / 1024.0
    print(f'  exported {filename:30s} ({kb:6.1f} KB)')


def add_beveled_box(bm, center, size, bevel=0.025, segs=2):
    mat = Matrix.Translation(center) @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = ret['verts']
    edges = list({e for v in verts for e in v.link_edges})
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segs, affect='EDGES', clamp_overlap=True)
    return verts


def link_bmesh(name, bm, mat, smooth=True):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if smooth:
        shade_smooth(obj)
    else:
        shade_flat(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


# ---------------------------------------------------------------------------
# 1. SCULPTED BEVELED MASONRY BLOCKS (With Semantic PBR Material Names + BVH AO!)
# ---------------------------------------------------------------------------
def build_masonry_block(filename, mat_name, tint_rgbs, mortar_rgb, roughness=0.72, top_cap=None, moss_tufts=False, seed=7):
    """
    Exact 1x1x1 tile cube: recessed mortar core + real 3D beveled individual bricks
    + continuous lush grass carpet with sculpted 3D grass tufts OR thick pillowy snow drift
    + true 24-ray BVH raytraced contact AO inside every mortar joint & under the grass/snow lip!
    """
    reset_scene()
    rng = random.Random(seed)

    bm_m = bmesh.new()
    if top_cap:
        bmesh.ops.create_cube(bm_m, size=1.0, matrix=Matrix.Translation((0, 0, -0.14)) @ Matrix.Diagonal((0.935, 0.935, 0.70, 1.0)))
    else:
        bmesh.ops.create_cube(bm_m, size=0.935)
    link_bmesh('Mortar', bm_m, make_mat('M_Mortar', srgb_to_linear(mortar_rgb), roughness=0.94), smooth=False)

    bm = bmesh.new()
    rows = 3
    row_h = 1.0 / rows
    gap = 0.025
    thick = 0.075
    face_colors = []

    def push_brick(cx, cy, cz, sx, sy, sz, col_rgb):
        prev_faces = len(bm.faces)
        add_beveled_box(bm, (cx, cy, cz), (sx, sy, sz), bevel=0.024, segs=2)
        lin = srgb_to_linear(col_rgb)
        for _ in range(len(bm.faces) - prev_faces):
            face_colors.append(lin)

    max_row = 2 if top_cap else 3
    for r in range(max_row):
        z0 = -0.5 + r * row_h
        cz = z0 + row_h * 0.5
        bh = row_h - gap
        splits = [(-0.5, 0.0), (0.0, 0.5)] if (r % 2 == 0) else [(-0.5, -0.25), (-0.25, 0.25), (0.25, 0.5)]
        for a, b in splits:
            w = (b - a) - gap
            mid = (a + b) * 0.5
            for sign in (-1, 1):
                c_rgb = rng.choice(tint_rgbs)
                jitter = (rng.random() - 0.5) * 0.009
                push_brick(mid, sign * (0.5 - thick * 0.5 + jitter), cz, w, thick, bh, c_rgb)
                c_rgb2 = rng.choice(tint_rgbs)
                jitter2 = (rng.random() - 0.5) * 0.009
                push_brick(sign * (0.5 - thick * 0.5 + jitter2), mid, cz, thick, w, bh, c_rgb2)

    if not top_cap:
        for i in range(2):
            for j in range(2):
                c_rgb = rng.choice(tint_rgbs)
                push_brick(-0.25 + i * 0.5, -0.25 + j * 0.5, 0.5 - thick * 0.5, 0.5 - gap, 0.5 - gap, thick, c_rgb)

    mesh_b = bpy.data.meshes.new('Bricks')
    bm.to_mesh(mesh_b)
    bm.free()
    mesh_b.color_attributes.new(name='Col', type='BYTE_COLOR', domain='CORNER')
    c_data = mesh_b.color_attributes['Col'].data
    verts = mesh_b.vertices
    for f_idx, poly in enumerate(mesh_b.polygons):
        base = face_colors[f_idx] if f_idx < len(face_colors) else srgb_to_linear(tint_rgbs[0])
        for li in poly.loop_indices:
            vz = verts[mesh_b.loops[li].vertex_index].co.z
            shade = 0.90 + 0.14 * max(0.0, min(1.0, vz + 0.5))
            c_data[li].color = (min(1.0, base[0] * shade), min(1.0, base[1] * shade), min(1.0, base[2] * shade), 1.0)

    obj_b = bpy.data.objects.new('Bricks', mesh_b)
    bpy.context.collection.objects.link(obj_b)
    shade_smooth(obj_b)
    obj_b.data.materials.append(make_mat(mat_name, (1, 1, 1), roughness=roughness, use_vcol=True))

    # Optional tiny sculpted green moss tufts nestled in underwater/underground stone crevices (Photo 2 & Photo 4!)
    if moss_tufts:
        bm_moss = bmesh.new()
        for mx, mz, rad in ((-0.26, 0.15, 0.045), (0.30, -0.17, 0.038), (0.04, 0.48, 0.042)):
            for b in range(3):
                bmesh.ops.create_cone(
                    bm_moss, cap_ends=True, cap_tris=False, segments=5, radius1=rad * 0.65, radius2=0.006, depth=rad * 2.4,
                    matrix=Matrix.Translation((mx + (b - 1) * 0.025, -0.505, mz)) @ Matrix.Rotation(-0.35 + b * 0.35, 4, 'Y')
                )
        link_bmesh('MossTufts', bm_moss, make_mat('M_Foliage', srgb_to_linear((0.36, 0.62, 0.28)), roughness=0.82), smooth=True)

    if top_cap == 'grass':
        # Seamless lush velvety meadow carpet (1.035 wide, zero X seams!) + sculpted 3D grass blades & scalloped fringe (Photo 1!)
        bm_g = bmesh.new()
        bmesh.ops.create_cube(bm_g, size=1.0, matrix=Matrix.Translation((0, 0, 0.355)) @ Matrix.Diagonal((1.035, 1.06, 0.31, 1.0)))
        y_edges = [e for e in bm_g.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 0.5]
        bmesh.ops.bevel(bm_g, geom=y_edges, offset=0.068, segments=3, affect='EDGES', clamp_overlap=True)
        # Sculpted hanging grass scallops along front & back
        for sign in (-1, 1):
            for k in range(6):
                gx = -0.42 + k * 0.168
                drop = 0.14 + (k % 2) * 0.055
                bmesh.ops.create_cone(
                    bm_g, cap_ends=True, cap_tris=False, segments=7,
                    radius1=0.095, radius2=0.012, depth=drop,
                    matrix=Matrix.Translation((gx, sign * 0.515, 0.215 - drop * 0.38)) @ Matrix.Rotation(math.pi, 4, 'X')
                )
        # Tiny backlit 3D grass blade tufts sprouting along front/back upper rim (gives Photo 1's fuzzy carpet silhouette!)
        for tx, ty in ((-0.32, -0.34), (0.18, -0.36), (-0.08, 0.30), (0.36, 0.28)):
            for b in range(3):
                bmesh.ops.create_cone(
                    bm_g, cap_ends=True, cap_tris=False, segments=5, radius1=0.032, radius2=0.005, depth=0.11,
                    matrix=Matrix.Translation((tx + (b - 1) * 0.03, ty, 0.53)) @ Matrix.Rotation((b - 1) * 0.35, 4, 'Y')
                )
        obj_g = link_bmesh('GrassCap', bm_g, None, smooth=True)
        # Neutral-warm gradient (multiplied by grass_felt photographic PBR texture!)
        bake_vcol_with_ao(obj_g, (0.76, 0.86, 0.72), (1.0, 1.0, 0.96), 0.10, 0.58, ao_vals=None, noise_amp=0.015, seed=seed)
        obj_g.data.materials.append(make_mat('M_GrassCap', (1, 1, 1), roughness=0.84, use_vcol=True))

    elif top_cap == 'snow':
        # Thick pure-white billowing marshmallow snow blanket with soft organic front snow overhangs (Photo 3 & Photo 5!)
        bm_s = bmesh.new()
        bmesh.ops.create_cube(bm_s, size=1.0, matrix=Matrix.Translation((0, 0, 0.365)) @ Matrix.Diagonal((1.038, 1.09, 0.32, 1.0)))
        y_edges = [e for e in bm_s.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 0.5]
        bmesh.ops.bevel(bm_s, geom=y_edges, offset=0.115, segments=4, affect='EDGES', clamp_overlap=True)
        for sign in (-1, 1):
            for ix, drop, rad in ((-0.34, 0.20, 0.145), (0.02, 0.16, 0.155), (0.35, 0.22, 0.14)):
                bmesh.ops.create_icosphere(
                    bm_s, subdivisions=2, radius=rad,
                    matrix=Matrix.Translation((ix, sign * 0.495, 0.24 - drop * 0.28)) @ Matrix.Diagonal((1.28, 0.65, 0.85, 1.0))
                )
        obj_s = link_bmesh('SnowCap', bm_s, None, smooth=True)
        bake_vcol_with_ao(obj_s, (0.86, 0.92, 0.99), (1.0, 1.0, 1.0), 0.10, 0.53, ao_vals=None, noise_amp=0.006, seed=seed)
        obj_s.data.materials.append(make_mat('M_SnowCap', (1, 1, 1), roughness=0.54, coat=0.28, use_vcol=True))

    export_glb(filename, uv_scale=1.1, bake_ao=True, ao_dist=0.38, ao_strength=0.72)


# ---------------------------------------------------------------------------
# 2. SCULPTED CARVED STEPPING-STONE HARD BLOCKS
# ---------------------------------------------------------------------------
def build_hard_block(filename, mat_name, outer_rgb, inner_rgb, roughness=0.72):
    reset_scene()
    bm = bmesh.new()
    add_beveled_box(bm, (0, 0, 0), (0.985, 0.985, 0.985), bevel=0.055, segs=3)
    for rot in (
        Matrix.Identity(4), Matrix.Rotation(math.pi, 4, 'Z'),
        Matrix.Rotation(math.pi * 0.5, 4, 'Z'), Matrix.Rotation(-math.pi * 0.5, 4, 'Z'),
        Matrix.Rotation(math.pi * 0.5, 4, 'X'), Matrix.Rotation(-math.pi * 0.5, 4, 'X'),
    ):
        m = rot @ Matrix.Translation((0, -0.49, 0)) @ Matrix.Diagonal((0.72, 0.055, 0.72, 1.0))
        ret = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
        edges = list({e for v in ret['verts'] for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=0.022, segments=2, affect='EDGES', clamp_overlap=True)
    obj = link_bmesh('HardBlock', bm, None, smooth=True)
    bake_vcol_with_ao(obj, inner_rgb, outer_rgb, -0.5, 0.5, ao_vals=None, noise_amp=0.015, seed=17)
    obj.data.materials.append(make_mat(mat_name, (1, 1, 1), roughness=roughness, use_vcol=True))
    export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.35, ao_strength=0.68)


# ---------------------------------------------------------------------------
# 3. MACHINED BRUSHED-GOLD ? BLOCK & RIVETED USED BLOCK
# ---------------------------------------------------------------------------
def build_question_block(filename, is_used=False):
    reset_scene()
    bm_body = bmesh.new()
    add_beveled_box(bm_body, (0, 0, 0), (0.985, 0.985, 0.985), bevel=0.065, segs=3)
    for angle in (0, math.pi * 0.5, math.pi, math.pi * 1.5):
        rot = Matrix.Rotation(angle, 4, 'Z')
        for cx, cz, sx, sz in (
            (0, 0.425, 0.87, 0.068), (0, -0.425, 0.87, 0.068),
            (-0.425, 0, 0.068, 0.87), (0.425, 0, 0.068, 0.87),
        ):
            m = rot @ Matrix.Translation((cx, -0.492, cz)) @ Matrix.Diagonal((sx, 0.026, sz, 1.0))
            ret = bmesh.ops.create_cube(bm_body, size=1.0, matrix=m)
            edges = list({e for v in ret['verts'] for e in v.link_edges})
            bmesh.ops.bevel(bm_body, geom=edges, offset=0.008, segments=1, affect='EDGES', clamp_overlap=True)
        for rx in (-0.34, 0.34):
            for rz in (-0.34, 0.34):
                m = rot @ Matrix.Translation((rx, -0.498, rz)) @ Matrix.Rotation(math.pi / 2, 4, 'X')
                bmesh.ops.create_icosphere(bm_body, subdivisions=2, radius=0.045, matrix=m @ Matrix.Diagonal((1.0, 1.0, 0.55, 1.0)))

    obj_body = link_bmesh('Body', bm_body, None, smooth=True)
    if is_used:
        obj_body.data.materials.append(make_mat('M_Used', srgb_to_linear((0.56, 0.40, 0.28)), roughness=0.48, metallic=0.38))
        export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.28, ao_strength=0.62)
        return

    obj_body.data.materials.append(make_mat('M_Question', srgb_to_linear((0.99, 0.78, 0.22)), roughness=0.22, metallic=0.68, coat=0.35))

    bm_q = bmesh.new()
    q_parts = [
        (0.0, 0.24, 0.36, 0.12),
        (-0.14, 0.14, 0.12, 0.16),
        (0.14, 0.11, 0.12, 0.22),
        (0.05, 0.01, 0.26, 0.11),
        (0.0, -0.08, 0.13, 0.16),
        (0.0, -0.26, 0.13, 0.13),
    ]
    for angle in (0, math.pi * 0.5, math.pi, math.pi * 1.5):
        rot = Matrix.Rotation(angle, 4, 'Z')
        for qx, qz, qw, qh in q_parts:
            m = rot @ Matrix.Translation((qx, -0.506, qz)) @ Matrix.Diagonal((qw, 0.055, qh, 1.0))
            ret = bmesh.ops.create_cube(bm_q, size=1.0, matrix=m)
            edges = list({e for v in ret['verts'] for e in v.link_edges})
            bmesh.ops.bevel(bm_q, geom=edges, offset=0.014, segments=2, affect='EDGES', clamp_overlap=True)
    link_bmesh('Glyph', bm_q, make_mat('M_Glyph', srgb_to_linear((0.99, 0.99, 1.0)), roughness=0.18, metallic=0.0, coat=0.8, emission=(1.0, 0.98, 0.94), emission_strength=0.14), smooth=True)
    export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.28, ao_strength=0.60)


# ---------------------------------------------------------------------------
# 4. SEAMLESS GLOSSY PIPES (Classic Green, Snow-Rimmed Night, Frosted Ice-Pipe for 6-3!)
# ---------------------------------------------------------------------------
def build_pipe(filename, is_top=True, variant='classic'):
    reset_scene()
    bm = bmesh.new()
    segs = 44
    if is_top:
        prof = [
            (0.92, -0.505), (0.92, 0.04), (0.96, 0.06),
            (1.02, 0.10), (1.03, 0.16), (1.03, 0.43), (1.00, 0.48),
            (0.94, 0.50), (0.82, 0.50), (0.78, 0.47), (0.76, 0.40),
            (0.76, -0.45),
        ]
        rings = [[bm.verts.new((r * math.cos(2 * math.pi * i / segs), r * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)] for r, z in prof]
        for k in range(len(rings) - 1):
            for i in range(segs):
                ni = (i + 1) % segs
                bm.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    else:
        rings = [[bm.verts.new((0.92 * math.cos(2 * math.pi * i / segs), 0.92 * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)] for z in (-0.504, 0.0, 0.504)]
        for k in range(len(rings) - 1):
            for i in range(segs):
                ni = (i + 1) % segs
                bm.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    if is_top:
        bm_bore = bmesh.new()
        bmesh.ops.create_circle(bm_bore, cap_ends=True, segments=24, radius=0.77, matrix=Matrix.Translation((0, 0, 0.12)))
        link_bmesh('PipeBore', bm_bore, make_mat('M_PipeBore', srgb_to_linear((0.02, 0.06, 0.03)), roughness=0.95), smooth=False)

    if variant == 'ice':
        # Frosted translucent ice-blue metal pipe with bolted flange collar (Photo 6!)
        mat_p = make_mat('M_PipeIce', srgb_to_linear((0.58, 0.84, 0.88)), roughness=0.22, metallic=0.28, coat=0.90)
        link_bmesh('Pipe', bm, mat_p, smooth=True)
        if is_top:
            bm_fl = bmesh.new()
            for i in range(8):
                a = 2 * math.pi * i / 8.0
                bmesh.ops.create_icosphere(bm_fl, subdivisions=1, radius=0.055, matrix=Matrix.Translation((1.03 * math.cos(a), 1.03 * math.sin(a), 0.28)))
            link_bmesh('IceBolts', bm_fl, make_mat('M_Iron', srgb_to_linear((0.46, 0.56, 0.62)), roughness=0.35, metallic=0.82), smooth=True)
    elif variant == 'snow_day':
        # Soft pastel mint-blue matte-gloss pipe (Photo 5 Snow Day!)
        mat_p = make_mat('M_PipeMint', srgb_to_linear((0.64, 0.86, 0.84)), roughness=0.26, metallic=0.08, coat=0.65)
        link_bmesh('Pipe', bm, mat_p, smooth=True)
    else:
        # Classic emerald lacquered pipe (Photo 1, 2, 3, 4, 7, 8!)
        mat_p = make_mat('M_Pipe', srgb_to_linear((0.18, 0.60, 0.26)), roughness=0.22, metallic=0.10, coat=0.75)
        link_bmesh('Pipe', bm, mat_p, smooth=True)
        if variant == 'snow_night' and is_top:
            # Soft snowy rim draped around lip of green pipe (Photo 3 Snow Night!)
            bm_sr = bmesh.new()
            for i in range(18):
                a = 2 * math.pi * i / 18.0
                rad = 0.13 + 0.03 * math.sin(i * 2.5)
                bmesh.ops.create_icosphere(
                    bm_sr, subdivisions=2, radius=rad,
                    matrix=Matrix.Translation((0.92 * math.cos(a), 0.92 * math.sin(a), 0.49 - 0.04 * (i % 2))) @ Matrix.Diagonal((1.0, 1.0, 0.65, 1.0))
                )
            link_bmesh('PipeSnowRim', bm_sr, make_mat('M_SnowCap', (1, 1, 1), roughness=0.55, coat=0.25), smooth=True)

    # Pure pipe_body skips AO so top/bottom seams remain 100% seamless!
    export_glb(filename, uv_scale=1.0, bake_ao=is_top, ao_dist=0.35, ao_strength=0.52)


# ---------------------------------------------------------------------------
# 5. GLEAMING MACHINED 3D GOLD COIN & ORNATE GILDED CASTLE BATTLE-AXE (Photo 8!)
# ---------------------------------------------------------------------------
def build_coin(filename):
    reset_scene()
    bm = bmesh.new()
    segs = 32
    r_out, r_in = 0.38, 0.29
    prof = [
        (0.0, 0.075), (r_in, 0.075), (r_in + 0.02, 0.105),
        (r_out - 0.02, 0.105), (r_out, 0.075), (r_out, -0.075),
        (r_out - 0.02, -0.105), (r_in + 0.02, -0.105), (r_in, -0.075), (0.0, -0.075),
    ]
    rings = [[bm.verts.new((0, y, 0))] if r == 0.0 else [bm.verts.new((r * math.cos(2 * math.pi * i / segs), y, r * math.sin(2 * math.pi * i / segs))) for i in range(segs)] for r, y in prof]
    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        if len(r0) == 1:
            for i in range(segs): bm.faces.new((r0[0], r1[(i + 1) % segs], r1[i]))
        elif len(r1) == 1:
            for i in range(segs): bm.faces.new((r0[i], r0[(i + 1) % segs], r1[0]))
        else:
            for i in range(segs):
                ni = (i + 1) % segs
                bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
    add_beveled_box(bm, (0, 0, 0), (0.085, 0.21, 0.34), bevel=0.018, segs=2)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    link_bmesh('Coin', bm, make_mat('M_GoldCoin', srgb_to_linear((1.0, 0.80, 0.18)), roughness=0.18, metallic=0.88, coat=0.45), smooth=True)
    export_glb(filename, uv_scale=1.4, bake_ao=True, ao_dist=0.22, ao_strength=0.45)


def build_axe(filename):
    """Ornate gilded double-bladed medieval battle-axe (Photo 8!)."""
    reset_scene()
    # Angled dark walnut handle
    bm_h = bmesh.new()
    tilt = Matrix.Rotation(-0.55, 4, 'Y')
    bmesh.ops.create_cone(bm_h, cap_ends=True, cap_tris=False, segments=12, radius1=0.065, radius2=0.055, depth=1.15, matrix=tilt @ Matrix.Translation((0, 0, 0.05)))
    link_bmesh('AxeHaft', bm_h, make_mat('M_CedarWood', (1, 1, 1), roughness=0.72), smooth=True)
    # Ornate gilded double blades + pommel
    bm_g = bmesh.new()
    bmesh.ops.create_icosphere(bm_g, subdivisions=2, radius=0.095, matrix=tilt @ Matrix.Translation((0, 0, 0.64)))
    bmesh.ops.create_icosphere(bm_g, subdivisions=2, radius=0.09, matrix=tilt @ Matrix.Translation((0, 0, -0.52)))
    for sign in (-1, 1):
        # Flared curved double axe blade
        m = tilt @ Matrix.Translation((sign * 0.24, 0, 0.24)) @ Matrix.Diagonal((0.36, 0.06, 0.44, 1.0))
        ret = bmesh.ops.create_cube(bm_g, size=1.0, matrix=m)
        for v in ret['verts']:
            # Taper inner collar & widen outer edge
            rel_x = abs(v.co.x)
            v.co.z += (v.co.z - 0.24) * 0.25 * rel_x
        edges = list({e for v in ret['verts'] for e in v.link_edges})
        bmesh.ops.bevel(bm_g, geom=edges, offset=0.016, segments=2, affect='EDGES', clamp_overlap=True)
    link_bmesh('AxeGold', bm_g, make_mat('M_GoldAxe', srgb_to_linear((0.96, 0.76, 0.24)), roughness=0.22, metallic=0.86, coat=0.4), smooth=True)
    export_glb(filename, uv_scale=1.2, bake_ao=True, ao_dist=0.35, ao_strength=0.55)


# ---------------------------------------------------------------------------
# 6. WARM WOODEN BRIDGE, BRAIDED ROPE RAIL, BRICK-ARCH PIER, CRATE, PULLEY & FENCES
# ---------------------------------------------------------------------------
def build_bridge(filename):
    """Warm weathered cedar plank bridge deck with chamfered boards & timber side stringers (Photo 7!)."""
    reset_scene()
    bm = bmesh.new()
    for i in range(3):
        px = -0.33 + i * 0.33
        add_beveled_box(bm, (px, 0, 0.38), (0.305, 1.06, 0.21), bevel=0.025, segs=2)
    for sy in (-0.42, 0.42):
        add_beveled_box(bm, (0, sy, 0.16), (1.03, 0.16, 0.22), bevel=0.022, segs=2)
    add_beveled_box(bm, (0, 0, 0.12), (0.20, 0.96, 0.18), bevel=0.02, segs=1)
    link_bmesh('Bridge', bm, make_mat('M_CedarWood', (1, 1, 1), roughness=0.74), smooth=True)
    export_glb(filename, uv_scale=0.95, bake_ao=True, ao_dist=0.38, ao_strength=0.68)


def build_bridge_rail(filename):
    """Chunky weathered timber post wrapped with rope coils + sagging braided hemp ropes (Photo 7!)."""
    reset_scene()
    bm_p = bmesh.new()
    bmesh.ops.create_cone(bm_p, cap_ends=True, cap_tris=False, segments=14, radius1=0.11, radius2=0.10, depth=1.10, matrix=Matrix.Translation((0, 0.38, -0.02)))
    bmesh.ops.create_icosphere(bm_p, subdivisions=2, radius=0.115, matrix=Matrix.Translation((0, 0.38, 0.53)) @ Matrix.Diagonal((1, 1, 0.62, 1)))
    link_bmesh('RailPost', bm_p, make_mat('M_CedarWood', (1, 1, 1), roughness=0.78), smooth=True)

    bm_r = bmesh.new()
    segs_x, segs_c = 12, 10
    for rz_base in (0.34, 0.02):
        rings = []
        for k in range(segs_x + 1):
            t = k / segs_x
            x = -0.51 + t * 1.02
            z = rz_base - 0.10 * math.sin(t * math.pi)
            rad = 0.052 if rz_base > 0.2 else 0.036
            rings.append([bm_r.verts.new((x, 0.38 + rad * math.cos(2 * math.pi * i / segs_c), z + rad * math.sin(2 * math.pi * i / segs_c))) for i in range(segs_c)])
        for k in range(segs_x):
            for i in range(segs_c):
                ni = (i + 1) % segs_c
                bm_r.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
    # Rope lashings wrapped around post!
    for lz in (0.34, 0.02):
        bmesh.ops.create_cone(bm_r, cap_ends=True, cap_tris=False, segments=12, radius1=0.135, radius2=0.135, depth=0.11, matrix=Matrix.Translation((0, 0.38, lz)))
    bmesh.ops.recalc_face_normals(bm_r, faces=bm_r.faces)
    link_bmesh('RailRope', bm_r, make_mat('M_Rope', srgb_to_linear((0.82, 0.70, 0.48)), roughness=0.90), smooth=True)
    export_glb(filename, uv_scale=1.2, bake_ao=True, ao_dist=0.32, ao_strength=0.58)


def build_bridge_pier(filename):
    """Warm terracotta brick-arch ocean bridge pier extending deep into sea and meeting the bridge deck cleanly (Photo 7!)."""
    reset_scene()
    bm_brick = bmesh.new()
    # Deep brick abutment pillars extending from Z = -1.6 up to Z = 3.2 (sits solidly into waves!)
    for sx in (-1.35, 1.35):
        add_beveled_box(bm_brick, (sx, 0, 0.8), (1.32, 1.62, 4.8), bevel=0.05, segs=2)
    add_beveled_box(bm_brick, (0, 0, 2.55), (2.4, 1.56, 0.85), bevel=0.045, segs=2)
    for i in range(9):
        t = (i + 0.5) / 9.0
        ang = t * math.pi
        ax = -math.cos(ang) * 0.92
        az = 1.45 + math.sin(ang) * 0.95
        m = Matrix.Translation((ax, 0, az)) @ Matrix.Rotation(-(ang - math.pi * 0.5), 4, 'Y') @ Matrix.Diagonal((0.36, 1.66, 0.36, 1.0))
        ret = bmesh.ops.create_cube(bm_brick, size=1.0, matrix=m)
        edges = list({e for v in ret['verts'] for e in v.link_edges})
        bmesh.ops.bevel(bm_brick, geom=edges, offset=0.025, segments=1, affect='EDGES', clamp_overlap=True)
    link_bmesh('PierBrick', bm_brick, make_mat('M_TerracottaBrick', (1, 1, 1), roughness=0.74), smooth=True)

    bm_cap = bmesh.new()
    for k in range(4):
        add_beveled_box(bm_cap, (-1.5 + k * 1.0, 0, 3.08), (0.96, 1.76, 0.36), bevel=0.04, segs=2)
    link_bmesh('PierStone', bm_cap, make_mat('M_SnowCobble', srgb_to_linear((0.90, 0.85, 0.74)), roughness=0.78), smooth=True)
    export_glb(filename, uv_scale=0.85, bake_ao=True, ao_dist=0.65, ao_strength=0.68)


def build_crate(filename):
    """Miniature wooden slatted adventure crate with diagonal brace (Photo 6 & Photo 7!)."""
    reset_scene()
    bm = bmesh.new()
    add_beveled_box(bm, (0, 0, 0), (0.90, 0.90, 0.90), bevel=0.03, segs=2)
    for ang in (0, math.pi * 0.5, math.pi, math.pi * 1.5):
        rot = Matrix.Rotation(ang, 4, 'Z')
        for cx, cz, sx, sz in ((0, 0.40, 0.94, 0.12), (0, -0.40, 0.94, 0.12), (-0.40, 0, 0.12, 0.94), (0.40, 0, 0.12, 0.94)):
            add_beveled_box(bm, rot @ Vector((cx, -0.45, cz)), (sx if abs(math.cos(ang)) > 0.5 else 0.08, 0.08 if abs(math.cos(ang)) > 0.5 else sx, sz), bevel=0.012, segs=1)
    link_bmesh('Crate', bm, make_mat('M_CedarWood', (1, 1, 1), roughness=0.76), smooth=True)
    export_glb(filename, uv_scale=1.1, bake_ao=True, ao_dist=0.30, ao_strength=0.62)


def build_pulley(filename):
    """Sculpted wrought-iron spoked pulley wheel + mounting clevis (Photo 6!)."""
    reset_scene()
    bm = bmesh.new()
    # Grooved wheel rim
    segs = 24
    r_w = 0.42
    for i in range(segs):
        a0, a1 = 2 * math.pi * i / segs, 2 * math.pi * (i + 1) / segs
        am = (a0 + a1) * 0.5
        m = Matrix.Translation((r_w * math.cos(am), 0, r_w * math.sin(am))) @ Matrix.Rotation(-am, 4, 'Y') @ Matrix.Diagonal((0.10, 0.16, 0.14, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    # 6 spokes + central axle hub + top mounting bracket
    for k in range(3):
        a = k * math.pi / 3.0
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Rotation(a, 4, 'Y') @ Matrix.Diagonal((0.80, 0.06, 0.065, 1.0)))
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=14, radius1=0.14, radius2=0.14, depth=0.24, matrix=Matrix.Rotation(math.pi * 0.5, 4, 'X'))
    add_beveled_box(bm, (0, 0, 0.36), (0.24, 0.26, 0.38), bevel=0.02, segs=1)
    link_bmesh('Pulley', bm, make_mat('M_Iron', srgb_to_linear((0.30, 0.34, 0.40)), roughness=0.42, metallic=0.82), smooth=True)
    export_glb(filename, uv_scale=1.2, bake_ao=True, ao_dist=0.35, ao_strength=0.60)


def build_fence(filename, style='wood'):
    reset_scene()
    bm = bmesh.new()
    for px in (-0.25, 0.25):
        add_beveled_box(bm, (px, 0, -0.02), (0.16, 0.14, 0.96), bevel=0.025, segs=2)
    for rz in (-0.18, 0.20):
        add_beveled_box(bm, (0, -0.04, rz), (1.02, 0.08, 0.13), bevel=0.018, segs=2)
    if style == 'white':
        # Crisp white-painted snow-day picket fence (Photo 5!)
        link_bmesh('Fence', bm, make_mat('M_SnowCobble', srgb_to_linear((0.94, 0.96, 0.99)), roughness=0.62), smooth=True)
    else:
        link_bmesh('Fence', bm, make_mat('M_CedarWood', (1, 1, 1), roughness=0.78), smooth=True)

    if style in ('snow_wood', 'white'):
        bm_s = bmesh.new()
        for px in (-0.25, 0.25):
            bmesh.ops.create_icosphere(bm_s, subdivisions=2, radius=0.11, matrix=Matrix.Translation((px, 0, 0.48)) @ Matrix.Diagonal((1.05, 0.9, 0.55, 1.0)))
        add_beveled_box(bm_s, (0, -0.04, 0.285), (1.01, 0.11, 0.085), bevel=0.035, segs=2)
        link_bmesh('FenceSnow', bm_s, make_mat('M_SnowCap', (1, 1, 1), roughness=0.55, coat=0.25), smooth=True)

    export_glb(filename, uv_scale=1.1, bake_ao=True, ao_dist=0.32, ao_strength=0.58)


def build_bowser_bridge(filename):
    reset_scene()
    bm = bmesh.new()
    for i in range(2):
        add_beveled_box(bm, (-0.25 + i * 0.50, 0, 0.34), (0.46, 1.05, 0.30), bevel=0.03, segs=2)
    for sy in (-0.46, 0.46):
        add_beveled_box(bm, (0, sy, 0.36), (1.03, 0.10, 0.34), bevel=0.02, segs=2)
    link_bmesh('BowserBridge', bm, make_mat('M_CastleStone', srgb_to_linear((0.52, 0.48, 0.50)), roughness=0.76), smooth=True)
    export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.35, ao_strength=0.65)


# ---------------------------------------------------------------------------
# 7. MUSHROOM PLATFORMS (4-3) & RUSTIC SNOWY TIMBER TREETOP PLATFORMS (Photo 6: 6-3!)
# ---------------------------------------------------------------------------
def build_mushroom_cap(filename, part='mid'):
    reset_scene()
    bm_cap, bm_gill, bm_spot = bmesh.new(), bmesh.new(), bmesh.new()
    if part == 'mid':
        bmesh.ops.create_cube(bm_cap, size=1.0, matrix=Matrix.Translation((0, 0, 0.28)) @ Matrix.Diagonal((1.03, 1.12, 0.44, 1.0)))
        y_edges = [e for e in bm_cap.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 0.5]
        bmesh.ops.bevel(bm_cap, geom=y_edges, offset=0.18, segments=4, affect='EDGES', clamp_overlap=True)
        bmesh.ops.create_cube(bm_gill, size=1.0, matrix=Matrix.Translation((0, 0, 0.04)) @ Matrix.Diagonal((1.02, 0.92, 0.14, 1.0)))
        for sx, sy, sz, rx, ry, rz in ((0.0, -0.52, 0.28, 0.22, 0.08, 0.18), (0.0, 0.52, 0.28, 0.22, 0.08, 0.18), (-0.22, -0.18, 0.48, 0.18, 0.18, 0.06), (0.24, 0.20, 0.48, 0.16, 0.16, 0.06)):
            bmesh.ops.create_icosphere(bm_spot, subdivisions=2, radius=1.0, matrix=Matrix.Translation((sx, sy, sz)) @ Matrix.Diagonal((rx, ry, rz, 1.0)))
    else:
        sign = -1.0 if part == 'left' else 1.0
        bmesh.ops.create_uvsphere(bm_cap, u_segments=24, v_segments=14, radius=0.56, matrix=Matrix.Translation((sign * 0.02, 0, 0.26)) @ Matrix.Diagonal((0.96, 1.02, 0.44, 1.0)))
        bmesh.ops.create_cube(bm_cap, size=1.0, matrix=Matrix.Translation((-sign * 0.26, 0, 0.28)) @ Matrix.Diagonal((0.54, 1.12, 0.44, 1.0)))
        y_edges = [e for e in bm_cap.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 0.25]
        bmesh.ops.bevel(bm_cap, geom=y_edges, offset=0.18, segments=4, affect='EDGES', clamp_overlap=True)
        bmesh.ops.create_cone(bm_gill, cap_ends=True, cap_tris=False, segments=16, radius1=0.44, radius2=0.44, depth=0.14, matrix=Matrix.Translation((0, 0, 0.04)))
        for sx, sy, sz, rx, ry, rz in ((sign * 0.14, -0.49, 0.28, 0.18, 0.09, 0.16), (sign * 0.48, -0.10, 0.26, 0.09, 0.18, 0.15), (sign * 0.05, 0.05, 0.48, 0.18, 0.18, 0.06)):
            bmesh.ops.create_icosphere(bm_spot, subdivisions=2, radius=1.0, matrix=Matrix.Translation((sx, sy, sz)) @ Matrix.Diagonal((rx, ry, rz, 1.0)))

    obj_cap = link_bmesh('MushCap', bm_cap, None, smooth=True)
    bake_vcol_with_ao(obj_cap, (0.70, 0.18, 0.12), (0.94, 0.30, 0.18), 0.04, 0.52, ao_vals=None, noise_amp=0.01, seed=43)
    obj_cap.data.materials.append(make_mat('M_MushCap', (1, 1, 1), roughness=0.30, coat=0.60, use_vcol=True))
    link_bmesh('MushGills', bm_gill, make_mat('M_MushGill', srgb_to_linear((0.92, 0.85, 0.70)), roughness=0.82), smooth=True)
    link_bmesh('MushSpots', bm_spot, make_mat('M_MushSpot', srgb_to_linear((0.99, 0.96, 0.89)), roughness=0.35, coat=0.35), smooth=True)
    export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.30, ao_strength=0.52)


def build_mushroom_stem(filename):
    reset_scene()
    bm = bmesh.new()
    segs = 20
    rings = []
    for k in range(5):
        t = k / 4.0
        z = -0.505 + t * 1.01
        r_b = 0.36 + 0.015 * math.sin(t * math.pi)
        rings.append([bm.verts.new((r_b * (1.0 + 0.04 * math.cos(2 * math.pi * i / segs * 6.0)) * math.cos(2 * math.pi * i / segs),
                                    r_b * (1.0 + 0.04 * math.cos(2 * math.pi * i / segs * 6.0)) * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)])
    for k in range(4):
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    link_bmesh('MushStem', bm, make_mat('M_MushStem', srgb_to_linear((0.93, 0.87, 0.74)), roughness=0.74), smooth=True)
    export_glb(filename, uv_scale=1.0, bake_ao=False)


def build_treetop_platform(filename, part='mid', snow=False):
    """
    Photo 6 (`6-3` Frosty Treetops!) when snow=True:
      Rustic thick snow-draped wooden timber plank platform with carved log cross-beams, wooden pegs,
      and a tiny warm glowing hanging lantern on end caps!
    Overworld when snow=False:
      Lush scalloped storybook foliage canopy platform with warm timber underside!
    """
    reset_scene()
    if snow:
        # Rustic carved cedar timber deck (Z = 0.04 .. 0.38) + pillowy snow blanket draped on top (Z = 0.34 .. 0.53)!
        bm_w = bmesh.new()
        bm_s = bmesh.new()
        if part == 'mid':
            for py in (-0.34, 0.0, 0.34):
                add_beveled_box(bm_w, (0, py, 0.22), (1.03, 0.32, 0.28), bevel=0.032, segs=2)
            # Round cross-log joist underneath
            bmesh.ops.create_cone(bm_w, cap_ends=True, cap_tris=False, segments=12, radius1=0.14, radius2=0.14, depth=1.12, matrix=Matrix.Translation((0, 0, 0.06)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X'))
            # Thick snow drift blanket spanning across timber
            bmesh.ops.create_cube(bm_s, size=1.0, matrix=Matrix.Translation((0, 0, 0.43)) @ Matrix.Diagonal((1.04, 1.12, 0.19, 1.0)))
            y_edges = [e for e in bm_s.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 0.5]
            bmesh.ops.bevel(bm_s, geom=y_edges, offset=0.075, segments=3, affect='EDGES', clamp_overlap=True)
            for sign in (-1, 1):
                for ix in (-0.28, 0.18):
                    bmesh.ops.create_icosphere(bm_s, subdivisions=2, radius=0.125, matrix=Matrix.Translation((ix, sign * 0.50, 0.34)) @ Matrix.Diagonal((1.3, 0.65, 0.78, 1.0)))
        else:
            sign = -1.0 if part == 'left' else 1.0
            for py in (-0.34, 0.0, 0.34):
                add_beveled_box(bm_w, (-sign * 0.04, py, 0.22), (0.96, 0.32, 0.28), bevel=0.04, segs=2)
            # End-grain carved timber bolt caps & hanging iron lantern!
            bmesh.ops.create_cone(bm_w, cap_ends=True, cap_tris=False, segments=12, radius1=0.14, radius2=0.14, depth=1.12, matrix=Matrix.Translation((0, 0, 0.06)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X'))
            add_beveled_box(bm_s, (-sign * 0.03, 0, 0.43), (0.98, 1.12, 0.19), bevel=0.075, segs=3)
            # Cute glowing miniature winter lantern dangling under platform overhang (Photo 6!)
            bm_li = bmesh.new()
            bmesh.ops.create_cone(bm_li, cap_ends=True, cap_tris=False, segments=8, radius1=0.02, radius2=0.02, depth=0.35, matrix=Matrix.Translation((sign * 0.24, -0.35, -0.10)))
            bmesh.ops.create_cone(bm_li, cap_ends=True, cap_tris=False, segments=8, radius1=0.12, radius2=0.04, depth=0.09, matrix=Matrix.Translation((sign * 0.24, -0.35, -0.24)))
            bmesh.ops.create_cone(bm_li, cap_ends=True, cap_tris=False, segments=8, radius1=0.09, radius2=0.10, depth=0.06, matrix=Matrix.Translation((sign * 0.24, -0.35, -0.45)))
            link_bmesh('LanternIron', bm_li, make_mat('M_Iron', srgb_to_linear((0.18, 0.20, 0.24)), roughness=0.45, metallic=0.85), smooth=True)
            bm_lg = bmesh.new()
            bmesh.ops.create_cone(bm_lg, cap_ends=True, cap_tris=False, segments=10, radius1=0.08, radius2=0.08, depth=0.18, matrix=Matrix.Translation((sign * 0.24, -0.35, -0.35)))
            link_bmesh('LanternGlow', bm_lg, make_mat('M_LanternGlow', srgb_to_linear((1.0, 0.90, 0.60)), roughness=0.15, emission=(1.0, 0.78, 0.34), emission_strength=3.5), smooth=True)

        link_bmesh('TimberDeck', bm_w, make_mat('M_CedarWood', (1, 1, 1), roughness=0.76), smooth=True)
        link_bmesh('SnowBlanket', bm_s, make_mat('M_SnowCap', (1, 1, 1), roughness=0.54, coat=0.28), smooth=True)
        export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.36, ao_strength=0.65)
        return

    bm_top, bm_under = bmesh.new(), bmesh.new()
    if part == 'mid':
        bmesh.ops.create_cube(bm_top, size=1.0, matrix=Matrix.Translation((0, 0, 0.30)) @ Matrix.Diagonal((1.035, 1.14, 0.42, 1.0)))
        y_edges = [e for e in bm_top.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 0.5]
        bmesh.ops.bevel(bm_top, geom=y_edges, offset=0.14, segments=4, affect='EDGES', clamp_overlap=True)
        for sign in (-1, 1):
            for ix in (-0.30, 0.05, 0.34):
                bmesh.ops.create_icosphere(bm_top, subdivisions=2, radius=0.16, matrix=Matrix.Translation((ix, sign * 0.50, 0.18)) @ Matrix.Diagonal((1.2, 0.65, 0.85, 1.0)))
        bmesh.ops.create_cube(bm_under, size=1.0, matrix=Matrix.Translation((0, 0, 0.04)) @ Matrix.Diagonal((1.02, 0.84, 0.16, 1.0)))
    else:
        sign = -1.0 if part == 'left' else 1.0
        bmesh.ops.create_icosphere(bm_top, subdivisions=3, radius=0.54, matrix=Matrix.Translation((sign * 0.04, 0, 0.28)) @ Matrix.Diagonal((0.96, 1.05, 0.42, 1.0)))
        bmesh.ops.create_cube(bm_top, size=1.0, matrix=Matrix.Translation((-sign * 0.26, 0, 0.30)) @ Matrix.Diagonal((0.54, 1.14, 0.42, 1.0)))
        y_edges = [e for e in bm_top.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 0.25]
        bmesh.ops.bevel(bm_top, geom=y_edges, offset=0.14, segments=4, affect='EDGES', clamp_overlap=True)
        bmesh.ops.create_cone(bm_under, cap_ends=True, cap_tris=False, segments=16, radius1=0.40, radius2=0.40, depth=0.16, matrix=Matrix.Translation((0, 0, 0.04)))

    obj_t = link_bmesh('TreePlatTop', bm_top, None, smooth=True)
    bake_vcol_with_ao(obj_t, (0.76, 0.84, 0.74), (1.0, 1.0, 0.96), 0.06, 0.52, ao_vals=None, noise_amp=0.015, seed=63)
    obj_t.data.materials.append(make_mat('M_LeafPlat', (1, 1, 1), roughness=0.78, use_vcol=True))
    link_bmesh('TreePlatUnder', bm_under, make_mat('M_Bark', (1, 1, 1), roughness=0.88), smooth=True)
    export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.35, ao_strength=0.60)


def build_trunk(filename):
    """Organic fissured gnarled tree trunk column (seamless vertical repeat + real bark PBR!)."""
    reset_scene()
    bm = bmesh.new()
    segs = 20
    rings = []
    for k in range(5):
        z = -0.505 + (k / 4.0) * 1.01
        ring = []
        for i in range(segs):
            a = 2 * math.pi * i / segs
            flute = 1.0 + 0.08 * math.cos(a * 7.0) + 0.04 * math.sin(a * 3.0)
            r = 0.36 * flute
            ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), z)))
        rings.append(ring)
    for k in range(4):
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    link_bmesh('Trunk', bm, make_mat('M_TrunkBark', (1, 1, 1), roughness=0.88), smooth=True)
    export_glb(filename, uv_scale=0.95, bake_ao=False)


# ---------------------------------------------------------------------------
# 8. PLUMP COTTON-BALL CUMULUS CLOUD (Photo 1, 5, 7!)
# ---------------------------------------------------------------------------
def build_cloud(filename):
    reset_scene()
    mb = bpy.data.metaballs.new('CloudMB')
    mb.resolution = 0.08
    mb.threshold = 0.6
    mb_obj = bpy.data.objects.new('CloudMB', mb)
    bpy.context.collection.objects.link(mb_obj)

    puffs = [
        (0.0, 0.0, 0.86, 0.68),
        (-0.52, 0.05, 0.54, 0.53),
        (0.54, -0.04, 0.56, 0.53),
        (-0.92, 0.02, 0.35, 0.39),
        (0.94, -0.02, 0.35, 0.39),
        (-0.22, 0.22, 0.68, 0.47),
        (0.24, -0.20, 0.66, 0.47),
        (0.0, -0.22, 0.46, 0.47),
        (0.0, 0.22, 0.46, 0.47),
    ]
    for x, y, z, rad in puffs:
        el = mb.elements.new(type='BALL')
        el.co = (x, y, z)
        el.radius = rad

    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(mb_obj.evaluated_get(deps))
    bpy.data.objects.remove(mb_obj, do_unlink=True)
    bpy.data.metaballs.remove(mb)

    for v in mesh.vertices:
        if v.co.z < 0.08:
            v.co.z = 0.08 + (v.co.z - 0.08) * 0.26

    obj = bpy.data.objects.new('Cloud', mesh)
    bpy.context.collection.objects.link(obj)
    shade_smooth(obj)
    bake_vcol_with_ao(obj, (0.86, 0.92, 0.99), (1.0, 1.0, 1.0), 0.05, 1.42, ao_vals=None, noise_amp=0.0, seed=3)
    obj.data.materials.append(make_mat('M_Cloud', (1, 1, 1), roughness=0.90, emission=(0.88, 0.94, 1.0), emission_strength=0.18, use_vcol=True))
    export_glb(filename, uv_scale=0.6, bake_ao=True, ao_dist=0.55, ao_strength=0.28)


# ---------------------------------------------------------------------------
# 9. STORYBOOK ROUND TREE WITH VISIBLE BRANCH FORKS (Photo 1!), SNOW PINE (Photo 3/5/6!), BUSH
# ---------------------------------------------------------------------------
def build_round_tree(filename):
    """Photo 1 storybook tree: flared fissured bark trunk + visible diverging branches + plush multi-lobe leaf crown!"""
    reset_scene()
    bm_t = bmesh.new()
    segs = 14
    rings = []
    for k in range(9):
        t = k / 8.0
        z = t * 1.48
        base_r = 0.25 * (1.0 - t * 0.42) + 0.16 * math.exp(-t * 4.5)
        rings.append([bm_t.verts.new((base_r * (1.0 + 0.18 * math.cos(2 * math.pi * i / segs * 5.0) * (1.0 - t)) * math.cos(2 * math.pi * i / segs),
                                      base_r * (1.0 + 0.18 * math.cos(2 * math.pi * i / segs * 5.0) * (1.0 - t)) * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)])
    for k in range(len(rings) - 1):
        for i in range(segs):
            ni = (i + 1) % segs
            bm_t.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
    # 3 visible wooden fork branches reaching into the canopy (exact signature detail from Photo 1!)
    for ang, lean in ((0.4, 0.62), (2.5, 0.58), (4.6, 0.55)):
        m_br = Matrix.Translation((0, 0, 1.12)) @ Matrix.Rotation(ang, 4, 'Z') @ Matrix.Rotation(lean, 4, 'Y') @ Matrix.Translation((0, 0, 0.34))
        bmesh.ops.create_cone(bm_t, cap_ends=True, cap_tris=False, segments=10, radius1=0.11, radius2=0.06, depth=0.72, matrix=m_br)
    bmesh.ops.recalc_face_normals(bm_t, faces=bm_t.faces)
    link_bmesh('Trunk', bm_t, make_mat('M_Bark', (1, 1, 1), roughness=0.88), smooth=True)

    mb = bpy.data.metaballs.new('CrownMB')
    mb.resolution = 0.08
    mb.threshold = 0.62
    mb_obj = bpy.data.objects.new('CrownMB', mb)
    bpy.context.collection.objects.link(mb_obj)

    lobes = [(0.0, 0.0, 2.34, 0.64), (0.0, 0.0, 1.78, 0.68)]
    for i in range(8):
        a = 2 * math.pi * i / 8.0 + 0.2
        lobes.append((0.72 * math.cos(a), 0.66 * math.sin(a), 1.66 + 0.08 * math.sin(i * 2.1), 0.47 + 0.05 * (i % 2)))
    for i in range(6):
        a = 2 * math.pi * i / 6.0 + 0.55
        lobes.append((0.48 * math.cos(a), 0.46 * math.sin(a), 2.12 + 0.06 * math.cos(i * 1.7), 0.44))
    lobes.append((0.15, -0.12, 2.58, 0.40))
    lobes.append((-0.16, 0.11, 2.52, 0.38))

    for x, y, z, rad in lobes:
        el = mb.elements.new(type='BALL')
        el.co = (x, y, z)
        el.radius = rad

    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mesh_c = bpy.data.meshes.new_from_object(mb_obj.evaluated_get(deps))
    bpy.data.objects.remove(mb_obj, do_unlink=True)
    bpy.data.metaballs.remove(mb)

    obj_c = bpy.data.objects.new('Crown', mesh_c)
    bpy.context.collection.objects.link(obj_c)
    shade_smooth(obj_c)
    bake_vcol_with_ao(obj_c, (0.64, 0.78, 0.64), (1.0, 1.0, 0.95), 1.25, 2.95, ao_vals=None, noise_amp=0.02, seed=19)
    obj_c.data.materials.append(make_mat('M_Foliage', (1, 1, 1), roughness=0.78, use_vcol=True))
    export_glb(filename, uv_scale=0.85, bake_ao=True, ao_dist=0.85, ao_strength=0.68)


def build_snow_pine(filename):
    """Photo 3, 5, 6 lush 4-tier snow-draped alpine spruce with fissured bark trunk!"""
    reset_scene()
    bm_t = bmesh.new()
    bmesh.ops.create_cone(bm_t, cap_ends=True, cap_tris=False, segments=12, radius1=0.22, radius2=0.10, depth=1.5, matrix=Matrix.Translation((0, 0, 0.75)))
    link_bmesh('Trunk', bm_t, make_mat('M_PineBark', (1, 1, 1), roughness=0.88), smooth=True)

    tiers = [(0.75, 1.12, 0.88, 10), (1.35, 0.90, 0.84, 9), (1.92, 0.66, 0.78, 8), (2.44, 0.42, 0.68, 7)]
    bm_p, bm_s = bmesh.new(), bmesh.new()
    for base_z, rad, h, petals in tiers:
        segs = petals * 3
        rings_p, rings_s = [], []
        for k in range(6):
            t = k / 5.0
            z = base_z + t * h
            r_cur = rad * (1.0 - t * 0.90)
            rp, rs = [], []
            for i in range(segs):
                a = 2 * math.pi * i / segs
                scallop = 1.0 + (0.20 * math.cos(a * petals)) * (1.0 - t * 0.65)
                droop = -0.12 * (1.0 - t) * max(0.0, math.cos(a * petals))
                rp.append(bm_p.verts.new((r_cur * scallop * math.cos(a), r_cur * scallop * math.sin(a), z + droop)))
                if k >= 2:
                    st = (k - 2) / 3.0
                    sr = r_cur * scallop + 0.05 * (1.0 - st * 0.5)
                    sz = z + droop + 0.08 + 0.045 * (1.0 - st)
                    rs.append(bm_s.verts.new((sr * math.cos(a), sr * math.sin(a), sz)))
            rings_p.append(rp)
            if rs: rings_s.append(rs)
        for k in range(len(rings_p) - 1):
            for i in range(segs):
                ni = (i + 1) % segs
                bm_p.faces.new((rings_p[k][i], rings_p[k][ni], rings_p[k + 1][ni], rings_p[k + 1][i]))
        cb = bm_p.verts.new((0, 0, base_z + 0.08))
        for i in range(segs): bm_p.faces.new((rings_p[0][(i + 1) % segs], rings_p[0][i], cb))
        for k in range(len(rings_s) - 1):
            for i in range(segs):
                ni = (i + 1) % segs
                bm_s.faces.new((rings_s[k][i], rings_s[k][ni], rings_s[k + 1][ni], rings_s[k + 1][i]))
        tip = bm_s.verts.new((0, 0, base_z + h + 0.14))
        for i in range(segs): bm_s.faces.new((rings_s[-1][i], rings_s[-1][(i + 1) % segs], tip))

    bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces)
    obj_p = link_bmesh('Pine', bm_p, None, smooth=True)
    bake_vcol_with_ao(obj_p, (0.14, 0.34, 0.28), (0.28, 0.56, 0.42), 0.70, 3.15, ao_vals=None, noise_amp=0.015, seed=29)
    obj_p.data.materials.append(make_mat('M_PineNeedles', (1, 1, 1), roughness=0.82, use_vcol=True))

    bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
    obj_s = link_bmesh('PineSnow', bm_s, None, smooth=True)
    bake_vcol_with_ao(obj_s, (0.86, 0.93, 0.99), (1.0, 1.0, 1.0), 0.95, 3.25, ao_vals=None, noise_amp=0.008, seed=31)
    obj_s.data.materials.append(make_mat('M_PineSnow', (1, 1, 1), roughness=0.55, coat=0.25, use_vcol=True))
    export_glb(filename, uv_scale=0.9, bake_ao=True, ao_dist=0.75, ao_strength=0.62)


def build_bush(filename, snow=False):
    reset_scene()
    mb = bpy.data.metaballs.new('BushMB')
    mb.resolution = 0.065
    mb.threshold = 0.6
    mb_obj = bpy.data.objects.new('BushMB', mb)
    bpy.context.collection.objects.link(mb_obj)

    for x, y, z, rad in (
        (0.0, 0.0, 0.58, 0.52), (-0.42, 0.06, 0.40, 0.42), (0.42, -0.05, 0.42, 0.42),
        (-0.68, -0.02, 0.26, 0.32), (0.68, 0.03, 0.26, 0.32),
        (-0.20, -0.24, 0.44, 0.36), (0.22, 0.22, 0.44, 0.36),
        (0.0, -0.26, 0.30, 0.34), (0.0, 0.26, 0.30, 0.34),
    ):
        el = mb.elements.new(type='BALL')
        el.co = (x, y, z)
        el.radius = rad

    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(mb_obj.evaluated_get(deps))
    bpy.data.objects.remove(mb_obj, do_unlink=True)
    bpy.data.metaballs.remove(mb)
    for v in mesh.vertices:
        if v.co.z < 0.0: v.co.z = 0.0

    obj = bpy.data.objects.new('Bush', mesh)
    bpy.context.collection.objects.link(obj)
    shade_smooth(obj)
    if snow:
        bake_vcol_with_ao(obj, (0.22, 0.44, 0.38), (0.97, 0.99, 1.0), 0.0, 1.05, ao_vals=None, noise_amp=0.01, seed=41)
        obj.data.materials.append(make_mat('M_PineSnow', (1, 1, 1), roughness=0.65, use_vcol=True))
    else:
        bake_vcol_with_ao(obj, (0.64, 0.78, 0.64), (1.0, 1.0, 0.94), 0.0, 1.05, ao_vals=None, noise_amp=0.015, seed=41)
        obj.data.materials.append(make_mat('M_Bush', (1, 1, 1), roughness=0.80, use_vcol=True))
    export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.55, ao_strength=0.62)


# ---------------------------------------------------------------------------
# 10. UNDERWATER REEF ASSETS (Corals, Brain Coral, Tube Sponges, 3D Wavy Kelp, Layered Reef Cliff!)
# ---------------------------------------------------------------------------
def build_coral_branch(filename, coral_color=None):
    reset_scene()
    mb = bpy.data.metaballs.new('CoralMB')
    mb.resolution = 0.052
    mb.threshold = 0.62
    mb_obj = bpy.data.objects.new('CoralMB', mb)
    bpy.context.collection.objects.link(mb_obj)

    branches = [
        [(0, 0, 0.08, 0.22), (0.04, 0, 0.34, 0.16), (0.16, 0.02, 0.62, 0.13), (0.30, 0.05, 0.90, 0.11), (0.38, 0.06, 1.14, 0.09)],
        [(0.04, 0, 0.34, 0.16), (-0.14, -0.04, 0.64, 0.13), (-0.32, -0.06, 0.92, 0.11), (-0.40, -0.08, 1.16, 0.09)],
        [(0.16, 0.02, 0.62, 0.125), (0.04, -0.08, 0.90, 0.10), (-0.02, -0.10, 1.14, 0.085)],
        [(-0.08, 0.06, 0.26, 0.15), (-0.36, 0.12, 0.54, 0.12), (-0.54, 0.16, 0.80, 0.095)],
        [(0.10, -0.06, 0.26, 0.14), (0.38, -0.12, 0.52, 0.12), (0.56, -0.16, 0.76, 0.095)],
    ]
    for path in branches:
        for i in range(len(path) - 1):
            p0, p1 = path[i], path[i + 1]
            for s in range(4):
                t = s / 3.0
                el = mb.elements.new(type='BALL')
                el.co = (p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t, p0[2] + (p1[2] - p0[2]) * t)
                el.radius = p0[3] + (p1[3] - p0[3]) * t

    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(mb_obj.evaluated_get(deps))
    bpy.data.objects.remove(mb_obj, do_unlink=True)
    bpy.data.metaballs.remove(mb)

    obj = bpy.data.objects.new('CoralBranch', mesh)
    bpy.context.collection.objects.link(obj)
    shade_smooth(obj)
    if coral_color:
        bake_vcol_with_ao(obj, coral_color[0], coral_color[1], 0.0, 1.18, ao_vals=None, noise_amp=0.015, seed=55)
    else:
        bake_vcol_with_ao(obj, (0.76, 0.76, 0.80), (1.0, 1.0, 1.0), 0.0, 1.18, ao_vals=None, noise_amp=0.015, seed=55)
    obj.data.materials.append(make_mat('M_Coral', (1, 1, 1), roughness=0.48, coat=0.25, use_vcol=True))
    export_glb(filename, uv_scale=1.2, bake_ao=True, ao_dist=0.45, ao_strength=0.58)


def build_coral_tubes(filename):
    reset_scene()
    bm = bmesh.new()
    for tx, ty, th, tr, tilt in ((0.0, 0.0, 0.90, 0.17, 0.05), (-0.25, 0.08, 0.68, 0.15, -0.16), (0.25, -0.06, 0.74, 0.15, 0.14), (-0.12, -0.18, 0.52, 0.13, -0.08), (0.14, 0.18, 0.56, 0.13, 0.12)):
        prof = [(tr * 0.78, 0.0), (tr * 1.12, th * 0.45), (tr * 1.05, th * 0.92), (tr * 0.88, th), (tr * 0.64, th * 0.96), (tr * 0.56, th * 0.72)]
        segs = 14
        rot = Matrix.Translation((tx, ty, 0)) @ Matrix.Rotation(tilt, 4, 'Y')
        rings = [[bm.verts.new(rot @ Vector((r * math.cos(2 * math.pi * i / segs), r * math.sin(2 * math.pi * i / segs), z))) for i in range(segs)] for r, z in prof]
        for k in range(len(rings) - 1):
            for i in range(segs):
                ni = (i + 1) % segs
                bm.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = link_bmesh('CoralTubes', bm, None, smooth=True)
    bake_vcol_with_ao(obj, (0.72, 0.74, 0.78), (1.0, 1.0, 1.0), 0.0, 0.92, ao_vals=None, noise_amp=0.015, seed=61)
    obj.data.materials.append(make_mat('M_CoralTubes', (1, 1, 1), roughness=0.50, use_vcol=True))
    export_glb(filename, uv_scale=1.2, bake_ao=True, ao_dist=0.45, ao_strength=0.62)


def build_coral_brain(filename):
    """Plump sculpted rosette/brain coral cushion cluster (Photo 2 foreground reef accent!)."""
    reset_scene()
    bm = bmesh.new()
    for cx, cy, rx, ry, rz in ((0.0, 0.0, 0.54, 0.46, 0.40), (-0.42, 0.15, 0.34, 0.30, 0.28), (0.44, -0.10, 0.36, 0.32, 0.30)):
        ret = bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
        for v in ret['verts']:
            w = 1.0 + 0.08 * math.sin(v.co.x * 9.0 + v.co.z * 7.0) * math.cos(v.co.y * 9.0)
            v.co = Vector((cx + v.co.x * rx * w, cy + v.co.y * ry * w, max(0.0, (v.co.z * 0.5 + 0.5) * rz * w)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = link_bmesh('CoralBrain', bm, None, smooth=True)
    bake_vcol_with_ao(obj, (0.72, 0.72, 0.76), (1.0, 1.0, 1.0), 0.0, 0.45, ao_vals=None, noise_amp=0.015, seed=62)
    obj.data.materials.append(make_mat('M_Coral', (1, 1, 1), roughness=0.46, coat=0.25, use_vcol=True))
    export_glb(filename, uv_scale=1.4, bake_ao=True, ao_dist=0.35, ao_strength=0.60)


def build_kelp_cluster(filename):
    reset_scene()
    bm = bmesh.new()
    for fx, fy, fh, fw, yaw, wave_dir in (
        (0.0, 0.0, 2.7, 0.25, 0.0, 0.20), (-0.24, 0.08, 2.1, 0.21, 0.9, -0.24),
        (0.26, -0.06, 2.3, 0.22, 2.1, 0.22), (-0.10, -0.18, 1.65, 0.19, 3.8, -0.16), (0.16, 0.16, 1.85, 0.20, 5.1, 0.18),
    ):
        segs_z = 14
        rot = Matrix.Translation((fx, fy, 0)) @ Matrix.Rotation(yaw, 4, 'Z')
        rings = []
        for k in range(segs_z + 1):
            t = k / segs_z
            z = t * fh
            w = fw * (0.30 + 0.92 * math.sin(math.pow(t, 0.75) * math.pi))
            th = 0.032 * (1.0 - 0.5 * t)
            cx = wave_dir * math.sin(t * math.pi * 2.2) * (0.3 + t)
            cy = 0.09 * math.cos(t * math.pi * 1.8)
            rings.append([bm.verts.new(rot @ Vector((cx + px, cy + py, z))) for px, py in ((-w, -th), (0, -th * 1.5), (w, -th), (w, th), (0, th * 1.5), (-w, th))])
        for k in range(segs_z):
            for i in range(6):
                ni = (i + 1) % 6
                bm.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = link_bmesh('KelpCluster', bm, None, smooth=True)
    bake_vcol_with_ao(obj, (0.16, 0.44, 0.24), (0.44, 0.78, 0.34), 0.0, 2.7, ao_vals=None, noise_amp=0.015, seed=22)
    obj.data.materials.append(make_mat('M_Kelp', (1, 1, 1), roughness=0.42, coat=0.30, use_vcol=True))
    export_glb(filename, uv_scale=0.9, bake_ao=True, ao_dist=0.55, ao_strength=0.48)


def build_reef_rock(filename):
    """Layered flat-topped terraced sandstone reef cliffs (Photo 2!)."""
    reset_scene()
    mb = bpy.data.metaballs.new('ReefMB')
    mb.resolution = 0.16
    mb.threshold = 0.6
    mb_obj = bpy.data.objects.new('ReefMB', mb)
    bpy.context.collection.objects.link(mb_obj)
    for x, y, z, rad in (
        (0.0, 0.0, 0.9, 1.8), (-1.7, 0.2, 0.7, 1.45), (1.7, -0.2, 0.85, 1.45),
        (-0.8, 0.4, 2.0, 1.25), (0.9, -0.3, 1.85, 1.2), (0.0, 0.0, 2.75, 1.05),
    ):
        el = mb.elements.new(type='BALL')
        el.co = (x, y, z)
        el.radius = rad
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(mb_obj.evaluated_get(deps))
    bpy.data.objects.remove(mb_obj, do_unlink=True)
    bpy.data.metaballs.remove(mb)
    for v in mesh.vertices:
        # Stratified reef ledges
        v.co.z = max(0.0, v.co.z + 0.11 * math.sin(v.co.z * 3.4))
    obj = bpy.data.objects.new('ReefRock', mesh)
    bpy.context.collection.objects.link(obj)
    shade_smooth(obj)
    bake_vcol_with_ao(obj, (0.28, 0.56, 0.68), (0.58, 0.82, 0.86), 0.0, 3.4, ao_vals=None, noise_amp=0.02, seed=24)
    obj.data.materials.append(make_mat('M_ReefRock', (1, 1, 1), roughness=0.84, use_vcol=True))
    export_glb(filename, uv_scale=0.55, bake_ao=True, ao_dist=1.1, ao_strength=0.62)


# ---------------------------------------------------------------------------
# 11. GOTHIC CATHEDRAL VAULTED CASTLE BAY + BASALT ROCKS (Photo 8!)
# ---------------------------------------------------------------------------
def build_castle_arch(filename):
    """Photo 8 vaulted Gothic cathedral stone bay in cool weathered charcoal-slate ashlar with ribbed arches & battlements!"""
    reset_scene()
    bm = bmesh.new()
    span, col_h = 7.5, 5.6
    half = span * 0.5

    for sx in (-half, half):
        add_beveled_box(bm, (sx, 0, 0.75), (1.92, 1.92, 1.50), bevel=0.07, segs=2)
        for c in range(4):
            add_beveled_box(bm, (sx, 0, 1.50 + c * 1.02 + 0.51), (1.42, 1.42, 0.99), bevel=0.045, segs=2)
        add_beveled_box(bm, (sx, 0, col_h + 0.18), (1.76, 1.76, 0.36), bevel=0.055, segs=2)
        add_beveled_box(bm, (sx, 0, col_h + 0.48), (1.98, 1.98, 0.28), bevel=0.05, segs=2)

    arch_base = col_h + 0.62
    arch_rx, arch_rz = half - 0.60, 3.05
    n_vous = 15
    for i in range(n_vous):
        t = (i + 0.5) / n_vous
        ang = t * math.pi
        x = -math.cos(ang) * arch_rx
        pt = 1.0 - abs(t - 0.5) * 2.0
        z = arch_base + math.sin(ang) * arch_rz + 0.34 * (pt ** 2)
        dx = math.sin(ang) * arch_rx * math.pi
        dz = math.cos(ang) * arch_rz * math.pi + (0.68 * pt * (2.0 if t < 0.5 else -2.0))
        rot_y = -math.atan2(dz, dx)
        is_key = (i == n_vous // 2)
        m = Matrix.Translation((x, 0, z)) @ Matrix.Rotation(rot_y, 4, 'Y') @ Matrix.Diagonal((0.76, 1.54 if is_key else 1.40, 1.10 if is_key else 0.92, 1.0))
        ret = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
        edges = list({e for v in ret['verts'] for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=0.04, segments=2, affect='EDGES', clamp_overlap=True)

    spandrel_top = arch_base + arch_rz + 1.05
    n_courses = 5
    course_h = (spandrel_top - arch_base) / n_courses
    for c in range(n_courses):
        cz = arch_base + (c + 0.5) * course_h
        rel_z = max(0.0, (cz - arch_base) / (arch_rz + 0.34))
        if rel_z >= 0.96:
            for k in range(6):
                add_beveled_box(bm, (-half + (k + 0.5) * (span / 6.0), 0.08, cz), (span / 6.0 - 0.04, 1.18, course_h - 0.04), bevel=0.035, segs=2)
        else:
            inner_x = arch_rx * math.sqrt(max(0.0, 1.0 - rel_z * rel_z))
            for sign in (-1, 1):
                w_span = half - inner_x + 0.35
                if w_span > 0.25:
                    add_beveled_box(bm, (sign * (inner_x + w_span * 0.5 - 0.15), 0.08, cz), (w_span, 1.18, course_h - 0.04), bevel=0.035, segs=2)

    add_beveled_box(bm, (0, 0, spandrel_top + 0.28), (span + 0.2, 1.48, 0.48), bevel=0.045, segs=2)
    for k in range(5):
        add_beveled_box(bm, (-half + 0.75 + k * (span - 1.5) / 4.0, 0, spandrel_top + 0.85), (0.90, 1.12, 0.68), bevel=0.04, segs=2)

    obj = link_bmesh('CastleArch', bm, None, smooth=True)
    # Cool neutral medieval charcoal-grey stone (multiplied by castle_ashlar photographic PBR texture!)
    bake_vcol_with_ao(obj, (0.76, 0.77, 0.82), (0.98, 0.98, 1.0), 0.0, spandrel_top + 1.2, ao_vals=None, noise_amp=0.02, seed=84)
    obj.data.materials.append(make_mat('M_CastleStone', (1, 1, 1), roughness=0.84, metallic=0.04, use_vcol=True))
    export_glb(filename, uv_scale=0.55, bake_ao=True, ao_dist=1.4, ao_strength=0.72)


def build_basalt_rock(filename):
    """Dark charcoal volcanic basalt boulder cluster flanking the glowing lava river (Photo 8!)."""
    reset_scene()
    bm = bmesh.new()
    for cx, cy, rx, ry, rz in ((0.0, 0.0, 1.25, 1.0, 1.45), (-1.1, 0.2, 0.85, 0.8, 1.0), (1.05, -0.2, 0.9, 0.85, 1.1)):
        ret = bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
        for v in ret['verts']:
            d = 1.0 + 0.16 * math.sin(v.co.x * 3.5 + cx) * math.cos(v.co.z * 3.1)
            v.co = Vector((cx + v.co.x * rx * d, cy + v.co.y * ry * d, max(0.0, (v.co.z * 0.5 + 0.5) * rz * d)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = link_bmesh('BasaltRock', bm, None, smooth=True)
    bake_vcol_with_ao(obj, (0.34, 0.30, 0.32), (0.58, 0.54, 0.58), 0.0, 1.6, ao_vals=None, noise_amp=0.02, seed=85)
    obj.data.materials.append(make_mat('M_BasaltRock', (1, 1, 1), roughness=0.90, use_vcol=True))
    export_glb(filename, uv_scale=0.75, bake_ao=True, ao_dist=0.95, ao_strength=0.70)


# ---------------------------------------------------------------------------
# 12. ORGANIC PHOTOGRAPHIC LIMESTONE CAVERN ARCH + QUARTZ CRYSTALS (Photo 4!)
# ---------------------------------------------------------------------------
def build_cave_arch(filename):
    """
    Photo 4 Underground Crystal Cavern:
    Smooth-sculpted organic layered limestone rock pillars & ceiling arch (paired with cavern_rock PBR normal map ->
    photographic chiseled rock detail WITHOUT harsh low-poly flat triangles!) + craggy stalactites!
    """
    reset_scene()
    rng = random.Random(42)
    mb = bpy.data.metaballs.new('CaveMB')
    mb.resolution = 0.24
    mb.threshold = 0.58
    mb_obj = bpy.data.objects.new('CaveMB', mb)
    bpy.context.collection.objects.link(mb_obj)

    for sx in (-3.9, 3.9):
        for k in range(7):
            el = mb.elements.new(type='BALL')
            el.co = (sx + (rng.random() - 0.5) * 0.55, (rng.random() - 0.5) * 0.45, k * 1.55 + 0.6)
            el.radius = 1.55 + (rng.random() - 0.5) * 0.40
    for k in range(9):
        t = k / 8.0
        ang = t * math.pi
        el = mb.elements.new(type='BALL')
        el.co = (-math.cos(ang) * 3.9, (rng.random() - 0.5) * 0.45, 9.2 + math.sin(ang) * 2.4)
        el.radius = 1.65 + (rng.random() - 0.5) * 0.30

    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(mb_obj.evaluated_get(deps))
    bpy.data.objects.remove(mb_obj, do_unlink=True)
    bpy.data.metaballs.remove(mb)

    # Organic stratified limestone rock displacement (smooth-shaded + PBR cavern_rock normal map!)
    for v in mesh.vertices:
        d = 0.24 * math.sin(v.co.x * 1.4 + v.co.z * 1.1) + 0.14 * math.cos(v.co.y * 2.1 - v.co.z * 2.6) + 0.08 * math.sin(v.co.z * 4.5)
        v.co += v.normal * d

    # Build stalactites as a clean closed separate bmesh so outward normals are 100% guaranteed (zero black silhouettes!)
    bm_st = bmesh.new()
    for sx, sz, slen, srad in ((-2.4, 10.3, 2.0, 0.36), (-0.4, 11.2, 2.3, 0.40), (1.7, 10.8, 1.8, 0.34), (2.8, 9.9, 1.5, 0.28)):
        bmesh.ops.create_cone(
            bm_st, cap_ends=True, cap_tris=False, segments=8, radius1=srad, radius2=0.03, depth=slen,
            matrix=Matrix.Translation((sx, -0.35, sz - slen * 0.5)) @ Matrix.Rotation(math.pi, 4, 'X')
        )
    bmesh.ops.recalc_face_normals(bm_st, faces=bm_st.faces)

    obj = bpy.data.objects.new('CaveArch', mesh)
    bpy.context.collection.objects.link(obj)
    shade_smooth(obj)
    bake_vcol_with_ao(obj, (0.62, 0.68, 0.78), (0.96, 0.98, 1.0), 0.0, 12.5, ao_vals=None, noise_amp=0.02, seed=12)
    mat_cave = make_mat('M_CaveRock', (1, 1, 1), roughness=0.90, use_vcol=True)
    obj.data.materials.append(mat_cave)

    obj_st = link_bmesh('Stalactites', bm_st, None, smooth=True)
    bake_vcol_with_ao(obj_st, (0.58, 0.65, 0.76), (0.86, 0.90, 0.96), 8.0, 11.5, ao_vals=None, noise_amp=0.02, seed=13)
    obj_st.data.materials.append(mat_cave)
    export_glb(filename, uv_scale=0.35, bake_ao=True, ao_dist=1.6, ao_strength=0.72)


def build_crystal_cluster(filename):
    reset_scene()
    bm_r = bmesh.new()
    ret = bmesh.ops.create_icosphere(bm_r, subdivisions=2, radius=0.58)
    for v in ret['verts']:
        v.co.z = max(-0.08, v.co.z * 0.48 + 0.08)
    link_bmesh('CrystalRock', bm_r, make_mat('M_CaveRock', srgb_to_linear((0.36, 0.42, 0.50)), roughness=0.92), smooth=False)

    bm = bmesh.new()
    for cx, cy, ch, cr, tilt_y, tilt_x in (
        (0.0, 0.0, 1.42, 0.25, 0.0, 0.06), (-0.28, 0.08, 1.02, 0.20, -0.38, 0.12),
        (0.32, -0.06, 1.12, 0.21, 0.36, -0.10), (-0.14, -0.22, 0.78, 0.17, -0.22, -0.32),
        (0.18, 0.22, 0.82, 0.18, 0.25, 0.30), (-0.44, -0.10, 0.60, 0.15, -0.58, -0.15),
        (0.45, 0.12, 0.56, 0.14, 0.55, 0.14),
    ):
        rot = Matrix.Translation((cx, cy, 0.0)) @ Matrix.Rotation(tilt_y, 4, 'Y') @ Matrix.Rotation(tilt_x, 4, 'X')
        r0 = [bm.verts.new(rot @ Vector((cr * 0.92 * math.cos(2 * math.pi * i / 6), cr * 0.92 * math.sin(2 * math.pi * i / 6), 0.0))) for i in range(6)]
        r1 = [bm.verts.new(rot @ Vector((cr * math.cos(2 * math.pi * i / 6), cr * math.sin(2 * math.pi * i / 6), ch * 0.72))) for i in range(6)]
        tip = bm.verts.new(rot @ Vector((0, 0, ch)))
        for i in range(6):
            ni = (i + 1) % 6
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
            bm.faces.new((r1[i], r1[ni], tip))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = link_bmesh('CrystalCluster', bm, None, smooth=False)
    bake_vcol_with_ao(obj, (0.68, 0.72, 0.82), (1.0, 1.0, 1.0), 0.0, 1.45, ao_vals=None, noise_amp=0.015, seed=48)
    obj.data.materials.append(make_mat('M_Crystal', (1, 1, 1), roughness=0.12, metallic=0.05, coat=0.95, use_vcol=True))
    export_glb(filename, uv_scale=1.0, bake_ao=True, ao_dist=0.50, ao_strength=0.45)


# ---------------------------------------------------------------------------
# 13. SCULPTED TROPICAL COASTAL ISLAND, SAILBOAT & WROUGHT-IRON TORCH
# ---------------------------------------------------------------------------
def build_island(filename):
    reset_scene()
    bm_sand = bmesh.new()
    bmesh.ops.create_uvsphere(bm_sand, u_segments=28, v_segments=14, radius=6.4, matrix=Matrix.Translation((0, 0, 0.1)) @ Matrix.Diagonal((1.15, 0.85, 0.18, 1.0)))
    for v in bm_sand.verts:
        if v.co.z < -0.2: v.co.z = -0.2
    link_bmesh('Sand', bm_sand, make_mat('M_Sand', srgb_to_linear((0.95, 0.88, 0.68)), roughness=0.88), smooth=True)

    bm_rock = bmesh.new()
    segs = 28
    rings = []
    for k in range(7):
        t = k / 6.0
        z = 0.2 + t * 3.1
        rad = 4.9 * (1.0 - t * 0.28)
        rings.append([bm_rock.verts.new((rad * (1.0 + 0.11 * math.sin(2 * math.pi * i / segs * 4.0 + t * 1.4) + 0.06 * math.cos(2 * math.pi * i / segs * 7.0)) * math.cos(2 * math.pi * i / segs),
                                         rad * 0.78 * (1.0 + 0.11 * math.sin(2 * math.pi * i / segs * 4.0 + t * 1.4)) * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)])
    for k in range(6):
        for i in range(segs):
            ni = (i + 1) % segs
            bm_rock.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
    bmesh.ops.recalc_face_normals(bm_rock, faces=bm_rock.faces)
    obj_r = link_bmesh('Cliff', bm_rock, None, smooth=True)
    bake_vcol_with_ao(obj_r, (0.76, 0.66, 0.56), (1.0, 0.94, 0.84), 0.2, 3.3, ao_vals=None, noise_amp=0.02, seed=73)
    obj_r.data.materials.append(make_mat('M_Cliff', (1, 1, 1), roughness=0.90, use_vcol=True))

    bm_g = bmesh.new()
    bmesh.ops.create_uvsphere(bm_g, u_segments=28, v_segments=14, radius=4.1, matrix=Matrix.Translation((0, 0, 3.2)) @ Matrix.Diagonal((1.05, 0.80, 0.34, 1.0)))
    obj_g = link_bmesh('IslandGrass', bm_g, None, smooth=True)
    bake_vcol_with_ao(obj_g, (0.74, 0.84, 0.70), (1.0, 1.0, 0.94), 2.4, 4.6, ao_vals=None, noise_amp=0.015, seed=74)
    obj_g.data.materials.append(make_mat('M_IslandGrass', (1, 1, 1), roughness=0.82, use_vcol=True))

    bm_pt, bm_pf = bmesh.new(), bmesh.new()
    for px, py, pz, lean in ((-2.8, 0.4, 3.6, -0.38), (2.7, -0.5, 3.7, 0.34), (-1.9, -1.2, 3.5, -0.22)):
        for s in range(7):
            t = s / 6.0
            bmesh.ops.create_cone(bm_pt, cap_ends=True, cap_tris=False, segments=8, radius1=0.17 * (1 - t * 0.35), radius2=0.14 * (1 - t * 0.35), depth=0.52,
                                  matrix=Matrix.Translation((px + lean * t * t * 1.9, py, pz + t * 2.5)) @ Matrix.Rotation(lean * t * 0.7, 4, 'Y'))
        top_x, top_z = px + lean * 1.9, pz + 2.65
        for f in range(7):
            ang = 2 * math.pi * f / 7.0
            bmesh.ops.create_icosphere(bm_pf, subdivisions=2, radius=0.85,
                                       matrix=Matrix.Translation((top_x, py, top_z)) @ Matrix.Rotation(ang, 4, 'Z') @ Matrix.Rotation(0.55, 4, 'Y') @ Matrix.Translation((0.78, 0, -0.12)) @ Matrix.Diagonal((1.02, 0.28, 0.08, 1.0)))
    link_bmesh('PalmTrunk', bm_pt, make_mat('M_PalmTrunk', (1, 1, 1), roughness=0.88), smooth=True)
    link_bmesh('PalmFronds', bm_pf, make_mat('M_Foliage', (1, 1, 1), roughness=0.74), smooth=True)

    lz = 4.35
    white_m = make_mat('M_LHWhite', srgb_to_linear((0.97, 0.97, 0.98)), roughness=0.45)
    red_m = make_mat('M_LHRed', srgb_to_linear((0.86, 0.22, 0.18)), roughness=0.42)
    glow_m = make_mat('M_LHGlow', srgb_to_linear((1.0, 0.94, 0.65)), roughness=0.15, emission=(1.0, 0.90, 0.55), emission_strength=2.2)
    for dz, bh, r1, r2, mat in ((0.0, 0.78, 0.80, 0.69, white_m), (0.78, 0.74, 0.69, 0.59, red_m), (1.52, 0.74, 0.59, 0.50, white_m), (2.26, 0.58, 0.50, 0.44, red_m)):
        bm_l = bmesh.new()
        bmesh.ops.create_cone(bm_l, cap_ends=True, cap_tris=False, segments=20, radius1=r1, radius2=r2, depth=bh, matrix=Matrix.Translation((0.3, 0, lz + dz + bh * 0.5)))
        link_bmesh('LHBand', bm_l, mat, smooth=True)
    bm_gl = bmesh.new()
    bmesh.ops.create_cone(bm_gl, cap_ends=True, cap_tris=False, segments=20, radius1=0.42, radius2=0.42, depth=0.54, matrix=Matrix.Translation((0.3, 0, lz + 3.10)))
    link_bmesh('LHLantern', bm_gl, glow_m, smooth=True)
    bm_rf = bmesh.new()
    bmesh.ops.create_cone(bm_rf, cap_ends=True, cap_tris=False, segments=20, radius1=0.58, radius2=0.04, depth=0.75, matrix=Matrix.Translation((0.3, 0, lz + 3.72)))
    link_bmesh('LHRoof', bm_rf, red_m, smooth=True)
    export_glb(filename, uv_scale=0.35, bake_ao=True, ao_dist=1.4, ao_strength=0.55)


def build_sailboat(filename):
    reset_scene()
    bm_h = bmesh.new()
    bmesh.ops.create_uvsphere(bm_h, u_segments=16, v_segments=10, radius=1.0, matrix=Matrix.Translation((0, 0, 0.30)) @ Matrix.Diagonal((1.45, 0.52, 0.45, 1.0)))
    for v in bm_h.verts:
        if v.co.z > 0.35: v.co.z = 0.35
    link_bmesh('BoatHull', bm_h, make_mat('M_CedarWood', (1, 1, 1), roughness=0.68), smooth=True)
    bm_m = bmesh.new()
    bmesh.ops.create_cone(bm_m, cap_ends=True, cap_tris=False, segments=8, radius1=0.06, radius2=0.04, depth=2.6, matrix=Matrix.Translation((0, 0, 1.55)))
    link_bmesh('BoatMast', bm_m, make_mat('M_Bark', (1, 1, 1), roughness=0.80), smooth=True)
    bm_s = bmesh.new()
    for pts in ([(0.05, 0.0, 0.55), (1.25, 0.12, 0.58), (0.05, 0.0, 2.75)], [(-0.05, 0.0, 0.60), (-0.05, 0.0, 2.45), (-1.15, 0.10, 0.58)]):
        front = [bm_s.verts.new((x, y - 0.02, z)) for x, y, z in pts]
        back = [bm_s.verts.new((x, y + 0.02, z)) for x, y, z in pts]
        bm_s.faces.new(front)
        bm_s.faces.new(list(reversed(back)))
        for i in range(3):
            ni = (i + 1) % 3
            bm_s.faces.new((front[i], front[ni], back[ni], back[i]))
    bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
    link_bmesh('BoatSails', bm_s, make_mat('M_BoatSail', srgb_to_linear((0.98, 0.97, 0.94)), roughness=0.72, emission=(0.95, 0.96, 1.0), emission_strength=0.08), smooth=False)
    export_glb(filename, uv_scale=0.8, bake_ao=True, ao_dist=0.5, ao_strength=0.40)


def build_torch(filename):
    reset_scene()
    bm = bmesh.new()
    add_beveled_box(bm, (0, 0.14, -0.05), (0.18, 0.06, 0.42), bevel=0.015, segs=1)
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=10, radius1=0.055, radius2=0.09, depth=0.52, matrix=Matrix.Translation((0, -0.06, 0.08)) @ Matrix.Rotation(-0.28, 4, 'X'))
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=10, radius1=0.08, radius2=0.18, depth=0.22, matrix=Matrix.Translation((0, -0.14, 0.36)))
    link_bmesh('TorchIron', bm, make_mat('M_Iron', srgb_to_linear((0.16, 0.16, 0.20)), roughness=0.40, metallic=0.88), smooth=True)
    export_glb(filename, uv_scale=1.5, bake_ao=True, ao_dist=0.25, ao_strength=0.50)


def main():
    print(f'Building Photographic Toybox PBR Kit v3 (UVs + 24-ray BVH AO) -> {OUT_DIR}')
    # 1. Playable Masonry Blocks (vertex colors act as per-brick subtle variation multiplied by photographic PBR textures!)
    build_masonry_block('tb_brick.glb', 'M_TerracottaBrick', [(1.0, 0.97, 0.94), (0.91, 0.87, 0.84), (1.0, 1.0, 0.96)], (0.24, 0.12, 0.08), roughness=0.74, seed=1)
    build_masonry_block('tb_ground.glb', 'M_TerracottaBrick', [(0.96, 0.93, 0.90), (0.88, 0.84, 0.80), (1.0, 0.97, 0.93)], (0.22, 0.10, 0.07), roughness=0.76, seed=2)
    build_masonry_block('tb_ground_top.glb', 'M_TerracottaBrick', [(0.98, 0.95, 0.92), (0.90, 0.86, 0.82), (1.0, 0.98, 0.94)], (0.22, 0.10, 0.07), roughness=0.76, top_cap='grass', seed=3)
    # Photo 5 Snow Day: alternating pastel ice-blue & warm cream cobblestones + billowing marshmallow snow!
    build_masonry_block('tb_ground_top_snow.glb', 'M_SnowCobble', [(0.62, 0.78, 0.90), (0.96, 0.94, 0.86), (0.70, 0.84, 0.94)], (0.24, 0.33, 0.42), roughness=0.72, top_cap='snow', seed=4)
    build_masonry_block('tb_ground_snow.glb', 'M_SnowCobble', [(0.60, 0.76, 0.88), (0.94, 0.92, 0.84), (0.68, 0.82, 0.92)], (0.24, 0.33, 0.42), roughness=0.74, seed=5)
    # Photo 3 Snow Night: cool chiseled stone grey masonry + billowing moonlit snow!
    build_masonry_block('tb_ground_top_snow_night.glb', 'M_SnowCobble', [(0.56, 0.62, 0.70), (0.48, 0.54, 0.62), (0.63, 0.69, 0.77)], (0.16, 0.20, 0.26), roughness=0.76, top_cap='snow', seed=14)
    build_masonry_block('tb_ground_snow_night.glb', 'M_SnowCobble', [(0.54, 0.60, 0.68), (0.46, 0.52, 0.60), (0.61, 0.67, 0.75)], (0.16, 0.20, 0.26), roughness=0.78, seed=15)
    # Photo 4 Underground: cool weathered slate-stone with subtle mossy crevices!
    build_masonry_block('tb_ground_ug.glb', 'M_SlateBrick', [(0.94, 0.96, 1.0), (0.84, 0.88, 0.94), (1.0, 1.0, 1.0)], (0.13, 0.17, 0.22), roughness=0.78, moss_tufts=True, seed=6)
    build_masonry_block('tb_brick_ug.glb', 'M_SlateBrick', [(0.98, 0.98, 1.0), (0.88, 0.92, 0.96), (1.0, 1.0, 1.0)], (0.14, 0.18, 0.24), roughness=0.76, seed=7)
    # Photo 2 Underwater: weathered sea-foam verdigris coral-stone with tiny sea-moss tufts!
    build_masonry_block('tb_ground_water.glb', 'M_SeaStone', [(0.94, 0.98, 0.97), (0.84, 0.90, 0.90), (1.0, 1.0, 1.0)], (0.12, 0.27, 0.28), roughness=0.68, moss_tufts=True, seed=8)
    # Photo 8 Castle: cool weathered charcoal-slate Gothic cathedral stone!
    build_masonry_block('tb_ground_castle.glb', 'M_CastleStone', [(0.92, 0.92, 0.96), (0.80, 0.80, 0.84), (1.0, 0.99, 1.0)], (0.12, 0.12, 0.14), roughness=0.80, seed=9)
    build_masonry_block('tb_brick_castle.glb', 'M_CastleStone', [(0.96, 0.95, 0.98), (0.84, 0.84, 0.88), (1.0, 1.0, 1.0)], (0.14, 0.13, 0.16), roughness=0.78, seed=10)

    # 2. Hard Blocks, ? Blocks, Pipes (Classic, Snow-Night, Snow-Day Mint, Frost-Ice 6-3!), Coins & Axe
    build_hard_block('tb_hard.glb', 'M_TerracottaBrick', (1.0, 0.96, 0.90), (0.76, 0.70, 0.64), roughness=0.72)
    build_hard_block('tb_hard_ug.glb', 'M_SlateBrick', (1.0, 1.0, 1.0), (0.74, 0.78, 0.84), roughness=0.76)
    build_hard_block('tb_hard_castle.glb', 'M_CastleStone', (1.0, 1.0, 1.0), (0.72, 0.72, 0.76), roughness=0.78)
    build_hard_block('tb_hard_snow.glb', 'M_SnowCobble', (0.86, 0.92, 0.98), (0.64, 0.74, 0.84), roughness=0.68)
    build_question_block('tb_question.glb', is_used=False)
    build_question_block('tb_used.glb', is_used=True)
    build_pipe('tb_pipe_top.glb', is_top=True, variant='classic')
    build_pipe('tb_pipe_body.glb', is_top=False, variant='classic')
    build_pipe('tb_pipe_top_snow_night.glb', is_top=True, variant='snow_night')
    build_pipe('tb_pipe_top_snow.glb', is_top=True, variant='snow_day')
    build_pipe('tb_pipe_body_snow.glb', is_top=False, variant='snow_day')
    build_pipe('tb_pipe_top_ice.glb', is_top=True, variant='ice')
    build_pipe('tb_pipe_body_ice.glb', is_top=False, variant='ice')
    build_coin('tb_coin.glb')
    build_axe('tb_axe.glb')

    # 3. Bridges, Rails, Piers, Crates, Pulleys, Fences, Mushrooms & Treetops
    build_bridge('tb_bridge.glb')
    build_bridge_rail('tb_rail.glb')
    build_bridge_pier('tb_bridge_pier.glb')
    build_crate('tb_crate.glb')
    build_pulley('tb_pulley.glb')
    build_bowser_bridge('tb_bowser_bridge.glb')
    build_fence('tb_fence.glb', style='wood')
    build_fence('tb_fence_snow.glb', style='snow_wood')
    build_fence('tb_fence_white.glb', style='white')
    build_mushroom_cap('tb_mush_l.glb', 'left')
    build_mushroom_cap('tb_mush_m.glb', 'mid')
    build_mushroom_cap('tb_mush_r.glb', 'right')
    build_mushroom_stem('tb_mush_stem.glb')
    build_treetop_platform('tb_tree_plat_l.glb', 'left', snow=False)
    build_treetop_platform('tb_tree_plat_m.glb', 'mid', snow=False)
    build_treetop_platform('tb_tree_plat_r.glb', 'right', snow=False)
    build_treetop_platform('tb_tree_plat_l_snow.glb', 'left', snow=True)
    build_treetop_platform('tb_tree_plat_m_snow.glb', 'mid', snow=True)
    build_treetop_platform('tb_tree_plat_r_snow.glb', 'right', snow=True)
    build_trunk('tb_trunk.glb')

    # 4. Hero Scenery & Biome Architecture
    build_cloud('tb_cloud.glb')
    build_round_tree('tb_tree_round.glb')
    build_snow_pine('tb_tree_pine_snow.glb')
    build_bush('tb_bush.glb', snow=False)
    build_bush('tb_bush_snow.glb', snow=True)
    build_coral_branch('tb_coral_branch.glb')
    build_coral_branch('tb_coral_tile.glb', coral_color=((0.88, 0.36, 0.48), (1.0, 0.62, 0.70)))
    build_coral_tubes('tb_coral_tubes.glb')
    build_coral_brain('tb_coral_brain.glb')
    build_kelp_cluster('tb_kelp_cluster.glb')
    build_reef_rock('tb_reef_rock.glb')
    build_castle_arch('tb_castle_arch.glb')
    build_basalt_rock('tb_basalt_rock.glb')
    build_cave_arch('tb_cave_arch.glb')
    build_crystal_cluster('tb_crystal_cluster.glb')
    build_island('tb_island.glb')
    build_sailboat('tb_sailboat.glb')
    build_torch('tb_torch.glb')
    print('DONE: All 59 sculpted, UV-mapped, BVH-raytraced-AO Toybox PBR v3 .glb assets generated!')


if __name__ == '__main__':
    main()

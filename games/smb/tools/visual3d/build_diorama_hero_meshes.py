"""
Blender headless sculptor for Round-4 Hybrid 2.5D Photorealistic Diorama Hero Meshes:
  1. diorama_question.glb       - Pillowed satin-gold ? block (NO dark cartoon border!) + thick rounded 3D ceramic '?' + recessed metallic rivets
  2. diorama_grass_cap.glb      - 100% SEAMLESS left-to-right velvety grass turf cap (no end-caps, zero 1-tile vertical seams!) + rich overhanging AO shadow lip
  3. diorama_coin_oval.glb      - Iconic 0.78:1 tall-oval 3D beveled Mario gold coin with gently domed curved face & raised gold center bar
  4. w2_coral_pillar_{base,mid0,mid1,top}.glb - 4 CLEAN non-repeating sculpted Pixar reef-rock pillar modules (smooth terraced reef limestone + bold clean clay corals, ZERO noisy sprinkles!)

Run: blender --background --python games/smb/tools/visual3d/build_diorama_hero_meshes.py
"""
import json
import math
import os
import random
import struct
import bpy
import bmesh
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'assets3d', 'diorama'))
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, roughness=0.75, metallic=0.0):
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*base_color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    return m


def make_vcol_mat(name, roughness=0.78, metallic=0.0):
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    vcol = nt.nodes.new('ShaderNodeVertexColor')
    vcol.layer_name = 'Color'
    nt.links.new(vcol.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    return m


def fib_hemisphere(n=24):
    dirs = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = (i + 0.5) / n
        r = math.sqrt(max(0.0, 1.0 - z * z))
        th = golden * i
        dirs.append(Vector((math.cos(th) * r, math.sin(th) * r, z)))
    return dirs


HEMI_DIRS = fib_hemisphere(24)


def export_glb(objs, filename):
    """Pure-Python GLB 2.0 exporter (Blender Z-up -> glTF Y-up, preserves vertex Color + smooth normals + PBR slots)."""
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
        if mat and mat.use_nodes:
            bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if bsdf:
                if not bsdf.inputs['Base Color'].is_linked:
                    c = bsdf.inputs['Base Color'].default_value
                    base = [float(c[0]), float(c[1]), float(c[2]), float(c[3])]
                rough = float(bsdf.inputs['Roughness'].default_value)
                metal = float(bsdf.inputs['Metallic'].default_value)
        entry = {
            'name': key,
            'pbrMetallicRoughness': {
                'baseColorFactor': base,
                'metallicFactor': metal,
                'roughnessFactor': rough,
            },
        }
        idx = len(materials)
        materials.append(entry)
        mat_index_map[key] = idx
        return idx

    deps = bpy.context.evaluated_depsgraph_get()
    for obj in objs:
        if obj.type != 'MESH':
            continue
        eval_obj = obj.evaluated_get(deps)
        mesh = eval_obj.to_mesh()
        mesh.calc_loop_triangles()
        mat_world = obj.matrix_world
        norm_mat = mat_world.to_3x3().inverted_safe().transposed()
        col_attr = mesh.color_attributes.get('Color')
        col_data = col_attr.data if col_attr else None

        by_slot = {}
        for tri in mesh.loop_triangles:
            by_slot.setdefault(tri.material_index, []).append(tri)

        for slot_idx, tris in by_slot.items():
            mat = mesh.materials[slot_idx] if slot_idx < len(mesh.materials) else None
            m_idx = get_mat_index(mat)
            pos_list, nor_list, uv_list, col_list = [], [], [], []
            min_p = [1e9, 1e9, 1e9]
            max_p = [-1e9, -1e9, -1e9]

            for tri in tris:
                use_smooth = tri.use_smooth
                fn = (norm_mat @ tri.normal).normalized()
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
                    if axis == 0:
                        u, v = gz, gy
                    elif axis == 1:
                        u, v = gx, gz
                    else:
                        u, v = gx, gy
                    uv_list.extend((u + 0.5, v + 0.5))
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
        'asset': {'version': '2.0', 'generator': 'GhostRun Diorama Hero Sculptor v4'},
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
        f.write(struct.pack('<III', 0x46546C67, 2, total_len))
        f.write(struct.pack('<II', len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack('<II', len(bin_buf), 0x004E4942))
        f.write(bin_buf)
    kb = os.path.getsize(path) / 1024.0
    print(f'  exported {filename:32s} ({kb:6.1f} KB)')


def build_question_block():
    """
    Photo 1 Hero Satin-Gold '?' Block (Round 4 — ZERO dark cartoon border outline!):
      - Plump softly chamfered satin brushed-gold cube (generous 0.095 pillowed bevel)
      - 4 recessed glossy metallic corner rivets (subtle warm amber collar, NO harsh black outline)
      - Plump, thick 3D extruded beveled ceramic-white '?' glyph with soft warm-gold shadow!
    """
    clear_scene()
    objs = []

    # 1. Smoothly pillowed brushed satin-gold cube
    bpy.ops.mesh.primitive_cube_add(size=0.992, location=(0, 0, 0))
    body = bpy.context.active_object
    body.name = 'QuestionBody'
    bev = body.modifiers.new('Bevel', 'BEVEL')
    bev.width = 0.095
    bev.segments = 5
    bpy.ops.object.modifier_apply(modifier='Bevel')
    bpy.ops.object.shade_smooth()
    mat_gold = make_mat('M_DioQGold', (0.98, 0.72, 0.08), roughness=0.22, metallic=0.78)
    body.data.materials.append(mat_gold)
    objs.append(body)

    # 2. 4 Recessed metallic brass corner rivets on front & back (subtle warm-bronze collar, zero harsh dark ink!)
    mat_rivet = make_mat('M_DioQRivet', (0.88, 0.56, 0.04), roughness=0.22, metallic=0.84)
    mat_ring = make_mat('M_DioQRing', (0.52, 0.28, 0.02), roughness=0.45, metallic=0.65)
    for sy in (-1.0, 1.0):
        for sx in (-0.345, 0.345):
            for sz in (-0.345, 0.345):
                bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.052, depth=0.010, location=(sx, sy * 0.495, sz), rotation=(math.pi / 2, 0, 0))
                rg = bpy.context.active_object
                rg.data.materials.append(mat_ring)
                objs.append(rg)

                bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.040, location=(sx, sy * 0.502, sz))
                rv = bpy.context.active_object
                rv.scale = (1.0, 0.42, 1.0)
                bpy.ops.object.transform_apply(scale=True)
                bpy.ops.object.shade_smooth()
                rv.data.materials.append(mat_rivet)
                objs.append(rv)

    # 3. Plump, thick, smoothly beveled 3D porcelain-white '?' glyph + soft warm-amber cast shadow!
    mat_white = make_mat('M_DioQWhite', (0.99, 0.98, 0.96), roughness=0.14, metallic=0.02)
    mat_sh = make_mat('M_DioQShadow', (0.58, 0.32, 0.02), roughness=0.58, metallic=0.45)

    q_rects = [
        (0.00,   0.235, 0.37, 0.130),
        (-0.145, 0.135, 0.130, 0.165),
        (0.145,  0.115, 0.130, 0.245),
        (0.065,  0.015, 0.245, 0.120),
        (0.00,  -0.075, 0.130, 0.160),
        (0.00,  -0.255, 0.136, 0.130),
    ]
    for face_sign in (-1.0, 1.0):
        xm = 1.0 if face_sign < 0 else -1.0
        for rx, rz, rw, rh in q_rects:
            # Soft warm-amber cast shadow offset down-right
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=((rx + 0.028) * xm, face_sign * 0.495, rz - 0.028))
            sh = bpy.context.active_object
            sh.scale = (rw * 1.02, 0.012, rh * 1.02)
            bpy.ops.object.transform_apply(scale=True)
            sh.data.materials.append(mat_sh)
            objs.append(sh)

            # Thick pillowed 3D extruded porcelain-white '?' glyph
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(rx * xm, face_sign * 0.526, rz))
            seg = bpy.context.active_object
            seg.scale = (rw, 0.082, rh)
            bpy.ops.object.transform_apply(scale=True)
            b = seg.modifiers.new('Bevel', 'BEVEL')
            b.width = 0.022
            b.segments = 3
            bpy.ops.object.modifier_apply(modifier='Bevel')
            bpy.ops.object.shade_smooth()
            seg.data.materials.append(mat_white)
            objs.append(seg)

    export_glb(objs, 'diorama_question.glb')


def build_grass_cap():
    """
    Photo 1 100% SEAMLESS Continuous Plush Overhanging Grass Carpet Cap:
      - Open left/right X ends (ZERO internal vertical walls -> ZERO 1-tile vertical seams across the lawn!)
      - Rich warm sunlit Photo 1 meadow green (matching the rolling hills behind it, NOT washed-out lime!)
      - Sculpted 3D scalloped/jagged turf teeth draping down over the brick face + rich warm-brown AO overhang shadow lip!
    """
    clear_scene()
    bm = bmesh.new()

    nx = 20
    ny = 10
    x0, x1 = -0.502, 0.502
    y_front, y_back = -0.545, 0.545
    z_top = 0.522
    z_rim = 0.405

    def tooth_drop(ux):
        # Periodic across 1.0 tile so adjacent tiles join with ZERO discontinuity!
        t = (ux + 0.5) * math.tau
        w = 0.48 * abs(math.sin(t * 2.5)) + 0.34 * abs(math.sin(t * 4.0 + 0.8)) + 0.18 * (0.5 + 0.5 * math.cos(t * 6.0 - 0.5))
        return 0.04 + 0.135 * (w ** 1.35)

    # Build a clean open-ended ribbon tube in (X, profile_s) so left/right X ends have ZERO vertical faces or bevel creases!
    # Profile around the cross-section (in Y-Z plane, starting from back-bottom -> back-rim -> top surface -> front-rim -> front-hanging teeth -> underside)
    # 12 profile rings from back to front across top, then down front teeth, then tucked back to brick face
    prof_n = 16
    grid = []
    for ix in range(nx + 1):
        ux = -0.5 + ix / nx
        x = x0 + (x1 - x0) * (ix / nx)
        drop = tooth_drop(ux)
        tx = (ux + 0.5) * math.tau
        row = []
        # 1. Back rim tucked down slightly
        row.append(bm.verts.new((x, y_back - 0.01, z_rim - drop * 0.5)))
        row.append(bm.verts.new((x, y_back, z_rim + 0.04)))
        # 2. Smooth velvety top turf plane (8 segments from back to front, gentle organic micro-undulation)
        for j in range(9):
            fy = j / 8.0  # 0 at back, 1 at front
            y = y_back + (y_front - y_back) * fy
            # Soft rounded pillow curve near front/back edges
            edge_round = math.sin(fy * math.pi) ** 0.22
            bump = 0.010 * math.sin(tx * 3.0 + fy * 5.0) + 0.006 * math.cos(tx * 5.0 - fy * 6.0)
            z = z_rim + (z_top - z_rim) * (0.68 + 0.32 * edge_round) + bump * edge_round
            row.append(bm.verts.new((x, y, z)))
        # 3. Front scalloped overhanging grass teeth draping down over terracotta bricks!
        row.append(bm.verts.new((x, y_front - 0.015, z_rim - drop * 0.35)))
        row.append(bm.verts.new((x, y_front - 0.025, z_rim - drop)))
        # 4. Tuck back into brick face cleanly
        row.append(bm.verts.new((x, -0.502, z_rim - drop + 0.02)))
        grid.append(row)

    for ix in range(nx):
        for ip in range(len(grid[0]) - 1):
            v00 = grid[ix][ip]
            v10 = grid[ix + 1][ip]
            v11 = grid[ix + 1][ip + 1]
            v01 = grid[ix][ip + 1]
            # Outward/upward facing CCW winding (visible from above & front camera!)
            bm.faces.new((v00, v01, v11, v10))
    bm.normal_update()

    me = bpy.data.meshes.new('GrassCapSeamless')
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new('DioramaGrassCap', me)
    bpy.context.collection.objects.link(obj)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_smooth()

    # Smooth vertex colors calibrated directly to Photo 1's rich warm sunlit meadow grass (periodic in X -> ZERO tile seams!)
    attr = me.color_attributes.new(name='Color', type='BYTE_COLOR', domain='CORNER')
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            p = me.vertices[vi].co
            h_frac = max(0.0, min(1.0, (p.z - 0.25) / 0.27))
            # Rich warm velvety Photo 1 meadow green matching the rolling hills right behind it (NOT pale chartreuse!)
            r = 0.065 + 0.115 * (h_frac ** 1.15)
            g = 0.21 + 0.19 * (h_frac ** 1.10)
            b = 0.018 + 0.028 * h_frac
            attr.data[li].color = (r, g, b, 1.0)

    mat_grass = make_vcol_mat('M_DioramaGrassCap', roughness=0.94, metallic=0.0)
    obj.data.materials.append(mat_grass)

    # Soft deeper warm-umber AO drop shadow skirt right beneath the jagged grass teeth on the front brick face!
    bm_sh = bmesh.new()
    segs = 20
    vt, vb = [], []
    for i in range(segs + 1):
        ux = -0.5 + i / segs
        x = x0 + (x1 - x0) * (i / segs)
        d = tooth_drop(ux)
        vt.append(bm_sh.verts.new((x, -0.506, z_rim - d + 0.02)))
        vb.append(bm_sh.verts.new((x, -0.506, z_rim - d - 0.145)))
    for i in range(segs):
        bm_sh.faces.new((vt[i], vb[i], vb[i + 1], vt[i + 1]))
    bm_sh.normal_update()
    me_sh = bpy.data.meshes.new('GrassShadowSkirt')
    bm_sh.to_mesh(me_sh)
    bm_sh.free()
    sh_obj = bpy.data.objects.new('GrassShadowSkirt', me_sh)
    bpy.context.collection.objects.link(sh_obj)
    mat_sh = make_mat('M_DioramaGrassShadow', (0.05, 0.02, 0.008), roughness=1.0, metallic=0.0)
    sh_obj.data.materials.append(mat_sh)

    export_glb([obj, sh_obj], 'diorama_grass_cap.glb')


def build_oval_gold_coin():
    """
    Iconic Photo 2 3D Tall-Oval Mario Gold Coin (0.78:1 proportion!):
      - Thick sculpted rounded-bevel outer rim (catches crisp golden specular around the entire silhouette!)
      - Gently DOMED convex inner coin face (smoothly curved normals sweep bright golden highlights across the face!)
      - Thick raised 3D beveled vertical gold slot bar in the center (NOT a flat brown sticker!)
    """
    clear_scene()
    objs = []

    # 1. Domed pillowed coin body (tall oval 0.78 : 1.04!)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.38, location=(0, 0, 0))
    body = bpy.context.active_object
    body.scale = (0.78, 0.26, 1.04)  # Blender Y = Three.js Z (thickness), Blender Z = Three.js Y (height)!
    bpy.ops.object.transform_apply(scale=True)
    bpy.ops.object.shade_smooth()
    mat_gold = make_mat('M_DioramaGoldCoin', (1.0, 0.76, 0.12), roughness=0.14, metallic=0.90)
    body.data.materials.append(mat_gold)
    objs.append(body)

    # 2. Thick raised rounded outer bezel rim wrapping the oval perimeter!
    bpy.ops.mesh.primitive_torus_add(
        major_segments=36, minor_segments=14,
        major_radius=0.35, minor_radius=0.068,
        rotation=(math.pi / 2, 0, 0),
    )
    rim = bpy.context.active_object
    rim.scale = (0.78, 1.12, 1.04)
    bpy.ops.object.transform_apply(scale=True)
    bpy.ops.object.shade_smooth()
    rim.data.materials.append(mat_gold)
    objs.append(rim)

    # 3. Embossed 3D raised golden vertical center bar (beveled, rich warm burnished gold, NOT dull dark brown!)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
    bar = bpy.context.active_object
    bar.scale = (0.095, 0.24, 0.38)
    bpy.ops.object.transform_apply(scale=True)
    b = bar.modifiers.new('Bevel', 'BEVEL')
    b.width = 0.025
    b.segments = 3
    bpy.ops.object.modifier_apply(modifier='Bevel')
    bpy.ops.object.shade_smooth()
    mat_bar = make_mat('M_DioramaGoldBar', (0.86, 0.54, 0.05), roughness=0.20, metallic=0.88)
    bar.data.materials.append(mat_bar)
    objs.append(bar)

    export_glb(objs, 'diorama_coin_oval.glb')


def build_w2_sculpted_masonry_block():
    """
    Photo 2 Hero 3D Chiseled Pillowy Mint-Verdigris Limestone Masonry Block (`w2_stone_brick_block.glb`):
      - REAL 3D sculpted chunky rounded clay bricks (3 courses tall x 2 staggered running-bond bricks wide!)
      - Deep dark-teal recessed mortar core (real 0.042 physical mortar grooves + 24-ray BVH crevice AO!)
      - REAL 3D rounded beveled limestone coping bricks across the top horizontal plane (ZERO washed-out flat plane!)
      - Seamless staggered brick layout so adjacent floor & floating platform tiles interlock cleanly with ZERO 1-tile grid seams!
    """
    clear_scene()
    rng = random.Random(222)
    parts_info = []

    # Deep dark-teal recessed mortar core (sits slightly recessed inside the 1x1x1 volume so every brick protrudes boldly!)
    C_MORTAR = (0.045, 0.145, 0.155)
    bm_core = bmesh.new()
    bmesh.ops.create_cube(bm_core, size=1.0)
    bmesh.ops.scale(bm_core, vec=(0.996, 0.920, 0.985), verts=bm_core.verts[:])
    parts_info.append((bm_core, C_MORTAR))

    # Photo 2 weathered dusty mint-verdigris / sage-seafoam limestone brick pigment palette (linear RGB!)
    brick_pal = [
        (0.155, 0.375, 0.330),
        (0.175, 0.405, 0.355),
        (0.140, 0.345, 0.310),
        (0.190, 0.425, 0.365),
        (0.150, 0.365, 0.340),
    ]

    def add_pillowed_brick(cx, cy, cz, sx, sy, sz, col, seed_off=0.0):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts[:])
        # Generous chunky Pixar miniature clay bevel on every single individual stone brick!
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(sx, sy, sz) * 0.19, segments=2, affect='EDGES', clamp_overlap=True)
        # Subtle handcrafted stone undulation
        for v in bm.verts:
            p = v.co
            w = 0.006 * math.sin(p.x * 16.0 + seed_off) * math.cos(p.z * 14.0 - seed_off)
            v.co = Vector((cx + p.x + w, cy + p.y + w * 0.6, cz + p.z + w * 0.5))
        parts_info.append((bm, col))

    # 3 Chunky running-bond courses across front (-Y), back (+Y), left (-X), right (+X)
    courses = 3
    ch = 1.0 / courses
    gap = 0.036
    bh = ch - gap

    for row in range(courses):
        cz = -0.5 + (row + 0.5) * ch
        # Running-bond stagger with seamless left/right edge interlock (ZERO dark vertical border between adjacent tiles!)
        if row % 2 == 0:
            x_spans = [(-0.25, 0.50 - gap), (0.25, 0.50 - gap)]
        else:
            # Half-bricks touch x = ±0.500 cleanly so adjacent tiles form continuous full-width running-bond stones!
            x_spans = [(-0.382, 0.244), (0.0, 0.50 - gap), (0.382, 0.244)]

        for bi, (bx, bw) in enumerate(x_spans):
            col = brick_pal[(row * 5 + bi * 3) % len(brick_pal)]
            add_pillowed_brick(bx, -0.455, cz, bw, 0.115, bh, col, row * 3.1 + bi * 1.7)
            add_pillowed_brick(bx,  0.455, cz, bw, 0.115, bh, col, row * 2.3 + bi * 2.9)

        y_spans = [(-0.25, 0.46), (0.25, 0.46)] if row % 2 == 0 else [(0.0, 0.52), (-0.36, 0.24), (0.36, 0.24)]
        for bi, (by, bw) in enumerate(y_spans):
            col = brick_pal[(row * 3 + bi * 2 + 1) % len(brick_pal)]
            add_pillowed_brick(-0.455, by, cz, 0.115, bw, bh, col, row * 4.1 + bi)
            add_pillowed_brick( 0.455, by, cz, 0.115, bw, bh, col, row * 4.7 + bi)

    # Top horizontal plane: interlocking beveled limestone coping slabs (seamless across x = ±0.50!)
    top_specs = [
        (-0.25, -0.25, 0.47, 0.47),
        ( 0.25, -0.25, 0.47, 0.47),
        (-0.382, 0.25, 0.244, 0.47),
        ( 0.00,  0.25, 0.47, 0.47),
        ( 0.382, 0.25, 0.244, 0.47),
    ]
    for ti, (tx, ty, tw, td) in enumerate(top_specs):
        col = brick_pal[(ti * 2 + 1) % len(brick_pal)]
        add_pillowed_brick(tx, ty, 0.458, tw, td, 0.095, col, 17.0 + ti * 2.1)

    # Merge into unified bmesh + bake crisp 24-ray BVH mortar crevice AO!
    master = bmesh.new()
    vert_cols = []
    for sub_bm, col in parts_info:
        sub_bm.verts.index_update()
        sub_bm.verts.ensure_lookup_table()
        vmap = {}
        for v in sub_bm.verts:
            nv = master.verts.new(v.co)
            vmap[v.index] = nv
            vert_cols.append(col)
        for f in sub_bm.faces:
            try:
                master.faces.new([vmap[v.index] for v in f.verts])
            except ValueError:
                pass
        sub_bm.free()

    me = bpy.data.meshes.new('W2StoneMasonry')
    master.to_mesh(me)
    master.free()

    obj = bpy.data.objects.new('W2StoneMasonry', me)
    bpy.context.collection.objects.link(obj)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_smooth()

    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.normal_update()
    bvh = BVHTree.FromBMesh(bm)

    v_ao = {}
    for v in bm.verts:
        p = v.co
        n = v.normal.normalized() if v.normal.length > 1e-6 else Vector((0, 0, 1))
        up = Vector((0, 0, 1)) if abs(n.z) < 0.92 else Vector((1, 0, 0))
        t1 = n.cross(up).normalized()
        t2 = n.cross(t1).normalized()
        occluded = 0.0
        for d in HEMI_DIRS:
            ray_dir = (t1 * d.x + t2 * d.y + n * d.z).normalized()
            loc, _nor, _idx, dist = bvh.ray_cast(p + n * 0.003, ray_dir, 0.22)
            if loc is not None:
                occluded += 1.0 - (dist / 0.22) * 0.5
        ao = max(0.24, 1.0 - (occluded / len(HEMI_DIRS)) * 0.78)
        v_ao[v.index] = (ao, n.z)
    bm.to_mesh(me)
    bm.free()

    attr = me.color_attributes.new(name='Color', type='BYTE_COLOR', domain='CORNER')
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            ao, nz = v_ao[vi]
            r, g, b = vert_cols[vi] if vi < len(vert_cols) else C_MORTAR
            # Keep top faces rich mint-verdigris (slightly dimmer than front so overhead sun doesn't wash them white!)
            top_bal = 0.86 if nz > 0.6 else (0.94 + 0.14 * max(0.0, nz))
            attr.data[li].color = (
                max(0.0, min(1.0, r * ao * top_bal)),
                max(0.0, min(1.0, g * ao * top_bal)),
                max(0.0, min(1.0, b * ao * top_bal)),
                1.0,
            )

    mat = make_vcol_mat('M_DioramaW2Stone3D', roughness=0.84, metallic=0.0)
    obj.data.materials.append(mat)
    export_glb([obj], 'w2_stone_brick_block.glb')


def build_clean_reef_pillar(role):
    """
    Sculpted Pixar Miniature Coral-Encrusted Reef Pillar (Round 6 — ZERO smooth Play-Doh sausages!):
      - Craggy terraced ocean-carved limestone reef rock matching Photo 2's 9.7/10 reef cliffs
      - Integrated, properly-scaled bold Pixar clay coral colonies (staghorn bouquets, yellow tube sponges,
        turquoise finger coral, pink/lavender brain coral domes, mossy stone shelves)
      - Flat-bottomed grounded rocky plinth seated flush on the stone ledge (never overhangs front wall!)
    """
    clear_scene()
    parts_info = []

    C_ROCK_LO = (0.14, 0.34, 0.36)   # Deep weathered reef limestone shadow
    C_ROCK_HI = (0.24, 0.48, 0.46)   # Sunlit seafoam limestone ledge
    C_MOSS    = (0.16, 0.44, 0.22)   # Sea-moss accent on rocky ledges
    C_PINK    = (0.94, 0.28, 0.38)   # Bold vibrant Pixar coral-pink staghorn
    C_ORANGE  = (0.96, 0.46, 0.22)   # Warm coral-peach reef colony
    C_YELLOW  = (0.98, 0.72, 0.14)   # Sunny golden yellow tube sponge
    C_TEAL    = (0.12, 0.68, 0.72)   # Plump turquoise finger coral
    C_MAGENTA = (0.86, 0.26, 0.56)   # Vibrant magenta brain-coral dome

    def add_craggy_rock_column(z0, z1, r_bot, r_top, phase, col, cap_bot=False, cap_top=False):
        """Craggy, faceted, ocean-carved stepped limestone column (seamless boundary radius r=0.35 at internal joints!)."""
        bm = bmesh.new()
        rings = 14
        segs = 22
        grid = []
        for iz in range(rings + 1):
            t = iz / rings
            z = z0 + (z1 - z0) * t
            env = math.sin(t * math.pi)
            # Stepped geological limestone shelf overhangs in the middle while welding cleanly at t=0,1!
            shelf = 0.08 * env * math.sin(t * math.pi * 3.0 + phase)
            r_base = r_bot + (r_top - r_bot) * t + shelf
            if cap_top and t > 0.65:
                ct = (t - 0.65) / 0.35
                r_base *= math.cos(ct * math.pi * 0.46)
            row = []
            for js in range(segs):
                ang = (js / segs) * math.tau
                # Craggy sculpted limestone ridges (continuous across joints + rich mid-rock facets!)
                crag_join = 0.07 * math.sin(ang * 5.0 + 0.4) + 0.05 * math.cos(ang * 3.0 - 0.8)
                crag_mid = 0.10 * env * (math.sin(ang * 6.0 + phase + t * 3.5) * 0.6 + math.cos(ang * 4.0 - t * 4.2 + phase) * 0.4)
                r = r_base * (1.0 + crag_join + crag_mid)
                x = math.cos(ang) * r
                y = math.sin(ang) * r * 0.86
                row.append(bm.verts.new((x, y, z)))
            grid.append(row)
        for iz in range(rings):
            for js in range(segs):
                jn = (js + 1) % segs
                bm.faces.new((grid[iz][js], grid[iz][jn], grid[iz + 1][jn], grid[iz + 1][js]))
        if cap_bot:
            bm.faces.new(grid[0][::-1])
        if cap_top:
            bm.faces.new(grid[-1])
        parts_info.append((bm, col))

    def add_rock_shelf(center, radii, col, seed_off=0.0):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
        cx, cy, cz = center
        rx, ry, rz = radii
        for v in bm.verts:
            p = v.co
            n = 0.12 * math.sin(p.x * 4.5 + seed_off) * math.cos(p.y * 4.2 - seed_off) + 0.06 * math.sin(p.z * 7.0)
            # Flattened stepped reef-shelf look matching Photo 2's background cliffs!
            pz = math.copysign(abs(p.z) ** 0.72, p.z)
            v.co = Vector((cx + p.x * rx * (1.0 + n), cy + p.y * ry * (1.0 + n), cz + pz * rz))
        parts_info.append((bm, col))

    def add_brain_dome(center, radii, col, seed_off=0.0):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
        cx, cy, cz = center
        rx, ry, rz = radii
        for v in bm.verts:
            p = v.co
            # Characteristic brain-coral labyrinth ridges!
            ridge = 0.14 * math.sin(p.x * 14.0 + math.sin(p.z * 11.0 + seed_off) * 2.2) * math.cos(p.y * 12.0 - seed_off)
            v.co = Vector((cx + p.x * rx * (1.0 + ridge), cy + p.y * ry * (1.0 + ridge), cz + p.z * rz * (1.0 + ridge * 0.7)))
        parts_info.append((bm, col))

    def add_smooth_branch(p0, p1, r0, r1, col):
        v0, v1 = Vector(p0), Vector(p1)
        dv = v1 - v0
        L = dv.length
        if L < 1e-4:
            return
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=14, radius1=r0, radius2=r1, depth=L)
        rot = Vector((0, 0, 1)).rotation_difference(dv.normalized()).to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=Matrix.Translation((v0 + v1) * 0.5) @ rot, verts=bm.verts[:])
        parts_info.append((bm, col))
        bm_tip = bmesh.new()
        bmesh.ops.create_icosphere(bm_tip, subdivisions=2, radius=r1 * 1.05)
        bmesh.ops.transform(bm_tip, matrix=Matrix.Translation(v1), verts=bm_tip.verts[:])
        parts_info.append((bm_tip, col))

    def add_smooth_tube(base, direction, length, r0, r1, col):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=14, radius1=r0, radius2=r1, depth=length)
        for v in bm.verts:
            if v.co.z > length * 0.40 and math.hypot(v.co.x, v.co.y) < r1 * 0.52:
                v.co.z -= r1 * 0.52
        d = Vector(direction).normalized()
        rot = Vector((0, 0, 1)).rotation_difference(d).to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(base) + d * (length * 0.45)) @ rot, verts=bm.verts[:])
        parts_info.append((bm, col))

    if role == 'base':
        # Flat-bottomed craggy reef plinth seated strictly >= -0.495 + bold coral colonies wrapping front & sides!
        add_craggy_rock_column(-0.495, 0.502, 0.42, 0.35, 0.5, C_ROCK_LO, cap_bot=True, cap_top=False)
        add_rock_shelf((0.0, -0.04, -0.34), (0.45, 0.36, 0.16), C_ROCK_HI, 1.2)
        # Bold golden tube sponge cluster prominently seated on front-left ledge!
        add_smooth_tube((-0.26, -0.22, -0.44), (-0.28, -0.22, 1.0), 0.38, 0.082, 0.072, C_YELLOW)
        add_smooth_tube((-0.14, -0.26, -0.44), (-0.06, -0.26, 1.0), 0.30, 0.072, 0.062, C_YELLOW)
        add_smooth_tube((-0.34, -0.14, -0.44), (-0.48, -0.10, 0.9), 0.25, 0.064, 0.054, C_YELLOW)
        # Bold magenta brain-coral dome & turquoise fingers on front-right base!
        add_brain_dome((0.24, -0.22, -0.32), (0.18, 0.16, 0.14), C_MAGENTA, 3.1)
        add_rock_shelf((-0.02, -0.24, -0.40), (0.20, 0.12, 0.09), C_MOSS, 4.2)
    elif role == 'mid0':
        # Craggy stepped limestone reef rock + integrated coral-pink brain dome & protruding reef shelf!
        add_craggy_rock_column(-0.502, 0.502, 0.35, 0.35, 1.7, C_ROCK_HI, cap_bot=False, cap_top=False)
        add_rock_shelf((-0.16, -0.12, 0.02), (0.34, 0.28, 0.18), C_ROCK_LO, 5.1)
        add_brain_dome((-0.24, -0.24, 0.14), (0.18, 0.16, 0.15), C_PINK, 6.4)
        add_smooth_branch((0.20, -0.22, -0.18), (0.36, -0.28, 0.08), 0.068, 0.052, C_ORANGE)
        add_smooth_branch((0.28, -0.25, -0.05), (0.42, -0.26, 0.18), 0.054, 0.042, C_ORANGE)
    elif role == 'mid1':
        # Craggy stepped limestone reef rock + integrated bold turquoise finger-coral colony!
        add_craggy_rock_column(-0.502, 0.502, 0.35, 0.35, 3.3, C_ROCK_LO, cap_bot=False, cap_top=False)
        add_rock_shelf((0.16, -0.10, -0.04), (0.34, 0.28, 0.17), C_ROCK_HI, 7.8)
        for k, (dx, dz, h) in enumerate(((-0.08, 0.04, 0.26), (0.04, 0.08, 0.32), (0.16, 0.02, 0.28), (0.24, -0.04, 0.22))):
            p0 = Vector((0.12 + dx * 0.5, -0.20, -0.02))
            p1 = p0 + Vector((dx * 1.1 + 0.12, -0.16, h)).normalized() * h
            add_smooth_branch(p0, p1, 0.064, 0.052, C_TEAL)
        add_smooth_tube((-0.24, -0.20, -0.12), (-0.42, -0.25, 0.92), 0.26, 0.064, 0.054, C_YELLOW)
    else:
        # 'top': Broad terraced reef-rock cap crowned with a LARGE HEROIC Photo-2-scale Pixar coral garden!
        add_craggy_rock_column(-0.502, 0.04, 0.35, 0.38, 0.9, C_ROCK_HI, cap_bot=False, cap_top=True)
        add_rock_shelf((0.0, -0.04, -0.06), (0.44, 0.36, 0.18), C_ROCK_LO, 9.4)
        # HEROIC large vibrant pink staghorn coral bouquet filling the crown!
        root = Vector((-0.06, -0.04, 0.00))
        mid = Vector((-0.08, -0.06, 0.24))
        add_smooth_branch(root, mid, 0.105, 0.082, C_PINK)
        add_smooth_branch(mid, (-0.36, -0.08, 0.44), 0.078, 0.060, C_PINK)
        add_smooth_branch((-0.24, -0.07, 0.34), (-0.28, -0.12, 0.49), 0.060, 0.048, C_PINK)
        add_smooth_branch(mid, (0.04, -0.08, 0.49), 0.078, 0.060, C_PINK)
        add_smooth_branch((-0.02, -0.06, 0.28), (0.28, -0.08, 0.45), 0.070, 0.054, C_PINK)
        add_smooth_branch((0.14, -0.07, 0.36), (0.18, -0.12, 0.49), 0.056, 0.044, C_PINK)
        # Bold golden tube sponges & turquoise coral tucked prominently on front flanks of the crown!
        add_smooth_tube((0.24, -0.18, -0.04), (0.34, -0.22, 1.0), 0.36, 0.078, 0.066, C_YELLOW)
        add_smooth_tube((0.34, -0.12, -0.06), (0.50, -0.12, 0.9), 0.28, 0.066, 0.054, C_YELLOW)
        add_brain_dome((-0.26, -0.22, 0.06), (0.16, 0.14, 0.12), C_TEAL, 11.2)

    # Merge into unified bmesh + clamp strictly inside hitbox (never overhangs front stone wall!)
    master = bmesh.new()
    vert_cols = []
    for sub_bm, col in parts_info:
        sub_bm.verts.index_update()
        sub_bm.verts.ensure_lookup_table()
        vmap = {}
        for v in sub_bm.verts:
            nv = master.verts.new(v.co)
            vmap[v.index] = nv
            vert_cols.append(col)
        for f in sub_bm.faces:
            try:
                master.faces.new([vmap[v.index] for v in f.verts])
            except ValueError:
                pass
        sub_bm.free()

    for v in master.verts:
        v.co.x = max(-0.46, min(0.46, v.co.x))
        v.co.y = max(-0.38, min(0.38, v.co.y))
        if role == 'base':
            v.co.z = max(-0.495, v.co.z)
        if role == 'top':
            v.co.z = min(0.50, v.co.z)

    me = bpy.data.meshes.new(f'ReefPillar_{role}')
    master.to_mesh(me)
    master.free()

    obj = bpy.data.objects.new(f'ReefPillar_{role}', me)
    bpy.context.collection.objects.link(obj)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_smooth()

    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.normal_update()
    bvh = BVHTree.FromBMesh(bm)

    v_ao = {}
    for v in bm.verts:
        p = v.co
        n = v.normal.normalized() if v.normal.length > 1e-6 else Vector((0, 0, 1))
        up = Vector((0, 0, 1)) if abs(n.z) < 0.92 else Vector((1, 0, 0))
        t1 = n.cross(up).normalized()
        t2 = n.cross(t1).normalized()
        occluded = 0.0
        for d in HEMI_DIRS:
            ray_dir = (t1 * d.x + t2 * d.y + n * d.z).normalized()
            loc, _nor, _idx, dist = bvh.ray_cast(p + n * 0.004, ray_dir, 0.45)
            if loc is not None:
                occluded += 1.0 - (dist / 0.45) * 0.55
        ao = max(0.36, 1.0 - (occluded / len(HEMI_DIRS)) * 0.60)
        v_ao[v.index] = (ao, p.z, n.z)
    bm.to_mesh(me)
    bm.free()

    attr = me.color_attributes.new(name='Color', type='BYTE_COLOR', domain='CORNER')
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            ao, pz, nz = v_ao[vi]
            r, g, b = vert_cols[vi] if vi < len(vert_cols) else C_ROCK_LO
            # Bake crisp grounded base AO right at the foot of 'base' pillar!
            base_ao = 0.58 + 0.42 * max(0.0, min(1.0, (pz + 0.50) / 0.24)) if role == 'base' else 1.0
            top_lift = 0.94 + 0.22 * max(0.0, nz)
            attr.data[li].color = (
                max(0.0, min(1.0, r * ao * top_lift * base_ao)),
                max(0.0, min(1.0, g * ao * top_lift * base_ao)),
                max(0.0, min(1.0, b * ao * top_lift * base_ao)),
                1.0,
            )

    mat = make_vcol_mat('M_DioramaW2CoralSculpt', roughness=0.72, metallic=0.0)
    obj.data.materials.append(mat)
    export_glb([obj], f'w2_coral_pillar_{role}.glb')


def main():
    print(f'Sculpting Round-5 Pixar Diorama Hero Meshes -> {OUT_DIR}')
    build_question_block()
    build_grass_cap()
    build_oval_gold_coin()
    build_w2_sculpted_masonry_block()
    build_clean_reef_pillar('base')
    build_clean_reef_pillar('mid0')
    build_clean_reef_pillar('mid1')
    build_clean_reef_pillar('top')
    print('DONE: Exported 8 sculpted Round-5 Diorama Hero GLBs!')


if __name__ == '__main__':
    main()

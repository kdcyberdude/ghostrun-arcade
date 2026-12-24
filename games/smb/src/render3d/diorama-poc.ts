// Hybrid 2.5D Photorealistic Diorama + Sculpted Pixar Hero PBR 3D Tile POC for World 1-1 (Overworld) & World 2-2 (Underwater).
// Round-4 Masterpiece Polish:
//  - W1: Seamless continuous velvety grass carpet (zero 1-tile vertical seams, organic world-X tooth variation, rich dark overhang AO shadow),
//        borderless satin-gold 3D '?' block with studio softbox sheen & thick beveled 3D ceramic '?',
//        chunky 3-course pillowed terracotta bricks, gap-free stairs, directional pipe shadows & grass-tuft collars!
//  - W2: 0.78:1 tall-oval 3D domed 24k gold coins with sweeping specular & crisp 4-point diamond star glints,
//        4 clean non-repeating sculpted Pixar reef-rock columns (smooth terraced reef limestone + bold clean clay corals, zero sprinkles!),
//        chiseled pillowed mint-verdigris limestone floor & floating platforms with crisp top-ledge caustic filaments,
//        and lush multi-species coral gardens firmly embedded on the brick ledge (zero floating props, zero shadow-box halos!).
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {mergeGeometries,mergeVertices} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {Part} from './kit.js';
import type {FloorSupport} from './layout.js';
import {toyUniforms} from './toy-uniforms.js';
import {getToyPbrSet} from './toy-materials.js';

const BASE = (import.meta.env?.BASE_URL ?? '/') + 'assets3d/diorama/';
const loader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();
const texCache = new Map<string, THREE.Texture>();
const texLoadWaiters = new Map<string, (() => void)[]>();
const packedTexCache = new Map<string, THREE.DataTexture>();
const glbCache = new Map<string, Part[]>();
let loadPromise: Promise<void> | null = null;

const CORE_FILES: [string, boolean, boolean][] = [
 ['w1_bg_panorama.jpg', true, true],
 ['w1_brick_albedo.jpg', true, true],
 ['w1_brick_normal.jpg', false, true],
 ['w1_brick_rough.jpg', false, true],
 ['w1_hard_albedo.jpg', true, false],
 ['w1_hard_normal.jpg', false, false],
 ['w1_hard_rough.jpg', false, false],
 ['w1_grass_top_albedo.jpg', true, true],
 ['w1_grass_top_normal.jpg', false, true],
 ['w1_grass_top_rough.jpg', false, true],
 ['w1_grass_surface_albedo.jpg', true, true],
 ['w1_grass_surface_normal.jpg', false, true],
 ['w1_grass_surface_rough.jpg', false, true],
 ['w1_question_albedo.jpg', true, false],
 ['w1_question_normal.jpg', false, false],
 ['w1_question_rough.jpg', false, false],
 ['prop_w1_tree.png', true, false],
 ['prop_w1_bush.png', true, false],
 ['prop_w1_tuft.png', true, false],
 // Small biome masonry maps preloaded upfront so packed albedo+roughness textures build at boot (zero mid-gameplay canvas/upload stalls on level transitions!).
 ['w2_seastone_albedo.jpg', true, true],
 ['w2_seastone_normal.jpg', false, true],
 ['w2_seastone_rough.jpg', false, true],
 ['ug_brick_albedo.jpg', true, true],
 ['ug_brick_normal.jpg', false, true],
 ['ug_brick_rough.jpg', false, true],
 ['castle_stone_albedo.jpg', true, true],
 ['castle_stone_normal.jpg', false, true],
 ['castle_stone_rough.jpg', false, true],
 ['night_brick_albedo.jpg', true, true],
 ['night_brick_normal.jpg', false, true],
 ['night_brick_rough.jpg', false, true],
 ['snow_brick_albedo.jpg', true, true],
 ['snow_brick_normal.jpg', false, true],
 ['snow_brick_rough.jpg', false, true],
];
/** Non-Overworld biome panoramas and props: loaded on-demand (or idle-prefetched in background). */
const LAZY_FILE_META = new Map<string, [boolean, boolean]>([
 ['w2_bg_panorama.jpg', [true, true]],
 ['ug_bg_panorama.jpg', [true, true]],
 ['castle_bg_panorama.jpg', [true, true]],
 ['night_bg_panorama.jpg', [true, true]],
 ['snow_bg_panorama.jpg', [true, true]],
 ['snow_twilight_bg_panorama.jpg', [true, true]],
 ['ocean_bg_panorama.jpg', [true, true]],
 ['dusk_bg_panorama.jpg', [true, true]],
 ['prop_w2_coral_pink.png', [true, false]],
 ['prop_w2_kelp.png', [true, false]],
 ['prop_w2_tubes_yellow.png', [true, false]],
 ['prop_w2_coral_teal.png', [true, false]],
 ['prop_w2_coral_brain.png', [true, false]],
 ['prop_snow_pine.png', [true, false]],
 ['prop_snow_bush_fence.png', [true, false]],
 ['prop_crystal_amethyst.png', [true, false]],
 ['prop_crystal_cyan.png', [true, false]],
]);

const HERO_GLBS = [
 'diorama_question.glb',
 'diorama_grass_cap.glb',
 'diorama_coin_oval.glb',
 'w2_stone_brick_block.glb',
 'w2_coral_pillar_base.glb',
 'w2_coral_pillar_mid0.glb',
 'w2_coral_pillar_mid1.glb',
 'w2_coral_pillar_top.glb',
];

function loadTex(file: string, srgb: boolean, repeat: boolean): Promise<void> {
 if (texCache.has(file)) return Promise.resolve();
 return new Promise(resolve => {
  const t = loader.load(
   BASE + file,
   tex => {
    tex.needsUpdate = true;
    const ws = texLoadWaiters.get(file);
    if (ws) {
     texLoadWaiters.delete(file);
     for (const fn of ws) fn();
    }
    resolve();
   },
   undefined,
   () => resolve(),
  );
  t.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = repeat && !file.includes('_bg_panorama') ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  // Camera-facing panoramas & flat sprite cards never benefit from anisotropy; front-facing bricks need at most 2x.
  t.anisotropy = (file.includes('_bg_panorama') || file.startsWith('prop_')) ? 1 : 2;
  t.userData.sharedTex = true;
  texCache.set(file, t);
 });
}

function whenTexReady(file: string, cb: () => void): void {
 const t = getDioramaTex(file);
 const img = t?.image as HTMLImageElement | undefined;
 if (img && img.complete && img.naturalWidth > 0) {
  cb();
  return;
 }
 let list = texLoadWaiters.get(file);
 if (!list) {
  list = [];
  texLoadWaiters.set(file, list);
 }
 list.push(cb);
}

/** Pack albedo RGB (sRGB) + roughness G (linear) into a single RGBA8 DataTexture (eliminates 1 full texture fetch/pixel with 0 premultiplication loss!).
 *  Binds directly to `mat` once both images load so WebGL2 immutable texStorage2D never locks onto a 1x1 placeholder. */
const packedWaiters = new Map<string, THREE.MeshStandardMaterial[]>();
function bindPackedAlbedoRough(mat: THREE.MeshStandardMaterial, albFile: string, rghFile: string): boolean {
 const alb = getDioramaTex(albFile);
 const rgh = getDioramaTex(rghFile);
 if (!alb || !rgh) return false;
 const key = `${albFile}|${rghFile}`;
 const existing = packedTexCache.get(key);
 if (existing) {
  mat.map = existing;
  return true;
 }
 mat.map = alb; // temporary RGB while lazy image loads (alpha = 1.0 -> roughnessFactor = roughness)
 let mats = packedWaiters.get(key);
 const first = !mats;
 if (!mats) {
  mats = [];
  packedWaiters.set(key, mats);
 }
 mats.push(mat);
 if (!first) return true;

 const tryPack = () => {
  if (packedTexCache.has(key)) return;
  const ai = alb.image as HTMLImageElement | undefined;
  const ri = rgh.image as HTMLImageElement | undefined;
  if (!ai || !ri || !ai.naturalWidth || !ri.naturalWidth) return;
  const w = ai.naturalWidth, h = ai.naturalHeight;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(ai, 0, 0, w, h);
  const aData = ctx.getImageData(0, 0, w, h).data;
  ctx.drawImage(ri, 0, 0, w, h);
  const rData = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < out.length; i += 4) {
   out[i] = aData[i];
   out[i + 1] = aData[i + 1];
   out[i + 2] = aData[i + 2];
   out[i + 3] = rData[i + 1];
  }
  const dt = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  dt.wrapS = alb.wrapS;
  dt.wrapT = alb.wrapT;
  dt.colorSpace = THREE.SRGBColorSpace;
  dt.minFilter = THREE.LinearMipmapLinearFilter;
  dt.magFilter = THREE.LinearFilter;
  dt.generateMipmaps = true;
  dt.flipY = true;
  dt.anisotropy = 2;
  dt.userData.sharedTex = true;
  dt.needsUpdate = true;
  packedTexCache.set(key, dt);
  const list = packedWaiters.get(key);
  if (list) {
   packedWaiters.delete(key);
   for (const m of list) {
    m.map = dt;
   }
  }
 };
 whenTexReady(albFile, tryPack);
 whenTexReady(rghFile, tryPack);
 return true;
}

function loadHeroGlb(file: string): Promise<void> {
 return new Promise(resolve => {
  gltfLoader.load(
   BASE + file,
   gltf => {
    const parts: Part[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(obj => {
     const m = obj as THREE.Mesh;
     if (!m.isMesh || !m.geometry) return;
     const optGeo = m.geometry.index ? m.geometry : mergeVertices(m.geometry, 1e-4);
     if (optGeo !== m.geometry) m.geometry.dispose();
     optGeo.userData.sharedKit = true;
     const mats = Array.isArray(m.material) ? m.material : [m.material];
     const mat = mats[0] as THREE.MeshStandardMaterial;
     parts.push({ geometry: optGeo, material: mat, matrix: m.matrixWorld.clone() });
    });
    glbCache.set(file, parts);
    resolve();
   },
   undefined,
   () => resolve(),
  );
 });
}

export function preloadDioramaPoc(): Promise<void> {
 if (loadPromise) return loadPromise;
 loadPromise = Promise.all([
  ...CORE_FILES.map(([f, srgb, rep]) => loadTex(f, srgb, rep)),
  ...HERO_GLBS.map(f => loadHeroGlb(f)),
 ]).then(() => undefined);
 return loadPromise;
}

export function getDioramaTex(file: string): THREE.Texture | undefined {
 const existing = texCache.get(file);
 if (existing) return existing;
 const meta = LAZY_FILE_META.get(file);
 if (meta) {
  void loadTex(file, meta[0], meta[1]);
  return texCache.get(file);
 }
 return undefined;
}

const INV_ACES_GLSL = `
// Fast sqrt-chain approximation of pow(y, 1.05) * 1.05 (max error 0.042/255 across [0,1], zero pow() transcendentals).
vec3 invACES(vec3 y){
 y=clamp(y,vec3(0.0),vec3(1.0));
 vec3 s4=sqrt(sqrt(sqrt(sqrt(y))));
 return y*(0.20+0.80*s4)*1.05;
}
`;

/** Strip provably invisible -Z back faces (or keep front+bevel only for 4-neighbor-surrounded interior wall bricks) and index vertices. */
function optimizeBlockGeometry(src: THREE.BufferGeometry, mode: 'noBack' | 'frontOnly', computeTan = false): THREE.BufferGeometry {
 const nonIdx = src.index ? src.toNonIndexed() : src;
 const pos = nonIdx.attributes.position as THREE.BufferAttribute;
 const triCount = Math.floor(pos.count / 3);
 nonIdx.computeBoundingBox();
 const bb = nonIdx.boundingBox!;
 const zSpan = Math.max(1e-4, bb.max.z - bb.min.z);
 const backCutZ = bb.min.z + zSpan * 0.16;
 const frontCutZ = bb.max.z - zSpan * 0.16;
 const keepTris: number[] = [];
 for (let t = 0; t < triCount; t++) {
  const i0 = t * 3, i1 = i0 + 1, i2 = i0 + 2;
  const x0 = pos.getX(i0), y0 = pos.getY(i0), z0 = pos.getZ(i0);
  const x1 = pos.getX(i1), y1 = pos.getY(i1), z1 = pos.getZ(i1);
  const x2 = pos.getX(i2), y2 = pos.getY(i2), z2 = pos.getZ(i2);
  const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
  const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  const nnz = len > 1e-8 ? nz / len : 0;
  if (mode === 'noBack') {
   if (nnz < -0.20 && z0 <= backCutZ && z1 <= backCutZ && z2 <= backCutZ) continue;
  } else {
   // Interior wall brick: top, bottom, left, right & back are 100% occluded by solid neighbors; keep ONLY triangles strictly on the front face + 4 front bevel borders!
   if (nnz < -0.05) continue;
   if (Math.min(z0, z1, z2) < frontCutZ) continue;
  }
  keepTris.push(t);
 }
 const out = new THREE.BufferGeometry();
 const keepVerts = keepTris.length * 3;
 for (const name of Object.keys(nonIdx.attributes)) {
  const attr = nonIdx.attributes[name] as THREE.BufferAttribute;
  const itemSize = attr.itemSize;
  const arr = new (attr.array.constructor as Float32ArrayConstructor)(keepVerts * itemSize);
  for (let k = 0; k < keepTris.length; k++) {
   const srcOff = keepTris[k] * 3 * itemSize;
   const dstOff = k * 3 * itemSize;
   for (let j = 0; j < 3 * itemSize; j++) arr[dstOff + j] = attr.array[srcOff + j];
  }
  out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize, attr.normalized));
 }
 if (nonIdx !== src) nonIdx.dispose();
 const indexed = mergeVertices(out, 1e-4);
 out.dispose();
 if (computeTan && indexed.index && indexed.attributes.normal && indexed.attributes.uv) {
  indexed.computeTangents();
 }
 indexed.userData.sharedKit = true;
 return indexed;
}

// Cached shared geometries
let sharedStairBox: THREE.BufferGeometry | null = null;
let sharedFloatingBrickBox: THREE.BufferGeometry | null = null;
let sharedInteriorBrickBox: THREE.BufferGeometry | null = null;
let sharedFloatingStoneBox: THREE.BufferGeometry | null = null;
let sharedSeamlessFloorBox: THREE.BufferGeometry | null = null;
let sharedGroundBrickBodyBox: THREE.BufferGeometry | null = null;
let sharedPipeShadowGeo: THREE.BufferGeometry | null = null;
let sharedStairShadowGeo: THREE.BufferGeometry | null = null;

/** Gap-free pillowed staircase block (1.004 overlap removes all hairline black gaps between steps!). */
function getStairBox() {
 if (!sharedStairBox) {
  const raw = new RoundedBoxGeometry(1.004, 1.004, 1.0, 2, 0.048);
  sharedStairBox = optimizeBlockGeometry(raw, 'noBack', true);
  raw.dispose();
 }
 return sharedStairBox;
}

/** Exact 18-triangle, 16-vertex front-beveled tile for 4-neighbor-surrounded interior wall bricks (54x fewer tris than RoundedBox seg=4!).
 *  Matches RoundedBoxGeometry(1.002, 1.002, 1.0, 4, 0.062) front face UVs (0.0499..0.9501 across [-0.439,+0.439]) and bevel normals! */
function makeBeveledFrontGeo(size = 1.002, r = 0.062): THREE.BufferGeometry {
 const h = size * 0.5, inner = h - r, zF = 0.5, zB = 0.5 - r * 0.293;
 const xs = [-h, -inner, inner, h];
 const ys = [-h, -inner, inner, h];
 const us = [0.0, 0.0499, 0.9501, 1.0];
 const pos = new Float32Array(16 * 3);
 const nor = new Float32Array(16 * 3);
 const uv = new Float32Array(16 * 2);
 for (let iy = 0; iy < 4; iy++) {
  for (let ix = 0; ix < 4; ix++) {
   const idx = iy * 4 + ix;
   const x = xs[ix], y = ys[iy];
   const ex = ix === 0 ? -1 : ix === 3 ? 1 : 0;
   const ey = iy === 0 ? -1 : iy === 3 ? 1 : 0;
   const onEdge = ex !== 0 || ey !== 0;
   pos[idx * 3] = x;
   pos[idx * 3 + 1] = y;
   pos[idx * 3 + 2] = onEdge ? zB : zF;
   // Exact 45-degree bevel crest normal matching RoundedBoxGeometry at z = 0.4818
   const nx = ex * 0.7071, ny = ey * 0.7071, nz = onEdge ? 0.7071 : 1.0;
   const nl = Math.hypot(nx, ny, nz);
   nor[idx * 3] = nx / nl;
   nor[idx * 3 + 1] = ny / nl;
   nor[idx * 3 + 2] = nz / nl;
   uv[idx * 2] = us[ix] * 0.72 + 0.08;
   uv[idx * 2 + 1] = us[iy] * 0.72 + 0.04;
  }
 }
 const indices: number[] = [];
 for (let iy = 0; iy < 3; iy++) {
  for (let ix = 0; ix < 3; ix++) {
   const a = iy * 4 + ix, b = a + 1, c = a + 4, d = c + 1;
   indices.push(a, b, d, a, d, c);
  }
 }
 const g = new THREE.BufferGeometry();
 g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
 g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
 g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
 g.setIndex(indices);
 g.computeTangents();
 g.userData.sharedKit = true;
 return g;
}

/** Pillowed 1x1x1 floating brick block with 0.72x UV scale -> exact Photo 1 chunky 3-course clay bricks! */
function makeBrickBaseGeo() {
 const g = new RoundedBoxGeometry(1.002, 1.002, 1.0, 1, 0.062);
 const uv = g.attributes.uv;
 for (let i = 0; i < uv.count; i++) {
  // Offset cleanly so brick mortar never hugs the outer bevel edge as a dark outline!
  uv.setXY(i, uv.getX(i) * 0.72 + 0.08, uv.getY(i) * 0.72 + 0.04);
 }
 uv.needsUpdate = true;
 return g;
}
function getFloatingBrickBox() {
 if (!sharedFloatingBrickBox) {
  const raw = makeBrickBaseGeo();
  sharedFloatingBrickBox = optimizeBlockGeometry(raw, 'noBack', true);
  raw.dispose();
 }
 return sharedFloatingBrickBox;
}
function getInteriorBrickBox() {
 if (!sharedInteriorBrickBox) {
  sharedInteriorBrickBox = makeBeveledFrontGeo(1.002, 0.062);
 }
 return sharedInteriorBrickBox;
}

/** Pillowed chiseled rounded-edge floating limestone block for World 2-2 platforms! */
function getFloatingStoneBox() {
 if (!sharedFloatingStoneBox) {
  const raw = new RoundedBoxGeometry(1.002, 1.002, 1.0, 2, 0.068);
  sharedFloatingStoneBox = optimizeBlockGeometry(raw, 'noBack');
  raw.dispose();
 }
 return sharedFloatingStoneBox;
}

function getSeamlessFloorBox() {
 if (!sharedSeamlessFloorBox) {
  const raw = new THREE.BoxGeometry(1.002, 1.002, 1.0);
  sharedSeamlessFloorBox = optimizeBlockGeometry(raw, 'noBack');
  raw.dispose();
 }
 return sharedSeamlessFloorBox;
}

/** Brick body strictly beneath the 3D overhanging grass cap (ends at y = +0.435 -> ZERO red-brown bleed through grass crease!). */
function getGroundBrickBodyBox() {
 if (!sharedGroundBrickBodyBox) {
  const raw = new THREE.BoxGeometry(1.002, 0.938, 1.0);
  raw.translate(0, -0.032, 0);
  sharedGroundBrickBodyBox = optimizeBlockGeometry(raw, 'noBack');
  raw.dispose();
 }
 return sharedGroundBrickBodyBox;
}

/**
 * Inject continuous World-Space Triplanar UV mapping (ZERO 1-tile grid seams!),
 * warm per-brick organic clay/stone variation, and matte top-face anti-glare!
 */
function applyWorldSpaceMasonry(mat: THREE.MeshStandardMaterial, uvScale = 0.62, topDim = 0.74, tag = 'ws-brick', packedRough = false) {
 const prev = mat.onBeforeCompile;
 mat.onBeforeCompile = (sh, r) => {
  prev?.(sh, r);
  sh.vertexShader = sh.vertexShader
   .replace('#include <common>', '#include <common>\nvarying vec2 vWsXY;\nvarying float vWsTopMul;')
   .replace(
    '#include <uv_vertex>',
    `#include <uv_vertex>
    {
     vec4 mw4 = vec4(position, 1.0);
     #ifdef USE_INSTANCING
     mw4 = instanceMatrix * mw4;
     #endif
     vec3 mwP = (modelMatrix * mw4).xyz;
     vWsXY = mwP.xy;
     vWsTopMul = mix(1.0, ${topDim.toFixed(3)}, smoothstep(0.45, 0.85, normal.y));
     vec3 an = abs(normal);
     vec2 wsUv = an.y > 0.5 ? mwP.xz : (an.x > 0.5 ? mwP.zy : mwP.xy);
     wsUv *= ${uvScale.toFixed(3)};
     #ifdef USE_MAP
     vMapUv = wsUv;
     #endif
     #ifdef USE_NORMALMAP
     vNormalMapUv = wsUv;
     #endif
     #ifdef USE_ROUGHNESSMAP
     vRoughnessMapUv = wsUv;
     #endif
    }`,
   );
  sh.fragmentShader = sh.fragmentShader
   .replace(
    '#include <common>',
    `#include <common>
    varying vec2 vWsXY;
    varying float vWsTopMul;
    float wsHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}`,
   )
   .replace(
    '#include <color_fragment>',
    `#include <color_fragment>
    // Handcrafted per-brick warm/cool clay & limestone tonal variation (Photo 1 & Photo 2!)
    float bRow = floor(vWsXY.y * ${(uvScale * 4.0).toFixed(2)});
    float bCol = floor(vWsXY.x * ${(uvScale * 3.0).toFixed(2)} + mod(bRow, 2.0) * 0.5);
    float bVar = wsHash(vec2(bCol, bRow));
    diffuseColor.rgb *= mix(vec3(0.90, 0.92, 0.94), vec3(1.09, 1.04, 0.97), bVar) * vWsTopMul;`,
   );
  if (packedRough) {
   sh.fragmentShader = sh.fragmentShader.replace(
    '#include <roughnessmap_fragment>',
    `#include <roughnessmap_fragment>
    roughnessFactor *= diffuseColor.a;`,
   );
  }
 };
 const prevKey = mat.customProgramCacheKey?.bind(mat);
 mat.customProgramCacheKey = () => (prevKey ? prevKey() + '|' : '') + tag + (packedRough ? '-pr' : '');
 mat.needsUpdate = true;
}

/** Matte top-face anti-glare + subtle warm per-block variation (hoisted to VS!) + bottom-edge grounded AO on floating bricks & stairs! */
function applyBlockPolishShader(mat: THREE.MeshStandardMaterial, topDim = 0.72, tag = 'blk-polish', packedRough = false) {
 const prev = mat.onBeforeCompile;
 mat.onBeforeCompile = (sh, r) => {
  prev?.(sh, r);
  sh.vertexShader = sh.vertexShader
   .replace(
    '#include <common>',
    `#include <common>
    varying float vBlkMul;
    varying float vLocPy;
    float blkHashV(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}`,
   )
   .replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    vLocPy = position.y;
    vec4 iw = vec4(0.0, 0.0, 0.0, 1.0);
    #ifdef USE_INSTANCING
    iw = instanceMatrix * iw;
    #endif
    vec3 instW = (modelMatrix * iw).xyz;
    float bv = blkHashV(floor(instW.xy + 0.5));
    float topMask = smoothstep(0.45, 0.85, normal.y);
    vBlkMul = mix(1.0, ${topDim.toFixed(3)}, topMask) * mix(0.93, 1.05, bv);`,
   );
  sh.fragmentShader = sh.fragmentShader
   .replace(
    '#include <common>',
    `#include <common>
    varying float vBlkMul;
    varying float vLocPy;`,
   )
   .replace(
    '#include <color_fragment>',
    `#include <color_fragment>
    float botAo = mix(0.84, 1.0, smoothstep(-0.50, -0.20, vLocPy));
    diffuseColor.rgb *= vBlkMul * botAo;`,
   );
  if (packedRough) {
   sh.fragmentShader = sh.fragmentShader.replace(
    '#include <roughnessmap_fragment>',
    `#include <roughnessmap_fragment>
    roughnessFactor *= diffuseColor.a;`,
   );
  }
 };
 const prevKey = mat.customProgramCacheKey?.bind(mat);
 mat.customProgramCacheKey = () => (prevKey ? prevKey() + '|' : '') + tag + (packedRough ? '-pr' : '');
 mat.needsUpdate = true;
}

/** Iconic Photo 2 0.78:1 Tall-Oval 3D Domed 24k Gold Coin + 3 Razor-Crisp 4-Point Diamond Star Sparkle Glints! */
let cachedGoldCoinParts: Part[] | null = null;
function getGleamingGoldCoinParts(): Part[] | undefined {
 if (cachedGoldCoinParts) return cachedGoldCoinParts;
 const raw = glbCache.get('diorama_coin_oval.glb');
 if (!raw?.length) return undefined;

 const coinParts: Part[] = raw.map(p => {
  const m = (p.material as THREE.MeshStandardMaterial).clone();
  if (m.name === 'M_DioramaGoldBar') {
   m.color.setHex(0xd4840c);
   m.metalness = 0.88;
   m.roughness = 0.22;
   m.envMapIntensity = 1.65;
   m.emissive.setHex(0x884c04);
   m.emissiveIntensity = 0.16;
  } else {
   m.color.setHex(0xffd230);
   m.metalness = 0.90;
   m.roughness = 0.14;
   m.envMapIntensity = 2.0;
   m.emissive.setHex(0xffb410);
   m.emissiveIntensity = 0.22;
   // Inject Pixar studio dual-softbox 24k gold metallic gradient & sweeping specular band across the domed oval face!
   m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
     .replace('#include <common>', '#include <common>\nvarying vec3 vCoinN;\nvarying vec3 vCoinV;\nvarying vec3 vCoinL;')
     .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vCoinL = position;
      vec4 cw = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
      cw = instanceMatrix * cw;
      #endif
      vCoinN = normalize(normalMatrix * normal);
      vCoinV = normalize(-(viewMatrix * modelMatrix * cw).xyz);`,
     );
    sh.fragmentShader = sh.fragmentShader
     .replace('#include <common>', '#include <common>\nvarying vec3 vCoinN;\nvarying vec3 vCoinV;\nvarying vec3 vCoinL;')
     .replace(
      '#include <dithering_fragment>',
      `{
       vec3 n = normalize(vCoinN);
       vec3 v = normalize(vCoinV);
       // Primary upper-left studio softbox highlight + lower-right warm gold bounce (Photo 2!)
       vec3 l1 = normalize(vec3(-0.48, 0.72, 0.72));
       vec3 l2 = normalize(vec3(0.55, -0.55, 0.60));
       float spec1 = pow(max(0.0, dot(n, normalize(l1 + v))), 14.0);
       float spec2 = pow(max(0.0, dot(n, normalize(l2 + v))), 10.0);
       // Anisotropic diagonal brushed-gold sheen band sweeping across the domed coin face
       float diag = exp(-pow((vCoinL.x * 1.4 - vCoinL.y * 0.95 + 0.12) * 3.8, 2.0));
       float rim = pow(1.0 - clamp(abs(dot(n, v)), 0.0, 1.0), 1.8);
       gl_FragColor.rgb *= mix(vec3(0.82, 0.64, 0.26), vec3(1.18, 1.08, 0.78), clamp(n.y * 0.5 + 0.55 - n.x * 0.25, 0.0, 1.0));
       gl_FragColor.rgb += vec3(1.0, 0.95, 0.62) * (spec1 * 1.35 + diag * 0.34) + vec3(1.0, 0.76, 0.20) * (spec2 * 0.48 + rim * 0.55);
      }
      #include <dithering_fragment>`,
     );
   };
   m.customProgramCacheKey = () => 'diorama-oval-24k-v4';
  }
  return { geometry: p.geometry, material: m, matrix: p.matrix };
 });

 // 3 Razor-crisp 4-point diamond star sparkle glints twinkling around each coin (matches Photo 2!)
 const spGeo = new THREE.PlaneGeometry(0.28, 0.28);
 spGeo.userData.sharedKit = true;
 const spMat = new THREE.ShaderMaterial({
  uniforms: { uToyTime: toyUniforms.uToyTime },
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  vertexShader: `
   uniform float uToyTime;
   varying vec2 vUv;
   varying float vPulse;
   void main(){
    vUv = uv;
    vec4 wp0 = vec4(0.0, 0.0, 0.0, 1.0);
    #ifdef USE_INSTANCING
    wp0 = instanceMatrix * wp0;
    #endif
    vec3 w = (modelMatrix * wp0).xyz;
    vPulse = 0.68 + 0.32 * sin(uToyTime * 3.6 + w.x * 3.1 + w.y * 2.3);
    vec3 p = position * (0.80 + 0.32 * vPulse);
    vec4 mv = modelViewMatrix * wp0;
    mv.xy += p.xy;
    gl_Position = projectionMatrix * mv;
   }`,
  fragmentShader: `
   varying vec2 vUv;
   varying float vPulse;
   void main(){
    vec2 d = abs(vUv - 0.5) * 2.0;
    // Crisp razor-pointed 4-arm diamond star (zero fuzzy smudge!)
    float armX = pow(max(0.0, 1.0 - d.x), 1.6) * exp(-d.y * 18.0);
    float armY = pow(max(0.0, 1.0 - d.y), 1.6) * exp(-d.x * 18.0);
    float core = exp(-dot(d, d) * 28.0);
    float a = clamp((armX + armY + core * 0.95) * vPulse, 0.0, 1.0);
    if (a < 0.03) discard;
    gl_FragColor = vec4(vec3(1.0, 0.98, 0.84) * 1.45, a);
   }`,
 });
 spMat.userData.noShadow = true;

 coinParts.push(
  { geometry: spGeo, material: spMat, matrix: new THREE.Matrix4().makeTranslation(0.32, 0.42, 0.20) },
  { geometry: spGeo, material: spMat, matrix: new THREE.Matrix4().makeScale(0.75, 0.75, 1).setPosition(-0.34, 0.26, 0.20) },
  { geometry: spGeo, material: spMat, matrix: new THREE.Matrix4().makeScale(0.68, 0.68, 1).setPosition(0.30, -0.34, 0.20) },
 );
 cachedGoldCoinParts = coinParts;
 return cachedGoldCoinParts;
}

/** Merge multiple Parts that share the exact same material into one Part (bakes static local matrices once at startup -> cuts 41-mesh blocks to 5 draw calls!). */
function mergePartsByMaterial(parts: Part[]): Part[] {
 const groups = new Map<THREE.Material, Part[]>();
 const order: THREE.Material[] = [];
 for (const p of parts) {
  let list = groups.get(p.material);
  if (!list) {
   list = [];
   groups.set(p.material, list);
   order.push(p.material);
  }
  list.push(p);
 }
 const I = new THREE.Matrix4();
 const out: Part[] = [];
 for (const mat of order) {
  const list = groups.get(mat)!;
  if (list.length === 1) {
   out.push(list[0]);
   continue;
  }
  const geos: THREE.BufferGeometry[] = [];
  for (const p of list) {
   const g = prepMerge(p.geometry);
   g.applyMatrix4(p.matrix);
   geos.push(g);
  }
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (merged) {
   merged.userData.sharedKit = true;
   out.push({ geometry: merged, material: mat, matrix: I });
  } else {
   out.push(...list);
  }
 }
 return out;
}

/** Sculpted warm-bronze spent '?' block matching diorama_question.glb's silhouette & 4 corner rivets (zero inverted/smooth-shaded black panel!). */
let cachedDioramaUsedParts: Part[] | null = null;
export function getDioramaUsedParts(): Part[] {
 if (cachedDioramaUsedParts) return cachedDioramaUsedParts;
 const rawBodyGeo = new RoundedBoxGeometry(1.002, 1.002, 1.0, 2, 0.062);
 const bodyGeo = optimizeBlockGeometry(rawBodyGeo, 'noBack');
 rawBodyGeo.dispose();
 const bodyMat = new THREE.MeshStandardMaterial({
  name: 'M_DioramaUsed',
  color: 0xb67b42,
  roughness: 0.64,
  metalness: 0.18,
  envMapIntensity: 0.82,
  emissive: new THREE.Color(0x2e1a08),
  emissiveIntensity: 0.14,
 });
 applyBlockPolishShader(bodyMat, 0.78, 'dio-used-block-v1');
 const rivetGeo = new THREE.SphereGeometry(0.052, 10, 8);
 rivetGeo.scale(1, 1, 0.45);
 rivetGeo.userData.sharedKit = true;
 const rivetMat = new THREE.MeshStandardMaterial({
  name: 'M_DioramaUsedRivet',
  color: 0x6b411d,
  roughness: 0.48,
  metalness: 0.35,
  envMapIntensity: 0.9,
 });
 rivetMat.userData.noShadow = true;
 const parts: Part[] = [{ geometry: bodyGeo, material: bodyMat, matrix: new THREE.Matrix4() }];
 for (const rx of [-0.36, 0.36]) {
  for (const ry of [-0.36, 0.36]) {
   parts.push({ geometry: rivetGeo, material: rivetMat, matrix: new THREE.Matrix4().makeTranslation(rx, ry, 0.502) });
  }
 }
 cachedDioramaUsedParts = mergePartsByMaterial(parts);
 return cachedDioramaUsedParts;
}

/** Borderless gleaming brushed satin-gold 3D '?' block with studio softbox sheen & thick beveled ceramic '?'! */
function getDioramaQuestionParts(): Part[] | undefined {
 const raw = glbCache.get('diorama_question.glb');
 if (!raw?.length) return undefined;
 // Share one configured material per material name across all 41 GLB sub-meshes so they merge cleanly into 5 draw calls!
 const matByName = new Map<string, THREE.MeshStandardMaterial>();
 const parts = raw.map(p => {
  const origName = p.material.name;
  let m = matByName.get(origName);
  if (!m) {
   m = (p.material as THREE.MeshStandardMaterial).clone();
   if (m.name === 'M_DioQGold') {
    m.color.setHex(0xffc62c);
    m.metalness = 0.78;
    m.roughness = 0.22;
    m.envMapIntensity = 1.45;
    m.emissive.setHex(0xffa410);
    m.emissiveIntensity = 0.14;
    // Inject warm top-left Pixar studio softbox satin-gold gradient (Photo 1 gleaming metallic '?' block!)
    m.onBeforeCompile = sh => {
     sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vQLoc;\nvarying vec3 vQNor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvQLoc=position;vQNor=normal;');
     sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vQLoc;\nvarying vec3 vQNor;')
      .replace(
       '#include <dithering_fragment>',
       `{
        // Warm diagonal brushed satin-gold sheen from upper-left sunlight -> lower-right warm amber
        float sheen = clamp(0.55 + (-vQLoc.x * 0.45 + vQLoc.y * 0.55), 0.0, 1.0);
        float tlBloom = exp(-dot(vQLoc.xy - vec2(-0.28, 0.28), vQLoc.xy - vec2(-0.28, 0.28)) * 4.5);
        float topDim = mix(1.0, 0.84, smoothstep(0.45, 0.85, vQNor.y));
        gl_FragColor.rgb *= mix(vec3(0.86, 0.74, 0.56), vec3(1.16, 1.12, 0.96), sheen) * topDim;
        gl_FragColor.rgb += vec3(1.0, 0.90, 0.48) * tlBloom * 0.26;
       }
       #include <dithering_fragment>`,
      );
    };
    m.customProgramCacheKey = () => 'dio-satin-gold-q-v4';
   } else if (m.name === 'M_DioQWhite') {
    m.color.setHex(0xffffff);
    m.roughness = 0.12;
    m.metalness = 0.02;
    m.emissive.setHex(0xfffaf0);
    m.emissiveIntensity = 0.16;
    m.userData.noShadow = true;
   } else if (m.name === 'M_DioQRivet') {
    m.color.setHex(0xe89814);
    m.metalness = 0.84;
    m.roughness = 0.20;
    m.envMapIntensity = 1.3;
    m.userData.noShadow = true;
   } else if (m.name === 'M_DioQShadow' || m.name === 'M_DioQRing') {
    m.color.setHex(0x884808);
    m.roughness = 0.58;
    m.metalness = 0.45;
    m.userData.noShadow = true;
   }
   matByName.set(origName, m);
  }
  return { geometry: p.geometry, material: m, matrix: p.matrix };
 });
 return mergePartsByMaterial(parts);
}

/** Build our 100% SEAMLESS sculpted Blender 3D scalloped grass carpet cap (zero 1-tile vertical seams!) + chunky brick floor! */
function getDioramaGrassTopParts(dusk = false): Part[] | undefined {
 const capRaw = glbCache.get('diorama_grass_cap.glb');
 const bAlb = getDioramaTex('w1_brick_albedo.jpg');
 const bNor = getDioramaTex('w1_brick_normal.jpg');
 const bRgh = getDioramaTex('w1_brick_rough.jpg');
 const gAlb = getDioramaTex('w1_grass_surface_albedo.jpg');
 const gNor = getDioramaTex('w1_grass_surface_normal.jpg');
 const gRgh = getDioramaTex('w1_grass_surface_rough.jpg');
 if (!capRaw?.length || !bAlb) return undefined;

 const brickMat = new THREE.MeshStandardMaterial({
  name: dusk ? 'M_DioramaDuskBrickFloor' : 'M_DioramaW1BrickFloor',
  color: dusk ? 0xf2c8a8 : 0xffffff,
  map: bAlb,
  normalMap: bNor,
  normalScale: new THREE.Vector2(1.75, 1.75),
  roughnessMap: bRgh,
  roughness: 0.96,
  metalness: 0.0,
  envMapIntensity: 0.36,
 });
 applyWorldSpaceMasonry(brickMat, 0.62, 0.78, dusk ? 'ws-dusk-brick-v1' : 'ws-w1-brick-v4');

 const parts: Part[] = [{ geometry: getGroundBrickBodyBox(), material: brickMat, matrix: new THREE.Matrix4() }];
 for (const p of capRaw) {
  const m = (p.material as THREE.MeshStandardMaterial).clone();
  if (m.name === 'M_DioramaGrassShadow') {
   const shMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
     varying float vY;
     void main(){
      vY = position.y;
      vec4 wp = vec4(position, 1.0);
      #ifdef USE_INSTANCING
      wp = instanceMatrix * wp;
      #endif
      gl_Position = projectionMatrix * modelViewMatrix * wp;
     }`,
    fragmentShader: `
     varying float vY;
     void main(){
      float a = smoothstep(0.11, 0.34, vY) * 0.48;
      gl_FragColor = vec4(0.06, 0.02, 0.008, a);
     }`,
   });
   shMat.userData.noShadow = true;
   parts.push({ geometry: p.geometry, material: shMat, matrix: p.matrix });
   continue;
  } else {
   m.color.setHex(dusk ? 0xdec486 : 0xffffff);
   m.vertexColors = true;
   m.map = gAlb ?? null;
   m.normalMap = gNor ?? null;
   m.normalScale = new THREE.Vector2(1.85, 1.85);
   m.roughnessMap = gRgh ?? null;
   m.roughness = 0.94;
   m.metalness = 0.0;
   m.envMapIntensity = 0.22;
   m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
     .replace('#include <common>', '#include <common>\nvarying vec3 vGrW;')
     .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec4 gw4 = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
      gw4 = instanceMatrix * gw4;
      #endif
      vec3 gw = (modelMatrix * gw4).xyz;
      if (position.y < 0.39 && position.z > 0.45) {
       transformed.y -= (0.5 + 0.5 * sin(gw.x * 2.15 + sin(gw.x * 4.7) * 0.6)) * 0.045;
      }
      vGrW = gw;`,
     )
     .replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
      {
       vec4 g4 = vec4(position, 1.0);
       #ifdef USE_INSTANCING
       g4 = instanceMatrix * g4;
       #endif
       vec3 gp = (modelMatrix * g4).xyz;
       vec2 guv = vec2(gp.x * 0.62, (gp.z + gp.y * 0.72) * 0.62);
       #ifdef USE_MAP
       vMapUv = guv;
       #endif
       #ifdef USE_NORMALMAP
       vNormalMapUv = guv;
       #endif
       #ifdef USE_ROUGHNESSMAP
       vRoughnessMapUv = guv;
       #endif
      }`,
     );
    sh.fragmentShader = sh.fragmentShader
     .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vGrW;
      float grH(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float grN(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(grH(i),grH(i+vec2(1,0)),u.x),mix(grH(i+vec2(0,1)),grH(i+vec2(1,1)),u.x),u.y);}`,
     )
     .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float blade = grN(vGrW.xz * 18.0) * 0.55 + grN(vGrW.xz * 42.0) * 0.45;
      diffuseColor.rgb *= vec3(1.65, 1.80, 1.35) * mix(0.84, 1.16, blade);`,
     )
     .replace(
      '#include <dithering_fragment>',
      `{
       float fres = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.8);
       gl_FragColor.rgb += ${dusk ? 'vec3(0.38, 0.22, 0.08)' : 'vec3(0.18, 0.34, 0.06)'} * fres * 0.16;
      }
      #include <dithering_fragment>`,
     );
   };
   m.customProgramCacheKey = () => dusk ? 'dio-grass-dusk-v1' : 'dio-grass-velvet-v6';
  }
  parts.push({ geometry: p.geometry, material: m, matrix: p.matrix });
 }
 return parts;
}

/** Seamless sculpted 3D fluffy snow overhang blanket + frosted stone bricks for Winter Night (Photo 3) & Snow Day (Photo 5)! */
function getDioramaSnowTopParts(mode: 'night' | 'snow'): Part[] | undefined {
 const capRaw = glbCache.get('diorama_grass_cap.glb');
 const pref = mode === 'night' ? 'night_brick' : 'snow_brick';
 const bAlb = getDioramaTex(`${pref}_albedo.jpg`);
 const bNor = getDioramaTex(`${pref}_normal.jpg`);
 const bRgh = getDioramaTex(`${pref}_rough.jpg`);
 if (!capRaw?.length || !bAlb) return undefined;

 const brickMat = new THREE.MeshStandardMaterial({
  name: mode === 'night' ? 'M_DioramaNightBrickFloor' : 'M_DioramaSnowBrickFloor',
  map: bAlb,
  normalMap: bNor,
  normalScale: new THREE.Vector2(1.75, 1.75),
  roughnessMap: bRgh,
  roughness: 0.90,
  metalness: 0.0,
  envMapIntensity: 0.42,
 });
 applyWorldSpaceMasonry(brickMat, 0.56, 0.84, `ws-${pref}-v1`);

 const parts: Part[] = [{ geometry: getGroundBrickBodyBox(), material: brickMat, matrix: new THREE.Matrix4() }];
 for (const p of capRaw) {
  const m = (p.material as THREE.MeshStandardMaterial).clone();
  if (m.name === 'M_DioramaGrassShadow') {
   const shMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
     varying float vY;
     void main(){
      vY = position.y;
      vec4 wp = vec4(position, 1.0);
      #ifdef USE_INSTANCING
      wp = instanceMatrix * wp;
      #endif
      gl_Position = projectionMatrix * modelViewMatrix * wp;
     }`,
    fragmentShader: `
     varying float vY;
     void main(){
      float a = smoothstep(0.11, 0.34, vY) * 0.44;
      gl_FragColor = vec4(0.04, 0.08, 0.16, a);
     }`,
   });
   shMat.userData.noShadow = true;
   parts.push({ geometry: p.geometry, material: shMat, matrix: p.matrix });
   continue;
  }
  m.color.setHex(mode === 'night' ? 0xd2e4fa : 0xf4f9ff);
  m.vertexColors = false;
  m.map = null;
  m.normalMap = null;
  m.roughness = 0.56;
  m.metalness = 0.0;
  m.envMapIntensity = 0.55;
  m.emissive.setHex(mode === 'night' ? 0x264472 : 0x6288b4);
  m.emissiveIntensity = mode === 'night' ? 0.18 : 0.10;
  m.onBeforeCompile = sh => {
   sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vSnW;\nvarying vec3 vSnL;')
    .replace(
     '#include <begin_vertex>',
     `#include <begin_vertex>
     vec4 sw4 = vec4(transformed, 1.0);
     #ifdef USE_INSTANCING
     sw4 = instanceMatrix * sw4;
     #endif
     vec3 sw = (modelMatrix * sw4).xyz;
     if (position.y < 0.39 && position.z > 0.45) {
      transformed.y -= (0.5 + 0.5 * sin(sw.x * 1.85 + cos(sw.x * 3.9) * 0.5)) * 0.052;
     }
     vSnW = sw;
     vSnL = position;`,
    );
   sh.fragmentShader = sh.fragmentShader
    .replace(
     '#include <common>',
     `#include <common>
     varying vec3 vSnW;
     varying vec3 vSnL;
     float snH(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}`,
    )
    .replace(
     '#include <color_fragment>',
     `#include <color_fragment>
     // Soft ice-blue snow subsurface shading along the hanging lip & bright sparkling snow top!
     float lipGrad = smoothstep(0.28, 0.49, vSnL.y);
     diffuseColor.rgb *= mix(vec3(0.74, 0.85, 0.98), vec3(1.03, 1.04, 1.05), lipGrad);
     float spark = pow(snH(floor(vSnW.xz * 24.0 + vSnW.y * 8.0)), 18.0);
     diffuseColor.rgb += vec3(0.45, 0.55, 0.65) * spark;`,
    );
  };
  m.customProgramCacheKey = () => `dio-snow-cap-${mode}-v1`;
  parts.push({ geometry: p.geometry, material: m, matrix: p.matrix });
 }
 return parts;
}

/** Build one of 4 coral-encrusted Pixar reef-rock obstacle pillar modules with porous limestone normal relief! */
function getDioramaCoralPillarParts(variant: string): Part[] | undefined {
 const fname =
  variant === 'deco_coral_top'
   ? 'w2_coral_pillar_top.glb'
   : variant === 'deco_coral_base'
     ? 'w2_coral_pillar_base.glb'
     : variant === 'deco_coral_mid1'
       ? 'w2_coral_pillar_mid1.glb'
       : 'w2_coral_pillar_mid0.glb';
 const raw = glbCache.get(fname);
 const nor = getDioramaTex('w2_seastone_normal.jpg');
 const rgh = getDioramaTex('w2_seastone_rough.jpg');
 if (!raw?.length) return undefined;
 return raw.map(p => {
  const m = (p.material as THREE.MeshStandardMaterial).clone();
  m.color.setHex(0xffffff);
  m.vertexColors = true;
  m.normalMap = nor ?? null;
  m.normalScale = new THREE.Vector2(1.15, 1.15);
  m.roughnessMap = rgh ?? null;
  m.roughness = 0.78;
  m.metalness = 0.0;
  m.envMapIntensity = 0.56;
  m.emissive.setHex(0x10343e);
  m.emissiveIntensity = 0.12;
  // Porous ocean-rock micro-grain + soft cyan-teal underwater rim sheen matching Photo 2's reef cliffs!
  m.onBeforeCompile = sh => {
   sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vRfW;')
    .replace(
     '#include <begin_vertex>',
     `#include <begin_vertex>
     vec4 rw4 = vec4(transformed, 1.0);
     #ifdef USE_INSTANCING
     rw4 = instanceMatrix * rw4;
     #endif
     vRfW = (modelMatrix * rw4).xyz;`,
    );
   sh.fragmentShader = sh.fragmentShader
    .replace(
     '#include <common>',
     `#include <common>
     varying vec3 vRfW;
     float rfH(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
     float rfN(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(rfH(i),rfH(i+vec2(1,0)),u.x),mix(rfH(i+vec2(0,1)),rfH(i+vec2(1,1)),u.x),u.y);}`,
    )
    .replace(
     '#include <color_fragment>',
     `#include <color_fragment>
     float pore = rfN(vRfW.xy * 11.0 + vRfW.z * 7.0) * 0.6 + rfN(vRfW.xy * 26.0) * 0.4;
     diffuseColor.rgb *= mix(0.86, 1.12, pore);`,
    )
    .replace(
     '#include <dithering_fragment>',
     `{
      float rim = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.4);
      gl_FragColor.rgb += vec3(0.24, 0.72, 0.78) * rim * 0.24;
     }
     #include <dithering_fragment>`,
    );
  };
  m.customProgramCacheKey = () => 'dio-reef-pillar-v6';
  const optGeo = optimizeBlockGeometry(p.geometry, 'noBack');
  return { geometry: optGeo, material: m, matrix: p.matrix };
 });
}

/** Build our real 3D chiseled pillowy mint-verdigris limestone block with world-space stone variety & mortar moss (Photo 2!) */
function getDioramaW2StoneParts(frontOnly = false): Part[] | undefined {
 const raw = glbCache.get('w2_stone_brick_block.glb');
 const nor = getDioramaTex('w2_seastone_normal.jpg');
 const rgh = getDioramaTex('w2_seastone_rough.jpg');
 if (!raw?.length) return undefined;
 return raw.map(p => {
  const m = (p.material as THREE.MeshStandardMaterial).clone();
  m.name = 'M_DioramaW2Stone3D';
  m.color.setHex(0xffffff);
  m.vertexColors = true;
  m.normalMap = nor ?? null;
  m.normalScale = new THREE.Vector2(0.75, 0.75);
  m.roughnessMap = rgh ?? null;
  m.roughness = 0.86;
  m.metalness = 0.0;
  m.envMapIntensity = 0.48;
  // Break ALL 1-tile repetition via world-space brick pigment variation + subtle emerald sea-moss in deep mortar cracks!
  m.onBeforeCompile = sh => {
   sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vStW;\nvarying vec3 vStN;')
    .replace(
     '#include <uv_vertex>',
     `#include <uv_vertex>
     {
      vec4 sw4 = vec4(position, 1.0);
      #ifdef USE_INSTANCING
      sw4 = instanceMatrix * sw4;
      #endif
      vec3 swp = (modelMatrix * sw4).xyz;
      vStW = swp;
      vStN = normal;
      vec3 an = abs(normal);
      vec2 suv = (an.y > 0.5 ? swp.xz : (an.x > 0.5 ? swp.zy : swp.xy)) * 0.65;
      #ifdef USE_NORMALMAP
      vNormalMapUv = suv;
      #endif
      #ifdef USE_ROUGHNESSMAP
      vRoughnessMapUv = suv;
      #endif
     }`,
    );
   sh.fragmentShader = sh.fragmentShader
    .replace(
     '#include <common>',
     `#include <common>
     varying vec3 vStW;varying vec3 vStN;
     float stH(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
     float stN(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(stH(i),stH(i+vec2(1,0)),u.x),mix(stH(i+vec2(0,1)),stH(i+vec2(1,1)),u.x),u.y);}`,
    )
    .replace(
     '#include <color_fragment>',
     `#include <color_fragment>
     // Per-brick world-space weathered limestone hue variation so adjacent tiles NEVER repeat identically!
     float rowI = floor(vStW.y * 3.0);
     float colI = floor(vStW.x * 2.0 + mod(rowI, 2.0) * 0.5);
     float hv = stH(vec2(colI, rowI));
     float grain = stN(vStW.xy * 7.5 + vStW.z * 5.0);
     diffuseColor.rgb *= mix(vec3(0.86, 0.90, 0.92), vec3(1.14, 1.08, 1.00), hv) * mix(0.92, 1.08, grain);
     // Subtle emerald sea-moss specks nestled sparingly inside deep mortar crevices (Photo 2!)
     float lumS = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
     float mossP = smoothstep(0.68, 0.86, stN(vStW.xy * 3.8 + vec2(4.2, 1.7))) * smoothstep(0.20, 0.08, lumS);
     diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.42, 0.16), mossP * 0.65);`,
    );
  };
  m.customProgramCacheKey = () => 'dio-w2-stone3d-v6';
  const optGeo = optimizeBlockGeometry(p.geometry, frontOnly ? 'frontOnly' : 'noBack');
  return { geometry: optGeo, material: m, matrix: p.matrix };
 });
}

/** Instanced-safe soft elliptical directional ground shadow material (immune to texture dimming & works inside Pool!). */
function makeInstancedGroundShadowMat(r: number, g: number, b: number, maxAlpha: number): THREE.ShaderMaterial {
 return new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  vertexShader: `
   varying vec2 vUv;
   void main(){
    vUv = uv;
    vec4 wp = vec4(position, 1.0);
    #ifdef USE_INSTANCING
    wp = instanceMatrix * wp;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * wp;
   }`,
  fragmentShader: `
   varying vec2 vUv;
   void main(){
    vec2 d = (vUv - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 > 1.0) discard;
    float a = pow(1.0 - r2, 1.45) * ${maxAlpha.toFixed(3)};
    gl_FragColor = vec4(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)}, a);
   }`,
 });
}

/** Grounded directional pipe shadow sweeping cleanly RIGHT on top of the grass + instanced grass-tuft collars! */
let cachedPipeShadowParts: Part[] | null = null;
export function getDioramaPipeShadowParts(): Part[] {
 if (cachedPipeShadowParts) return cachedPipeShadowParts;
 if (!sharedPipeShadowGeo) {
  sharedPipeShadowGeo = new THREE.PlaneGeometry(2.45, 0.92);
  sharedPipeShadowGeo.rotateX(-Math.PI / 2);
  sharedPipeShadowGeo.userData.sharedKit = true;
 }
 const shMat = makeInstancedGroundShadowMat(0.03, 0.09, 0.02, 0.68);
 const tuftTex = getDioramaTex('prop_w1_tuft.png');
 const tuftGeo = new THREE.PlaneGeometry(0.44, 0.32);
 tuftGeo.translate(0, 0.14, 0);
 tuftGeo.userData.sharedKit = true;
 const tuftMat = new THREE.ShaderMaterial({
  uniforms: { uMap: { value: tuftTex ?? null } },
  transparent: true,
  depthWrite: true,
  side: THREE.DoubleSide,
  vertexShader: `
   varying vec2 vUv;
   void main(){
    vUv = uv;
    vec4 wp = vec4(position, 1.0);
    #ifdef USE_INSTANCING
    wp = instanceMatrix * wp;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * wp;
   }`,
  fragmentShader: `
   uniform sampler2D uMap;
   varying vec2 vUv;
   ${INV_ACES_GLSL}
   void main(){
    vec4 s=texture2D(uMap,vUv);
    if(s.a<0.42)discard;
    gl_FragColor=vec4(invACES(s.rgb)*vec3(0.88,0.92,0.84),s.a);
   }`,
 });
 cachedPipeShadowParts = mergePartsByMaterial([
  // Directional shadow sweeping right (+0.95) across the grass strip, seated cleanly above the grass cap top (y = 2.055)!
  { geometry: sharedPipeShadowGeo, material: shMat, matrix: new THREE.Matrix4().makeTranslation(0.95, 0.055, -0.04) },
  { geometry: tuftGeo, material: tuftMat, matrix: new THREE.Matrix4().makeTranslation(-0.86, 0.02, 0.22) },
  { geometry: tuftGeo, material: tuftMat, matrix: new THREE.Matrix4().makeScale(-0.9, 0.9, 1).setPosition(0.88, 0.02, 0.18) },
 ]);
 return cachedPipeShadowParts;
}

/** Grounded directional contact shadow for W1 staircases sweeping cleanly RIGHT & along the front base on the grass! */
let cachedStairShadowParts: Part[] | null = null;
export function getDioramaStairShadowParts(): Part[] {
 if (cachedStairShadowParts) return cachedStairShadowParts;
 if (!sharedStairShadowGeo) {
  sharedStairShadowGeo = new THREE.PlaneGeometry(1.75, 0.92);
  sharedStairShadowGeo.rotateX(-Math.PI / 2);
  sharedStairShadowGeo.userData.sharedKit = true;
 }
 const shMat = makeInstancedGroundShadowMat(0.03, 0.09, 0.02, 0.64);
 cachedStairShadowParts = [{ geometry: sharedStairShadowGeo, material: shMat, matrix: new THREE.Matrix4().makeTranslation(0.68, 0.055, -0.02) }];
 return cachedStairShadowParts;
}

/** Tight dark-teal elliptical contact shadow for W2 coral pillars seated solidly on top of limestone blocks! */
let sharedReefShadowGeo: THREE.BufferGeometry | null = null;
function getDioramaReefShadowParts(): Part[] {
 if (!sharedReefShadowGeo) {
  sharedReefShadowGeo = new THREE.PlaneGeometry(1.18, 0.68);
  sharedReefShadowGeo.rotateX(-Math.PI / 2);
  sharedReefShadowGeo.userData.sharedKit = true;
 }
 const shMat = makeInstancedGroundShadowMat(0.02, 0.10, 0.12, 0.72);
 return [{ geometry: sharedReefShadowGeo, material: shMat, matrix: new THREE.Matrix4().makeTranslation(0.10, 0.024, -0.10) }];
}

/**
 * Build real 3D sculpted playable block Parts across ALL 8 Hybrid 2.5D Diorama biomes!
 */
// ===========================================================================
// PIXAR STORYBOOK TREETOP CANOPIES & SEAMLESS WORLD-SPACE BARK TRUNKS (1-3, 3-3, 5-3, 6-3)
// ===========================================================================
function prepMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
 const out = g.index ? g.toNonIndexed() : g.clone();
 for (const k of Object.keys(out.attributes)) {
  if (k !== 'position' && k !== 'normal' && k !== 'uv') out.deleteAttribute(k);
 }
 if (!out.attributes.normal) out.computeVertexNormals();
 return out;
}

const trunkGeoCache = new Map<string, THREE.BufferGeometry>();
/** Organic fluted redwood/cedar trunk column (diameter = 0.72 = TRUNK_WIDTH). Top rows flare gracefully into a branch crown. */
function getDioramaTrunkGeo(isTop: boolean): THREE.BufferGeometry {
 const key = isTop ? 'top' : 'mid';
 let cached = trunkGeoCache.get(key);
 if (cached) return cached;
 const segs = 36, rings = 12;
 const positions: number[] = [];
 const uvs: number[] = [];
 const indices: number[] = [];
 for (let r = 0; r <= rings; r++) {
  const t = r / rings; // 0 = bottom (-0.56 so upper trunks plant solidly into lower canopies with zero sliver!), 1 = top (+0.51)
  const y = -0.56 + t * 1.07;
  // Graceful organic canopy crown flare on top 46% of the trunk segment directly embracing the treetop!
  const flareT = isTop ? Math.max(0, (t - 0.54) / 0.46) : 0;
  const flareX = 1.0 + Math.pow(flareT, 1.6) * 0.22;
  const flareZ = 1.0 + Math.pow(flareT, 1.6) * 0.12;
  for (let s = 0; s <= segs; s++) {
   const u = s / segs;
   const a = u * Math.PI * 2;
   // Continuous sculpted redwood vertical flutes across stacked trunk rows
   const flute = 1.0 + 0.048 * Math.cos(a * 8.0) + 0.026 * Math.sin(a * 5.0 + 0.75);
   const radX = 0.36 * flute * flareX;
   const radZ = 0.36 * flute * flareZ;
   positions.push(Math.cos(a) * radX, y, Math.sin(a) * radZ);
   uvs.push(u, t);
  }
 }
 const stride = segs + 1;
 for (let r = 0; r < rings; r++) {
  for (let s = 0; s < segs; s++) {
   const a = r * stride + s;
   const b = a + 1;
   const c = a + stride;
   const d = c + 1;
   indices.push(a, b, d, a, d, c);
  }
 }
 const geo = new THREE.BufferGeometry();
 geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
 geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
 geo.setIndex(indices);
 geo.computeVertexNormals();
 trunkGeoCache.set(key, geo);
 return geo;
}

/**
 * Seamless pillowed top cushion extruded strictly along X (top strictly flat at y = +0.50, rounded front/back Z lip,
 * ZERO internal bevel creases between adjacent plat_tree_l / plat_tree_m / plat_tree_r tiles!).
 */
function makeSeamlessCanopyDeck(xMin: number, xMax: number, roundLeft: boolean, roundRight: boolean): THREE.BufferGeometry {
 // Cross-section in YZ plane: width in Z = 1.24 (z in [-0.62, +0.62]), height in Y = 0.28 (y in [+0.22, +0.50]), corner radius = 0.11
 const hz = 0.62, yBot = 0.22, yTop = 0.50, r = 0.11;
 const shape = new THREE.Shape();
 shape.moveTo(-hz + r, yBot);
 shape.lineTo(hz - r, yBot);
 shape.absarc(hz - r, yBot + r, r, -Math.PI / 2, 0, false);
 shape.lineTo(hz, yTop - r);
 shape.absarc(hz - r, yTop - r, r, 0, Math.PI / 2, false);
 shape.lineTo(-hz + r, yTop);
 shape.absarc(-hz + r, yTop - r, r, Math.PI / 2, Math.PI, false);
 shape.lineTo(-hz, yBot + r);
 shape.absarc(-hz + r, yBot + r, r, Math.PI, Math.PI * 1.5, false);

 const len = xMax - xMin;
 const ext = new THREE.ExtrudeGeometry(shape, {
  depth: len,
  bevelEnabled: false,
  curveSegments: 6,
  steps: 1,
 });
 // ExtrudeGeometry extrudes XY along +Z (0..len). Rotate so profile X->Z, Y->Y, extrusion Z->X!
 ext.rotateY(Math.PI / 2);
 ext.translate(xMin, 0, 0);
 // Strip internal flat end-cap faces at xMin/xMax so adjacent tiles join with ZERO internal wall / Fresnel seam!
 const raw = prepMerge(ext);
 const pos = raw.attributes.position as THREE.BufferAttribute;
 const nor = raw.attributes.normal as THREE.BufferAttribute;
 const uv = raw.attributes.uv as THREE.BufferAttribute;
 const kp: number[] = [], kn: number[] = [], ku: number[] = [];
 for (let i = 0; i < pos.count; i += 3) {
  const x0 = pos.getX(i), x1 = pos.getX(i + 1), x2 = pos.getX(i + 2);
  const atMin = !roundLeft && Math.abs(x0 - xMin) < 1e-3 && Math.abs(x1 - xMin) < 1e-3 && Math.abs(x2 - xMin) < 1e-3;
  const atMax = !roundRight && Math.abs(x0 - xMax) < 1e-3 && Math.abs(x1 - xMax) < 1e-3 && Math.abs(x2 - xMax) < 1e-3;
  if (atMin || atMax) continue;
  for (let k = 0; k < 3; k++) {
   kp.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k));
   kn.push(nor.getX(i + k), nor.getY(i + k), nor.getZ(i + k));
   ku.push(uv.getX(i + k), uv.getY(i + k));
  }
 }
 const clean = new THREE.BufferGeometry();
 clean.setAttribute('position', new THREE.Float32BufferAttribute(kp, 3));
 clean.setAttribute('normal', new THREE.Float32BufferAttribute(kn, 3));
 clean.setAttribute('uv', new THREE.Float32BufferAttribute(ku, 2));
 // Smooth rounded end-cap ONLY on outer ends (never on inner joining faces!)
 const parts: THREE.BufferGeometry[] = [clean];
 if (roundLeft) {
  const cap = new THREE.SphereGeometry(1, 14, 10);
  cap.scale(0.18, 0.14, 0.58);
  cap.translate(xMin, 0.36, 0);
  parts.push(prepMerge(cap));
 }
 if (roundRight) {
  const cap = new THREE.SphereGeometry(1, 14, 10);
  cap.scale(0.18, 0.14, 0.58);
  cap.translate(xMax, 0.36, 0);
  parts.push(prepMerge(cap));
 }
 return parts.length === 1 ? parts[0] : mergeGeometries(parts, false)!;
}

const treetopGeoCache = new Map<string, { foliage: THREE.BufferGeometry; wood: THREE.BufferGeometry }>();
/**
 * Multi-layered Pixar storybook treetop canopy (top walking surface strictly at y = +0.50, zero gameplay change):
 * - Seamless pillowed top foliage cushion (+0.22..+0.50, ZERO tile-to-tile top seam lines!)
 * - Plump cloud-like multi-tier overhanging leaf boughs (-0.22..+0.38) wrapping front, back, and rounded outer ends
 * - Sculpted wooden bough cradle & angled spreading branch limbs underneath (-0.28..+0.18) receiving the flared trunk with ZERO gap!
 */
function getDioramaTreetopGeos(side: 'l' | 'm' | 'r'): { foliage: THREE.BufferGeometry; wood: THREE.BufferGeometry } {
 let cached = treetopGeoCache.get(side);
 if (cached) return cached;

 const folParts: THREE.BufferGeometry[] = [];
 const woodParts: THREE.BufferGeometry[] = [];

 // 1. Seamless pillowed top foliage cushion (strictly capped at y = +0.50, completely flush on internal tile joins!)
 const deck =
  side === 'm'
   ? makeSeamlessCanopyDeck(-0.501, 0.501, false, false)
   : side === 'l'
     ? makeSeamlessCanopyDeck(-0.44, 0.501, true, false)
     : makeSeamlessCanopyDeck(-0.501, 0.44, false, true);
 folParts.push(prepMerge(deck));

 // 2. Plump cloud-like overhanging foliage tiers draping deeper along front & rounded ends (matching W1 Pixar background trees!)
 const frontPuffs: [number, number, number, number, number, number][] =
  side === 'm'
   ? [
      // Upper-front plush leaf domes
      [-0.36, 0.17, 0.44, 0.36, 0.26, 0.26],
      [0.02, 0.12, 0.48, 0.40, 0.29, 0.28],
      [0.38, 0.16, 0.43, 0.35, 0.25, 0.26],
      // Deeper second-tier scalloped leaf clusters tucked beneath
      [-0.22, -0.02, 0.35, 0.32, 0.22, 0.24],
      [0.22, -0.04, 0.36, 0.34, 0.23, 0.25],
      // Soft small hanging leaf-tuft accent underneath
      [0.0, -0.14, 0.28, 0.22, 0.15, 0.18],
     ]
   : (() => {
      const sgn = side === 'l' ? -1 : 1;
      return [
       // Bulbous rounded storybook outer bough dome (wraps cleanly around left/right ends)
       [sgn * 0.38, 0.24, 0.0, 0.34, 0.25, 0.58],
       [sgn * 0.42, 0.12, 0.28, 0.34, 0.26, 0.32],
       [sgn * 0.42, 0.12, -0.28, 0.34, 0.26, 0.32],
       // Plush front-edge bough clusters
       [sgn * 0.04, 0.11, 0.47, 0.39, 0.28, 0.28],
       [-sgn * 0.32, 0.16, 0.44, 0.35, 0.25, 0.26],
       // Deeper overhanging second-tier leaf clusters
       [sgn * 0.24, -0.04, 0.32, 0.31, 0.22, 0.25],
       [-sgn * 0.16, -0.02, 0.35, 0.32, 0.22, 0.24],
       [sgn * 0.10, -0.14, 0.25, 0.21, 0.14, 0.18],
      ];
     })();

 for (const [px, py, pz, sx, sy, sz] of frontPuffs) {
  const puff = new THREE.SphereGeometry(1, 10, 8);
  puff.scale(sx, sy, sz);
  puff.translate(px, py, pz);
  folParts.push(prepMerge(puff));
 }
 // Lush back-edge fullness so angled camera view shows rounded treetop volume
 for (const bx of side === 'm' ? [-0.28, 0.26] : [side === 'l' ? 0.18 : -0.18]) {
  const bp = new THREE.SphereGeometry(1, 8, 6);
  bp.scale(0.36, 0.25, 0.26);
  bp.translate(bx, 0.13, -0.45);
  folParts.push(prepMerge(bp));
 }

 // 3. Sculpted wooden bough cradle & curved spreading tree limbs underneath (-0.28 .. +0.18) that merge seamlessly with the flared trunk!
 const beamW = side === 'm' ? 1.06 : 0.80;
 const beamX = side === 'l' ? 0.13 : side === 'r' ? -0.13 : 0;
 const beam = new RoundedBoxGeometry(beamW, 0.38, 0.86, 3, 0.11);
 beam.translate(beamX, -0.03, -0.26);
 woodParts.push(prepMerge(beam));

 // Sculpted horizontal bough rib tucked cleanly behind front leaf overhang
 const brace = new THREE.CylinderGeometry(0.15, 0.18, side === 'm' ? 1.06 : 0.72, 14);
 brace.rotateZ(Math.PI / 2);
 brace.translate(beamX, -0.10, -0.04);
 woodParts.push(prepMerge(brace));

 // Graceful angled wooden Y-branch limb arching smoothly from the trunk cradle into the outer canopy (zero poke-through!)
 if (side !== 'm') {
  const sgn = side === 'l' ? -1 : 1;
  const limb = new THREE.CylinderGeometry(0.10, 0.16, 0.42, 14);
  limb.rotateZ(sgn * 0.58);
  limb.translate(-sgn * 0.18, -0.04, -0.26);
  woodParts.push(prepMerge(limb));
 }

 const foliage = mergeGeometries(folParts, false)!;
 const wood = mergeGeometries(woodParts, false)!;
 cached = { foliage, wood };
 treetopGeoCache.set(side, cached);
 return cached;
}

/** World-space sunlit photographic bark material (warm honey-caramel in day/snow, luminous moonlit silver-cedar at night!). */
function makeDioramaBarkMaterial(visualTheme: string, isTop: boolean, isBough = false): THREE.MeshStandardMaterial {
 const bark = getToyPbrSet('tree_bark');
 const isNight = visualTheme === 'night';
 const isDusk = visualTheme === 'dusk';
 const isSnow = visualTheme === 'snow' || visualTheme === 'snowTwilight';
 const tintHex = isNight ? 0xbcd0ea : isSnow ? 0xefb478 : isDusk ? 0xf2ae78 : 0xecae72;
 const emissiveHex = isNight ? 0x264068 : isSnow ? 0x422410 : isDusk ? 0x46200e : 0x3e220e;
 const mat = new THREE.MeshStandardMaterial({
  name: `M_DioramaBark_${visualTheme}_${isTop ? 'top' : isBough ? 'bough' : 'mid'}`,
  color: tintHex,
  map: bark?.albedo ?? null,
  normalMap: bark?.normal ?? null,
  normalScale: new THREE.Vector2(1.85, 1.85),
  roughnessMap: bark?.rough ?? null,
  roughness: 0.90,
  metalness: 0.0,
  envMapIntensity: isNight ? 0.36 : 0.34,
  emissive: new THREE.Color(emissiveHex),
  emissiveIntensity: isNight ? 0.44 : isSnow ? 0.22 : 0.18,
 });
 const tag = `dio-bark-${visualTheme}-${isTop ? 'top' : isBough ? 'bough' : 'mid'}-v2`;
 mat.onBeforeCompile = sh => {
  sh.vertexShader = sh.vertexShader
   .replace('#include <common>', '#include <common>\nvarying vec3 vBkW;\nvarying vec3 vBkLoc;\nvarying vec3 vBkNor;')
   .replace(
    '#include <uv_vertex>',
    `#include <uv_vertex>
    {
     vec4 bw4 = vec4(position, 1.0);
     #ifdef USE_INSTANCING
     bw4 = instanceMatrix * bw4;
     #endif
     vec3 bw = (modelMatrix * bw4).xyz;
     vBkW = bw;
     vBkLoc = position;
     vBkNor = normal;
     // Continuous world-space cylindrical bark UVs (zero stretching on wide trunks, zero seams across stacked rows!)
     float ang = atan(normal.x, max(0.001, abs(normal.z)) * (normal.z >= 0.0 ? 1.0 : -1.0));
     vec2 buv = ${isBough ? 'vec2(bw.x * 0.55, (bw.z + bw.y) * 0.55)' : 'vec2(bw.x * 0.48 + ang * 0.16, bw.y * 0.42)'};
     #ifdef USE_MAP
     vMapUv = buv;
     #endif
     #ifdef USE_NORMALMAP
     vNormalMapUv = buv;
     #endif
     #ifdef USE_ROUGHNESSMAP
     vRoughnessMapUv = buv;
     #endif
    }`,
   );
  sh.fragmentShader = sh.fragmentShader
   .replace(
    '#include <common>',
    `#include <common>
    varying vec3 vBkW;varying vec3 vBkLoc;varying vec3 vBkNor;
    float bkHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float bkNoise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(bkHash(i),bkHash(i+vec2(1,0)),u.x),mix(bkHash(i+vec2(0,1)),bkHash(i+vec2(1,1)),u.x),u.y);}`,
   )
   .replace(
    '#include <color_fragment>',
    `#include <color_fragment>
    // Lift the dark scanned PBR bark albedo into warm luminous Pixar storybook wood matching W1 background trees!
    diffuseColor.rgb = pow(max(vec3(0.002), diffuseColor.rgb), vec3(0.50));
    diffuseColor.rgb *= ${isNight ? 'vec3(1.12, 1.22, 1.38)' : isSnow ? 'vec3(1.30, 0.98, 0.68)' : isDusk ? 'vec3(1.30, 0.94, 0.64)' : 'vec3(1.28, 0.98, 0.68)'};
    // Sculpted world-space vertical redwood buttress columns + fine bark furrows so wide trunks feel monumental, never flat!
    float buttress = 0.5 + 0.5 * sin(vBkW.x * 3.6 + sin(vBkW.y * 0.42) * 0.65);
    float cleft = smoothstep(0.06, 0.45, buttress);
    float ridge = bkNoise(vec2(vBkW.x * 5.8 + vBkNor.x * 1.2, vBkW.y * 0.90));
    float fine = bkNoise(vec2(vBkW.x * 13.0, vBkW.y * 2.4));
    // Subtle wood-grain knot rings spaced naturally across tall trunks
    float knot = smoothstep(0.76, 0.90, bkNoise(vec2(vBkW.x * 1.45, vBkW.y * 0.72)));
    diffuseColor.rgb *= mix(0.70, 1.18, cleft * 0.45 + ridge * 0.35 + fine * 0.20);
    diffuseColor.rgb *= mix(1.0, 0.78, knot * 0.65);
    // Warm sunlit left flank, soft storybook shadow on right flank (never crushed black)
    float sideShade = mix(0.84, 1.14, smoothstep(-0.85, 0.75, -vBkNor.x));
    diffuseColor.rgb *= sideShade;
    ${isTop ? `
    // Soft warm canopy cast-shadow gradient right under the overhanging leafy crown (rich chestnut, never black!)
    float crownAo = mix(1.0, ${isNight ? '0.68' : '0.58'}, smoothstep(-0.02, 0.48, vBkLoc.y));
    diffuseColor.rgb *= crownAo;
    // Subtle velvet moss (day) or sparkling frost (winter/night) nestled at the upper bough junction
    float moss = smoothstep(0.54, 0.84, bkNoise(vBkW.xy * 2.3)) * smoothstep(0.02, 0.44, vBkLoc.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, ${isSnow ? 'vec3(0.84, 0.91, 0.98)' : isNight ? 'vec3(0.52, 0.70, 0.92)' : 'vec3(0.28, 0.56, 0.16)'}, moss * 0.44);
    ` : ''}
    ${isBough ? `
    // Under-canopy wooden boughs & spreading limbs sit gently shaded beneath the foliage crown
    diffuseColor.rgb *= mix(0.68, 0.96, smoothstep(-0.26, 0.14, vBkLoc.y));
    ` : ''}`,
   )
   .replace(
    '#include <dithering_fragment>',
    `{
     float rim = pow(max(1e-4, 1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0)), 2.5);
     gl_FragColor.rgb += ${isNight ? 'vec3(0.28, 0.46, 0.78)' : isSnow ? 'vec3(0.42, 0.34, 0.24)' : 'vec3(0.40, 0.26, 0.12)'} * rim * ${isNight ? '0.26' : '0.16'};
    }
    #include <dithering_fragment>`,
   );
 };
 mat.customProgramCacheKey = () => tag;
 return mat;
}

const dioramaTrunkPartsCache = new Map<string, Part[]>();
function getDioramaTrunkParts(visualTheme: string, isTop: boolean): Part[] {
 const key = `${visualTheme}:${isTop ? 'top' : 'mid'}`;
 let cached = dioramaTrunkPartsCache.get(key);
 if (cached) return cached;
 const I = new THREE.Matrix4();
 cached = [{ geometry: getDioramaTrunkGeo(isTop), material: makeDioramaBarkMaterial(visualTheme, isTop, false), matrix: I }];
 dioramaTrunkPartsCache.set(key, cached);
 return cached;
}

const dioramaTreetopPartsCache = new Map<string, Part[]>();
function getDioramaTreetopParts(side: 'l' | 'm' | 'r', visualTheme: string): Part[] | undefined {
 // Keep the cozy snow-blanket + glowing hanging lantern timber platforms in 6-3 (snow/snowTwilight)!
 if (visualTheme === 'snow' || visualTheme === 'snowTwilight') return undefined;
 const key = `${visualTheme}:${side}`;
 let cached = dioramaTreetopPartsCache.get(key);
 if (cached) return cached;

 const gAlb = getDioramaTex('w1_grass_surface_albedo.jpg') ?? getToyPbrSet('foliage_velvet')?.albedo;
 const gNor = getDioramaTex('w1_grass_surface_normal.jpg') ?? getToyPbrSet('foliage_velvet')?.normal;
 const gRgh = getDioramaTex('w1_grass_surface_rough.jpg') ?? getToyPbrSet('foliage_velvet')?.rough;
 const isNight = visualTheme === 'night';
 const isDusk = visualTheme === 'dusk';

 const folMat = new THREE.MeshStandardMaterial({
  name: `M_DioramaTreetopFoliage_${visualTheme}`,
  color: isNight ? 0xb4dcf4 : isDusk ? 0xe8cc84 : 0xffffff,
  map: gAlb ?? null,
  normalMap: gNor ?? null,
  normalScale: new THREE.Vector2(1.65, 1.65),
  roughnessMap: gRgh ?? null,
  roughness: isNight ? 0.72 : 0.88,
  metalness: 0.0,
  envMapIntensity: isNight ? 0.44 : 0.26,
  emissive: new THREE.Color(isNight ? 0x1e4066 : isDusk ? 0x241a08 : 0x102408),
  emissiveIntensity: isNight ? 0.36 : 0.12,
 });
 const fTag = `dio-treetop-fol-${visualTheme}-v2`;
 folMat.onBeforeCompile = sh => {
  sh.vertexShader = sh.vertexShader
   .replace('#include <common>', '#include <common>\nvarying vec3 vTfW;\nvarying vec3 vTfLoc;\nvarying vec3 vTfNor;')
   .replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    {
     vec4 tw0 = vec4(transformed, 1.0);
     #ifdef USE_INSTANCING
     tw0 = instanceMatrix * tw0;
     #endif
     vec3 tw = (modelMatrix * tw0).xyz;
     // Organic world-space undulation strictly below the flat walking plane (y < 0.41) so wide canopies NEVER look tiled,
     // while keeping the playable top surface 100% razor-flat at y = +0.50!
     float skirtMask = smoothstep(0.41, 0.16, position.y);
     float waveY = sin(tw.x * 1.62 + 0.55) * 0.068 + sin(tw.x * 3.35 + tw.z * 1.3) * 0.032;
     float waveZ = cos(tw.x * 1.92 - 0.35) * 0.048;
     transformed.y += waveY * skirtMask;
     transformed.z += waveZ * skirtMask * smoothstep(0.0, 0.35, position.z);
    }`,
   )
   .replace(
    '#include <uv_vertex>',
    `#include <uv_vertex>
    {
     vec4 tw4 = vec4(position, 1.0);
     #ifdef USE_INSTANCING
     tw4 = instanceMatrix * tw4;
     #endif
     vec3 tw = (modelMatrix * tw4).xyz;
     vTfW = tw;
     vTfLoc = position;
     vTfNor = normal;
     vec2 fuv = vec2(tw.x * 0.54, (tw.z + tw.y * 0.72) * 0.54);
     #ifdef USE_MAP
     vMapUv = fuv;
     #endif
     #ifdef USE_NORMALMAP
     vNormalMapUv = fuv;
     #endif
     #ifdef USE_ROUGHNESSMAP
     vRoughnessMapUv = fuv;
     #endif
    }`,
   );
  sh.fragmentShader = sh.fragmentShader
   .replace(
    '#include <common>',
    `#include <common>
    varying vec3 vTfW;varying vec3 vTfLoc;varying vec3 vTfNor;
    float tfHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float tfNoise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(tfHash(i),tfHash(i+vec2(1,0)),u.x),mix(tfHash(i+vec2(0,1)),tfHash(i+vec2(1,1)),u.x),u.y);}`,
   )
   .replace(
    '#include <color_fragment>',
    `#include <color_fragment>
    // Vibrant Pixar velvet foliage matching W1 background trees & grass cap (zero horizontal seams!)
    float dapple = tfNoise(vTfW.xz * 1.35 + vTfW.y * 0.55);
    float micro = tfNoise(vTfW.xy * 5.2 + vTfW.z * 3.4);
    ${isNight ? `
    // Starry Winter Night (3-3): Frosted moonlit alpine-pine crown with sparkling snow blanket on top matching the snowy background pines!
    vec3 pineCol = diffuseColor.rgb * mix(vec3(0.70, 1.12, 1.10), vec3(1.10, 1.48, 1.42), clamp(dapple * 0.72 + micro * 0.28, 0.0, 1.0));
    float vertGrad = smoothstep(-0.18, 0.44, vTfLoc.y);
    pineCol *= mix(0.56, 1.08, vertGrad);
    float snowMask = smoothstep(0.18, 0.42, vTfLoc.y + (dapple - 0.5) * 0.14) * smoothstep(0.05, 0.62, vTfNor.y);
    vec3 snowCol = vec3(0.80, 0.90, 1.04) * mix(0.92, 1.06, micro);
    float spark = pow(max(1e-4, tfHash(floor(vTfW.xz * 22.0 + vTfW.y * 9.0))), 16.0);
    diffuseColor.rgb = mix(pineCol, snowCol, snowMask) + vec3(0.45, 0.62, 0.80) * spark * snowMask;
    ` : `
    // Sunlit Overworld (1-3, 5-3) & Golden Dusk: Plush warm-emerald Pixar velvet foliage matching W1 trees & grass!
    vec3 warmLeaf = ${isDusk ? 'vec3(1.62, 1.42, 0.88)' : 'vec3(1.62, 1.78, 1.14)'};
    vec3 deepLeaf = ${isDusk ? 'vec3(0.76, 0.82, 0.48)' : 'vec3(0.74, 1.18, 0.58)'};
    diffuseColor.rgb *= mix(deepLeaf, warmLeaf, clamp(dapple * 0.72 + micro * 0.28, 0.0, 1.0));
    // Rich storybook canopy vertical gradient: golden-sunlit crown on top, lush emerald mid-puffs, cool deep shade underneath!
    float vertGrad = smoothstep(-0.20, 0.46, vTfLoc.y);
    diffuseColor.rgb *= mix(0.52, 1.08, vertGrad);
    // Crisp sunlit lip highlight along the playable top rim so the landing ledge reads instantaneously!
    float topRim = smoothstep(0.30, 0.49, vTfLoc.y) * smoothstep(0.10, 0.75, vTfNor.y);
    diffuseColor.rgb *= mix(1.0, 1.16, topRim);
    `}`,
   )
   .replace(
    '#include <dithering_fragment>',
    `{
     float fres = pow(max(1e-4, 1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0)), 2.6);
     gl_FragColor.rgb += ${isNight ? 'vec3(0.28, 0.54, 0.86)' : isDusk ? 'vec3(0.40, 0.24, 0.08)' : 'vec3(0.22, 0.40, 0.07)'} * fres * ${isNight ? '0.26' : '0.20'};
    }
    #include <dithering_fragment>`,
   );
 };
 folMat.customProgramCacheKey = () => fTag;

 const woodMat = makeDioramaBarkMaterial(visualTheme, false, true);
 const geos = getDioramaTreetopGeos(side);
 const I = new THREE.Matrix4();
 cached = [
  { geometry: geos.foliage, material: folMat, matrix: I },
  { geometry: geos.wood, material: woodMat, matrix: I },
 ];
 dioramaTreetopPartsCache.set(key, cached);
 return cached;
}

// ===========================================================================
// PIXAR STORYBOOK GIANT MUSHROOM PLATFORMS & ORGANIC STALKS (4-2, 4-3, 5-2, 6-2)
// ===========================================================================
const mushroomCapGeoCache = new Map<string, { cap: THREE.BufferGeometry; gills: THREE.BufferGeometry }>();
/** Seamless C1-continuous capsule loft along X with exact half-profile revolution on rounded ends (zero mesh seam or rim notch!). */
function makeRoundedLoftX(
 profile: Array<[number, number]>,
 xMin: number,
 xMax: number,
 roundL: boolean,
 roundR: boolean,
 endScaleX: number,
): THREE.BufferGeometry {
 // Compute smooth 2D outward normals along the half-profile (r >= 0, y)
 const nPts = profile.length;
 const norms: Array<[number, number]> = [];
 for (let k = 0; k < nPts; k++) {
  const p0 = profile[Math.max(0, k - 1)];
  const p1 = profile[Math.min(nPts - 1, k + 1)];
  const dr = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  let nr = dy, ny = -dr;
  const len = Math.hypot(nr, ny) || 1;
  nr /= len; ny /= len;
  // Snap flat bottom/top axis vertices strictly vertical for seamless pole shading
  if (k === 0) { nr = 0; ny = -1; }
  else if (k === nPts - 1) { nr = 0; ny = 1; }
  norms.push([nr, ny]);
 }

 const pos: number[] = [];
 const nor: number[] = [];
 const uv: number[] = [];
 const pushV = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) => {
  const nl = Math.hypot(nx, ny, nz) || 1;
  pos.push(x, y, z);
  nor.push(nx / nl, ny / nl, nz / nl);
  uv.push(u, v);
 };
 const pushQuad = (
  a: [number, number, number, number, number, number, number, number],
  b: [number, number, number, number, number, number, number, number],
  c: [number, number, number, number, number, number, number, number],
  d: [number, number, number, number, number, number, number, number],
  flip: boolean,
 ) => {
  if (!flip) {
   pushV(...a); pushV(...b); pushV(...c);
   pushV(...a); pushV(...c); pushV(...d);
  } else {
   pushV(...a); pushV(...c); pushV(...b);
   pushV(...a); pushV(...d); pushV(...c);
  }
 };

 // 1. Straight middle band: front (+z) and back (-z) walls
 for (let k = 0; k < nPts - 1; k++) {
  const [r0, y0] = profile[k], [r1, y1] = profile[k + 1];
  const [nr0, ny0] = norms[k], [nr1, ny1] = norms[k + 1];
  const v0 = k / (nPts - 1), v1 = (k + 1) / (nPts - 1);
  // Front wall (+z)
  pushQuad(
   [xMin, y0, r0, 0, ny0, nr0, xMin, v0],
   [xMax, y0, r0, 0, ny0, nr0, xMax, v0],
   [xMax, y1, r1, 0, ny1, nr1, xMax, v1],
   [xMin, y1, r1, 0, ny1, nr1, xMin, v1],
   false,
  );
  // Back wall (-z)
  pushQuad(
   [xMin, y0, -r0, 0, ny0, -nr0, xMin, v0],
   [xMax, y0, -r0, 0, ny0, -nr0, xMax, v0],
   [xMax, y1, -r1, 0, ny1, -nr1, xMax, v1],
   [xMin, y1, -r1, 0, ny1, -nr1, xMin, v1],
   true,
  );
 }

 // 2. Revolved rounded left/right end caps (matching the exact profile bit-for-bit at theta=0 and theta=PI)
 const revSegs = 16;
 const addEnd = (endX: number, sign: -1 | 1) => {
  for (let s = 0; s < revSegs; s++) {
   const t0 = (s / revSegs) * Math.PI;
   const t1 = ((s + 1) / revSegs) * Math.PI;
   const c0 = Math.cos(t0), s0 = Math.sin(t0);
   const c1 = Math.cos(t1), s1 = Math.sin(t1);
   const u0 = endX + sign * s0 * endScaleX;
   const u1 = endX + sign * s1 * endScaleX;
   for (let k = 0; k < nPts - 1; k++) {
    const [r0, y0] = profile[k], [r1, y1] = profile[k + 1];
    const [nr0, ny0] = norms[k], [nr1, ny1] = norms[k + 1];
    const v0 = k / (nPts - 1), v1 = (k + 1) / (nPts - 1);
    const invS = 1 / Math.max(0.25, endScaleX);
    pushQuad(
     [endX + sign * r0 * s0 * endScaleX, y0, r0 * c0, sign * nr0 * s0 * invS, ny0, nr0 * c0, u0, v0],
     [endX + sign * r0 * s1 * endScaleX, y0, r0 * c1, sign * nr0 * s1 * invS, ny0, nr0 * c1, u1, v0],
     [endX + sign * r1 * s1 * endScaleX, y1, r1 * c1, sign * nr1 * s1 * invS, ny1, nr1 * c1, u1, v1],
     [endX + sign * r1 * s0 * endScaleX, y1, r1 * c0, sign * nr1 * s0 * invS, ny1, nr1 * c0, u0, v1],
     sign < 0,
    );
   }
  }
 };
 if (roundL) addEnd(xMin, -1);
 if (roundR) addEnd(xMax, 1);

 const geo = new THREE.BufferGeometry();
 geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
 geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
 geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
 return geo;
}

function getDioramaMushroomCapGeos(side: 'l' | 'm' | 'r'): { cap: THREE.BufferGeometry; gills: THREE.BufferGeometry } {
 let cached = mushroomCapGeoCache.get(side);
 if (cached) return cached;

 const roundL = side === 'l';
 const roundR = side === 'r';
 const xMin = roundL ? -0.18 : -0.502;
 const xMax = roundR ? 0.18 : 0.502;

 // 1. Plump Nintendo/Pixar toadstool dome (flat walkable top y=+0.50, generous rounded crimson overhang down to y=-0.06)
 const capCurve = new THREE.Path();
 capCurve.moveTo(0.0, -0.06);
 capCurve.lineTo(0.56, -0.06);
 capCurve.bezierCurveTo(0.75, -0.06, 0.79, 0.16, 0.70, 0.35);
 capCurve.bezierCurveTo(0.62, 0.48, 0.48, 0.50, 0.34, 0.50);
 capCurve.lineTo(0.0, 0.50);
 const capPts: Array<[number, number]> = capCurve.getPoints(12).map(p => [p.x, p.y]);

 // 2. Sculpted warm-cream pleated gill underside cleanly tucked inside the overhanging crimson skirt (-0.20 .. +0.04)
 const gillCurve = new THREE.Path();
 gillCurve.moveTo(0.0, -0.20);
 gillCurve.lineTo(0.36, -0.20);
 gillCurve.bezierCurveTo(0.49, -0.18, 0.52, -0.07, 0.46, 0.04);
 gillCurve.lineTo(0.0, 0.04);
 const gillPts: Array<[number, number]> = gillCurve.getPoints(10).map(p => [p.x, p.y]);

 cached = {
  cap: makeRoundedLoftX(capPts, xMin, xMax, roundL, roundR, 0.50),
  gills: makeRoundedLoftX(gillPts, xMin, xMax, roundL, roundR, 0.48),
 };
 mushroomCapGeoCache.set(side, cached);
 return cached;
}

const mushStemGeoCache = new Map<string, THREE.BufferGeometry>();
/** Organic toadstool stalk: warm plump fibrous stem with wide trumpet collar under the gills and cozy flared foot at grass level! */
function getDioramaMushroomStemGeo(variant: 'top' | 'mid' | 'base'): THREE.BufferGeometry {
 let cached = mushStemGeoCache.get(variant);
 if (cached) return cached;
 const segs = 32, rings = 14;
 const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
 for (let r = 0; r <= rings; r++) {
  const t = r / rings;
  const y = -0.50 + t * 1.0;
  const topFlare = variant === 'top' ? Math.pow(Math.max(0, (t - 0.44) / 0.56), 1.65) * 0.42 : 0;
  const baseFlare = variant === 'base' ? Math.pow(Math.max(0, (0.40 - t) / 0.40), 1.6) * 0.24 : 0;
  const belly = Math.sin(t * Math.PI) * 0.03;
  const s = 1.0 + topFlare + baseFlare + belly;
  for (let i = 0; i <= segs; i++) {
   const u = i / segs;
   const a = u * Math.PI * 2;
   const rib = 1.0 + 0.025 * Math.cos(a * 7.0) + 0.014 * Math.sin(a * 4.0 + 0.6);
   positions.push(Math.cos(a) * 0.40 * s * rib, y, Math.sin(a) * 0.32 * s * rib);
   uvs.push(u, t);
  }
 }
 const stride = segs + 1;
 for (let r = 0; r < rings; r++) {
  for (let i = 0; i < segs; i++) {
   const a = r * stride + i, b = a + 1, c = a + stride, d = c + 1;
   indices.push(a, b, d, a, d, c);
  }
 }
 const geo = new THREE.BufferGeometry();
 geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
 geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
 geo.setIndex(indices);
 geo.computeVertexNormals();
 mushStemGeoCache.set(variant, geo);
 return geo;
}

let cachedMushCapMat: THREE.MeshStandardMaterial | null = null;
let cachedMushGillMat: THREE.MeshStandardMaterial | null = null;
const cachedMushStemMats = new Map<string, THREE.MeshStandardMaterial>();
const dioramaMushroomPartsCache = new Map<string, Part[]>();

function getDioramaMushroomCapParts(side: 'l' | 'm' | 'r'): Part[] {
 const key = `cap:${side}`;
 let cached = dioramaMushroomPartsCache.get(key);
 if (cached) return cached;
 if (!cachedMushCapMat) {
  cachedMushCapMat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaMushCap',
   color: 0xffffff,
   roughness: 0.44,
   metalness: 0.0,
   envMapIntensity: 0.26,
   emissive: new THREE.Color(0x3a0502),
   emissiveIntensity: 0.20,
  });
  cachedMushCapMat.onBeforeCompile = sh => {
   sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vMcW;\nvarying vec3 vMcLoc;\nvarying vec3 vMcN;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
     {
      vec4 mw4 = vec4(position, 1.0);
      #ifdef USE_INSTANCING
      mw4 = instanceMatrix * mw4;
      #endif
      vMcW = (modelMatrix * mw4).xyz;
      vMcLoc = position;
      vMcN = normalize(normal);
     }`);
   sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
     varying vec3 vMcW;varying vec3 vMcLoc;varying vec3 vMcN;
     float mcHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
     float mcNoise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(mcHash(i),mcHash(i+vec2(1,0)),u.x),mix(mcHash(i+vec2(0,1)),mcHash(i+vec2(1,1)),u.x),u.y);}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
     // Deep rich linear-space Nintendo crimson-scarlet toadstool dome (zero pale salmon washout!) + bold round 3D cream spots!
     float grain = mcNoise(vMcW.xz * 7.5 + vMcW.y * 4.0);
     float gradY = smoothstep(-0.06, 0.48, vMcLoc.y);
     vec3 deepRed = vec3(0.22, 0.008, 0.006);
     vec3 brightRed = vec3(0.68, 0.028, 0.012);
     vec3 baseCol = mix(deepRed, brightRed, gradY * 0.80 + grain * 0.12 + smoothstep(-0.2, 0.9, vMcN.y) * 0.12);
     // Anti-glare clamp on flat upward faces so overhead sun keeps rich velvet scarlet instead of washed salmon
     float topDamp = mix(1.0, 0.68, smoothstep(0.55, 0.96, vMcN.y));
     baseCol *= topDamp;
     // Bold round cream polka dots cleanly spaced across BOTH the curved front rim and top crown (zero stretched ovals!)
     float capBandY = floor(vMcW.y + 0.5);
     // Front-facing big circular spots along the plump overhanging brow (y centered at +0.20)
     float frontD = 9.0;
     vec2 pFront = vec2(vMcW.x * 0.86, (vMcLoc.y - 0.20) * 1.45);
     for (int ox = -1; ox <= 1; ox++) {
      float cx = floor(pFront.x) + float(ox) + 0.5;
      float jx = (mcHash(vec2(cx, capBandY + 1.1)) - 0.5) * 0.22;
      float jy = (mcHash(vec2(cx + 5.3, capBandY + 2.7)) - 0.5) * 0.14;
      float rr = 0.27 + mcHash(vec2(cx + 9.2, capBandY)) * 0.07;
      frontD = min(frontD, length(vec2(pFront.x - (cx + jx), pFront.y - jy)) / rr);
     }
     // Top-crown organic polka dots
     float topD = 9.0;
     vec2 pTop = vec2(vMcW.x * 0.92 + 0.45, vMcW.z * 0.92);
     for (int oy = -1; oy <= 1; oy++) {
      for (int ox = -1; ox <= 1; ox++) {
       vec2 cell = floor(pTop) + vec2(float(ox), float(oy));
       vec2 jitter = vec2(mcHash(cell + 1.3), mcHash(cell + 7.9)) * 0.24 - 0.12;
       vec2 ctr = cell + vec2(0.5 + mod(cell.y, 2.0) * 0.25, 0.5) + jitter;
       float r = 0.24 + mcHash(cell + 3.1) * 0.06;
       topD = min(topD, length(pTop - ctr) / r);
      }
     }
     float frontMask = smoothstep(0.18, 0.55, abs(vMcN.z) + abs(vMcN.x) * 0.75) * smoothstep(-0.02, 0.08, vMcLoc.y) * smoothstep(0.47, 0.34, vMcLoc.y);
     float topMask = smoothstep(0.45, 0.78, vMcN.y);
     float dSpot = min(mix(9.0, frontD, frontMask), mix(9.0, topD, topMask));
     float spot = 1.0 - smoothstep(0.86, 0.98, dSpot);
     float spotRimAo = smoothstep(0.92, 1.04, dSpot) * (1.0 - smoothstep(1.04, 1.24, dSpot));
     vec3 creamDot = vec3(0.95, 0.85, 0.62) * mix(0.84, 1.02, gradY) * (0.96 + 0.04 * grain) * mix(1.0, 0.84, smoothstep(0.6, 0.95, vMcN.y));
     baseCol *= mix(1.0, 0.72, spotRimAo * 0.7);
     diffuseColor.rgb = mix(baseCol, creamDot, spot);`)
    .replace('#include <dithering_fragment>', `{
     float fres = pow(max(1e-4, 1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0)), 2.6);
     gl_FragColor.rgb += vec3(0.40, 0.08, 0.04) * fres * 0.18;
    }
    #include <dithering_fragment>`);
  };
  cachedMushCapMat.customProgramCacheKey = () => 'dio-mush-cap-v3';
 }
 if (!cachedMushGillMat) {
  cachedMushGillMat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaMushGills',
   color: 0xffffff,
   roughness: 0.84,
   metalness: 0.0,
   envMapIntensity: 0.18,
   emissive: new THREE.Color(0x523414),
   emissiveIntensity: 0.32,
  });
  cachedMushGillMat.onBeforeCompile = sh => {
   sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vMgW;\nvarying vec3 vMgLoc;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
     {
      vec4 gw4 = vec4(position, 1.0);
      #ifdef USE_INSTANCING
      gw4 = instanceMatrix * gw4;
      #endif
      vMgW = (modelMatrix * gw4).xyz;
      vMgLoc = position;
     }`);
   sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vMgW;\nvarying vec3 vMgLoc;')
    .replace('#include <color_fragment>', `#include <color_fragment>
     // Warm honey-cream pleated gills (linear PBR space, zero cold blue-grey cast!) with rich under-rim AO
     float pleat = 0.5 + 0.5 * sin(vMgW.x * 24.0 + vMgW.z * 5.0);
     float underRimAo = mix(0.64, 1.0, smoothstep(0.05, -0.18, vMgLoc.y));
     vec3 gillCol = mix(vec3(0.58, 0.38, 0.18), vec3(0.88, 0.68, 0.38), pleat * 0.55 + 0.45);
     diffuseColor.rgb = gillCol * underRimAo;`);
  };
  cachedMushGillMat.customProgramCacheKey = () => 'dio-mush-gills-v3';
 }
 const geos = getDioramaMushroomCapGeos(side);
 const I = new THREE.Matrix4();
 cached = [
  { geometry: geos.cap, material: cachedMushCapMat, matrix: I },
  { geometry: geos.gills, material: cachedMushGillMat, matrix: I },
 ];
 dioramaMushroomPartsCache.set(key, cached);
 return cached;
}

function getDioramaMushroomStemParts(variant: 'top' | 'mid' | 'base'): Part[] {
 const key = `stem:${variant}`;
 let cached = dioramaMushroomPartsCache.get(key);
 if (cached) return cached;
 let mat = cachedMushStemMats.get(variant);
 if (!mat) {
  mat = new THREE.MeshStandardMaterial({
   name: `M_DioramaMushStem_${variant}`,
   color: 0xffffff,
   roughness: 0.78,
   metalness: 0.0,
   envMapIntensity: 0.16,
   emissive: new THREE.Color(0x5a3c1a),
   emissiveIntensity: 0.32,
  });
  mat.onBeforeCompile = sh => {
   sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vMsW;\nvarying vec3 vMsLoc;\nvarying vec3 vMsN;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
     {
      vec4 sw4 = vec4(position, 1.0);
      #ifdef USE_INSTANCING
      sw4 = instanceMatrix * sw4;
      #endif
      vMsW = (modelMatrix * sw4).xyz;
      vMsLoc = position;
      vMsN = normalize(normal);
     }`);
   sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
     varying vec3 vMsW;varying vec3 vMsLoc;varying vec3 vMsN;
     float msHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
     float msNoise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(msHash(i),msHash(i+vec2(1,0)),u.x),mix(msHash(i+vec2(0,1)),msHash(i+vec2(1,1)),u.x),u.y);}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
     // Warm sunlit biscuit-cream & honey-tan organic mushroom stalk (linear PBR space, zero cool blue-grey cast!)
     float fiber = msNoise(vec2(vMsW.x * 16.0 + vMsN.x * 3.0, vMsW.y * 1.8));
     float fine = msNoise(vec2(vMsW.x * 28.0, vMsW.y * 5.2));
     vec3 warmCream = vec3(0.88, 0.68, 0.40);
     vec3 softTan = vec3(0.58, 0.38, 0.18);
     vec3 col = mix(softTan, warmCream, clamp(fiber * 0.55 + fine * 0.25 + 0.35, 0.0, 1.0));
     // Warm sunlit left flank, soft honey-ochre shade on right flank
     col *= mix(0.82, 1.08, smoothstep(-0.85, 0.75, -vMsN.x));
     ${variant === 'top' ? `
     // Rich warm under-cap shadow right beneath the overhanging pleated gills!
     col *= mix(1.0, 0.56, smoothstep(-0.08, 0.46, vMsLoc.y));
     ` : ''}
     ${variant === 'base' ? `
     // Soft grassy-earth contact shading where the flared stalk roots into the lawn!
     float rootMask = smoothstep(-0.10, -0.49, vMsLoc.y);
     col = mix(col, vec3(0.14, 0.26, 0.05), rootMask * 0.44);
     col *= mix(1.0, 0.72, rootMask);
     ` : ''}
     diffuseColor.rgb = col;`);
  };
  mat.customProgramCacheKey = () => `dio-mush-stem-${variant}-v3`;
  cachedMushStemMats.set(variant, mat);
 }
 cached = [{ geometry: getDioramaMushroomStemGeo(variant), material: mat, matrix: new THREE.Matrix4() }];
 dioramaMushroomPartsCache.set(key, cached);
 return cached;
}

const dioramaBlockPartsCache = new Map<string, Part[] | null>();

export function dioramaBlockParts(
 name: string,
 visualTheme: string,
): Part[] | undefined {
 const cacheKey = `${visualTheme}:${name}`;
 const cached = dioramaBlockPartsCache.get(cacheKey);
 if (cached !== undefined) return cached ?? undefined;
 const built = buildDioramaBlockParts(name, visualTheme);
 if (built) {
  dioramaBlockPartsCache.set(cacheKey, built);
  return built;
 }
 if (glbCache.size >= HERO_GLBS.length) {
  dioramaBlockPartsCache.set(cacheKey, null);
 }
 return undefined;
}

function buildDioramaBlockParts(
 name: string,
 visualTheme: string,
): Part[] | undefined {
 const isW1 = visualTheme === 'ground' || visualTheme === 'dusk';
 const isDusk = visualTheme === 'dusk';
 const isW2 = visualTheme === 'water';
 const isUg = visualTheme === 'underground';
 const isCastle = visualTheme === 'castle';
 const isNight = visualTheme === 'night';
 const isSnow = visualTheme === 'snow' || visualTheme === 'snowTwilight';
 const I = new THREE.Matrix4();

 // Every single biome gets our Blender-sculpted 3D brushed satin-gold '?' block & gleaming 24k tall-oval coin!
 if (name === 'block_question') {
  return getDioramaQuestionParts();
 }
 if (name === 'block_used') {
  return getDioramaUsedParts();
 }
 if (name === 'coin_tile') {
  return getGleamingGoldCoinParts();
 }

 // Pixar storybook treetop canopies & seamless world-space fluted redwood/cedar trunks (1-3, 3-3, 5-3, 6-3!)
 if (name === 'trunk' || name === 'trunk_top') {
  return getDioramaTrunkParts(visualTheme, name === 'trunk_top');
 }
 if (name === 'plat_tree_l' || name === 'plat_tree_m' || name === 'plat_tree_r') {
  const side = name.slice(-1) as 'l' | 'm' | 'r';
  const tt = getDioramaTreetopParts(side, visualTheme);
  if (tt) return tt;
 }
 // Pixar storybook giant red mushroom caps (with pleated cream gills) & organic tapered stalks (4-2, 4-3, 5-2, 6-2!)
 if (name === 'plat_mush_l' || name === 'plat_mush_m' || name === 'plat_mush_r') {
  return getDioramaMushroomCapParts(name.slice(-1) as 'l' | 'm' | 'r');
 }
 if (name === 'mush_stem' || name === 'mush_stem_top' || name === 'mush_stem_base') {
  const variant = name === 'mush_stem_top' ? 'top' : name === 'mush_stem_base' ? 'base' : 'mid';
  return getDioramaMushroomStemParts(variant);
 }

 // Grounded contact shadows on all outdoor carpet themes (ground, dusk, night, snow, snowTwilight)
 if ((isW1 || isNight || isSnow) && name === 'pipe_shadow') {
  return getDioramaPipeShadowParts();
 }
 if ((isW1 || isNight || isSnow) && name === 'stair_shadow') {
  return getDioramaStairShadowParts();
 }
 if (isW2 && name === 'reef_shadow') {
  return getDioramaReefShadowParts();
 }

 // W1 Overworld & World 8 Dusk: Terracotta brick floor, pillowed floating bricks, carved stairs & scalloped grass cap
 if (isW1 && name === 'block_ground') {
  const nor = getDioramaTex('w1_brick_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: isDusk ? 'M_DioramaDuskBrickFloor' : 'M_DioramaW1BrickFloor',
   color: isDusk ? 0xf2c8a8 : 0xffffff,
   normalMap: nor,
   normalScale: new THREE.Vector2(1.75, 1.75),
   roughness: 0.96,
   metalness: 0.0,
   envMapIntensity: 0.36,
  });
  if (!bindPackedAlbedoRough(mat, 'w1_brick_albedo.jpg', 'w1_brick_rough.jpg')) return undefined;
  applyWorldSpaceMasonry(mat, 0.62, 0.78, isDusk ? 'ws-dusk-brick-v1' : 'ws-w1-brick-v4', true);
  return [{ geometry: getSeamlessFloorBox(), material: mat, matrix: I }];
 }
 if (isW1 && (name === 'block_brick' || name === 'block_wall')) {
  const nor = getDioramaTex('w1_brick_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: isDusk ? 'M_DioramaDuskBrickFloat' : 'M_DioramaW1BrickFloat',
   color: isDusk ? 0xf2c8a8 : 0xffffff,
   normalMap: nor,
   normalScale: new THREE.Vector2(1.65, 1.65),
   roughness: 0.96,
   metalness: 0.0,
   envMapIntensity: 0.32,
  });
  if (!bindPackedAlbedoRough(mat, 'w1_brick_albedo.jpg', 'w1_brick_rough.jpg')) return undefined;
  applyBlockPolishShader(mat, 0.70, isDusk ? 'dusk-float-brick-v1' : 'w1-float-brick-v4', true);
  return [{ geometry: getFloatingBrickBox(), material: mat, matrix: I }];
 }
 if (isW1 && name === 'block_hard') {
  const nor = getDioramaTex('w1_hard_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: isDusk ? 'M_DioramaDuskHard' : 'M_DioramaW1Hard',
   color: isDusk ? 0xefc4a2 : 0xffffff,
   normalMap: nor,
   normalScale: new THREE.Vector2(1.35, 1.35),
   roughness: 0.96,
   metalness: 0.0,
   envMapIntensity: 0.32,
  });
  if (!bindPackedAlbedoRough(mat, 'w1_hard_albedo.jpg', 'w1_hard_rough.jpg')) return undefined;
  applyBlockPolishShader(mat, 0.72, isDusk ? 'dusk-hard-stair-v1' : 'w1-hard-stair-v4', true);
  return [{ geometry: getStairBox(), material: mat, matrix: I }];
 }
 if (isW1 && name === 'block_ground_top') {
  return getDioramaGrassTopParts(isDusk);
 }

 // W2 Underwater Coral Reef: Sculpted reef pillars & chiseled pillowy verdigris limestone masonry
 if (isW2 && name.startsWith('deco_coral')) {
  return getDioramaCoralPillarParts(name);
 }
 if (isW2 && name === 'block_seabed_interior') {
  return getDioramaW2StoneParts(true);
 }
 if (isW2 && (name === 'block_seabed_float' || name === 'block_seabed_water' || name === 'block_seabed' || name === 'block_ground' || name === 'block_ground_water' || name === 'block_brick' || name === 'block_wall')) {
  return getDioramaW2StoneParts(false);
 }

 // Underground Cavern (Photo 4): Chunky beveled blue-slate cavern masonry with subtle damp moss crevices
 if (isUg && (name === 'block_ground' || name === 'block_ground_ug')) {
  const nor = getDioramaTex('ug_brick_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaUgFloor',
   color: 0xf0f7ff,
   normalMap: nor,
   normalScale: new THREE.Vector2(2.1, 2.1),
   roughness: 0.86,
   metalness: 0.04,
   envMapIntensity: 0.56,
   emissive: new THREE.Color(0x182e46),
   emissiveIntensity: 0.30,
  });
  if (!bindPackedAlbedoRough(mat, 'ug_brick_albedo.jpg', 'ug_brick_rough.jpg')) return undefined;
  applyWorldSpaceMasonry(mat, 0.50, 0.90, 'ws-ug-brick-v2', true);
  return [{ geometry: getSeamlessFloorBox(), material: mat, matrix: I }];
 }
 if (isUg && (name === 'block_brick' || name === 'block_brick_ug' || name === 'block_brick_interior' || name === 'block_wall' || name === 'block_wall_ug' || name === 'block_hard' || name === 'block_hard_ug')) {
  const nor = getDioramaTex('ug_brick_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaUgBlock',
   color: name.includes('hard') ? 0xdceafb : 0xf2f8ff,
   normalMap: nor,
   normalScale: new THREE.Vector2(1.95, 1.95),
   roughness: 0.84,
   metalness: 0.05,
   envMapIntensity: 0.56,
   emissive: new THREE.Color(0x182e46),
   emissiveIntensity: 0.28,
  });
  if (!bindPackedAlbedoRough(mat, 'ug_brick_albedo.jpg', 'ug_brick_rough.jpg')) return undefined;
  applyBlockPolishShader(mat, 0.88, 'ug-float-brick-v2', true);
  const geo = name === 'block_brick_interior' ? getInteriorBrickBox() : name.includes('hard') ? getStairBox() : getFloatingBrickBox();
  return [{ geometry: geo, material: mat, matrix: I }];
 }

 // Volcanic Gothic Castle (Photo 8): Chiseled charcoal-slate ashlar masonry with warm torch & lava underglow
 if (isCastle && (name === 'block_ground' || name === 'block_ground_castle' || name === 'block_wall' || name === 'block_wall_castle')) {
  const nor = getDioramaTex('castle_stone_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaCastleFloor',
   color: 0xf4f2f8,
   normalMap: nor,
   normalScale: new THREE.Vector2(2.15, 2.15),
   roughness: 0.82,
   metalness: 0.06,
   envMapIntensity: 0.58,
   emissive: new THREE.Color(0x3a2012),
   emissiveIntensity: 0.28,
  });
  if (!bindPackedAlbedoRough(mat, 'castle_stone_albedo.jpg', 'castle_stone_rough.jpg')) return undefined;
  applyWorldSpaceMasonry(mat, 0.46, 0.90, 'ws-castle-stone-v2', true);
  return [{ geometry: getSeamlessFloorBox(), material: mat, matrix: I }];
 }
 if (isCastle && (name === 'block_brick' || name === 'block_brick_castle' || name === 'block_hard' || name === 'block_hard_castle')) {
  const nor = getDioramaTex('castle_stone_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaCastleBlock',
   color: 0xf6f4fa,
   normalMap: nor,
   normalScale: new THREE.Vector2(2.0, 2.0),
   roughness: 0.80,
   metalness: 0.06,
   envMapIntensity: 0.58,
   emissive: new THREE.Color(0x3c2214),
   emissiveIntensity: 0.28,
  });
  if (!bindPackedAlbedoRough(mat, 'castle_stone_albedo.jpg', 'castle_stone_rough.jpg')) return undefined;
  applyBlockPolishShader(mat, 0.88, 'castle-float-stone-v2', true);
  return [{ geometry: name.includes('hard') ? getStairBox() : getFloatingBrickBox(), material: mat, matrix: I }];
 }

 // Starry Winter Night (Photo 3): Cool frosted stone masonry + seamless sculpted snow overhang cap
 if (isNight && (name === 'block_ground_top' || name === 'block_ground_top_snow')) {
  return getDioramaSnowTopParts('night');
 }
 if (isNight && (name === 'block_ground' || name === 'block_ground_snow')) {
  const nor = getDioramaTex('night_brick_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaNightFloor',
   normalMap: nor,
   normalScale: new THREE.Vector2(1.75, 1.75),
   roughness: 0.90,
   metalness: 0.0,
   envMapIntensity: 0.42,
  });
  if (!bindPackedAlbedoRough(mat, 'night_brick_albedo.jpg', 'night_brick_rough.jpg')) return undefined;
  applyWorldSpaceMasonry(mat, 0.56, 0.84, 'ws-night-brick-v1', true);
  return [{ geometry: getSeamlessFloorBox(), material: mat, matrix: I }];
 }
 if (isNight && (name === 'block_brick' || name === 'block_wall' || name === 'block_hard' || name === 'block_hard_snow')) {
  const nor = getDioramaTex('night_brick_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaNightBlock',
   normalMap: nor,
   normalScale: new THREE.Vector2(1.65, 1.65),
   roughness: 0.88,
   metalness: 0.0,
   envMapIntensity: 0.44,
  });
  if (!bindPackedAlbedoRough(mat, 'night_brick_albedo.jpg', 'night_brick_rough.jpg')) return undefined;
  applyBlockPolishShader(mat, 0.84, 'night-float-brick-v1', true);
  return [{ geometry: name.includes('hard') ? getStairBox() : getFloatingBrickBox(), material: mat, matrix: I }];
 }

 // Sunny Snow Day (Photo 5) & Frosty Treetops (Photo 6): Alternating ice-blue & cream frosted bricks + sparkling snow cap
 if (isSnow && (name === 'block_ground_top' || name === 'block_ground_top_snow')) {
  return getDioramaSnowTopParts('snow');
 }
 if (isSnow && (name === 'block_ground' || name === 'block_ground_snow')) {
  const nor = getDioramaTex('snow_brick_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaSnowFloor',
   normalMap: nor,
   normalScale: new THREE.Vector2(1.75, 1.75),
   roughness: 0.86,
   metalness: 0.0,
   envMapIntensity: 0.46,
  });
  if (!bindPackedAlbedoRough(mat, 'snow_brick_albedo.jpg', 'snow_brick_rough.jpg')) return undefined;
  applyWorldSpaceMasonry(mat, 0.56, 0.86, 'ws-snow-brick-v1', true);
  return [{ geometry: getSeamlessFloorBox(), material: mat, matrix: I }];
 }
 if (isSnow && (name === 'block_brick' || name === 'block_wall' || name === 'block_hard' || name === 'block_hard_snow')) {
  const nor = getDioramaTex('snow_brick_normal.jpg');
  const mat = new THREE.MeshStandardMaterial({
   name: 'M_DioramaSnowBlock',
   normalMap: nor,
   normalScale: new THREE.Vector2(1.65, 1.65),
   roughness: 0.86,
   metalness: 0.0,
   envMapIntensity: 0.46,
  });
  if (!bindPackedAlbedoRough(mat, 'snow_brick_albedo.jpg', 'snow_brick_rough.jpg')) return undefined;
  applyBlockPolishShader(mat, 0.84, 'snow-float-brick-v1', true);
  return [{ geometry: name.includes('hard') ? getStairBox() : getFloatingBrickBox(), material: mat, matrix: I }];
 }

 return undefined;
}

/** Create an animated, color-accurate Pixar diorama sprite card with baked base grounding AO (zero floating shadow quads!). */
const PROP_GEO_NORMAL = (() => { const g = new THREE.PlaneGeometry(1, 1, 2, 6); g.translate(0, 0.5, 0); return g; })();
const PROP_GEO_FLIP = (() => {
 const g = new THREE.PlaneGeometry(1, 1, 2, 6); g.translate(0, 0.5, 0);
 const uv = g.attributes.uv;
 for (let i = 0; i < uv.count; i++) uv.setX(i, 1.0 - uv.getX(i));
 uv.needsUpdate = true;
 return g;
})();
const SHADOW_GEO = (() => { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; })();
const SHADOW_MATS = new Map<string, THREE.MeshBasicMaterial>();
const PROP_VS = `
   uniform float uToyTime,uSwayAmp,uSwaySpeed;
   varying vec2 vUv;
   varying vec3 vW;
   void main(){
    vUv=uv;
    vec3 p=position;
    vec4 wp0=modelMatrix*vec4(0.0,0.0,0.0,1.0);
    float h=clamp(uv.y,0.0,1.0);
    float sway=sin(uToyTime*uSwaySpeed+wp0.x*0.55+wp0.z*0.35+h*1.8)*uSwayAmp*(h*h);
    vec4 wp=modelMatrix*vec4(p,1.0);
    wp.x+=sway;
    vW=wp.xyz;
    gl_Position=projectionMatrix*viewMatrix*wp;
   }`;
const PROP_FS = `
   uniform sampler2D uMap;
   uniform float uToyTime,uWater;
   uniform vec3 uTint;
   varying vec2 vUv;
   varying vec3 vW;
   ${INV_ACES_GLSL}
   float caust(vec2 p,float t){
    vec2 a=p*1.9+vec2(t*0.5,-t*0.3);
    vec2 b=p*3.0+vec2(-t*0.4,t*0.45);
    float w1=abs(sin(a.x+sin(a.y+t*0.65))*cos(a.y+cos(a.x-t*0.55)));
    float w2=abs(sin(b.x-cos(b.y-t*0.48))*cos(b.y+sin(b.x+t*0.72)));
    return clamp(pow(max(1e-4,1.0-clamp(w1,0.0,1.0)),14.0)*0.65+pow(max(1e-4,1.0-clamp(w2,0.0,1.0)),14.0)*0.55,0.0,1.0);
   }
   void main(){
    vec4 s=texture2D(uMap,vUv);
    if(s.a<0.42)discard;
    vec3 col=invACES(s.rgb)*uTint;
    // Soft grounded base contact AO right where the prop meets the grass or stone ledge!
    col*=mix(0.76,1.0,smoothstep(0.0,0.16,vUv.y));
    if(uWater>0.5){
     float cw=caust(vW.xy*0.85+vec2(uToyTime*0.05,0.0),uToyTime*0.52);
     col+=vec3(0.32,0.86,0.92)*cw*0.20;
    }
    gl_FragColor=vec4(col,s.a);
   }`;

const PROP_MATS = new Map<string, THREE.ShaderMaterial>();
export function makeDioramaPropMesh(
 file: string,
 width: number,
 height: number,
 swayAmp = 0.04,
 swaySpeed = 1.6,
 underwater = false,
 flipX = false,
 tintHex = 0xffffff,
): THREE.Mesh {
 const key = `${file}|${swayAmp.toFixed(3)}|${swaySpeed.toFixed(2)}|${underwater ? 1 : 0}|${tintHex}`;
 let mat = PROP_MATS.get(key);
 if (!mat) {
  const tex = getDioramaTex(file);
  const tint = new THREE.Color(tintHex);
  mat = new THREE.ShaderMaterial({
   uniforms: {
    uMap: { value: tex ?? null },
    uToyTime: toyUniforms.uToyTime,
    uSwayAmp: { value: swayAmp },
    uSwaySpeed: { value: swaySpeed },
    uWater: { value: underwater ? 1.0 : 0.0 },
    uTint: { value: tint },
   },
   transparent: true,
   depthWrite: true,
   side: THREE.DoubleSide,
   vertexShader: PROP_VS,
   fragmentShader: PROP_FS,
  });
  mat.customProgramCacheKey = () => 'diorama-prop-v1';
  mat.userData.sharedMat = true;
  PROP_MATS.set(key, mat);
 }
 const mesh = new THREE.Mesh(flipX ? PROP_GEO_FLIP : PROP_GEO_NORMAL, mat);
 mesh.scale.set(width, height, 1);
 mesh.userData.sharedGeo = true;
 mesh.userData.dioramaProp = { file, swayAmp, swaySpeed, underwater, flipX, tintHex };
 mesh.renderOrder = 1;
 return mesh;
}

const INST_PROP_VS = `
   attribute vec3 aPropParam;
   uniform float uToyTime;
   varying vec2 vUv;
   varying vec3 vW;
   varying vec3 vTint;
   void main(){
    vUv=vec2(aPropParam.z<0.0?1.0-uv.x:uv.x,uv.y);
    #ifdef USE_INSTANCING_COLOR
    vTint=instanceColor;
    #else
    vTint=vec3(1.0);
    #endif
    vec4 wp0=modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0);
    float h=clamp(uv.y,0.0,1.0);
    float sway=sin(uToyTime*aPropParam.y+wp0.x*0.55+wp0.z*0.35+h*1.8)*aPropParam.x*(h*h);
    vec4 wp=modelMatrix*instanceMatrix*vec4(position,1.0);
    wp.x+=sway;
    vW=wp.xyz;
    gl_Position=projectionMatrix*viewMatrix*wp;
   }`;
const INST_PROP_FS = `
   uniform sampler2D uMap;
   uniform float uToyTime,uWater;
   varying vec2 vUv;
   varying vec3 vW;
   varying vec3 vTint;
   ${INV_ACES_GLSL}
   float caust(vec2 p,float t){
    vec2 a=p*1.9+vec2(t*0.5,-t*0.3);
    vec2 b=p*3.0+vec2(-t*0.4,t*0.45);
    float w1=abs(sin(a.x+sin(a.y+t*0.65))*cos(a.y+cos(a.x-t*0.55)));
    float w2=abs(sin(b.x-cos(b.y-t*0.48))*cos(b.y+sin(b.x+t*0.72)));
    return clamp(pow(max(1e-4,1.0-clamp(w1,0.0,1.0)),14.0)*0.65+pow(max(1e-4,1.0-clamp(w2,0.0,1.0)),14.0)*0.55,0.0,1.0);
   }
   void main(){
    vec4 s=texture2D(uMap,vUv);
    if(s.a<0.42)discard;
    vec3 col=invACES(s.rgb)*vTint;
    col*=mix(0.76,1.0,smoothstep(0.0,0.16,vUv.y));
    if(uWater>0.5){
     float cw=caust(vW.xy*0.85+vec2(uToyTime*0.05,0.0),uToyTime*0.52);
     col+=vec3(0.32,0.86,0.92)*cw*0.20;
    }
    gl_FragColor=vec4(col,s.a);
   }`;
const INST_PROP_MATS = new Map<string, THREE.ShaderMaterial>();
function getInstPropMat(file: string, underwater: boolean): THREE.ShaderMaterial {
 const key = `${file}|${underwater ? 1 : 0}`;
 let mat = INST_PROP_MATS.get(key);
 if (!mat) {
  mat = new THREE.ShaderMaterial({
   uniforms: {
    uMap: { value: getDioramaTex(file) ?? null },
    uToyTime: toyUniforms.uToyTime,
    uWater: { value: underwater ? 1.0 : 0.0 },
   },
   transparent: true,
   depthWrite: true,
   side: THREE.DoubleSide,
   vertexShader: INST_PROP_VS,
   fragmentShader: INST_PROP_FS,
  });
  mat.customProgramCacheKey = () => 'diorama-prop-inst-v1';
  mat.userData.sharedMat = true;
  INST_PROP_MATS.set(key, mat);
 }
 return mat;
}

/**
 * Batch all static diorama props & contact shadows inside an area's static root into InstancedMeshes
 * (collapses ~100-150 individual draw calls per level into ~4-6 draw calls with bit-exact visuals)
 * and freezes matrixAutoUpdate on all static scene nodes.
 */
export function batchStaticDioramaGroup(root: THREE.Group): void {
 root.updateMatrixWorld(true);
 const propGroups = new Map<string, { file: string; underwater: boolean; items: { matrix: THREE.Matrix4; z: number; swayAmp: number; swaySpeed: number; flipX: boolean; tintHex: number }[] }>();
 const shadowGroups = new Map<string, { mat: THREE.MeshBasicMaterial; items: THREE.Matrix4[] }>();
 const toRemove: THREE.Object3D[] = [];

 root.traverse(o => {
  const m = o as THREE.Mesh;
  if (!m.isMesh) return;
  const dp = m.userData.dioramaProp as { file: string; swayAmp: number; swaySpeed: number; underwater: boolean; flipX: boolean; tintHex: number } | undefined;
  if (dp) {
   const key = `${dp.file}|${dp.underwater ? 1 : 0}`;
   let g = propGroups.get(key);
   if (!g) { g = { file: dp.file, underwater: dp.underwater, items: [] }; propGroups.set(key, g); }
   g.items.push({ matrix: m.matrixWorld.clone(), z: m.matrixWorld.elements[14], swayAmp: dp.swayAmp, swaySpeed: dp.swaySpeed, flipX: dp.flipX, tintHex: dp.tintHex });
   toRemove.push(m);
   return;
  }
  const cs = m.userData.contactShadow as { key: string; mat: THREE.MeshBasicMaterial } | undefined;
  if (cs) {
   let g = shadowGroups.get(cs.key);
   if (!g) { g = { mat: cs.mat, items: [] }; shadowGroups.set(cs.key, g); }
   g.items.push(m.matrixWorld.clone());
   toRemove.push(m);
  }
 });

 for (const o of toRemove) o.parent?.remove(o);

 const col = new THREE.Color();
 for (const g of propGroups.values()) {
  if (!g.items.length) continue;
  // Preserve back-to-front draw order for alpha-edged foliage cards.
  g.items.sort((a, b) => a.z - b.z);
  const n = g.items.length;
  const geo = PROP_GEO_NORMAL.clone();
  const params = new Float32Array(n * 3);
  const inst = new THREE.InstancedMesh(geo, getInstPropMat(g.file, g.underwater), n);
  inst.renderOrder = 1;
  inst.frustumCulled = false;
  inst.matrixAutoUpdate = false;
  inst.updateMatrix();
  for (let i = 0; i < n; i++) {
   const it = g.items[i];
   inst.setMatrixAt(i, it.matrix);
   col.setHex(it.tintHex);
   inst.setColorAt(i, col);
   params[i * 3] = it.swayAmp;
   params[i * 3 + 1] = it.swaySpeed;
   params[i * 3 + 2] = it.flipX ? -1.0 : 1.0;
  }
  geo.setAttribute('aPropParam', new THREE.InstancedBufferAttribute(params, 3));
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  root.add(inst);
 }

 for (const g of shadowGroups.values()) {
  const n = g.items.length;
  if (!n) continue;
  const inst = new THREE.InstancedMesh(SHADOW_GEO, g.mat, n);
  inst.userData.sharedGeo = true;
  inst.frustumCulled = false;
  inst.matrixAutoUpdate = false;
  inst.updateMatrix();
  for (let i = 0; i < n; i++) inst.setMatrixAt(i, g.items[i]);
  inst.instanceMatrix.needsUpdate = true;
  root.add(inst);
 }

 // Freeze matrixAutoUpdate across the entire static area subtree so Three.js skips matrix recomputation every frame.
 root.updateMatrixWorld(true);
 root.traverse(o => { o.matrixAutoUpdate = false; });
}

/** Rich warm-dark elliptical contact shadow disc seated on grass under pipes, stairs, trees & bushes! */
let shadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTex() {
 if (shadowTex) return shadowTex;
 const c = document.createElement('canvas');
 c.width = 64;
 c.height = 64;
 const ctx = c.getContext('2d')!;
 const gr = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
 gr.addColorStop(0, 'rgba(12,26,8,0.72)');
 gr.addColorStop(0.50, 'rgba(12,26,8,0.36)');
 gr.addColorStop(1, 'rgba(12,26,8,0)');
 ctx.fillStyle = gr;
 ctx.fillRect(0, 0, 64, 64);
 shadowTex = new THREE.CanvasTexture(c);
 shadowTex.userData.sharedTex = true;
 return shadowTex;
}

let tealShadowTex: THREE.CanvasTexture | null = null;
function getTealShadowTex() {
 if (tealShadowTex) return tealShadowTex;
 const c = document.createElement('canvas');
 c.width = 64;
 c.height = 64;
 const ctx = c.getContext('2d')!;
 const gr = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
 gr.addColorStop(0, 'rgba(6,38,44,0.74)');
 gr.addColorStop(0.55, 'rgba(6,38,44,0.34)');
 gr.addColorStop(1, 'rgba(6,38,44,0)');
 ctx.fillStyle = gr;
 ctx.fillRect(0, 0, 64, 64);
 tealShadowTex = new THREE.CanvasTexture(c);
 tealShadowTex.userData.sharedTex = true;
 return tealShadowTex;
}

export function makeContactShadow(w: number, d: number, opacity = 0.85, teal = false): THREE.Mesh {
 const key = `${teal ? 't' : 'g'}:${opacity.toFixed(2)}`;
 let mat = SHADOW_MATS.get(key);
 if (!mat) {
  mat = new THREE.MeshBasicMaterial({
   map: teal ? getTealShadowTex() : getContactShadowTex(),
   transparent: true,
   opacity,
   depthWrite: false,
  });
  mat.userData.sharedMat = true;
  SHADOW_MATS.set(key, mat);
 }
 const mesh = new THREE.Mesh(SHADOW_GEO, mat);
 mesh.scale.set(w, 1, d);
 mesh.userData.sharedGeo = true;
 mesh.userData.contactShadow = { key, mat };
 return mesh;
}

const rand = (seed: number) => () => {
 seed = (seed * 1664525 + 1013904223) >>> 0;
 return seed / 4294967296;
};

const PANORAMA_EXTRA_BOT = 2.6;

/**
 * Add ground-edge apron quads STRICTLY over contiguous solid-floor spans (never bridging pits!).
 * Pit-facing ends are inset by 0.05 tiles and softly feathered so cliff walls stay razor-clean.
 */
function addSegmentedApron(
 g: THREE.Group,
 floor: FloorSupport | undefined,
 x0: number,
 x1: number,
 depth: number,
 yPos: number,
 zPos: number,
 mat: THREE.ShaderMaterial,
): void {
 const spans = floor ? floor.spans(x0 - 20, x1 + 20) : [{ x0: x0 - 20, x1: x1 + 20, leftPit: false, rightPit: false }];
 const geos: THREE.BufferGeometry[] = [];
 for (const sp of spans) {
  const s0 = sp.leftPit ? sp.x0 + 0.05 : sp.x0;
  const s1 = sp.rightPit ? sp.x1 - 0.05 : sp.x1;
  const w = s1 - s0;
  if (w <= 0.15) continue;
  const seg = new THREE.PlaneGeometry(w, depth, 1, 1);
  seg.rotateX(-Math.PI / 2);
  seg.translate((s0 + s1) * 0.5, yPos, zPos);
  // Encode per-segment [s0, s1, leftPit, rightPit] in a vertex attribute so one draw call handles all segments!
  const count = seg.attributes.position.count;
  const bounds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
   bounds[i * 4] = s0;
   bounds[i * 4 + 1] = s1;
   bounds[i * 4 + 2] = sp.leftPit ? 1.0 : 0.0;
   bounds[i * 4 + 3] = sp.rightPit ? 1.0 : 0.0;
  }
  seg.setAttribute('aSpan', new THREE.BufferAttribute(bounds, 4));
  geos.push(seg);
 }
 if (!geos.length) return;
 const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false)!;
 if (geos.length > 1) for (const geo of geos) geo.dispose();
 g.add(new THREE.Mesh(merged, mat));
}

const APRON_VS = `
 attribute vec4 aSpan;
 varying vec2 vUv;
 varying vec3 vW;
 varying vec4 vSpan;
 void main(){
  vUv = uv;
  vSpan = aSpan;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
 }`;

const APRON_EDGE_FADE_GLSL = `
 float pitFade = 1.0;
 if (vSpan.z > 0.5) pitFade *= smoothstep(0.0, 0.22, vW.x - vSpan.x);
 if (vSpan.w > 0.5) pitFade *= smoothstep(0.0, 0.22, vSpan.y - vW.x);
`;

/**
 * Build the Hybrid 2.5D Photorealistic Diorama Backdrop for World 1-1 Overworld.
 */
export function buildW1DioramaBackdrop(x0: number, x1: number, high: boolean, floor?: FloorSupport): THREE.Group {
 const g = new THREE.Group();
 const tex = getDioramaTex('w1_bg_panorama.jpg');
 const totalW = x1 - x0 + 140;
 const panH = 26.0;
 const yPos = high ? 4.8 : 7.05;
 const yBot = yPos - panH * 0.5;
 const panTileW = panH * (32 / 9);
 const fullH = panH + PANORAMA_EXTRA_BOT;
 const panGeo = new THREE.PlaneGeometry(totalW, fullH, 1, 1);
 const panMat = new THREE.ShaderMaterial({
  uniforms: {
   uMap: { value: tex ?? null },
   uPanTileW: { value: panTileW },
   uYBot: { value: yBot },
   uPanH: { value: panH },
   uToyTime: toyUniforms.uToyTime,
  },
  depthWrite: true,
  vertexShader: 'varying vec3 vW;void main(){vW=(modelMatrix*vec4(position,1.0)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
  fragmentShader: `
   uniform sampler2D uMap;
   uniform float uPanTileW,uYBot,uPanH,uToyTime;
   varying vec3 vW;
   ${INV_ACES_GLSL}
   void main(){
    float origV=(vW.y-uYBot)/uPanH;
    float sampleV=clamp(abs(origV),0.001,0.999);
    vec2 uv=vec2(vW.x/uPanTileW,sampleV);
    vec3 s=texture2D(uMap,uv).rgb;
    vec3 col=invACES(s);
    gl_FragColor=vec4(col,1.0);
   }`,
 });
 const pan = new THREE.Mesh(panGeo, panMat);
 pan.position.set((x0 + x1) * 0.5, yPos - PANORAMA_EXTRA_BOT * 0.5, -22.0);
 pan.renderOrder = 50; // Draw opaque distant panorama AFTER foreground tiles so Early-Z/TBDR HSR skips occluded background pixels!
 g.add(pan);

 if (!high) {
  const gsAlb = getDioramaTex('w1_grass_surface_albedo.jpg');
  const apronMat = new THREE.ShaderMaterial({
   uniforms: {
    uMap: { value: gsAlb ?? null },
   },
   transparent: true,
   depthWrite: false,
   vertexShader: APRON_VS,
   fragmentShader: `
    uniform sampler2D uMap;
    varying vec2 vUv;
    varying vec3 vW;
    varying vec4 vSpan;
    ${INV_ACES_GLSL}
    void main(){
     vec2 uv=vec2(vW.x/2.2,vUv.y*1.2);
     vec3 s=texture2D(uMap,uv).rgb;
     vec3 col=invACES(s)*vec3(0.76,0.84,0.72);
     ${APRON_EDGE_FADE_GLSL}
     float alpha=(1.0-smoothstep(0.05,0.82,vUv.y))*pitFade;
     gl_FragColor=vec4(col,alpha);
    }`,
  });
  addSegmentedApron(g, floor, x0, x1, 1.25, 1.985, -1.08, apronMat);

  // Cozy sunlit Pixar grass tufts nestled cleanly right along the back rim of Mario's lawn (never floating over pits!).
  const r = rand(101);
  for (let x = x0 + 8; x < x1 - 8; x += 5.2 + r() * 4.2) {
   const w = 0.48 + r() * 0.24;
   const h = 0.36 + r() * 0.18;
   const flip = r() > 0.5;
   const z = -0.52 - r() * 0.30;
   if (floor && !floor.hasGround(x, 0.55)) continue;
   const tuft = makeDioramaPropMesh('prop_w1_tuft.png', w, h, 0.032, 2.2, false, flip);
   tuft.position.set(x, 1.98, z);
   g.add(tuft);
  }
 }

 return g;
}

/**
 * Build the Hybrid 2.5D Photorealistic Diorama Backdrop for World 2-2 Underwater Coral Reef:
 *  - Seamless 32:9 Pixar reef panorama with rippling ocean surface & cathedral god-rays
 *  - Lush grounded 2-3-species miniature coral gardens embedded solidly ON TOP of the verdigris brick ledge
 *    (ZERO floating mid-air props over the sand or pits, ZERO dark rectangular shadow-quad halos, ZERO pasted 2D wall stickers!)
 *  - Rising glossy pearl swim bubbles!
 */
export function buildW2DioramaBackdrop(x0: number, x1: number, floor?: FloorSupport): THREE.Group {
 const g = new THREE.Group();
 const tex = getDioramaTex('w2_bg_panorama.jpg');
 const totalW = x1 - x0 + 140;
 const panH = 24.4;
 const yPos = 6.55;
 const yBot = yPos - panH * 0.5;
 const panTileW = panH * (32 / 9);
 const fullH = panH + PANORAMA_EXTRA_BOT;
 const panGeo = new THREE.PlaneGeometry(totalW, fullH, 1, 1);
 const panMat = new THREE.ShaderMaterial({
  uniforms: {
   uMap: { value: tex ?? null },
   uPanTileW: { value: panTileW },
   uYBot: { value: yBot },
   uPanH: { value: panH },
   uToyTime: toyUniforms.uToyTime,
  },
  depthWrite: true,
  vertexShader: 'varying vec3 vW;void main(){vW=(modelMatrix*vec4(position,1.0)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
  fragmentShader: `
   uniform sampler2D uMap;
   uniform float uPanTileW,uYBot,uPanH,uToyTime;
   varying vec3 vW;
   ${INV_ACES_GLSL}
   float caust(vec2 p,float t){
    vec2 a=p*1.9+vec2(t*0.5,-t*0.3);
    vec2 b=p*3.0+vec2(-t*0.4,t*0.45);
    float w1=abs(sin(a.x+sin(a.y+t*0.65))*cos(a.y+cos(a.x-t*0.55)));
    float w2=abs(sin(b.x-cos(b.y-t*0.48))*cos(b.y+sin(b.x+t*0.72)));
    return clamp(pow(1.0-clamp(w1,0.0,1.0),14.0)*0.65+pow(1.0-clamp(w2,0.0,1.0),14.0)*0.55,0.0,1.0);
   }
   void main(){
    float origV=(vW.y-uYBot)/uPanH;
    float baseV=clamp(abs(origV),0.001,0.999);
    float topMask=smoothstep(0.76,0.96,origV);
    float rip=sin((vW.x/uPanTileW)*28.0+uToyTime*2.1+sin(baseV*22.0)*1.2)*0.0022*topMask;
    vec2 uv=vec2(vW.x/uPanTileW+rip,clamp(baseV+rip*0.6,0.001,0.999));
    vec3 s=texture2D(uMap,uv).rgb;
    vec3 col=invACES(s);
    float floorMask=smoothstep(0.50,0.12,baseV);
    float cw=caust(vec2(vW.x*0.32+uToyTime*0.04,vW.y*0.34),uToyTime*0.46);
    col+=vec3(0.24,0.78,0.88)*cw*0.18*floorMask;
    float ray1=pow(0.5+0.5*sin((vW.x*0.38+vW.y*0.24)+uToyTime*0.55),3.2);
    float ray2=pow(0.5+0.5*sin((vW.x*0.62-vW.y*0.18)-uToyTime*0.35),4.0);
    float beamMask=smoothstep(0.32,0.90,origV);
    col+=vec3(0.18,0.54,0.64)*(ray1*0.22+ray2*0.12)*beamMask;
    gl_FragColor=vec4(col,1.0);
   }`,
 });
 const pan = new THREE.Mesh(panGeo, panMat);
 pan.position.set((x0 + x1) * 0.5, yPos - PANORAMA_EXTRA_BOT * 0.5, -20.0);
 pan.renderOrder = 50; // Draw opaque distant panorama AFTER foreground tiles so Early-Z/TBDR HSR skips occluded background pixels!
 g.add(pan);

 // Lush cohesive multi-species miniature coral gardens seated cleanly ON TOP of the 3D limestone ledge (Photo 2!)
 // Raised to y = 2.015 so the front stone rim never clips bases + tight dark-teal contact AO strictly inside the stone top!
 const r = rand(208);
 const specs: { file: string; w: number; h: number; sway: number; speed: number }[] = [
  { file: 'prop_w2_coral_pink.png', w: 1.45, h: 1.35, sway: 0.025, speed: 1.4 },
  { file: 'prop_w2_kelp.png', w: 1.18, h: 2.25, sway: 0.13, speed: 1.85 },
  { file: 'prop_w2_tubes_yellow.png', w: 1.30, h: 1.22, sway: 0.02, speed: 1.3 },
  { file: 'prop_w2_coral_teal.png', w: 1.32, h: 1.08, sway: 0.02, speed: 1.5 },
  { file: 'prop_w2_coral_brain.png', w: 1.50, h: 0.96, sway: 0.015, speed: 1.2 },
 ];
 for (let x = x0 + 6; x < x1 - 6; x += 4.6 + r() * 3.8) {
  const clusterSize = r() < 0.62 ? 3 : 2;
  const baseIdx = Math.floor(r() * specs.length);
  for (let k = 0; k < clusterSize; k++) {
   const sp = specs[(baseIdx + k) % specs.length];
   const sc = (k === 0 ? 0.88 : 0.68) + r() * 0.24;
   const dx = (k - (clusterSize - 1) * 0.5) * (0.72 + r() * 0.28);
   const z = -0.18 - k * 0.05 - r() * 0.04;
   const flip = r() > 0.5;
   if (floor && !floor.hasGround(x + dx, sp.w * sc * 0.45)) continue;
   const prop = makeDioramaPropMesh(sp.file, sp.w * sc, sp.h * sc, sp.sway, sp.speed, true, flip);
   prop.position.set(x + dx, 2.015, z);
   g.add(prop);
   // Tight grounded dark-teal contact AO strictly inside z in [-0.44, +0.44] (never overhangs onto sand!)
   const sh = makeContactShadow(sp.w * sc * 0.68, 0.34, 0.72, true);
   sh.position.set(x + dx + 0.04, 2.022, Math.max(-0.26, z));
   g.add(sh);
  }
 }

 // Rising crystal-clear GLASSY Fresnel bubbles (transparent center + glossy specular rim highlight, zero opaque white dots!)
 const n = Math.min(260, Math.round((x1 - x0) * 1.6));
 const bMat = new THREE.ShaderMaterial({
  uniforms: { uToyTime: toyUniforms.uToyTime },
  transparent: true,
  depthWrite: false,
  vertexShader: `
   uniform float uToyTime;
   varying vec3 vN;
   varying vec3 vV;
   void main(){
    vec3 p = position;
    vec4 wp0 = vec4(0.0, 0.0, 0.0, 1.0);
    #ifdef USE_INSTANCING
    float seed = instanceMatrix[3].x * 1.3 + instanceMatrix[3].z * 2.7;
    float rise = mod(uToyTime * (0.75 + 0.4 * fract(sin(seed) * 43758.5)) + seed, 13.0);
    p.y += rise / max(0.02, instanceMatrix[1].y);
    p.x += sin(uToyTime * 2.4 + seed) * 0.12 / max(0.02, instanceMatrix[0].x);
    wp0 = instanceMatrix * vec4(p, 1.0);
    #else
    wp0 = vec4(p, 1.0);
    #endif
    vN = normalize(normalMatrix * normal);
    vec4 mv = viewMatrix * modelMatrix * wp0;
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
   }`,
  fragmentShader: `
   varying vec3 vN;
   varying vec3 vV;
   void main(){
    vec3 n = normalize(vN);
    vec3 v = normalize(vV);
    float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
    float rim = pow(1.0 - ndv, 2.2);
    vec3 l = normalize(vec3(-0.45, 0.72, 0.68));
    float spec = pow(max(0.0, dot(n, normalize(l + v))), 32.0);
    float alpha = clamp(rim * 0.58 + spec * 0.92 + 0.06, 0.0, 0.88);
    vec3 col = mix(vec3(0.45, 0.88, 0.98), vec3(1.0, 1.0, 1.0), clamp(spec + rim * 0.4, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
   }`,
 });
 const b = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), bMat, n);
 const m = new THREE.Matrix4();
 for (let i = 0; i < n; i++) {
  const sc = 0.06 + r() * r() * 0.14;
  b.setMatrixAt(i, m.makeScale(sc, sc, sc).setPosition(x0 + r() * (x1 - x0), 1.2, -1.2 - r() * 7.5));
 }
 b.computeBoundingSphere();
 g.add(b);

 return g;
}

/** Helper: seamless 32:9 diorama panorama plane with invACES color fidelity, bottom-skirt pit coverage, & optional subtle shimmer. */
function makePanoramaPlane(
 texFile: string,
 x0: number,
 x1: number,
 panH: number,
 yPos: number,
 zPos: number,
 extraGlow?: { color: [number, number, number]; speed: number; bottomBias: boolean },
): THREE.Mesh {
 const tex = getDioramaTex(texFile);
 const totalW = x1 - x0 + 180;
 const panTileW = panH * (32 / 9);
 const yBot = yPos - panH * 0.5;
 const fullH = panH + PANORAMA_EXTRA_BOT;
 const panGeo = new THREE.PlaneGeometry(totalW, fullH, 1, 1);
 const glowGlsl = extraGlow
  ? `
    float pulse = 0.5 + 0.5 * sin(uToyTime * ${extraGlow.speed.toFixed(2)} + contX * 0.25);
    float mask = ${extraGlow.bottomBias ? 'smoothstep(0.42, 0.04, sampleV)' : 'smoothstep(0.45, 0.92, origV)'};
    col += vec3(${extraGlow.color[0].toFixed(3)}, ${extraGlow.color[1].toFixed(3)}, ${extraGlow.color[2].toFixed(3)}) * pulse * mask;
   `
  : '';
 const panMat = new THREE.ShaderMaterial({
  uniforms: {
   uMap: { value: tex ?? null },
   uPanTileW: { value: panTileW },
   uYBot: { value: yBot },
   uPanH: { value: panH },
   uToyTime: toyUniforms.uToyTime,
   uPanBlur: toyUniforms.uPanBlur,
   uLoopScrollTiles: toyUniforms.uLoopScrollTiles,
  },
  depthWrite: true,
  vertexShader: 'varying vec3 vW;void main(){vW=(modelMatrix*vec4(position,1.0)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
  fragmentShader: `
   uniform sampler2D uMap;
   uniform float uPanTileW,uYBot,uPanH,uToyTime,uPanBlur,uLoopScrollTiles;
   varying vec3 vW;
   ${INV_ACES_GLSL}
   void main(){
    float contX=vW.x+uLoopScrollTiles;
    float origV=(vW.y-uYBot)/uPanH;
    float sampleV=clamp(abs(origV),0.001,0.999);
    vec2 uv=vec2(contX/uPanTileW,sampleV);
    vec3 s=texture2D(uMap,uv,uPanBlur).rgb;
    vec3 col=invACES(s);
    ${glowGlsl}
    gl_FragColor=vec4(col,1.0);
   }`,
 });
 const pan = new THREE.Mesh(panGeo, panMat);
 pan.position.set((x0 + x1) * 0.5, yPos - PANORAMA_EXTRA_BOT * 0.5, zPos);
 pan.renderOrder = 50; // Draw opaque distant panorama AFTER foreground tiles so Early-Z/TBDR HSR skips occluded background pixels!
 return pan;
}

/** Helper: instanced drifting ambient particles (snowflakes, cave dust motes, or rising castle embers). */
function makeAmbientParticles(
 x0: number,
 x1: number,
 count: number,
 mode: 'snow' | 'ember' | 'mote',
 seed: number,
): THREE.InstancedMesh {
 void x0;
 void x1;
 const r = rand(seed);
 const col = mode === 'ember' ? [1.0, 0.52, 0.14] : mode === 'mote' ? [1.0, 0.90, 0.62] : [0.95, 0.98, 1.0];
 const speedY = mode === 'ember' ? 1.15 : mode === 'mote' ? 0.22 : -0.85;
 // Wrap particles cleanly in a 48-tile sliding window around continuous camera X (uCamX + uLoopScrollTiles)
 // so density is uniform and every ember/mote/snowflake stays 100% continuous across castle maze loop-backs!
 const wrapSpan = 48.0;
 const n = Math.min(count, Math.max(48, Math.round(wrapSpan * (mode === 'ember' ? 1.5 : 1.25))));
 const mat = new THREE.ShaderMaterial({
  uniforms: {
   uToyTime: toyUniforms.uToyTime,
   uCamX: toyUniforms.uCamX,
   uLoopScrollTiles: toyUniforms.uLoopScrollTiles,
  },
  transparent: true,
  depthWrite: false,
  blending: mode === 'snow' ? THREE.NormalBlending : THREE.AdditiveBlending,
  vertexShader: `
   uniform float uToyTime,uCamX,uLoopScrollTiles;
   varying float vAlpha;
   void main(){
    vec3 p = position;
    vec4 wp0 = vec4(p, 1.0);
    #ifdef USE_INSTANCING
    float seedX = instanceMatrix[3].x;
    float sd = seedX * 1.7 + instanceMatrix[3].z * 3.1;
    float cycle = mod(uToyTime * ${(Math.abs(speedY)).toFixed(2)} * (0.65 + 0.5 * fract(sin(sd) * 43758.5)) + sd * 3.7, 13.0);
    float dy = ${speedY >= 0 ? 'cycle' : '(13.0 - cycle)'};
    p.y += (dy - 6.5) / max(0.02, instanceMatrix[1].y);
    p.x += sin(uToyTime * 1.6 + sd) * 0.35 / max(0.02, instanceMatrix[0].x);
    wp0 = instanceMatrix * vec4(p, 1.0);
    float camCont = uCamX + uLoopScrollTiles;
    float wrapX = seedX + floor((camCont - seedX + ${(wrapSpan * 0.5).toFixed(1)}) / ${wrapSpan.toFixed(1)}) * ${wrapSpan.toFixed(1)};
    wp0.x += (wrapX - uLoopScrollTiles) - seedX;
    vAlpha = smoothstep(0.0, 1.8, dy) * smoothstep(13.0, 10.5, dy) * (0.55 + 0.45 * sin(uToyTime * 3.2 + sd * 5.0));
    #else
    vAlpha = 0.8;
    #endif
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * wp0;
   }`,
  fragmentShader: `
   varying float vAlpha;
   void main(){
    gl_FragColor = vec4(${col[0].toFixed(2)}, ${col[1].toFixed(2)}, ${col[2].toFixed(2)}, vAlpha * ${mode === 'ember' ? '0.92' : mode === 'mote' ? '0.52' : '0.78'});
   }`,
 });
 const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), mat, n);
 mesh.frustumCulled = false;
 const m = new THREE.Matrix4();
 for (let i = 0; i < n; i++) {
  const sc = mode === 'ember' ? 0.035 + r() * 0.055 : mode === 'mote' ? 0.028 + r() * 0.042 : 0.04 + r() * 0.055;
  mesh.setMatrixAt(i, m.makeScale(sc, sc, sc).setPosition(r() * wrapSpan, 7.5, -1.0 - r() * 9.5));
 }
 return mesh;
}

/** Underground Crystal Cavern Diorama (Photo 4): seamless cavern panorama, glowing amethyst/cyan crystals & sunbeam dust motes! */
export function buildUgDioramaBackdrop(x0: number, x1: number, root: THREE.Group, floor?: FloorSupport): THREE.Group {
 const g = new THREE.Group();
 g.add(makePanoramaPlane('ug_bg_panorama.jpg', x0, x1, 23.6, 7.1, -19.5));

 // Grounded glowing amethyst & cyan crystal clusters tucked cleanly behind Mario's cavern floor rim (never floating over pits!)
 const r = rand(402);
 const lights: { x: number; y: number; z: number; color: number; power: number }[] = [];
 for (let x = x0 + 6; x < x1 - 6; x += 6.2 + r() * 4.8) {
  const isCyan = r() > 0.48;
  const sc = 0.85 + r() * 0.55;
  const flip = r() > 0.5;
  const z = -0.82 - r() * 0.55;
  if (floor && !floor.hasGround(x, 0.72 * sc)) continue;
  const prop = makeDioramaPropMesh(
   isCyan ? 'prop_crystal_cyan.png' : 'prop_crystal_amethyst.png',
   1.35 * sc,
   1.35 * sc,
   0.0,
   1.0,
   false,
   flip,
  );
  prop.position.set(x, 1.98, z);
  g.add(prop);
  lights.push({ x, y: 3.4, z: -0.6, color: isCyan ? 0x52e0ff : 0xc068ff, power: 4.5 });
 }
 g.add(makeAmbientParticles(x0, x1, Math.min(180, Math.round((x1 - x0) * 1.1)), 'mote', 409));
 root.userData.lights = lights;
 return g;
}

/** Volcanic Gothic Castle Diorama (Photo 8): soaring cathedral arches, pulsing magma glow, flickering torch lights & rising embers! */
export function buildCastleDioramaBackdrop(x0: number, x1: number, root: THREE.Group): THREE.Group {
 const g = new THREE.Group();
 g.add(makePanoramaPlane('castle_bg_panorama.jpg', x0, x1, 24.0, 6.9, -20.0, { color: [0.22, 0.08, 0.02], speed: 2.2, bottomBias: true }));
 g.add(makeAmbientParticles(x0, x1, Math.min(220, Math.round((x1 - x0) * 1.4)), 'ember', 804));
 const lights: { x: number; y: number; z: number; color: number; power: number }[] = [];
 // Space castle torch lights at exact 8.0-tile intervals (64 / 8 = 8 exact periods) so native 64-tile maze loops keep torch positions identical!
 for (let x = Math.floor(x0 / 8) * 8; x < x1 - 4; x += 8.0) {
  lights.push({ x, y: 6.2, z: -1.4, color: 0xff9a40, power: 7.5 });
 }
 root.userData.lights = lights;
 return g;
}

/** Starry Winter Night Diorama (Photo 3): full-moon nebula sky, snow-capped eye-hills, snow apron & drifting snowflakes! */
export function buildNightDioramaBackdrop(x0: number, x1: number, high: boolean, floor?: FloorSupport): THREE.Group {
 const g = new THREE.Group();
 g.add(makePanoramaPlane('night_bg_panorama.jpg', x0, x1, 25.4, high ? 5.0 : 7.05, -22.0));
 if (!high) {
  const apronMat = new THREE.ShaderMaterial({
   transparent: true,
   depthWrite: false,
   vertexShader: APRON_VS,
   fragmentShader: `
    varying vec2 vUv;
    varying vec3 vW;
    varying vec4 vSpan;
    void main(){
     ${APRON_EDGE_FADE_GLSL}
     float a=(1.0-smoothstep(0.05,0.85,vUv.y))*0.85*pitFade;
     gl_FragColor=vec4(0.56,0.68,0.86,a);
    }`,
  });
  addSegmentedApron(g, floor, x0, x1, 1.4, 1.985, -1.12, apronMat);
 }
 g.add(makeAmbientParticles(x0, x1, Math.min(220, Math.round((x1 - x0) * 1.2)), 'snow', 301));
 return g;
}

/** Sunny Snow Day (Photo 5) & Frosty Alpine Twilight (Photo 6) Diorama: crisp alpine vistas & falling snow! */
export function buildSnowDioramaBackdrop(x0: number, x1: number, high: boolean, twilight: boolean, floor?: FloorSupport): THREE.Group {
 const g = new THREE.Group();
 g.add(
  makePanoramaPlane(
   twilight ? 'snow_twilight_bg_panorama.jpg' : 'snow_bg_panorama.jpg',
   x0,
   x1,
   25.6,
   high || twilight ? 4.85 : 7.05,
   -22.0,
  ),
 );
 if (!high && !twilight) {
  const apronMat = new THREE.ShaderMaterial({
   transparent: true,
   depthWrite: false,
   vertexShader: APRON_VS,
   fragmentShader: `
    varying vec2 vUv;
    varying vec3 vW;
    varying vec4 vSpan;
    void main(){
     ${APRON_EDGE_FADE_GLSL}
     float a=(1.0-smoothstep(0.05,0.85,vUv.y))*0.88*pitFade;
     gl_FragColor=vec4(0.84,0.92,0.99,a);
    }`,
  });
  addSegmentedApron(g, floor, x0, x1, 1.4, 1.985, -1.12, apronMat);
 }
 g.add(makeAmbientParticles(x0, x1, Math.min(240, Math.round((x1 - x0) * 1.35)), 'snow', twilight ? 603 : 501));
 return g;
}

/** Sunlit Tropical Ocean Horizon Diorama (Photo 7): cerulean clouds, distant lighthouse islands & sailboats behind live 3D ocean! */
export function buildOceanDioramaBackdrop(x0: number, x1: number): THREE.Group {
 const g = new THREE.Group();
 // Positioned cleanly behind the 3D animated sea so horizon aligns naturally at sea level!
 g.add(makePanoramaPlane('ocean_bg_panorama.jpg', x0 - 40, x1 + 40, 44.0, 10.6, -52.0));
 return g;
}

/** World 8 Golden-Crimson Sunset Valley Diorama (8-1, 8-2, 8-3): dramatic sunset clouds, silhouetted fortress towers & warm grass! */
export function buildDuskDioramaBackdrop(x0: number, x1: number, high: boolean, floor?: FloorSupport): THREE.Group {
 const g = new THREE.Group();
 g.add(makePanoramaPlane('dusk_bg_panorama.jpg', x0, x1, 26.0, high ? 5.0 : 7.05, -22.0));
 if (!high) {
  const gsAlb = getDioramaTex('w1_grass_surface_albedo.jpg');
  const apronMat = new THREE.ShaderMaterial({
   uniforms: { uMap: { value: gsAlb ?? null } },
   transparent: true,
   depthWrite: false,
   vertexShader: APRON_VS,
   fragmentShader: `
    uniform sampler2D uMap;
    varying vec2 vUv;
    varying vec3 vW;
    varying vec4 vSpan;
    ${INV_ACES_GLSL}
    void main(){
     vec2 uv=vec2(vW.x/2.2,vUv.y*1.2);
     vec3 col=invACES(texture2D(uMap,uv).rgb)*vec3(0.72,0.62,0.44);
     ${APRON_EDGE_FADE_GLSL}
     float alpha=(1.0-smoothstep(0.05,0.82,vUv.y))*pitFade;
     gl_FragColor=vec4(col,alpha);
    }`,
  });
  addSegmentedApron(g, floor, x0, x1, 1.25, 1.985, -1.08, apronMat);
 }
 return g;
}

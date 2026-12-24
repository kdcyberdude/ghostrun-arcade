// Photographic Toybox PBR v3 Material & Texture Library.
// Preloads our 13 photo-matched seamless PBR texture sets (Albedo + Normal + Roughness) plus
// multi-scale ocean wave normals and photorealistic lunar disc, then binds them cleanly onto
// all Blender-sculpted Toybox GLB materials with zero texture duplication.
import * as THREE from 'three';

const TEX_BASE = (import.meta.env?.BASE_URL ?? '/') + 'assets3d/toybox/tex/';

export type PbrSetName =
 | 'terracotta_clay'
 | 'grass_felt'
 | 'slate_mossy'
 | 'sea_stone'
 | 'castle_ashlar'
 | 'snow_cobble'
 | 'snow_sparkle'
 | 'cedar_plank'
 | 'tree_bark'
 | 'foliage_velvet'
 | 'cavern_rock'
 | 'reef_sand'
 | 'brushed_gold';

export interface PbrSet {
 albedo: THREE.Texture;
 normal: THREE.Texture;
 rough: THREE.Texture;
}

const ALL_SETS: PbrSetName[] = [
 'terracotta_clay',
 'grass_felt',
 'slate_mossy',
 'sea_stone',
 'castle_ashlar',
 'snow_cobble',
 'snow_sparkle',
 'cedar_plank',
 'tree_bark',
 'foliage_velvet',
 'cavern_rock',
 'reef_sand',
 'brushed_gold',
];

const loader = new THREE.TextureLoader();
const sets = new Map<PbrSetName, PbrSet>();
const repeatedSets = new Map<string, PbrSet>();
const extraTex = new Map<string, THREE.Texture>();
const repeatedExtraTex = new Map<string, THREE.Texture>();
let preloadPromise: Promise<void> | null = null;

function loadOne(file: string, srgb: boolean): Promise<THREE.Texture> {
 return new Promise(resolve => {
  const t = loader.load(
   TEX_BASE + file,
   tex => {
    tex.needsUpdate = true;
    resolve(tex);
   },
   undefined,
   () => resolve(t),
  );
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.userData.sharedTex = true;
 });
}

/** Preload all 41 photographic Toybox PBR maps before first frame so every render is 100% crisp. */
export function preloadToyboxTextures(): Promise<void> {
 if (preloadPromise) return preloadPromise;
 preloadPromise = (async () => {
  await Promise.all([
   ...ALL_SETS.map(async name => {
    const [albedo, normal, rough] = await Promise.all([
     loadOne(`${name}_albedo.jpg`, true),
     loadOne(`${name}_normal.jpg`, false),
     loadOne(`${name}_rough.jpg`, false),
    ]);
    sets.set(name, { albedo, normal, rough });
   }),
   loadOne('ocean_water_normal.jpg', false).then(t => extraTex.set('ocean_water_normal', t)),
   loadOne('moon_full.png', true).then(t => {
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    extraTex.set('moon_full', t);
   }),
  ]);
 })();
 return preloadPromise;
}

/** Get a cached photographic PBR texture set (optionally tiled with a cached UV repeat wrapper -> zero duplicate WebGL texture uploads across area changes!). */
export function getToyPbrSet(name: PbrSetName, rx = 1, ry = 1): PbrSet | undefined {
 const s = sets.get(name);
 if (!s) return undefined;
 if (rx === 1 && ry === 1) return s;
 const key = `${name}@${rx}x${ry}`;
 const cached = repeatedSets.get(key);
 if (cached) return cached;
 const cloneRep = (src: THREE.Texture) => {
  const c = src.clone();
  c.wrapS = c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(rx, ry);
  c.needsUpdate = true;
  c.userData.sharedTex = true;
  return c;
 };
 const rep: PbrSet = {
  albedo: cloneRep(s.albedo),
  normal: cloneRep(s.normal),
  rough: cloneRep(s.rough),
 };
 repeatedSets.set(key, rep);
 return rep;
}

export function getToyExtraTex(name: 'ocean_water_normal' | 'moon_full', rx = 1, ry = 1): THREE.Texture | undefined {
 const src = extraTex.get(name);
 if (!src) return undefined;
 if (rx === 1 && ry === 1) return src;
 const key = `${name}@${rx}x${ry}`;
 const cached = repeatedExtraTex.get(key);
 if (cached) return cached;
 const c = src.clone();
 c.wrapS = c.wrapT = THREE.RepeatWrapping;
 c.repeat.set(rx, ry);
 c.needsUpdate = true;
 c.userData.sharedTex = true;
 repeatedExtraTex.set(key, c);
 return c;
}

interface MatBinding {
 set: PbrSetName;
 normalScale: number;
 roughMul?: number;
 metalness?: number;
 envMapIntensity?: number;
}

const MATERIAL_BINDINGS: Record<string, MatBinding> = {
 M_TerracottaBrick: { set: 'terracotta_clay', normalScale: 0.85, roughMul: 1.0, envMapIntensity: 0.9 },
 M_GrassCap: { set: 'grass_felt', normalScale: 0.72, roughMul: 1.0, envMapIntensity: 0.85 },
 M_SlateBrick: { set: 'slate_mossy', normalScale: 0.95, roughMul: 1.0, envMapIntensity: 0.9 },
 M_SeaStone: { set: 'sea_stone', normalScale: 0.90, roughMul: 0.95, envMapIntensity: 1.05 },
 M_CastleStone: { set: 'castle_ashlar', normalScale: 1.05, roughMul: 1.0, envMapIntensity: 0.85 },
 M_SnowCobble: { set: 'snow_cobble', normalScale: 0.78, roughMul: 1.0, envMapIntensity: 0.95 },
 M_SnowCap: { set: 'snow_sparkle', normalScale: 0.55, roughMul: 0.92, envMapIntensity: 1.15 },
 M_PineSnow: { set: 'snow_sparkle', normalScale: 0.50, roughMul: 0.92, envMapIntensity: 1.15 },
 M_FenceSnow: { set: 'snow_sparkle', normalScale: 0.50, roughMul: 0.92, envMapIntensity: 1.1 },
 M_Question: { set: 'brushed_gold', normalScale: 0.45, roughMul: 1.0, metalness: 0.72, envMapIntensity: 1.65 },
 M_GoldCoin: { set: 'brushed_gold', normalScale: 0.40, roughMul: 0.9, metalness: 0.88, envMapIntensity: 1.75 },
 M_GoldAxe: { set: 'brushed_gold', normalScale: 0.55, roughMul: 0.95, metalness: 0.85, envMapIntensity: 1.7 },
 M_CedarWood: { set: 'cedar_plank', normalScale: 0.95, roughMul: 1.0, envMapIntensity: 0.85 },
 M_RailWood: { set: 'cedar_plank', normalScale: 0.95, roughMul: 1.0, envMapIntensity: 0.85 },
 M_FenceWood: { set: 'cedar_plank', normalScale: 0.90, roughMul: 1.0, envMapIntensity: 0.85 },
 M_Bark: { set: 'tree_bark', normalScale: 1.10, roughMul: 1.0, envMapIntensity: 0.75 },
 M_PineBark: { set: 'tree_bark', normalScale: 1.05, roughMul: 1.0, envMapIntensity: 0.75 },
 M_TrunkBark: { set: 'tree_bark', normalScale: 1.15, roughMul: 1.0, envMapIntensity: 0.75 },
 M_PalmTrunk: { set: 'tree_bark', normalScale: 0.95, roughMul: 1.0, envMapIntensity: 0.8 },
 M_Foliage: { set: 'foliage_velvet', normalScale: 0.65, roughMul: 1.0, envMapIntensity: 0.85 },
 M_Bush: { set: 'foliage_velvet', normalScale: 0.65, roughMul: 1.0, envMapIntensity: 0.85 },
 M_LeafPlat: { set: 'foliage_velvet', normalScale: 0.65, roughMul: 1.0, envMapIntensity: 0.85 },
 M_IslandGrass: { set: 'grass_felt', normalScale: 0.65, roughMul: 1.0, envMapIntensity: 0.85 },
 M_CaveRock: { set: 'cavern_rock', normalScale: 1.15, roughMul: 1.0, envMapIntensity: 0.8 },
 M_BasaltRock: { set: 'cavern_rock', normalScale: 1.20, roughMul: 1.0, envMapIntensity: 0.8 },
 M_ReefRock: { set: 'reef_sand', normalScale: 0.90, roughMul: 1.0, envMapIntensity: 0.9 },
 M_Cliff: { set: 'reef_sand', normalScale: 1.05, roughMul: 1.0, envMapIntensity: 0.85 },
 M_Sand: { set: 'reef_sand', normalScale: 0.55, roughMul: 1.0, envMapIntensity: 0.9 },
};

/** Bind photographic PBR Albedo + Normal + Roughness maps onto a Blender Toybox material by semantic slot name. */
export function bindToyboxPbrMaterial(mat: THREE.Material): void {
 const m = mat as THREE.MeshStandardMaterial;
 if (!m.isMeshStandardMaterial || m.userData.tbPbrBound) return;
 m.userData.tbPbrBound = true;
 const spec = MATERIAL_BINDINGS[m.name];
 if (spec) {
  const pbr = sets.get(spec.set);
  if (pbr) {
   m.map = pbr.albedo;
   m.normalMap = pbr.normal;
   m.normalScale = new THREE.Vector2(spec.normalScale, spec.normalScale);
   m.roughnessMap = pbr.rough;
   m.roughness = spec.roughMul ?? 1.0;
   if (spec.metalness !== undefined) m.metalness = spec.metalness;
   if (spec.envMapIntensity !== undefined) m.envMapIntensity = spec.envMapIntensity;
   // Albedo color lives in the photographic texture + vertexColors (BVH AO + per-brick tint), so keep base color white!
   if (m.name !== 'M_SnowCobble' && m.name !== 'M_Sand') {
    m.color.setHex(0xffffff);
   }
   m.needsUpdate = true;
  }
 } else if (m.name === 'M_Used') {
  // Warm bronze-clay spent block (tb_used.glb uses baked vertex AO without UVs, so keep UV maps null).
  m.color.setHex(0xd4965a);
  m.roughness = 0.62;
  m.metalness = 0.12;
  m.envMapIntensity = 0.85;
  m.emissive.setHex(0x3a220e);
  m.emissiveIntensity = 0.22;
  m.needsUpdate = true;
 } else if (m.name === 'M_PipeIce') {
  // Frosted translucent ice-blue glass/metal flanged pipe (Photo 6!)
  const snow = sets.get('snow_sparkle');
  if (snow) {
   m.normalMap = snow.normal;
   m.normalScale = new THREE.Vector2(0.32, 0.32);
  }
  m.color.setHex(0x88d4dc);
  m.roughness = 0.18;
  m.metalness = 0.22;
  m.envMapIntensity = 1.6;
  m.transparent = true;
  m.opacity = 0.88;
  m.needsUpdate = true;
 } else if (m.name === 'M_PipeMint') {
  m.roughness = 0.24;
  m.metalness = 0.08;
  m.envMapIntensity = 1.25;
 } else if (m.name === 'M_Pipe') {
  m.roughness = 0.20;
  m.metalness = 0.10;
  m.envMapIntensity = 1.35;
 }
}

// Procedural 3D Plasma Fireball for Mario's fired fireballs (replaces the flat flower-like GLB).
// Designed for rich, saturated Pixar/Nintendo contrast under ACESFilmic tone mapping against both bright
// sunlit Overworld meadows and dark Underground/Castle corridors, in both High and Low quality.
// Uses MeshBasicMaterial + onBeforeCompile so it composes cleanly through SpritePass.
import * as THREE from 'three';
import {toyUniforms} from './toy-uniforms.js';

export interface FireballRig {
 root: THREE.Group;
 core: THREE.Mesh;
 shell: THREE.Mesh;
 tailPivot: THREE.Group;
 tailOuter: THREE.Mesh;
 tailInner: THREE.Mesh;
 halo: THREE.Sprite;
}

let sharedCoreGeo: THREE.BufferGeometry | undefined;
let sharedShellGeo: THREE.BufferGeometry | undefined;
let sharedTailOuterGeo: THREE.BufferGeometry | undefined;
let sharedTailInnerGeo: THREE.BufferGeometry | undefined;
let sharedCoreMat: THREE.MeshBasicMaterial | undefined;
let sharedShellMat: THREE.MeshBasicMaterial | undefined;
let sharedTailOuterMat: THREE.MeshBasicMaterial | undefined;
let sharedTailInnerMat: THREE.MeshBasicMaterial | undefined;
let sharedHaloMat: THREE.SpriteMaterial | undefined;

function buildTailGeometry(maxRadius: number, length: number, frontOffset: number): THREE.BufferGeometry {
 // Smooth teardrop flame wake cradling the fireball orb and tapering into a sleek fiery comet tail along -X.
 const segR = 20, segL = 12;
 const geo = new THREE.CylinderGeometry(0.008, maxRadius, length, segR, segL, true);
 const pos = geo.attributes.position;
 for (let i = 0; i < pos.count; i++) {
  const y = pos.getY(i); // +length/2 (tip) .. -length/2 (base)
  const u = (y + length * 0.5) / length; // 0 at base -> 1 at tip
  // Rounded aerodynamic teardrop: bulges around orb at u=0.08..0.20, then tapers cleanly to a sharp flame point.
  const headBulge = Math.sin(Math.min(1, u * 4.5) * Math.PI * 0.5);
  const taper = Math.pow(Math.max(0, 1 - u), 0.92);
  const profile = taper * (0.68 + 0.36 * headBulge);
  const curR = Math.hypot(pos.getX(i), pos.getZ(i));
  const targetR = maxRadius * profile;
  const k = curR > 1e-5 ? targetR / curR : 0;
  pos.setX(i, pos.getX(i) * k);
  pos.setZ(i, pos.getZ(i) * k);
 }
 geo.rotateZ(Math.PI / 2);
 geo.translate(-length * 0.5 + frontOffset, 0, 0);
 geo.computeVertexNormals();
 return geo;
}

function getCoreMat(): THREE.MeshBasicMaterial {
 if (sharedCoreMat) return sharedCoreMat;
 const mat = new THREE.MeshBasicMaterial({color: 0xffffff});
 mat.onBeforeCompile = sh => {
  sh.uniforms.uToyTime = toyUniforms.uToyTime;
  sh.vertexShader = 'varying float vFbRim;\n' + sh.vertexShader.replace(
   '#include <project_vertex>',
   `#include <project_vertex>
   vFbRim = 1.0 - clamp(abs(dot(normalize(normalMatrix * normal), normalize(-mvPosition.xyz))), 0.0, 1.0);`
  );
  sh.fragmentShader = 'uniform float uToyTime;\nvarying float vFbRim;\n' + sh.fragmentShader.replace(
   '#include <color_fragment>',
   `#include <color_fragment>
   float pulse = 0.94 + 0.08 * sin(uToyTime * 30.0);
   // Incandescent golden-cream heart that stays rich and warm under ACES without washing out to flat white.
   vec3 hotCenter = vec3(2.85, 2.35, 0.92) * pulse;
   vec3 moltenGold = vec3(2.35, 0.95, 0.06);
   diffuseColor.rgb = mix(hotCenter, moltenGold, smoothstep(0.18, 0.95, vFbRim));`
  );
 };
 mat.customProgramCacheKey = () => 'mario-fireball-core-v2';
 sharedCoreMat = mat;
 return mat;
}

function getShellMat(): THREE.MeshBasicMaterial {
 if (sharedShellMat) return sharedShellMat;
 const mat = new THREE.MeshBasicMaterial({color: 0xffffff, transparent: true, depthWrite: false});
 mat.onBeforeCompile = sh => {
  sh.uniforms.uToyTime = toyUniforms.uToyTime;
  sh.vertexShader = 'uniform float uToyTime;\nvarying vec3 vFbLocal;\nvarying float vFbRim;\n' + sh.vertexShader
   .replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    float t = uToyTime * 16.0;
    // Smooth undulating plasma ripples (sleek, never faceted or chunky)
    float w1 = sin(position.x * 13.0 + t) * cos(position.y * 12.0 - t * 1.1);
    float w2 = sin(position.z * 15.0 + t * 1.3 + position.x * 7.0);
    float disp = 0.022 * w1 + 0.016 * w2;
    transformed += normal * disp;
    vFbLocal = position;`
   )
   .replace(
    '#include <project_vertex>',
    `#include <project_vertex>
    vFbRim = 1.0 - clamp(abs(dot(normalize(normalMatrix * normal), normalize(-mvPosition.xyz))), 0.0, 1.0);`
   );
  sh.fragmentShader = 'uniform float uToyTime;\nvarying vec3 vFbLocal;\nvarying float vFbRim;\n' + sh.fragmentShader.replace(
   '#include <color_fragment>',
   `#include <color_fragment>
   float t = uToyTime * 15.0;
   vec3 p = normalize(vFbLocal);
   // Dynamic 3D swirling solar-plasma bands
   float swirl = 0.5 + 0.5 * sin(p.x * 7.5 + p.y * 6.0 - t + sin(p.z * 6.5 + t * 0.75) * 1.5);
   float detail = 0.5 + 0.5 * cos(p.y * 12.0 - p.z * 10.0 + t * 1.35);
   float flame = clamp(swirl * 0.62 + detail * 0.38, 0.0, 1.0);
   // Rich crimson-red outer flame -> intense fiery tangerine -> bright molten gold inner core
   float heat = clamp(1.0 - vFbRim * 1.04 + (flame - 0.45) * 0.40, 0.0, 1.0);
   vec3 colCrimson = vec3(0.95, 0.035, 0.002);
   vec3 colFlame = vec3(1.85, 0.24, 0.008);
   vec3 colAmber = vec3(2.40, 1.05, 0.06);
   vec3 colGold = vec3(2.85, 2.15, 0.62);
   vec3 c = mix(colCrimson, colFlame, smoothstep(0.08, 0.42, heat));
   c = mix(c, colAmber, smoothstep(0.42, 0.76, heat));
   c = mix(c, colGold, smoothstep(0.76, 0.98, heat));
   float edgeFade = 1.0 - smoothstep(0.62, 1.0, vFbRim - (flame - 0.5) * 0.26);
   diffuseColor = vec4(c, clamp(edgeFade * 0.98, 0.0, 1.0));`
  );
 };
 mat.customProgramCacheKey = () => 'mario-fireball-shell-v2';
 sharedShellMat = mat;
 return mat;
}

function getTailMat(inner: boolean): THREE.MeshBasicMaterial {
 const cached = inner ? sharedTailInnerMat : sharedTailOuterMat;
 if (cached) return cached;
 // NormalBlending preserves deep fiery red-orange saturation even over bright sunlit green meadows!
 const mat = new THREE.MeshBasicMaterial({
  color: 0xffffff,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
 });
 const len = inner ? 0.58 : 0.78;
 const front = inner ? 0.06 : 0.10;
 mat.onBeforeCompile = sh => {
  sh.uniforms.uToyTime = toyUniforms.uToyTime;
  sh.vertexShader = 'uniform float uToyTime;\nvarying vec2 vTailUv;\nvarying float vTailView;\n' + sh.vertexShader
   .replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    float u = clamp((-position.x + ${front.toFixed(3)}) / ${len.toFixed(3)}, 0.0, 1.0);
    float t = uToyTime * 24.0;
    float flutter = u * u * ${inner ? '0.045' : '0.072'};
    transformed.y += sin(u * 10.0 - t) * flutter;
    transformed.z += cos(u * 12.0 - t * 1.15) * flutter * 0.85;
    vTailUv = vec2(u, atan(position.z, position.y));`
   )
   .replace(
    '#include <project_vertex>',
    `#include <project_vertex>
    vTailView = clamp(abs(dot(normalize(normalMatrix * normal), normalize(-mvPosition.xyz))), 0.0, 1.0);`
   );
  sh.fragmentShader = 'uniform float uToyTime;\nvarying vec2 vTailUv;\nvarying float vTailView;\n' + sh.fragmentShader.replace(
   '#include <color_fragment>',
   inner
    ? `#include <color_fragment>
    float u = vTailUv.x;
    float ang = vTailUv.y;
    float t = uToyTime * 21.0;
    float streak = 0.5 + 0.5 * sin(ang * 3.0 + u * 7.0 - t);
    float headIn = smoothstep(0.0, 0.12, u);
    float tailOut = pow(max(0.0, 1.0 - u), 1.45);
    float wisp = smoothstep(0.18 + u * 0.42, 0.85, streak + (1.0 - u) * 0.55);
    float softEdge = pow(vTailView, 0.72);
    vec3 col = mix(vec3(2.75, 1.95, 0.42), vec3(2.15, 0.62, 0.03), smoothstep(0.05, 0.75, u));
    diffuseColor = vec4(col, headIn * tailOut * wisp * softEdge * 0.92);`
    : `#include <color_fragment>
    float u = vTailUv.x;
    float ang = vTailUv.y;
    float t = uToyTime * 19.0;
    float s1 = 0.5 + 0.5 * sin(ang * 4.0 + u * 6.5 - t);
    float s2 = 0.5 + 0.5 * cos(ang * 7.0 - u * 9.5 + t * 1.35);
    float wispN = clamp(s1 * 0.62 + s2 * 0.38, 0.0, 1.0);
    float headIn = smoothstep(0.0, 0.12, u);
    float tailOut = pow(max(0.0, 1.0 - u), 1.05);
    float tongue = smoothstep(0.10 + u * 0.46, 0.84, wispN + (1.0 - u) * 0.58);
    float softEdge = pow(vTailView, 0.48);
    vec3 col = mix(vec3(1.95, 0.36, 0.015), vec3(1.18, 0.065, 0.004), smoothstep(0.06, 0.58, u));
    col = mix(col, vec3(0.62, 0.015, 0.002), smoothstep(0.56, 0.96, u));
    diffuseColor = vec4(col, headIn * tailOut * tongue * softEdge * 0.96);`
  );
 };
 mat.customProgramCacheKey = () => inner ? 'mario-fireball-tail-inner-v2' : 'mario-fireball-tail-outer-v2';
 if (inner) sharedTailInnerMat = mat;
 else sharedTailOuterMat = mat;
 return mat;
}

function getHaloMat(): THREE.SpriteMaterial {
 if (sharedHaloMat) return sharedHaloMat;
 const size = 64;
 const data = new Uint8Array(size * size * 4);
 for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
   const d = Math.hypot(x + 0.5 - size * 0.5, y + 0.5 - size * 0.5) / (size * 0.5);
   const a = d >= 1 ? 0 : Math.pow(1 - d, 2.3) * 0.78;
   const i = (y * size + x) * 4;
   data[i] = 255;
   data[i + 1] = Math.round(255 * Math.max(0.14, 0.78 - d * 0.65));
   data[i + 2] = Math.round(255 * Math.max(0.02, 0.18 - d * 0.2));
   data[i + 3] = Math.round(a * 255);
  }
 }
 const map = new THREE.DataTexture(data, size, size);
 map.needsUpdate = true;
 sharedHaloMat = new THREE.SpriteMaterial({
  map,
  color: 0xff5a10,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
  opacity: 0.36,
 });
 return sharedHaloMat;
}

export function createFireballRig(): FireballRig {
 if (!sharedCoreGeo) sharedCoreGeo = new THREE.SphereGeometry(0.145, 20, 14);
 if (!sharedShellGeo) sharedShellGeo = new THREE.SphereGeometry(0.255, 24, 18);
 if (!sharedTailOuterGeo) sharedTailOuterGeo = buildTailGeometry(0.245, 0.78, 0.10);
 if (!sharedTailInnerGeo) sharedTailInnerGeo = buildTailGeometry(0.155, 0.58, 0.06);

 const root = new THREE.Group();
 root.name = 'mario_fireball_3d';

 const core = new THREE.Mesh(sharedCoreGeo, getCoreMat());
 core.renderOrder = 3;
 const shell = new THREE.Mesh(sharedShellGeo, getShellMat());
 shell.renderOrder = 4;

 const tailPivot = new THREE.Group();
 const tailOuter = new THREE.Mesh(sharedTailOuterGeo, getTailMat(false));
 tailOuter.renderOrder = 1;
 const tailInner = new THREE.Mesh(sharedTailInnerGeo, getTailMat(true));
 tailInner.renderOrder = 2;
 tailPivot.add(tailOuter, tailInner);

 const halo = new THREE.Sprite(getHaloMat());
 halo.scale.set(1.02, 1.02, 1);
 halo.renderOrder = 0;

 root.add(halo, tailPivot, core, shell);
 return {root, core, shell, tailPivot, tailOuter, tailInner, halo};
}

/** Position and animate a 3D plasma fireball from live simulation coordinates & velocity. */
export function updateFireballRig(
 rig: FireballRig,
 worldX: number,
 worldY: number,
 vxPx: number,
 vyPx: number,
 age: number,
 frame: number,
): void {
 rig.root.position.set(worldX, worldY, 0);
 // Rapid 3D spin along travel direction so the plasma shell churns kinetically.
 const dir = vxPx >= 0 ? 1 : -1;
 const t = frame * 0.34 + age * 0.15;
 rig.shell.rotation.set(t * 0.42, t * 0.55 * dir, -t * dir);
 rig.core.rotation.set(-t * 0.3, t * 0.5, 0);

 // Align the trailing comet flame wake opposite to live velocity (clamping upward pitch near floor so tail skims grass cleanly).
 const wvx = Math.abs(vxPx) > 0.05 ? vxPx : dir * 4;
 const rawWvy = -vyPx;
 const wvy = worldY < 2.38 && rawWvy > 0.4 ? rawWvy * 0.45 : rawWvy;
 const speed = Math.hypot(wvx, wvy);
 rig.tailPivot.rotation.set(0, 0, Math.atan2(wvy, wvx));
 const stretch = Math.min(1.18, Math.max(0.75, speed / 4.2));
 rig.tailOuter.scale.set(stretch, 1, 1);
 rig.tailInner.scale.set(stretch, 1, 1);

 // Subtle energetic breathing on the radiant halo.
 const breathe = 0.94 + 0.09 * Math.sin(frame * 0.55 + age);
 rig.halo.scale.set(1.02 * breathe, 1.02 * breathe, 1);
}

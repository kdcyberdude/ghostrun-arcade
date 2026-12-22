// Shared render-only shader uniforms updated once per frame from the simulation frame (deterministic, never mutates simulation).
import * as THREE from 'three';

export const toyUniforms = {
  /** Animation clock in seconds (simulation frame / 60). */
  uToyTime: { value: 0 },
  /** 1.0 in underwater areas so world-space animated caustics shimmer across blocks, pipes, coral, and actors. */
  uWaterMode: { value: 0 },
  /** Biome-tinted Fresnel rim-light color for Mario, enemies, and power-ups. */
  uRimColor: { value: new THREE.Color(0xfff5d6) },
  /** Rim-light intensity per biome. */
  uRimStrength: { value: 0.42 },
  /** Hardware mipmap LOD bias for subtle miniature background softness on panorama planes (replaces full-screen depth bokeh when dofBlur <= 0.25). */
  uPanBlur: { value: 0.55 },
};

/** Resolve the rich Toybox visual theme key for any level/area (adds World 8 dusk & 6-3 snow twilight). */
export function resolveVisualTheme(
  levelId: string,
  areaId: string,
  areaTheme: string,
  nightLook: boolean,
  snowLook: boolean,
): string {
  if (areaId.includes('sky') && !nightLook) return 'sky';
  if (areaTheme === 'water') return 'water';
  if (areaTheme === 'underground') return 'underground';
  if (areaTheme === 'castle') return 'castle';
  if (levelId === '6-3' && areaId === 'main') return 'snowTwilight';
  if (nightLook) return 'night';
  if (snowLook || areaTheme === 'snow') return 'snow';
  if ((levelId === '8-1' || levelId === '8-2' || levelId === '8-3') && areaId === 'main') return 'dusk';
  return 'ground';
}

/** True for coastal ocean-bridge levels (2-3, 7-3). */
export const isOceanBridgeLevel = (levelId: string, areaId: string) =>
  (levelId === '2-3' || levelId === '7-3') && areaId === 'main';

/** True for high-altitude treetop / mushroom / sky-bridge levels where the valley floor drops far below. */
export const isHighAltitudeLevel = (levelId: string, areaId: string) =>
  ['1-3', '3-3', '4-3', '5-3', '6-3'].includes(levelId) && areaId === 'main';

// Asset kit: optimised GLBs from assets3d/models (listed in index.json so a missing model is never a 404), with procedural fallbacks for anything not yet authored.
import * as THREE from 'three';
import {GLTFLoader,type GLTF} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {clone as cloneSkinned} from 'three/examples/jsm/utils/SkeletonUtils.js';
import {isRuntimeModel} from './asset-policy.js';
import {loadJson} from './loading.js';
import {toyUniforms} from './toy-uniforms.js';
import {bindToyboxPbrMaterial,preloadToyboxTextures} from './toy-materials.js';
import {preloadDioramaPoc} from './diorama-poc.js';
const BASE=import.meta.env.BASE_URL+'assets3d/models/';
const TOYBOX_BASE=import.meta.env.BASE_URL+'assets3d/toybox/';
export const TOYBOX_MODELS=[
 'tb_brick','tb_ground','tb_ground_top','tb_ground_top_snow','tb_ground_snow',
 'tb_ground_top_snow_night','tb_ground_snow_night',
 'tb_ground_ug','tb_brick_ug','tb_ground_water','tb_ground_castle','tb_brick_castle',
 'tb_hard','tb_hard_ug','tb_hard_castle','tb_hard_snow',
 'tb_question','tb_used',
 'tb_pipe_top','tb_pipe_body','tb_pipe_top_snow_night','tb_pipe_top_snow','tb_pipe_body_snow','tb_pipe_top_ice','tb_pipe_body_ice',
 'tb_coin','tb_axe',
 'tb_bridge','tb_rail','tb_bridge_pier','tb_crate','tb_pulley','tb_bowser_bridge',
 'tb_fence','tb_fence_snow','tb_fence_white',
 'tb_mush_l','tb_mush_m','tb_mush_r','tb_mush_stem',
 'tb_tree_plat_l','tb_tree_plat_m','tb_tree_plat_r',
 'tb_tree_plat_l_snow','tb_tree_plat_m_snow','tb_tree_plat_r_snow','tb_trunk',
 'tb_cloud','tb_tree_round','tb_tree_pine_snow','tb_bush','tb_bush_snow',
 'tb_coral_branch','tb_coral_tile','tb_coral_tubes','tb_coral_brain','tb_kelp_cluster','tb_reef_rock',
 'tb_castle_arch','tb_basalt_rock','tb_cave_arch','tb_crystal_cluster','tb_island','tb_sailboat','tb_torch',
] as const;
/** Inject biome-tinted Fresnel rim-lighting + underwater caustics onto actor materials (chains cleanly with SpritePass). */
function enhanceActorMaterial(mat:THREE.Material){
 const m=mat as THREE.MeshStandardMaterial;
 if(!m.isMeshStandardMaterial||m.userData.toyRim)return;
 m.userData.toyRim=true;
 const prev=m.onBeforeCompile;
 m.onBeforeCompile=(sh,renderer)=>{
  prev?.(sh,renderer);
  sh.uniforms.uToyTime=toyUniforms.uToyTime;
  sh.uniforms.uWaterMode=toyUniforms.uWaterMode;
  sh.uniforms.uRimColor=toyUniforms.uRimColor;
  sh.uniforms.uRimStrength=toyUniforms.uRimStrength;
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nvarying vec3 vToyWorldPos;')
   .replace('#include <worldpos_vertex>','#include <worldpos_vertex>\nvToyWorldPos=(modelMatrix*vec4(transformed,1.0)).xyz;');
  sh.fragmentShader=sh.fragmentShader
   .replace('#include <common>',`#include <common>
   uniform float uToyTime,uWaterMode,uRimStrength;
   uniform vec3 uRimColor;
   varying vec3 vToyWorldPos;`)
   .replace('#include <dithering_fragment>',`
   {
    vec3 nV=normalize(normal+vec3(0.0,0.0,1e-5));
    vec3 vDir=normalize(vViewPosition+vec3(0.0,0.0,1e-5));
    float rim=pow(max(1e-4,1.0-clamp(abs(dot(nV,vDir)),0.0,1.0)),2.6);
    gl_FragColor.rgb+=uRimColor*rim*uRimStrength*0.58;
    if(uWaterMode>0.5){
     float cw=0.5+0.5*sin(vToyWorldPos.x*4.2+uToyTime*2.6+sin(vToyWorldPos.y*3.1-uToyTime*1.8));
     gl_FragColor.rgb+=vec3(0.14,0.48,0.62)*pow(max(1e-4,cw),4.0)*0.32;
    }
   }
   #include <dithering_fragment>`);
 };
 const prevKey=m.customProgramCacheKey?.bind(m);
 m.customProgramCacheKey=()=>(prevKey?prevKey()+'|':'')+'toy-actor-rim-v1';
}
/** One drawable piece of a static template: geometry + material + transform relative to the template root (so tiles can be instanced). */
export interface Part{geometry:THREE.BufferGeometry;material:THREE.Material;matrix:THREE.Matrix4}
export class Kit{
 private gltf=new Map<string,GLTF>();private available=new Set<string>();readonly missing=new Set<string>();
 private loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
 /** Load published runtime models; tree scans are replaced by the existing impostors. */
 async load(names:string[]){
  let index:{models?:string[]}={};
  try{index=await loadJson(BASE+'index.json');}catch(e){console.warn('3d kit: unavailable, using procedural models',e);}
  for(const name of index.models??[])if(isRuntimeModel(name))this.available.add(name);
  await Promise.all([preloadToyboxTextures(),preloadDioramaPoc()]);
  await Promise.all([
   ...[...this.available].map(async n=>{try{this.gltf.set(n,await this.loader.loadAsync(`${BASE}${n}.glb`));}catch(e){console.warn('3d kit: failed to load',n,e);}}),
   ...TOYBOX_MODELS.map(async n=>{try{
    const g=await this.loader.loadAsync(`${TOYBOX_BASE}${n}.glb`);
    g.scene.traverse(o=>{
     const m=o as THREE.Mesh;
     if(m.isMesh){
      const mats=Array.isArray(m.material)?m.material:[m.material];
      mats.forEach(bindToyboxPbrMaterial);
     }
    });
    this.gltf.set(n,g);
   }catch(e){console.warn('3d toybox: failed to load',n,e);}}),
  ]);
  for(const n of names)if(!this.gltf.has(n))this.missing.add(n);
 }
 has(name:string){return this.gltf.has(name);}
 /** Static meshes of a template, flattened with their root-relative transforms (for InstancedMesh pools). */
 parts(name:string):Part[]|undefined{
  const g=this.gltf.get(name);if(!g)return undefined;const out:Part[]=[];g.scene.updateMatrixWorld(true);
  const inv=new THREE.Matrix4().copy(g.scene.matrixWorld).invert();
  g.scene.traverse(o=>{const m=o as THREE.Mesh;if(m.isMesh)out.push({geometry:m.geometry,material:m.material as THREE.Material,matrix:new THREE.Matrix4().multiplyMatrices(inv,m.matrixWorld)});});
  return out;
 }
 /** A fresh skinned/animated copy (own skeleton, shared geometry, cloned materials so variants can recolour). */
 instance(name:string):{root:THREE.Object3D;clips:Map<string,THREE.AnimationClip>}|undefined{
  const g=this.gltf.get(name);if(!g)return undefined;const root=cloneSkinned(g.scene);
  const twoSided=name==='piranha';
  root.traverse(o=>{const m=o as THREE.Mesh;if(m.isMesh){m.material=Array.isArray(m.material)?m.material.map(x=>{const c=x.clone();if(twoSided)c.side=THREE.DoubleSide;enhanceActorMaterial(c);return c;}):(()=>{const c=(m.material as THREE.Material).clone();if(twoSided)c.side=THREE.DoubleSide;enhanceActorMaterial(c);return c;})();m.castShadow=true;m.receiveShadow=true;}});
  return {root,clips:new Map(g.animations.map(c=>[c.name,c]))};
 }
}

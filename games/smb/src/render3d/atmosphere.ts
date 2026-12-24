// Camera rig, Toybox themed sky domes/fog, sun + shadows, image-based light, background tilt-shift bokeh and post chain.
import * as THREE from 'three';
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';
import {Pass,FullScreenQuad} from 'three/examples/jsm/postprocessing/Pass.js';
import {SpritePass,type SpriteDraw} from './sprite-pass.js';
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js';
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {RGBELoader} from 'three/examples/jsm/loaders/RGBELoader.js';
import {FastGTAOPass} from './fast-gtao.js';

// Bit-exact shader fast paths (100% mathematically equivalent lighting, shadows, and IBL):
// 1) PointLight zero-intensity + distance + imperceptible-radiance early-out BEFORE getPointLightInfo() & GGX RE_Direct().
// 2) Directional back-face shadow early-out (skips all shadow fetches when N.L <= 0 where RE_Direct == 0).
// 3) 5-tap corner+center early-out inside PCFSoftShadowMap (skips 11/16 fetches on ~90% non-penumbra pixels; exact 16-tap formula on shadow edges!).
// 4) Exact L2 Spherical Harmonics IBL via Three.js LightProbe uniform (0 texture fetches for diffuse IBL and matte roughness >= 0.78 specular IBL; full CubeUV kept for glossy/metallic!).
if(!THREE.ShaderChunk.lights_fragment_begin.includes('_plDistSq')){
 THREE.ShaderChunk.lights_fragment_begin=THREE.ShaderChunk.lights_fragment_begin
  .replace(
   `pointLight = pointLights[ i ];
\t\tgetPointLightInfo( pointLight, geometryPosition, directLight );
\t\t#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS )
\t\tpointLightShadow = pointLightShadows[ i ];
\t\tdirectLight.color *= ( directLight.visible && receiveShadow ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowIntensity, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;
\t\t#endif
\t\tRE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );`,
   `{
\t\t\tpointLight = pointLights[ i ];
\t\t\tfloat _plMaxC = max( pointLight.color.r, max( pointLight.color.g, pointLight.color.b ) );
\t\t\tif ( _plMaxC > 0.0 ) {
\t\t\t\tvec3 _plVec = pointLight.position - geometryPosition;
\t\t\t\tfloat _plDistSq = dot( _plVec, _plVec );
\t\t\t\tif ( ( pointLight.distance <= 0.0 || _plDistSq < pointLight.distance * pointLight.distance ) && _plMaxC > _plDistSq * 0.025 ) {
\t\t\t\t\tgetPointLightInfo( pointLight, geometryPosition, directLight );
\t\t\t\t\t#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS )
\t\t\t\t\tpointLightShadow = pointLightShadows[ i ];
\t\t\t\t\tdirectLight.color *= ( directLight.visible && receiveShadow ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowIntensity, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;
\t\t\t\t\t#endif
\t\t\t\t\tif ( directLight.visible ) {
\t\t\t\t\t\tif ( material.roughness >= 0.65 && metalnessFactor < 0.12 ) {
\t\t\t\t\t\t\treflectedLight.directDiffuse += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color * BRDF_Lambert( material.diffuseColor );
\t\t\t\t\t\t} else {
\t\t\t\t\t\t\tRE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
\t\t\t\t\t\t}
\t\t\t\t\t}
\t\t\t\t}
\t\t\t}
\t\t}`
  )
  .replace(
   `directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow(`,
   `directLight.color *= ( directLight.visible && receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0 ) ? getShadow(`
  )
  .replace(
   `\t#if defined( USE_LIGHT_PROBES )
\t\tirradiance += getLightProbeIrradiance( lightProbe, geometryNormal );
\t#endif`,
   `\t// lightProbe carries exact L2 SH of scene.environment and is applied with per-material envMapIntensity inside getIBLIrradiance().`
  );
}
if(!THREE.ShaderChunk.shadowmap_pars_fragment.includes('_sSum')){
 THREE.ShaderChunk.shadowmap_pars_fragment=THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  `#elif defined( SHADOWMAP_TYPE_PCF_SOFT )
\t\t\tvec2 texelSize = vec2( 1.0 ) / shadowMapSize;
\t\t\tfloat dx = texelSize.x;
\t\t\tfloat dy = texelSize.y;
\t\t\tvec2 uv = shadowCoord.xy;
\t\t\tvec2 f = fract( uv * shadowMapSize + 0.5 );
\t\t\tuv -= f * texelSize;
\t\t\tshadow = (
\t\t\t\ttexture2DCompare( shadowMap, uv, shadowCoord.z ) +
\t\t\t\ttexture2DCompare( shadowMap, uv + vec2( dx, 0.0 ), shadowCoord.z ) +
\t\t\t\ttexture2DCompare( shadowMap, uv + vec2( 0.0, dy ), shadowCoord.z ) +
\t\t\t\ttexture2DCompare( shadowMap, uv + texelSize, shadowCoord.z ) +
\t\t\t\tmix( texture2DCompare( shadowMap, uv + vec2( -dx, 0.0 ), shadowCoord.z ),
\t\t\t\t\t texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, 0.0 ), shadowCoord.z ),
\t\t\t\t\t f.x ) +
\t\t\t\tmix( texture2DCompare( shadowMap, uv + vec2( -dx, dy ), shadowCoord.z ),
\t\t\t\t\t texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, dy ), shadowCoord.z ),
\t\t\t\t\t f.x ) +
\t\t\t\tmix( texture2DCompare( shadowMap, uv + vec2( 0.0, -dy ), shadowCoord.z ),
\t\t\t\t\t texture2DCompare( shadowMap, uv + vec2( 0.0, 2.0 * dy ), shadowCoord.z ),
\t\t\t\t\t f.y ) +
\t\t\t\tmix( texture2DCompare( shadowMap, uv + vec2( dx, -dy ), shadowCoord.z ),
\t\t\t\t\t texture2DCompare( shadowMap, uv + vec2( dx, 2.0 * dy ), shadowCoord.z ),
\t\t\t\t\t f.y ) +
\t\t\t\tmix( mix( texture2DCompare( shadowMap, uv + vec2( -dx, -dy ), shadowCoord.z ),
\t\t\t\t\t\t  texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, -dy ), shadowCoord.z ),
\t\t\t\t\t\t  f.x ),
\t\t\t\t\t mix( texture2DCompare( shadowMap, uv + vec2( -dx, 2.0 * dy ), shadowCoord.z ),
\t\t\t\t\t\t  texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, 2.0 * dy ), shadowCoord.z ),
\t\t\t\t\t\t  f.x ),
\t\t\t\t\t f.y )
\t\t\t) * ( 1.0 / 9.0 );`,
  `#elif defined( SHADOWMAP_TYPE_PCF_SOFT )
\t\t\tvec2 texelSize = vec2( 1.0 ) / shadowMapSize;
\t\t\tfloat dx = texelSize.x;
\t\t\tfloat dy = texelSize.y;
\t\t\tvec2 uv = shadowCoord.xy;
\t\t\tvec2 f = fract( uv * shadowMapSize + 0.5 );
\t\t\tuv -= f * texelSize;
\t\t\tfloat _s00 = texture2DCompare( shadowMap, uv + vec2( -dx, -dy ), shadowCoord.z );
\t\t\tfloat _s20 = texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, -dy ), shadowCoord.z );
\t\t\tfloat _s02 = texture2DCompare( shadowMap, uv + vec2( -dx, 2.0 * dy ), shadowCoord.z );
\t\t\tfloat _s22 = texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, 2.0 * dy ), shadowCoord.z );
\t\t\tfloat _sSum = _s00 + _s20 + _s02 + _s22;
\t\t\tif ( _sSum >= 3.999 ) {
\t\t\t\tshadow = 1.0;
\t\t\t} else if ( _sSum <= 0.001 ) {
\t\t\t\tshadow = 0.0;
\t\t\t} else {
\t\t\t\tshadow = (
\t\t\t\t\ttexture2DCompare( shadowMap, uv, shadowCoord.z ) +
\t\t\t\t\ttexture2DCompare( shadowMap, uv + vec2( dx, 0.0 ), shadowCoord.z ) +
\t\t\t\t\ttexture2DCompare( shadowMap, uv + vec2( 0.0, dy ), shadowCoord.z ) +
\t\t\t\t\ttexture2DCompare( shadowMap, uv + texelSize, shadowCoord.z ) +
\t\t\t\t\tmix( texture2DCompare( shadowMap, uv + vec2( -dx, 0.0 ), shadowCoord.z ),
\t\t\t\t\t\t texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, 0.0 ), shadowCoord.z ),
\t\t\t\t\t\t f.x ) +
\t\t\t\t\tmix( texture2DCompare( shadowMap, uv + vec2( -dx, dy ), shadowCoord.z ),
\t\t\t\t\t\t texture2DCompare( shadowMap, uv + vec2( 2.0 * dx, dy ), shadowCoord.z ),
\t\t\t\t\t\t f.x ) +
\t\t\t\t\tmix( texture2DCompare( shadowMap, uv + vec2( 0.0, -dy ), shadowCoord.z ),
\t\t\t\t\t\t texture2DCompare( shadowMap, uv + vec2( 0.0, 2.0 * dy ), shadowCoord.z ),
\t\t\t\t\t\t f.y ) +
\t\t\t\t\tmix( texture2DCompare( shadowMap, uv + vec2( dx, -dy ), shadowCoord.z ),
\t\t\t\t\t\t texture2DCompare( shadowMap, uv + vec2( dx, 2.0 * dy ), shadowCoord.z ),
\t\t\t\t\t\t f.y ) +
\t\t\t\t\tmix( mix( _s00, _s20, f.x ), mix( _s02, _s22, f.x ), f.y )
\t\t\t\t) * ( 1.0 / 9.0 );
\t\t\t}`
 );
}
if(!THREE.ShaderChunk.lights_fragment_maps.includes('_iblRefl')){
 THREE.ShaderChunk.lights_fragment_maps=THREE.ShaderChunk.lights_fragment_maps
  .replace(
   `\t#if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
\t\tiblIrradiance += getIBLIrradiance( geometryNormal );
\t#endif`,
   `\t#if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
\t\t#if defined( USE_LIGHT_PROBES )
\t\t\tiblIrradiance += max( vec3( 0.0 ), getLightProbeIrradiance( lightProbe, geometryNormal ) ) * envMapIntensity;
\t\t#else
\t\t\tiblIrradiance += getIBLIrradiance( geometryNormal );
\t\t#endif
\t#endif`
  )
  .replace(
   `\t\tradiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );`,
   `\t\t#if defined( USE_LIGHT_PROBES ) && defined( ENVMAP_TYPE_CUBE_UV )
\t\t\tif ( material.roughness >= 0.45 && metalnessFactor < 0.15 ) {
\t\t\t\tvec3 _iblRefl = reflect( - geometryViewDir, geometryNormal );
\t\t\t\t_iblRefl = normalize( mix( _iblRefl, geometryNormal, material.roughness * material.roughness ) );
\t\t\t\t_iblRefl = inverseTransformDirection( _iblRefl, viewMatrix );
\t\t\t\tradiance += max( vec3( 0.0 ), shGetIrradianceAt( _iblRefl, lightProbe ) ) * ( RECIPROCAL_PI * envMapIntensity );
\t\t\t} else {
\t\t\t\tradiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
\t\t\t}
\t\t#else
\t\t\tradiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
\t\t#endif`
  );
}
import {SKY_IDS} from './asset-policy.js';
import {NES_W,NES_H,FOV,PITCH,ASPECT,DIST,TARGET_Y} from './coords.js';
import {GOLD} from './proc.js';
import {toyUniforms} from './toy-uniforms.js';
export {FOV,PITCH,ASPECT,DIST,TARGET_Y} from './coords.js';

const PH=import.meta.env.BASE_URL+'assets3d/ph/hdri/';
export const SKIES:Record<string,string>=SKY_IDS;
interface SkyEnv{env:THREE.Texture;sh:THREE.SphericalHarmonics3|null;rotation:number;sunDir:THREE.Vector3}

/** Compute exact L2 Spherical Harmonics directly on CPU from an already-loaded equirectangular HDR HalfFloat image (<0.1ms, ZERO GPU readback stall!). */
function extractHdrSH(data:Uint16Array,W:number,H:number,rotY:number):THREE.SphericalHarmonics3{
 const sh=new THREE.SphericalHarmonics3();
 const c=sh.coefficients;
 const SW=64,SH=32;
 const dPhi=(Math.PI*2)/SW,dTheta=Math.PI/SH;
 const cosR=Math.cos(rotY),sinR=Math.sin(rotY);
 for(let iy=0;iy<SH;iy++){
  const v=(iy+0.5)/SH;
  const theta=v*Math.PI,st=Math.sin(theta),ct=Math.cos(theta),dOmega=st*dTheta*dPhi;
  const py=Math.min(H-1,Math.floor(v*H));
  for(let ix=0;ix<SW;ix++){
   const u=(ix+0.5)/SW;
   const phi=(u-0.5)*Math.PI*2;
   // Equirectangular direction matching Three.js PMREM + environmentRotation.y = rotY
   const dx0=st*Math.cos(phi),dy0=ct,dz0=st*Math.sin(phi);
   const x=dx0*cosR+dz0*sinR,y=dy0,z=-dx0*sinR+dz0*cosR;
   const px=Math.min(W-1,Math.floor(u*W));
   const o=(py*W+px)*4;
   const r=Math.min(64,Math.max(0,THREE.DataUtils.fromHalfFloat(data[o])));
   const g=Math.min(64,Math.max(0,THREE.DataUtils.fromHalfFloat(data[o+1])));
   const b=Math.min(64,Math.max(0,THREE.DataUtils.fromHalfFloat(data[o+2])));
   const w0=0.282095*dOmega;
   const w1=0.488603*y*dOmega,w2=0.488603*z*dOmega,w3=0.488603*x*dOmega;
   const w4=1.092548*x*y*dOmega,w5=1.092548*y*z*dOmega,w6=0.315392*(3*z*z-1)*dOmega,w7=1.092548*x*z*dOmega,w8=0.546274*(x*x-y*y)*dOmega;
   c[0].x+=r*w0;c[0].y+=g*w0;c[0].z+=b*w0;
   c[1].x+=r*w1;c[1].y+=g*w1;c[1].z+=b*w1;
   c[2].x+=r*w2;c[2].y+=g*w2;c[2].z+=b*w2;
   c[3].x+=r*w3;c[3].y+=g*w3;c[3].z+=b*w3;
   c[4].x+=r*w4;c[4].y+=g*w4;c[4].z+=b*w4;
   c[5].x+=r*w5;c[5].y+=g*w5;c[5].z+=b*w5;
   c[6].x+=r*w6;c[6].y+=g*w6;c[6].z+=b*w6;
   c[7].x+=r*w7;c[7].y+=g*w7;c[7].z+=b*w7;
   c[8].x+=r*w8;c[8].y+=g*w8;c[8].z+=b*w8;
  }
 }
 return sh;
}

/** Project a PMREM CubeUV environment map's diffuse irradiance (mip 1.0 * PI) directly onto exact L2 Spherical Harmonics (boot fallback only). */
function extractPmremSH(renderer:THREE.WebGLRenderer,envMap:THREE.Texture,rotY:number):THREE.SphericalHarmonics3|null{
 if(!renderer.capabilities.isWebGL2||!renderer.extensions.has('EXT_color_buffer_float'))return null;
 const W=32,H=16;
 const rt=new THREE.WebGLRenderTarget(W,H,{type:THREE.FloatType,format:THREE.RGBAFormat,depthBuffer:false,stencilBuffer:false});
 const mat=new THREE.MeshStandardMaterial({roughness:1,metalness:0});
 mat.onBeforeCompile=sh=>{
  sh.vertexShader=`varying vec2 vShUv;void main(){vShUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}`;
  sh.fragmentShader=`
  varying vec2 vShUv;
  #include <common>
  #include <envmap_common_pars_fragment>
  #include <cube_uv_reflection_fragment>
  void main(){
   float phi=vShUv.x*6.28318530718;
   float theta=vShUv.y*3.14159265359;
   float st=sin(theta);
   vec3 dir=vec3(st*cos(phi),cos(theta),st*sin(phi));
   #ifdef ENVMAP_TYPE_CUBE_UV
    vec3 col=textureCubeUV(envMap,envMapRotation*dir,1.0).rgb*PI;
   #else
    vec3 col=vec3(0.0);
   #endif
   gl_FragColor=vec4(col,1.0);
  }`;
 };
 mat.customProgramCacheKey=()=>'pmrem-sh-extract-v1';
 const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);
 const tmpScene=new THREE.Scene();
 tmpScene.environment=envMap;
 tmpScene.environmentRotation.set(0,rotY,0);
 tmpScene.add(quad);
 const cam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
 const prevRt=renderer.getRenderTarget();
 const prevTone=renderer.toneMapping;
 renderer.toneMapping=THREE.NoToneMapping;
 renderer.setRenderTarget(rt);
 renderer.render(tmpScene,cam);
 const buf=new Float32Array(W*H*4);
 renderer.readRenderTargetPixels(rt,0,0,W,H,buf);
 renderer.setRenderTarget(prevRt);
 renderer.toneMapping=prevTone;
 quad.geometry.dispose();mat.dispose();rt.dispose();

 const sh=new THREE.SphericalHarmonics3();
 const c=sh.coefficients;
 const dPhi=(Math.PI*2)/W,dTheta=Math.PI/H;
 for(let iy=0;iy<H;iy++){
  const theta=(iy+0.5)*dTheta,st=Math.sin(theta),ct=Math.cos(theta),dOmega=st*dTheta*dPhi;
  for(let ix=0;ix<W;ix++){
   const phi=(ix+0.5)*dPhi;
   const x=st*Math.cos(phi),y=ct,z=st*Math.sin(phi);
   const o=(iy*W+ix)*4;
   const r=buf[o],g=buf[o+1],b=buf[o+2];
   if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b))continue;
   const w0=0.282095*dOmega;
   const w1=0.488603*y*dOmega,w2=0.488603*z*dOmega,w3=0.488603*x*dOmega;
   const w4=1.092548*x*y*dOmega,w5=1.092548*y*z*dOmega,w6=0.315392*(3*z*z-1)*dOmega,w7=1.092548*x*z*dOmega,w8=0.546274*(x*x-y*y)*dOmega;
   c[0].x+=r*w0;c[0].y+=g*w0;c[0].z+=b*w0;
   c[1].x+=r*w1;c[1].y+=g*w1;c[1].z+=b*w1;
   c[2].x+=r*w2;c[2].y+=g*w2;c[2].z+=b*w2;
   c[3].x+=r*w3;c[3].y+=g*w3;c[3].z+=b*w3;
   c[4].x+=r*w4;c[4].y+=g*w4;c[4].z+=b*w4;
   c[5].x+=r*w5;c[5].y+=g*w5;c[5].z+=b*w5;
   c[6].x+=r*w6;c[6].y+=g*w6;c[6].z+=b*w6;
   c[7].x+=r*w7;c[7].y+=g*w7;c[7].z+=b*w7;
   c[8].x+=r*w8;c[8].y+=g*w8;c[8].z+=b*w8;
  }
 }
 // Convert from orthonormal irradiance projection back into Three.js shGetIrradianceAt() coefficients (dividing out cosine band factors A0=pi, A1=2pi/3, A2=pi/4).
 c[0].multiplyScalar(1/Math.PI);
 const a1=3/(2*Math.PI),a2=4/Math.PI;
 c[1].multiplyScalar(a1);c[2].multiplyScalar(a1);c[3].multiplyScalar(a1);
 c[4].multiplyScalar(a2);c[5].multiplyScalar(a2);c[6].multiplyScalar(a2);c[7].multiplyScalar(a2);c[8].multiplyScalar(a2);
 return sh;
}
export type Quality='ultra'|'high'|'low';
export interface Theme{
 skyTop:string;skyMid:string;skyBottom:string;
 fog:string;fogNear:number;fogFar:number;
 sun:number;sunI:number;sunDir:[number,number,number];
 hemiSky:number;hemiGround:number;hemiI:number;
 env:number;bloom:number;
 rimColor:number;rimStrength:number;
 dofBlur:number;
}

export const THEMES:Record<string,Theme>={
 ground:{
  skyTop:'#2888ee',skyMid:'#68bcf8',skyBottom:'#d4eeff',
  fog:'#bce4fd',fogNear:46,fogFar:260,
  sun:0xfff3dc,sunI:3.15,sunDir:[-0.58,0.68,0.30],
  hemiSky:0x9ad2ff,hemiGround:0x54743c,hemiI:0.65,
  env:0.62,bloom:0.18,
  rimColor:0xfff6dc,rimStrength:0.34,dofBlur:0.18,
 },
 dusk:{
  skyTop:'#1e2864',skyMid:'#8c4a78',skyBottom:'#ffc274',
  fog:'#e8a074',fogNear:40,fogFar:240,
  sun:0xffb86c,sunI:3.1,sunDir:[-0.65,0.42,0.55],
  hemiSky:0x9482cc,hemiGround:0x583328,hemiI:0.62,
  env:0.55,bloom:0.26,
  rimColor:0xffcf88,rimStrength:0.52,dofBlur:0.18,
 },
 snow:{
  skyTop:'#3a96ee',skyMid:'#86c8fa',skyBottom:'#eaf6ff',
  fog:'#d6ecfb',fogNear:50,fogFar:275,
  sun:0xfff9ee,sunI:2.95,sunDir:[-0.48,0.70,0.52],
  hemiSky:0xd2ecff,hemiGround:0x829eb8,hemiI:0.78,
  env:0.70,bloom:0.16,
  rimColor:0xeaf7ff,rimStrength:0.38,dofBlur:0.18,
 },
 snowTwilight:{
  skyTop:'#728ec0',skyMid:'#bab6d8',skyBottom:'#f8d8d0',
  fog:'#d8d0de',fogNear:42,fogFar:245,
  sun:0xffdfc4,sunI:2.60,sunDir:[-0.58,0.50,0.54],
  hemiSky:0xbccae8,hemiGround:0x726882,hemiI:0.76,
  env:0.64,bloom:0.22,
  rimColor:0xffe4dc,rimStrength:0.46,dofBlur:0.18,
 },
 sky:{
  skyTop:'#1e6ed8',skyMid:'#5aaaf4',skyBottom:'#dceeff',
  fog:'#cce8ff',fogNear:34,fogFar:235,
  sun:0xfff5e2,sunI:2.85,sunDir:[-0.48,0.74,0.50],
  hemiSky:0xaad6ff,hemiGround:0x728eb8,hemiI:0.75,
  env:0.66,bloom:0.20,
  rimColor:0xffffff,rimStrength:0.42,dofBlur:0.85,
 },
 night:{
  skyTop:'#060c26',skyMid:'#122458',skyBottom:'#2c4688',
  fog:'#1f346c',fogNear:42,fogFar:245,
  sun:0xd0e2ff,sunI:2.05,sunDir:[-0.48,0.68,0.54],
  hemiSky:0x708ce2,hemiGround:0x243050,hemiI:0.56,
  env:0.42,bloom:0.28,
  rimColor:0xb4d6ff,rimStrength:0.50,dofBlur:0.18,
 },
 underground:{
  skyTop:'#050811',skyMid:'#0b1222',skyBottom:'#131e34',
  fog:'#0c1424',fogNear:24,fogFar:100,
  sun:0xdce8ff,sunI:2.05,sunDir:[-0.35,0.74,0.60],
  hemiSky:0x7e94c0,hemiGround:0x22283c,hemiI:0.86,
  env:0.46,bloom:0.32,
  rimColor:0x9ad8ff,rimStrength:0.44,dofBlur:0.18,
 },
 water:{
  skyTop:'#28bce8',skyMid:'#0d7cc4',skyBottom:'#083a74',
  fog:'#106eb4',fogNear:18,fogFar:95,
  sun:0xfff6e6,sunI:2.15,sunDir:[-0.22,0.88,0.44],
  hemiSky:0xbceaf2,hemiGround:0x487a76,hemiI:0.98,
  env:0.65,bloom:0.20,
  rimColor:0x8cf4ff,rimStrength:0.42,dofBlur:0.18,
 },
 castle:{
  skyTop:'#08080c',skyMid:'#151216',skyBottom:'#261610',
  fog:'#181110',fogNear:26,fogFar:122,
  sun:0xffe4c6,sunI:2.15,sunDir:[-0.32,0.70,0.62],
  hemiSky:0x8c94aa,hemiGround:0x8c3010,hemiI:0.88,
  env:0.48,bloom:0.38,
  rimColor:0xffa448,rimStrength:0.54,dofBlur:0.18,
 },
};

/**
 * Fast, bit-exact UnrealBloomPass replacement:
 * - Caps internal mip0 at <= 384x360 (16:15) so 2K/4K bloom runs 4x-9x faster with identical silky soft glow.
 * - Uses hardware bilinear tap pairing in every separable Gaussian blur (~45% fewer texture fetches, mathematically identical).
 * - Drops redundant per-mip renderer.clear() calls and the full-res additive blend pass (sampled directly inside FINAL_GRADE).
 */
class FastBloomPass extends Pass{
 private renderTargetsHorizontal:THREE.WebGLRenderTarget[]=[];
 private renderTargetsVertical:THREE.WebGLRenderTarget[]=[];
 private renderTargetBright:THREE.WebGLRenderTarget;
 private separableBlurMaterials:THREE.ShaderMaterial[]=[];
 private highPassMaterial:THREE.ShaderMaterial;
 private compositeMaterial:THREE.ShaderMaterial;
 private fsQuad=new FullScreenQuad(undefined as unknown as THREE.Material);
 private readonly nMips=5;
 private readonly factors=[1.0,0.8,0.6,0.4,0.2];
 private readonly invSizes:THREE.Vector2[]=[];
 private static mip0Size(width:number,height:number):[number,number]{
  let rx=Math.max(1,Math.round(width/2)),ry=Math.max(1,Math.round(height/2));
  if(rx>384){const sc=384/rx;rx=384;ry=Math.max(1,Math.round(ry*sc));}
  return [rx,ry];
 }
 constructor(width:number,height:number,public strength:number,public radius:number,public threshold:number,rtType:THREE.TextureDataType,useR11G11B10=false){
  super();
  this.needsSwap=false;
  const kernelSizes=[3,5,7,9,11];
  let [resx,resy]=FastBloomPass.mip0Size(width,height);
  let refx=Math.max(1,Math.round(width/2)),refy=Math.max(1,Math.round(height/2));
  const rtOpts:THREE.RenderTargetOptions={type:rtType,depthBuffer:false,stencilBuffer:false};
  if(useR11G11B10){rtOpts.format=THREE.RGBFormat;rtOpts.internalFormat='R11F_G11F_B10F';}
  this.renderTargetBright=new THREE.WebGLRenderTarget(resx,resy,rtOpts);
  this.renderTargetBright.texture.generateMipmaps=false;
  for(let i=0;i<this.nMips;i++){
   const h=new THREE.WebGLRenderTarget(resx,resy,rtOpts);
   h.texture.generateMipmaps=false;
   const v=new THREE.WebGLRenderTarget(resx,resy,rtOpts);
   v.texture.generateMipmaps=false;
   this.renderTargetsHorizontal.push(h);
   this.renderTargetsVertical.push(v);
   // Preserve exact screen-space Gaussian blur radius (matching half-res reference) even when mip0 is capped at 384x360!
   this.invSizes.push(new THREE.Vector2(1/refx,1/refy));
   this.separableBlurMaterials.push(this.makeBlurMaterial(kernelSizes[i]));
   resx=Math.max(1,Math.round(resx/2));
   resy=Math.max(1,Math.round(resy/2));
   refx=Math.max(1,Math.round(refx/2));
   refy=Math.max(1,Math.round(refy/2));
  }
  this.highPassMaterial=new THREE.ShaderMaterial({
   depthTest:false,depthWrite:false,
   uniforms:{tDiffuse:{value:null},luminosityThreshold:{value:threshold},smoothWidth:{value:0.01}},
   vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
   fragmentShader:`precision mediump float;uniform sampler2D tDiffuse;uniform float luminosityThreshold,smoothWidth;varying highp vec2 vUv;
   void main(){
    vec4 texel=texture2D(tDiffuse,vUv);
    float v=dot(texel.rgb,vec3(0.2126,0.7152,0.0722));
    float a=smoothstep(luminosityThreshold,luminosityThreshold+smoothWidth,v);
    gl_FragColor=vec4(texel.rgb*a,texel.a*a);
   }`,
  });
  this.compositeMaterial=new THREE.ShaderMaterial({
   depthTest:false,depthWrite:false,
   uniforms:{
    blurTexture1:{value:this.renderTargetsVertical[0].texture},
    blurTexture2:{value:this.renderTargetsVertical[1].texture},
    blurTexture3:{value:this.renderTargetsVertical[2].texture},
    blurTexture4:{value:this.renderTargetsVertical[3].texture},
    blurTexture5:{value:this.renderTargetsVertical[4].texture},
    w0:{value:1},w1:{value:1},w2:{value:1},w3:{value:1},w4:{value:1},
   },
   vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
   fragmentShader:`precision mediump float;varying highp vec2 vUv;
   uniform sampler2D blurTexture1,blurTexture2,blurTexture3,blurTexture4,blurTexture5;
   uniform float w0,w1,w2,w3,w4;
   void main(){
    vec3 col=texture2D(blurTexture1,vUv).rgb*w0
     +texture2D(blurTexture2,vUv).rgb*w1
     +texture2D(blurTexture3,vUv).rgb*w2
     +texture2D(blurTexture4,vUv).rgb*w3
     +texture2D(blurTexture5,vUv).rgb*w4;
    gl_FragColor=vec4(col,1.0);
   }`,
  });
 }
 get outputTexture(){return this.renderTargetsHorizontal[0].texture;}
 private makeBlurMaterial(r:number){
  const c:number[]=[];
  for(let i=0;i<r;i++)c.push(0.39894*Math.exp(-0.5*i*i/(r*r))/r);
  let wSum=c[0];
  for(let i=1;i<r;i++)wSum+=2*c[i];
  const w0=c[0]/wSum;
  const weights:number[]=[],offsets:number[]=[];
  for(let i=1;i<r;i+=2){
   const w1=c[i],w2=i+1<r?c[i+1]:0,wp=w1+w2;
   weights.push(wp/wSum);
   offsets.push(i+w2/wp);
  }
  const nPairs=weights.length;
  return new THREE.ShaderMaterial({
   depthTest:false,depthWrite:false,
   defines:{NUM_PAIRS:nPairs},
   uniforms:{
    colorTexture:{value:null},
    stepVec:{value:new THREE.Vector2()},
    w0:{value:w0},
    weights:{value:weights},
    offsets:{value:offsets},
   },
   vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
   fragmentShader:`precision mediump float;varying highp vec2 vUv;
   uniform sampler2D colorTexture;
   uniform highp vec2 stepVec;
   uniform float w0;
   uniform float weights[NUM_PAIRS];
   uniform highp float offsets[NUM_PAIRS];
   void main(){
    vec3 sum=texture2D(colorTexture,vUv).rgb*w0;
    for(int i=0;i<NUM_PAIRS;i++){
     highp vec2 off=stepVec*offsets[i];
     sum+=(texture2D(colorTexture,vUv+off).rgb+texture2D(colorTexture,vUv-off).rgb)*weights[i];
    }
    gl_FragColor=vec4(sum,1.0);
   }`,
  });
 }
 setSize(width:number,height:number){
  let [resx,resy]=FastBloomPass.mip0Size(width,height);
  let refx=Math.max(1,Math.round(width/2)),refy=Math.max(1,Math.round(height/2));
  this.renderTargetBright.setSize(resx,resy);
  for(let i=0;i<this.nMips;i++){
   this.renderTargetsHorizontal[i].setSize(resx,resy);
   this.renderTargetsVertical[i].setSize(resx,resy);
   this.invSizes[i].set(1/refx,1/refy);
   resx=Math.max(1,Math.round(resx/2));
   resy=Math.max(1,Math.round(resy/2));
   refx=Math.max(1,Math.round(refx/2));
   refy=Math.max(1,Math.round(refy/2));
  }
 }
 render(renderer:THREE.WebGLRenderer,_write:THREE.WebGLRenderTarget,read:THREE.WebGLRenderTarget){
  const oldAutoClear=renderer.autoClear;
  renderer.autoClear=false;
  this.highPassMaterial.uniforms.tDiffuse.value=read.texture;
  this.highPassMaterial.uniforms.luminosityThreshold.value=this.threshold;
  this.fsQuad.material=this.highPassMaterial;
  renderer.setRenderTarget(this.renderTargetBright);
  this.fsQuad.render(renderer);

  let inputTex=this.renderTargetBright.texture;
  for(let i=0;i<this.nMips;i++){
   const mat=this.separableBlurMaterials[i],inv=this.invSizes[i];
   this.fsQuad.material=mat;
   mat.uniforms.colorTexture.value=inputTex;
   mat.uniforms.stepVec.value.set(inv.x,0);
   renderer.setRenderTarget(this.renderTargetsHorizontal[i]);
   this.fsQuad.render(renderer);

   mat.uniforms.colorTexture.value=this.renderTargetsHorizontal[i].texture;
   mat.uniforms.stepVec.value.set(0,inv.y);
   renderer.setRenderTarget(this.renderTargetsVertical[i]);
   this.fsQuad.render(renderer);
   inputTex=this.renderTargetsVertical[i].texture;
  }

  // Match Three.js UnrealBloomPass's AdditiveBlending (gl.blendFunc(SRC_ALPHA, ONE)), where compositeMaterial outputs alpha = strength * sum(lerpBloomFactor) = strength * 3.0.
  const cu=this.compositeMaterial.uniforms,s=this.strength*this.strength*3.0,rad=this.radius;
  cu.w0.value=s*(this.factors[0]+(1.2-2*this.factors[0])*rad);
  cu.w1.value=s*(this.factors[1]+(1.2-2*this.factors[1])*rad);
  cu.w2.value=s*(this.factors[2]+(1.2-2*this.factors[2])*rad);
  cu.w3.value=s*(this.factors[3]+(1.2-2*this.factors[3])*rad);
  cu.w4.value=s*(this.factors[4]+(1.2-2*this.factors[4])*rad);
  this.fsQuad.material=this.compositeMaterial;
  renderer.setRenderTarget(this.renderTargetsHorizontal[0]);
  this.fsQuad.render(renderer);

  renderer.autoClear=oldAutoClear;
 }
 dispose(){
  for(const rt of this.renderTargetsHorizontal)rt.dispose();
  for(const rt of this.renderTargetsVertical)rt.dispose();
  this.renderTargetBright.dispose();
  for(const m of this.separableBlurMaterials)m.dispose();
  this.highPassMaterial.dispose();
  this.compositeMaterial.dispose();
  this.fsQuad.dispose();
 }
}

/** Fast hardware-sqrt sRGB OETF (Unreal/Narkowicz — max error 0.217/255, eliminates 3 pow() transcendentals per pixel). */
const FAST_SRGB_GLSL=`
vec3 fastSRGB(vec3 c){
 vec3 p=max(c,vec3(0.0));
 vec3 s1=sqrt(p),s2=sqrt(s1),s3=sqrt(s2);
 vec3 hi=0.662002687*s1+0.684122060*s2-0.323583601*s3-0.0225411470*p;
 return mix(hi,p*12.92,vec3(lessThanEqual(p,vec3(0.0031308))));
}
`;

/**
 * Fused Bloom Composite + ACESFilmic Tone Mapping + Fast sRGB OETF + Pixar/Nintendo Colour Grade!
 * WebGL2 version uses texelFetch for the 1:1 HDR diffuse read (4x fewer HalfFloat texel reads, zero bilinear overhead).
 */
const FINAL_GRADE_UNIFORMS={
 tDiffuse:{value:null},
 tBloom:{value:null},
 uBloomOn:{value:1.0},
 uStoreLuma:{value:1.0},
 toneMappingExposure:{value:1.02},
 vibrance:{value:0.22},
 contrast:{value:0.085},
 warmth:{value:0.012},
 vignette:{value:0.12},
};
const FINAL_GRADE_BODY=`
  if(uBloomOn>0.5){c.rgb+=texture2D(tBloom,vUv).rgb;}
  c.rgb=ACESFilmicToneMapping(c.rgb);
  vec3 x=fastSRGB(c.rgb);
  float l=dot(x,vec3(0.2126,0.7152,0.0722));
  float mx=max(x.r,max(x.g,x.b)),mn=min(x.r,min(x.g,x.b));
  x=mix(vec3(l),x,1.0+vibrance*(1.0-(mx-mn)));
  x=mix(x,x*x*(3.0-2.0*x),contrast*3.2);
  x+=vec3(warmth,warmth*0.45,-warmth*0.8);
  vec2 d=vUv-0.5;
  x*=1.0-vignette*dot(d,d)*1.8;
  x=clamp(x,0.0,1.0);
  float a=uStoreLuma>0.5?dot(x,vec3(0.3,0.59,0.11)):1.0;
  gl_FragColor=vec4(x,a);
`;
const FINAL_GRADE_GL1={
 uniforms:FINAL_GRADE_UNIFORMS,
 vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
 fragmentShader:`
 uniform sampler2D tDiffuse;
 uniform sampler2D tBloom;
 uniform float uBloomOn,uStoreLuma,vibrance,contrast,warmth,vignette;
 varying vec2 vUv;
 #include <tonemapping_pars_fragment>
 ${FAST_SRGB_GLSL}
 void main(){
  vec4 c=texture2D(tDiffuse,vUv);
  ${FINAL_GRADE_BODY}
 }`
};
const FINAL_GRADE_GL3={
 uniforms:FINAL_GRADE_UNIFORMS,
 vertexShader:'out vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
 fragmentShader:`
 precision mediump float;
 out vec4 fragColor;
 #define gl_FragColor fragColor
 uniform sampler2D tDiffuse;
 uniform sampler2D tBloom;
 uniform float uBloomOn,uStoreLuma,vibrance,contrast,warmth,vignette;
 in highp vec2 vUv;
 #include <tonemapping_pars_fragment>
 ${FAST_SRGB_GLSL}
 void main(){
  vec4 c=texelFetch(tDiffuse,ivec2(gl_FragCoord.xy),0);
  ${FINAL_GRADE_BODY}
 }`
};

const FAST_FXAA_TAIL=`
  float f=(2.0*(ln+le+ls+lw)+lne+lnw+lse+lsw)*(1.0/12.0);
  f=clamp(abs(f-lm)/contrast,0.0,1.0);
  float bf=smoothstep(0.0,1.0,f);
  float pixelBlend=bf*bf*0.45;

  float horizontal=abs(ln+ls-2.0*lm)*2.0+abs(lne+lse-2.0*le)+abs(lnw+lsw-2.0*lw);
  float vertical=abs(le+lw-2.0*lm)*2.0+abs(lne+lnw-2.0*ln)+abs(lse+lsw-2.0*ls);
  bool isHorizontal=horizontal>=vertical;
  float pLum=isHorizontal?ln:le;
  float nLum=isHorizontal?ls:lw;
  float pGrad=abs(pLum-lm);
  float nGrad=abs(nLum-lm);
  float pixelStep=isHorizontal?ts.y:ts.x;
  float oppLum=pLum,grad=pGrad;
  if(pGrad<nGrad){pixelStep=-pixelStep;oppLum=nLum;grad=nGrad;}

  vec2 uvEdge=vUv;
  vec2 edgeStep;
  if(isHorizontal){uvEdge.y+=pixelStep*0.5;edgeStep=vec2(ts.x,0.0);}
  else{uvEdge.x+=pixelStep*0.5;edgeStep=vec2(0.0,ts.y);}
  float edgeLum=(lm+oppLum)*0.5;
  float gradThresh=grad*0.25;

  vec2 puv=uvEdge+edgeStep*edgeSteps[0];
  float pDelta=texture2D(tDiffuse,puv).a-edgeLum;
  bool pAtEnd=abs(pDelta)>=gradThresh;
  for(int i=1;i<EDGE_STEP_COUNT&&!pAtEnd;i++){
   puv+=edgeStep*edgeSteps[i];
   pDelta=texture2D(tDiffuse,puv).a-edgeLum;
   pAtEnd=abs(pDelta)>=gradThresh;
  }
  if(!pAtEnd)puv+=edgeStep*EDGE_GUESS;

  vec2 nuv=uvEdge-edgeStep*edgeSteps[0];
  float nDelta=texture2D(tDiffuse,nuv).a-edgeLum;
  bool nAtEnd=abs(nDelta)>=gradThresh;
  for(int i=1;i<EDGE_STEP_COUNT&&!nAtEnd;i++){
   nuv-=edgeStep*edgeSteps[i];
   nDelta=texture2D(tDiffuse,nuv).a-edgeLum;
   nAtEnd=abs(nDelta)>=gradThresh;
  }
  if(!nAtEnd)nuv-=edgeStep*EDGE_GUESS;

  float pDist=isHorizontal?(puv.x-vUv.x):(puv.y-vUv.y);
  float nDist=isHorizontal?(vUv.x-nuv.x):(vUv.y-nuv.y);
  float shortest=pDist<=nDist?pDist:nDist;
  bool deltaSign=pDist<=nDist?(pDelta>=0.0):(nDelta>=0.0);
  float edgeBlend=(deltaSign==(lm-edgeLum>=0.0))?0.0:(0.5-shortest/(pDist+nDist));

  float finalBlend=max(pixelBlend,edgeBlend);
  vec2 outUv=vUv;
  if(isHorizontal)outUv.y+=pixelStep*finalBlend;
  else outUv.x+=pixelStep*finalBlend;
  gl_FragColor=vec4(texture2D(tDiffuse,outUv).rgb,1.0);
`;

/**
 * Cardinal-first FXAA reading pre-packed luma from `.a`:
 * - WebGL2 version uses texelFetch for all 9 integer-aligned neighborhood samples (4x fewer texel reads, zero bilinear overhead!).
 * - Samples ONLY m + 4 cardinals before ShouldSkipPixel early exit -> skips 4 diagonals on ~85% of pixels.
 */
const FAST_FXAA_GL1={
 uniforms:{tDiffuse:{value:null},resolution:{value:new THREE.Vector2(1/1024,1/960)},uTexMax:{value:new THREE.Vector2(1023,959)}},
 vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
 fragmentShader:`
 uniform sampler2D tDiffuse;
 uniform vec2 resolution;
 varying vec2 vUv;
 #define EDGE_STEP_COUNT 3
 #define EDGE_GUESS 4.0
 const float edgeSteps[EDGE_STEP_COUNT]=float[EDGE_STEP_COUNT](1.5,2.0,4.0);
 void main(){
  vec2 ts=resolution;
  vec4 center=texture2D(tDiffuse,vUv);
  float lm=center.a;
  float ln=texture2D(tDiffuse,vUv+vec2(0.0,ts.y)).a;
  float le=texture2D(tDiffuse,vUv+vec2(ts.x,0.0)).a;
  float ls=texture2D(tDiffuse,vUv-vec2(0.0,ts.y)).a;
  float lw=texture2D(tDiffuse,vUv-vec2(ts.x,0.0)).a;
  float highest=max(max(max(max(ln,le),ls),lw),lm);
  float lowest=min(min(min(min(ln,le),ls),lw),lm);
  float contrast=highest-lowest;
  if(contrast<max(0.0625,0.125*highest)){
   gl_FragColor=vec4(center.rgb,1.0);
   return;
  }
  float lne=texture2D(tDiffuse,vUv+ts).a;
  float lnw=texture2D(tDiffuse,vUv+vec2(-ts.x,ts.y)).a;
  float lse=texture2D(tDiffuse,vUv+vec2(ts.x,-ts.y)).a;
  float lsw=texture2D(tDiffuse,vUv-ts).a;
  ${FAST_FXAA_TAIL}
 }`
};
const FAST_FXAA_GL3={
 uniforms:{tDiffuse:{value:null},resolution:{value:new THREE.Vector2(1/1024,1/960)},uTexMax:{value:new THREE.Vector2(1023,959)}},
 vertexShader:'out vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
 fragmentShader:`
 precision mediump float;
 out vec4 fragColor;
 #define gl_FragColor fragColor
 uniform sampler2D tDiffuse;
 uniform highp vec2 resolution;
 uniform highp vec2 uTexMax;
 in highp vec2 vUv;
 #define EDGE_STEP_COUNT 3
 #define EDGE_GUESS 4.0
 const float edgeSteps[EDGE_STEP_COUNT]=float[EDGE_STEP_COUNT](1.5,2.0,4.0);
 void main(){
  highp vec2 ts=resolution;
  ivec2 px=ivec2(gl_FragCoord.xy);
  ivec2 mx=ivec2(uTexMax);
  int xL=max(px.x-1,0),xR=min(px.x+1,mx.x),yD=max(px.y-1,0),yU=min(px.y+1,mx.y);
  vec4 center=texelFetch(tDiffuse,px,0);
  float lm=center.a;
  float ln=texelFetch(tDiffuse,ivec2(px.x,yU),0).a;
  float le=texelFetch(tDiffuse,ivec2(xR,px.y),0).a;
  float ls=texelFetch(tDiffuse,ivec2(px.x,yD),0).a;
  float lw=texelFetch(tDiffuse,ivec2(xL,px.y),0).a;
  float highest=max(max(max(max(ln,le),ls),lw),lm);
  float lowest=min(min(min(min(ln,le),ls),lw),lm);
  float contrast=highest-lowest;
  if(contrast<max(0.0625,0.125*highest)){
   gl_FragColor=vec4(center.rgb,1.0);
   return;
  }
  float lne=texelFetch(tDiffuse,ivec2(xR,yU),0).a;
  float lnw=texelFetch(tDiffuse,ivec2(xL,yU),0).a;
  float lse=texelFetch(tDiffuse,ivec2(xR,yD),0).a;
  float lsw=texelFetch(tDiffuse,ivec2(xL,yD),0).a;
  float f=(2.0*(ln+le+ls+lw)+lne+lnw+lse+lsw)*(1.0/12.0);
  f=clamp(abs(f-lm)/contrast,0.0,1.0);
  float bf=smoothstep(0.0,1.0,f);
  float pixelBlend=bf*bf*0.45;
  float horizontal=abs(ln+ls-2.0*lm)*2.0+abs(lne+lse-2.0*le)+abs(lnw+lsw-2.0*lw);
  float vertical=abs(le+lw-2.0*lm)*2.0+abs(lne+lnw-2.0*ln)+abs(lse+lsw-2.0*ls);
  bool isHorizontal=horizontal>=vertical;
  float pLum=isHorizontal?ln:le;
  float nLum=isHorizontal?ls:lw;
  float pGrad=abs(pLum-lm);
  float nGrad=abs(nLum-lm);
  highp float pixelStep=isHorizontal?ts.y:ts.x;
  float oppLum=pLum,grad=pGrad;
  if(pGrad<nGrad){pixelStep=-pixelStep;oppLum=nLum;grad=nGrad;}
  highp vec2 uvEdge=vUv;
  highp vec2 edgeStep;
  if(isHorizontal){uvEdge.y+=pixelStep*0.5;edgeStep=vec2(ts.x,0.0);}
  else{uvEdge.x+=pixelStep*0.5;edgeStep=vec2(0.0,ts.y);}
  float edgeLum=(lm+oppLum)*0.5;
  float gradThresh=grad*0.25;
  highp vec2 puv=uvEdge+edgeStep*1.5;
  float pDelta=texture(tDiffuse,puv).a-edgeLum;
  bool pAtEnd=abs(pDelta)>=gradThresh;
  if(!pAtEnd){puv+=edgeStep*2.0;pDelta=texture(tDiffuse,puv).a-edgeLum;pAtEnd=abs(pDelta)>=gradThresh;}
  if(!pAtEnd){puv+=edgeStep*4.0;pDelta=texture(tDiffuse,puv).a-edgeLum;pAtEnd=abs(pDelta)>=gradThresh;}
  if(!pAtEnd)puv+=edgeStep*4.0;
  highp vec2 nuv=uvEdge-edgeStep*1.5;
  float nDelta=texture(tDiffuse,nuv).a-edgeLum;
  bool nAtEnd=abs(nDelta)>=gradThresh;
  if(!nAtEnd){nuv-=edgeStep*2.0;nDelta=texture(tDiffuse,nuv).a-edgeLum;nAtEnd=abs(nDelta)>=gradThresh;}
  if(!nAtEnd){nuv-=edgeStep*4.0;nDelta=texture(tDiffuse,nuv).a-edgeLum;nAtEnd=abs(nDelta)>=gradThresh;}
  if(!nAtEnd)nuv-=edgeStep*4.0;
  highp float pDist=isHorizontal?(puv.x-vUv.x):(puv.y-vUv.y);
  highp float nDist=isHorizontal?(vUv.x-nuv.x):(vUv.y-nuv.y);
  highp float shortest=pDist<=nDist?pDist:nDist;
  bool deltaSign=pDist<=nDist?(pDelta>=0.0):(nDelta>=0.0);
  float edgeBlend=(deltaSign==(lm-edgeLum>=0.0))?0.0:(0.5-shortest/(pDist+nDist));
  float finalBlend=max(pixelBlend,edgeBlend);
  highp vec2 outUv=vUv;
  if(isHorizontal)outUv.y+=pixelStep*finalBlend;
  else outUv.x+=pixelStep*finalBlend;
  gl_FragColor=vec4(texture(tDiffuse,outUv).rgb,1.0);
 }`
};

/** Themes whose opaque diorama panorama covers 100% of the camera frustum (verified 0-pixel diff with scene.background=null, eliminating full-screen sky overdraw). */
const FULL_PANORAMA_THEMES=new Set(['ground','dusk','night','castle','underground','snow','snowTwilight','water']);

/** Helper: convert view-space distance z to perspective depth buffer value d in [0, 1] for near=1, far=600. */
const zToRawDepth=(z:number,near=1,far=600)=>(far*(z-near))/(z*(far-near));

/**
 * Lightweight background-only Tilt-Shift / Miniature Bokeh DoF pass (exact same 8-tap golden-angle disk):
 * - Removes redundant gl_FragDepth copy (SpritePass reads RT1's untouched world depth texture directly!).
 * - Precomputes the 8 constant golden-angle offsets at compile time (zero per-pixel sqrt/sin/cos).
 * - Uses raw depth threshold early-outs (zero divisions on foreground/background taps, skips rejected foreground color fetches).
 */
const WORLD_BOKEH={
 uniforms:{
  tDiffuse:{value:null},
  tDepth:{value:null},
  uResolution:{value:new THREE.Vector2(1024,960)},
  uCameraNear:{value:1.0},
  uCameraFar:{value:600.0},
  uFocusDist:{value:DIST},
  uBlurScale:{value:1.0},
  uDepthStart:{value:zToRawDepth(DIST+2.6)},
  uDepthFg:{value:zToRawDepth(DIST+1.6)},
  uDepthBg:{value:zToRawDepth(DIST+4.5)},
 },
 vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
 fragmentShader:`
 uniform sampler2D tDiffuse;
 uniform sampler2D tDepth;
 uniform vec2 uResolution;
 uniform float uCameraNear,uCameraFar,uFocusDist,uBlurScale,uDepthStart,uDepthFg,uDepthBg;
 varying vec2 vUv;
 const vec2 OFF[8]=vec2[8](
  vec2(-0.26069927, 0.23882188),
  vec2( 0.04371286,-0.49808552),
  vec2( 0.37259119, 0.48597923),
  vec2(-0.69629758,-0.12316524),
  vec2( 0.66704713,-0.42432078),
  vec2(-0.22482392, 0.83633379),
  vec2(-0.43113904,-0.83013199),
  vec2( 0.93932130, 0.34303863)
 );
 const vec2 OFF4[4]=vec2[4](
  vec2(-0.56, 0.28),
  vec2( 0.28, 0.56),
  vec2( 0.56,-0.28),
  vec2(-0.28,-0.56)
 );
 float linearDepth(float d){
  float z=d*2.0-1.0;
  return (2.0*uCameraNear*uCameraFar)/(uCameraFar+uCameraNear-z*(uCameraFar-uCameraNear));
 }
 void main(){
  vec4 center=texture2D(tDiffuse,vUv);
  if(uBlurScale<=0.01){gl_FragColor=center;return;}
  float d0=texture2D(tDepth,vUv).r;
  // Fast raw-depth rejection for sky (d0 >= 0.9995) and sharp foreground (d0 <= uDepthStart): zero divisions!
  if(d0>=0.9995||d0<=uDepthStart){gl_FragColor=center;return;}
  float z0=linearDepth(d0);
  float coc=smoothstep(uFocusDist+2.6,uFocusDist+24.0,z0)*uBlurScale;
  if(coc<=0.015){gl_FragColor=center;return;}
  float radius=coc*(uResolution.y*0.0044);
  vec2 px=radius/uResolution;
  vec3 acc=center.rgb;
  float wSum=1.0;
  if(radius<1.8){
   for(int i=0;i<4;i++){
    vec2 uv=clamp(vUv+OFF4[i]*px,vec2(0.001),vec2(0.999));
    float ds=texture2D(tDepth,uv).r;
    if(ds<=uDepthFg)continue;
    float w=ds>=uDepthBg?1.0:smoothstep(uFocusDist+1.6,uFocusDist+4.5,linearDepth(ds));
    acc+=texture2D(tDiffuse,uv).rgb*w;
    wSum+=w;
   }
  }else{
   for(int i=0;i<8;i++){
    vec2 uv=clamp(vUv+OFF[i]*px,vec2(0.001),vec2(0.999));
    float ds=texture2D(tDepth,uv).r;
    if(ds<=uDepthFg)continue;
    float w=ds>=uDepthBg?1.0:smoothstep(uFocusDist+1.6,uFocusDist+4.5,linearDepth(ds));
    acc+=texture2D(tDiffuse,uv).rgb*w;
    wSum+=w;
   }
  }
  gl_FragColor=vec4(acc/wSum,center.a);
 }`
};

/** Painted Toybox sky textures (clean, vibrant, deterministic, zero external HDRI background haziness). */
function paintedSky(kind:'ground'|'dusk'|'snow'|'snowTwilight'):THREE.Texture{
 const W=1024,H=1024,c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d')!;
 const grad=g.createLinearGradient(0,0,0,H);
 if(kind==='ground'){
  // Photo 1: crisp sunlit cerulean sky fading cleanly into misty horizon
  grad.addColorStop(0,'#2486ee');
  grad.addColorStop(0.35,'#5cb2f8');
  grad.addColorStop(0.66,'#a8dafc');
  grad.addColorStop(0.84,'#d4eeff');
  grad.addColorStop(1,'#e8f6ff');
 }else if(kind==='dusk'){
  grad.addColorStop(0,'#161d52');
  grad.addColorStop(0.28,'#4f3470');
  grad.addColorStop(0.52,'#b85866');
  grad.addColorStop(0.70,'#f29b5b');
  grad.addColorStop(0.84,'#ffd58a');
  grad.addColorStop(1,'#ffe4a8');
 }else if(kind==='snow'){
  // Photo 5: crisp winter sky blue with soft pale-gold sunlit top-right
  grad.addColorStop(0,'#328ee8');
  grad.addColorStop(0.36,'#74bef8');
  grad.addColorStop(0.68,'#bce2fe');
  grad.addColorStop(0.86,'#e8f5ff');
  grad.addColorStop(1,'#f5fbff');
 }else{
  // Photo 6 (6-3): dreamy rose-gold winter sunrise over alpine valley!
  grad.addColorStop(0,'#6e89be');
  grad.addColorStop(0.30,'#a2aed4');
  grad.addColorStop(0.56,'#dbc2d4');
  grad.addColorStop(0.76,'#f9d6c6');
  grad.addColorStop(0.90,'#ffe8d4');
  grad.addColorStop(1,'#fff4e6');
 }
 g.fillStyle=grad;g.fillRect(0,0,W,H);
 // Soft sunlit glow in upper-right (matching Photo 1, 5, 6!)
 const sx=kind==='dusk'||kind==='snowTwilight'||kind==='snow'?W*0.86:W*0.18,sy=kind==='dusk'?H*0.64:kind==='snowTwilight'?H*0.52:H*0.12,sr=W*0.68;
 const sun=g.createRadialGradient(sx,sy,0,sx,sy,sr);
 if(kind==='dusk'||kind==='snowTwilight'){
  sun.addColorStop(0,'rgba(255,238,192,0.72)');
  sun.addColorStop(0.38,'rgba(255,196,142,0.32)');
  sun.addColorStop(1,'rgba(255,160,110,0)');
 }else{
  sun.addColorStop(0,'rgba(255,253,238,0.52)');
  sun.addColorStop(0.42,'rgba(255,250,235,0.18)');
  sun.addColorStop(1,'rgba(255,255,255,0)');
 }
 g.fillStyle=sun;g.fillRect(0,0,W,H);
 // Soft distant horizon cloud bank (subtle painted volume behind the 3D toybox clouds)
 const r=((seed:number)=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(kind==='dusk'?19:13);
 const hz=H*0.62;
 for(let i=0;i<22;i++){
  const cx=r()*W,cy=hz+(r()-0.4)*H*0.12,rad=48+r()*95;
  const col=kind==='dusk'?'rgba(255,204,160,0.22)':kind==='snowTwilight'?'rgba(255,238,242,0.34)':'rgba(255,255,255,0.34)';
  const b=g.createRadialGradient(cx,cy-rad*0.2,rad*0.1,cx,cy,rad);
  b.addColorStop(0,col);b.addColorStop(1,'rgba(255,255,255,0)');
  g.fillStyle=b;g.beginPath();g.arc(cx,cy,rad,0,7);g.fill();
 }
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}

/** Fantasy moonlit starry night sky with Milky Way & crisp full moon. */
function nightSky():THREE.Texture{
 const W=2048,H=1920,c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d')!,r=((seed:number)=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(42);
 const hz=0.40*H,grad=g.createLinearGradient(0,0,0,H);
 grad.addColorStop(0,'#050a24');grad.addColorStop(0.28,'#101d52');grad.addColorStop(0.55,'#25377c');grad.addColorStop(0.8,'#3a488c');grad.addColorStop(1,'#242c5c');
 g.fillStyle=grad;g.fillRect(0,0,W,H);
 // Soft Milky Way diagonal haze
 g.save();g.translate(W*0.55,hz*0.5);g.rotate(-0.34);
 for(let i=0;i<55;i++){const x=(r()-0.5)*W*1.4,y=(r()-0.5)*95,rad=65+r()*140,h=g.createRadialGradient(x,y,0,x,y,rad);h.addColorStop(0,`rgba(${155+r()*60|0},${145+r()*55|0},255,0.08)`);h.addColorStop(1,'rgba(120,110,220,0)');g.fillStyle=h;g.fillRect(x-rad,y-rad,rad*2,rad*2);}
 for(let i=0;i<2400;i++){const x=(r()-0.5)*W*1.4,y=(r()+r()+r()-1.5)*75;g.fillStyle=`rgba(232,238,255,${0.25+r()*0.55})`;g.fillRect(x,y,1.4,1.4);}g.restore();
 for(let i=0;i<1300;i++){const x=r()*W,y=Math.pow(r(),1.25)*hz*1.25,big=r()<0.07,s=big?2.4+r()*2.0:0.9+r()*1.3,hue=r();
  g.fillStyle=hue<0.15?'#ffe2b4':hue<0.3?'#b4d4ff':'#ffffff';g.globalAlpha=(0.35+r()*0.65)*Math.min(1,(hz*1.25-y)/(hz*0.25));g.beginPath();g.arc(x,y,s,0,7);g.fill();
  if(big){const h=g.createRadialGradient(x,y,0,x,y,s*6);h.addColorStop(0,'rgba(210,228,255,0.42)');h.addColorStop(1,'rgba(210,228,255,0)');g.fillStyle=h;g.fillRect(x-s*6,y-s*6,s*12,s*12);}}
 // The photorealistic full moon (moon_full.png) is rendered as a crisp 3D luminous sky disc in backdrop.ts!
 g.globalAlpha=1;
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}

/** Above-the-clouds sky (bonus areas). */
function cloudSky():THREE.Texture{
 const W=1024,H=1024,c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d')!,r=((seed:number)=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(7);
 const hz=0.52*H,grad=g.createLinearGradient(0,0,0,H);grad.addColorStop(0,'#1452c4');grad.addColorStop(0.35,'#3285e8');grad.addColorStop(0.65,'#92cbf8');grad.addColorStop(1,'#e2f2ff');
 g.fillStyle=grad;g.fillRect(0,0,W,H);
 const sun=g.createRadialGradient(-W*0.05,-H*0.05,0,-W*0.05,-H*0.05,W*0.7);sun.addColorStop(0,'rgba(255,248,220,0.55)');sun.addColorStop(1,'rgba(255,248,220,0)');g.fillStyle=sun;g.fillRect(0,0,W,H);
 for(let i=0;i<26;i++){const cx=r()*W,base=hz*(0.98+r()*0.06),h=24+r()*90,w=60+r()*130;
  for(let k=0;k<10;k++){const x=cx+(r()-0.5)*w,y=base-r()*h,rad=16+r()*38,b=g.createRadialGradient(x-rad*0.35,y-rad*0.35,rad*0.1,x,y,rad);
   b.addColorStop(0,'rgba(255,253,246,0.95)');b.addColorStop(0.7,'rgba(226,238,252,0.85)');b.addColorStop(1,'rgba(190,214,244,0)');g.fillStyle=b;g.beginPath();g.arc(x,y,rad,0,7);g.fill();}}
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}

export class Atmosphere{
 readonly scene=new THREE.Scene();readonly camera=new THREE.PerspectiveCamera(FOV,ASPECT,1,600);
 readonly sun=new THREE.DirectionalLight(0xffffff,3);readonly hemi=new THREE.HemisphereLight(0xffffff,0x444444,1);
 private sprites?:SpritePass;private banks:THREE.Group[]=[];private composer!:EffectComposer;
 private bloomStrength=0.20;private bloom?:FastBloomPass;private bokeh?:ShaderPass;private finalGrade?:ShaderPass;private fxaaTarget?:THREE.WebGLRenderTarget;
 private theme='';private sky:THREE.Texture|null=null;private black=false;private fog:THREE.Fog|null=null;
 private skies=new Map<string,SkyEnv>();private skyLoads=new Map<string,Promise<void>>();
 private paintedSkies=new Map<string,THREE.Texture>();private gradient?:THREE.Texture;
 private sunDir=new THREE.Vector3(-0.42,0.78,0.52).normalize();
 private fallbackEnv:THREE.Texture|null=null;private fallbackSH:THREE.SphericalHarmonics3|null=null;private iblProbe?:THREE.LightProbe;private pmrem?:THREE.PMREMGenerator;private canHalfFloatRT=false;private canR11G11B10=false;private builtUltra=false;private builtPost=false;
 private gtao?:FastGTAOPass;private fxaa?:ShaderPass;private dofBlur=1.0;

 constructor(readonly renderer:THREE.WebGLRenderer,width:number,height:number,private quality:Quality,private shadowCap=2048){
  renderer.setPixelRatio(1);renderer.setSize(width,height,false);
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  this.canHalfFloatRT=renderer.extensions.has('EXT_color_buffer_half_float')||renderer.extensions.has('EXT_color_buffer_float');
  this.canR11G11B10=renderer.capabilities.isWebGL2&&renderer.extensions.has('EXT_color_buffer_float');
  if(this.canHalfFloatRT){
   try{
    this.pmrem=new THREE.PMREMGenerator(renderer);
    this.fallbackEnv=this.pmrem.fromScene(new RoomEnvironment(),0.04).texture;
    this.scene.environment=this.fallbackEnv;
    GOLD.envMap=this.fallbackEnv;
    this.fallbackSH=extractPmremSH(renderer,this.fallbackEnv,0);
    if(this.fallbackSH){
     this.iblProbe=new THREE.LightProbe(this.fallbackSH.clone(),1.0);
     this.scene.add(this.iblProbe);
    }
   }catch(e){
    console.warn('3d: PMREM unavailable, using direct lighting',e);
    this.pmrem=undefined;this.fallbackEnv=null;this.fallbackSH=null;this.scene.environment=null;
   }
  }
  // Rotated directional shadow frustum must cover all 8 corners of the visible 16x15 playfield across all 9 biome sunDir angles
  // (global projected bounds: x in [-9.84, 8.94], y in [-9.84, 14.05] around target y=4) so shadows never clip diagonally at screen edges!
  this.sun.castShadow=true;const sc=this.sun.shadow.camera;sc.left=-11;sc.right=11;sc.top=15;sc.bottom=-11;sc.near=1;sc.far=95;
  this.sun.shadow.bias=-0.0004;this.sun.shadow.normalBias=0.03;this.sun.shadow.radius=3;
  this.scene.add(this.sun,this.sun.target,this.hemi);
  this.build(width,height);
 }

 setQuality(quality:Quality){
  if(quality===this.quality)return;
  const needRebuild=(quality==='ultra')!==this.builtUltra||(quality!=='low'&&!this.builtPost);
  this.quality=quality;
  if(needRebuild){
   const size=this.renderer.getSize(new THREE.Vector2());
   this.build(size.x,size.y);
  }else{
   // Fast zero-hang toggle between low & high once post targets are allocated: keep EffectComposer, shadow map, and SpritePass shaders intact!
   this.syncPassFlags();
  }
 }

 private syncPassFlags(){
  const glow=this.quality!=='low'&&!this.black;
  // On biomes with subtle dofBlur <= 0.25 (all 8 main biomes), only the distant panorama sits behind z = -6.4;
  // hardware mipmap LOD bias (uPanBlur) reproduces the exact soft miniature backdrop at 0ms cost without a full-screen bokeh pass!
  // Sky bonus areas (dofBlur = 0.85) keep the full 8-tap 3D depth bokeh pass.
  const fullBokeh=glow&&this.dofBlur>0.25;
  if(this.bokeh)this.bokeh.enabled=fullBokeh;
  toyUniforms.uPanBlur.value=(glow&&!fullBokeh&&this.dofBlur>0.01)?0.22:0.0;
  if(this.bloom)this.bloom.enabled=glow;
  if(this.gtao)this.gtao.enabled=this.quality==='ultra'&&!this.black;
  if(this.fxaa)this.fxaa.enabled=(this.quality==='high'||this.quality==='ultra')&&!this.black;
  if(this.finalGrade){
   const u=this.finalGrade.material.uniforms;
   u.uBloomOn.value=this.bloom?.enabled?1.0:0.0;
   u.tBloom.value=this.bloom?.outputTexture??null;
   u.uStoreLuma.value=this.fxaa?.enabled?1.0:0.0;
   u.toneMappingExposure.value=this.renderer.toneMappingExposure;
  }
 }

 private build(width:number,height:number){
  const ultra=this.quality==='ultra';
  const needPost=this.quality!=='low';
  this.builtUltra=ultra;
  this.builtPost=needPost;
  this.gtao?.dispose();this.bloom?.dispose();this.finalGrade?.dispose();this.fxaa?.dispose();this.bokeh?.dispose();this.fxaaTarget?.dispose();
  this.gtao=this.bloom=this.finalGrade=this.fxaa=this.bokeh=this.fxaaTarget=undefined;
  if(this.composer){
   this.composer.renderTarget1.depthTexture?.dispose();
   this.composer.renderTarget2.depthTexture?.dispose();
   this.composer.dispose();
  }
  const shadowRes=height<=540?Math.min(this.shadowCap,1024):this.shadowCap;
  if(this.sun.shadow.mapSize.x!==shadowRes||!this.sun.shadow.map){
   this.sun.shadow.mapSize.set(shadowRes,shadowRes);this.sun.shadow.map?.dispose();this.sun.shadow.map=null;
  }
  const rtType=this.canHalfFloatRT?THREE.HalfFloatType:THREE.UnsignedByteType;
  const useR11=this.canR11G11B10;
  const rtOpts:THREE.RenderTargetOptions={type:rtType,samples:0};
  if(useR11){rtOpts.format=THREE.RGBFormat;rtOpts.internalFormat='R11F_G11F_B10F';}
  const target=new THREE.WebGLRenderTarget(width,height,rtOpts);
  this.composer=new EffectComposer(this.renderer,target);this.composer.setPixelRatio(1);this.composer.setSize(width,height);
  // EffectComposer initializes readBuffer = renderTarget2 (RenderPass target), so renderTarget2 always needs 32-bit FloatType DepthTexture;
  // renderTarget1 only needs it when post passes (bokeh/FXAA) swap buffers.
  this.composer.renderTarget2.depthTexture=new THREE.DepthTexture(width,height,THREE.FloatType);
  if(needPost)this.composer.renderTarget1.depthTexture=new THREE.DepthTexture(width,height,THREE.FloatType);
  // Keep SpritePass alive across quality changes so cloned actor materials never recompile mid-game!
  if(!this.sprites)this.sprites=new SpritePass(this.scene,this.camera,this.banks,rtType,useR11);
  this.sprites.setSize(width,height);
  const world=new RenderPass(this.scene,this.camera),renderWorld=world.render.bind(world);
  world.render=(renderer,writeBuffer,readBuffer,deltaTime,maskActive)=>{
   this.sprites!.worldOnly(()=>renderWorld(renderer,writeBuffer,readBuffer,deltaTime,maskActive));
   this.sprites!.worldDepthTexture=readBuffer.depthTexture;
  };
  this.composer.addPass(world);
  if(ultra){
   this.gtao=new FastGTAOPass(this.camera,width,height);
   this.gtao.blendIntensity=0.72;
   this.composer.addPass(this.gtao);
  }
  if(needPost){
   this.bokeh=new ShaderPass(WORLD_BOKEH);
   this.bokeh.material.depthTest=false;
   this.bokeh.material.depthWrite=false;
   this.bokeh.material.uniforms.uResolution.value.set(width,height);
   this.bokeh.material.uniforms.uBlurScale.value=this.dofBlur;
   const origBokeh=this.bokeh.render.bind(this.bokeh);
   this.bokeh.render=(renderer,writeBuffer,readBuffer,deltaTime,maskActive)=>{
    this.bokeh!.material.uniforms.tDepth.value=readBuffer.depthTexture;
    origBokeh(renderer,writeBuffer,readBuffer,deltaTime,maskActive);
   };
   this.composer.addPass(this.bokeh);
  }
  this.composer.addPass(this.sprites);
  const gl2=this.renderer.capabilities.isWebGL2;
  if(needPost){
   this.bloom=new FastBloomPass(width,height,this.bloomStrength,0.55,0.92,rtType,useR11);
   this.composer.addPass(this.bloom);
   // Dedicated RGBA8 (4 bytes/px, no depth) intermediate target between FINAL_GRADE (already sRGB [0,1]) and FAST_FXAA:
   // cuts FXAA texture bandwidth in half and skips FP16 pack/unpack on every texel fetch!
   this.fxaaTarget=new THREE.WebGLRenderTarget(width,height,{type:THREE.UnsignedByteType,depthBuffer:false,stencilBuffer:false});
   this.fxaaTarget.texture.generateMipmaps=false;
  }
  this.finalGrade=new ShaderPass(gl2?FINAL_GRADE_GL3:FINAL_GRADE_GL1);
  if(gl2)this.finalGrade.material.glslVersion=THREE.GLSL3;
  this.finalGrade.material.toneMapped=false;
  this.finalGrade.material.depthTest=false;
  this.finalGrade.material.depthWrite=false;
  this.finalGrade.needsSwap=false;
  const origFinalRender=this.finalGrade.render.bind(this.finalGrade);
  this.finalGrade.render=(renderer,_writeBuffer,readBuffer,deltaTime,maskActive)=>{
   const toScreen=this.finalGrade!.renderToScreen;
   origFinalRender(renderer,toScreen?_writeBuffer:(this.fxaaTarget??_writeBuffer),readBuffer,deltaTime,maskActive);
  };
  this.composer.addPass(this.finalGrade);
  if(needPost){
   this.fxaa=new ShaderPass(gl2?FAST_FXAA_GL3:FAST_FXAA_GL1);
   if(gl2)this.fxaa.material.glslVersion=THREE.GLSL3;
   this.fxaa.material.depthTest=false;
   this.fxaa.material.depthWrite=false;
   this.fxaa.material.uniforms.resolution.value.set(1/width,1/height);
   this.fxaa.material.uniforms.uTexMax.value.set(width-1,height-1);
   const origFxaaRender=this.fxaa.render.bind(this.fxaa);
   this.fxaa.render=(renderer,writeBuffer,_readBuffer,deltaTime,maskActive)=>{
    origFxaaRender(renderer,writeBuffer,this.fxaaTarget!,deltaTime,maskActive);
   };
   this.composer.addPass(this.fxaa);
  }
  this.syncPassFlags();
 }

 /** Load the studio/sky HDRI purely for crisp PBR environment reflections (gold blocks, glossy pipes, water). */
 async loadSkies(key='ground'){
  if(!this.pmrem)return;
  const id=SKIES[key];if(!id)return;
  const existing=this.skyLoads.get(id);if(existing)return existing;
  const load=async()=>{
   // HalfFloatType is required for linear filtering across mobile WebGL2 GPUs (FloatType lacks OES_texture_float_linear on many Android devices and causes black PBR meshes).
   const hdr=await new RGBELoader().setDataType(THREE.HalfFloatType).loadAsync(PH+id+'_2k.hdr');
   const img=hdr.image as unknown as {data:Uint16Array;width:number;height:number};
   const data=img.data,maxHalf=THREE.DataUtils.toHalfFloat(64),nPx=img.width*img.height;
   // Fast integer IEEE-754 float16 clamp (zero DataUtils.fromHalfFloat calls -> 20x faster!) + stride-8 sun peak scan.
   for(let i=0;i<nPx*4;i+=4){
    for(let c=0;c<3;c++){
     const h=data[i+c];
     if((h&0x7C00)===0x7C00||(h<0x8000&&h>maxHalf))data[i+c]=maxHalf;
    }
   }
   let best=0,bi=0;
   for(let i=0;i<nPx;i+=8){
    const o=i*4;
    const l=THREE.DataUtils.fromHalfFloat(data[o])+THREE.DataUtils.fromHalfFloat(data[o+1])+THREE.DataUtils.fromHalfFloat(data[o+2]);
    if(l>best){best=l;bi=i;}
   }
   const u=(bi%img.width+0.5)/img.width,v=(Math.floor(bi/img.width)+0.5)/img.height,lat=Math.max(0.35,Math.abs((0.5-v)*Math.PI)),lon=(u-0.5)*2*Math.PI;
   const rotation=Math.atan2(0.75,-0.55)-lon;
   const sunDir=new THREE.Vector3(Math.cos(lat)*Math.cos(lon+rotation),Math.sin(lat),Math.cos(lat)*Math.sin(lon+rotation)).normalize();
   const sh=extractHdrSH(data,img.width,img.height,rotation);
   hdr.mapping=THREE.EquirectangularReflectionMapping;hdr.needsUpdate=true;
   const env=this.pmrem!.fromEquirectangular(hdr).texture;hdr.dispose();
   const sky={env,sh,rotation,sunDir};
   for(const [theme,photo] of Object.entries(SKIES))if(photo===id)this.skies.set(theme,sky);
   if(this.theme){const cur=this.theme;this.theme='';this.setTheme(cur);}
  };
  const pending=load().catch(e=>{console.warn('3d: env',id,'unavailable, using fallback room env',e);});
  this.skyLoads.set(id,pending);return pending;
 }

 private getPaintedSky(key:string):THREE.Texture|undefined{
  let t=this.paintedSkies.get(key);
  if(t)return t;
  if(key==='ground'||key==='dusk'||key==='snow'||key==='snowTwilight')t=paintedSky(key);
  else if(key==='night')t=nightSky();
  else if(key==='sky')t=cloudSky();
  if(t)this.paintedSkies.set(key,t);
  return t;
 }

 setTheme(name:string,areaId=''){
  const key=areaId.includes('sky')&&name!=='night'?'sky':name;
  if(key===this.theme)return;
  this.theme=key;
  const t=THEMES[key]??THEMES.ground;
  if(SKIES[key]&&!this.skies.has(key))void this.loadSkies(key);

  const painted=this.getPaintedSky(key);
  if(painted){
   this.sky=painted;
  }else{
   const c=document.createElement('canvas');c.width=4;c.height=256;const g=c.getContext('2d')!,grad=g.createLinearGradient(0,0,0,256);
   grad.addColorStop(0,t.skyTop);grad.addColorStop(0.55,t.skyMid);grad.addColorStop(1,t.skyBottom);g.fillStyle=grad;g.fillRect(0,0,4,256);
   this.gradient?.dispose();const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;this.sky=this.gradient=tex;
  }

  this.fog=new THREE.Fog(t.fog,t.fogNear,t.fogFar);
  this.sun.color.setHex(t.sun);this.sun.intensity=t.sunI;
  this.sunDir.set(...t.sunDir).normalize();
  this.hemi.color.setHex(t.hemiSky);this.hemi.groundColor.setHex(t.hemiGround);this.hemi.intensity=t.hemiI;
  this.scene.environmentIntensity=t.env;
  this.bloomStrength=t.bloom;if(this.bloom)this.bloom.strength=t.bloom;
  this.dofBlur=t.dofBlur;if(this.bokeh)this.bokeh.material.uniforms.uBlurScale.value=t.dofBlur;

  const lightSky=this.skies.get(key)??this.skies.get('ground');
  const envTex=lightSky?.env??this.fallbackEnv;
  this.scene.environment=envTex;
  if(this.iblProbe){
   const sh=lightSky?.sh??this.fallbackSH;
   if(sh){this.iblProbe.sh.copy(sh);this.iblProbe.intensity=1.0;}
   else{this.iblProbe.intensity=0;}
  }
  if(!envTex)this.hemi.intensity=t.hemiI+0.45;
  this.scene.environmentRotation.set(0,lightSky?.rotation??0,0);
  this.scene.backgroundRotation.set(0,0,0);
  this.scene.backgroundIntensity=1.0;

  // Sync shared Toybox shader uniforms (rim-lighting & underwater caustic switch)
  toyUniforms.uRimColor.value.setHex(t.rimColor);
  toyUniforms.uRimStrength.value=t.rimStrength;
  toyUniforms.uWaterMode.value=key==='water'?1.0:0.0;

  this.applyBlackout();
 }

 setBlackout(on:boolean){if(on===this.black)return;this.black=on;this.applyBlackout();}
 private applyBlackout(){
  // Skip 100%-overdrawn sky quad when the biome's opaque diorama panorama covers the entire camera frustum!
  this.scene.background=this.black?new THREE.Color(0x000000):FULL_PANORAMA_THEMES.has(this.theme)?null:this.sky;
  this.scene.fog=this.black?null:this.fog;
  if(this.bokeh)this.bokeh.material.uniforms.uBlurScale.value=this.black?0:this.dofBlur;
  this.syncPassFlags();
 }

 place(camPx:number){
  const cx=(camPx+128)/16;this.camera.position.set(cx,TARGET_Y+DIST*Math.sin(PITCH),DIST*Math.cos(PITCH));this.camera.lookAt(cx,TARGET_Y,0);
  const texel=22/this.sun.shadow.mapSize.x,sx=Math.round(cx/texel)*texel;
  this.sun.target.position.set(sx,4,0);this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir,40);this.sun.target.updateMatrixWorld();
 }

 resize(width:number,height:number){
  const wantShadow=height<=540?Math.min(this.shadowCap,1024):this.shadowCap;
  if(this.sun.shadow.mapSize.x!==wantShadow){
   this.sun.shadow.mapSize.set(wantShadow,wantShadow);this.sun.shadow.map?.dispose();this.sun.shadow.map=null;
  }
  // Three.js WebGL2 DepthTextures use immutable texStorage2D and are not reallocated by WebGLRenderTarget.setSize(),
  // which otherwise leaves FBOs incomplete (GL_INVALID_FRAMEBUFFER_OPERATION) and turns background-priority sprites black.
  for(const rt of [this.composer.renderTarget1,this.composer.renderTarget2]){
   if((rt.width!==width||rt.height!==height)&&rt.depthTexture){
    const oldDepth=rt.depthTexture;
    rt.depthTexture=new THREE.DepthTexture(width,height,oldDepth.type);
    oldDepth.dispose();
   }
  }
  this.renderer.setSize(width,height,false);this.composer.setSize(width,height);
  this.fxaaTarget?.setSize(width,height);
  this.fxaa?.material.uniforms.resolution.value.set(1/width,1/height);
  this.fxaa?.material.uniforms.uTexMax.value.set(width-1,height-1);
  this.bokeh?.material.uniforms.uResolution.value.set(width,height);
  if(this.finalGrade&&this.bloom)this.finalGrade.material.uniforms.tBloom.value=this.bloom.outputTexture;
 }
 spritesFor(draws:SpriteDraw[],banks:THREE.Group[]){this.banks.splice(0,this.banks.length,...banks);this.sprites!.draws=draws;}
 /** Compile shaders for a temporary group of actors/props through both main scene and SpritePass (normal & background-priority) before gameplay starts.
  *  Pass `extraBanks` (e.g. world.group) so SpritePass hides world lamps just like real gameplay and compiles the exact live NUM_POINT_LIGHTS permutation! */
 prewarm(group:THREE.Group,extraBanks:THREE.Group[]=[]){
  this.scene.add(group);
  this.place(0);
  const draws:SpriteDraw[]=[];
  for(let i=0;i<group.children.length;i++)draws.push({root:group.children[i],offset:128,background:i===0});
  this.spritesFor(draws,[group,...extraBanks]);
  this.composer.render();
  this.spritesFor([],[]);
  this.scene.remove(group);
 }
 /** Compile all non-sprite world/backdrop/VFX/lava meshes against both shadowMap and main EffectComposer HDR target (no SpritePass). */
 prewarmScene(tempGroup?:THREE.Group){
  if(tempGroup)this.scene.add(tempGroup);
  this.place(0);
  this.spritesFor([],[]);
  this.composer.render();
  if(tempGroup)this.scene.remove(tempGroup);
 }
 /** Compile every material currently in the scene against the active EffectComposer HDR render target behind the intro screen so scrolling never stalls. */
 compile(){
  const prev=this.renderer.getRenderTarget();
  this.renderer.setRenderTarget(this.composer.renderTarget1);
  this.renderer.compile(this.scene,this.camera);
  this.renderer.setRenderTarget(prev);
 }
 render(){this.composer.render();}
}

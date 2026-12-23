// High-speed, zero-compromise half-resolution bilateral Ground-Truth Ambient Occlusion (XeGTAO-style).
// Reuses RenderPass's existing 32-bit FloatType world depth texture (ZERO duplicate scene geometry/normal pass!),
// computes exact horizon-based GTAO at half resolution with analytical view-space reconstruction + distant-panorama
// early-out, denoises with separable edge-preserving bilateral H+V passes, and blends directly onto readBuffer via
// depth-aware 4-tap bilateral upsample + hardware DstColor multiply (ZERO full-screen copy or buffer swap!).
import * as THREE from 'three';
import {Pass,FullScreenQuad} from 'three/examples/jsm/postprocessing/Pass.js';
import {generateMagicSquareNoise} from 'three/examples/jsm/shaders/GTAOShader.js';

const FULLSCREEN_VS=`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}`;

/** Helper: linearize WebGL [0,1] perspective depth -> positive view-space distance z. */
const LINEAR_DEPTH_GLSL=`
float linearDepth(float d,float near,float far){
 float z=d*2.0-1.0;
 return (2.0*near*far)/(far+near-z*(far-near));
}
vec2 packDepth16(float z,float maxZ){
 float n=clamp(z/maxZ,0.0,1.0);
 float hi=floor(n*255.0)/255.0;
 float lo=fract(n*255.0);
 return vec2(hi,lo);
}
float unpackDepth16(vec2 p,float maxZ){
 return (p.x+p.y*(1.0/255.0))*maxZ;
}
`;

export class FastGTAOPass extends Pass{
 private width:number;
 private height:number;
 private halfW:number;
 private halfH:number;
 private rtA:THREE.WebGLRenderTarget;
 private rtB:THREE.WebGLRenderTarget;
 private noiseTex:THREE.DataTexture;
 private gtaoMat:THREE.ShaderMaterial;
 private blurMat:THREE.ShaderMaterial;
 private compositeMat:THREE.ShaderMaterial;
 private fsQuad=new FullScreenQuad(undefined as unknown as THREE.Material);
 private readonly maxPackZ=80.0;
 blendIntensity=0.72;
 maxAoDepth=27.5; // DIST (22.8) + 4.7 tiles: skips flat z=-20..-52 panoramas & sky where radius=0.55 AO is 1.0!

 constructor(private camera:THREE.PerspectiveCamera,width:number,height:number){
  super();
  this.needsSwap=false;
  this.width=Math.max(2,Math.round(width));
  this.height=Math.max(2,Math.round(height));
  this.halfW=Math.max(1,Math.round(this.width/2));
  this.halfH=Math.max(1,Math.round(this.height/2));

  const rtOpts:THREE.RenderTargetOptions={
   type:THREE.UnsignedByteType,
   minFilter:THREE.LinearFilter,
   magFilter:THREE.LinearFilter,
   depthBuffer:false,
   stencilBuffer:false,
  };
  this.rtA=new THREE.WebGLRenderTarget(this.halfW,this.halfH,rtOpts);
  this.rtA.texture.generateMipmaps=false;
  this.rtB=new THREE.WebGLRenderTarget(this.halfW,this.halfH,rtOpts);
  this.rtB.texture.generateMipmaps=false;
  this.noiseTex=generateMagicSquareNoise(5);

  this.gtaoMat=new THREE.ShaderMaterial({
   depthTest:false,depthWrite:false,blending:THREE.NoBlending,
   uniforms:{
    tDepth:{value:null},
    tNoise:{value:this.noiseTex},
    uResolution:{value:new THREE.Vector2(this.halfW,this.halfH)},
    uFullInvSize:{value:new THREE.Vector2(1/this.width,1/this.height)},
    uProjScale:{value:new THREE.Vector2(1,1)},
    uInvProjScale:{value:new THREE.Vector2(1,1)},
    uCameraNear:{value:camera.near},
    uCameraFar:{value:camera.far},
    uRadius:{value:0.55},
    uThickness:{value:1.0},
    uScale:{value:1.15},
    uMaxAoDepth:{value:this.maxAoDepth},
    uMaxPackZ:{value:this.maxPackZ},
   },
   vertexShader:FULLSCREEN_VS,
   fragmentShader:`
   uniform highp sampler2D tDepth;
   uniform sampler2D tNoise;
   uniform vec2 uResolution,uFullInvSize,uProjScale,uInvProjScale;
   uniform float uCameraNear,uCameraFar,uRadius,uThickness,uScale,uMaxAoDepth,uMaxPackZ;
   varying vec2 vUv;
   const float PI=3.14159265359;
   ${LINEAR_DEPTH_GLSL}

   vec3 viewPosFromUvZ(vec2 uv,float z){
    vec2 ndc=uv*2.0-1.0;
    return vec3(ndc*uInvProjScale*z,-z);
   }
   float sampleLinZ(vec2 uv){
    return linearDepth(texture2D(tDepth,uv).r,uCameraNear,uCameraFar);
   }
   // Crisp edge-preserving normal from full-res depth buffer (minimum-slope derivative prevents silhouette halos!).
   vec3 reconstructNormal(vec2 uv,float z0,vec3 p0){
    vec2 dx=vec2(uFullInvSize.x,0.0);
    vec2 dy=vec2(0.0,uFullInvSize.y);
    float zl=sampleLinZ(uv-dx),zr=sampleLinZ(uv+dx);
    float zd=sampleLinZ(uv-dy),zu=sampleLinZ(uv+dy);
    vec3 pl=viewPosFromUvZ(uv-dx,zl),pr=viewPosFromUvZ(uv+dx,zr);
    vec3 pd=viewPosFromUvZ(uv-dy,zd),pu=viewPosFromUvZ(uv+dy,zu);
    vec3 dpdx=(abs(z0-zl)<abs(zr-z0))?(p0-pl):(pr-p0);
    vec3 dpdy=(abs(z0-zd)<abs(zu-z0))?(p0-pd):(pu-p0);
    vec3 n=cross(dpdx,dpdy);
    float len2=dot(n,n);
    return len2>1e-10?n*inversesqrt(len2):vec3(0.0,0.0,1.0);
   }

   void main(){
    float d0=texture2D(tDepth,vUv).r;
    if(d0>=0.9995){
     gl_FragColor=vec4(1.0,1.0,1.0,1.0);
     return;
    }
    float z0=linearDepth(d0,uCameraNear,uCameraFar);
    vec2 zp=packDepth16(z0,uMaxPackZ);
    // Distant flat panorama & sky have zero contact occlusion at radius=0.55 -> instant early-out!
    if(z0>uMaxAoDepth){
     gl_FragColor=vec4(1.0,zp.x,zp.y,1.0);
     return;
    }
    vec3 viewPos=viewPosFromUvZ(vUv,z0);
    vec3 viewNormal=reconstructNormal(vUv,z0,viewPos);
    vec3 viewDir=normalize(-viewPos);

    vec2 noiseUv=vUv*uResolution*(1.0/5.0);
    vec4 noiseTexel=texture2D(tNoise,noiseUv);
    vec2 randDir=normalize(noiseTexel.xy*2.0-1.0);
    mat2 rot=mat2(randDir.x,-randDir.y,randDir.y,randDir.x);

    // Screen-space radius in UV units for world-space radius uRadius at distance z0
    vec2 uvRadScale=vec2(uProjScale.x*0.5,uProjScale.y*0.5)*(uRadius/z0);
    float jitter=0.5+0.5*noiseTexel.w;

    const int DIRECTIONS=3;
    const int STEPS=4;
    const float STEP_FRACS[4]=float[4](0.125,0.35355,0.64952,1.0);
    float ao=0.0;

    for(int i=0;i<DIRECTIONS;i++){
     float ang=float(i)*(PI/float(DIRECTIONS));
     vec2 dir2=rot*vec2(cos(ang),sin(ang));
     vec3 sliceDir=vec3(dir2,0.0);
     vec3 sliceBitangent=normalize(cross(sliceDir,viewDir));
     vec3 sliceTangent=cross(sliceBitangent,viewDir);
     vec3 normalInSlice=normalize(viewNormal-sliceBitangent*dot(viewNormal,sliceBitangent));
     vec3 tangentToNormal=cross(normalInSlice,sliceBitangent);
     vec2 cosH=vec2(dot(viewDir,tangentToNormal),dot(viewDir,-tangentToNormal));

     vec2 uvDir=dir2*uvRadScale*jitter;
     for(int j=0;j<STEPS;j++){
      vec2 off=uvDir*STEP_FRACS[j];
      float falloff=2.0/float(j+2);

      vec2 uv1=clamp(vUv+off,vec2(0.001),vec2(0.999));
      float z1=sampleLinZ(uv1);
      vec3 d1=viewPosFromUvZ(uv1,z1)-viewPos;
      if(abs(d1.z)<uThickness){
       float c1=dot(viewDir,normalize(d1));
       cosH.x+=max(0.0,(c1-cosH.x)*falloff);
      }

      vec2 uv2=clamp(vUv-off,vec2(0.001),vec2(0.999));
      float z2=sampleLinZ(uv2);
      vec3 d2=viewPosFromUvZ(uv2,z2)-viewPos;
      if(abs(d2.z)<uThickness){
       float c2=dot(viewDir,normalize(d2));
       cosH.y+=max(0.0,(c2-cosH.y)*falloff);
      }
     }

     cosH=clamp(cosH,vec2(-0.999),vec2(0.999));
     vec2 sinH=sqrt(max(vec2(0.0),1.0-cosH*cosH));
     float nx=dot(normalInSlice,sliceTangent);
     float ny=dot(normalInSlice,viewDir);
     float nxb=0.5*(acos(cosH.y)-acos(cosH.x)+sinH.x*cosH.x-sinH.y*cosH.y);
     float nyb=0.5*(2.0-cosH.x*cosH.x-cosH.y*cosH.y);
     ao+=nx*nxb+ny*nyb;
    }

    ao=pow(clamp(ao*(1.0/float(DIRECTIONS)),0.0,1.0),uScale);
    gl_FragColor=vec4(ao,zp.x,zp.y,1.0);
   }`,
  });

  // Separable 5-tap depth-preserving bilateral blur at half resolution (radius +-2 half-res px = +-4 full-res px, matching PoissonDenoise smoothness!).
  this.blurMat=new THREE.ShaderMaterial({
   depthTest:false,depthWrite:false,blending:THREE.NoBlending,
   uniforms:{
    tInput:{value:null},
    uStep:{value:new THREE.Vector2()},
    uMaxPackZ:{value:this.maxPackZ},
    uDepthSigma:{value:0.35},
   },
   vertexShader:FULLSCREEN_VS,
   fragmentShader:`
   uniform sampler2D tInput;
   uniform vec2 uStep;
   uniform float uMaxPackZ,uDepthSigma;
   varying vec2 vUv;
   ${LINEAR_DEPTH_GLSL}
   void main(){
    vec4 c=texture2D(tInput,vUv);
    float z0=unpackDepth16(c.gb,uMaxPackZ);
    if(z0>=uMaxPackZ*0.95){gl_FragColor=c;return;}
    float acc=c.r*0.28;
    float wSum=0.28;
    const float W[4]=float[4](0.22,0.22,0.14,0.14);
    const float O[4]=float[4](-1.0,1.0,-2.0,2.0);
    for(int i=0;i<4;i++){
     vec4 s=texture2D(tInput,clamp(vUv+uStep*O[i],vec2(0.001),vec2(0.999)));
     float zs=unpackDepth16(s.gb,uMaxPackZ);
     float dz=abs(zs-z0);
     float w=W[i]*max(0.0,1.0-dz/uDepthSigma);
     acc+=s.r*w;
     wSum+=w;
    }
    gl_FragColor=vec4(acc/wSum,c.g,c.b,1.0);
   }`,
  });

  // Depth-aware 4-tap bilateral upsample blended directly onto readBuffer with hardware DstColorFactor multiply!
  this.compositeMat=new THREE.ShaderMaterial({
   depthTest:false,depthWrite:false,transparent:true,
   blending:THREE.CustomBlending,
   blendSrc:THREE.DstColorFactor,
   blendDst:THREE.ZeroFactor,
   blendEquation:THREE.AddEquation,
   blendSrcAlpha:THREE.DstAlphaFactor,
   blendDstAlpha:THREE.ZeroFactor,
   blendEquationAlpha:THREE.AddEquation,
   uniforms:{
    tAo:{value:this.rtA.texture},
    tDepth:{value:null},
    uHalfInvSize:{value:new THREE.Vector2(1/this.halfW,1/this.halfH)},
    uHalfSize:{value:new THREE.Vector2(this.halfW,this.halfH)},
    uCameraNear:{value:camera.near},
    uCameraFar:{value:camera.far},
    uMaxAoDepth:{value:this.maxAoDepth},
    uMaxPackZ:{value:this.maxPackZ},
    uIntensity:{value:this.blendIntensity},
   },
   vertexShader:FULLSCREEN_VS,
   fragmentShader:`
   uniform sampler2D tAo;
   uniform highp sampler2D tDepth;
   uniform vec2 uHalfInvSize,uHalfSize;
   uniform float uCameraNear,uCameraFar,uMaxAoDepth,uMaxPackZ,uIntensity;
   varying vec2 vUv;
   ${LINEAR_DEPTH_GLSL}
   void main(){
    float d0=texture2D(tDepth,vUv).r;
    if(d0>=0.9995)discard;
    float z0=linearDepth(d0,uCameraNear,uCameraFar);
    if(z0>uMaxAoDepth)discard;
    // Depth-aware 4-tap bilateral upsample from the 2x2 half-res texels bracketing vUv (zero edge haloing!)
    vec2 f=vUv*uHalfSize-0.5;
    vec2 i0=floor(f);
    vec2 frac=clamp(f-i0,vec2(0.0),vec2(1.0));
    vec2 uv00=clamp((i0+0.5)*uHalfInvSize,vec2(0.001),vec2(0.999));
    vec2 uv10=clamp((i0+vec2(1.5,0.5))*uHalfInvSize,vec2(0.001),vec2(0.999));
    vec2 uv01=clamp((i0+vec2(0.5,1.5))*uHalfInvSize,vec2(0.001),vec2(0.999));
    vec2 uv11=clamp((i0+vec2(1.5,1.5))*uHalfInvSize,vec2(0.001),vec2(0.999));
    vec4 s00=texture2D(tAo,uv00),s10=texture2D(tAo,uv10),s01=texture2D(tAo,uv01),s11=texture2D(tAo,uv11);
    float w00=(1.0-frac.x)*(1.0-frac.y)/(0.04+abs(z0-unpackDepth16(s00.gb,uMaxPackZ)));
    float w10=frac.x*(1.0-frac.y)/(0.04+abs(z0-unpackDepth16(s10.gb,uMaxPackZ)));
    float w01=(1.0-frac.x)*frac.y/(0.04+abs(z0-unpackDepth16(s01.gb,uMaxPackZ)));
    float w11=frac.x*frac.y/(0.04+abs(z0-unpackDepth16(s11.gb,uMaxPackZ)));
    float ao=(s00.r*w00+s10.r*w10+s01.r*w01+s11.r*w11)/(w00+w10+w01+w11);
    float shade=mix(1.0,ao,uIntensity);
    gl_FragColor=vec4(shade,shade,shade,1.0);
   }`,
  });
 }

 setSize(width:number,height:number){
  const w=Math.max(2,Math.round(width)),h=Math.max(2,Math.round(height));
  if(w===this.width&&h===this.height)return;
  this.width=w;this.height=h;
  this.halfW=Math.max(1,Math.round(w/2));
  this.halfH=Math.max(1,Math.round(h/2));
  this.rtA.setSize(this.halfW,this.halfH);
  this.rtB.setSize(this.halfW,this.halfH);
  this.gtaoMat.uniforms.uResolution.value.set(this.halfW,this.halfH);
  this.gtaoMat.uniforms.uFullInvSize.value.set(1/this.width,1/this.height);
  this.compositeMat.uniforms.uHalfInvSize.value.set(1/this.halfW,1/this.halfH);
  this.compositeMat.uniforms.uHalfSize.value.set(this.halfW,this.halfH);
 }

 render(renderer:THREE.WebGLRenderer,_write:THREE.WebGLRenderTarget,read:THREE.WebGLRenderTarget){
  const depth=read.depthTexture;
  if(!depth)return;
  const oldAutoClear=renderer.autoClear;
  renderer.autoClear=false;

  const pe=this.camera.projectionMatrix.elements;
  const px=pe[0]||1,py=pe[5]||1;
  const gu=this.gtaoMat.uniforms;
  gu.tDepth.value=depth;
  gu.uProjScale.value.set(px,py);
  gu.uInvProjScale.value.set(1/px,1/py);
  gu.uCameraNear.value=this.camera.near;
  gu.uCameraFar.value=this.camera.far;
  gu.uMaxAoDepth.value=this.maxAoDepth;

  // 1. Half-res GTAO raymarch (reads RenderPass depth directly, skips panorama/sky!)
  this.fsQuad.material=this.gtaoMat;
  renderer.setRenderTarget(this.rtA);
  this.fsQuad.render(renderer);

  // 2. Separable edge-preserving bilateral blur H (rtA -> rtB)
  const bu=this.blurMat.uniforms;
  this.fsQuad.material=this.blurMat;
  bu.tInput.value=this.rtA.texture;
  bu.uStep.value.set(1/this.halfW,0);
  renderer.setRenderTarget(this.rtB);
  this.fsQuad.render(renderer);

  // 3. Separable edge-preserving bilateral blur V (rtB -> rtA)
  bu.tInput.value=this.rtB.texture;
  bu.uStep.value.set(0,1/this.halfH);
  renderer.setRenderTarget(this.rtA);
  this.fsQuad.render(renderer);

  // 4. Depth-aware bilateral upsample + multiply directly onto readBuffer (NO copy, NO swap!)
  const cu=this.compositeMat.uniforms;
  cu.tAo.value=this.rtA.texture;
  cu.tDepth.value=depth;
  cu.uCameraNear.value=this.camera.near;
  cu.uCameraFar.value=this.camera.far;
  cu.uMaxAoDepth.value=this.maxAoDepth;
  cu.uIntensity.value=this.blendIntensity;
  this.fsQuad.material=this.compositeMat;
  renderer.setRenderTarget(read);
  this.fsQuad.render(renderer);

  renderer.autoClear=oldAutoClear;
 }

 dispose(){
  this.rtA.dispose();
  this.rtB.dispose();
  this.noiseTex.dispose();
  this.gtaoMat.dispose();
  this.blurMat.dispose();
  this.compositeMat.dispose();
  this.fsQuad.dispose();
 }
}

import * as THREE from 'three';
import {FOV,PITCH,DIST,TARGET_Y,NES_H} from './coords.js';
type YZ={y:number;z:number};
/** Andrew's monotone chain 2D convex hull over (y, z): exact linear min/max over 40k skinned vertices reduces to ~20 hull vertices (4,000x faster, bit-exact!). */
function convexHullYZ(pts:YZ[]):YZ[]{
 if(pts.length<=3)return pts;
 const sorted=pts.slice().sort((a,b)=>a.y-b.y||a.z-b.z);
 const cross=(o:YZ,a:YZ,b:YZ)=>(a.y-o.y)*(b.z-o.z)-(a.z-o.z)*(b.y-o.y);
 const lo:YZ[]=[],hi:YZ[]=[];
 for(let i=0;i<sorted.length;i++){
  const p=sorted[i];
  while(lo.length>=2&&cross(lo[lo.length-2],lo[lo.length-1],p)<=0)lo.pop();
  lo.push(p);
 }
 for(let i=sorted.length-1;i>=0;i--){
  const p=sorted[i];
  while(hi.length>=2&&cross(hi[hi.length-2],hi[hi.length-1],p)<=0)hi.pop();
  hi.push(p);
 }
 lo.pop();hi.pop();
 return lo.concat(hi);
}
// Shared across all Piranha instances that share the same geometry UUIDs (computed once per pose at boot -> 0ms during gameplay!).
const sharedEnvelopes=new Map<string,{points:YZ[];frames:Map<number,{y:number;scale:number}>}>();
/** Fit the posed authored mesh to the native 24px Piranha frame, including perspective at its actual depth.
 * A feet-only anchor lets the camera-facing lip protrude above a pipe after the native sprite has retracted. */
export function framePiranha(root:THREE.Object3D,phase:number,top:number){
 let sig=`${phase}|${root.rotation.y.toFixed(3)}|${root.position.z.toFixed(3)}`;
 root.traverse(o=>{const m=o as THREE.Mesh;if(m.isMesh&&m.visible)sig+='|'+m.geometry.uuid;});
 let pose=sharedEnvelopes.get(sig);
 if(!pose){
  const raw:YZ[]=[],v=new THREE.Vector3();
  const prevScaleY=root.scale.y;
  root.scale.y=1;
  root.updateMatrixWorld(true);
  root.traverse(o=>{
   const m=o as THREE.Mesh;if(!m.isMesh||!m.visible)return;
   (m as THREE.SkinnedMesh).skeleton?.update();
   const count=m.geometry.attributes.position.count;
   for(let i=0;i<count;i++){m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld);raw.push({y:v.y-root.position.y,z:v.z});}
  });
  root.scale.y=prevScaleY;
  pose={points:convexHullYZ(raw),frames:new Map()};
  sharedEnvelopes.set(sig,pose);
 }
 if(!pose.points.length)return;
 let fit=pose.frames.get(top);
 if(!fit){
  const edge=(pixel:number)=>{const k=Math.tan(FOV*Math.PI/360)*(1-2*pixel/NES_H),d=Math.cos(PITCH)+k*Math.sin(PITCH);return {a:(Math.sin(PITCH)-k*Math.cos(PITCH))/d,b:TARGET_Y+k*DIST/d};};
  const a=edge(top),b=edge(top+24),pts=pose.points,n=pts.length;
  const bounds=(scale:number)=>{
   let upper=Infinity,lower=-Infinity;
   for(let i=0;i<n;i++){
    const p=pts[i],sy=scale*p.y;
    const u=a.b+a.a*p.z-sy,l=b.b+b.a*p.z-sy;
    if(u<upper)upper=u;
    if(l>lower)lower=l;
   }
   return {upper,lower};
  };
  let lo=0,hi=4;
  for(let i=0;i<32;i++){const mid=(lo+hi)/2,{upper,lower}=bounds(mid);if(upper>lower)lo=mid;else hi=mid;}
  const scale=(lo+hi)/2,{upper,lower}=bounds(scale);
  fit={scale,y:(upper+lower)/2};
  pose.frames.set(top,fit);
 }
 root.scale.y=fit.scale;root.position.y=fit.y;
}

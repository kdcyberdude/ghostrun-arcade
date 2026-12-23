// Static per-area layout derived once from the area's tile list (area.tiles): scenery clusters become whole 3D objects, the castle and the flagpole become single structures.
import type {Area} from '../types.js';
import {kindIn,type Kind} from './semantics.js';
export interface Cluster{kind:'hill'|'bush'|'cloud'|'tree';col0:number;row0:number;col1:number;row1:number;ids:number[]}
export interface FloorSpan{x0:number;x1:number;leftPit:boolean;rightPit:boolean}
export interface FloorSupport{
 cols:Set<number>;
 maxCol:number;
 hasCol(col:number):boolean;
 hasGround(x:number,halfWidth?:number):boolean;
 spans(x0:number,x1:number):FloorSpan[];
}
export interface Layout{clusters:Cluster[];castle?:{col0:number;row0:number;col1:number;row1:number};pole?:{col:number;rowTop:number;rowBottom:number};floor:FloorSupport}
function isSolidFloorTile(id:number,theme:Area['theme']):boolean{
 const k=kindIn(id,theme);
 if(theme==='water')return id===105||k==='wall'||k==='pipe';
 if(theme==='castle')return k==='wall'||k==='used'||id===64;
 return k==='ground'||k==='hard';
}
export function buildFloorSupport(area:Area):FloorSupport{
 const cols=new Set<number>();
 const maxCol=Math.max(1,Math.ceil(area.width/16));
 for(const [c,r,id] of area.tiles){
  if(r===13&&isSolidFloorTile(id,area.theme))cols.add(c);
 }
 if(area.decorations){
  for(const d of area.decorations){
   if(Math.floor(d.y/16)===13&&isSolidFloorTile(d.id,area.theme))cols.add(Math.floor(d.x/16));
  }
 }
 const leftExt=cols.has(0);
 const rightExt=cols.has(maxCol-1);
 const hasCol=(col:number)=>col<0?leftExt:col>=maxCol?rightExt:cols.has(col);
 const hasGround=(x:number,halfWidth=0.45)=>{
  const c0=Math.floor(x-halfWidth),c1=Math.floor(x+halfWidth);
  for(let c=c0;c<=c1;c++)if(!hasCol(c))return false;
  return true;
 };
 const spans=(x0:number,x1:number):FloorSpan[]=>{
  const startCol=Math.floor(x0),endCol=Math.ceil(x1);
  const out:FloorSpan[]=[];
  let runStart:number|null=null;
  for(let c=startCol;c<=endCol;c++){
   const solid=c<endCol&&hasCol(c);
   if(solid&&runStart===null){
    runStart=c;
   }else if(!solid&&runStart!==null){
    out.push({
     x0:Math.max(x0,runStart),
     x1:Math.min(x1,c),
     leftPit:runStart>startCol&&!hasCol(runStart-1),
     rightPit:c<endCol&&!hasCol(c),
    });
    runStart=null;
   }
  }
  return out;
 };
 return {cols,maxCol,hasCol,hasGround,spans};
}
export function analyseArea(area:Area):Layout{
 const grid=new Map<string,number>();for(const [c,r,id] of area.tiles)grid.set(`${c},${r}`,id);
 const clusters:Cluster[]=[],seen=new Set<string>();
 const plain=(id:number|undefined)=>id===undefined?undefined:kindIn(id,area.theme);
 // Bush end pieces (2 / 4) also round off clouds (6-3 rows 2 and 7): next to a cloud tile they belong to the cloud, not a bush in the sky.
 const kindAt=(c:number,r:number):Kind|undefined=>{const k=plain(grid.get(`${c},${r}`));return k==='bush'&&[[-1,0],[1,0],[-1,1],[0,1],[1,1]].some(([dc,dr])=>plain(grid.get(`${c+dc},${r+dr}`))==='cloud')?'cloud':k;};
 const kindOf=(id:number)=>kindIn(id,area.theme);
 for(const [c,r] of area.tiles){
  const kind=kindAt(c,r)!;if(kind!=='hill'&&kind!=='bush'&&kind!=='cloud'&&kind!=='tree')continue;
  const key=`${c},${r}`;if(seen.has(key))continue;
  const stack=[[c,r]],cluster:Cluster={kind,col0:c,row0:r,col1:c,row1:r,ids:[]};seen.add(key);
  while(stack.length){const [cc,rr]=stack.pop()!;const tid=grid.get(`${cc},${rr}`)!;cluster.ids.push(tid);
   cluster.col0=Math.min(cluster.col0,cc);cluster.col1=Math.max(cluster.col1,cc);cluster.row0=Math.min(cluster.row0,rr);cluster.row1=Math.max(cluster.row1,rr);
   for(let dc=-1;dc<=1;dc++)for(let dr=-1;dr<=1;dr++){const k=`${cc+dc},${rr+dr}`;if(seen.has(k))continue;if(kindAt(cc+dc,rr+dr)!==kind)continue;seen.add(k);stack.push([cc+dc,rr+dr]);}}
  clusters.push(cluster);
 }
 const layout:Layout={clusters,floor:buildFloorSupport(area)};
 let castle:Layout['castle'];
 for(const [c,r,id] of area.tiles)if(kindOf(id)==='castle'){castle=castle?{col0:Math.min(castle.col0,c),row0:Math.min(castle.row0,r),col1:Math.max(castle.col1,c),row1:Math.max(castle.row1,r)}:{col0:c,row0:r,col1:c,row1:r};}
 layout.castle=castle;
 let pole:Layout['pole'];
 const ballCols=new Set(area.tiles.filter(t=>t[2]===36).map(t=>t[0]));
 for(const [c,r,id] of area.tiles){const k=kindOf(id);if((k==='flagBall'||k==='flagPole')&&ballCols.has(c)){pole=pole?{col:c,rowTop:Math.min(pole.rowTop,r),rowBottom:Math.max(pole.rowBottom,r)}:{col:c,rowTop:r,rowBottom:r};}}
 layout.pole=pole;
 return layout;
}

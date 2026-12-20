import {finishLoading,loadingError} from './loading.js';
// 3D is the default view: normalize bare URLs and legacy ?view=25d links to ?view=3d; ?view=2d (or ?view=orig) selects 2D.
{const url=new URL(location.href),v=url.searchParams.get('view');if(!v||v==='25d'){url.searchParams.set('view','3d');history.replaceState(null,'',url);}}
// The page loads one version at a time; choosing the other version reloads the page with it.
{const v=new URLSearchParams(location.search).get('view'),is3D=v!=='2d'&&v!=='orig';
 for(const card of document.querySelectorAll<HTMLButtonElement>('.version')){
  const mine=(card.dataset.view==='3d')===is3D;card.setAttribute('aria-checked',String(mine));
  card.addEventListener('click',()=>{if(mine)return;const url=new URL(location.href);url.searchParams.set('view',card.dataset.view==='3d'?'3d':'2d');location.assign(url);});
 }
 const edition=document.querySelector('.edition');
 if(edition)edition.textContent=is3D?'3D VERSION':'2D VERSION';
 const startBtn=document.querySelector<HTMLButtonElement>('#start');
 if(startBtn)startBtn.setAttribute('aria-label',is3D?'Play Super Mario Bros. in 3D':'Play Super Mario Bros. in 2D');
 const meta=document.querySelector('#hero-meta-line');
 if(meta)meta.textContent=is3D?'All 32 classic levels · Same physics · Plays instantly in 4K':'All 32 classic levels · Native pixel art · Plays instantly in your browser';}
try{await import('./main.js');finishLoading();}catch(error){loadingError(error);}
document.querySelector('#retry')?.addEventListener('click',()=>location.reload());

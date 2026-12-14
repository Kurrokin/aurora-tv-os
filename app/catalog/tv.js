// Adapted from Kurrokin/ReWatched 1.0.2 for Aurora's built-in tv menu.
'use strict';
const $=s=>document.querySelector(s);
const app=$('#app'), overlay=$('#overlay'), player=$('#player');
const version='1.0.2';
const domains=['watched.cx','www.watched.cx'];
const paths={
  episodes:'M4 5h16v11H4zM7 20h10',previous:'M5 5v14m14-14-11 7 11 7z',skip:'M19 5v14M5 5l11 7-11 7z',
  mute:'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
  gear:'M9 3l.6-1h4.8l.6 2 2.1.9 1.9-.6 2 3.5-1.5 1.5.5 2.1 2 1v3.2l-2.3.7-1 1.6.4 2-3.4 2-1.6-1.5-2.1.4-1.4 1.2-3.5-1.7.1-2.3-1.7-1.5-2.4-.2-1-4 2-1.2.6-2.1-1.1-1.7 2.5-3.1 2 .6L9 3M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  refresh:'M20 10a8 8 0 1 0-1.7 7M20 4v6h-6',play:'M6 4v16L20 12z',pause:'M8 5v14M16 5v14',search:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0m-2 6 6 6',
  plus:'M12 4v16M4 12h16',check:'M4 12l5 5L20 6',back:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',
  close:'M5 5l14 14M5 19L19 5',globe:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c-5 5-5 15 0 20 5-5 5-15 0-20',
  settings:'M4 6h10m4 0h2M4 12h2m4 0h10M4 18h10m4 0h2M18 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M10 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  trend:'M2 18l7-7 4 4 9-10M15 5h7v7',external:'M14 3h7v7m0-7L10 14M9 5H4v15h15v-5',
  sound:'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6m0-10v.4'
};
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="'+(k==='play'?'currentColor':'none')+'" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>';

const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clean=x=>String(x||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
function load(k,d){try{const value=JSON.parse(localStorage.getItem('aurora.tv.'+k));return Array.isArray(d)?(Array.isArray(value)?value.filter(x=>x&&typeof x==='object'):d):value??d}catch{return d}}
function save(k,v){try{localStorage.setItem('aurora.tv.'+k,JSON.stringify(v))}catch{notify('TV storage is full')}}
const cfg=Object.assign({showFallback:false,showLive:true,theme:'Aurora Liquid Glass',layout:'Watched',showAnime:false,player:'Automatic',episodeLayout:'Classic',bar:'Server & soundtrack',host:domains[0],lang:'dub',size:50,auto:true,autoplay:true,skip:false,titles:'English'},load('preferences',{}));
let refreshTask,foregroundTimer,scanGeneration=0;
let updatesList=load('newTitles',[]),lastSync=load('lastSync',0);
let host=cfg.host, saved=load('saved',[]), historyList=load('recent',[]);
let state={page:'Home'},stack=[],homeData,serial=0,timer,sheetFocus,watch,controlsTimer,ticker;

function notify(msg){clearTimeout(timer);$('#notice').textContent=msg;timer=setTimeout(()=>$('#notice').textContent='',3700)}
async function read(params){
  const result=await frameElement.catalog.read({host,...params});
  if(result.host&&result.host!==host&&domains.includes(result.host)){
    host=result.host;notify('Connected to '+host);
  }
  return result;
}
async function browser(path,hosted=false){
  if(!hosted&&!cfg.showFallback&&!(path==='/live'&&cfg.showLive))return;
  if(!domains.includes(host)||!/^\/(?!\/)/.test(path))return;
  if(!await frameElement.catalog.browser('https://'+host+path))notify('TV browser unavailable');
}
const title=a=>((cfg.titles==='Original'&&a.title?.original)||a.title?.english||a.title?.original||a.title?.native||a.english||'Untitled');
const img=(url,cls='',lazy=false)=>/^https:\/\//.test(url||'')?'<img alt="" class="'+cls+'" '+(lazy?'loading="lazy" ':'')+'src="'+esc(url.replace('/t/p/original/','/t/p/w1280/'))+'">':'';
const cover=a=>a.cover_image?.extra_large||a.cover_image?.large||a.cover||'';
const banner=a=>a.banner_image||a.banner||a.episode?.thumbnail||cover(a);
const epPath=(a,n)=>'/'+a.key.replace('-','/')+(a.format==='Movie'?'':'?s='+(a.season??1)+'&e='+n);
const btn=(action,label,cls='btn',aria='',item=null)=>'<button data-action="'+esc(action)+'" class="'+cls+'" '+(item===null?'':'data-title-index="'+item+'" aria-haspopup="dialog" ')+(aria?'aria-label="'+esc(aria)+'"':'')+'>'+label+'</button>';
const round=(a,k,l)=>btn(a,icon(k),'round',l);
const setting=(a,k,v='')=>btn(a,esc(k)+'<small>'+esc(v)+'</small>'+icon('next'),'setting');
const head=t=>'<div class="kicker">'+esc(t)+'</div>';
const empty=(h,t)=>'<div class="empty"><h2>'+esc(h)+'</h2><p>'+esc(t)+'</p></div>';
const chosen=(a,label,on)=>btn(a,esc(label),'btn chip '+(on?'selected':''));
function visible(items){return (items||[]).filter(x=>cfg.showAnime||!x.anime)}
function header(clear=false){
  const pages=['Home','Movies','Shows',...(cfg.showAnime?['Anime']:[]),...(cfg.showLive?['Live TV']:[]),'Library'];
  return '<header class="'+(clear?'':'solid')+'"><nav>'+round('exitCatalog','back','Back to Aurora')+pages.map(p=>btn('page:'+p,p,state.page===p?'active':'')).join('')+'</nav><div class="tools">'+round('search','search','Search')+round('refresh','refresh','Refresh catalog and episodes')+(cfg.showFallback?round('web','globe','Open Watched website'):'')+round('settings','settings','Settings')+'</div></header>';
}
function compactTitle(a){const {key,title,cover,banner,season_year,format,average_score,episodeCount,season,anime,genres,language,votes}=a;return {key,title,cover,banner,season_year,format,average_score,episodeCount,season,anime,genres,language,votes}}
function services(){
  const providers=(homeData?.providers||[]).filter(x=>cfg.showAnime||x.key!=='crunchyroll');
  return providers.length?'<div class="rail services" aria-label="Streaming services">'+providers.map(x=>btn('provider:'+x.key,img(x.logo,'serviceLogo')+'<span>'+esc(x.name)+'</span>','provider',x.name)).join('')+'</div>':'';
}
function siteHeroMarkup(){
  const a=current(),src=img(banner(a),'art'),onList=saved.some(x=>x.key===a.key);
  const dots=homeData.trending.map((x,i)=>btn('slide:'+i,'',i===(state.slide||0)?'on':'',title(x))).join('');
  const hero='<section class="hero siteHero"><div class="wash">'+src+'</div>'+src+'<div class="shade"></div><div class="copy">'+
    (a.logo?img(a.logo,'wordArt'):'')+'<h1 class="clamp '+(a.logo?'logoFallback':'')+'">'+esc(title(a))+'</h1>'+meta(a)+'<p class="desc">'+esc(clean(a.description))+'</p>'+
    '<div class="actions">'+btn('watch',icon('play')+' Play','btn primary')+'<div class="duo">'+round('save',onList?'check':'plus',onList?'Remove from My list':'Add to My list')+round('details','info','Details')+'</div></div></div>'+
    '<div class="pips">'+btn('rotate',icon(state.paused?'play':'pause'),'rotation','Toggle featured rotation')+dots+'</div></section>';
  return hero;
}
function siteHome(){
  return header(true)+'<main>'+siteHeroMarkup()+services()+rail('Continue watching',continueItems(),true)+rail('New since your last visit',visible(updatesList),true)+homeData.rows.map(r=>rail(r.title,r.items)).join('')+'</main>';
}
setInterval(()=>{
  if(cfg.layout!=='Watched'||state.page!=='Home'||!state.ready||state.paused||hold||document.hidden||watch||overlay.innerHTML||!$('.siteHero')||$('main').scrollTop>0)return;
  const active=document.activeElement;
  if(!active?.matches('.siteHero .primary'))return;
  state.slide=((state.slide||0)+1)%homeData.trending.length;
  const temp=document.createElement('div');temp.innerHTML=siteHeroMarkup();
  $('.siteHero').replaceWith(temp.firstElementChild);focus($('.siteHero .primary'),false);
},10000);
function toggle(a){
  const i=saved.findIndex(o=>o.key===a.key);
  if(i<0)saved.unshift(compactTitle(a));else saved.splice(i,1);
  save('saved',saved);notify(i<0?'Added to My list':'Removed from My list');
  if(current()?.key!==a.key)return;
  const b=$('[data-action="save"]');if(b){b.innerHTML=b.closest('.duo')?icon(i<0?'check':'plus'):saveLabel(a);b.setAttribute('aria-label',i<0?'Remove from My list':'Add to My list')}
}
const saveLabel=a=>saved.some(o=>o.key===a.key)?icon('check')+' In my list':icon('plus')+' My list';
const meta=a=>'<div class="meta">'+[a.average_score?'<b>★ '+(a.average_score/10).toFixed(1)+'</b>':'',esc(a.season_year),esc(a.format),esc((a.genres||[]).slice(0,3).join(' / ')),a.language?'<span class="tag">'+esc(a.language.toUpperCase())+'</span>':''].filter(Boolean).join('<i></i>')+'</div>';
function hero(a,detail=false){
  const name=title(a),resume=historyList.find(o=>o.key===a.key&&!state.ep);
  let desc=clean(a.description);
  if(!detail&&desc.length>160)desc=desc.slice(0,158).replace(/\s+\S*$/,'')+'…';
  const playable=detail?state.data.episodes.some(e=>e.play):a.can_watch;
  return '<section class="hero">'+img(banner(a),'art')+'<div class="shade"></div><div class="copy"><div class="kicker">'+(detail?esc(a.status||'Series'):icon('trend')+' Trending now')+'</div><h1 class="clamp '+(name.length>25?'long':'')+'">'+esc(name)+'</h1>'+meta(a)+'<p class="desc">'+esc(desc)+'</p><div class="actions">'+
  (playable?btn('watch',icon('play')+(resume&&a.format!=='Movie'&&resume.season===a.season?' Play S'+a.season+' E'+resume.n:state.ep&&a.format!=='Movie'?' Play E'+state.ep:' Play'),'btn primary'):'')+btn('save',saveLabel(a))+ (detail?'':btn('details',icon('info')+' Details'))+'</div></div>'+
  (detail?'':'<div class="pips">'+homeData.trending.slice(0,5).map((x,i)=>btn('slide:'+i,'',i===(state.slide||0)?'on':'',title(x))).join('')+'</div>')+'</section>';
}
// Keep the actual card data, including the season, even on shelves with repeated titles.
const titleItems=[];
let menuTitle=null,hold=null,ignoreClickUntil=0;
function titleButton(item,markup,cls){
  return btn('detail:'+item.key,markup,cls,'',titleItems.push(item)-1);
}
function continueItems(){return visible(historyList).filter(x=>!x.hideContinue)}
function titleActions(item){
  const same=x=>x.key===item.key,recent=historyList.find(same),listed=saved.some(same);
  const choice=(key,glyph,label)=>btn('titleMenu:'+key,icon(glyph)+esc(label),'setting titleChoice');
  return choice('open','info','Go to title')+
    choice('list',listed?'check':'plus',listed?'Remove from My list':'Add to My list')+
    (recent?choice('recent','close','Remove from Continue watching/Recently watched'):'');
}
function openTitleMenu(item){
  menuTitle=item;
  const description=[item.format,item.season_year].filter(Boolean).join(' · ');
  const summary='<div class="titleSummary">'+img(cover(item)||banner(item),'menuCover')+
    '<div><h2>'+esc(title(item))+'</h2><small>'+esc(description)+'</small></div></div>';
  sheet('Title options',summary+titleActions(item),'titleMenu:open');
}
function chooseTitleAction(choice){
  const item=menuTitle,origin=sheetFocus;
  if(!item)return;
  const id=item.key,same=x=>x.key===id;
  const adjacent=origin?.nextElementSibling||origin?.previousElementSibling;
  closeSheet();
  if(choice==='open')return navigate('Detail',{id});
  if(choice==='list'){
    toggle(item);
    if(state.page!=='Library'||state.tab)return;
  }else{
    const recent=historyList.find(same);
    if(!recent)return;
    if(choice!=='recent')return;
    historyList=historyList.filter(x=>!same(x));
    save('recent',historyList);
    notify('Removed from Continue watching and Recently watched');
    if(state.page==='Library'&&state.tab!==1)return;
    if(state.page!=='Home'&&state.page!=='Library'&&state.page!=='Detail')return;
  }
  // A deleted card cannot regain focus. Prefer its neighbour or the active tab.
  const target=state.page==='Library'?adjacent?.dataset.action||'tab:'+(state.tab||0):
    origin?.closest('.rail')?adjacent?.dataset.action:origin?.dataset.action;
  render(target);
}
function heldTitle(button){
  if(!button||watch||overlay.innerHTML||!app.contains(button))return;
  if(button.dataset.titleIndex!=null)return titleItems[button.dataset.titleIndex];
  if(button.matches('.hero [data-action="watch"],.hero [data-action="save"],.hero [data-action="details"]'))return current();
}
function cancelHold(){
  if(!hold)return;
  clearTimeout(hold.timer);hold.button.classList.remove('holding');hold=null;
}
function beginHold(button,input){
  const item=heldTitle(button);
  if(!item)return false;
  cancelHold();focus(button,false);
  const h=hold={button,input,opened:false};
  button.classList.add('holding');
  h.timer=setTimeout(()=>{
    if(hold!==h||!button.isConnected||heldTitle(button)!==item)return cancelHold();
    h.opened=true;button.classList.remove('holding');openTitleMenu(item);
  },650);
  return true;
}
document.addEventListener('keyup',e=>{
  if(e.keyCode!==13||hold?.input!=='key')return;
  e.preventDefault();
  const {button,opened}=hold;cancelHold();
  if(!opened&&button.isConnected&&button===document.activeElement)button.click();
});
document.addEventListener('mousedown',e=>{
  if(e.button!==0)return;
  ignoreClickUntil=0;
  if(!hold)beginHold(e.target.closest('button'),'pointer');
});
document.addEventListener('mouseup',()=>{
  if(hold?.input!=='pointer')return;
  if(hold.opened)ignoreClickUntil=Date.now()+500;
  cancelHold();
});
document.addEventListener('mousemove',e=>{
  if(hold?.input==='pointer'&&!hold.opened&&!hold.button.contains(e.target))cancelHold();
});
document.addEventListener('contextmenu',e=>{if(hold||heldTitle(e.target.closest('button')))e.preventDefault()});
document.addEventListener('dragstart',e=>{if(hold)e.preventDefault()});
document.addEventListener('wheel',cancelHold,{passive:true});
document.addEventListener('pointercancel',cancelHold);
window.addEventListener('blur',cancelHold);
function card(a,wide=false){
  const n=a.format==='Movie'?null:a.n;
  return titleButton(a,'<div class="pic">'+img(wide?(a.episode?.thumbnail||banner(a)):cover(a),'',true)+(n?'<span class="ep">S'+esc(a.season??1)+' E'+esc(n)+'</span>':'')+(a.durationSec?'<div class="progress" style="width:'+Math.min(100,a.time*100/a.durationSec)+'%"></div>':'')+'</div><strong>'+esc(title(a))+'</strong><small>'+esc(a.slot||(state.page==='Library'&&a.episodeCount?a.episodeCount+' episodes':'')||[a.format,a.season_year,a.average_score?'★ '+(a.average_score/10).toFixed(1):''].filter(Boolean).join('  ·  '))+'</small>','card'+(wide?' wide':''));
}
const rail=(label,items,wide=false)=>!items?.length?'':'<section class="shelf"><div class="shelf-head"><h2>'+esc(label)+'</h2><small>'+items.length+(items.length===1?' title':' titles')+'</small></div><div class="rail">'+items.map(x=>card(x,wide)).join('')+'</div></section>';
const grid=items=>'<div class="grid">'+items.map(x=>card(x)).join('')+'</div>';
function current(){return state.page==='Detail'?state.data.title:homeData?.trending[state.slide||0]}
function home(){
  const d=homeData;
  if(cfg.layout==='Watched')return siteHome();
  if(['Netflix','Prime Video','Apple TV'].includes(cfg.layout))return streamingHome(d);
  if(cfg.layout==='Gallery'){
    const names=['Featured','TV shows','Movies','Top rated'],tab=state.tab||0;
    return header()+'<main class="wrap"><h1>Browse titles</h1><div class="actions">'+names.map((t,i)=>chosen('tab:'+i,t,i===tab)).join('')+'</div>'+grid([d.trending,d.latest_aired,d.new_on_site,d.upcoming][tab])+'</main>';
  }
  if(cfg.layout==='Spotlight'){
    const items=[...d.trending,...d.latest_aired,...d.new_on_site,...d.upcoming],a=items[state.preview||0]||items[0];
    return header()+'<div class="split"><section id="preview">'+preview(a)+'</section><section class="list">'+items.map((x,i)=>titleButton(x,img(x.episode?.thumbnail||banner(x),'',true)+'<span><b class="clamp">'+esc(title(x))+'</b><small>'+esc(x.episode?'Episode '+x.episode.episode_number:(x.genres||[]).join(' · '))+'</small></span>'+icon('next'),'line preview-'+i)).join('')+'</section></div>';
  }
  return header(true)+'<main>'+hero(current())+rail('Continue watching',continueItems(),true)+rail('New since your last visit',visible(updatesList),true)+rail('Top shows this week',d.latest_aired,true)+rail('Trending now',d.trending)+rail('Movies of the week',d.new_on_site)+rail('Top rated',d.upcoming)+'</main>';
}
function streamingHome(d){
  const continuing=continueItems(),heroView=hero(current()),recent=rail('Continue watching',continuing,true),fresh=rail('New releases',visible(updatesList),true);
  const ranked=()=>'<section class="shelf"><div class="shelf-head"><h2>Top 10 movies this week</h2></div><div class="rail ranked">'+d.new_on_site.slice(0,10).map((x,i)=>'<div class="rankItem"><b>'+(i+1)+'</b>'+card(x)+'</div>').join('')+'</div></section>';
  if(cfg.layout==='Netflix')return header(true)+'<main>'+heroView+recent+ranked()+fresh+rail('Just added',d.new_on_site)+rail('Top shows this week',d.latest_aired,true)+rail('Top rated',d.upcoming)+'</main>';
  if(cfg.layout==='Prime Video'){
    const tabs=['For you','TV series','Movies','Top rated','New releases'];
    return header()+'<main class="hub"><div class="channels">'+tabs.map((t,i)=>chosen('channel:'+i,t,i===0)).join('')+'</div>'+heroView+recent+fresh+rail('Top shows this week',d.latest_aired,true)+rail('Popular series',d.trending,true)+rail('Recently added',d.new_on_site)+rail('Top rated',d.upcoming)+'</main>';
  }
  return '<div class="sideHome">'+header(true)+'<main>'+heroView+rail(continuing.length?'Up next':'Up next · Shows',continuing.length?continuing:d.latest_aired,true)+fresh+rail('Top picks',d.trending,true)+rail('Movies of the week',d.new_on_site)+rail('Top rated',d.upcoming)+'</main></div>';
}
const preview=a=>img(cover(a),'poster')+'<h2 class="clamp">'+esc(title(a))+'</h2>'+meta(a)+'<p class="clamp">'+esc(clean(a.description))+'</p>';
function episodeButton(e){
  const tag=e.runtime?e.runtime+' min':e.date||'';
  const number=esc(e.n),name=e.t||'Episode '+e.n;
  return btn('episode:'+e.n,'<b>'+number+'</b><span>'+esc(name)+'</span><small>'+esc(tag)+'</small>'+icon(e.play?'play':'external'),'line',['Episode '+e.n,e.t,tag].filter(Boolean).join(' · '));
}
function details(){
  const {title:a,episodes:eps,seasons}=state.data, start=state.start||0;
  const related=rail('More like this',a.relations);
  const credits=a.cast?.length?'<p class="cast"><b>Cast</b> &nbsp;'+esc(a.cast.join(' · '))+'</p>':'';
  if(a.format==='Movie')return header(true)+'<main class="detail">'+hero(a,true)+'<section class="episodes">'+credits+(cfg.showFallback?'<div class="actions">'+btn('web',icon('external')+' Open in browser','btn chip')+'</div>':'')+'</section>'+related+'</main>';
  const groups=eps.length>24?'<div class="actions">'+btn('chunk:-1',icon('back'),'round','Previous episodes')+btn('ranges',(start+1)+' – '+Math.min(start+24,eps.length),'btn chip')+btn('chunk:1',icon('next'),'round','Next episodes')+'</div>':'';
  return header(true)+'<main class="detail">'+hero(a,true)+'<section class="episodes"><div class="row"><h2>Episodes <small> &nbsp;'+eps.length+'</small></h2>'+groups+btn('seasons',a.season===0?'Specials':'Season '+a.season,'btn chip')+'</div>'+
    (eps.length?'<div class="list episode'+esc(cfg.episodeLayout)+'">'+eps.slice(start,start+24).map(episodeButton).join('')+'</div>':'<p>No episodes available yet.</p>') +credits+(cfg.showFallback?'<div class="actions">'+btn('web',icon('external')+' Open in browser','btn chip')+'</div>':'')+'</section>'+related+'</main>';
}
let index=new Map(),animeData;
remember(load('titles',[]));
function remember(items){
  for(const x of items)if(x?.key){index.delete(x.key);index.set(x.key,x)}
  while(index.size>1400)index.delete(index.keys().next().value);
  save('titles',Array.from(index.values(),compactTitle));
}
function localResults(f={},offset=0){
  const q=(f.q||'').trim().toLowerCase();
  let list=visible([...index.values()]).filter(a=>(!q||[a.title.english,a.title.original].some(t=>t?.toLowerCase().includes(q)))&&
    (!f.genre||a.genres?.includes(f.genre))&&(!f.year||String(a.season_year)===String(f.year))&&(!f.format||a.format===f.format));
  if(f.sort==='Top rated')list.sort((a,b)=>b.average_score-a.average_score);
  if(f.sort==='Most votes')list.sort((a,b)=>(b.votes||0)-(a.votes||0));
  if(f.sort==='Newest')list.sort((a,b)=>Number(b.season_year)-Number(a.season_year));
  return {results:list.slice(offset,offset+35),total:list.length};
}
function discover(){
  const f=state.filters||{},d=state.data,offset=state.offset||0;
  return '<h1>Search catalog</h1><div class="actions"><input id="query" maxlength="90" type="search" placeholder="Movies and series" aria-label="Search titles" value="'+esc(f.q||'')+'">'+btn('submit',icon('search')+' Search','btn primary')+btn('filters',icon('settings')+' Filters')+btn('random','Surprise me')+btn('reset','Reset')+'</div>'+
    '<p>'+d.total+' matches in titles loaded on this TV &nbsp; '+esc(Object.values(f).filter(Boolean).join(' · '))+'</p>'+grid(d.results)+'<div class="actions">'+(offset?btn('prev','Previous'):'')+(d.total>offset+d.results.length?btn('next','Next page'):'')+(cfg.showFallback?btn('web','Browse all titles on Watched '+icon('external'),'btn chip'):'')+'</div>';
}
function content(){
  const p=state.page,d=state.data;
  if(p==='Home')return home();
  if(p==='Detail')return details();
  if(p==='Anime')return header()+'<main class="wrap"><h1>Anime</h1>'+d.rows.map(r=>rail(r.title,r.items)).join('')+'</main>';
  let body='<h1>'+esc(p)+'</h1>';
  if(p==='Discover')body=discover();
  if(['Movies','Shows','Provider'].includes(p)){
    const f=state.filters||{};
    body='<h1>'+esc(state.label||p)+'</h1><div class="actions">'+btn('random',icon('trend')+' Random','btn primary')+
      ['genre','year','sort'].map(k=>btn('filter:'+k,esc(f[k]||({genre:'All genres',year:'All years',sort:'Popular'})[k]),'btn chip')).join('')+
      btn('providers','Providers','btn chip')+btn('reset','Reset','btn chip')+'</div>'+grid(d.results);
  }
  if(p==='Schedule')body+='<p>Recent and upcoming episodes from saved and recently watched series</p>'+grid(d.items)+(d.items.length?'':empty('No dated episodes','Save a show to add it to the schedule.'));
  if(p==='Library'){
    const list=visible(state.tab===2?updatesList:state.tab?historyList:saved);
    body+='<div class="actions">'+chosen('tab:0','My list',!state.tab)+chosen('tab:1','Recently watched',state.tab===1)+chosen('tab:2','New releases',state.tab===2)+(state.tab===1&&list.length?btn('clear','Clear history','btn chip'):'')+'</div>'+(list.length?grid(list):empty(state.tab===2?'You’re up to date':state.tab?'No history yet':'Save a title for later',state.tab===2?'Refresh to check for new titles and episodes.':state.tab?'Movies and episodes you open will appear here.':'Choose + on a title to save it here.'));
  }

  return header()+'<main class="wrap">'+body+'</main>';
}
function focus(el,scroll=true){
  if(!el)return;
  el.focus({preventScroll:true});
  if(!scroll)return;
  const r=el.getBoundingClientRect(),m=el.closest('main'),rail=el.closest('.rail');
  if(rail){const side=innerWidth*.046,left=rail.getBoundingClientRect().left+side;if(r.left<left)rail.scrollLeft+=r.left-left;if(r.right>innerWidth-side)rail.scrollLeft+=r.right-innerWidth+side}
  if(m){
    if(el.closest('.hero'))m.scrollTop=0;
    else if(el.closest('.episodes .row'))m.scrollTop=Math.max(0,m.scrollTop+r.top-innerHeight*.22);
    else if(el.closest('.episodes .list')){
      const row=$('.episodes .row'),top=$('header').offsetHeight+row.offsetHeight+innerWidth*.006;
      if(r.top<top||r.bottom>innerHeight*.96){
        // Align the first visible row under the pinned range and audio controls.
        let first=el;
        while(first.previousElementSibling&&r.bottom-first.previousElementSibling.getBoundingClientRect().top<innerHeight*.73-top)first=first.previousElementSibling;
        m.scrollTop+=first.getBoundingClientRect().top-top;
      }
    }
    else if(r.bottom>innerHeight*.95||r.top<innerHeight*.13)m.scrollTop+=r.top+r.height/2-innerHeight*.54;
  }else if(!el.closest('header'))el.scrollIntoView({block:'nearest',inline:'nearest'});
  if(el.closest('header')&&$('main'))$('main').scrollTop=0;
}
function render(target){
  titleItems.length=0;
  document.body.className=(cfg.theme==='Aurora Liquid Glass'?'glass aurora':cfg.theme==='Liquid Glass'?'glass':'')+' '+({Watched:'site',Netflix:'theater','Prime Video':'prime','Apple TV':'lounge'}[cfg.layout]||'');
  app.innerHTML=content();
  const detail=$('main.detail');
  if(detail){
    const nav=$('header'),episodes=$('.episodes');
    detail.addEventListener('scroll',()=>nav.classList.toggle('solid',episodes.getBoundingClientRect().top<=nav.offsetHeight+1),{passive:true});
  }
  const sel=target&&Array.from(app.querySelectorAll('button')).find(b=>b.dataset.action===target);
  focus(sel||app.querySelector('main .primary,main button,.split button,main input')||app.querySelector('button'),!!sel);
}
function acceptCatalog(data){
  const find=rx=>data.rows.find(r=>rx.test(r.title))?.items||[];
  data.latest_aired=find(/shows of the week/i);data.new_on_site=find(/movies of the week/i);data.upcoming=find(/^top rated$/i);
  if(!data.latest_aired.length)data.latest_aired=data.rows.flatMap(r=>r.items).filter(x=>x.format==='Series');
  if(!data.new_on_site.length)data.new_on_site=data.rows.flatMap(r=>r.items).filter(x=>x.format==='Movie');
  remember([...saved,...historyList,...data.trending,...data.rows.flatMap(r=>r.items)]);
  if(state.page==='Home'&&state.slide>=data.trending.length)state.slide=0;
  const prior=homeData||load('catalog',null);
  updatesList=[];
  if(prior){
    const known=new Set([...(prior.latest_aired||[]),...(prior.new_on_site||[])].map(a=>a.key));
    for(const a of [...(data.latest_aired||[]),...(data.new_on_site||[])]){
      if(!known.has(a.key)&&!updatesList.some(x=>x.key===a.key))updatesList.push(a);
    }
  }
  homeData=data;lastSync=Date.now();
  save('catalog',data);save('lastSync',lastSync);save('newTitles',updatesList);
}
function rerenderPreservingFocus(){
  if(watch||hold||overlay.innerHTML||!state.ready||document.activeElement?.tagName==='INPUT')return;
  const main=$('main'),top=main?.scrollTop||0,active=document.activeElement?.dataset.action;
  render(active);
  if(!active&&$('main'))$('main').scrollTop=top;
}
async function scanLibrary(){
  const generation=++scanGeneration;
  const items=[...new Map([...saved,...historyList].map(x=>[x.key,x])).values()];
  let changed=false;
  // One request at a time so playback and navigation retain priority.
  for(const item of visible(items).filter(x=>x.format==='Series')){
    if(generation!==scanGeneration||document.hidden||watch)break;
    try{
      const fresh=await read({kind:'counts',id:item.key,single:true});
      if(generation!==scanGeneration)return;
      if(fresh.episodeCount>(item.episodeCount||0)){
        if(!updatesList.some(x=>x.key===item.key))updatesList.push({...item,episodeCount:fresh.episodeCount});
        changed=true;
      }
      for(const a of [...saved,...historyList])if(a.key===item.key){
        a.episodeCount=fresh.episodeCount??a.episodeCount;
      }
    }catch{/* An unavailable title never erases the saved entry. */}
  }
  if(generation!==scanGeneration)return;
  save('saved',saved);save('recent',historyList);save('newTitles',updatesList);
  if(changed&&['Home','Library'].includes(state.page))rerenderPreservingFocus();
}
async function refreshCatalog(manual=false){
  if(refreshTask)return refreshTask;
  if(!state.ready)return navigate('Home',{refresh:true},'root');
  const before=state,at=serial;
  if(manual)notify('Checking for new titles and episodes…');
  const refreshButton=app.querySelector('[data-action="refresh"]');
  refreshButton?.classList.add('busy');
  refreshTask=(async()=>{
    try{
      const data=await read({kind:'home'});
      if(at!==serial&&state.page==='Home'&&state!==before)return;
      acceptCatalog(data);
      const scan=scanLibrary();
      if(before===state){
        const p=state.page;
        if(p!=='Home'&&!watch){
          const live=await pageData(p,{...state,season:state.data?.title?.season});
          if(state===before&&live)state.data=live;
        }
        if(before===state)rerenderPreservingFocus();
      }
      await scan;
      if(manual||updatesList.length)notify(updatesList.length?updatesList.length+' new or updated in Library':'Catalog and episodes refreshed');
    }catch(e){notify('Refresh incomplete. Keeping the last available titles.')}
    finally{refreshButton?.classList.remove('busy');refreshTask=null}
  })();
  return refreshTask;
}
function onForeground(){
  if(watch)showControls();
  clearTimeout(foregroundTimer);
  foregroundTimer=setTimeout(()=>{if(!document.hidden&&state.ready&&!watch)refreshCatalog()},250);
}
function loading(){
  if(state.page==='Home'&&!homeData){
    if(!app.querySelector('.startup'))app.innerHTML='<div class="startup" role="status" aria-label="Loading"><div class="spinner"></div></div>';
    return;
  }
  app.innerHTML=header()+'<div class="center"><div class="spinner" role="status" aria-label="Loading"></div></div>';
  focus(app.querySelector('.active')||app.querySelector('button'));

}
async function pageData(page,extra){
  if(page==='Home')return read({kind:'home'});
  if(page==='Detail'){
    const known=historyList.find(x=>x.key===extra.id)||index.get(extra.id);
    const season=extra.season??known?.season;
    const data=await read({kind:'detail',id:extra.id,season});
    data.title.anime=!!known?.anime;
    remember([data.title,...data.title.relations]);
    return data;
  }
  if(page==='Anime'&&cfg.showAnime){
    animeData=await read({kind:'anime'});remember(animeData.rows.flatMap(r=>r.items));return animeData;
  }
  if(['Movies','Shows','Provider'].includes(page)){
    const d=await read({kind:page.toLowerCase(),provider:extra.provider,...extra.filters});remember(d.results);return d;
  }
  if(page==='Schedule'){
    const items=[],seen=new Set();
    for(const a of visible([...historyList,...saved]).filter(x=>x.format==='Series')){
      if(seen.has(a.key))continue;
      seen.add(a.key);
      if(state.page!=='Schedule')break;
      try{
        const d=await read({kind:'detail',id:a.key,season:a.season,single:true});
        for(const e of d.episodes.filter(x=>x.date))items.push({...compactTitle(d.title),n:e.n,slot:e.date+' · S'+d.title.season+' E'+e.n});
      }catch{}
    }
    return {items:items.sort((a,b)=>b.slot.localeCompare(a.slot)).slice(0,140)};
  }
  if(page==='Discover')return localResults(extra.filters,extra.offset);
}
async function navigate(page,extra={},mode='push'){
  closeSheet();
  if(page==='Anime'&&!cfg.showAnime)page='Home';
  if(mode==='push'&&state.ready){state.focus=document.activeElement?.dataset.action;stack.push(state);if(stack.length>15)stack.shift()}
  if(mode==='root')stack=[];
  const id=++serial;
  state={...extra,page,ready:false};
  try{
    if(page!=='Home'||!homeData||extra.refresh){
      if(!['Library','Discover'].includes(page))loading();
      const data=await pageData(page,extra);
      if(id!==serial)return;
      if(page==='Home'){acceptCatalog(data);scanLibrary()}
      else state.data=data;
      if(page==='Detail'){
        const a=data.title;
        const n=extra.ep||historyList.find(x=>x.key===a.key&&x.season===a.season)?.n||1;
        state.start=Math.max(0,Math.floor(data.episodes.findIndex(e=>e.n===n)/24)*24);
      }
    }
    state.ready=true;render();
    if(extra.search)focus($('#query'));
    if(extra.play)startEpisode(extra.ep||resumeNumber());
  }catch(e){
    if(id!==serial)return;
    if(page==='Home'&&(homeData=load('catalog',null))&&Array.isArray(homeData.trending)&&homeData.trending.length&&Array.isArray(homeData.rows)){remember([...homeData.trending,...homeData.rows.flatMap(r=>r.items),...saved,...historyList]);state.ready=true;render();notify('Showing saved titles. Check your connection.');return}
    state.failure=e.message;loadError();

  }
}


function loadError(){
  app.innerHTML=header()+'<div class="center"><h2>Couldn’t load '+esc(state.page)+'</h2><p>'+esc(state.failure)+'</p><div class="actions">'+btn('retry','Try again','btn primary')+btn('domains','Change domain')+(cfg.showFallback?btn('web','Open in browser'):'')+'</div></div>';
  focus(app.querySelector('.primary'));
}
function sheet(name,html,focusAction){
  if(!overlay.innerHTML)sheetFocus=document.activeElement;
  overlay.innerHTML='<section class="sheet" role="dialog" aria-label="'+esc(name)+'"><div class="row"><h1>'+esc(name)+'</h1>'+round('close','close','Close')+'</div>'+html+'</section>';
  focus([...overlay.querySelectorAll('button')].find(b=>b.dataset.action===focusAction)||overlay.querySelector('.setting')||overlay.querySelector('button'));
}
function closeSheet(){
  menuTitle=null;
  if(!overlay.innerHTML)return;
  overlay.innerHTML='';if(sheetFocus?.isConnected)focus(sheetFocus);sheetFocus=null;
}
let expanded='';
function settings(sel,open){
  expanded=open??(sel?expanded:'');
  const toggleLabel=k=>cfg[k]?'On':'Off';
  const groups=[
    ['Appearance',cfg.layout+' · '+cfg.theme,setting('layout','Home layout',cfg.layout)+setting('showAnime','Show Anime',toggleLabel('showAnime'))+setting('showLive','Show Live TV',toggleLabel('showLive'))+setting('episodeLayout','Episode layout',cfg.episodeLayout)+setting('bar','Playback bar',cfg.bar)+setting('theme','Theme',cfg.theme)+setting('titles','Title language',cfg.titles)],
    ['Playback',cfg.showFallback?cfg.player:'Automatic',(cfg.showFallback?setting('player','Open playback in',cfg.player):'')+'<p>Watched controls playback on hosted pages. These preferences apply to direct video.</p>'+setting('audio','Soundtrack',cfg.lang==='dub'?'English':'Original')+setting('size','Subtitle size',cfg.size+'%')+setting('autoplay','Auto play',toggleLabel('autoplay'))+setting('auto','Auto next episode',toggleLabel('auto'))+setting('skip','Skip intro & outro',toggleLabel('skip'))],
    ['Browse','Catalog',setting('page:Schedule','My schedule')+setting('providers','Streaming services')],
    ['Connection',host,setting('showFallback','Show website fallback',toggleLabel('showFallback'))+setting('domains','Watched domain',host)+setting('refresh','Refresh catalog',lastSync?new Date(lastSync).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'')+(cfg.showFallback?setting('web','Open website'):'')],
    ['About','Version '+version,'<p>ReWatched is built into Aurora. Updates come with the launcher. Your library stays on this TV.</p>']
  ];
  const items=groups.map(([name,summary,content])=>{
    const on=expanded===name;
    return '<div class="group '+(on?'expanded':'')+'"><button aria-expanded="'+on+'" class="setting category" data-action="section:'+name+'"><span>'+name+'<small>'+esc(summary)+'</small></span>'+icon('next')+'</button>'+(on?'<div class="subSettings">'+content+'</div>':'')+'</div>';
  }).join('');
  sheet('Settings',items,sel||'section:'+(open||'Appearance'));
}
function options(name,key,items,value){
  sheet(name,items.map((v,i)=>btn(key+':'+i,esc(v||'Any')+(value===v?icon('check'):''),'setting '+(value===v?'selected':''))).join(''),key+':'+Math.max(0,items.indexOf(value)));
}
const choices={episodeLayout:['Classic','List','Grid'],bar:['Server & soundtrack','Server only','Soundtrack only','Hide both'],player:['Automatic','TV browser'],layout:['Watched','Cinema','Gallery','Spotlight','Netflix','Prime Video','Apple TV'],theme:['Midnight','Liquid Glass','Aurora Liquid Glass'],titles:['English','Original'],lang:['English','Original audio'],size:[50,75,90,100,110,125,150,175,200]};
const filters={format:['','Movie','Series'],genre:['','Action','Adventure','Animation','Comedy','Crime','Documentary','Drama','Family','Fantasy','Horror','Mystery','Romance','Science Fiction','Thriller','Western','Action & Adventure','Sci-Fi & Fantasy','Reality'],year:['',...Array.from({length:90},(_,i)=>String(new Date().getFullYear()-i))],sort:['','Top rated','Most votes','Newest']};
function filterSheet(){
  state.filters={...state.filters,q:$('#query').value.trim()};
  sheet('Filters',Object.keys(filters).map(k=>setting('filter:'+k,k[0].toUpperCase()+k.slice(1),state.filters[k]||'Any')).join('')+'<div class="actions">'+btn('submit','Show results','btn primary')+btn('reset','Reset')+'</div>');
}
const stamp=n=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');
function resumeNumber(){
  const a=current();
  return state.ep||historyList.find(x=>x.key===a.key&&x.season===a.season)?.n||state.data?.episodes?.find(e=>e.play)?.n||1;
}
function send(command,value){
  const video=player.querySelector('video');
  if(!video)return;
  if(command==='play')video.play().catch(()=>{if(watch)notify('Press Play to start playback')});
  if(command==='pause')video.pause();
  if(command==='seek')video.currentTime=value;
  if(command==='mute'||command==='unmute')video.muted=command==='mute';
}
function storeProgress(){
  if(!watch||!(watch.time>0))return;
  state.ep=null;
  const {a,n,time,durationSec}=watch;
  historyList=[{...compactTitle(a),n,time,durationSec},...historyList.filter(x=>x.key!==a.key)].slice(0,36);
  save('recent',historyList);
}
function disposePlayer(){
  ++serial;storeProgress();clearTimeout(controlsTimer);clearInterval(ticker);watch=null;
  player.className='';player.innerHTML='';
}
function endPlayer(){
  const number=watch?.n;
  disposePlayer();
  if(state.page==='Detail'&&state.ready){
    const index=state.data.episodes.findIndex(e=>e.n===number);
    state.start=Math.max(0,Math.floor(index/24)*24);
    render('episode:'+number);
    app.classList.add('returned');setTimeout(()=>app.classList.remove('returned'),320);
  }
}
function confirmStop(){
  if(!watch||watch.closing)return;
  if(!player.querySelector('video')||player.querySelector('.transitionView:not(.leaving)'))return endPlayer();
  watch.closing={play:watch.playing};
  send('pause');clearTimeout(controlsTimer);
  player.insertAdjacentHTML('beforeend','<div class="confirmPlayer"><section role="dialog" aria-label="Leave episode"><h2>Leave this episode?</h2><p>Episode '+watch.n+' · '+stamp(watch.time)+' watched</p><div class="actions">'+btn('stay',icon('play')+' Stay','btn primary')+btn('leave','Back to episodes')+'</div></section></div>');
  focus(player.querySelector('[data-action="stay"]'),false);
}
function stay(){
  const resume=watch.closing.play;
  watch.closing=null;$('.confirmPlayer')?.remove();
  if(resume)send('play');
  focusTimeline();showControls();
}
function focusTimeline(){
  if(watch){watch.row='timeline';focus(player.querySelector('.track'),false)}
}
function hideControls(){
  const bar=player.querySelector('.controls');
  if(!bar)return;
  clearTimeout(controlsTimer);
  bar.classList.add('hide');player.classList.add('quiet');clearPreview();focusTimeline();
}
function togglePlayerMenu(){ if(watch.quality)finishQuality();else openPlayerSettings(); }
let greenPress;
function cancelGreen(){
  if(greenPress)clearTimeout(greenPress.timer);
  greenPress=null;
}
function releaseGreen(ev){
  if(!greenPress||(ev.keyCode!==404&&ev.key!=='ColorF1Green'))return;
  const press=greenPress;
  cancelGreen();
  if(press.long||!watch||watch!==press.owner||watch.quality||watch.settings||watch.closing||overlay.innerHTML)return;
  const bar=player.querySelector('.controls');
  if(bar?.classList.contains('hide'))showControls();else if(bar)hideControls();
}
document.addEventListener('keyup',releaseGreen);
window.addEventListener('blur',cancelGreen);
document.addEventListener('visibilitychange',cancelGreen);
function remoteColor(ev){
  const key=ev.keyCode||({ColorF1Green:404,ColorF2Yellow:405,ColorF3Blue:406})[ev.key];
  if(!watch||![404,405,406].includes(key))return false;
  ev.preventDefault();
  if(ev.repeat||watch.closing||watch.reloading)return true;
  if(!player.querySelector('.controls')||player.querySelector('.transitionView:not(.leaving)'))return true;
  if(key===404){
    if(greenPress)return true;
    const press=greenPress={owner:watch,long:false};
    press.timer=setTimeout(()=>{
      if(press!==greenPress||watch!==press.owner||watch.closing||watch.reloading)return;
      press.long=true;
      togglePlayerMenu();
    },650);
  }else if(!watch.quality&&!watch.settings&&!overlay.innerHTML){
    if(key===405)swapSoundtrack();else toggleCaptions();
  }
  return true;
}
function showControls(){
  const c=player.querySelector('.controls');
  if(!watch||!c||watch.quality||watch.closing)return;
  c.classList.remove('hide');player.classList.remove('quiet');
  if(!player.contains(document.activeElement))focusTimeline();
  clearTimeout(controlsTimer);
  controlsTimer=setTimeout(()=>{
    if(watch?.playing&&!watch.quality&&!watch.closing){
      hideControls();
    }
  },4700);
}
function timeline(){
  return '<button type="button" class="track" data-action="timeline" role="slider" aria-label="Seek through episode" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" aria-disabled="true">'+
    '<span class="groove"><span id="elapsed"></span><span class="hoverLine"></span></span><span class="timeTip"></span></button>';
}
function drawTime(seconds){
  const bar=player.querySelector('.track');
  if(!bar||!watch?.durationSec)return;
  const total=watch.durationSec;
  $('#clock').textContent=stamp(seconds)+' / '+stamp(total);
  $('#elapsed').style.width=Math.min(100,100*seconds/total)+'%';
  bar.setAttribute('aria-disabled','false');
  bar.setAttribute('aria-valuemax',Math.floor(total));
  bar.setAttribute('aria-valuenow',Math.floor(seconds));
  bar.setAttribute('aria-valuetext',stamp(seconds)+' of '+stamp(total));
}
function jump(target){
  if(!watch?.durationSec||!Number.isFinite(target)||watch.reloading)return;
  const seconds=Math.min(watch.durationSec-.1,Math.max(0,target));
  watch.seek=0;
  watch.time=seconds;
  send('seek',seconds);
  drawTime(seconds);
  showControls();
}
function pointerTime(event){
  const bar=event.target.closest('.track');
  if(!bar||!watch?.durationSec)return;
  const r=bar.getBoundingClientRect();
  const ratio=Math.max(0,Math.min(1,(event.clientX-r.left)/r.width));
  const time=ratio*watch.durationSec;
  bar.style.setProperty('--hover',ratio*100+'%');
  bar.querySelector('.timeTip').textContent=stamp(time);
  bar.classList.add('previewing');
  watch.previewTime=time;
  return time;
}
function clearPreview(){
  if(watch)watch.previewTime=undefined;
  player.querySelector('.track')?.classList.remove('previewing');
}
function controls(){
  const w=watch;
  const compact=(a,k,name)=>btn(a,icon(k),'compact',name);
  const toggle=(k,name)=>btn('quick:'+k,'<span></span>'+name,'quick '+(cfg[k]?'enabled':''),name);
  return '<div class="topControls"><div class="row">'+compact('stop','back','Back to episodes')+'<div class="nowPlaying"><h2>'+esc(title(w.a))+'</h2><small>'+esc(w.a.format==='Movie'?'Movie':'S'+w.a.season+' E'+w.n+' · '+w.label)+'</small></div>'+
    toggle('autoplay','Auto play')+toggle('auto','Auto next')+toggle('skip','Auto skip')+'</div></div>'+
    '<div class="controls">'+timeline()+
    '<div class="actions">'+compact('previousEpisode','previous','Previous episode')+compact('toggle','play','Play or pause')+compact('nextEpisode','skip','Next episode')+
    compact('sound','sound','Mute or unmute')+'<small id="clock">Loading…</small><div class="gap"></div>'+
    btn('rewind','−10s','compact textControl')+btn('forward','+10s','compact textControl')+btn('skipAhead','+30s','compact textControl')+
    (w.alternate&&['Server & soundtrack','Server only'].includes(cfg.bar)?btn('server',esc(w.source.name),'compact textControl','Switch video server'):'')+
    (['Server & soundtrack','Soundtrack only'].includes(cfg.bar)?btn('playerLang',esc(w.source.language),'compact textControl'):'')+
    compact('playerSettings','gear','Player settings')+'</div>'+
    '<div class="hint" aria-live="polite"></div></div><div class="upNext" hidden></div>';
}
function playbackRow(row){
  if(!watch)return;
  if(row==='top'&&$('.upNext')&&!$('.upNext').hidden)row='next';
  watch.row=row;
  const target=row==='next'?'.upNext [data-action="cancelNext"]':row==='top'?'[data-action="stop"]':row==='bottom'?'[data-action="toggle"]':'.track';
  focus(player.querySelector(target),false);
}
function playerSettingsContent(){
  const w=watch;
  const entry=(key,label,value)=>btn(key,'<span>'+esc(label)+'</span><small>'+esc(value)+'</small>'+icon('next'),'playOption');
  return '<section class="qualityPanel" role="dialog" aria-label="Player settings">'+
    '<div class="qualityCopy"><h2>Player settings</h2>'+
    btn('applyQuality','Apply & return'+icon('check'),'playOption')+
    entry('quality','Quality',w.source.quality)+entry('subtitle','Subtitles',w.caption||'Off')+
    entry('captionSize','Subtitle size',cfg.size+'%')+entry('speed','Playback speed',w.rate+'×')+
    entry('playerLang','Soundtrack',w.activeAudio||w.source.language)+entry('server','Video server',w.source.name)+
    '</div></section>';
}
function menuKeys(event){
  const k=event.keyCode;
  event.preventDefault();
  if(k===13){if(!event.repeat)document.activeElement?.click();return}
  const list=Array.from(player.querySelectorAll('.qualityPanel button'));
  const i=list.indexOf(document.activeElement);
  if(k===38||k===40)focus(list[Math.max(0,Math.min(list.length-1,i+(k===40?1:-1)))],false);
}
function transitionView(a,e){
  return '<div class="transitionView">'+img(banner(a),'transitionArt')+'<div class="transitionCopy">'+head(a.format==='Movie'?'Movie':'Season '+a.season+' · Episode '+e.n)+'<h2>'+esc(title(a))+'</h2><p>'+esc(e.t||'')+'</p><div class="actions"><div class="spinner"></div>'+btn('stop','Cancel','btn chip')+'</div></div></div>';
}
function revealEpisode(){
  const cover=player.querySelector('.transitionView');
  if(!cover||cover.classList.contains('leaving'))return;
  cover.classList.add('leaving');setTimeout(()=>cover.remove(),320);
  focusTimeline();showControls();
}
function checkNext(){
  if(!watch||watch.closing||watch.quality||watch.reloading||!watch.durationSec)return;
  const pane=player.querySelector('.upNext'),left=watch.durationSec-watch.time;
  if(!pane)return;
  if(left>12){pane.hidden=true;watch.nextCanceled=false;if(watch.row==='next')focusTimeline();return}
  const next=state.data.episodes.find(e=>e.n>watch.n&&e.play);
  if(!next||watch.nextCanceled||!cfg.auto){pane.hidden=true;if(watch.row==='next')focusTimeline();return}
  if(pane.hidden){
    pane.innerHTML='<small></small><strong>'+esc(next.t||'Episode '+next.n)+'</strong><div class="actions">'+btn('nextEpisode',icon('play')+' Play next','btn chip primary')+btn('cancelNext','Cancel','btn chip')+'</div>';
    pane.hidden=false;
  }
  pane.querySelector('small').textContent='Up next · Episode '+next.n+' in '+Math.max(0,Math.ceil(left))+'s';
  if(left<=.5&&watch.playing)advance();
}
function openPlayerSettings(key='applyQuality'){
  if(!watch||watch.closing)return;
  if(!watch.quality)watch.quality={playing:watch.playing};
  clearPreview();clearTimeout(controlsTimer);send('pause');
  player.classList.add('choosing');
  player.querySelector('.qualityPanel')?.remove();
  player.insertAdjacentHTML('beforeend',playerSettingsContent());
  focus(player.querySelector('.qualityPanel [data-action="'+key+'"]'),false);
}
function finishQuality(){
  const resume=watch.quality.playing;
  player.querySelector('.qualityPanel')?.remove();player.classList.remove('choosing');
  watch.quality=null;focusTimeline();showControls();
  if(resume)send('play');
}
function languageOf(label){
  if(/^(en|eng|english)\b/i.test(label))return 'en';
  if(/^(ja|jpn|jp|japanese)\b|日本語/i.test(label))return 'ja';
  return '';
}
function selectSource(source){
  const w=watch,v=player.querySelector('video');
  w.source=source;w.activeAudio=null;w.seek=w.time;w.resume=!w.quality&&w.playing;
  v.src=source.url;
  const server=$('.controls [data-action="server"]'),audio=$('.controls [data-action="playerLang"]');
  if(server)server.textContent=source.name;
  if(audio)audio.textContent=source.language;
}
function swapSoundtrack(){
  const w=watch,v=player.querySelector('video');
  if(!v)return;
  const tracks=Array.from(v.audioTracks||[]);
  const language=t=>languageOf(t?.language)||languageOf(t?.label);
  const active=language(tracks.find(t=>t.enabled))||languageOf(w.source.language);
  const target=active==='en'?'ja':'en',label=target==='ja'?'Japanese':'English';
  const track=tracks.find(t=>language(t)===target);
  if(track){
    for(const t of tracks)t.enabled=t===track;
    w.activeAudio=label;
    const button=$('.controls [data-action="playerLang"]');
    if(button)button.textContent=label;
  }else{
    const sources=w.sources.filter(s=>languageOf(s.language)===target);
    const next=sources.find(s=>s.name===w.source.name&&s.quality===w.source.quality)||
      sources.find(s=>s.quality===w.source.quality)||sources[0];
    if(!next)return notify(label+' audio unavailable');
    selectSource(next);
  }
  notify(label+' audio');
}
function subtitleTracks(v){
  return Array.from(v.textTracks).filter(t=>t.kind==='subtitles'||t.kind==='captions');
}
function setCaption(tracks,selected){
  for(const track of tracks)track.mode=track===selected?'showing':'disabled';
  if(selected)watch.lastCaption=selected;
  watch.caption=selected?(selected.label||selected.language||'On'):'Off';
}
function toggleCaptions(){
  const v=player.querySelector('video');
  if(!v)return;
  const tracks=subtitleTracks(v);
  if(!tracks.length)return notify('No subtitles for this stream');
  const active=tracks.find(t=>t.mode==='showing');
  if(active)watch.lastCaption=active;
  const preferred=tracks.includes(watch.lastCaption)?watch.lastCaption:
    tracks.find(t=>languageOf(t.language||t.label)==='en')||tracks[0];
  setCaption(tracks,active?null:preferred);
  notify('Subtitles · '+watch.caption);
}
function changeOption(action){
  const w=watch,v=player.querySelector('video');
  if(!v)return;
  if(action==='captionSize'){
    cfg.size=choices.size[(choices.size.indexOf(cfg.size)+1)%choices.size.length];
    save('preferences',cfg);v.style.setProperty('--captions',cfg.size/50+'rem');
  }else if(action==='speed'){
    const rates=[.5,.75,1,1.25,1.5,2];
    v.playbackRate=w.rate=rates[(rates.indexOf(w.rate)+1)%rates.length];
  }else if(action==='subtitle'){
    const tracks=subtitleTracks(v);
    if(!tracks.length)return notify('No subtitle tracks for this source');
    const next=(tracks.findIndex(t=>t.mode==='showing')+1)%(tracks.length+1);
    setCaption(tracks,tracks[next]);
  }else{
    const field=({server:'name',quality:'quality',playerLang:'language'})[action];
    if(!field)return;
    const options=[...new Set(w.sources.map(s=>s[field]))];
    if(options.length<2)return notify('No alternative available for this stream');
    const next=options[(options.indexOf(w.source[field])+1)%options.length];
    const choices=w.sources.filter(s=>s[field]===next);
    selectSource(choices.find(s=>s.language===w.source.language&&s.name===w.source.name)||choices.find(s=>s.language===w.source.language)||choices[0]);
  }
  if(w.quality)openPlayerSettings(action);
}
function rememberOpening(a,n){
  const old=historyList.find(x=>x.key===a.key&&x.n===n&&x.season===a.season);
  historyList=[{...old,...compactTitle(a),n,hideContinue:false},...historyList.filter(x=>x.key!==a.key)].slice(0,36);
  save('recent',historyList);
}
function useBrowser(){return cfg.showFallback&&cfg.player==='TV browser'}
function hosted(a,n){
  const path=epPath(a,n);
  rememberOpening(a,n);
  if(watch)endPlayer();
  // Watched requires a top-level browser window for its own player.
  return browser(path,true);
}
function directPlayer(sources,tracks,continuous){
  const w=watch;
  w.sources=sources;w.source=sources.find(s=>cfg.lang==='dub'&&/^(en|eng|english)$/i.test(s.language))||sources[0];
  w.alternate=sources.length>1;w.rate=1;w.resume=continuous||cfg.autoplay;
  const old=historyList.find(x=>x.key===w.a.key&&x.season===w.a.season&&x.n===w.n);
  w.seek=old?.time<old?.durationSec-20?old.time:0;
  player.insertAdjacentHTML('beforeend','<video playsinline disablepictureinpicture preload="auto"></video><div class="reveal"></div>'+controls());
  const v=player.querySelector('video');
  v.style.setProperty('--captions',cfg.size/50+'rem');
  for(const item of tracks){
    const t=document.createElement('track');t.kind='subtitles';t.src=item.url;t.label=item.label;t.srclang=item.lang||'en';v.append(t);
  }
  v.muted=w.muted;
  v.onloadedmetadata=()=>{
    if(w!==watch)return;
    w.durationSec=Number.isFinite(v.duration)?v.duration:0;
    if(w.seek>0)v.currentTime=w.seek;
    w.seek=0;v.playbackRate=w.rate;drawTime(v.currentTime);revealEpisode();
    if(w.resume&&!w.quality&&!document.hidden)send('play');
  };
  v.ontimeupdate=()=>{
    if(w!==watch)return;
    w.time=v.currentTime;
    if(Number.isFinite(v.duration))w.durationSec=v.duration;
    drawTime(w.time);checkNext();
    if(cfg.skip)for(const track of Array.from(v.textTracks)){
      if(track.kind==='chapters')for(const cue of Array.from(track.activeCues||[]))if(/^(intro|outro|opening|credits)$/i.test(cue.text))jump(cue.endTime);
    }
  };
  v.onplay=v.onpause=()=>{
    if(w!==watch)return;
    w.playing=!v.paused;$('.controls [data-action="toggle"]').innerHTML=icon(w.playing?'pause':'play');showControls();
  };
  v.onended=()=>{if(w===watch&&cfg.auto&&!w.nextCanceled)advance()};
  v.onerror=()=>{
    if(w!==watch)return;
    if(cfg.showFallback)return hosted(w.a,w.n);
    endPlayer();notify('Video unavailable. Try another title or refresh.');
  };
  ticker=setInterval(storeProgress,8000);v.src=w.source.url;
}
async function startEpisode(n,continuous=false){
  const muted=watch?.muted||false;
  if(watch)disposePlayer();
  const a=current(),e=state.data.episodes.find(o=>o.n===n);
  if(!e?.play){notify('This episode is unavailable.');return}
  if(useBrowser()&&(cfg.autoplay||continuous))return hosted(a,n);
  const id=++serial;
  watch={a,n,time:0,durationSec:0,playing:false,muted,label:e.t||'',row:'timeline'};
  player.innerHTML=transitionView(a,e);focus(player.querySelector('button'));
  let data;
  try{if(!useBrowser())data=await read({kind:'play',id:a.key,ep:n,season:a.season})}catch{}
  if(id!==serial||!watch)return;
  if(!data&&!cfg.showFallback){endPlayer();notify('Playback page unavailable. Try again later.');return}
  if(data?.sources?.length){
    rememberOpening(a,n);directPlayer(data.sources,data.tracks,continuous);
  }else if(cfg.autoplay||continuous)hosted(a,n);
  else{
    const actions=$('.transitionView .actions');
    actions.innerHTML=btn('hosted',icon('play')+' Play','btn primary')+btn('stop','Cancel','btn');
    focus(actions.querySelector('button'));
  }
}
function advance(){
  const next=state.data.episodes.find(e=>e.n>watch.n&&e.play);
  if(next)startEpisode(next.n,true);else notify('No later episode in this season');
}
function back(){
  if(overlay.innerHTML)return closeSheet();
  if(watch?.quality)return finishQuality();
  if(watch?.closing)return stay();
  if(watch)return confirmStop();
  if(document.activeElement?.id==='query'){document.activeElement.blur();focus($('[data-action="submit"]'));return}
  ++serial;
  if(stack.length){state=stack.pop();render(state.focus)}
  else if(state.page!=='Home')navigate('Home',{},'root');
  else if($('main')?.scrollTop>5){$('main').scrollTop=0;focus($('main button'))}
  else frameElement.catalog.close();
}
function action(key){
  const [a,v,w]=key.split(':');
  if(watch){
    if(a==='hosted')return hosted(watch.a,watch.n);
    if(watch.quality){
      if(a==='applyQuality')return finishQuality();
      return changeOption(a);
    }
    if(watch.closing){if(a==='stay')stay();if(a==='leave')endPlayer();return}
    showControls();
    switch(a){
      case 'server':case 'playerLang':return changeOption(a);
      case 'playerSettings':return openPlayerSettings();
      case 'quick':{
        cfg[v]=!cfg[v];save('preferences',cfg);
        player.querySelector('[data-action="quick:'+v+'"]').classList.toggle('enabled',cfg[v]);

        checkNext();return
      }
      case 'previousEpisode':{
        const prev=state.data.episodes.filter(e=>e.n<watch.n&&e.play).pop();
        if(prev)startEpisode(prev.n,true);else notify('This is the first episode');return
      }
      case 'skipAhead':return jump(watch.time+30);
      case 'cancelNext':watch.nextCanceled=true;$('.upNext').hidden=true;focusTimeline();return;
      case 'timeline':return jump(watch.previewTime);
      case 'stop':return confirmStop();
      case 'toggle':watch.pausedStart=false;send(watch.playing?'pause':'play');return;
      case 'rewind':case 'forward':return jump(watch.time+(a==='rewind'?-10:10));
      case 'sound':watch.muted=!watch.muted;send(watch.muted?'mute':'unmute');player.querySelector('[data-action="sound"]').innerHTML=icon(watch.muted?'mute':'sound');return;
      case 'nextEpisode':return advance();

    }
    return;
  }
  switch(a){
    case 'page':return v==='Live TV'?(cfg.showLive&&browser('/live')):navigate(v,{refresh:v==='Home'},['Schedule','Discover'].includes(v)?'push':'root');
    case 'search':return navigate('Discover',{search:true});
    case 'showFallback':case 'showLive':
      cfg[a]=!cfg[a];save('preferences',cfg);
      if(state.ready)render();else if(state.failure)loadError();else loading();
      return settings(a,a==='showFallback'?'Connection':'Appearance');
    case 'retry':return navigate(state.page,{...state,ready:false},'replace');
    case 'web':return browser(state.page==='Detail'&&state.data?epPath(current(),resumeNumber()):state.page==='Provider'?'/'+state.provider:['Movies','Shows','Anime'].includes(state.page)?'/'+state.page.toLowerCase():'/home');
    case 'provider':return navigate('Provider',{provider:v,label:homeData.providers.find(x=>x.key===v)?.name});
    case 'providers':return sheet('Streaming services',(homeData?.providers||[]).filter(x=>cfg.showAnime||x.key!=='crunchyroll').map(x=>setting('provider:'+x.key,x.name)).join('')||setting('refresh','Reload services'));
    case 'showAnime':
      cfg.showAnime=!cfg.showAnime;save('preferences',cfg);
      if(!cfg.showAnime){
        stack=stack.filter(x=>x.page!=='Anime'&&x.provider!=='crunchyroll');
        if(state.page==='Anime'||state.provider==='crunchyroll'||state.data?.title?.anime)return navigate('Home',{},'root');
      }
      if(state.page==='Discover')state.data=localResults(state.filters,state.offset);
      if(state.ready)render();return settings(a,'Appearance');
    case 'rotate':state.paused=!state.paused;return render('rotate');
    case 'seasons':return sheet('Choose season',state.data.seasons.map(s=>setting('season:'+s.n,s.n===0?'Specials':'Season '+s.n,s.count+' episodes')).join(''),'season:'+current().season);
    case 'season':return navigate('Detail',{id:state.id,season:+v},'replace');
    case 'titleMenu':return chooseTitleAction(v);
    case 'close':return closeSheet();
    case 'exitCatalog':return frameElement.catalog.close();
    case 'settings':return settings();
    case 'section':return settings('section:'+v,expanded===v?'':v);
    case 'channel':return v==='0'?navigate('Home',{},'root'):v==='1'?navigate('Shows'):v==='2'?navigate('Movies'):navigate('Discover',{filters:{sort:v==='3'?'Top rated':'Newest'}});
    case 'player':case 'layout':case 'episodeLayout':case 'bar':case 'theme':case 'titles':return options(({player:'Open playback in',layout:'Home layout',episodeLayout:'Episode layout',bar:'Playback bar',theme:'Theme',titles:'Title language'})[a],'set:'+a,choices[a],cfg[a]);
    case 'size':return options('Subtitle size','set:size',choices.size,cfg.size);
    case 'audio':return options('Soundtrack','set:lang',choices.lang,choices.lang[cfg.lang==='dub'?0:1]);
    case 'set':
      cfg[v]=v==='lang'?(+w?'sub':'dub'):choices[v][+w];save('preferences',cfg);closeSheet();
      if(v==='layout')return navigate('Home',{},'root');
      if(state.ready)render();return settings(v==='lang'?'audio':v);
    case 'autoplay':case 'auto':case 'skip':cfg[a]=!cfg[a];save('preferences',cfg);return settings(a);
    case 'domains':return options('Watched domain','host',domains,cfg.host);
    case 'host':host=cfg.host=domains[+v];save('preferences',cfg);return navigate('Home',{refresh:true},'root');
    case 'refresh':closeSheet();return refreshCatalog(true);
    case 'slide':state.slide=+v;return render(key);
    case 'tab':state.tab=+v;return render(key);
    case 'save':return toggle(current());
    case 'detail':case 'details':{
      const id=v||current().key;
      const item=state.page==='Schedule'?state.data.items.find(x=>x.key===id&&x.slot===document.activeElement?.querySelector('small')?.textContent):null;
      const anime=state.page==='Anime'?animeData.rows.flatMap(r=>r.items).find(x=>x.key===id):null;
      return navigate('Detail',{id,ep:item?.n||anime?.firstEp,season:item?.season??anime?.season});
    }
    case 'watch':return state.page==='Detail'?startEpisode(resumeNumber()):navigate('Detail',{id:current().key,play:true});

    case 'episode':return startEpisode(+v);
    case 'ranges':return options('Episode range','range',Array.from({length:Math.ceil(state.data.episodes.length/24)},(_,i)=>(24*i+1)+' – '+Math.min(24*i+24,state.data.episodes.length)),(state.start+1)+' – '+Math.min(state.start+24,state.data.episodes.length));
    case 'chunk':case 'range':closeSheet();state.start=Math.min(Math.floor((state.data.episodes.length-1)/24)*24,Math.max(0,a==='range'?+v*24:state.start+24*(+v)));return render(a==='range'?'ranges':key);
    case 'random':{const list=state.data.results;if(!list.length)return notify('No titles in this selection');return navigate('Detail',{id:list[Math.floor(Math.random()*list.length)].key})}
    case 'filters':return filterSheet();
    case 'filter':{
      const allowed=filters[v].filter(x=>v!=='genre'||(state.page==='Shows'?!['Action','Adventure','Fantasy','Romance','Science Fiction','Horror','Thriller'].includes(x):!['Action & Adventure','Sci-Fi & Fantasy','Reality'].includes(x)));
      state.picker=allowed;
      return options(v[0].toUpperCase()+v.slice(1),'apply:'+v,allowed,state.filters?.[v]||'');
    }
    case 'apply':{
      state.filters={...state.filters,[v]:state.picker[+w]};
      if(state.page==='Discover')return filterSheet();
      return navigate(state.page,{filters:state.filters,provider:state.provider,label:state.label},'replace');
    }
    case 'prev':case 'next':case 'submit':case 'reset':
      if(state.page!=='Discover')return navigate(state.page,{provider:state.provider,label:state.label},'replace');
      return navigate('Discover',{filters:a==='reset'?{}:{...state.filters,q:$('#query').value.trim()},offset:a==='next'?(state.offset||0)+state.data.results.length:a==='prev'?Math.max(0,state.offset-35):0},'replace');
    case 'clear':return sheet('Clear history?','<p>Remove playback progress from this TV?</p>'+setting('close','Keep history')+setting('confirm','Clear history'));
    case 'confirm':historyList=[];save('recent',[]);closeSheet();return render();
  }
}
function move(code){
  const root=watch?player:overlay.innerHTML?overlay:app;
  const el=document.activeElement;
  if(!root.contains(el))return focus(root.querySelector('button'));
  const horizontal=code===37||code===39,sign=code===37||code===38?-1:1;
  // Moving along a shelf should not measure every poster on the page.
  if(horizontal&&el.parentElement?.matches('.rail')){
    const next=sign<0?el.previousElementSibling:el.nextElementSibling;
    if(next?.matches('button:not([disabled])'))return focus(next);
  }
  const r=el.getBoundingClientRect();
  // A pinned range selector can overlap earlier rows. Traverse the actual grid.
  if(!horizontal&&el.closest('.episodes .list')){
    const grid=el.parentElement,items=Array.from(grid.children);
    const columns=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const i=items.indexOf(el),next=i+columns*sign;
    if(items[next])return focus(items[next]);
    if(next<0)return focus($('.episodes [data-action="ranges"]')||$('.episodes [data-action="seasons"]'));
    if($('.episodes [data-action="web"]'))return focus($('.episodes [data-action="web"]'));
    if($('.detail .rail button'))return focus($('.detail .rail button'));
    return;
  }
  if(!horizontal&&el.closest('.episodes .row')){
    if(sign<0)return focus($('.detail .hero button'));
    if($('.episodes .line'))return focus($('.episodes .line'));
  }
  let best,score=Infinity;
  for(const x of root.querySelectorAll('button,input')){
    if(x===el)continue;
    const b=x.getBoundingClientRect(),dx=b.left+b.width/2-r.left-r.width/2,dy=b.top+b.height/2-r.top-r.height/2;
    const forward=sign*(horizontal?dx:dy),cross=Math.abs(horizontal?dy:dx);
    if(forward<3)continue;
    if(horizontal&&cross>(b.height+r.height)*.46)continue;
    if(!horizontal&&Math.abs(dy)<(b.height+r.height)*.35)continue;
    if(!horizontal&&el.closest('header')&&x.closest('header')&&!el.closest('.sideHome'))continue;
    if(el.closest('.sideHome header')&&horizontal&&sign===1&&el.closest('nav')&&x.closest('main')&&x.matches('.hero button.primary')){best=x;break}
    if(!horizontal&&el.closest('.sideHome header')&&!x.closest('header'))continue;
    if(!horizontal&&x.closest('.rail')&&(b.right<0||b.left>innerWidth))continue;
    const dist=forward+cross*(horizontal?1.8:1.15);
    if(dist<score){best=x;score=dist}
  }
  if(best)focus(best);
}
document.addEventListener('error',e=>{
  if(e.target?.matches?.('img.wordArt,img.serviceLogo'))e.target.remove();
},true);
document.addEventListener('focusin',e=>{
  if(watch&&player.contains(e.target)&&$('.hint'))$('.hint').textContent=e.target.matches('.compact')?e.target.getAttribute('aria-label')||'':'';
  const m=String(e.target.className).match(/preview-(\d+)/);
  if(m&&$('#preview')){
    state.preview=+m[1];const d=homeData;
    $('#preview').innerHTML=preview([...d.trending,...d.latest_aired,...d.new_on_site,...d.upcoming][state.preview]);
  }
});
document.addEventListener('keydown',ev=>{
  const k=ev.keyCode;
  if(remoteColor(ev))return;
  if(k!==13&&hold)cancelHold();
  if(k===461||k===27||(k===8&&ev.target.tagName!=='INPUT')){ev.preventDefault();back();return}
  if(ev.target.id==='query'){
    if(k===13){ev.preventDefault();action('submit');return}
    if(k!==40&&k!==38&&!(k===39&&ev.target.selectionEnd===ev.target.value.length))return;
  }
  if(watch){
    if(watch.quality)return menuKeys(ev);
    if(watch.closing){
      ev.preventDefault();
      if(k===37||k===39)focus(player.querySelector(k===37?'[data-action="stay"]':'[data-action="leave"]'),false);
      if(k===13&&!ev.repeat)document.activeElement.click();
      return;
    }
    if(!$('.track')||player.querySelector('.transitionView:not(.leaving)')){
      if(k===13&&!ev.repeat)document.activeElement.click();
      if(k>=37&&k<=40)move(k);
      ev.preventDefault();return;
    }
    const hidden=$('.controls').classList.contains('hide');
    showControls();
    if([19,415,413,412,417,10252,32].includes(k)){
      ev.preventDefault();
      if(k===19||k===415){watch.pausedStart=false;send(k===19?'pause':'play')}
      else action(({413:'stop',412:'rewind',417:'skipAhead'})[k]||'toggle');
      return;
    }
    if(k>=37&&k<=40){
      ev.preventDefault();clearPreview();
      if(hidden)focusTimeline();
      if(k===38||k===40){
        if(watch.row==='timeline')playbackRow(k===38?'top':'bottom');
        else focusTimeline();
      }else if(watch.row==='timeline')action(k===37?'rewind':'forward');
      else{
        const row=watch.row==='next'?'.upNext button':watch.row==='top'?'.topControls button':'.controls .actions button';
        const items=Array.from(player.querySelectorAll(row)),idx=items.indexOf(document.activeElement);
        focus(items[Math.max(0,Math.min(items.length-1,idx+(k===37?-1:1)))],false);
      }
      return;
    }
    if(k===13){
      ev.preventDefault();if(ev.repeat)return;
      if(hidden)return action('toggle');
      if(ev.target.matches('.track'))return action(Number.isFinite(watch.previewTime)?'timeline':'toggle');
      document.activeElement.click();return;
    }
  }

  if(k>=37&&k<=40){ev.preventDefault();move(k)}
  if(k===13){
    ev.preventDefault();
    if(!ev.repeat&&!hold&&!beginHold(document.activeElement,'key'))document.activeElement?.click();
  }
});
document.addEventListener('mousemove',e=>{
  if(!watch||watch.quality||watch.closing||!e.target.closest('.reveal,.controls,.topControls,.upNext'))return;
  showControls();if(e.target.closest('.track'))pointerTime(e);else clearPreview();
});
player.addEventListener('click',e=>{
  if(!watch||watch.quality||watch.closing)return;
  if(e.target.closest('.track')&&(e.detail||e.clientX)){
    e.stopPropagation();jump(pointerTime(e));
  }else if(e.target.closest('.reveal')){
    if($('.controls').classList.contains('hide'))showControls();else action('toggle');
  }
});

// A stationary pointer must not steal D-pad focus when a grid scrolls or redraws.
document.addEventListener('mousemove',e=>{
  const b=e.target.closest('button');
  if(!hold&&b&&(!overlay.innerHTML||overlay.contains(b))&&!b.closest('.hide')&&b!==document.activeElement)focus(b,false);
});
document.addEventListener('click',e=>{
  if(e.detail&&Date.now()<ignoreClickUntil){e.preventDefault();return}
  const b=e.target.closest('button');
  if(b&&(!overlay.innerHTML||overlay.contains(b)))action(b.dataset.action);
  else if(e.target===overlay)closeSheet();
});
document.addEventListener('wheel',e=>{const rail=e.target.closest('.rail');if(rail&&Math.abs(e.deltaY)>0){e.preventDefault();rail.scrollLeft+=Math.sign(e.deltaY)*innerWidth*.21}},{passive:false});
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(watch){send('pause');storeProgress()}}else onForeground()});
window.addEventListener('pagehide',storeProgress);
frameElement.catalog.ready({back,playing:()=>!!watch?.playing});
navigate('Home',{},'root');

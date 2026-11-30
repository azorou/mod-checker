'use strict';
const API='https://api.modrinth.com/v2';
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const enc=x=>encodeURIComponent(typeof x==='string'?x:JSON.stringify(x));
const RANK={release:3,beta:2,alpha:1};
const LABEL={release:'Release',beta:'Beta',alpha:'Alpha',none:'Nicht verfügbar'};
const TXT={
  mod:{h:'2. Mods eingeben',ph:'sodium\nlithium-fabric-0.14.3+mc1.21.4.jar\nhttps://modrinth.com/mod/iris',
       drop:'<strong>.jar-Dateien</strong> aus dem <code>mods</code>-Ordner oder <strong>Screenshots</strong> hier ablegen oder anklicken'},
  resourcepack:{h:'2. Resourcepacks eingeben',ph:'Faithful 32x\nFresh Animations\nhttps://modrinth.com/resourcepack/bare-bones',
       drop:'<strong>.zip-Dateien</strong> aus dem <code>resourcepacks</code>-Ordner oder <strong>Screenshots</strong> hier ablegen oder anklicken'}
};
const S={mode:'mod',releases:[],newer:[],asc:false,mod:{list:[],mods:[]},resourcepack:{list:[],mods:[]}};
const cur=()=>S[S.mode];
const curLoader=()=>S.mode==='mod'?$('#loader').value:'minecraft';

/* ---- Cache & Einstellungen ---- */
const cache={
  get(k){try{const v=JSON.parse(localStorage.getItem('mcc:'+k));if(v&&Date.now()-v.t<36e5)return v.d}catch{}return null},
  set(k,d){try{localStorage.setItem('mcc:'+k,JSON.stringify({t:Date.now(),d}))}catch{}}
};
const cfg={
  get(){try{return JSON.parse(localStorage.getItem('mcc:cfg'))||{}}catch{return{}}},
  save(){try{localStorage.setItem('mcc:cfg',JSON.stringify({mode:S.mode,loader:$('#loader').value,mc:$('#mcVersion').value}))}catch{}}
};

/* ---- API (Rate-Limit-Rücksicht; Browser erlauben kein eigenes User-Agent) ---- */
async function api(path,opt){
  for(let i=0;i<4;i++){
    const r=await fetch(API+path,opt);
    if(r.status===429){await sleep((+r.headers.get('x-ratelimit-reset')||5)*1000);continue}
    if(r.status===404)return null;
    if(!r.ok)throw new Error('Modrinth-API: HTTP '+r.status);
    return r.json();
  }
  throw new Error('Rate-Limit von Modrinth erreicht, bitte später erneut versuchen.');
}
async function pool(items,n,fn){
  let i=0;
  await Promise.all(Array.from({length:n},async()=>{while(i<items.length){const k=i++;await fn(items[k],k);await sleep(100)}}));
}
async function fetchProjects(ids){ // akzeptiert IDs und Slugs
  const out=[];
  for(let i=0;i<ids.length;i+=25)out.push(...(await api('/projects?ids='+enc(ids.slice(i,i+25)))||[]));
  return out;
}

/* ---- Versionen ---- */
const vk=v=>v.split('.').map(n=>parseInt(n)||0);
function cmp(a,b){const x=vk(a),y=vk(b);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(x[i]||0)-(y[i]||0);if(d)return d}return 0}
async function loadVersions(){
  try{
    let v=cache.get('gv');
    if(!v){v=(await api('/tag/game_version')).filter(x=>x.version_type==='release').map(x=>x.version);cache.set('gv',v)}
    S.releases=v.sort((a,b)=>cmp(b,a));
    $('#mcVersion').innerHTML=S.releases.map(x=>`<option>${esc(x)}</option>`).join('');
    const want=cfg.get().mc,pref=S.releases.indexOf(want||'1.21.1');
    $('#mcVersion').selectedIndex=pref>-1?pref:Math.min(1,S.releases.length-1);
  }catch(e){$('#mcVersion').innerHTML='<option>Fehler beim Laden</option>';alert(e.message)}
}

/* ---- Namenserkennung ---- */
const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
function lev(a,b){
  let p=Array.from({length:b.length+1},(_,j)=>j);
  for(let i=1;i<=a.length;i++){const c=[i];for(let j=1;j<=b.length;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));p=c}
  return p[b.length];
}
function sim(a,b){
  a=norm(a);b=norm(b);if(!a||!b)return 0;if(a===b)return 1;
  let s=1-lev(a,b)/Math.max(a.length,b.length);
  if(Math.min(a.length,b.length)>=4&&(a.startsWith(b)||b.startsWith(a)))s=Math.max(s,.8);
  return s;
}
const score=(p,qs)=>Math.max(0,...qs.map(q=>Math.max(sim(q,p.title),sim(q,p.slug))));
// Erzeugt Suchbegriffe und Slug-Vermutungen aus Anzeigename, Dateiname und Metadaten-IDs
function variants(e){
  const qs=[],slugs=new Set(),push=s=>{s=s.trim();if(s.length>1&&!qs.includes(s))qs.push(s)};
  for(const raw of [e.q,...(e.alts||[])]){
    if(!raw)continue;
    const u=raw.match(/modrinth\.com\/[a-z]+\/([\w-]+)/i);
    if(u){slugs.add(u[1].toLowerCase());push(u[1]);continue}
    let s=raw.replace(/\.(jar|zip|mrpack)(\.disabled)?$/i,'').replace(/\.disabled$/i,'').replace(/[\[(][^\])]*[\])]/g,' ').trim();
    s=s.split(/[-_+\s]+(?=v?\d|mc\d|(?:fabric|neoforge|forge|quilt)\b)/i)[0];
    s=s.replace(/[-_\s]+(fabric|neoforge|forge|quilt|mod)$/i,'').trim();
    const sp=s.replace(/[_-]+/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/\s+/g,' ').trim();
    if(sp.length<2)continue;
    push(sp);
    const low=sp.toLowerCase().replace(/['’`]/g,'');
    slugs.add(low.replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''));
    slugs.add(low.replace(/[^a-z0-9]+/g,''));
    if(/^[\w-]+$/.test(s))slugs.add(s.toLowerCase());
  }
  return{qs,slugs:[...slugs].filter(x=>x.length>1)};
}
const slim=p=>({id:p.project_id||p.id,slug:p.slug,title:p.title,downloads:p.downloads||0});

/* ---- Liste ---- */
function addEntry(e){
  const L=cur().list;
  const dup=L.some(x=>(e.pid&&x.pid&&x.pid.id===e.pid.id)||x.q.toLowerCase()===e.q.toLowerCase());
  if(!dup)L.push(e);
}
const NOISE=/^(downloads?|follow|install|updated|version|mods?|filter|sort by|search|view all|report)\b/i;
function addEntries(text){
  text.split(/[\n,;]+/).forEach(raw=>{
    if(NOISE.test(raw.trim())||raw.replace(/[^a-z]/gi,'').length<3)return;
    const q=variants({q:raw}).qs[0];
    if(q)addEntry({q,alts:[],pid:null,via:null});
  });
  renderList();
}
function renderList(){
  const L=cur().list;
  $('#list').innerHTML=L.map((x,i)=>`<li><input type="text" value="${esc(x.q)}" data-i="${i}" aria-label="Eintrag ${i+1}">${x.pid?`<span class="tag" title="Per Datei-Hash exakt erkannt">✓ ${esc(x.pid.slug)}</span>`:''}<button class="btn" data-del="${i}" aria-label="${esc(x.q)} entfernen">✕</button></li>`).join('');
  $('#listEmpty').hidden=L.length>0;
}

/* ---- Auflösung ---- */
async function resolveEntry(e,v,bulk,type,loader){
  const key=`n:${type}:${loader}:${norm(v.qs.join('|')+v.slugs.join('|')).slice(0,120)}`;
  const c=cache.get(key);if(c)return c;
  const direct=v.slugs.map(s=>bulk[s]).filter(p=>p&&p.project_type===type);
  const found=new Map(direct.map(p=>[p.id,slim(p)]));
  const best=[...found.values()].map(p=>({...p,s:score(p,v.qs)})).sort((a,b)=>b.s-a.s)[0];
  let res;
  if(best&&best.s>=.8)res={project:best,sure:true,cands:[best]};
  else{
    const fac=l=>enc([['project_type:'+type],...(l?[['categories:'+l]]:[])]);
    for(const l of new Set([loader==='minecraft'?null:loader,null])){
      for(const q of v.qs.slice(0,2)){
        const r=await api(`/search?query=${enc(q)}&facets=${fac(l)}&limit=8`);
        (r?.hits||[]).forEach(h=>found.set(h.project_id,slim(h)));
      }
      if(found.size)break;
    }
    const cands=[...found.values()].map(p=>({...p,s:score(p,v.qs)})).sort((a,b)=>b.s-a.s||b.downloads-a.downloads).slice(0,5);
    const t=cands[0];
    res={project:t||null,sure:!!t&&(t.s>=.9||(t.s>=.75&&(!cands[1]||t.s-cands[1].s>=.25))),cands};
  }
  cache.set(key,res);return res;
}
async function versionMap(project,loader){
  const key=`v:${project.id}:${loader}`;
  let m=cache.get(key);if(m)return m;
  const vs=await api(`/project/${project.id}/version?loaders=${enc([loader])}&include_changelog=false`)||[];
  m={};
  for(const v of vs){const r=RANK[v.version_type];for(const gv of v.game_versions)if(!m[gv]||RANK[m[gv]]<r)m[gv]=v.version_type}
  cache.set(key,m);return m;
}

/* ---- Prüfung ---- */
async function runCheck(){
  const T=cur(),type=S.mode,loader=curLoader(),base=$('#mcVersion').value;
  T.list=T.list.map(e=>({...e,q:e.q.trim()})).filter(e=>e.q);
  renderList();
  if(!T.list.length){alert('Bitte zuerst Einträge hinzufügen.');return}
  S.newer=S.releases.filter(v=>cmp(v,base)>0);
  if(!S.newer.length){alert('Für diese Ausgangsversion gibt es keine neueren Vollversionen.');return}
  cfg.save();
  const btn=$('#btnCheck');btn.disabled=true;$('#status').hidden=false;
  const bar=$('#bar'),txt=$('#statusText');txt.className='';
  T.mods=T.list.map(e=>({e,v:variants(e),project:e.pid||null,sure:!!e.pid,cands:[],map:{}}));
  let done=0;
  try{
    txt.textContent='Gleiche Namen mit Modrinth ab …';
    const need=T.mods.filter(m=>!m.project),bulk={};
    for(const p of await fetchProjects([...new Set(need.flatMap(m=>m.v.slugs))])){bulk[p.slug]=p;bulk[p.id]=p}
    await pool(T.mods,3,async m=>{
      txt.textContent=`Prüfe „${m.e.q}“ (${done+1}/${T.mods.length}) …`;
      try{
        if(!m.project)Object.assign(m,await resolveEntry(m.e,m.v,bulk,type,loader));
        if(m.project)m.map=await versionMap(m.project,loader);
      }catch(err){m.error=err.message}
      bar.value=Math.round(++done/T.mods.length*100);
    });
    const seen=new Set();
    T.mods.forEach(m=>{if(m.project){m.dup=seen.has(m.project.id);seen.add(m.project.id)}});
    txt.textContent='Fertig.';
  }catch(err){txt.textContent=err.message;txt.className='err'}
  btn.disabled=false;renderResults();
}
async function reassign(i,c){
  const m=cur().mods[i];
  m.project=m.cands[c];m.sure=true;m.error=null;
  m.map=await versionMap(m.project,curLoader());
  renderResults();
}

/* ---- Ausgabe ---- */
const st=(m,v)=>m.map[v]||'none';
function renderResults(){
  const T=cur();
  $('#out').hidden=!T.mods.length;if(!T.mods.length)return;
  const bad=T.mods.map((m,i)=>({m,i})).filter(({m})=>!m.dup&&(!m.project||!m.sure||m.error));
  $('#fix').innerHTML=bad.length?`<div class="fix"><h3>Zuordnung prüfen (${bad.length})</h3>`+bad.map(({m,i})=>{
    const n=esc(m.e.q);
    if(m.error)return `<div class="item"><strong>${n}</strong>: <span class="err">${esc(m.error)}</span></div>`;
    if(!m.project)return `<div class="item"><strong>${n}</strong>: nichts gefunden. Korrigiere den Namen in der Liste und prüfe erneut.</div>`;
    return `<div class="item"><strong>${n}</strong> wurde als „${esc(m.project.title)}“ erkannt. Stimmt das nicht?<br>`+
      m.cands.map((c,k)=>`<button class="btn" data-fix="${i}" data-c="${k}" title="${esc(c.slug)}">${esc(c.title)} <small>(${Math.round((c.s||0)*100)} %)</small></button>`).join('')+`</div>`;
  }).join('')+`</div>`:'';
  const ok=T.mods.filter(m=>m.project&&!m.dup);
  const asc=S.newer.slice().sort(cmp);
  const first=pred=>asc.find(v=>ok.length&&ok.every(m=>pred(st(m,v))));
  const fr=first(s=>s==='release'),fa=first(s=>s!=='none');
  $('#summary').innerHTML=!ok.length?'Keine Einträge zugeordnet.':
    fr?`Alle ${ok.length} Einträge sind ab <strong>Minecraft ${esc(fr)}</strong> als Release verfügbar.`
    :fa?`Release für alle gibt es noch nirgends. Ab <strong>Minecraft ${esc(fa)}</strong> ist für alle ${ok.length} Einträge mindestens eine Alpha/Beta da.`
    :`Für keine neuere Vollversion ist schon alles verfügbar.`;
  $('#btnSort').textContent=S.asc?'Älteste zuerst':'Neueste zuerst';
  const vs=S.asc?asc:S.newer;
  const type=S.mode;
  $('#results').innerHTML=vs.map((v,idx)=>{
    const cnt={release:0,beta:0,alpha:0,none:0};ok.forEach(m=>cnt[st(m,v)]++);
    const chips=['release','beta','alpha','none'].filter(k=>cnt[k]).map(k=>`<span class="badge ${k}">${cnt[k]} ${LABEL[k]}</span>`).join('');
    const rows=ok.slice().sort((a,b)=>(RANK[st(b,v)]||0)-(RANK[st(a,v)]||0)||a.project.title.localeCompare(b.project.title)).map(m=>{
      const s=st(m,v);
      return `<li><a href="https://modrinth.com/${type}/${esc(m.project.slug)}" target="_blank" rel="noopener">${esc(m.project.title)}</a><span class="badge ${s}">${LABEL[s]}</span></li>`;
    }).join('');
    return `<details${idx===0?' open':''}><summary><strong>Minecraft ${esc(v)}</strong>${chips}</summary><ul class="mods">${rows}</ul></details>`;
  }).join('');
}

/* ---- Dateien: Hash + Metadaten ---- */
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
const prog=(p,t)=>{$('#ocrStatus').hidden=false;$('#ocrBar').value=p;$('#ocrText').textContent=t};
async function handleArchives(files){
  const isMod=S.mode==='mod',items=[];
  try{
    for(let i=0;i<files.length;i++){
      prog(Math.round(i/files.length*60),`Lese Datei ${i+1}/${files.length}: ${files[i].name}`);
      const buf=await files[i].arrayBuffer();
      const hash=hex(await crypto.subtle.digest('SHA-1',buf));
      const meta=isMod?modMeta(await readZipEntries(buf,META_FILES)):{ids:[],names:[],loader:null};
      items.push({f:files[i],hash,meta});
    }
    prog(70,'Frage Modrinth ab …');
    const found=await api('/version_files',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hashes:items.map(i=>i.hash),algorithm:'sha1'})})||{};
    const pids=[...new Set(Object.values(found).map(v=>v.project_id))];
    const byId=Object.fromEntries((pids.length?await fetchProjects(pids):[]).map(p=>[p.id,p]));
    let hits=0;const loaders={};
    for(const it of items){
      if(it.meta.loader)loaders[it.meta.loader]=(loaders[it.meta.loader]||0)+1;
      const p=found[it.hash]&&byId[found[it.hash].project_id];
      if(p){hits++;addEntry({q:p.title,alts:[],pid:slim(p),via:'hash'})}
      else addEntry({q:it.meta.names[0]||variants({q:it.f.name}).qs[0]||it.f.name,alts:[...it.meta.ids,it.f.name],pid:null,via:null});
    }
    const top=Object.entries(loaders).sort((a,b)=>b[1]-a[1])[0];
    if(top&&isMod){$('#loader').value=top[0];cfg.save()}
    renderList();
    prog(100,`${hits} von ${files.length} Dateien exakt erkannt, der Rest per Namen/Metadaten.`+(top&&isMod?` Loader automatisch auf ${top[0]} gesetzt.`:''));
  }catch(e){prog(0,e.message)}
}
async function handleImages(files){
  for(const f of files){
    try{
      prog(0,`Erkenne Text in „${f.name||'Einfügung'}“ …`);
      addEntries(await ocrImage(f,p=>{$('#ocrBar').value=p}));
      prog(100,'Fertig. Bitte die Liste unten prüfen, OCR macht Fehler.');
    }catch(e){prog(0,e.message)}
  }
}
function handleFiles(files){
  const ar=files.filter(f=>/\.(jar|zip)(\.disabled)?$/i.test(f.name)),im=files.filter(f=>f.type.startsWith('image/'));
  if(ar.length)handleArchives(ar);
  if(im.length)handleImages(im);
}

/* ---- Tabs ---- */
function applyMode(){
  const t=TXT[S.mode];
  document.querySelectorAll('.tab').forEach(b=>b.setAttribute('aria-selected',b.dataset.mode===S.mode));
  $('#loaderWrap').hidden=S.mode!=='mod';
  $('#h-in').textContent=t.h;$('#txt').placeholder=t.ph;$('#dropText').innerHTML=t.drop;
  $('#status').hidden=true;
  renderList();renderResults();
}

/* ---- Events ---- */
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{S.mode=b.dataset.mode;cfg.save();applyMode()});
$('#btnParse').onclick=()=>{addEntries($('#txt').value);$('#txt').value=''};
$('#btnAdd').onclick=()=>{cur().list.push({q:'',alts:[],pid:null,via:null});renderList();$('#list').lastElementChild.querySelector('input').focus()};
$('#btnClear').onclick=()=>{cur().list=[];renderList()};
$('#btnCheck').onclick=runCheck;
$('#btnSort').onclick=()=>{S.asc=!S.asc;renderResults()};
$('#loader').onchange=cfg.save;
$('#list').addEventListener('input',e=>{
  const i=e.target.dataset.i;if(i===undefined)return;
  const x=cur().list[i];x.q=e.target.value;x.pid=null;x.via=null;x.alts=[]; // manuelle Änderung hebt Hash-Zuordnung auf
});
$('#list').addEventListener('change',renderList);
$('#list').addEventListener('click',e=>{const b=e.target.closest('[data-del]');if(b){cur().list.splice(+b.dataset.del,1);renderList()}});
$('#fix').addEventListener('click',e=>{const b=e.target.closest('[data-fix]');if(b)reassign(+b.dataset.fix,+b.dataset.c)});
const drop=$('#drop'),file=$('#file');
drop.onclick=()=>file.click();
drop.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();file.click()}};
file.onchange=()=>{handleFiles([...file.files]);file.value=''};
['dragover','dragenter'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add('over')}));
['dragleave','drop'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.remove('over')}));
drop.addEventListener('drop',e=>handleFiles([...e.dataTransfer.files]));
document.addEventListener('paste',e=>{const f=[...(e.clipboardData?.files||[])];if(f.length)handleFiles(f)});

(async()=>{
  const c=cfg.get();
  if(c.loader)$('#loader').value=c.loader;
  if(c.mode&&TXT[c.mode])S.mode=c.mode;
  await loadVersions();applyMode();
})();

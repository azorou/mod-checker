'use strict';
const API='https://api.modrinth.com/v2';
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const RANK={release:3,beta:2,alpha:1};
const LABEL={release:'Release',beta:'Beta',alpha:'Alpha',none:'Nicht verfügbar'};
const TTL=36e5;
const state={releases:[],newer:[],list:[],mods:[]};

/* ---- Cache (localStorage, nur kleine, verarbeitete Daten) ---- */
const cache={
  get(k){try{const v=JSON.parse(localStorage.getItem('mcc:'+k));if(v&&Date.now()-v.t<TTL)return v.d}catch{}return null},
  set(k,d){try{localStorage.setItem('mcc:'+k,JSON.stringify({t:Date.now(),d}))}catch{}}
};

/* ---- API mit Rate-Limit-Rücksicht ----
   Hinweis: Browser erlauben kein eigenes User-Agent-Header; Modrinth erkennt die App über Origin/Referer. */
async function api(path){
  for(let i=0;i<4;i++){
    const r=await fetch(API+path);
    if(r.status===429){await sleep((+r.headers.get('x-ratelimit-reset')||5)*1000);continue}
    if(r.status===404)return null;
    if(!r.ok)throw new Error('Modrinth-API: HTTP '+r.status);
    return r.json();
  }
  throw new Error('Rate-Limit von Modrinth erreicht, bitte später erneut versuchen.');
}
async function pool(items,n,fn){
  let i=0;
  await Promise.all(Array.from({length:n},async()=>{
    while(i<items.length){const k=i++;await fn(items[k],k);await sleep(120)}
  }));
}

/* ---- Versionsvergleich ---- */
const vk=v=>v.split('.').map(n=>parseInt(n)||0);
function cmp(a,b){const x=vk(a),y=vk(b);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(x[i]||0)-(y[i]||0);if(d)return d}return 0}

async function loadVersions(){
  try{
    let v=cache.get('gv');
    if(!v){
      v=(await api('/tag/game_version')).filter(x=>x.version_type==='release').map(x=>x.version);
      cache.set('gv',v);
    }
    state.releases=v.sort((a,b)=>cmp(b,a));
    $('#mcVersion').innerHTML=state.releases.map(x=>`<option>${esc(x)}</option>`).join('');
    const pref=state.releases.indexOf('1.21.1');
    $('#mcVersion').selectedIndex=pref>-1?pref:Math.min(1,state.releases.length-1);
  }catch(e){$('#mcVersion').innerHTML='<option>Fehler beim Laden</option>';alert(e.message)}
}

/* ---- Eingabe parsen ---- */
function parseEntry(s){
  s=s.trim();
  const u=s.match(/modrinth\.com\/(?:mod|plugin|project)\/([\w-]+)/i);
  if(u)return u[1];
  s=s.replace(/\.jar$/i,'').replace(/^[^\w]+|[^\w]+$/g,'');
  s=s.split(/[-_+ ]+(?=v?\d|mc\d|fabric|forge|neoforge|quilt)/i)[0];
  return s.replace(/_/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').trim();
}
function addEntries(text){
  const have=new Set(state.list.map(x=>x.toLowerCase()));
  text.split(/[\n,;]+/).map(parseEntry).filter(x=>x.length>1&&/[a-z0-9]/i.test(x)).forEach(x=>{
    if(!have.has(x.toLowerCase())){have.add(x.toLowerCase());state.list.push(x)}
  });
  renderList();
}
function renderList(){
  $('#list').innerHTML=state.list.map((x,i)=>`<li><input type="text" value="${esc(x)}" data-i="${i}" aria-label="Mod ${i+1}"><button class="btn" data-del="${i}" aria-label="Eintrag ${esc(x)} entfernen">✕</button></li>`).join('');
  $('#listEmpty').hidden=state.list.length>0;
}

/* ---- Mod-Auflösung ---- */
const norm=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
const slim=p=>({id:p.project_id||p.id,slug:p.slug,title:p.title});
async function resolve(name,loader){
  const slug=name.toLowerCase().replace(/\s+/g,'-');
  const p=await api('/project/'+encodeURIComponent(slug));
  if(p&&p.project_type==='mod')return{project:slim(p),sure:true,cands:[]};
  const facets=encodeURIComponent(JSON.stringify([['project_type:mod'],['categories:'+loader]]));
  const res=await api(`/search?query=${encodeURIComponent(name)}&facets=${facets}&limit=5`);
  const cands=(res?.hits||[]).map(slim);
  if(!cands.length)return{project:null,sure:false,cands:[]};
  const best=cands[0];
  const sure=norm(best.title)===norm(name)||norm(best.slug)===norm(name);
  return{project:best,sure,cands};
}
async function versionMap(project,loader){
  const key=`v:${project.id}:${loader}`;
  let m=cache.get(key);
  if(m)return m;
  const vs=await api(`/project/${project.id}/version?loaders=${encodeURIComponent(JSON.stringify([loader]))}&include_changelog=false`)||[];
  m={};
  for(const v of vs){
    const r=RANK[v.version_type];
    for(const gv of v.game_versions)if(!m[gv]||RANK[m[gv]]<r)m[gv]=v.version_type;
  }
  cache.set(key,m);
  return m;
}

/* ---- Prüfung ---- */
async function runCheck(){
  const base=$('#mcVersion').value,loader=$('#loader').value;
  state.list=state.list.map(x=>x.trim()).filter(Boolean);
  if(!state.list.length){alert('Bitte zuerst Mods eingeben.');return}
  state.newer=state.releases.filter(v=>cmp(v,base)>0);
  if(!state.newer.length){alert('Für diese Ausgangsversion gibt es keine neueren Vollversionen.');return}
  const btn=$('#btnCheck');btn.disabled=true;
  $('#status').hidden=false;
  const bar=$('#bar'),txt=$('#statusText');
  state.mods=state.list.map(raw=>({raw,project:null,sure:false,cands:[],map:{}}));
  let done=0;
  try{
    await pool(state.mods,3,async m=>{
      txt.textContent=`Prüfe „${m.raw}“ (${done+1}/${state.mods.length}) …`;
      try{
        Object.assign(m,await resolve(m.raw,loader));
        if(m.project)m.map=await versionMap(m.project,loader);
      }catch(e){m.error=e.message}
      bar.value=Math.round(++done/state.mods.length*100);
    });
    txt.textContent='Fertig.';
  }catch(e){txt.textContent=e.message;txt.className='err'}
  btn.disabled=false;
  renderResults();
}
async function reassign(i,c){
  const m=state.mods[i];
  m.project=state.mods[i].cands[c];m.sure=true;
  m.map=await versionMap(m.project,$('#loader').value);
  renderResults();
}

/* ---- Ausgabe ---- */
const st=(m,v)=>m.map[v]||'none';
function renderResults(){
  $('#out').hidden=false;
  const bad=state.mods.map((m,i)=>({m,i})).filter(({m})=>!m.project||!m.sure||m.error);
  $('#fix').innerHTML=bad.length?`<div class="fix"><h3>Zuordnung prüfen (${bad.length})</h3>`+bad.map(({m,i})=>{
    if(m.error)return `<div class="item"><strong>${esc(m.raw)}</strong>: <span class="err">${esc(m.error)}</span></div>`;
    if(!m.project)return `<div class="item"><strong>${esc(m.raw)}</strong>: nichts gefunden. Korrigiere den Namen in der Liste und prüfe erneut.</div>`;
    return `<div class="item"><strong>${esc(m.raw)}</strong> wurde als „${esc(m.project.title)}“ erkannt. Stimmt das nicht?<br>`+
      m.cands.map((c,k)=>`<button class="btn" data-fix="${i}" data-c="${k}">${esc(c.title)}</button>`).join('')+`</div>`;
  }).join('')+`</div>`:'';
  const ok=state.mods.filter(m=>m.project);
  $('#results').innerHTML=state.newer.map((v,idx)=>{
    const cnt={release:0,beta:0,alpha:0,none:0};
    ok.forEach(m=>cnt[st(m,v)]++);
    const chips=['release','beta','alpha','none'].filter(k=>cnt[k]).map(k=>`<span class="badge ${k}">${cnt[k]} ${LABEL[k]}</span>`).join('');
    const rows=ok.slice().sort((a,b)=>(RANK[st(b,v)]||0)-(RANK[st(a,v)]||0)).map(m=>{
      const s=st(m,v);
      return `<li><a href="https://modrinth.com/mod/${esc(m.project.slug)}" target="_blank" rel="noopener">${esc(m.project.title)}</a><span class="badge ${s}">${LABEL[s]}</span></li>`;
    }).join('');
    return `<details${idx===0?' open':''}><summary><strong>Minecraft ${esc(v)}</strong>${chips}</summary><ul class="mods">${rows}</ul></details>`;
  }).join('');
}

/* ---- .jar-Dateien per SHA-1-Hash zuordnen ---- */
async function sha1(file){
  const buf=await crypto.subtle.digest('SHA-1',await file.arrayBuffer());
  return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function handleJars(files){
  const box=$('#ocrStatus'),bar=$('#ocrBar'),txt=$('#ocrText');
  box.hidden=false;bar.value=0;
  try{
    const byHash={};
    for(let i=0;i<files.length;i++){
      txt.textContent=`Berechne Hash ${i+1}/${files.length} …`;
      byHash[await sha1(files[i])]=files[i];
      bar.value=Math.round((i+1)/files.length*50);
    }
    txt.textContent='Frage Modrinth ab …';
    const res=await fetch(API+'/version_files',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({hashes:Object.keys(byHash),algorithm:'sha1'})
    });
    if(!res.ok)throw new Error('Modrinth-API: HTTP '+res.status);
    const found=await res.json();                       // { hash: versionObjekt }
    const ids=[...new Set(Object.values(found).map(v=>v.project_id))];
    let projects=[];
    if(ids.length)projects=await api('/projects?ids='+encodeURIComponent(JSON.stringify(ids)))||[];
    const slugById=Object.fromEntries(projects.map(p=>[p.id,p.slug]));
    const unknown=[];
    for(const [h,f] of Object.entries(byHash)){
      const slug=found[h]&&slugById[found[h].project_id];
      if(slug)addEntries(slug); else unknown.push(f.name);
    }
    unknown.forEach(n=>addEntries(n));                  // Fallback: Dateiname
    bar.value=100;
    txt.textContent=`${files.length-unknown.length} von ${files.length} Dateien auf Modrinth erkannt.`+
      (unknown.length?` Nicht erkannt (Namensschätzung): ${unknown.join(', ')}`:'');
  }catch(e){txt.textContent=e.message}
}
function handleFiles(files){
  const jars=files.filter(f=>/\.jar$/i.test(f.name));
  const imgs=files.filter(f=>f.type.startsWith('image/'));
  if(jars.length)handleJars(jars);
  if(imgs.length)handleImages(imgs);
}

/* ---- OCR-Anbindung ---- */
async function handleImages(files){
  const box=$('#ocrStatus');box.hidden=false;
  for(const f of files){
    if(!f.type.startsWith('image/'))continue;
    try{
      $('#ocrText').textContent=`Erkenne Text in „${f.name||'Einfügung'}“ …`;
      const t=await ocrImage(f,p=>{$('#ocrBar').value=p});
      addEntries(t);
      $('#ocrText').textContent='Fertig. Bitte die Liste unten prüfen, OCR macht Fehler.';
    }catch(e){$('#ocrText').textContent=e.message}
  }
}

/* ---- Events ---- */
$('#btnParse').onclick=()=>{addEntries($('#txt').value);$('#txt').value=''};
$('#btnAdd').onclick=()=>{state.list.push('');renderList();$('#list').lastElementChild?.querySelector('input').focus()};
$('#btnClear').onclick=()=>{state.list=[];renderList()};
$('#btnCheck').onclick=runCheck;
$('#list').addEventListener('input',e=>{if(e.target.dataset.i!==undefined)state.list[e.target.dataset.i]=e.target.value});
$('#list').addEventListener('click',e=>{const b=e.target.closest('[data-del]');if(b){state.list.splice(+b.dataset.del,1);renderList()}});
$('#fix').addEventListener('click',e=>{const b=e.target.closest('[data-fix]');if(b)reassign(+b.dataset.fix,+b.dataset.c)});
const drop=$('#drop'),file=$('#file');
drop.onclick=()=>file.click();
drop.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();file.click()}};
file.onchange=()=>{handleImages([...file.files]);file.value=''};
['dragover','dragenter'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add('over')}));
['dragleave','drop'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.remove('over')}));
drop.addEventListener('drop',e=>handleImages([...e.dataTransfer.files]));
document.addEventListener('paste',e=>{const f=[...(e.clipboardData?.files||[])];if(f.length)handleImages(f)});

loadVersions();renderList();

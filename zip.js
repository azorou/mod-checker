// Minimaler ZIP-Reader: liest einzelne Dateien (z. B. fabric.mod.json) aus einer .jar, komplett lokal
async function readZipEntries(buf,names){
  const dv=new DataView(buf),u8=new Uint8Array(buf),dec=new TextDecoder(),out={};
  let e=-1;
  for(let i=buf.byteLength-22;i>=Math.max(0,buf.byteLength-65557);i--)if(dv.getUint32(i,true)===0x06054b50){e=i;break}
  if(e<0)return out;
  const n=dv.getUint16(e+10,true);let p=dv.getUint32(e+16,true);
  for(let k=0;k<n&&dv.getUint32(p,true)===0x02014b50;k++){
    const method=dv.getUint16(p+10,true),cs=dv.getUint32(p+20,true),nl=dv.getUint16(p+28,true),
          el=dv.getUint16(p+30,true),cl=dv.getUint16(p+32,true),off=dv.getUint32(p+42,true);
    const name=dec.decode(u8.subarray(p+46,p+46+nl));
    p+=46+nl+el+cl;
    if(!names.includes(name))continue;
    const lo=off+30+dv.getUint16(off+26,true)+dv.getUint16(off+28,true),data=u8.subarray(lo,lo+cs);
    try{
      if(method===0)out[name]=dec.decode(data);
      else if(method===8)out[name]=dec.decode(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }catch{}
  }
  return out;
}
const META_FILES=['fabric.mod.json','META-INF/mods.toml','META-INF/neoforge.mods.toml'];
function modMeta(f){
  const m={ids:[],names:[],loader:null},ok=s=>s&&!/[$]\{/.test(s);
  const add=(id,nm,l)=>{if(ok(id)&&!['minecraft','forge','neoforge','fabricloader'].includes(id))m.ids.push(id);if(ok(nm))m.names.push(nm);m.loader??=l};
  const fj=f['fabric.mod.json'];
  if(fj){
    try{const j=JSON.parse(fj);add(j.id,j.name,'fabric')}
    catch{add(fj.match(/"id"\s*:\s*"([^"]+)"/)?.[1],fj.match(/"name"\s*:\s*"([^"]+)"/)?.[1],'fabric')}
  }
  for(const [k,l] of [['META-INF/neoforge.mods.toml','neoforge'],['META-INF/mods.toml','forge']]){
    const t=f[k];if(t)add(t.match(/modId\s*=\s*["']([^"']+)/)?.[1],t.match(/displayName\s*=\s*["']([^"']+)/)?.[1],l);
  }
  return m;
}

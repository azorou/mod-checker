// Lokale Texterkennung mit Tesseract.js (wird erst bei Bedarf geladen)
let tessPromise;
function loadTesseract(){
  if(window.Tesseract) return Promise.resolve();
  return tessPromise ||= new Promise((res,rej)=>{
    const s=document.createElement('script');
    s.src='https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
    s.onload=res; s.onerror=()=>rej(new Error('Tesseract.js konnte nicht geladen werden.'));
    document.head.appendChild(s);
  });
}
async function ocrImage(file,onProgress){
  await loadTesseract();
  const {data}=await Tesseract.recognize(file,'eng',{
    logger:m=>{ if(m.status==='recognizing text') onProgress(Math.round(m.progress*100)); }
  });
  return data.text;
}

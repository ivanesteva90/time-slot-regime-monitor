import {compileBundle} from './compiler.mjs';
document.getElementById('compile').addEventListener('click',()=>{
  const status=document.getElementById('compile-status'),error=document.getElementById('compile-error');error.textContent='';
  try{
    const raw=JSON.parse(document.getElementById('capture-input').value),snapshot=compileBundle(raw);
    const blob=new Blob([JSON.stringify(snapshot,null,2)+'\n'],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`sigma-spx-${snapshot.date}-${snapshot.capture_window_et.slice(-8).replaceAll(':','')}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
    status.textContent=`Compilado: 12 vistas, ${snapshot.strikes.length} strikes. Captura ${snapshot.capture_window_et} ET.`;
  }catch(e){error.textContent=e.message;status.textContent='No se generó archivo.'}
});

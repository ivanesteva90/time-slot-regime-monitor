import {CAPTURE_CODE} from './capture-code.mjs?v=extension-1';
import {CONNECT_CODE} from './connect-code.mjs?v=extension-1';
function launcher(code,field,bookmark,button,status){
  document.getElementById(field).value=code;
  document.getElementById(bookmark).href='javascript:'+encodeURIComponent(code);
  document.getElementById(button).addEventListener('click',async()=>{
    try{await navigator.clipboard.writeText(code);document.getElementById(status).textContent='Copiado. Ejecuta el código dentro de tu pestaña de SigmaTrade.';}
    catch{document.getElementById(field).closest('details').open=true;document.getElementById(field).select();document.getElementById(status).textContent='Selecciona y copia el código mostrado.';}
  });
}
launcher(CONNECT_CODE,'connect-code','connect-bookmark','connect-copy','connect-status');
launcher(CAPTURE_CODE,'code','bookmark','copy','copy-status');

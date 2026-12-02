import {CAPTURE_CODE} from './capture-code.mjs';
document.getElementById('code').value=CAPTURE_CODE;
document.getElementById('bookmark').href='javascript:'+encodeURIComponent(CAPTURE_CODE);
document.getElementById('copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(CAPTURE_CODE);document.getElementById('copy-status').textContent='Código copiado. Se ejecuta en la pestaña de SigmaTrade, con la sesión abierta.'}catch{document.getElementById('code').closest('details').open=true;document.getElementById('code').select();document.getElementById('copy-status').textContent='Selecciona y copia el código mostrado.'}});

import {validateFreshCapture} from './bridge.mjs?v=extension-1';
export const EXTENSION_PROTOCOL='sigma-panel-reader-v1';
function randomToken(host){return [...host.crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');}
export class SigmaExtensionClient {
 constructor({host=window,onStatus=()=>{},now=()=>Date.now(),timeout=205000}={}){
  this.host=host;this.onStatus=onStatus;this.now=now;this.timeout=timeout;this.nonce=randomToken(host);this.connected=false;this.available=false;this.pending=null;this.lastEnd=0;
  this.origin='https://ivanesteva90.github.io';this.allowed=host.location.origin===this.origin&&host.location.pathname==='/time-slot-regime-monitor/sigma-panel/index.html';
  this.listener=e=>this.receive(e);host.addEventListener('message',this.listener);
  this.lifecycle=()=>this.dispose();host.addEventListener('pagehide',this.lifecycle);
  if(this.allowed){this.send('ready');this.startup=host.setTimeout(()=>{if(!this.available)this.onStatus('unavailable','Extensión no detectada en este navegador. Instala Sigma Panel Reader y recarga Sigma y el panel.');},5000);}
 }
 send(type,fields={}){if(this.allowed)this.host.postMessage({protocol:EXTENSION_PROTOCOL,type,nonce:this.nonce,...fields},this.origin);}
 receive(event){
  const m=event.data;if(!this.allowed||event.source!==this.host||event.origin!==this.origin||m?.protocol!==EXTENSION_PROTOCOL)return;
  if(m.type==='available'){this.send('ready');return;}
  if(m.nonce!==this.nonce)return;
  if(m.type==='state'){this.available=true;this.connected=m.connected===true;this.host.clearTimeout(this.startup);this.onStatus(this.connected?'connected':'disconnected',this.connected?'Extensión enlazada. Refresh capturará una lectura nueva de Sigma.':String(m.error??'Abre Sigma Terminal en este navegador.'));return;}
  const p=this.pending;if(!p||m.requestId!==p.id)return;
  if(m.type==='progress'){this.onStatus('capturing',String(m.step).slice(0,160));return;}
  if(m.type==='error'){this.finish(Error(String(m.error).slice(0,500)));return;}
  if(m.type==='snapshot')try{const snapshot=validateFreshCapture(m.snapshot,p.expiration,p.requested,this.lastEnd,this.now());if('raw_evidence' in snapshot)throw Error('El transporte incluye DOM bruto.');this.lastEnd=Date.parse(snapshot.capture_utc_end);this.finish(null,snapshot);}catch(error){this.finish(error);}
 }
 capture(expiration){
  if(!this.allowed)return Promise.reject(Error('Usa el panel en el alojamiento propio para conectar la extensión.'));
  if(!this.available)return Promise.reject(Error('Extensión no detectada. Instala Sigma Panel Reader y recarga Sigma y este panel.'));
  if(this.pending)return Promise.reject(Error('Ya hay una captura en curso.'));
  const id=randomToken(this.host),requested=this.now();
  return new Promise((resolve,reject)=>{this.pending={id,expiration,requested,resolve,reject,timer:this.host.setTimeout(()=>{this.send('cancel',{requestId:id});this.finish(Error('Tiempo agotado. El último corte se conserva.'));},this.timeout)};this.send('capture',{requestId:id,expiration});});
 }
 finish(error,snapshot){const p=this.pending;if(!p)return;this.pending=null;this.host.clearTimeout(p.timer);if(error)p.reject(error);else p.resolve(snapshot);}
 dispose(){if(this.pending)this.send('cancel',{requestId:this.pending.id});this.finish(Error('Conexión terminada.'));this.host.clearTimeout(this.startup);this.connected=false;this.host.removeEventListener('message',this.listener);this.host.removeEventListener('pagehide',this.lifecycle);}
}

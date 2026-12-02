import {validateSnapshot,MAX_FILE_BYTES} from './core.mjs';

export const BRIDGE_PROTOCOL='sigma-panel-session-v1';
export const SIGMA_ORIGIN='https://web.sigma.trade';
export const PANEL_URL='https://ivanesteva90.github.io/time-slot-regime-monitor/sigma-panel/index.html?v=bridge-1';
const tokenOK=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const dateOK=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
function token(w){return [...w.crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');}
function message(type,fields={}){return {protocol:BRIDGE_PROTOCOL,type,...fields};}
function withinLimit(value){return new TextEncoder().encode(JSON.stringify(value)).length<=MAX_FILE_BYTES;}

export function validateFreshCapture(value,expiration,requested,lastEnd,now){
  if(!withinLimit(value))throw Error('La respuesta excede 2 MB.');
  const snapshot=validateSnapshot(value),start=Date.parse(snapshot.capture_utc_start),end=Date.parse(snapshot.capture_utc_end);
  if(snapshot.expiration!==expiration||snapshot.date!==expiration)throw Error('El vencimiento recibido no coincide con la solicitud.');
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<requested||end<start||end>now+5000||end<=lastEnd)throw Error('La respuesta no acredita una captura nueva posterior a Refresh.');
  return snapshot;
}

export class SigmaBridgeClient {
  constructor({host=window,onStatus=()=>{},timeout=200000,now=()=>Date.now()}={}){
    this.host=host;this.peer=host.opener;this.onStatus=onStatus;this.timeout=timeout;this.now=now;
    this.nonce=null;this.expiration=null;this.connected=false;this.pending=null;this.lastCaptureEnd=0;
    this.listener=e=>this.receive(e);host.addEventListener('message',this.listener);
    this.lifecycle=()=>this.dispose();host.addEventListener('pagehide',this.lifecycle);
    if(this.peer){this.peer.postMessage(message('ready'),SIGMA_ORIGIN);this.handshake=host.setTimeout(()=>{if(!this.connected)this.onStatus('disconnected','No se enlazó Sigma. Revisa bloqueo de ventanas o separación de pestañas; vuelve a activar el puente.');},10000);}
    else this.onStatus('disconnected','Inicia el puente desde la pestaña de Sigma para activar Refresh.');
  }
  send(type,fields={}){this.peer.postMessage(message(type,{nonce:this.nonce,...fields}),SIGMA_ORIGIN);}
  receive(event){
    const m=event.data;
    if(event.origin!==SIGMA_ORIGIN||event.source!==this.peer||!m||m.protocol!==BRIDGE_PROTOCOL)return;
    if(m.type==='hello'&&!this.connected&&!this.pending&&tokenOK(m.nonce)&&dateOK(m.expiration)){
      this.nonce=m.nonce;this.expiration=m.expiration;this.send('ack');return;
    }
    if(!this.nonce||m.nonce!==this.nonce)return;
    if(m.type==='connected'){
      this.connected=true;this.host.clearTimeout(this.handshake);this.onStatus('connected','Sigma conectado · vencimiento '+this.expiration+'. Refresh solicitará una captura nueva.');return;
    }
    if(m.type==='bye'){this.disconnect('La pestaña Sigma se cerró o recargó. Activa de nuevo el puente.');return;}
    const p=this.pending;if(!p||m.requestId!==p.id)return;
    if(m.type==='progress'){this.onStatus('capturing',String(m.step??'Capturando Sigma…').slice(0,160));return;}
    if(m.type==='error'){this.finish(new Error(String(m.error??'Sigma no completó la captura.').slice(0,500)));return;}
    if(m.type!=='snapshot')return;
    try{
      const snapshot=validateFreshCapture(m.snapshot,this.expiration,p.requested,this.lastCaptureEnd,this.now());
      this.lastCaptureEnd=Date.parse(snapshot.capture_utc_end);this.finish(null,snapshot);
    }catch(error){this.finish(error);}
  }
  capture(){
    if(!this.connected||!this.peer||this.peer.closed){this.connected=false;this.onStatus('disconnected','Sigma no está conectado. Activa de nuevo el puente.');return Promise.reject(Error('Sigma no está conectado. Activa el puente en su pestaña; no se releerá un archivo como sustituto.'));}
    if(this.pending)return Promise.reject(Error('Ya hay una captura en curso.'));
    const id=token(this.host),requested=this.now();
    return new Promise((resolve,reject)=>{
      const timer=this.host.setTimeout(()=>this.finish(Error('Tiempo de captura agotado. Se conserva el corte anterior.')),this.timeout);
      this.pending={id,requested,resolve,reject,timer};
      this.onStatus('capturing','Solicitando una captura nueva a Sigma…');
      try{this.send('capture',{requestId:id,expiration:this.expiration});}catch(error){this.finish(error);}
    });
  }
  finish(error,snapshot){const p=this.pending;if(!p)return;this.pending=null;this.host.clearTimeout(p.timer);if(error)p.reject(error);else p.resolve(snapshot);}
  disconnect(reason){this.connected=false;this.finish(Error(reason));this.onStatus('disconnected',reason);}
  dispose(){this.disconnect('Conexión terminada.');this.host.clearTimeout(this.handshake);this.host.removeEventListener('message',this.listener);this.host.removeEventListener('pagehide',this.lifecycle);}
}

// Se inicia dentro de Sigma por una acción del usuario. No recibe código ni URLs.
export function startSigmaBridge({host=window,expiration,panelURL=PANEL_URL,capture,onStatus=()=>{},now=()=>Date.now()}){
  if(host.location.origin!==SIGMA_ORIGIN||!host.location.pathname.startsWith('/terminal'))throw Error('Activa el puente dentro del terminal de SigmaTrade.');
  if(!dateOK(expiration))throw Error('Indica un vencimiento explícito YYYY-MM-DD.');
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));
  if(expiration!==today)throw Error('Este puente requiere el vencimiento 0DTE de hoy en Nueva York.');
  const destination=new URL(panelURL);
  if(destination.origin!=='https://ivanesteva90.github.io'||destination.pathname!=='/time-slot-regime-monitor/sigma-panel/index.html')throw Error('Destino del panel no autorizado.');
  const peer=host.open(destination.href,'_blank');
  if(!peer)throw Error('El navegador bloqueó la apertura del panel. Permite esta ventana desde Sigma y activa de nuevo el puente.');
  const nonce=token(host);let connected=false,busy=false,disposed=false;const seen=new Set();
  const send=(type,fields={})=>peer.postMessage(message(type,{nonce,...fields}),destination.origin);
  const listener=async event=>{
    const m=event.data;
    if(disposed||event.origin!==destination.origin||event.source!==peer||!m||m.protocol!==BRIDGE_PROTOCOL)return;
    if(m.type==='ready'){send('hello',{expiration});return;}
    if(m.nonce!==nonce)return;
    if(m.type==='ack'){connected=true;host.clearTimeout(handshake);send('connected');onStatus('connected','Panel conectado. Usa Refresh para obtener un corte nuevo.');return;}
    if(m.type!=='capture'||!connected||!tokenOK(m.requestId))return;
    const requestId=m.requestId;
    if(seen.has(requestId))return;
    if(m.expiration!==expiration){send('error',{requestId,error:'Vencimiento distinto de la sesión enlazada.'});return;}
    if(busy){send('error',{requestId,error:'Sigma ya está capturando. Espera a que termine.'});return;}
    seen.add(requestId);if(seen.size>1000)seen.delete(seen.values().next().value);
    busy=true;onStatus('capturing','Capturando una lectura nueva para el panel…');
    try{
      const snapshot=validateSnapshot(await capture({isActive:()=>!disposed&&!peer.closed,progress:step=>send('progress',{requestId,step})}));
      // Nunca transmitir el bundle DOM bruto ni credenciales; solo el modelo compilado.
      const {raw_evidence,...safe}=snapshot;
      if(!withinLimit(safe))throw Error('El corte compilado excede 2 MB.');
      if(!disposed&&!peer.closed)send('snapshot',{requestId,snapshot:safe});
      onStatus('connected','Corte enviado al panel. Esperando otro Refresh.');
    }catch(error){if(!disposed&&!peer.closed)send('error',{requestId,error:String(error.message).slice(0,500)});onStatus('error','Captura interrumpida: '+error.message);}
    finally{busy=false;}
  };
  host.addEventListener('message',listener);
  const handshake=host.setTimeout(()=>{if(!connected)onStatus('error','El panel no se enlazó. Puede faltar apertura de ventanas o existir aislamiento entre pestañas. No hay conexión activa.');},10000);
  const dispose=()=>{if(disposed)return;disposed=true;connected=false;host.clearTimeout(handshake);host.removeEventListener('message',listener);host.removeEventListener('pagehide',dispose);try{if(!peer.closed)send('bye');}catch{}onStatus('disconnected','Puente terminado.');};
  host.addEventListener('pagehide',dispose);onStatus('connecting','Abriendo panel y enlazando la sesión…');
  return {dispose,get connected(){return connected&&!disposed&&!peer.closed;}};
}

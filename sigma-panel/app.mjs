import {MAX_FILE_BYTES, SnapshotStore, finite, format, signed, compact, profile, translateProfile, levelRows, overview, crossReadings, freshness} from './core.mjs';
import {SigmaBridgeClient} from './bridge.mjs?v=extension-1';
import {SigmaExtensionClient} from './extension-client.mjs?v=extension-1';

const $ = id => document.getElementById(id);
let data = null, fileHandle = null, busy = false, readMode = 'load';
const store = new SnapshotStore();
const ns = 'http://www.w3.org/2000/svg';

function text(id, value) { $(id).textContent = value; }
function svgElement(tag, attrs = {}, content) {
  const node = document.createElementNS(ns, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (content != null) node.textContent = content;
  return node;
}
function makeSVG(container, height, label) {
  const width = Math.max(220, Math.round(container.clientWidth));
  const svg = svgElement('svg', {width, height, viewBox:`0 0 ${width} ${height}`, role:'img', 'aria-label':label});
  container.replaceChildren(svg);return {svg, width};
}
function showError(error) { text('error', `${error.message || error} El último corte válido se conserva.`); $('error').hidden = false; }
function clearError() { $('error').hidden = true; text('error', ''); }
function setBusy(value) { busy = value; for (const id of ['load', 'refresh', 'paste-load','reread']) $(id).disabled = value; }
function accept(textValue, filename, handle = null) {
  const {snapshot: next, changed} = store.load(textValue);
  data = next; fileHandle = handle;
  $('reread').hidden=!handle;
  text('file-name', filename);
  text('file-help', handle ? 'Releer archivo es independiente de Refresh. Refresh solicita una captura a Sigma si está conectado.' : 'Refresh requiere enlazar la sesión de Sigma. No utiliza este archivo como sustituto.');
  const readAt = new Intl.DateTimeFormat('es', {timeStyle:'medium', timeZoneName:undefined}).format(new Date());
  text('read-status', `${changed ? 'Corte cargado' : 'Releído sin cambios'} · lectura en este dispositivo: ${readAt}. La hora de captura del mercado no se ha modificado.`);
  clearError();$('empty').hidden = true;$('dashboard').hidden = false;render();
}
async function readFile(file, handle) {
  if (file.size > MAX_FILE_BYTES) throw new Error('El archivo excede 2 MB.');
  accept(await file.text(), file.name, handle);
}
async function pick() {
  if (busy) return;
  clearError();
  if ('showOpenFilePicker' in window) {
    setBusy(true);
    try {
      const [handle] = await window.showOpenFilePicker({multiple:false, types:[{description:'Corte SigmaTrade JSON', accept:{'application/json':['.json']}}]});
      await readFile(await handle.getFile(), handle);
    } catch (e) {
      if (e.name !== 'AbortError') { showError(e);$('file-input').click(); }
    } finally { setBusy(false); }
  } else $('file-input').click();
}
async function rereadFile() {
  if (busy) return;
  readMode = 'reread';
  if (!fileHandle) { if (data) text('read-status', 'Selecciona el corte actualizado. El dato anterior seguirá visible hasta validar el nuevo archivo.');await pick();return; }
  setBusy(true);clearError();text('read-status', 'Releyendo el archivo autorizado…');
  try {
    let permission = await fileHandle.queryPermission({mode:'read'});
    if (permission !== 'granted') permission = await fileHandle.requestPermission({mode:'read'});
    if (permission !== 'granted') throw new Error('Permiso de lectura revocado. Usa Cargar corte para elegir un archivo.');
    await readFile(await fileHandle.getFile(), fileHandle);
  } catch (e) { showError(e);text('read-status', 'Refresh falló. Se mantiene la fecha y el contenido del corte anterior.'); }
  finally { setBusy(false); }
}

async function refresh(){
  if(busy)return;
  setBusy(true);clearError();
  try{
    const expiration=$('target-expiration').value;
    let snapshot;
    if(sigmaExtension.connected)snapshot=await sigmaExtension.capture(expiration);
    else if(sigmaBridge.connected){
      if(expiration!==sigmaBridge.expiration)throw Error('El vencimiento no coincide con el puente enlazado.');
      snapshot=await sigmaBridge.capture();
    }else snapshot=await sigmaExtension.capture(expiration);
    accept(JSON.stringify(snapshot),'Captura nueva desde SigmaTrade');
    text('file-help','Refresh volverá a recorrer Sigma desde la sesión enlazada. Mantén ambas pestañas abiertas.');
    text('read-status','Captura nueva recibida: '+snapshot.capture_window_et+' ET. La hora de captura se obtiene de las lecturas de Sigma.');
    text('bridge-status','Sigma conectado · captura nueva recibida.');
  }catch(error){showError(error);text('read-status','Refresh no obtuvo un corte nuevo. Se conserva el último corte válido.');}
  finally{setBusy(false);}
}

function list(id, items) {
  const parent = $(id);parent.replaceChildren();
  for (const [title, value] of items) { const dt = document.createElement('dt'),dd = document.createElement('dd');dt.textContent = title;dd.textContent = String(value);parent.append(dt, dd); }
}
function renderLevels() {
  if (!data) return;
  const rows = levelRows(data), {svg, width} = makeSVG($('levels-chart'), 290, 'Distancia de niveles al SPX del corte, en puntos');
  if (!rows.length) { svg.append(svgElement('text', {x:12,y:40}, 'Sin niveles cargados'));return; }
  const left = width < 350 ? 88 : 102, right = 55, plotWidth = width - left - right;
  const min = Math.min(0, ...rows.map(r => r.distance)) * 1.12 - 1,max = Math.max(0, ...rows.map(r => r.distance)) * 1.12 + 1;
  const x = v => left + (v - min) / (max - min) * plotWidth, zero = x(0);
  for (const v of [min, 0, max]) { const at = x(v);svg.append(svgElement('line', {x1:at,x2:at,y1:20,y2:260,class:v===0?'zero':'axis'}),svgElement('text', {x:at,y:282,'text-anchor':'middle'}, signed(v))); }
  rows.forEach((r, i) => { const y = 27 + i * (226 / Math.max(rows.length, 1));const title = `${r.name}: ${format(r.value)} · ${signed(r.distance)} puntos frente a SPX ${format(data.quote.spx)}`;
    const group = svgElement('g', {role:'img','aria-label':title});group.append(svgElement('title', {}, title));
    group.append(svgElement('text', {x:left-8,y:y+13,'text-anchor':'end',class:'bar-label'}, r.name),svgElement('rect', {x:Math.min(zero,x(r.distance)),y,width:Math.max(1,Math.abs(x(r.distance)-zero)),height:18,rx:3,class:r.distance>=0?'positive':'negative'}),svgElement('text', {x:width-2,y:y+13,'text-anchor':'end',class:'ref-value bar-label'}, format(r.value)));
    svg.append(group);
  });
}
function renderGreek() {
  if (!data) return;
  const greek = $('greek').value, basis = $('basis').value, rows = profile(data, greek, basis), t = translateProfile(data, greek, basis);
  text('greek-question', t.question);text('greek-observation', t.observation);text('greek-meaning', t.meaning);text('greek-transition',t.transition);text('greek-base',t.basis);
  const {svg, width} = makeSVG($('greek-chart'), 280, `${greek} ${basis}: exposición por strike; unidades mostradas por Sigma`);
  const values = rows.filter(r=>r.value!==null).map(r=>r.value);
  if (!values.length) { svg.append(svgElement('text',{x:12,y:40},'Sin datos de esta griega/base')); }
  else {
    const left = width < 350 ? 48 : 58, right = 12, top = 27, bottom = 242, plot = width-left-right;
    let min = Math.min(0,...values), max = Math.max(0,...values);if (min===max){min=-1;max=1}
    const pad = (max-min)*.12;min-=pad;max+=pad;
    const y = v=>top+(max-v)/(max-min)*(bottom-top), zero=y(0), step=plot/rows.length;
    for (const v of [Math.min(0,...values),0,Math.max(0,...values)].filter((v,i,a)=>a.indexOf(v)===i)) {
      const at=y(v);svg.append(svgElement('line',{x1:left,x2:width-right,y1:at,y2:at,class:v===0?'zero':'axis'}),svgElement('text',{x:left-7,y:at+4,'text-anchor':'end',class:'info-label'},compact(v)));
    }
    rows.forEach((r,i)=>{const at=left+step*(i+.5), value=r.value;
      const group=svgElement('g',{role:'img','aria-label':`${format(r.strike)}: ${r.literal??'sin dato'} · ${greek} ${basis}`});group.append(svgElement('title',{},`${r.strike}: ${r.literal??'sin dato'} · ${greek} ${basis}`));
      if(value!==null)group.append(svgElement('rect',{x:at-step*.31,y:Math.min(zero,y(value)),width:Math.max(1,step*.62),height:Math.max(1,Math.abs(y(value)-zero)),rx:2,class:value>=0?'positive':'negative'}));
      else group.append(svgElement('text',{x:at,y:zero-6,'text-anchor':'middle',class:'info-label'},'s/d'));
      if (rows.length<=12||i%Math.ceil(rows.length/10)===0)group.append(svgElement('text',{x:at,y:266,'text-anchor':'middle',class:'bar-label'},String(r.strike)));
      svg.append(group);
    });
  }
  text('literal-title',`${greek} · ${basis} · literal Sigma`);$('literal-rows').replaceChildren();
  for (const row of rows) { const tr=document.createElement('tr');for(const value of [String(row.strike),row.literal??'Sin dato']){const td=document.createElement('td');td.textContent=value;tr.append(td)}$('literal-rows').append(tr); }
}
function scenarios() {
  const spot=data.quote.spx, sorted=[...data.strikes].sort((a,b)=>a-b), above=sorted.find(s=>s>spot), below=sorted.filter(s=>s<spot).at(-1), wall=data.levels?.call_wall_oi;
  list('scenarios',[
    ['Continuidad alcista',`${finite(above)?`Observar aceptación por encima de ${format(above)}`:'Falta un strike superior en el corte'}${finite(wall)?` y reacción en call wall ${format(wall)}`:''}, con velas cerradas y flujo clasificado que acompañe. No basta que una leyenda de vela esté por encima.`],
    ['Rechazo bajista',`Un fallo visible en una referencia superior y recuperación fallida desde abajo formarían una hipótesis nueva. ${finite(below)?`Referencia inferior próxima cargada: ${format(below)}.`:''} Este archivo no documenta por sí solo esa secuencia.`],
    ['Rango / iron condor','Exigir pruebas de defensa en ambos extremos, una ventana temporal definida y estabilidad de volatilidad. Un GEX positivo no acredita un rango. Los datos cargados no activan un IC.'],
    ['Distancia y riesgo',finite(above)?`${format(above)} está a ${format(above-spot)} puntos sobre el spot del corte. Estar fuera del dinero no acredita un margen suficiente ni una probabilidad de éxito.`:'Sin referencia superior; no se inventan strikes.'],
  ]);
}
function render() {
  text('session',`Sesión ${data.date} · vencimiento ${data.expiration}${data.expiration===data.date?' · 0DTE de esa sesión':''}`);
  text('capture',`Captura: ${data.capture_window_et} ET`);
  const flags=[data.quality?.session_state,...(Array.isArray(data.quality?.inconsistencies)?data.quality.inconsistencies:[])].filter(Boolean);text('quality-flags',flags.join(' · '));$('quality-flags').hidden=!flags.length;
  text('spot',format(data.quote.spx));text('spot-detail',data.chart_capture_et_approx?`Charts: ${data.chart_capture_et_approx} ET aprox.`:'Hora exacta de precio no verificada');
  text('vix',format(data.quote.vix));text('vix-detail',finite(data.quote.vix_change_pct)?`${signed(data.quote.vix_change_pct)}% frente al cierre del corte`:'Cambio frente al cierre: sin dato');
  const h=data.headers?.at(-1);text('net-gex',h?.net_gex_oi??'Sin dato');text('gex-detail',h?.capture_utc?`Captura cabecera: ${h.capture_utc}`:'Universo/hora de cabecera sin verificar');
  const o=overview(data);text('overview-title',o.title);text('overview-detail',o.detail);
  text('map-expiry',data.expiration);text('map-scope',data.map_scope??`${data.strikes.length} strikes cargados; cobertura completa no acreditada.`);
  list('cross-list',crossReadings(data));scenarios();
  list('quality-list',[
    ['Captura y lectura','La captura pertenece a las lecturas originales de Sigma. La hora del dispositivo no sustituye la fecha del mercado.'],
    ['Mapas',`${data.map_capture_utc_start??'Inicio sin hora exacta'} → ${data.map_capture_utc_end??'Fin sin hora exacta'}. ${data.map_scope??'Alcance no verificado.'}`],
    ['Sincronización',data.quality?.synchronization??'Capturas simultáneas no acreditadas.'],
    ['Cobertura',data.capture_coverage?`${data.capture_coverage.maps_verified}/12 mapas verificados; ${data.capture_coverage.sections_visited}/12 pestañas visitadas, ${data.capture_coverage.sections_ready}/12 completas.`:'Recorrido automático sin acreditar en este corte.'],
    ['Conexión',`${sigmaExtension?.connected?'Extensión Sigma enlazada.':sigmaBridge.connected?'Puente con la pestaña Sigma activo.':'Sin enlace activo con Sigma.'} Etiqueta del corte: ${data.quality?.data_badge??'sin dato'}. Aviso: ${data.quality?.notice??'sin aviso documentado'}.`],
    ['Flow',`${data.flow_dashboard?.capture_et_approx??'Hora no verificada'} ET; ${data.flow_dashboard?.coverage??'ventana no verificada'}. ${data.options_flow?.scope??'Alcance de Options Flow sin verificar.'}`],
    ['Market / cierre anterior',`${data.market?.level_asof??'Fecha no verificada'}. ${data.market?.note??'No mezclar con 0DTE actual sin verificar universo.'}`],
    ['Límites del chart',Array.isArray(data.chart_limits)?data.chart_limits.join('. '):'Sin validación de barras cerradas, volumen o indicadores.'],
    ['Privacidad','El archivo se procesa en este navegador. No hay subida al repositorio, almacenamiento web persistente, analítica ni envío a un servidor. Cerrar o recargar elimina el corte.'],
  ]);
  updateAge();renderLevels();renderGreek();
}
function updateAge() { if(!data)return;const f=freshness(data);text('age',f.label);$('age').className=`small ${f.tone}`; }

let sigmaExtension=null;
const sigmaBridge=new SigmaBridgeClient({onStatus:(state,description)=>{if(sigmaExtension?.available)return;text('bridge-status',description);$('bridge-status').dataset.state=state;if(state==='connected')$('target-expiration').value=sigmaBridge.expiration;if(data)render();}});
sigmaExtension=new SigmaExtensionClient({onStatus:(state,description)=>{if(sigmaBridge.connected&&state!=='connected')return;text('bridge-status',description);$('bridge-status').dataset.state=state;if(data)render();}});
$('target-expiration').value=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
$('load').addEventListener('click',()=>{readMode='load';pick()});$('refresh').addEventListener('click',refresh);$('reread').addEventListener('click',rereadFile);
$('file-input').addEventListener('change',async()=>{const file=$('file-input').files?.[0];if(!file)return;setBusy(true);try{await readFile(file,null)}catch(e){showError(e);text('read-status',`${readMode==='reread'?'Relectura':'Carga'} no completada; selecciona un corte válido.`)}finally{setBusy(false);$('file-input').value=''}});
$('paste-load').addEventListener('click',()=>{try{accept($('json-input').value,'Corte pegado',null);$('json-input').value='';$('json-input').closest('details').open=false}catch(e){showError(e)}});
for(const id of ['greek','basis'])$(id).addEventListener('change',renderGreek);
for(const tab of document.querySelectorAll('[role="tab"]'))tab.addEventListener('click',()=>{for(const t of document.querySelectorAll('[role="tab"]')){const active=t===tab;t.setAttribute('aria-selected',String(active));$(t.getAttribute('aria-controls')).hidden=!active}});
const observer=new ResizeObserver(()=>{if(data){renderLevels();renderGreek()}});observer.observe($('levels-chart'));observer.observe($('greek-chart'));
setInterval(updateAge,60000);

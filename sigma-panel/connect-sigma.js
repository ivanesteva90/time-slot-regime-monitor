(()=>{const core=(()=>{const GREEKS = ['GEX', 'DEX', 'Vanna', 'Charm', 'Volga', 'Speed'];
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

function parseExposure(text) {
  if (typeof text !== 'string') throw new Error('La exposición debe conservar el literal de Sigma.');
  const match = /^(-?\d+(?:\.\d+)?)([KMB]?)$/.exec(text.trim());
  if (!match) throw new Error(`Exposición no reconocida: ${text.slice(0, 50)}`);
  const value = Number(match[1]) * ({'': 1, K: 1e3, M: 1e6, B: 1e9}[match[2]]);
  if (!Number.isFinite(value)) throw new Error('Exposición fuera de rango.');
  return value;
}

function validDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}

function checkTree(v, depth = 0) {
  if (depth > 14) throw new Error('El archivo contiene demasiados niveles.');
  if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('Hay valores no finitos.');
  if (typeof v === 'string' && v.length > 12000) throw new Error('Un texto excede el tamaño permitido.');
  if (v && typeof v === 'object') for (const [key, value] of Object.entries(v)) {
    if (FORBIDDEN.has(key)) throw new Error('El archivo contiene una clave no permitida.');
    checkTree(value, depth + 1);
  }
}

function validateSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Se esperaba un corte JSON de Sigma.');
  checkTree(raw);
  if (typeof raw.source !== 'string' || !/sigma\s*trade/i.test(raw.source)) throw new Error('La fuente debe ser SigmaTrade.');
  if (/robinhood|yahoo|schwab|insiderfinance/i.test(raw.source)) throw new Error('Este panel admite cortes exclusivamente de SigmaTrade.');
  if (!validDate(raw.date) || !validDate(raw.expiration)) throw new Error('Fecha de sesión y vencimiento explícitos requeridos.');
  if (typeof raw.quote?.spx !== 'number' || !Number.isFinite(raw.quote.spx) || raw.quote.spx <= 0) throw new Error('Falta un precio SPX válido.');
  if (!Array.isArray(raw.strikes) || raw.strikes.length < 1 || raw.strikes.length > 60
    || raw.strikes.some(s => typeof s !== 'number' || !Number.isFinite(s) || s <= 0)
    || new Set(raw.strikes).size !== raw.strikes.length) throw new Error('Strikes positivos y únicos requeridos (máximo 60).');
  if (typeof raw.capture_window_et !== 'string' || !raw.capture_window_et.trim()) throw new Error('Falta la hora o ventana del corte.');
  for (const key of ['charts', 'levels', 'maps', 'quality', 'flow_dashboard', 'options_flow', 'report', 'dark_pool', 'volatility', 'interval_map', 'market']) {
    if (raw[key] != null && (typeof raw[key] !== 'object' || Array.isArray(raw[key]))) throw new Error(`Sección inválida: ${key}.`);
  }
  if (raw.headers != null && (!Array.isArray(raw.headers) || raw.headers.length > 50 || raw.headers.some(h => !h || typeof h !== 'object' || Array.isArray(h)))) throw new Error('Cabeceras inválidas.');
  for (const frame of ['5m', '15m']) if (raw.charts?.[frame] != null && (typeof raw.charts[frame] !== 'object' || Array.isArray(raw.charts[frame]))) throw new Error(`Chart inválido: ${frame}.`);
  let seriesCount = 0;
  for (const greek of GREEKS) for (const basis of ['OI', 'Vol']) {
    const values = raw.maps?.[greek]?.[basis];
    if (values == null) continue;
    if (!Array.isArray(values) || values.length !== raw.strikes.length) throw new Error(`Serie ${greek}/${basis} desalineada con los strikes.`);
    for (const v of values) if (v !== null) parseExposure(v);
    seriesCount++;
  }
  if (!seriesCount) throw new Error('El corte necesita al menos una serie de exposición.');
  for (const key of ['map_capture_utc_start', 'map_capture_utc_end']) if (raw[key] != null
    && (typeof raw[key] !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(raw[key]) || !Number.isFinite(Date.parse(raw[key])))) throw new Error(`Hora inválida: ${key}.`);
  if (raw.map_capture_utc_start && raw.map_capture_utc_end && Date.parse(raw.map_capture_utc_start) > Date.parse(raw.map_capture_utc_end)) throw new Error('El inicio del mapa es posterior a su fin.');
  return structuredClone(raw);
}

function parseSnapshot(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_FILE_BYTES) throw new Error('El corte excede 2 MB.');
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('El archivo no contiene JSON válido.'); }
  return validateSnapshot(raw);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}

class SnapshotStore {
  current = null;
  fingerprint = null;
  load(text) {
    const next = parseSnapshot(text);
    const fingerprint = JSON.stringify(canonical(next));
    const changed = fingerprint !== this.fingerprint;
    this.current = next;
    this.fingerprint = fingerprint;
    return {snapshot: next, changed};
  }
}

function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
function format(v, max = 2) { return finite(v) ? new Intl.NumberFormat('en-US', {maximumFractionDigits: max}).format(v) : 'Sin dato'; }
function signed(v) { return finite(v) ? (v > 0 ? '+' : '') + format(v) : 'Sin dato'; }
function compact(v) {
  if (!finite(v)) return 'Sin dato';
  const a = Math.abs(v);
  return a >= 1e9 ? format(v / 1e9) + 'B' : a >= 1e6 ? format(v / 1e6) + 'M' : a >= 1e3 ? format(v / 1e3) + 'K' : format(v);
}

function profile(data, greek, basis) {
  const values = data.maps?.[greek]?.[basis];
  if (!values) return [];
  return data.strikes.map((strike, i) => ({strike, literal: values[i], value: values[i] === null ? null : parseExposure(values[i])})).sort((a, b) => a.strike - b.strike);
}

function strongest(data, greek, basis) {
  return profile(data, greek, basis).filter(r => r.value !== null).reduce((best, r) => !best || Math.abs(r.value) > Math.abs(best.value) ? r : best, null);
}

function signTransitions(rows) {
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    if (a.value !== null && b.value !== null && a.value * b.value < 0) out.push([a.strike, b.strike]);
  }
  return out;
}

const DEFINITIONS = {
  GEX: ['¿Dónde cambia la respuesta de delta al precio?', 'Gamma mide el cambio de delta con el precio. Un GEX positivo puede favorecer amortiguación bajo los supuestos del proveedor; no demuestra un rango ni garantiza un techo.'],
  DEX: ['¿Dónde está la exposición delta calculada?', 'Describe sensibilidad al precio. El signo no prueba compras nuevas ni la dirección de las coberturas reales.'],
  Vanna: ['¿Qué ocurre con delta si cambia la IV?', 'Relaciona delta y volatilidad implícita. Para traducirlo a presión compradora o vendedora faltan inventarios, movimiento de IV y convención del modelo.'],
  Charm: ['¿Cómo cambia delta por el paso del tiempo?', 'Es sensibilidad al tiempo. Cerca del vencimiento merece vigilancia, pero Charm positivo no significa que el SPX deba subir. Escala temporal no verificada.'],
  Volga: ['¿Cómo cambia vega si cambia la IV?', 'Describe sensibilidad no lineal a volatilidad, no una dirección del índice. Sus magnitudes no se suman a las de otras griegas.'],
  Speed: ['¿Cómo cambia gamma al moverse el precio?', 'La respuesta de gamma puede modificarse al cruzar un strike. Speed no mide la velocidad del precio ni predice su dirección.'],
};

function translateProfile(data, greek, basis) {
  const rows = profile(data, greek, basis), best = strongest(data, greek, basis);
  const crossings = signTransitions(rows);
  return {question: DEFINITIONS[greek][0], meaning: DEFINITIONS[greek][1],
    observation: best ? `Mayor magnitud entre los strikes cargados: ${format(best.strike)} · ${best.literal}.` : 'Sin valores observados para esta base.',
    transition: crossings.length ? 'Cambio de signo entre ' + crossings.map(([a, b]) => `${format(a)} y ${format(b)}`).join('; ') + '. No es una señal de entrada.' : 'No se observa cambio de signo entre los valores consecutivos disponibles.',
    basis: basis === 'OI' ? 'OI: contratos abiertos reportados; no equivale a actividad nueva de hoy.' : 'Volumen: actividad acumulada; no acredita inventario abierto ni compras netas.'};
}

function levelRows(d) {
  const items = [['Flip OI', d.levels?.flip_oi], ['Put wall OI', d.levels?.put_wall_oi], ['VWAP 5m', d.charts?.['5m']?.vwap], ['Flip volumen', d.levels?.flip_volume], ['SMA8 5m', d.charts?.['5m']?.sma8], ['GEX vol. local', strongest(d, 'GEX', 'Vol')?.strike], ['Call wall OI', d.levels?.call_wall_oi]];
  return items.filter(([, value]) => finite(value)).map(([name, value]) => ({name, value, distance: Math.round((value - d.quote.spx) * 100) / 100}));
}

function freshness(d, now = Date.now()) {
  const stamp = d.map_capture_utc_end;
  if (!stamp) return {label: 'Antigüedad exacta desconocida', tone: 'warn'};
  const minutes = (now - Date.parse(stamp)) / 60000;
  if (minutes < -2) return {label: 'Hora del mapa futura: revisar reloj o corte', tone: 'bad'};
  const age = Math.max(0, Math.floor(minutes));
  return {label: `Mapa capturado hace ${age < 60 ? age + ' min' : Math.floor(age / 60) + ' h ' + age % 60 + ' min'} · demás secciones pueden tener otras horas`, tone: minutes > 15 ? 'warn' : 'neutral'};
}

function overview(d) {
  const v5 = d.charts?.['5m']?.vwap, v15 = d.charts?.['15m']?.vwap, spot = d.quote.spx;
  const both = finite(v5) && finite(v15);
  const where = both ? (spot > Math.max(v5, v15) ? 'Precio sobre ambos VWAP' : spot < Math.min(v5, v15) ? 'Precio bajo ambos VWAP' : 'Precio entre los VWAP') : 'Ubicación frente a VWAP incompleta';
  return {title: `${where}; confirmar con cierres`, detail: both ? `SPX está ${signed(spot - v5)} puntos frente a VWAP 5m y ${signed(spot - v15)} frente a VWAP 15m. Las leyendas del corte no acreditan velas cerradas.` : 'Faltan referencias para evaluar esta relación. No se sustituyen por cero.'};
}

function crossReadings(d) {
  const h = d.headers?.at(-1), f = d.flow_dashboard, o = d.options_flow, r = d.report, dark = d.dark_pool, iv = d.volatility, market = d.market;
  const vwap = [d.charts?.['5m']?.vwap, d.charts?.['15m']?.vwap].filter(finite);
  const gexOI = strongest(d, 'GEX', 'OI'), gexVol = strongest(d, 'GEX', 'Vol');
  return [
    ['Precio y niveles', `${overview(d).detail} ${gexOI ? `Mayor |GEX OI| local: ${format(gexOI.strike)} (${gexOI.literal}).` : ''} ${gexVol ? `Mayor |GEX volumen| local: ${format(gexVol.strike)} (${gexVol.literal}).` : ''} Son referencias, no barreras garantizadas.`],
    ['Régimen GEX', h ? `Última cabecera registrada: GEX ${h.net_gex_oi ?? 'sin dato'}, DEX ${h.net_dex ?? 'sin dato'}, Vanna ${h.net_vanna ?? 'sin dato'}. GEX es filtro de régimen, no señal automática. Los agregados y el mapa por strike pueden tener universos y horas distintos.` : 'Sin cabecera de agregados en el corte.'],
    ['Flujo y sentimiento', `${f ? `Calls menos puts mostrado: ${signed(f.difference_display_m)} M; momentum ${signed(f.momentum_display_m)} M (${f.momentum_label ?? 'ventana sin verificar'}).` : 'Sin Flow Dashboard.'} ${r ? `Report: saldo SPX por sentimiento ${signed(r.spx_classified_net_m)} M.` : ''} Pueden coexistir: tipo de opción no equivale a dirección clasificada. ${o ? `Options Flow: ${format(o.bullish_pct)}% alcista / ${format(o.bearish_pct)}% bajista; ${o.label ?? 'sin etiqueta'}.` : ''} No separar patas marcadas SPREAD como apuestas independientes.`],
    ['Volatilidad', `VIX: ${format(d.quote.vix)}. ${iv ? `IV ATM Flow ${format(iv.atm_iv_flow_pct)}%; skew ${signed(iv.skew25delta_pp)} pp.` : ''} ${h ? `IV ATM de cabecera ${format(h.atm_iv_pct)}%.` : ''} ${r ? `IV30 del cierre previo ${format(r.iv30_previous_close_pct)}%.` : ''} Son medidas y horas diferentes; no promediarlas ni inferir calma futura.`],
    ['Dark pool', dark ? `${dark.instrument ?? 'Instrumento sin verificar'}: ${dark.label ?? 'sin clasificación'}; buy ${format(dark.buy_b)} B / sell ${format(dark.sell_b)} B clasificados. No prueba intención institucional ni dirección de SPX. ${dark.side_note ?? ''}` : 'Sin datos en el corte.'],
    ['Actividad por intervalo', d.interval_map ? `Más negociado según la ventana cargada: ${format(d.interval_map.most_traded_30m_strike)} · ${format(d.interval_map.premium_m)} M. ${d.interval_map.note ?? 'Actividad no equivale a compras netas ni objetivo de precio.'}` : 'Sin Interval Map en el corte.'],
    ['Reversión a la media', `RSI 15m ${format(d.charts?.['15m']?.rsi)}; percentil de distancia SMA200 ${format(d.charts?.['15m']?.sma200_distance_percentile)}. Un percentil no es probabilidad de reversión. ${vwap.length ? 'Vigilar reacción y cierres frente a los VWAP mostrados.' : ''} No hay evento de reversión confirmado por estos campos.`],
    ['Contexto Market', market ? `${market.spx_regime_label ?? 'Régimen sin dato'}; flip ${format(market.spx_flip)}; GEX ${market.spx_gex ?? 'sin dato'}. Fecha/base: ${market.level_asof ?? 'sin verificar'}. ${market.note ?? ''}` : 'Sin Market en el corte.'],
    ['Noticias y catalizadores', r?.catalysts ?? 'No hay titulares ni agenda macro validados en este corte. No interpretar ausencia de datos como ausencia de catalizadores.'],
  ];
}

return {GREEKS,parseExposure,validateSnapshot,MAX_FILE_BYTES}})();const {GREEKS,parseExposure,validateSnapshot,MAX_FILE_BYTES}=core;const compileBundle=(()=>{const NUMBER = '([+−-]?[\\d,]+(?:\\.\\d+)?)';
const AMOUNT = '\\$?([+−-]?[\\d,]+(?:\\.\\d+)?)\\s*([KMB]?)';
function num(s) { if(s == null)return null;const n=Number(String(s).replaceAll(',','').replaceAll('−','-'));return Number.isFinite(n)?n:null; }
function numberAt(s, expression) { return num(s?.match(new RegExp(expression,'i'))?.[1]); }
function literalAt(s, label) { const m=s?.match(new RegExp(label+'\\s*(?:Ⓘ\\s*)?'+AMOUNT,'i'));return m?m[1].replaceAll(',','').replaceAll('−','-')+m[2]:null; }
function amountAt(s, expression, unit) {const normalized=s?.replace(/([+−-])\s*\$/g,(_,sign)=>'$'+sign);const m=normalized?.match(new RegExp(expression+AMOUNT,'i'));return m?parseExposure(m[1].replaceAll(',','').replaceAll('−','-').replace(/^\+/,'')+m[2])/unit:null;}
function iso(s) {if(typeof s!=='string'||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(s)||!Number.isFinite(Date.parse(s)))throw Error('Captura sin timestamp ISO válido.');return s;}
function et(s) {return new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(s));}
function textOf(b,k){return b.sections?.[k]?.text??'';}
function state(text){return /Loading|Fetching|Building/.test(text)?'loading_or_partial':text.trim()?'observed':'unavailable';}
function cleanRaw(v){
  if(typeof v==='string')return v.length>11000?v.slice(0,11000)+'\n[TRUNCADO A 11000 CARACTERES]':v;
  if(Array.isArray(v))return v.map(cleanRaw);
  if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).filter(([k])=>!['__proto__','constructor','prototype'].includes(k)).map(([k,x])=>[k,cleanRaw(x)]));
  return v;
}
function header(raw, capturedAt){
  return {capture_utc:iso(capturedAt),spot:numberAt(raw,'SPOT SPX\\s*(?:Ⓘ\\s*)?\\$'+NUMBER),net_gex_oi:literalAt(raw,'NET GEX'),net_dex:literalAt(raw,'NET DEX'),net_vanna:literalAt(raw,'NET VANNA'),atm_iv_pct:numberAt(raw,'AVERAGE IV\\s*(?:Ⓘ\\s*)?'+NUMBER+'%'),flip_oi:numberAt(raw,'GAMMA FLIP\\s*(?:Ⓘ\\s*)?'+NUMBER),flip_volume:numberAt(raw,"today's vol\\.\\s*"+NUMBER),put_wall_oi:numberAt(raw,'PUT WALL\\s*(?:Ⓘ\\s*)?'+NUMBER),call_wall_oi:numberAt(raw,'CALL WALL\\s*(?:Ⓘ\\s*)?'+NUMBER),mvs_oi:numberAt(raw,'MVS NET\\s*(?:Ⓘ\\s*)?'+NUMBER),max_pain:numberAt(raw,'MAX PAIN\\s*(?:Ⓘ\\s*)?'+NUMBER),pc_oi:numberAt(raw,'P/C \\(OI\\)\\s*(?:Ⓘ\\s*)?'+NUMBER)};
}
function chartFrame(text, frame){
  const start=text.indexOf('SPX · '+frame);if(start<0)return null;
  const block=text.slice(start,frame==='5m'?text.indexOf('SPX · 15m',start)>start?text.indexOf('SPX · 15m',start):undefined:undefined);
  const value=label=>numberAt(block,label+'\\s*(?:\\?\\s*)?'+NUMBER);
  const bb=block.match(new RegExp('Bollinger Bands \\(20, 2\\)\\s*\\?\\s*'+NUMBER+'\\s*'+NUMBER+'\\s*'+NUMBER));
  return {open:value('\\bO'),high:value('\\bH'),low:value('\\bL'),close_legend:value('\\bC'),vwap:value('VWAP'),sma8:value('SMA \\(8\\)'),sma20:value('SMA \\(20\\)'),sma50:value('SMA \\(50\\)'),sma100:value('SMA \\(100\\)'),sma200:value('SMA \\(200\\)'),bb_upper:num(bb?.[1]),bb_mid:num(bb?.[2]),bb_lower:num(bb?.[3]),macd_display:value('MACD \\(12,26,9\\)'),rsi:value('RSI \\(14\\)'),sma200_distance_percentile:numberAt(block,'SMA 200 distance[\\s\\S]*?\\bp'+NUMBER)};
}

function compileBundle(bundle){
  if(!bundle||typeof bundle!=='object'||!bundle.date||!bundle.expiration)throw Error('El bundle requiere fecha y vencimiento explícitos.');
  const date=bundle.date,expiration=bundle.expiration;
  if(expiration!==date||bundle.selection?.expiration!==expiration||bundle.selection?.symbol!=='SPX')throw Error('Vencimiento 0DTE, fecha de sesión y selección observada no coinciden.');
  const strict=bundle.capture_protocol==='sigma-dom-v2';
  const requiredSections=['Positioning & Levels','Flow Dashboard','Flow & Volatility','📐 Volatility','Options Flow','🔎 Screener','📰 Report','Dark Pool','Interval Map','📅 History','🗺️ Market','🎱 Predictions'];
  if(strict&&requiredSections.some(name=>!bundle.sections?.[name]))throw Error('Recorrido incompleto: falta registrar una pestaña requerida.');
  const chartText=bundle.charts?.text??'',chartTime=iso(bundle.charts?.captured_at);
  const spx=numberAt(chartText,"Standard & Poor's 500\\s*"+NUMBER);
  if(!(spx>0))throw Error('No se encontró la etiqueta de precio SPX en Charts. No se utiliza el cierre de vela como sustituto.');
  if(!Array.isArray(bundle.maps)||bundle.maps.length!==12)throw Error('Se requieren doce vistas: seis griegas × OI/Vol.');
  const names={'Gamma (GEX)':'GEX','Delta (DEX)':'DEX','Vanna (VEX)':'Vanna',Charm:'Charm',Volga:'Volga',Speed:'Speed'},seen=new Set(),strikeSet=new Set(),views=[];
  for(const view of bundle.maps){
    const greek=names[view.greek]??view.greek,basis=view.basis==='Vol. today'?'Vol':view.basis;
    if(!GREEKS.includes(greek)||!['OI','Vol'].includes(basis)||seen.has(greek+'/'+basis))throw Error('Vista de griegas desconocida o duplicada.');seen.add(greek+'/'+basis);iso(view.captured_at);
    if(strict){
      const evidence=view.observation,parts=date.split('-').map(Number),month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][parts[1]-1];
      const expectedGreek=Object.keys(names).find(key=>names[key]===greek),expectedBasis=basis==='Vol'?'Vol. today':'OI';
      if(evidence?.greek!==expectedGreek||evidence?.basis!==expectedBasis||evidence.state!=='ready'||evidence.stable_reads<2||!['already_selected','loading_then_ready','table_changed'].includes(evidence.table_transition)||!['Heat Map',expectedGreek,expectedBasis].every(x=>evidence.active_controls?.includes(x))||!new RegExp('^'+month+'\\s+'+parts[2]+'\\s*\\(0DTE\\)$','i').test(evidence.expiration_column??''))throw Error('Mapa sin identidad, transición o vencimiento acreditados: '+greek+'/'+basis);
    }
    const captureDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(view.captured_at));
    if(captureDate!==date)throw Error('La fecha ET de captura del mapa no coincide con la sesión 0DTE.');
    if(!Array.isArray(view.rows)||!view.rows.length)throw Error('Mapa vacío: '+greek+'/'+basis);
    const rows=new Map();for(const [strike,literal] of view.rows){if(typeof strike!=='number'||!Number.isFinite(strike)||strike<=0||rows.has(strike))throw Error('Strike inválido o duplicado en '+greek+'/'+basis);parseExposure(literal);rows.set(strike,literal);strikeSet.add(strike);}
    views.push({...view,greek,basis,rows});
  }
  const strikes=[...strikeSet].sort((a,b)=>a-b),maps={};
  for(const g of GREEKS){maps[g]={};for(const b of ['OI','Vol']){const v=views.find(v=>v.greek===g&&v.basis===b);maps[g][b]=strikes.map(s=>v.rows.get(s)??null);}}
  const ordered=[...views].sort((a,b)=>Date.parse(a.captured_at)-Date.parse(b.captured_at));
  const headers=ordered.map(v=>header(v.header??'',v.captured_at)),last=headers.at(-1);
  const allTimes=[chartTime,...views.map(v=>v.captured_at),...Object.values(bundle.sections??{}).map(s=>iso(s.captured_at))].sort((a,b)=>Date.parse(a)-Date.parse(b));
  const f=textOf(bundle,'Flow Dashboard'),of=textOf(bundle,'Options Flow'),report=textOf(bundle,'📰 Report'),dark=textOf(bundle,'Dark Pool'),flowVol=textOf(bundle,'Flow & Volatility'),surface=textOf(bundle,'📐 Volatility'),interval=textOf(bundle,'Interval Map'),market=textOf(bundle,'🗺️ Market'),position=textOf(bundle,'Positioning & Levels'),screener=textOf(bundle,'🔎 Screener');
  const calls=amountAt(of,'CALLS VS PUTS[\\s\\S]*?Calls\\s*',1e9),puts=amountAt(of,'CALLS VS PUTS[\\s\\S]*?Puts\\s*',1e9),total=amountAt(of,'TOTAL PREMIUM\\s*',1e9);
  const inconsistencies=[];
  if(bundle.refresh_observation?.provider_completion_verified===false)inconsistencies.push('Lectura nueva de la interfaz tras solicitar refresh a Sigma; finalización de respuesta del proveedor no acreditada por el DOM. Las horas de captura no garantizan la edad de todos los datos.');
  const coverage=Object.fromEntries(Object.entries(bundle.sections??{}).map(([k,s])=>[k,{captured_at:s.captured_at,state:s.observation?.state==='ready'?'observed':s.observation?.state??state(s.text),identity_verified:s.observation?.identity_verified===true}]));
  const ready=requiredSections.filter(k=>coverage[k]?.identity_verified&&coverage[k].state==='observed').length;
  const captureCoverage={protocol:bundle.capture_protocol??'legacy_unverified',maps_verified:strict?views.length:0,sections_visited:requiredSections.filter(k=>coverage[k]).length,sections_ready:ready,complete:strict&&ready===requiredSections.length};
  if(!captureCoverage.complete)inconsistencies.push('Cobertura: '+captureCoverage.maps_verified+'/12 mapas verificados; '+captureCoverage.sections_visited+'/12 pestañas visitadas, '+ready+'/12 con identidad y carga completas. Consultar estados parciales.');
  for(const [name,s] of Object.entries(coverage))if(s.state==='market_closed')inconsistencies.push(name+': Sigma muestra Market Closed; sin predicción actual.');
  if(calls!==null&&puts!==null&&total!==null&&Math.abs(calls+puts-total)>.03)inconsistencies.push('Options Flow: calls '+calls+'B + puts '+puts+'B no coincide con total mostrado '+total+'B; no reconciliado ni corregido.');
  const updated=surface.match(/Updated:\s*([^·\n]+)/)?.[1]?.trim()??null;
  const clock=updated?.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i),surfaceTime=bundle.sections?.['📐 Volatility']?.captured_at;
  const surfaceCaptureClock=surfaceTime?et(surfaceTime):null;
  const updateMinutes=clock?(Number(clock[1])%12+(clock[3].toUpperCase()==='PM'?12:0))*60+Number(clock[2]):null;
  const surfaceCaptureMinutes=surfaceCaptureClock?Number(surfaceCaptureClock.slice(0,2))*60+Number(surfaceCaptureClock.slice(3,5)):null;
  const surfaceStale=updateMinutes===null||surfaceCaptureMinutes===null||Math.abs(surfaceCaptureMinutes-updateMinutes)>3;
  if(surfaceStale&&surface)inconsistencies.push('IV Surface leído a '+surfaceCaptureClock+' ET, pero muestra Updated: '+(updated??'hora desconocida')+'. No utilizar como superficie actual sin validación.');
  if(/Loading/.test(screener))inconsistencies.push('Screener permanece Loading; resultados no acreditados.');
  const latestAt=new Date(allTimes.at(-1));
  const reportPair=report.replace(/([+−-])\s*\$/g,(_,sign)=>'$'+sign).match(new RegExp('SPX\\s*'+AMOUNT+'\\s*'+AMOUNT));
  const quote={spx,vix:numberAt(chartText,'CBOE VIX\\s*'+NUMBER),vix_change_pct:numberAt(chartText,'CBOE VIX\\s*[\\d,.]+\\s*[+−-]?[\\d,.]+\\s*'+NUMBER+'%'),captured_at:chartTime,chart_legend_close_in_progress:chartFrame(chartText,'5m')?.close_legend??null};
  const snapshot={source:'SigmaTrade · compilación automática de DOM visible; sin datos de otros proveedores',date,expiration,capture_window_et:et(allTimes[0])+'–'+et(allTimes.at(-1)),capture_utc_start:allTimes[0],capture_utc_end:allTimes.at(-1),chart_capture_et_approx:et(chartTime),quote,charts:{'5m':chartFrame(chartText,'5m'),'15m':chartFrame(chartText,'15m')},chart_limits:['Leyendas de velas separadas del precio; no acreditan cierre oficial','VWAP es el mostrado por Sigma; volumen del índice no validado','MACD no identificado formalmente como línea o histograma','Percentil de distancia no equivale a probabilidad de reversión'],headers,levels:{flip_oi:last.flip_oi,flip_volume:last.flip_volume,put_wall_oi:last.put_wall_oi,call_wall_oi:last.call_wall_oi,mvs_oi:last.mvs_oi,max_pain:last.max_pain,pc_oi:last.pc_oi,captured_at:last.capture_utc,scope:'Cabecera de la última vista de Heat Map; no hereda niveles de Positioning/Market'},map_capture_utc_start:ordered[0].captured_at,map_capture_utc_end:ordered.at(-1).captured_at,map_scope:'Primera columna del vencimiento '+expiration+'; '+strikes.length+' strikes visibles. No es la cadena completa ni un snapshot simultáneo.',strikes,maps,
    flow_dashboard:{capture_et_approx:et(bundle.sections?.['Flow Dashboard']?.captured_at??chartTime),calls_b:amountAt(f,'Calls\\s*',1e9),puts_b:amountAt(f,'Puts\\s*',1e9),difference_display_m:amountAt(f,'lead\\s*·\\s*',1e6),momentum_display_m:amountAt(f,'MOMENTUM\\s*[▲▼]?\\s*',1e6),momentum_label:f.match(/last \d+ min/)?.[0]??'ventana no verificada',coverage:f.match(/Snapshots:\s*\d+\s*\(([^)]+)\)/)?.[1]??null,snapshot_count:numberAt(f,'Snapshots:\\s*'+NUMBER)},
    options_flow:{capture_et_approx:et(bundle.sections?.['Options Flow']?.captured_at??chartTime),bullish_pct:numberAt(of,NUMBER+'% bullish'),bearish_pct:numberAt(of,NUMBER+'% bearish'),label:of.match(/FLOW METER\s*(\w+)/)?.[1]??null,calls_display_b:calls,puts_display_b:puts,total_premium_display_b:total,total_premium_b:inconsistencies.some(s=>s.startsWith('Options Flow'))?null:total,scope:'Agregados de varios vencimientos y tabla filtrada: población y filtros pueden diferir; no interpretar patas SPREAD como apuestas independientes.'},
    report:{capture_et_approx:et(bundle.sections?.['📰 Report']?.captured_at??chartTime),spx_classified_net_m:amountAt(report,'SPX\\s*',1e6),spx_premium_b:reportPair?parseExposure(reportPair[3].replaceAll(',','').replaceAll('−','-')+reportPair[4])/1e9:null,iv30_previous_close_pct:numberAt(report,'SPX\\t'+NUMBER+'%'),catalysts:(report.split('Catalysts:')[1]??'No se encontró agenda macro ni feed de noticias validado en el Report.').slice(0,4000),scope:'Report en progreso; IV/skew de tablas que dicen cierre previo conservan esa base.'},
    volatility:{capture_et_approx:et(bundle.sections?.['Flow & Volatility']?.captured_at??chartTime),atm_iv_flow_pct:numberAt(flowVol,'ATM\\s*'+NUMBER+'%'),skew25delta_pp:numberAt(flowVol,'Skew 25Δ\\s*'+NUMBER),note:'IV Flow, IV Surface y cabecera son medidas separadas; no promediar.'},
    volatility_surface:{capture_at:surfaceTime??null,ui_updated_label:updated,iv30_pct:numberAt(surface,'IV 30D\\s*(?:Ⓘ\\s*)?'+NUMBER+'%'),iv90_pct:numberAt(surface,'IV 90D\\s*(?:Ⓘ\\s*)?'+NUMBER+'%'),expected_move_display:surface.match(/EXPECTED MOVE\s*(?:Ⓘ\s*)?([^\n]+)/)?.[1]??null,usable_as_current:!surfaceStale&&!!surface,reason:surfaceStale?'Hora de actualización UI no coincide con la lectura o es desconocida; datos registrados, excluidos de señal actual.':'Hora UI próxima a captura; metodología y calidad del proveedor no verificadas.'},
    dark_pool:{capture_et_approx:bundle.sections?.['Dark Pool']?et(bundle.sections['Dark Pool'].captured_at):'Sin lectura',instrument:dark.match(/Dark Pool — ([A-Z.]+)/)?.[1]??null,label:dark.match(/PRESSURE\s*(\w+)/)?.[1]??null,buy_b:amountAt(dark,'PRESSURE\\s*\\w+\\s*',1e9),sell_b:amountAt(dark,'buy\\s*·\\s*',1e9),total_b:amountAt(dark,'DARK POOL\\s*',1e9),lit_blocks_m:amountAt(dark,'LIT BLOCKS\\s*',1e6),side_note:dark.includes('SPX has no tape')?'Proxy de SPX. Clasificación del proveedor, no intención institucional; lados y total no necesariamente comparten población. No calcular porcentajes direccionales.':'Clasificación y alcance no verificados.'},
    interval_map:{capture_et_approx:et(bundle.sections?.['Interval Map']?.captured_at??chartTime),window:interval.match(/intervals \(5 min\) · ([^\n]+)/)?.[1]??null,most_traded_30m_strike:numberAt(interval,'Most traded \\(30 min\\)\\s*\\$'+NUMBER),premium_m:amountAt(interval,'Most traded \\(30 min\\)\\s*\\$[\\d,.]+\\s*',1e6),note:'Actividad por calls/puts, no comprador/vendedor; no es objetivo de precio.'},
    market:{capture_et_approx:et(bundle.sections?.['🗺️ Market']?.captured_at??chartTime),level_asof:market.match(/Levels from the ([^:]+) close/)?.[1]?market.match(/Levels from the ([^:]+) close/)[1]+' close':'No verificado',spx_regime_label:market.match(/SPX\s*(?:Ⓘ\s*)?Γ([+−-])/)?.[1]==='+'?'Gamma positivo':'Gamma negativo/no verificado',spx_flip:numberAt(market,'SPX\\s*(?:Ⓘ\\s*)?Γ[+−-]\\s*flip '+NUMBER),spx_gex:market.match(/SPX\t[^\n]+\n\s*\$([−-]?[\d.]+[MBK])/)?.[1]??null,note:'Niveles del cierre previo y otro universo; no alimentar con ellos el precio o los niveles 0DTE actuales.'},
    positioning_levels:{captured_at:bundle.sections?.['Positioning & Levels']?.captured_at??null,metric:position.match(/Net (\w+) by strike/)?.[1]??null,basis:position.includes("by strike · today's volume")?'Volumen de hoy':null,spot:numberAt(position,'SPOT\\s*'+NUMBER),gamma_flip:numberAt(position,'γ Flip\\s*'+NUMBER),call_wall:numberAt(position,'Call Wall\\s*'+NUMBER),put_wall:numberAt(position,'Put Wall\\s*'+NUMBER),note:'Panel por su propia selección y hora, separado de Heat Map OI.'},
    screener:{captured_at:bundle.sections?.['🔎 Screener']?.captured_at??null,state:state(screener),results:null},
    predictions:{captured_at:bundle.sections?.['🎱 Predictions']?.captured_at??null,state:bundle.sections?.['🎱 Predictions']?.observation?.state??state(textOf(bundle,'🎱 Predictions')),note:'Resultados del modelo de Sigma, no probabilidades verificadas ni instrucciones de operación.'},
    section_coverage:coverage,capture_coverage:captureCoverage,
    quality:{data_badge:bundle.provider_status?.data_badge??null,notice:bundle.provider_status?.notice??null,automatic_updates:false,synchronization:'Corte compuesto de capturas secuenciales, con cabeceras y métricas cambiantes.',inconsistencies,session_state:new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hour12:false}).format(latestAt)>='16:00'?'Incluye lectura posterior a 16:00 ET; no cierre oficial acreditado':'Lecturas anteriores a 16:00 ET'},
    raw_evidence:cleanRaw(bundle),orders_sent:0,compiler_version:'1.1.0'};
  return validateSnapshot(snapshot);
}

return compileBundle})();function normalizeVisibleExposure(value) {
  const literal=value.replace(/👑|\$|\s/g,'').replaceAll('−','-');
  if(!/^-?\d+(?:\.\d+)?[KMB]?$/.test(literal))throw Error('Literal de exposición no reconocido: '+literal);
  return literal;
}

function normalizeVisibleStrike(value) {
  const match=/^\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s*SPOT)?$/.exec(value.replace(/\s+/g,' ').trim());
  if(!match)throw Error('Strike visible no reconocido: '+value);
  const strike=Number(match[1].replaceAll(',',''));
  if(!Number.isFinite(strike)||strike<=0)throw Error('Strike visible inválido.');
  return strike;
}

const SIGMA_SECTIONS = [
  ['Positioning & Levels','Levels map'],['Flow Dashboard','Net Flow'],
  ['Flow & Volatility','Volume — Calls & Puts'],['📐 Volatility','IV 30D'],
  ['Options Flow','Options Flow — SPX'],['🔎 Screener','Contract screener'],
  ['📰 Report','Report for'],['Dark Pool','Dark Pool —'],
  ['Interval Map','Interval Map —'],['📅 History','SPX daily history'],
  ['🗺️ Market','Market map'],['🎱 Predictions','Projection cone by horizon']
];

// Solo DOM visible. Esta misma lectura se usa desde el adaptador CUA de prueba.
function readVisibleSigmaDocument() {
  const text=document.body.innerText;
  const visible=e=>!!e.getClientRects().length;
  const active=e=>e.getAttribute('aria-pressed')==='true'||e.getAttribute('aria-selected')==='true'||/(?:^|\s)[\w-]*_active__/.test(e.className);
  const buttons=[...document.querySelectorAll('button,[role="button"]')].filter(visible);
  const tables=[...document.querySelectorAll('table')].filter(visible);
  if(tables.length>1&&buttons.some(b=>b.textContent.trim()==='Heat Map'&&active(b)))throw Error('Más de una tabla visible en Heat Map; captura ambigua.');
  const table=tables[0];
  return {
    url:location.href,text,
    active:buttons.filter(active).map(b=>b.textContent.replace(/\s+/g,' ').trim()),
    table:table?[...table.querySelectorAll('tr')].filter(visible).map(r=>[...r.querySelectorAll('th,td')].filter(visible).slice(0,2).map(c=>c.textContent.trim())):[],
    table_signature:table?.innerText??'',
    captured_at:new Date().toISOString()
  };
}

// El recorrido no depende de APIs privadas ni de una herramienta de control concreta.
async function captureSigmaFlow(expiration, date, driver) {
  const initial=await driver.read(),url=new URL(initial.url);
  if(url.hostname!=='web.sigma.trade'||!url.pathname.startsWith('/terminal'))throw Error('Ejecuta el capturador dentro del terminal de SigmaTrade.');
  if(!/^\d{4}-\d\d-\d\d$/.test(expiration)||expiration!==date)throw Error('Este capturador requiere vencimiento 0DTE explícito, igual a la fecha de sesión.');
  const now=()=>driver.now?.()??Date.now();
  if(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()))!==date)throw Error('La fecha de sesión debe coincidir con hoy en Nueva York.');
  const deadline=now()+180000;
  const section=o=>o.text.split('How to read this')[1]??'';
  const header=o=>{const s=o.text,start=s.indexOf('SPOT SPX'),end=s.indexOf('Positioning & Levels');return start>=0&&end>start?s.slice(start,end):'';};
  const chartText=o=>{const s=o.text,i=s.indexOf('Charts\nv2');return i>=0?s.slice(i+9):s.slice(s.indexOf('SPX\nStandard & Poor'));};
  const loading=o=>/\b(?:Loading|Building|Fetching)\b/i.test(section(o));
  const click=async name=>{if(now()>=deadline)throw Error('Límite de captura de 3 minutos alcanzado.');await driver.click(name);};
  const wait=async(predicate,timeout=10000)=>{
    const end=Math.min(deadline,now()+timeout);let last=null;
    while(now()<end){last=await driver.read();if(predicate(last))return last;await driver.pause(250);}
    throw Error('Sigma no terminó de mostrar la vista requerida. No se reemplazan datos faltantes.');
  };
  const dateParts=expiration.split('-').map(Number),month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][dateParts[1]-1];
  const verifyColumn=column=>{if(!new RegExp('^'+month+'\\s+'+dateParts[2]+'\\s*\\(0DTE\\)$','i').test(column))throw Error('La columna del mapa no corresponde al 0DTE solicitado: '+column);};
  const bundle={date,expiration,capture_protocol:'sigma-dom-v2',maps:[],sections:{},selection:{symbol:'SPX',expiration,method:'Fecha de columna, controles activos y transición de tabla comprobados en cada mapa; dos lecturas coherentes'}};
  await click('Charts');let o=await wait(o=>o.text.includes('SPX · 5m')&&/Standard & Poor.*\n[\d,]+\.\d+/s.test(o.text));
  bundle.charts={captured_at:o.captured_at,text:chartText(o)};
  await click('Greeks Exposure');await wait(o=>o.text.includes('EXPIRATIONS'));await click('↻');await click('Heat Map');await wait(o=>o.table.length>1&&o.active.includes('Heat Map'));
  bundle.refresh_observation={control:'Refresh now (↻)',requested:true,provider_completion_verified:false,note:'Sigma reinicia el contador; no expone un fin de respuesta del proveedor verificable por DOM. Se capturan nuevas lecturas de lo mostrado, con sus edades y limitaciones.'};
  for(const [greek,code] of [['Gamma (GEX)','GEX'],['Delta (DEX)','DEX'],['Vanna (VEX)','VEX'],['Charm','Charm'],['Volga','Volga'],['Speed','Speed']]){
    for(const basis of ['OI','Vol. today']){
      const before=await driver.read(),changed=!before.active.includes(greek)||!before.active.includes(basis);
      if(!before.active.includes(greek))await click(greek);
      if(!(await driver.read()).active.includes(basis))await click(basis);
      let previous=null,stable=0,sawLoading=false;
      o=await wait(current=>{
        sawLoading||=loading(current)||current.table.length<2;
        const s=section(current).replace(/\s+/g,' '),volume=s.includes("Heatmap · today's volume");
        if(!current.active.includes('Heat Map')||!current.active.includes(greek)||!current.active.includes(basis)||!new RegExp(code+' Heatmap','i').test(s)||volume!==(basis==='Vol. today')||loading(current)||current.table.length<2){stable=0;return false;}
        verifyColumn(current.table[0]?.[1]??'');
        if(changed&&!sawLoading&&current.table_signature===before.table_signature){stable=0;return false;}
        stable=current.table_signature===previous?stable+1:1;previous=current.table_signature;
        return stable>=2;
      });
      const column=o.table[0][1];verifyColumn(column);
      const rows=o.table.filter(r=>r.length===2&&/^\$\s*\d/.test(r[0])).map(r=>[normalizeVisibleStrike(r[0]),normalizeVisibleExposure(r[1])]);
      if(!rows.length)throw Error('Mapa sin strikes verificables.');
      bundle.maps.push({greek,basis,captured_at:o.captured_at,rows,header:header(o),observation:{greek,basis,expiration_column:column,active_controls:o.active.filter(x=>['Heat Map',greek,basis].includes(x)),stable_reads:stable,table_transition:!changed?'already_selected':sawLoading?'loading_then_ready':'table_changed',state:'ready'}});
      driver.report?.({kind:'map',name:greek+'/'+basis,count:rows.length});
    }
  }
  bundle.selection.expiration_column=bundle.maps[0].observation.expiration_column;
  for(const [name,identity] of SIGMA_SECTIONS){
    await click(name);let last=null;
    try{o=await wait(current=>{last=current;return current.active.includes(name)&&(section(current).includes(identity)||(name==='🎱 Predictions'&&section(current).includes('Predictions are available during market hours')))&&!loading(current);});}
    catch(error){
      if(now()>=deadline)throw error;
      const verified=last?.active.includes(name)&&section(last).includes(identity);
      bundle.sections[name]={captured_at:last?.captured_at??new Date(now()).toISOString(),text:verified?section(last):'',header:verified?header(last):'',observation:{identity,identity_verified:!!verified,state:verified?'loading_or_partial':'unavailable',reason:error.message}};
      driver.report?.({kind:'section',name,state:bundle.sections[name].observation.state});continue;
    }
    const closed=name==='🎱 Predictions'&&section(o).includes('Predictions are available during market hours');
    bundle.sections[name]={captured_at:o.captured_at,text:section(o),header:header(o),observation:{identity:closed?'Predictions are available during market hours':identity,identity_verified:true,state:closed?'market_closed':'ready'}};
    driver.report?.({kind:'section',name,state:bundle.sections[name].observation.state});
  }
  await click('Charts');o=await wait(o=>o.text.includes('SPX · 5m')&&o.text.includes('VWAP')&&/Standard & Poor.*\n[\d,]+\.\d+/s.test(o.text));
  // Las cotizaciones de la watchlist se cargan después del chart. Sin valor tras
  // la espera, el compilador conserva VIX=null; nunca reutiliza un corte anterior.
  try{o=await wait(current=>{o=current;return /CBOE VIX\s*[\d,]+\.\d+/.test(current.text);},5000);}catch(error){if(now()>=deadline)throw error;}
  bundle.charts={captured_at:o.captured_at,text:chartText(o)};
  bundle.coverage={maps_verified:bundle.maps.length,sections_visited:Object.keys(bundle.sections).length,sections_ready:Object.values(bundle.sections).filter(s=>s.observation.state==='ready').length};
  bundle.coverage.complete=bundle.coverage.maps_verified===12&&bundle.coverage.sections_ready===SIGMA_SECTIONS.length;
  return bundle;
}

async function captureVisibleSigma(expiration,date,{shouldStop=()=>false,progress=()=>{}}={}) {
  return captureSigmaFlow(expiration,date,{
    read:async()=>{if(shouldStop())throw Error('El panel se desconectó.');return readVisibleSigmaDocument();},
    pause:ms=>new Promise(resolve=>setTimeout(resolve,ms)),
    report:step=>progress(step.name+' · '+(step.state??step.count+' strikes')),
    click:async name=>{
      if(shouldStop())throw Error('El panel se desconectó.');
      // La navegación principal de Sigma también expone controles con role=button.
      const matches=[...document.querySelectorAll('button,[role="button"]')].filter(b=>b.getClientRects().length&&(b.textContent.replace(/\s+/g,' ').trim()===name||b.querySelector('[class*="scanner_analyticsTabLabel__"]')?.textContent.trim()===name));
      if(matches.length!==1)throw Error('Control no único o no disponible: '+name);
      matches[0].click();
    }
  });
}

const BRIDGE_PROTOCOL='sigma-panel-session-v1';
const SIGMA_ORIGIN='https://web.sigma.trade';
const PANEL_URL='https://ivanesteva90.github.io/time-slot-regime-monitor/sigma-panel/index.html?v=bridge-1';
const tokenOK=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const dateOK=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
function token(w){return [...w.crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');}
function message(type,fields={}){return {protocol:BRIDGE_PROTOCOL,type,...fields};}
function withinLimit(value){return new TextEncoder().encode(JSON.stringify(value)).length<=MAX_FILE_BYTES;}

function validateFreshCapture(value,expiration,requested,lastEnd,now){
  if(!withinLimit(value))throw Error('La respuesta excede 2 MB.');
  const snapshot=validateSnapshot(value),start=Date.parse(snapshot.capture_utc_start),end=Date.parse(snapshot.capture_utc_end);
  if(snapshot.expiration!==expiration||snapshot.date!==expiration)throw Error('El vencimiento recibido no coincide con la solicitud.');
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<requested||end<start||end>now+5000||end<=lastEnd)throw Error('La respuesta no acredita una captura nueva posterior a Refresh.');
  return snapshot;
}

class SigmaBridgeClient {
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
function startSigmaBridge({host=window,expiration,panelURL=PANEL_URL,capture,onStatus=()=>{},now=()=>Date.now()}){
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

try{if(document.getElementById('sigma-panel-session-status'))throw Error('Ya hay un puente en esta pestaña. Usa su botón Terminar antes de abrir otro.');const expiration=prompt('Vencimiento 0DTE para esta sesión (YYYY-MM-DD):',new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));if(expiration){let status;const session=startSigmaBridge({expiration,capture:async({isActive,progress})=>compileBundle(await captureVisibleSigma(expiration,expiration,{shouldStop:()=>!isActive(),progress})),onStatus:(_,description)=>{if(status)status.textContent=description;}});const box=document.createElement('aside');box.id='sigma-panel-session-status';box.style.cssText='position:fixed;bottom:16px;right:16px;z-index:2147483647;max-width:340px;background:#101827;color:#fff;padding:14px;border:1px solid #38bdf8;border-radius:12px;font:14px system-ui';status=document.createElement('p');status.textContent='Puente de datos iniciado. Esperando enlace con el panel…';const stop=document.createElement('button');stop.textContent='Terminar puente';stop.onclick=()=>{session.dispose();box.remove();};box.append(status,stop);document.body.append(box);}}catch(error){alert('No se pudo conectar Sigma: '+error.message);}})();
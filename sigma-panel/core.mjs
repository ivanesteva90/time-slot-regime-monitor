export const GREEKS = ['GEX', 'DEX', 'Vanna', 'Charm', 'Volga', 'Speed'];
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

export function parseExposure(text) {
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

export function validateSnapshot(raw) {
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

export function parseSnapshot(text) {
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

export class SnapshotStore {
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

export function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
export function format(v, max = 2) { return finite(v) ? new Intl.NumberFormat('en-US', {maximumFractionDigits: max}).format(v) : 'Sin dato'; }
export function signed(v) { return finite(v) ? (v > 0 ? '+' : '') + format(v) : 'Sin dato'; }
export function compact(v) {
  if (!finite(v)) return 'Sin dato';
  const a = Math.abs(v);
  return a >= 1e9 ? format(v / 1e9) + 'B' : a >= 1e6 ? format(v / 1e6) + 'M' : a >= 1e3 ? format(v / 1e3) + 'K' : format(v);
}

export function profile(data, greek, basis) {
  const values = data.maps?.[greek]?.[basis];
  if (!values) return [];
  return data.strikes.map((strike, i) => ({strike, literal: values[i], value: values[i] === null ? null : parseExposure(values[i])})).sort((a, b) => a.strike - b.strike);
}

export function strongest(data, greek, basis) {
  return profile(data, greek, basis).filter(r => r.value !== null).reduce((best, r) => !best || Math.abs(r.value) > Math.abs(best.value) ? r : best, null);
}

export function signTransitions(rows) {
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    if (a.value !== null && b.value !== null && a.value * b.value < 0) out.push([a.strike, b.strike]);
  }
  return out;
}

export const DEFINITIONS = {
  GEX: ['¿Dónde cambia la respuesta de delta al precio?', 'Gamma mide el cambio de delta con el precio. Un GEX positivo puede favorecer amortiguación bajo los supuestos del proveedor; no demuestra un rango ni garantiza un techo.'],
  DEX: ['¿Dónde está la exposición delta calculada?', 'Describe sensibilidad al precio. El signo no prueba compras nuevas ni la dirección de las coberturas reales.'],
  Vanna: ['¿Qué ocurre con delta si cambia la IV?', 'Relaciona delta y volatilidad implícita. Para traducirlo a presión compradora o vendedora faltan inventarios, movimiento de IV y convención del modelo.'],
  Charm: ['¿Cómo cambia delta por el paso del tiempo?', 'Es sensibilidad al tiempo. Cerca del vencimiento merece vigilancia, pero Charm positivo no significa que el SPX deba subir. Escala temporal no verificada.'],
  Volga: ['¿Cómo cambia vega si cambia la IV?', 'Describe sensibilidad no lineal a volatilidad, no una dirección del índice. Sus magnitudes no se suman a las de otras griegas.'],
  Speed: ['¿Cómo cambia gamma al moverse el precio?', 'La respuesta de gamma puede modificarse al cruzar un strike. Speed no mide la velocidad del precio ni predice su dirección.'],
};

export function translateProfile(data, greek, basis) {
  const rows = profile(data, greek, basis), best = strongest(data, greek, basis);
  const crossings = signTransitions(rows);
  return {question: DEFINITIONS[greek][0], meaning: DEFINITIONS[greek][1],
    observation: best ? `Mayor magnitud entre los strikes cargados: ${format(best.strike)} · ${best.literal}.` : 'Sin valores observados para esta base.',
    transition: crossings.length ? 'Cambio de signo entre ' + crossings.map(([a, b]) => `${format(a)} y ${format(b)}`).join('; ') + '. No es una señal de entrada.' : 'No se observa cambio de signo entre los valores consecutivos disponibles.',
    basis: basis === 'OI' ? 'OI: contratos abiertos reportados; no equivale a actividad nueva de hoy.' : 'Volumen: actividad acumulada; no acredita inventario abierto ni compras netas.'};
}

export function levelRows(d) {
  const items = [['Flip OI', d.levels?.flip_oi], ['Put wall OI', d.levels?.put_wall_oi], ['VWAP 5m', d.charts?.['5m']?.vwap], ['Flip volumen', d.levels?.flip_volume], ['SMA8 5m', d.charts?.['5m']?.sma8], ['GEX vol. local', strongest(d, 'GEX', 'Vol')?.strike], ['Call wall OI', d.levels?.call_wall_oi]];
  return items.filter(([, value]) => finite(value)).map(([name, value]) => ({name, value, distance: Math.round((value - d.quote.spx) * 100) / 100}));
}

export function freshness(d, now = Date.now()) {
  const stamp = d.map_capture_utc_end;
  if (!stamp) return {label: 'Antigüedad exacta desconocida', tone: 'warn'};
  const minutes = (now - Date.parse(stamp)) / 60000;
  if (minutes < -2) return {label: 'Hora del mapa futura: revisar reloj o corte', tone: 'bad'};
  const age = Math.max(0, Math.floor(minutes));
  return {label: `Mapa capturado hace ${age < 60 ? age + ' min' : Math.floor(age / 60) + ' h ' + age % 60 + ' min'} · demás secciones pueden tener otras horas`, tone: minutes > 15 ? 'warn' : 'neutral'};
}

export function overview(d) {
  const v5 = d.charts?.['5m']?.vwap, v15 = d.charts?.['15m']?.vwap, spot = d.quote.spx;
  const both = finite(v5) && finite(v15);
  const where = both ? (spot > Math.max(v5, v15) ? 'Precio sobre ambos VWAP' : spot < Math.min(v5, v15) ? 'Precio bajo ambos VWAP' : 'Precio entre los VWAP') : 'Ubicación frente a VWAP incompleta';
  return {title: `${where}; confirmar con cierres`, detail: both ? `SPX está ${signed(spot - v5)} puntos frente a VWAP 5m y ${signed(spot - v15)} frente a VWAP 15m. Las leyendas del corte no acreditan velas cerradas.` : 'Faltan referencias para evaluar esta relación. No se sustituyen por cero.'};
}

export function crossReadings(d) {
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

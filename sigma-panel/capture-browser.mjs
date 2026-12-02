export function normalizeVisibleExposure(value) {
  const literal=value.replace(/👑|\$|\s/g,'').replaceAll('−','-');
  if(!/^-?\d+(?:\.\d+)?[KMB]?$/.test(literal))throw Error('Literal de exposición no reconocido: '+literal);
  return literal;
}

export function normalizeVisibleStrike(value) {
  const match=/^\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s*SPOT)?$/.exec(value.replace(/\s+/g,' ').trim());
  if(!match)throw Error('Strike visible no reconocido: '+value);
  const strike=Number(match[1].replaceAll(',',''));
  if(!Number.isFinite(strike)||strike<=0)throw Error('Strike visible inválido.');
  return strike;
}

export async function captureVisibleSigma(expiration, date) {
  if(location.hostname!=='web.sigma.trade'||!location.pathname.startsWith('/terminal'))throw Error('Ejecuta el capturador dentro del terminal de SigmaTrade.');
  if(!/^\d{4}-\d\d-\d\d$/.test(expiration)||expiration!==date)throw Error('Este capturador requiere vencimiento 0DTE explícito, igual a la fecha de sesión.');
  if(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())!==date)throw Error('La fecha de sesión debe coincidir con hoy en Nueva York.');
  const deadline=Date.now()+180000;
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const label=el=>el.textContent.replace(/\s+/g,' ').trim();
  const visible=el=>!!el.getClientRects().length;
  const text=()=>document.body.innerText;
  const wait=async(predicate,timeout=10000)=>{const end=Math.min(deadline,Date.now()+timeout);while(Date.now()<end){if(predicate())return;await sleep(180)}throw Error('Sigma no terminó de mostrar la vista requerida. No se reemplazan datos faltantes.');};
  const click=async name=>{if(Date.now()>deadline)throw Error('Límite de captura de 3 minutos alcanzado.');const matches=[...document.querySelectorAll('button')].filter(b=>visible(b)&&label(b)===name);if(matches.length!==1)throw Error('Control no único o no disponible: '+name);matches[0].click();await sleep(250);};
  const header=()=>{const s=text();return s.slice(s.indexOf('SPOT SPX'),s.indexOf('Positioning & Levels'));};
  const chartText=()=>{const s=text(),i=s.indexOf('Charts\nv2');return i>=0?s.slice(i+9):s.slice(s.indexOf('SPX\nStandard & Poor'));};
  const section=()=>{const s=text();return s.split('How to read this')[1]??'';};
  const dateParts=expiration.split('-').map(Number),month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][dateParts[1]-1];
  const bundle={date,expiration,maps:[],sections:{},selection:{symbol:'SPX',expiration,method:'Primera columna del Heat Map validada por etiqueta de fecha; sin acceso a APIs ocultas'}};
  await click('Charts');await wait(()=>text().includes('SPX · 5m')&&/Standard & Poor.*\n[\d,]+\.\d+/s.test(text()));
  bundle.charts={captured_at:new Date().toISOString(),text:chartText()};
  await click('Greeks Exposure');await wait(()=>text().includes('EXPIRATIONS'));await click('Heat Map');await wait(()=>document.querySelector('table tr'));
  const actualColumn=document.querySelector('table tr')?.querySelectorAll('th,td')[1]?.textContent.trim()??'';
  if(!new RegExp(month+'\\s+'+dateParts[2]+'\\b','i').test(actualColumn)||!actualColumn.includes('0DTE'))throw Error('La primera columna del mapa no corresponde al 0DTE solicitado: '+actualColumn);
  bundle.selection.expiration_column=actualColumn;
  for(const [greek,code] of [['Gamma (GEX)','GEX'],['Delta (DEX)','DEX'],['Vanna (VEX)','VEX'],['Charm','Charm'],['Volga','Volga'],['Speed','Speed']]){
    await click(greek);
    for(const basis of ['OI','Vol. today']){
      await click(basis);
      await wait(()=>{const s=section().replace(/\s+/g,' ');return new RegExp(code+' Heatmap','i').test(s)&&(basis==='Vol. today'?s.includes("today's volume"):!s.includes("Heatmap · today's volume"))&&document.querySelectorAll('table tr').length>1});
      const rows=[...document.querySelectorAll('table tr')].map(r=>[...r.querySelectorAll('th,td')].slice(0,2).map(c=>c.textContent.trim())).filter(r=>r.length===2&&/^\$\s*\d/.test(r[0])).map(r=>[normalizeVisibleStrike(r[0]),normalizeVisibleExposure(r[1])]);
      bundle.maps.push({greek,basis,captured_at:new Date().toISOString(),rows,header:header()});
    }
  }
  for(const name of ['Positioning & Levels','Flow Dashboard','Flow & Volatility','📐 Volatility','Options Flow','🔎 Screener','📰 Report','Dark Pool','Interval Map','📅 History','🗺️ Market','🎱 Predictions']){
    await click(name);await sleep(450);if(/^\s*(Loading|Building|Fetching)/.test(section()))await sleep(1000);
    bundle.sections[name]={captured_at:new Date().toISOString(),text:section(),header:header()};
  }
  await click('Charts');await wait(()=>text().includes('SPX · 5m')&&text().includes('VWAP'));
  bundle.charts={captured_at:new Date().toISOString(),text:chartText()};
  return bundle;
}

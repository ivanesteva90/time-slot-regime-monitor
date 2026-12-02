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

export const SIGMA_SECTIONS = [
  ['Positioning & Levels','Levels map'],['Flow Dashboard','Net Flow'],
  ['Flow & Volatility','Volume — Calls & Puts'],['📐 Volatility','IV 30D'],
  ['Options Flow','Options Flow — SPX'],['🔎 Screener','Contract screener'],
  ['📰 Report','Report for'],['Dark Pool','Dark Pool —'],
  ['Interval Map','Interval Map —'],['📅 History','SPX daily history'],
  ['🗺️ Market','Market map'],['🎱 Predictions','Projection cone by horizon']
];

// Solo DOM visible. Esta misma lectura se usa desde el adaptador CUA de prueba.
export function readVisibleSigmaDocument() {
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
export async function captureSigmaFlow(expiration, date, driver) {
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

export async function captureVisibleSigma(expiration,date,{shouldStop=()=>false,progress=()=>{}}={}) {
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

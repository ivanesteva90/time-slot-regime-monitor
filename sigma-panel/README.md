# Sigma Data Translator

Panel estático independiente de la Mac, con el estilo del SPXW Net Exit Calculator.
Publicar únicamente `index.html`, `styles.css`, `app.mjs`, `core.mjs` y este README
en `sigma-panel/` de la rama `gh-pages`. No requiere compilación ni dependencias.

## Datos y Refresh

El sitio se abre sin datos. Cargar un corte JSON normalizado de SigmaTrade, o pegar
el JSON en el área correspondiente. El archivo permanece en la memoria del navegador:
no se sube, no se guarda en almacenamiento web y no se incluye en el repositorio.
No hay conexiones de datos ni scripts externos; CSP bloquea `connect-src`.

En navegadores que ofrecen `showOpenFilePicker`, Refresh relee el archivo elegido
mientras tenga permiso. En otros navegadores pide seleccionar de nuevo el archivo
actualizado. Un archivo idéntico se marca «Releído sin cambios». Un error conserva
el último corte válido. Leer un archivo no obtiene una nueva captura de Sigma.
La hora de lectura del dispositivo se muestra separada de la captura de mercado.

## Contrato del corte

Campos requeridos: `source` identificado como SigmaTrade, `date`, `expiration`,
`capture_window_et`, `quote.spx`, `strikes`, y al menos una serie
`maps.{GEX,DEX,Vanna,Charm,Volga,Speed}.{OI,Vol}`. Cada serie se alinea con `strikes`.
Sus elementos conservan el literal Sigma (`K`, `M`, `B`) o `null` para un hueco.
No admite valores no finitos, duplicados ni archivos mayores de 2 MB.
El vencimiento es explícito; solo se muestra 0DTE cuando coincide con la sesión.

Metadatos opcionales: `charts`, `levels`, `headers`, `flow_dashboard`,
`options_flow`, `volatility`, `dark_pool`, `interval_map`, `report`, `market`,
`quality`, `chart_limits`, `map_scope`, `map_capture_utc_start/end`.
Las fechas exactas del mapa deben incluir zona horaria. Los campos aproximados
no se convierten en horas exactas. Un corte puede contener secciones de edades
y universos diferentes; el panel no los fuerza a coincidir.

## Verificación local

Desde la raíz del proyecto de desarrollo:

```sh
node --test web/sigma-panel/test/core.test.mjs
python3 -m http.server 8080 --bind 127.0.0.1 --directory web/sigma-panel
```

Abrir `http://127.0.0.1:8080/`. Servir por HTTP/HTTPS para cargar módulos.
El servidor local es solo para desarrollo: el sitio publicado funciona sin él.

## Lectura

GEX filtra régimen, no activa entradas. OI y volumen se mantienen separados.
Prima call/put no equivale a sentimiento. Market y IV30 del cierre previo no se
presentan como 0DTE actual. Dark pool de SPY se identifica como proxy. Los signos
de Vanna/Charm/Speed no se traducen directamente a órdenes dealer y un percentil
no es una probabilidad de reversión. Los escenarios son condiciones a contrastar,
sin ejecución de órdenes ni promesas de ingresos.

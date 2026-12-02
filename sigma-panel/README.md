# Sigma Data Translator

Panel estático independiente de la Mac, con el estilo del SPXW Net Exit Calculator.
Publicar los archivos del panel y, opcionalmente, del capturador descritos abajo,
en `sigma-panel/` de la rama `gh-pages`. Nunca publicar los cortes de datos.
El panel y compilador no requieren instalación de dependencias.

## Refresh desde la sesión de Sigma

`capture.html` ofrece un puente autocontenido. El usuario lo activa una vez en
su pestaña autenticada de Sigma (consola o marcador compatible), indica el
vencimiento 0DTE y el script abre el panel alojado en GitHub Pages del usuario.
Con ambas pestañas enlazadas, Refresh solicita un recorrido nuevo de la interfaz,
compila el resultado y lo recibe por `postMessage`; no carga un JSON anterior.
No necesita un servidor local, API privada ni credenciales en el código.

El enlace valida origen, ventana, nonce efímero y petición. Solo acepta capturas,
serializa el trabajo y rechaza respuestas atrasadas, vencimientos distintos y
horas de lectura previas a la solicitud. Una recarga de Sigma termina la sesión.
El transporte omite `raw_evidence`, mantiene el límite de 2 MB y no envía datos a
servidores. CSP mantiene `connect-src 'none'`. El destino es exclusivamente
`https://ivanesteva90.github.io/time-slot-regime-monitor/sigma-panel/index.html`;
no usar el origen compartido de RawGitHack para el puente.

**Estado de validación:** protocolo cubierto por tests y fallo sin enlace probado
en navegador. Activación dentro de Sigma, handshake entre pestañas y dos Refresh
reales consecutivos siguen pendientes. La prueba CUA previa no acredita este
nuevo enlace. Puede bloquearlo la apertura de ventanas, la ejecución del script
o una política que separe las pestañas. No se declara conexión si falla.

Un corte nuevo es una nueva lectura de lo mostrado por Sigma. Se solicita su
refresco nativo, pero el DOM no acredita el fin de actualización del proveedor.
Una hora de captura nueva no transforma datos antiguos en cotizaciones actuales;
el panel conserva avisos de edades, incompatibilidades y mercado cerrado.

## Compilación y archivos como alternativa

El capturador de archivo conserva descarga JSON y el compilador está disponible en
`compile.html` o mediante CLI. Importar un archivo no conecta la sesión; Refresh
sin puente muestra un error y conserva el corte. Releer archivo es una acción
aparte, disponible cuando el navegador mantiene un handle autorizado.

```sh
node scripts/build_sigma_capture.mjs
node scripts/compile_sigma_snapshot.mjs captura.json salida.json
node --test web/sigma-panel/test/*.test.mjs
```

El flujo CUA anterior (17:05:03–17:05:21 ET del 2 de diciembre de 2026) comprobó
12 mapas × 31 strikes = 372 valores, 12 pestañas visitadas, 11 listas y Predictions
cerrado. La versión actual también filtra tablas/filas/celdas visibles y rechaza
tablas ambiguas. Los datos, bundles y manifiestos permanecen privados y fuera de
Git. El panel no usa almacenamiento web persistente ni analítica.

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

# Sigma Data Translator

Panel estático independiente de la Mac, con el estilo del SPXW Net Exit Calculator.
Publicar los archivos del panel y, opcionalmente, del capturador descritos abajo,
en `sigma-panel/` de la rama `gh-pages`. Nunca publicar los cortes de datos.
El panel y compilador no requieren instalación de dependencias.

## Refresh persistente con extensión local

`extension.html` contiene instalación y permisos; el ZIP 0.1.0 contiene solo el
código de la extensión. Se instala mediante el procedimiento oficial de desarrollo
de Chrome, con autorización expresa del usuario. El navegador integrado no expone
un instalador de extensiones en las herramientas disponibles. No se declara
instalada ni validada contra Sigma por las pruebas locales.

Manifest V3: content scripts estáticos ISOLATED, frame superior, solo en
`https://web.sigma.trade/terminal/*` y el `sigma-panel/index.html` propio de GitHub
Pages. Único permiso API: storage. Usa storage.session exclusivamente para tabId,
documentId y preferencia de pestaña; nunca datos de mercado, cuentas ni claves.
No requiere cookies, tabs, debugger, scripting, permisos host adicionales,
all_urls, código remoto ni APIs privadas. El worker redescubre documentos con ping
por documentId tras suspensión. La captura corre en el content script Sigma, con
heartbeat solo mientras trabaja. Si el worker desaparece, se cancela la captura;
no se repite automáticamente. El próximo Refresh es una solicitud nueva.

El panel indica vencimiento 0DTE explícito. Refresh solicita un recorrido real,
valida petición/remitente/timestamps y recibe solo el modelo compilado, sin DOM
bruto ni archivo manual. Dos lecturas nuevas del DOM no acreditan actualización
uniforme del proveedor: se conservan edades, avisos y estado de mercado.

Estado de la versión 0.1.0: 50 pruebas locales pasan. La extensión fue instalada
por la UI de Chrome con autorización, se inició sesión normalmente en Sigma y se
comprobaron dos Refresh reales con ventanas de captura distintas, sin importar ni
pegar JSON. El segundo funcionó después de una espera explícita superior a 30s.
Se verificaron las doce vistas del panel, 31 strikes por vista. Las capturas se
realizaron después del cierre; Predictions mostró Market Closed y se conservaron
los avisos del proveedor. No se acreditó terminación efectiva del worker.

Precondiciones comprobadas: mismo perfil de Chrome, ambas pestañas abiertas,
Charts configurado con SPX a 5m y 15m, y vencimiento 0DTE explícito. Un primer
intento con SPY30m se detuvo sin sustituir datos; se ajustó Charts por UI. Siguen
pendientes mercado abierto, recarga posterior de ambas páginas y sesión expirada.
El README del ZIP refleja su estado al construirse; se conserva el paquete 0.1.0
probado sin modificar su contenido. La evidencia detallada permanece privada.

## Alternativa anterior: puente efímero por sesión

El lanzador también conserva el script de consola/marcador que abre el panel por
postMessage. Requiere una activación por sesión; no es el mecanismo persistente.
Ese arranque real tampoco se acredita por pruebas CUA. La extensión conectada
es prioritaria; si no está conectada y existe un puente manual válido, se utiliza
ese puente y se muestra su estado. Sin ninguno, Refresh falla y conserva el corte.
No sustituye una captura por lectura de archivo. CSP mantiene connect-src none.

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

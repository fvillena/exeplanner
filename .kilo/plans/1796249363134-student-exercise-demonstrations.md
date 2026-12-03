# Demostraciones de ejercicios en estudiante

## Decisiones

- Boton «Ver demostracion» junto al nombre en estudiante; abre un dialogo, sin ensanchar la tabla ni repetir el medio por semana.
- Los nuevos ejercicios de biblioteca reciben automaticamente su animacion. En cualquier ejercicio existente, tambien manual, el prescriptor puede elegir, cambiar o quitar la animacion desde biblioteca sin sustituir nombre, descripcion, tipo, dosis, IDs, ejecuciones o fechas.
- No asociar por nombre ni migrar planes. Sin medios, todo funciona como ahora. No se exige demostracion a ejercicios manuales.
- El esquema usa `media.animationUrl` para una demostracion animada (GIF ahora, video en el futuro) y `media.imageUrl` para una imagen estatica destinada al PDF futuro. No usar `gifUrl`, `videoUrl` ni ID de biblioteca.
- Guardar solo rutas en MongoDB/JSON, nunca archivos ni base64. Mantener `version: 2`. El directorio existente `videos` no se renombra: contiene GIF y sus rutas publicadas deben seguir estables.
- Esta implementacion muestra los GIF actuales en web y prepara/preserva ambos campos. Reproduccion de video, imagenes en PDF, generacion de estaticas, carga de archivos y URLs externas quedan para despues. No usar un GIF como si fuera la imagen estatica ni extraer automaticamente un fotograma.

## Contrato

Ejemplo actual de un ejercicio con demostracion:

```json
{
  "id": 12,
  "name": "Sentadilla",
  "media": {
    "animationUrl": "/exercise-media/videos/0001-2gPfomN.gif"
  }
}
```

- `media` es un objeto opcional estricto dentro de la definicion estructural del ejercicio de `sessions`, nunca dentro de su prescripcion semanal. `animationUrl` e `imageUrl` son cadenas opcionales de hasta 512 caracteres. Debe existir al menos una si se incluye el objeto.
- Validacion actual de `animationUrl`: `^/exercise-media/videos/[A-Za-z0-9_-]+\.gif$`.
- Validacion actual de `imageUrl`: `^/exercise-media/images/[A-Za-z0-9_-]+\.(png|jpg|jpeg|webp)$`. Se puede conservar/importar/enviar por MCP como metadato preparado, pero no se proporciona selector ni render PDF en esta fase. No se presupone que existan archivos estaticos en el catalogo actual.
- No admitir `null`, cadenas vacias, objetos vacios, campos desconocidos, URLs absolutas, `//`, consultas, fragmentos, escapes porcentuales, traversal, SVG ni datos embebidos. Al quitar animacion, conservar `imageUrl`; si no queda ningun campo, omitir `media`.
- Validar coherentemente en REST, MCP e importacion; validar antes de sustituir un borrador importado y antes de usar un valor persistido como `src`. No comprobar existencia de archivos al guardar ni hacer peticiones desde backend.
- Las rutas son relativas a la raiz del origen publico de la aplicacion, no al conector MCP ni al equipo del cliente. Una futura ampliacion a MP4/WebM cambiara validacion y render, no el nombre ni la estructura de estos campos.

## Implementacion

1. **Validacion y conversiones.** Definir una validacion pequena y pura compartible entre navegador y Node, sin DOM, React, Vite, `fetch` ni carga de catalogo al importar. Preservar `media` en `normalizePlan`, `toSchemaPlan`, duplicacion, importacion/exportacion y conversion alternativa `weeks` de `server/plans.js`. En esta ultima excluir `media` del objeto semanal que actualmente expande todo el ejercicio, sin refactorizar campos ajenos. No alterar IDs locales. Rechazar entradas invalidas sin guardar parcialmente. No agregar defaults a planes antiguos.
2. **Biblioteca y MCP.** Al anadir desde biblioteca, obtener la ruta real con `exerciseGifUrl(record)` y guardar `media.animationUrl` solo si es valida. El mapeador `libraryExercise` compartido por `search_exercises` y `get_exercise` devuelve el mismo objeto `media` opcional; hoy solo contiene `animationUrl`. Si falta ruta valida, omitir `media`. No devolver `gif_path`, archivos ni URLs absolutas. Mantener argumentos, filtros, IDs, paginacion y atribucion. Actualizar descripciones y requisitos: copiar literalmente las rutas devueltas, no inferirlas del ID. Al crear ejercicio, asignar ID local entero nuevo; al asociar demostracion a uno existente, cambiar solo `media.animationUrl`, preservando `imageUrl` y los demas datos. Usar el flujo actual `get_plan` > `preview_plan_update` con `expectedRevision` > `update_plan`. No crear herramientas/endpoints ni cambiar autorizaciones.
3. **Selector del editor.** Reutilizar `ExerciseLibrary` con un modo explicito «Usar como demostracion», sin cambiar consulta `/library` ni alta de ejercicios. En el formulario, seccion «Demostracion» con «Elegir de la biblioteca» y, si hay animacion, «Ver demostracion», «Cambiar», «Quitar». Aclarar que solo asigna la animacion. No cargar el catalogo para identificar un medio ya guardado ni persistir nombres redundantes. No permitir seleccionar registros sin animacion valida. Capturar IDs de sesion/ejercicio al abrir; modificar solo su animacion en todas las semanas mediante actualizacion funcional, nunca por indices o seleccion mutable. Si desaparece el destino, no cambiar otro ejercicio. Mismo valor es una operacion sin cambios. Abrir, filtrar, cancelar o cerrar no modifican ni guardan el plan. Elegir/cambiar/quitar usa autoguardado y conflictos actuales, no un guardado manual adicional que afecte sugerencias. Renombrar conserva los medios.
4. **Dialogo de animacion.** Compartir entre estudiante y editor un `<dialog>` nativo siguiendo el patron existente: titulo accesible con nombre prescrito, cierre visible, Escape, foco inicial y restauracion al activador si sigue montado; sin dialogos anidados y con limpieza segura bajo StrictMode. En estudiante, una accion por ejercicio solo cuando `media.animationUrl` sea valida. Cargar directamente la ruta al abrir y desmontar imagen al cerrar, sin cargar el catalogo. Un ejercicio que solo tenga `imageUrl` no muestra este boton. Adaptar minimamente `ExerciseAnimation` para recibir ruta validada y texto alternativo sin registros ficticios ni regresiones en biblioteca. Mantener atribucion de Gym visual y condiciones de medios para las animaciones de biblioteca admitidas. No atribuir automaticamente futuras estaticas propias a ese proveedor.
5. **Fallos y estilos.** Archivo ausente o fallo de carga: mensaje y reintento dentro del dialogo, reiniciando error al cambiar ruta o reabrir. Mantener reintentos de catalogo en el selector. Valor persistido invalido: nunca usar como `src`; permitir quitar/reemplazar animacion en editor, sin borrar automaticamente los demas medios. Ningun fallo bloquea lectura ni registro de ejecuciones. Mantener lenguaje visual, foco visible, controles tactiles de al menos 44 px, dialogo adaptable con scroll interno y tabla movil sin cambios en columna fija.
6. **Contexto y empaquetado.** Actualizar `AGENTS.md` sobre el contrato `media`, demostraciones, MCP y limites de esta fase. Revisar `Dockerfile.backend`: actualmente copia `server`, `src/exercise-library.js` y los datos; copiar cualquier modulo compartido nuevo requerido por Node o ubicarlo donde ya se copie. No mover ni renombrar GIF existentes. No crear otra documentacion.

## Compatibilidad MCP Obligatoria

- Declarar `media` estricto y opcional en el esquema de ejercicio compartido por crear, revisar completitud, preview y actualizar. Usar restricciones representables en JSON Schema, publicando tipos, patrones, limites y al menos una propiedad (por ejemplo, `anyOf` representable); no depender solo de refinamientos opacos. Probar `listTools` y `get_plan_requirements` con cliente MCP oficial sobre HTTP. No permitir `media` en dosis semanales ni debilitar `.strict()` con `passthrough`.
- Mantener planes antiguos sin campos nuevos, nombres/argumentos de herramientas y descubrimiento existentes. La respuesta de biblioteca solo se amplia aditivamente con `media`, conservando atribucion; listado global no incluye contenido de planes.
- Leer/actualizar entre REST y MCP debe preservar ambos campos, aunque el cliente solo cambie dosis o animacion. Eliminar `animationUrl` no elimina `imageUrl`. Como la actualizacion MCP reemplaza la prescripcion completa, documentar que debe conservar campos ajenos al cambio.
- Mantener hashes, firmas, caducidad, compare-and-swap y distincion entre revision REST y MCP. Los hashes actuales ya incorporan `media`. Alterar o quitar un medio despues de preview invalida la aprobacion; un cambio REST de medios invalida lecturas/previews antiguas. Cambiar solo medios no elimina ejecuciones/fechas ni requiere confirmacion por perdida de registros.
- Mantener autenticacion por clave, deshabilitacion sin clave, Host/Origin, limites y permisos de enlaces: estudiante puede leer medios pero no editar ni obtener enlace de prescriptor. Entrada invalida devuelve `INVALID_INPUT`, sin escritura ni error 500; una llamada posterior valida sigue funcionando. No se hacen descargas desde MCP/backend.

## Verificacion

1. **Frontend.** Ampliar `src/autosave.test.js`: alta desde biblioteca, IDs independientes, asignar/cambiar/quitar en todas las semanas y preservacion de `imageUrl`; dos ejercicios de mismo nombre, reordenacion, destino eliminado, mismo valor y cancelar/filtrar sin guardado. Round-trip de ambos campos por conversiones, exportacion/importacion y duplicacion, sin medios en dosis ni binarios/`gif_path`. Importacion invalida conserva borrador.
2. **Render.** Boton ausente sin animacion valida o con solo estatica; carga solo al abrir, sin catalogo en estudiante; cierre/foco/reapertura, errores/reintento, atribucion y conservacion de descripcion expandible y controles de ejecucion. PDF actual permanece sin medios: no intenta cargar imagen ni animacion.
3. **Validacion.** Mismos casos en frontend/REST/MCP: animacion sola, estatica sola, ambas, ausencia, objeto vacio, propiedades desconocidas, `null`, cadenas vacias, tipo incorrecto, rutas externas/peligrosas, extension equivocada, exceso de longitud. Ruta local valida inexistente se guarda y falla solo al visualizar. MP4/WebM no admitidos aun.
4. **MCP y REST.** Ampliar `server/mcp.test.js` y `server/plans.test.js`. Probar biblioteca > consultar ID > copiar `media.animationUrl` > crear o asignar a existente > preview/update, sin alterar otros datos. Usar ambos routers sobre la misma coleccion simulada para guardar por REST, leer/revisar/editar dosis por MCP y leer por REST; tambien crear por MCP y editar por REST. Cubrir ambos medios y planes antiguos. Verificar conversion alternativa `weeks`, firmas alteradas, conflictos ante cambio exclusivo de medio y conservacion de ejecuciones/fechas. No debilitar pruebas actuales salvo expectativas afectadas por la ampliacion de respuesta acordada.
5. **Comandos.** Ejecutar `node --test server/mcp.test.js server/plans.test.js`, `npm.cmd test`, `npm.cmd run build` y `git diff --check`. No presentar arnes simulado como navegador o MongoDB real.
6. **Visual y despliegue.** Si hay navegador, comprobar escritorio/movil, teclado, foco, selector, dialogo, tabla y filtro de semanas. Revisar Compose antes de probar Docker; reconstruir solo backend/frontend afectados, nunca MongoDB ni `down`. Comprobar arranque del backend empaquetado, descubrimiento MCP autenticado sin exponer claves, assets nuevos y `/api/health` por Nginx. Declarar verificaciones no disponibles, incluido conector externo; no afirmar compatibilidad de despliegue sin comprobarla.

## Despliegue y Limites

- Backend compatible antes de frontend que escribe `media`; reconectar conector MCP para refrescar esquemas y recargar pestanas antiguas. Un frontend antiguo puede descartar campos nuevos al guardar; no agregar mecanismos de compatibilidad adicionales sin necesidad comprobada.
- Rutas relativas permiten cambiar dominio, pero mover archivos rompe planes; importar en otra instalacion exige servir los mismos archivos. No copiar archivos al importar ni implementar migracion de rutas, redirecciones o deduccion por nombre.
- No se implementan aun video, imagen en PDF, miniaturas permanentes, imagen estatica derivada, archivos propios ni URLs externas. El catalogo actual solo proporciona GIF. En una fase posterior, la web usara `animationUrl` para GIF/video y el PDF exclusivamente `imageUrl`; habra que ampliar validacion y render, definir formatos/controles de video, obtencion de estaticas y licencias/privacidad de otros origenes.
- La implementacion no concede licencias nuevas; mantener atribucion y condiciones actuales. Los dos campos son independientes y opcionales, nunca se deduce uno del otro.

No se han implementado cambios de codigo. El alcance actual queda preparado para medios futuros sin incluir su reproduccion o exportacion.

# Exeplanner: contexto para nuevas sesiones

## Plataforma y archivos

- Planificador de entrenamiento sin cuentas ni login para prescriptores y estudiantes. La interfaz esta en espanol.
- Frontend React 19 + Vite. `src/main.jsx` contiene el editor, las vistas compartidas, la conversion de datos y la exportacion PDF con enlace y QR del estudiante.
- `src/styles.css` contiene los estilos. Mantener el lenguaje visual existente y la adaptacion a movil.
- `src/api.js` centraliza las peticiones a rutas `/api/` del mismo origen.
- `src/exercise-library.js` carga bajo demanda el catalogo local `src/data/exercises.json`. Su revision y licencia estan en `src/data/exercises-source.json` y `src/data/exercises.LICENSE.txt`. Los GIF de Gym visual se guardan en `public/exercise-media/videos` y se sirven desde `/exercise-media/videos/`, sin peticiones a GitHub. Aparecen con carga diferida nativa (`loading="lazy"`) y atribucion. Requieren licencia propia, no estan cubiertos por MIT. No se copian a los planes ni al PDF. El Dockerfile del frontend debe copiar `public` antes de compilar.
- Backend Express + MongoDB en `server/index.js`; configura la conexion mediante variables de entorno.
- Rutas: `/` crea una planificacion; `/p/:token` permite editar como prescriptor; `/s/:token` permite consultar y registrar la ejecucion como estudiante.
- `/library` permite explorar la biblioteca sin crear ni modificar planes. Reutiliza `ExerciseLibrary` en modo consulta, con filtros, paginacion, instrucciones y GIF, sin acciones de anadir. El enlace del planificador se abre en otra pestana para conservar la edicion actual.
- En movil (hasta 720px), `TopbarActions` agrupa las acciones del planificador en un menu desplegable con etiquetas completas y controles de al menos 44px. Se cierra al elegir una accion, pulsar fuera o Escape; en escritorio las acciones permanecen visibles.
- `/admin` lista todas las planificaciones con enlaces de prescriptor y estudiante, en paginas de 25. Usa `ADMIN_USERNAME` y `ADMIN_PASSWORD` del backend (`.env` en Compose); sin ambos valores el acceso administrativo queda deshabilitado. Nunca usar variables `VITE_` para estas credenciales.
- El administrador puede eliminar una planificacion con confirmacion mediante `DELETE /api/admin/plans/:id`. El borrado es definitivo e incluye ejecuciones y fechas; ambos enlaces dejan de funcionar.
- La interfaz administrativa ofrece filtros por nombre y estudiante; las fechas son columnas informativas sin filtros. La API admite `name`, `student`, `createdAt` y `updatedAt`, antes de contar y paginar. Texto literal parcial sin distinguir mayusculas; fechas por dia UTC. Cambiar o limpiar filtros vuelve a la primera pagina.
- `server/admin.js` implementa `/api/admin`: login/logout y listado autenticado mediante cookie HttpOnly, SameSite Strict y Secure en HTTPS. Las sesiones duran 8 horas, residen en memoria y se invalidan al reiniciar el backend. En produccion usar HTTPS; el proxy debe conservar Host con puerto y el protocolo publico en X-Forwarded-Proto.
- `example.json` y `example2.json` son planes importables. `example2.json` incluye una descripcion extensa en "Sentadilla a caja" para probar el resumen expandible.
- `TODO.md` contiene las tareas funcionales. Revisar su estado actual antes de elegir la siguiente.

## MCP remoto

- Biblioteca MCP: `search_exercises` permite consultar por `query`, `category`, `equipment`, `target` y `page` (25 resultados), devuelve definiciones con instrucciones en espanol, etiquetas traducidas, opciones de filtros y atribucion. Reutiliza `filterLibrary` del frontend (palabras combinadas, sin acentos/mayusculas). `get_exercise` consulta por ID de catalogo como cadena, conservando ceros iniciales. Son consultas sin escrituras; para copiar a un plan asignar ID local entero nuevo, adaptar dosis/semanas y usar el flujo habitual de prescriptor. Devuelven `media.animationUrl` opcional con la ruta local real, nunca archivos ni `gif_path`; copiar literalmente, sin construir rutas desde el ID. Para asignar solo demostracion, conservar ejercicio y dosis y cambiar exclusivamente esa propiedad, preservando `media.imageUrl`. Mantener licencia separada y flujo get/preview/update. `server/exercise-library.js` carga catalogo/licencia local bajo demanda y reintenta tras errores. `Dockerfile.backend` debe copiar `src/exercise-library.js`, `src/exercise-media.js` y los tres archivos `src/data/exercises*`; no necesita copiar GIF.
- `/api/mcp`, implementado en `server/mcp.js`, usa Streamable HTTP sin estado. Requiere la cabecera `x-api-key` con una clave dedicada `MCP_API_KEY`; sin clave configurada, el acceso MCP queda deshabilitado. No usa OAuth ni credenciales de administrador.
- Herramientas: `create_plan`, `get_plan`, `preview_plan_update` y `update_plan`. `get_plan` acepta enlace/token de prescriptor o estudiante en su argumento existente `prescriber`; devuelve `role` y nunca revela el enlace/token de prescriptor al consultar como estudiante. Permite leer ejercicios para copiarlos a otro plan. Ejecuciones y fechas solo se incluyen con `includeExecution`. `preview_plan_update` y `update_plan` siguen exigiendo enlace/token de prescriptor; el enlace de estudiante no concede edicion ni acceso a `/admin`.
- Entrevista MCP: consultar primero `get_plan_requirements` para obtener esquema completo, preguntas de todos los campos del perfil (incluidos edad, sexo y grasa corporal), formatos y dosis por tipo. Recuperar respuestas conocidas y preguntar pendientes sin inventar valores ni insistir ante desconocimiento/negativa. Molestias declaradas van en `injuries`; experiencia, disponibilidad y equipo en `caseDescription`. Edad/peso/talla/grasa se envian como numeros en texto sin unidades (kg/cm/% implicitos). No rellenar campos de fuerza en cardio/movilidad solo para evitar vacios.
- `review_plan_completeness` revisa un borrador sin escribir ni necesitar enlace; admite `sessions` vacio u omitido y `fieldResolutions` por ruta (`unknown`/`declined`) solo para respuestas explicitas. Estos estados son transitorios, no se persisten ni van dentro de `plan`. Devuelve pendientes, `interviewReviewed` y avisos de formato/dosis; no evalua aptitud medica ni garantiza suficiencia clinica o semantica de la ficha. `create_plan`, `get_plan`, `preview_plan_update` y `update_plan` tambien devuelven `completeness` sin estados transitorios: un vacio puede seguir apareciendo pendiente aunque ya se haya resuelto en la conversacion. Los avisos no bloquean planes parciales ni cambian el esquema persistido. Reunir respuestas y mostrar resumen/pendientes antes de guardar, evitando una actualizacion por cada dato. Reconectar el cliente tras desplegar para refrescar herramientas y descripciones.
- `list_plans` permite a cualquier cliente autenticado con `MCP_API_KEY` descubrir el listado global sin enlaces previos, sin modificar planes. Acepta `student`, `name` y `page` (25 resultados); filtros literales parciales sin distinguir mayusculas, combinados antes de contar/paginar. Orden `updatedAt` descendente con desempate `_id` descendente. Devuelve ID, nombre, estudiante, fechas y `studentUrl` (null si falta token), utilizable en el argumento `prescriber` de `get_plan` para leer contenido. No incluye perfiles, ejecuciones, token suelto ni enlace de prescriptor. El enlace estudiante es una capacidad secreta que tambien permite registrar ejecuciones por la web/REST; por tanto, la clave MCP concede descubrimiento global de esas capacidades, aunque MCP no permita editar prescripciones con ellas. Los IDs no autorizan acceso; editar sigue requiriendo enlace de prescriptor. Para todos los resultados recorrer hasta `pages`; no hay snapshot entre paginas.
- Antes de actualizar, leer el destino con `get_plan` y enviar su `revision` como `expectedRevision` obligatorio a `preview_plan_update`; una lectura antigua devuelve conflicto sin emitir aprobacion. Obtener esa preview firmada, valida durante 10 minutos, y usarla en `update_plan`, que vuelve a comprobar cambios desde la preview. Si implica perdida de datos, exigir confirmacion explicita del usuario y `confirmDataLoss`; no confirmar automaticamente. La revision MCP incluye prescripcion, ejecuciones y fechas.
- Los filtros de `list_plans` ignoran mayusculas y acentos en vocales (incluida dieresis), y consideran n y ene con tilde equivalentes; aceptan texto compuesto o descompuesto Unicode. Conservan nombres originales, sin migracion ni campos nuevos. Siguen buscando fragmentos continuos, no palabras separadas ni identidad de personas; Claude debe confirmar candidatos ambiguos. Esta tolerancia corresponde al MCP, no cambia los filtros de `/admin`.
- MCP no cambia el esquema persistido de los planes. Conservar IDs, ejecuciones y fechas segun los invariantes existentes. REST devuelve `prescriptionRevision`, hash calculado solo de la prescripcion. PUT de prescripcion exige ese hash plano en `If-Match` (428 si falta, 409 si antiguo o hay carrera); no persistir revisiones ni confundirlas con `revision` de MCP. Clientes antiguos deben recargarse; no se permiten PUT sin precondicion.
- Configuracion solo del backend: `MCP_API_KEY` y `APP_ORIGIN`, ambas pasadas por Compose. `APP_ORIGIN` debe ser el origen publico HTTPS completo. Generar una clave de 32 bytes con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Nunca exponer la clave con variables `VITE_`, en el frontend, en URLs ni en el repositorio.

Para Claude Desktop:

1. Publicar el servicio tras un proxy HTTPS en el puerto publico 443, con `/api/mcp` accesible y `APP_ORIGIN` configurado con ese origen publico.
2. En la configuracion de conectores de Claude Desktop, anadir un conector remoto con URL `https://<dominio-publico>/api/mcp`, usando Streamable HTTP.
3. Configurar la cabecera personalizada `x-api-key` con el valor de `MCP_API_KEY`, sin OAuth. La version o cliente utilizado debe permitir cabeceras personalizadas; si no las admite, este conector no es compatible directamente. No poner la clave en la URL ni sustituirla por credenciales admin.
4. Para consultar un plan, proporcionar su enlace de estudiante o prescriptor; para editar, se necesita el enlace de prescriptor del destino. Revisar la preview y confirmar cualquier perdida de datos antes de actualizar. Tras desplegar cambios de herramientas, reconectar el conector para refrescar sus descripciones si Claude conserva las anteriores.

## Invariantes de datos y comportamiento

- El editor usa `weeks/days/exercises`. La API y los JSON importados/exportados usan `sessions`, con un array `plan` de prescripciones semanales por ejercicio.
- `normalizePlan` y `toSchemaPlan`, en `src/main.jsx`, convierten entre ambos formatos.
- Conservar los identificadores al editar o reordenar. Las ejecuciones se asocian con claves `semana:sesion:ejercicio` y las fechas con `semana:sesion`.
- El orden de sesiones y ejercicios debe ser consistente en todas las semanas, sin perder sus prescripciones individuales. La reordenacion usa asas de arrastre con soporte de puntero y teclado.
- La biblioteca conserva nombres originales e instrucciones en espanol; anadir copia una definicion editable a todas las semanas con un ID local nuevo. Abrir o filtrar el catalogo no modifica el plan ni dispara guardado. El ID del catalogo nunca sustituye al ID local.
- Las definiciones de ejercicios admiten `media` opcional estricto y no vacio, con `animationUrl` y/o `imageUrl`, no en las dosis semanales. `src/exercise-media.js` valida rutas locales (maximo 512 caracteres): animaciones `/exercise-media/videos/<archivo>.gif`; estaticas `/exercise-media/images/<archivo>.png|jpg|jpeg|webp`. Sin URLs externas, base64, consultas ni traversal. La carpeta `videos` conserva su nombre y rutas estables aunque contenga GIF. No se cambia `version: 2` ni se migran planes antiguos. Solo se guardan rutas, nunca archivos.
- Anadir desde biblioteca asigna `media.animationUrl`. El editor permite elegir/cambiar/quitar solo la animacion de cualquier ejercicio, conservando `imageUrl`, IDs, dosis y registros en todas las semanas. No asociar por nombre. El estudiante abre «Ver demostracion» en un dialogo accesible, que carga directamente el GIF al abrir, sin descargar el catalogo. Los fallos permiten reintentar sin bloquear ejecuciones. `imageUrl` se conserva para futuro PDF, pero aun no se renderiza; videos reales, exportacion de imagen estatica, carga de archivos y medios externos no estan implementados. No usar el GIF como estatica del PDF.
- El guardado automatico espera 800 ms despues del ultimo cambio. No publicar un plan vacio al abrir la pagina ni perder las ediciones realizadas durante una peticion en curso.
- El editor publicado comprueba cambios externos cada 5 segundos mientras es visible y al recuperar foco/visibilidad. Actualiza prescripcion/base/revision juntas sin disparar autoguardado y conserva seleccion por numero de semana e IDs. Si hay borrador local y prescripcion externa, o PUT devuelve 409/428, conserva el borrador y pausa guardados automaticos/manuales hasta cargar explicitamente la version del servidor (con confirmacion de descarte; se puede exportar antes). Ignorar respuestas de polling anteriores a un guardado y no sincronizar durante guardado. Cambios exclusivos de ejecucion no recargan ni bloquean la prescripcion.
- El guardado automatico no debe borrar las ejecuciones del estudiante. El guardado manual explicito tiene una logica distinta para resolver sugerencias pendientes; revisar esa distincion antes de modificarla.
- No confundir la persistencia del servidor con almacenamiento local: la persistencia general en localStorage esta desactivada; sessionStorage se usa para transferir planes nuevos o duplicados.
- La vista del estudiante resume descripciones de mas de 180 caracteres y permite expandirlas. El prescriptor y el PDF conservan el texto completo y los enlaces.

## Entorno local y Docker

- Trabajar desde la raiz del repositorio. En Windows PowerShell usar `npm.cmd`, porque la politica de ejecucion puede bloquear `npm.ps1`.
- `http://localhost:8080` sirve el frontend compilado dentro de Docker/Nginx, NO los archivos fuente ni el directorio `dist` del host. Ejecutar solo `npm.cmd run build` no actualiza esa pagina.
- Despues de cambios en el frontend, reconstruir y recrear unicamente ese servicio para probar en el puerto 8080:

```powershell
docker compose up -d --no-deps --build frontend
```

- El Dockerfile del frontend ejecuta `npm ci` y `npm run build`, y copia el resultado a Nginx. `nginx.conf` sirve las rutas SPA y redirige `/api/` a `backend:3001`.
- Para cambios del backend, reconstruir solo el servicio afectado con `docker compose up -d --no-deps --build backend`; comprobar despues la API a traves de Nginx.
- No ejecutar `docker compose down`, eliminar volumenes ni recrear MongoDB para desplegar cambios del frontend/backend. Actualmente el montaje del volumen de MongoDB esta comentado en `docker-compose.yml`: recrear su contenedor puede perder datos.
- Revisar la configuracion Compose y los servicios activos si el entorno difiere; no asumir que los nombres o las imagenes siguen iguales.
- `npm.cmd run dev` inicia Vite como alternativa de desarrollo, pero no actualiza el servicio Docker del puerto 8080.

## Verificacion

```powershell
npm.cmd test
npm.cmd run build
git diff --check
curl.exe --fail -s http://localhost:8080/
curl.exe --fail -s http://localhost:8080/api/health
```

- Las pruebas actuales estan en `src/autosave.test.js`: cubren guardado automatico, reordenacion, controles de arrastre/teclado y descripciones expandibles. Usan un arnes de componentes con API y DOM simulados, no un navegador real ni MongoDB.
- `npm.cmd test` tambien ejecuta `server/admin.test.js`, con peticiones HTTP y una coleccion MongoDB simulada para autenticacion, proteccion de acceso y paginacion; el arnes frontend cubre login, listado, paginacion, logout y caducidad.
- `npm test` (en PowerShell, `npm.cmd test`) ejecuta tambien `server/mcp.test.js`, con cliente MCP oficial sobre HTTP y MongoDB simulado, para verificar acceso, herramientas, confirmaciones y conflictos.
- Tras reconstruir Docker, verificar que `/` referencia los assets de la nueva compilacion y que `/api/health` devuelve `ok: true` y `database: true`.
- Una pestana ya abierta necesita recargarse; usar Ctrl+F5 si conserva recursos anteriores.
- Para probar la descripcion extensa, importar el `example2.json` actualizado y abrir el enlace del estudiante. Cambiar el JSON de ejemplo no modifica planes ya guardados.
- Distinguir pruebas automatizadas, compilacion, comprobaciones HTTP y verificacion visual. No afirmar que se ha probado en navegador si no se ha hecho.
- Vite puede advertir de bundles superiores a 500 kB; no confundir esa advertencia con un fallo de compilacion.

## Mantenimiento de este contexto

- Leer los archivos concretos antes de editarlos; este resumen no sustituye comprobar el codigo actual.
- Actualizar este archivo cuando cambien la arquitectura, los comandos o los invariantes importantes. Evitar historiales detallados y resultados de pruebas que queden obsoletos.
- No guardar secretos, contrasenas, tokens ni enlaces privados aqui.
- Respetar cambios existentes del usuario y no crear commits sin peticion explicita.

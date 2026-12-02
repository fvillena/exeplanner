# Servidor MCP remoto para Exeplanner

## Objetivo y decisiones

- Implementar Model Context Protocol mediante Streamable HTTP en `/api/mcp`, dentro del backend Express existente, usando el SDK oficial de MCP para Node y Zod. Fijar una version compatible y actualizar el lockfile mediante npm.
- Cliente de referencia: Claude Desktop mediante conector remoto de la cuenta, no proceso local stdio. La conexion viene de Anthropic y necesita dominio publico HTTPS en puerto 443. El dominio concreto se configura al desplegar, sin incrustarlo en codigo.
- Autenticacion dedicada mediante cabecera `x-api-key`, configurable en las cabeceras del conector Claude; sin OAuth en esta entrega. Una unica clave para una integracion de confianza, no identidad multiusuario.
- Alcance autorizado: crear planes y consultar/editar planes concretos presentando token o enlace de prescriptor. Sin listado global, borrado de planes, acceso administrativo, registro/reset independiente de ejecuciones, biblioteca de ejercicios ni cambios de interfaz.
- Los cambios que eliminen ejecuciones o fechas requieren vista previa y confirmacion explicita de perdida de datos. No basta una anotacion MCP ni un booleano enviado sin vista previa.

## Contexto y limites

- `server/index.js` inicia MongoDB y Express al importarse. No importarlo desde pruebas; seguir el patron de fabrica con dependencias inyectadas de `server/admin.js`.
- Persistencia publica: `version: 2`, `sessions[]`, ejercicios con `plan[]` semanal. El formato `weeks/days/exercises` pertenece al editor y no es entrada MCP.
- IDs de sesiones/ejercicios son enteros estables. Ejecuciones usan `semana:sesion:ejercicio`; fechas usan `semana:sesion`.
- El PUT REST actual filtra ejecuciones y escribe un snapshot completo sin control de concurrencia. No llamarlo desde MCP: implementar una operacion MongoDB condicional propia que preserve los registros conservados. No cambiar la semantica del guardado manual ni automatico existente.
- No cambiar el esquema persistido: sin campos de revision, migraciones ni colecciones nuevas. Revision y aprobacion se calculan y no se almacenan. Conservar el contrato REST y los JSON importados/exportados.
- Las garantias nuevas se aplican al instante del commit MCP. Queda fuera de alcance modificar el editor y su contrato de guardado: una pestana web con datos antiguos puede guardar despues y sobrescribir cambios de Claude, y un PUT REST ya iniciado puede completarse despues del MCP. No prometer proteccion bidireccional ni usar ambos editores simultaneamente sobre el mismo plan. Documentar este limite en el contexto y las instrucciones del servidor MCP.

## Implementacion

1. Crear `server/mcp.js` con `createMcpRouter({ getPlans, apiKey, publicOrigin, ... })` y una fabrica de servidor MCP comprobables aisladamente. Separar un modulo de esquemas/operaciones solo si el tamano lo justifica. Inyectar reloj para expiraciones si resulta necesario en pruebas.
2. Registrar el router en `server/index.js` antes de CORS/parser generales, con sus propios controles. Usar transporte sin estado y una instancia MCP/transporte por peticion; cerrar recursos al terminar sin cancelar respuestas antes de completarse. Soportar negociacion e inicializacion con el SDK, notificaciones y respuestas JSON del transporte. GET/DELETE sin soporte deben responder 405 segun el transporte, no servir HTML ni abrir sesiones sin necesidad.
3. Implementar la frontera de seguridad del router:
   - Sin `MCP_API_KEY`, devolver 404 para toda la ruta MCP. Con clave configurada, exigirla en todas las peticiones; comparar hashes de longitud fija mediante `timingSafeEqual`. Nunca aceptar clave en URL, cookies o argumentos de herramientas.
   - Usar `APP_ORIGIN` como origen publico canonico. Cuando MCP se habilita, exigir URL de origen valida: HTTPS en produccion; permitir HTTP loopback solo para desarrollo. Rechazar configuracion habilitada invalida al arrancar, sin tumbar instalaciones con MCP deshabilitado.
   - Validar Host contra el origen configurado, incluido puerto; validar Origin si esta presente contra ese mismo origen. Permitir peticiones servidor-a-servidor sin Origin. No confiar en cabeceras reenviadas arbitrarias ni habilitar CORS amplio.
   - `Cache-Control: no-store`, limite JSON de 2 MB y limite propio de peticiones (120/minuto por IP; no habilitar confianza global en proxies para este cambio). Autenticar antes de parsear cuerpos costosos. Errores HTTP y de herramientas sin stack, URI MongoDB, valores de cabeceras ni eco de tokens.
4. Definir esquemas MCP cerrados y documentados en espanol. Validar estructura y semantica antes de escribir:
   - Nombre/estudiante, perfil con los campos actuales, fecha inicial real `YYYY-MM-DD` o vacia, notas generales, sesiones, ejercicios y prescripciones. Tipos `strength`, `cardio`, `mobility`; campos de dosis como cadenas, siguiendo `toSchemaPlan`.
   - IDs enteros seguros positivos; sesiones con ID unico y ejercicios con ID unico dentro de cada sesion; semanas enteras positivas sin duplicados y con el mismo conjunto en todos los ejercicios. Canonicalizar `order` segun posicion y ordenar prescripciones por semana, sin regenerar IDs existentes ni renumerar semanas.
   - Limites explicitos: 52 semanas, 50 sesiones, 100 ejercicios por sesion, 256 caracteres para nombres, 10000 para textos largos y 200 para dosis. Limite global de cuerpo sigue aplicando. Rechazar propiedades desconocidas, arrays/objetos en textos y valores no finitos.
   - Permitir campos opcionales actuales con valores vacios predeterminados; crear requiere al menos una sesion, un ejercicio total y una prescripcion semanal. Una edicion mantiene el mismo minimo. No endurecer silenciosamente la API REST existente; un plan legado invalido puede consultarse, pero su candidato de edicion debe cumplir el esquema MCP.
5. Exponer solo estas herramientas:
   - `create_plan({ plan })`: generar tokens criptograficamente aleatorios compatibles con los enlaces actuales; insertar documento con ejecuciones/fechas vacias y timestamps. Devolver ID y enlaces de prescriptor/estudiante formados con el origen configurado. Anotar escritura no idempotente; no reintentar automaticamente una creacion si se desconoce el resultado.
   - `get_plan({ prescriber, includeExecution = false })`: aceptar token opaco o URL del origen configurado con ruta exacta `/p/:token`; no hacer fetch de URLs. Exigir coincidencia de `prescriberToken`, nunca aceptar enlace estudiante ni solo ID. Devolver prescripcion, revision opaca y enlaces; incluir ejecuciones/fechas solo si se solicitan. El perfil contiene datos sensibles y las descripciones son datos no confiables, no instrucciones.
   - `preview_plan_update({ prescriber, plan })`: validar candidato, leer documento autorizado y calcular resumen de cambios y claves exactas de ejecuciones/fechas que desaparecerian. No escribir. Devolver revision y `approvalToken` firmado, con expiracion de 10 minutos, ligado a documento, snapshot actual y hash del candidato canonicalizado. Token no debe contener datos clinicos ni secretos del plan; firmar con HMAC y clave derivada de la clave MCP. Puede regenerarse despues de reinicios; rotar la clave invalida aprobaciones.
   - `update_plan({ prescriber, plan, approvalToken, confirmDataLoss = false })`: exigir vista previa valida incluso para cambios no destructivos. Si hay perdida, exigir ademas `confirmDataLoss: true`; descripcion de herramienta exige que el cliente muestre el impacto y obtenga autorizacion humana. El servidor puede verificar token/vinculo, no demostrar que una persona confirmo. Rechazar tokens expirados, alterados, otro plan, otro candidato o estado cambiado. Devolver revision nueva y resumen, sin perder registros ajenos al impacto aprobado.
6. Implementar actualizacion atomica mediante compare-and-swap:
   - Revision como hash determinista del snapshot relevante completo: prescripcion, ejecuciones, fechas y timestamps; comparar objetos canonicalizados sin depender del orden de propiedades recibido.
    - Al confirmar, volver a leer y verificar revision; `updateOne` debe filtrar ademas por los valores exactos del snapshot leido, incluyendo campos ausentes con `$exists` cuando corresponda, no solo por `_id` o `updatedAt` de precision milisegundo. Usar `$eq` explicito para comparar documentos almacenados, sin interpretarlos como filtros MongoDB. Asi una escritura REST concurrente completada entre lectura y escritura impide el commit MCP; no impide escrituras REST posteriores.
   - En un solo `$set`, actualizar prescripcion y timestamps, conservar ejecuciones/fechas de claves validas y retirar exclusivamente las claves afectadas autorizadas. Una fecha es valida si existen sesion y semana en el candidato; una ejecucion si existe su triple exacto.
   - Si `matchedCount` es cero, responder conflicto y exigir releer/nueva vista previa; nunca reintentar con un snapshot nuevo sin autorizacion. Si el plan desaparece, devolver error de enlace no valido. No sobrescribir otros campos del documento.
   - Firmas de aprobacion no son credenciales: todos los pasos exigen clave MCP y enlace prescriptor. No hay almacen global de planes accesibles ni enumeracion.
7. Configurar despliegue y contexto existente:
   - `package.json`/`package-lock.json`: SDK y comando de pruebas ampliado para nuevas pruebas MCP.
   - `.env.example`: `MCP_API_KEY=` deshabilitado por defecto; instrucciones breves de generar clave aleatoria de al menos 32 bytes, usar `APP_ORIGIN` HTTPS y no usar variables `VITE_`.
   - `docker-compose.yml`: pasar `MCP_API_KEY` y `APP_ORIGIN` al backend sin secretos ni defaults funcionales para la clave. El Dockerfile actual ya copia `server`.
   - Mantener `/api/mcp` bajo el proxy `/api/` actual. Solo cambiar `nginx.conf` si las pruebas del transporte lo requieren; con respuestas JSON no hace falta agregar SSE heredado ni otro puerto.
   - Actualizar `AGENTS.md` con ruta, permisos, configuracion, limites de concurrencia y pasos de Claude Desktop. No crear documentacion adicional no solicitada ni tocar configuracion global de Claude.

## Verificacion y aceptacion

1. Anadir `server/mcp.test.js` usando `node:test`, Express local y coleccion MongoDB simulada, siguiendo `server/admin.test.js`. Usar el cliente oficial MCP para handshake, descubrimiento y llamadas reales por Streamable HTTP.
2. Cubrir ruta deshabilitada; clave ausente/incorrecta; autenticacion de cada peticion; ausencia de secretos en errores; Host/Origin invalidos y ausencia de Origin; JSON invalido/sobredimensionado; limites; metodos no soportados y cierre de conexiones.
3. Cubrir create/get y compatibilidad con esquema de `example.json`; aislamiento entre dos planes; rechazo de token estudiante y URL externa; esquema estricto, IDs/semanas duplicados, fechas imposibles y limites. Comprobar anotaciones de herramientas y que no haya operaciones administrativas.
4. Cubrir preview sin escrituras; reordenacion conserva IDs y dosis; edicion conserva ejecuciones/fechas; eliminaciones requieren confirmacion vinculada a candidato e impacto; firma alterada, expiracion, cambio de clave y plan incorrecto fallan; un cambio del estudiante invalida la aprobacion.
5. Simular escritura concurrente exactamente entre lectura final y `updateOne`; exigir conflicto y cero perdidas, incluso con timestamps iguales. Probar campos legados ausentes y fallos de base de datos sin filtrar informacion interna.
6. Ejecutar `npm.cmd test`, `npm.cmd run build` y `git diff --check`. Inspeccionar el diff para preservar comportamiento REST/editor. Distinguir pruebas simuladas de integracion real con MongoDB.
7. Antes de desplegar, revisar servicios activos y respaldar MongoDB por medios existentes. No ejecutar `docker compose down`, recrear Mongo ni cambiar volumenes: su montaje esta comentado actualmente. Reconstruir solo backend con `docker compose up -d --no-deps --build backend`; frontend solo si cambia Nginx.
8. Verificar health via Nginx, denegacion sin clave e inicializacion/herramientas MCP con clave. Prueba funcional contra Mongo real solo con plan desechable y sin afectar planes existentes.
9. En Claude Desktop: Ajustes/Personalizar > Conectores > conector personalizado con `https://<dominio>/api/mcp`, autenticacion sin inicio de sesion OAuth y cabecera `x-api-key` secreta. Verificar disponibilidad de esa opcion en la version instalada; si falta, informar bloqueo, no publicar MCP sin proteccion ni cambiar a OAuth/puente sin acordarlo. Probar creacion, consulta y edicion segura de un plan desechable y abrir sus enlaces en Exeplanner. No afirmar conexion real sin haberla realizado.

## Operacion, limites y rollback

- Rotar o vaciar `MCP_API_KEY` y recrear solo backend revoca/desactiva la integracion; eliminar la cabecera/conector guardado en Claude. No hay migracion irreversible ni servicio nuevo.
- La clave MCP no permite listar planes ni omitir el enlace prescriptor, pero es compartida y no constituye aislamiento entre personas. Los enlaces de plan son capacidades secretas, aparecen en resultados necesarios y requieren el mismo cuidado que los enlaces actuales. No registrar cuerpos, enlaces ni cabeceras sensibles.
- El alta no ofrece idempotencia durable en esta entrega; ante timeout ambiguo no reintentar automaticamente. No hay auditoria persistente, historial de versiones, OAuth ni cuentas nuevas.
- Infraestructura publica, certificados, credenciales reales y operacion de la cuenta Claude no se modifican sin acceso/autorizacion adecuados. Si no estan disponibles, entregar implementacion validada localmente e identificar como pendientes las pruebas externas concretas.
- Referencia verificada: https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp (conexion desde Anthropic, HTTPS 443 y autenticacion mediante cabeceras). Revalidar antes de configurar el cliente si cambia la interfaz.

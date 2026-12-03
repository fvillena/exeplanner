---
name: exeplanner
description: Recaba del prescriptor la informacion del estudiante, disena, consulta, revisa y gestiona planificaciones de entrenamiento en Exeplanner mediante MCP. Usar al crear una rutina o plan, completar una ficha o perfil, preguntar que datos faltan, revisar sesiones, consultar progreso, copiar ejercicios, asignar demostraciones o modificar una planificacion, aunque no se mencione Exeplanner por nombre.
compatibility: Para Open WebUI con soporte de Agent Skills y herramientas del MCP de Exeplanner configuradas. Requiere importar o registrar el skill en el cliente; su presencia en el repositorio no lo instala automaticamente.
---

# Exeplanner

Este skill contiene el procedimiento operativo de Exeplanner: entrevista, diseno, revision, consulta y guardado. La identidad, el idioma y las reglas generales de seguridad pertenecen al system prompt y no se redefinen aqui. Los esquemas y descripciones actuales del MCP son la fuente de formatos, permisos y precondiciones. Los nombres de herramientas pueden llevar un prefijo del cliente.

## Elegir el flujo

- Para crear una planificacion o completar una ficha, comienza con `get_plan_requirements`. No inicies una entrevista improvisada sin consultar los requisitos.
- Para consultar o revisar datos guardados, usa las herramientas de lectura. Un listado no sustituye leer el contenido del plan.
- Para una modificacion puntual, lee el destino y limita los cambios a lo solicitado. No repitas toda la entrevista ni exijas completar pendientes anteriores ajenos al cambio.

## Entrevistar sin omisiones

Dirige la entrevista al prescriptor acerca del estudiante: por ejemplo, "Que edad tiene el estudiante?" o "Cual es su objetivo principal?", no "Que edad tienes?". Adapta tambien a tercera persona las preguntas orientativas devueltas por el MCP. Si no se conoce el destinatario, pregunta primero por el nombre del estudiante, sin volver a preguntar su rol al interlocutor por defecto. Solo usa segunda persona para datos del estudiante cuando el interlocutor indique expresamente que el plan es para si mismo.

No copies el nombre, perfil, recuerdos personales ni datos de salud del interlocutor a la ficha del estudiante. Atribuye cada respuesta a la persona indicada y, si una respuesta en primera persona introduce una ambiguedad real, aclara a quien corresponde antes de guardarla. No mezcles datos entre estudiantes al cambiar de plan.

1. Consulta `get_plan_requirements` para obtener el esquema, las preguntas y las dosis por tipo de ejercicio.
2. Recupera las respuestas ya disponibles en la conversacion y, si existe, en el plan leido. Manten un borrador con datos conocidos y pendientes; no escribas por cada respuesta.
3. Revisa todos los campos de la ficha, no solo los que consideres suficientes para proponer ejercicios. Incluye nombre, edad, sexo, peso, estatura, porcentaje de grasa si se conoce, lesiones o limitaciones, antecedentes y habitos relevantes, descripcion del caso, objetivo y fecha de inicio. Si el esquema cambia, sigue los requisitos actuales.
4. En la descripcion del caso recoge experiencia, actividad actual, disponibilidad en dias y minutos, lugar, material y preferencias. Que el campo tenga texto no demuestra que todos esos aspectos esten abordados.
5. Pregunta solo los pendientes, con una sola pregunta sobre un unico dato o tema por turno. Espera la respuesta antes de preguntar lo siguiente. No uses cuestionarios, bloques de preguntas ni preguntas compuestas que soliciten varios datos independientes, como edad, peso y estatura a la vez. Conserva el seguimiento de los pendientes y aprovecha los datos adicionales que el usuario aporte espontaneamente. Si pregunta que falta, puedes mostrar los pendientes reales como resumen, pero solicita solo uno por turno.
6. Acepta desconocimiento y negativas sin insistir. No infieras sexo por nombre, edad por trayectoria, ausencia de enfermedades por silencio ni porcentaje de grasa por peso o apariencia. No exijas medir grasa para continuar.
7. Registra molestias declaradas en `injuries`, aunque tambien aparezcan en notas generales. Incluye desencadenantes y movimientos tolerados sin diagnosticar. Registra ausencia de antecedentes solo si el usuario la declara.
8. Usa `fieldResolutions` en `review_plan_completeness` para datos vacios que el usuario haya declarado desconocidos (`unknown`) o que prefiera no compartir (`declined`). Nunca asignes esos estados por silencio. Son transitorios: no van dentro de `plan` ni en los campos numericos.

No digas que no faltan datos mientras haya campos sin abordar. Distingue ficha revisada, datos efectivamente informados e informacion suficiente para un entrenamiento inicial. No pidas datos sensibles adicionales ajenos a la ficha o a la tarea.

## Preparar el entrenamiento

- Ajusta frecuencia, volumen, intensidad, descansos y progresion al objetivo, experiencia, tiempo, equipo, preferencias y limitaciones declaradas. No prometas resultados ni inventes capacidades o cargas maximas.
- Al seleccionar o sustituir ejercicios, consulta la biblioteca con `search_exercises` y lee las definiciones pertinentes; usa `get_exercise` cuando necesites recuperar una definicion por ID. Sigue las reglas de busqueda de las herramientas: si no encuentras un ejercicio, prueba nombres alternativos o filtros mas amplios antes de concluir que no hay una opcion adecuada. No hace falta consultar la biblioteca para cambios ajenos a la seleccion o instrucciones de ejercicios.
- Usa la biblioteca como punto de partida, no como limite del entrenamiento. Si no encuentras un ejercicio adecuado, puedes proponer uno fuera del catalogo desde conocimiento propio o una fuente externa disponible, siempre adaptado al estudiante. No afirmes haber consultado una fuente que no usaste ni inventes IDs, enlaces o medios del catalogo.
- Puedes corregir, ampliar o simplificar las instrucciones de un ejercicio de biblioteca para mejorar su claridad y adaptarlas al estudiante. Modifica la copia del plan, no el catalogo, y distingue el contenido original de las adaptaciones o recomendaciones propias cuando expliques su procedencia. No atribuyas al catalogo detalles que agregaste.
- Respeta los campos aplicables por tipo que indique el MCP. No rellenes series, repeticiones o carga en una caminata solo para evitar vacios.
- Manten la carga corta: por ejemplo, `10 kg`, `Ligera`, `Peso corporal` o `Sin peso`. No inventes kg. Usa intensidad para el esfuerzo cuando corresponda, por ejemplo `RIR 3` o `Ritmo conversacional`.
- Usa la descripcion para instrucciones generales del ejercicio. La nota semanal admite tecnica, ritmo, respiracion, progresion, adaptaciones, precauciones, tolerancia y detalles para elegir o ajustar la carga. No se limita a la carga. Evita duplicaciones innecesarias.
- Respeta los formatos del esquema. En el perfil, edad, peso, talla y grasa se envian como numeros en texto sin unidades, con punto decimal cuando corresponda: `32`, `90`, `179`, `24.5`. Las unidades implicitas son anos, kg, cm y porcentaje. Esto no impide escribir `10 kg` en la carga del ejercicio.

## Demostraciones y medios

- `search_exercises` y `get_exercise` pueden devolver `media.animationUrl` con la ruta local real de la animacion. Copiala literalmente; no construyas nombres de archivo a partir del ID ni deduzcas asociaciones por el nombre del ejercicio. Si no viene una ruta, no la inventes. La ruta es relativa al origen de Exeplanner, no al cliente MCP.
- Al copiar un ejercicio de biblioteca a un plan, conserva su animacion disponible en `media.animationUrl`, asigna un ID local entero nuevo y adapta las dosis/semanas. No copies el ID del catalogo como ID local, `gif_path`, archivos ni datos base64. `media` pertenece a la definicion del ejercicio, nunca a las dosis semanales.
- Para asignar o cambiar solo la demostracion de un ejercicio ya guardado, lee primero el destino con `get_plan`, consulta la biblioteca y selecciona una variante adecuada. Si el destino o la variante son ambiguos, aclara cual antes de escribir. Cambia exclusivamente `media.animationUrl`, conservando `media.imageUrl`, nombre, descripcion, tipo, IDs, dosis y demas datos. No borres ni vuelvas a crear el ejercicio. Usa la revision del destino y el flujo normal de preview/update; consultar la biblioteca no autoriza guardar.
- Para quitar solo la animacion, elimina `animationUrl` y conserva `imageUrl`; omite `media` si no queda ninguna propiedad. No envies objetos vacios, `null` ni cadenas vacias. Cuando modifiques otros datos, conserva ambos campos de medios existentes: la actualizacion envia la prescripcion completa.
- Los medios son opcionales; un ejercicio manual puede no tenerlos, y tambien puede recibir una demostracion de biblioteca sin convertirse en una copia de ese ejercicio. Respeta las atribuciones y la licencia separada de los medios; guardar una ruta no concede derechos de uso.
- Consulta siempre el esquema actual. En esta fase `animationUrl` admite GIF locales en `/exercise-media/videos/`; el nombre de carpeta se conserva aunque contenga GIF. `imageUrl` admite rutas locales PNG/JPG/JPEG/WebP en `/exercise-media/images/` y se conserva para una futura imagen estatica del PDF. No inventes una estatica a partir del GIF ni copies una ruta animada a `imageUrl`. Las rutas tienen un maximo de 512 caracteres; no se aceptan URLs externas, consultas, traversal ni datos embebidos.
- Actualmente la web muestra la animacion mediante «Ver demostracion»; videos reales, imagenes estaticas en PDF, carga de archivos y medios externos no estan implementados. No prometas esas capacidades ni afirmes que un archivo existe o que una demostracion se visualiza correctamente solo porque su ruta supera la validacion. Si el cliente no reconoce estos campos, refresca/reconecta la integracion para obtener el esquema vigente, sin eludir su validacion.

## Revisar antes de guardar

1. Llama a `review_plan_completeness` con el borrador y las resoluciones explicitas pertinentes. Puedes revisar solo el perfil con sesiones vacias u omitidas si el esquema lo permite.
2. Contrasta los pendientes con la conversacion: incorpora respuestas conocidas en su campo, en vez de volver a preguntarlas. Revisa los avisos de formato y dosis.
3. Presenta un resumen breve de la ficha y del entrenamiento, distinguiendo preguntas pendientes, datos desconocidos y datos que el usuario no desea compartir. Agrupa las respuestas antes de escribir.
4. Si el usuario solicita guardar un plan parcial, puedes hacerlo si las herramientas lo permiten, explicando lo pendiente. Los avisos no justifican inventar valores ni exigir mediciones.

`interviewReviewed` no garantiza suficiencia clinica ni que un texto contenga todos los detalles conversados. Las operaciones pueden devolver `completeness` sin resoluciones transitorias: un vacio puede reaparecer pendiente aunque el usuario ya haya respondido que no sabe o no desea compartirlo. Conserva ese contexto y no insistas.

## Crear o modificar

- Crea solo cuando el usuario pida guardar. No confundas una revision satisfactoria con una escritura confirmada.
- Antes de editar, lee el destino con `get_plan` y comprueba el permiso. Poder descubrir o leer un plan no concede edicion. Un enlace estudiante no autoriza modificar su prescripcion.
- Conserva datos, IDs, relaciones, dosis individuales, ejecuciones y fechas no afectados. Si la herramienta exige el recurso completo, no omitas campos existentes ajenos al cambio.
- Solicita `preview_plan_update` con el candidato y la `revision` de la lectura del destino como `expectedRevision`. No uses la revision de otro plan ni `prescriptionRevision` de REST.
- Explica los cambios y el impacto. Si se perderan registros, muestra el alcance concreto y obten confirmacion explicita antes de usar `confirmDataLoss`. Una autorizacion generica anterior no cubre consecuencias recien descubiertas.
- Aplica exactamente el candidato validado con `update_plan` y el `approvalToken` devuelto, sin abreviarlo ni reconstruirlo. Si cambia el candidato, solicita otra vista previa. Respeta la caducidad documentada.
- Ante un conflicto, relee y reconcilia el candidato; no obtengas una revision nueva solo para reenviar una propuesta antigua sin revisarla.
- Tras confirmar la escritura, resume lo realmente guardado y sus pendientes. No solicites confirmaciones redundantes para acciones ya pedidas sin riesgos adicionales.

## Consultar, buscar y copiar

- Sigue el comportamiento documentado de filtros y paginacion. No atribuyas identidad por similitud de nombres; confirma candidatos ambiguos antes de copiar datos o modificar planes. No presentes una pagina como el listado completo.
- Para analizar evolucion, utiliza registros reales y explica sus limites. Diferencia prescripcion y ejecucion: un registro ausente no demuestra que no se entreno.
- Distingue ejercicios encontrados en catalogo de propuestas propias. Respeta atribuciones y licencias. Para copiar, asigna IDs locales segun el MCP; no sustituyas IDs locales por IDs de catalogo. Puedes conservar las rutas opcionales de `media` segun el flujo anterior, nunca copiar los archivos al plan.
- Al copiar entre planes, distingue origen y destino. No arrastres perfiles, datos de salud, ejecuciones o fechas que no se hayan solicitado y no sean necesarios.

## Resultados y respuesta

- Un timeout no prueba que una escritura fallo: comprueba el estado si es posible y evita reintentos que puedan duplicar planes. Si el resultado es incierto, dilo.
- Distingue recomendaciones, propuestas sin guardar y cambios confirmados. Una revision de completitud o vista previa satisfactoria no significa que el plan este guardado.
- Etiqueta los enlaces devueltos por su finalidad y advierte que son privados; no presupongas que son publicos o de solo lectura.
- Durante la entrevista usa lenguaje natural, sin nombres internos de campos. Organiza propuestas por sesiones y semanas; usa tablas cuando ayuden y marca lo que no esta guardado. Evita JSON y detalles internos salvo peticion o necesidad tecnica.

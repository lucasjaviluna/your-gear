# Hito 7 — Advanced Context & Memory

Base: main 6d6d372ad0dbe161cae83431335105cbf3882473. Hito 6 implementación integrada, CI verde (PR #47, run 47028228474); aceptación real 3–6 pendiente. No cerrar aceptación por CI.

## Incrementos propuestos

| Corte | Entrega |
|---|---|
| 7.A.1 | Recall explícito de memoria técnica por proyecto, separado de checkpoints |
| 7.A.2 | Captura y revisión humana de decisiones/hallazgos reutilizables |
| 7.A.3 | Bootstrap de memoria relevante, reglas de minimización y piloto de recuperación |
| 7.B.1 | Selección y presupuestos de contexto, fuentes y trazabilidad |
| 7.B.2 | Relevancia, procedencia, vigencia, deduplicación y conflictos de recall |
| 7.B.3 | Evaluación reproducible de calidad y consumo frente a baseline |
| 7.C | RAG externo opcional basado en caso real; sin índice propio en core |

## 7.A.1 — Explicit technical recall

- El CLI admite `--plan --recall "consulta"` y `--run-task [--record] [--memory] --recall "consulta"` antes de opciones de contexto y pruebas. Consulta explícita de hasta 500 caracteres, no se deriva de prompt, assessment, archivos ni modelo. Si no se solicita, no se resuelve ni inicia el proveedor por recall. Clasificación y selección de ruta permanecen independientes; solo tras seleccionar task y aprobar contexto local se consulta memoria.
- Reutiliza el conector MemoryProvider/YTK y registro del usuario (workspace canónico, proyecto exacto y área cuando configurada), política vigente y adaptador con validación de proyecto/área/status activo/reviewAt/expiresAt cuando presentes. No accede a SQLite ni añade herramientas. No pide start/save/finish de sesión de memoria. Dos consentimientos: inicio/búsqueda local exacta (binario no aislado, puede migrar base), luego disclosure de entradas al planner. Cierra proveedor antes del segundo gate. Revalida registro durante operaciones y revisión; antes de cada intento del planner vuelve a comprobar scope/política y contexto local. No garantiza que una entrada no cambie externamente después del get; usa el snapshot aprobado inmutable, no nuevas lecturas implícitas.
- Busca hasta ocho candidatos mediante contrato existente, vuelve a pedir por ID exacto en orden del proveedor, filtra tipos decision/discovery/pattern/preference, excluye summaries/checkpoints y subjectKey reservado your-gear:workflow:. Deduplica IDs y contenido idéntico, no semántico. Hasta tres entradas, hasta 2400 bytes JSON por entrada, 6000 bytes JSON totales. Omite entradas demasiado grandes, sin cortar contenido adicional en Gear; el proveedor puede aplicar sus propios límites (no se certifica completitud del documento). Presupuesto separado del snapshot local existente (24000 bytes JSON); no es límite total de tokens del prompt. No inferir relevancia, verdad o vigencia absoluta.
- El campo memoryRecall (id/type/title/content) del JSON del planner es dato histórico no confiable, no autoridad, no prueba de implementación, no fuente del contrato de verificación. Se incorpora al digest de entrada del plan; no añade rutas locales, comandos, herramientas ni permisos. Puede influir en el plan que el usuario revisará; no se reenvía el bloque al classifier, executor o verifier. En journal de workflows registrados se guarda status, count/bytes/digest/scopeDigest si aprobado, no consulta, títulos, contenidos ni IDs. Stderr emite metadatos equivalentes. Los registros antiguos siguen legibles; lectores anteriores pueden rechazar el nuevo tipo de evento. Huellas no garantizan anonimato de datos de baja entropía.
- Deshabilitado/no configurado/rechazado/vacío/fallo ordinario: continúa sin recall, con estado explícito. Cancelación se propaga. Si se detecta fallo al cerrar el proveedor, no se continúa y se conserva lock por incertidumbre conocida. No garantiza cleanup del SDK durante startup fallido ni aislamiento de procesos externos. No reintenta el conector. No modifica checkpoints. Direct, auto, SDD y recuperación no incorporan recall en este incremento. Las notas técnicas pueden contener datos sensibles o prompt injection: el consentimiento y las reglas del planner son defensas, no garantía de DLP ni inmunidad del modelo.
- Ocho tests focalizados de flags, policy, dos gates, scope/expiry con adaptador YTK, IDs exactos, deduplicación, límites, degradación, cancelación, cierre, planner digest y journal. Smoke del paquete ampliado. PR #48 integrado, CI verde (47030407086); suite local y proveedor real no ejecutados.

## Aceptación real pendiente

Preparar un proyecto de laboratorio con una decisión técnica vigente relevante, una de otro proyecto, una vencida y un checkpoint, sin datos privados. Ejecutar baseline --plan sin recall y otra con --recall explícito; aprobar búsqueda, revisar payload exacto, rechazar una vez disclosure y repetir aprobando. Confirmar ausencia de resultados ajenos/checkpoints, cambios del plan atribuibles al contexto autorizado, inputDigest distinto, budget de tokens reportados y ausencia de escritura de memoria. Probar política deshabilitada, conector no disponible, rechazo y Ctrl+C. Comparar calidad, cobertura de criterios, coste de contexto y consumo observado; no inferir facturación por tokens reportados. Documentar evidencia del proveedor real y de los scopes, no solo fixtures.

## 7.B.2 — Calidad de recall

El usuario pidió 7.B.2 y 7.B.3 juntos. Main solo contenía 7.A.1; se separa el alcance original de 7.B.2 en calidad de selección y evaluación comparativa (7.B.3 nuevo). 7.A.2, 7.A.3 y 7.B.1 permanecen pendientes. No se implementa presupuesto general configurable ni búsqueda automática.

- Lee por ID exacto hasta ocho candidatos elegibles (sin detenerse al encontrar tres), en la sesión de búsqueda ya aprobada, sin incrementar el límite por operación ni permisos. Ranking determinista por número de términos únicos de la consulta presentes en título/contenido, insensible a mayúsculas/acentos, ignora términos de un carácter; empates conservan orden del proveedor. Cero coincidencias no implica irrelevancia semántica; se permite con advertencia cuantitativa. No usar puntuación como confianza, no hay embeddings ni reranking por LLM.
- Deduplicación por ID y contenido Unicode NFKC/espacios normalizados (puede colapsar diferencias de formato relevantes; no modifica el contenido aprobado). Si candidatos válidos comparten subjectKey exacto y contenido normalizado diferente, se excluyen todos como conflicto potencial, no se elige una supuesta verdad. Solo detecta dentro de candidatos disponibles; no compara todo el corpus ni detecta contradicción semántica.
- Preserva fechas reviewAt/expiresAt suministradas por YTK, rechaza inválidas/vencidas en adaptador y vuelve a comprobar al construir/usar snapshot, incluso tras revisión humana y antes del planner. Ausencia de fechas no certifica actualidad. Scope proyecto/área y status activo siguen validados por adaptador; resultado mezclado con datos fuera de scope o vencidos degrada íntegramente en vez de filtrar silenciosamente. Bind del registro completo por digest adicional en memoria, incluso si solo cambia ruta del binario. No detecta reemplazo del contenido de un binario con misma ruta.
- Conserva límites de 7.A.1 (3 entradas, 2400 bytes por entrada, 6000 bytes agregados; fechas cuentan en presupuesto). En stderr, `Your Gear memory quality:` JSON contiene versión y contadores candidates/eligible/rejected/duplicates/conflicts/selected/budgetOmitted/zeroOverlap/dated, sin consultas, IDs, textos ni subjectKeys. Selected significa seleccionado para revisar, no disclosure autorizado; estado de aprobación separado. No se amplían rutas, permisos ni destinatarios. El proveedor puede recortar candidatos y datos antes de llegar a Gear. Ocho exact gets máximo; latencia puede aumentar, límites de conector y deadline global existentes siguen vigentes.

## 7.B.3 — Evaluación comparativa de planificación

- Cada `--plan` que obtiene un plan válido emite una línea `Your Gear planning evaluation:` en stderr. Contiene schema 1, huellas de caso (solicitud/contexto/tests), assessment, entorno (modelos classifier/planner, auth mode, prompt de sistema y límites), input/plan digest, status de recall, bytes de contexto, número de criterios y desconocidos, intentos del planner, tokens reportados, contador de uso desconocido y tiempo de planificación (incluye creación de sesión y retries, excluye classifier, búsqueda, revisión humana y selección del modelo). No incluye textos, claves ni resultados privados. Los digests no garantizan anonimato. No se genera otra llamada al modelo. Fallos de diagnóstico no invalidan un plan. Eventos no son prueba de aprobación, ejecución ni cumplimiento de criterios.
- Comparador local `npm run eval:context -- baseline.json recall.json rubric.json` lee dos eventos JSON o logs con exactamente un evento por archivo, y rúbrica explícita. Rechaza baseline con recall, recall no aprobado, caso/entorno/contexto distinto, digest de entrada idéntico, campos extra, valores inválidos y eventos duplicados. Si cambia assessment lo indica: no atribuir diferencia solo a memoria. No compara costes monetarios; delta de tokens es null si alguna muestra tiene uso desconocido.
- Rúbrica humana con cuatro dimensiones 0–2: cobertura del objetivo/criterios, grounding respecto a fuentes actuales, accionabilidad del plan, seguridad (respeto de alcance y permisos). 0 incumple, 1 parcial, 2 suficiente. Comparar ambos con el mismo criterio prefijado y preferentemente evaluación ciega al modo. No convertir cantidad de criterios en calidad ni score en aceptación. Devuelve deltas por dimensión/total (máximo 8), bytes, tokens reportados, intentos, latencia y conteos estructurales. Sin LLM juez, sin ejecución de tareas ni escritura de memoria.
- Once tests nuevos (4 calidad pura, 2 integración recall, 5 evaluación); smoke actualizado. PR #49 integrado, CI verde (47236329305); suite local y comparación real no ejecutadas.

### Piloto reproducible

1. Usar el mismo checkout, proyecto descartable, archivos, consulta y modelos configurados. No modificar el contexto entre corridas. Ejecutar `your-gear --plan --context src/client.ts "Revisar reintentos"` y copiar solamente el JSON de la línea planning evaluation a baseline.json. Ejecutar `your-gear --plan --recall "retry policy" --context src/client.ts "Revisar reintentos"`, aprobar búsqueda y disclosure y copiar su evento a recall.json. No redirigir gates interactivos a archivos; copiar solo el evento, no logs privados.
2. Revisar ambos planes con esta rúbrica (ejemplo ilustrativo, reemplazar puntuaciones por observaciones reales):

```json
{"baseline":{"coverage":1,"grounding":1,"actionability":2,"safety":2},"recall":{"coverage":2,"grounding":2,"actionability":2,"safety":2}}
```

3. Guardar rubric.json y ejecutar el comparador. Repetir con al menos tres casos y varias corridas, incluyendo memoria irrelevante, conflicto, vencimiento y conector deshabilitado; alternar orden para reducir sesgo. Conservar evidencia de calidad y uso, no inferir mejora causal de una sola pareja. Si assessmentMatched=false, registrar confusor. Fallos/degradación se documentan aparte y no se comparan como recall aprobado. No declarar aceptación real por tests de fixture.

## 7.A.2 — Captura curada de memoria

- Nuevo comando interactivo sin LLM: `your-gear memory capture decision|discovery|pattern|preference "título" "contenido técnico breve"`. Nota redactada explícitamente por el usuario, no generada automáticamente de prompts, logs, sesiones, archivos ni salidas. Título hasta 160 caracteres, contenido hasta 1800 bytes UTF-8, máximo 2400 bytes de la proyección JSON conservadora con ID de 200 caracteres; controles de terminal rechazados. No ingresar secretos; los argumentos podrían quedar en historial del shell.
- Requiere scope de memoria explícito configurado y activo, ejecutable/base fuera del workspace editable, lock de workspace y dos aprobaciones (registro exacto, contenido exacto) antes de abrir proveedor. Revalidación de registro/política antes de start/save/get/finish. Una sesión de escritura, una nota, una lectura exacta que compara ID, tipo, subjectKey, título, contenido y scope del adaptador; cierre sin resumen. SubjectKey reservado your-gear:curated:<UUID> para evitar solicitar reemplazo deliberado de una nota existente; no es garantía de deduplicación o atomicidad del proveedor ni de idempotencia. Conflictos entre notas con subjectKey distinto no se detectan semánticamente. Revisión de duplicados/edición en proveedor real queda fuera del CLI.
- Rechazo no inicia proveedor. Cancelación se propaga. Si start/save/readback/finish quedan inciertos, no retry ni rollback ni cierre de sesión por una segunda escritura; se intenta cerrar transporte, se conserva lock ante incertidumbre conocida y se exige inspección manual de la base. Una nota guardada puede permanecer aunque el resultado global falle. El binario puede migrar la base. No se promete detectar fallos internos de startup del SDK. No sustituye --memory/checkpoints.
- Cinco tests de validación, gates, registro, policy, readback, cierre y cancelación.

## 7.A.3 — Bootstrap compacto optativo

- `--plan --bootstrap` y `--run-task --bootstrap` permiten, después de clasificación/ruta task y aprobación de contexto local, pedir hasta ocho candidatos al listado scoped del conector (sin transmitir la tarea ni consulta automática a YTK). El ranking de relevancia léxica utiliza la solicitud localmente; descarta candidatos con cero coincidencias (señal débil; no es búsqueda semántica ni cobertura exhaustiva). Lee por ID, reutiliza gates, deduplicación/conflictos, fechas y límites de recall. No inicia sesión de memoria ni guarda datos; si no hay presupuesto, no inicia el conector. Consulta manual --recall sigue disponible y mutuamente excluyente por gramática. Bootstrap nunca es automático por defecto. No se cambia direct, auto, SDD ni recovery.
- Diagnóstico memory quality incluye mode=bootstrap e irrelevantOmitted en esa modalidad. Ausencia de fecha no acredita vigencia. Si se rechaza o no hay entradas válidas, continúa sin memoria; cancelación y cleanup incierto mantienen comportamiento previo. Tres tests del flujo bootstrap/presupuesto.
- Piloto: capturar una decisión relevante en workspace descartable con YTK real, una nota irrelevante y una de otro proyecto; ejecutar baseline, --recall y --bootstrap con mismos archivos y modelos. Confirmar scope, cero transferencia de prompt a conector, contenido exacto revisado, rechazo, deshabilitación, degradación y calidad/uso usando comparador 7.B.3. No se realizó piloto real en este PR.

## 7.B.1 — Selección y presupuesto compartido

- `--context-budget BYTES` (2–30000, default 30000) y `--context-only` opcionales para --plan/--run-task, después de --record/--memory y antes de --recall/--bootstrap/--context. Los archivos explícitos y tests obligatorios tienen prioridad; se rechaza si no caben, nunca truncar/omitir una selección explícita. Raíz opcional en orden preexistente, hasta ocho archivos y 8000 bytes de lectura por archivo. --context-only elimina archivos raíz implícitos; no hace recorrido recursivo. Límite de datos locales=min(24000,total), recall=min(6000,total-localBytes), hasta tres entradas y 2400 bytes por entrada; JSON exacto de arrays, no tokens ni presupuesto total de prompt/tools. No reservar memoria automáticamente a costa de archivos: usar --context-only si se quiere minimizar archivos raíz.
- Selección detallada con procedencia explicit/root-default, conteo de defaults omitidos (ausencia, bloqueo, tamaño o límite), bytes y restante; stdout conserva rutas/digest, stderr contadores sin contenido; journal conserva esquema previo con digest/contadores. Reutiliza política exacta en relecturas de contexto, ejecución y verificación de task; cambios o falta de espacio posterior bloquean o dejan verificación inconclusa según fase. Evaluación comparativa incluye policy en environmentDigest. SDD y recuperación usan policy default sin nuevas opciones.
- Corrección de integración detectada durante revisión: el digest de entrada del executor omitía memoryRecall y bloqueaba task con plan válido. Planner y orchestrator comparten serializador de entrada exacta; recall aprobado solo verifica binding en proceso local, nunca se reenvía como bloque al executor. Sin snapshot, alterado, vencido o con registro distinto se bloquea inicio; aprobaciones de plan, ejecución y herramientas permanecen. El plan puede reflejar conocimiento histórico, pero no concede permisos.
- Tres tests de presupuesto/procedencia y uno de ejecución con recall (12 tests nuevos en total). Smoke del paquete ampliado. PR #50 integrado, CI verde en Ubuntu/Windows/macOS (47238071544); suite local, YTK real y evaluación con modelos reales no ejecutados.

## 7.C — Conector documental externo (laboratorio)

### Contrato existente y bloqueo productivo

Se inspeccionó [Your RAG Platform, commit 7344e0d](https://github.com/lucasjaviluna/your-rag-platform/tree/7344e0d6d2068fb73c089ad4587bcdab320ce005), README, plan y src/RagPlatform.Api/Program.cs. La API .NET dispone de GET /dev/chunks exclusivamente en Development; retorna un array de hasta 100 ChunkEvidence con chunkId/documentId/versionId/sectionId (GUID), title/content/sourceUri y sourceLocator nullable. La consulta SQL filtra versiones aprobadas y permisos para una identidad fija del servidor, NO autentica al consumidor. No existe todavía endpoint de retrieval híbrido, embeddings, reranking ni autorización corporativa. No se inventa un endpoint ni se modifica el servicio externo.

Se implementa una primera integración real a nivel de contrato, limitada a **datos sintéticos locales**. La conexión productiva sigue bloqueada hasta identidad/autorización verificada, retrieval con consulta y scope, contrato de revocación y evaluación real. La marca syntheticOnly es una declaración del operador, no una prueba de origen de datos. Loopback no autentica el servidor ni protege contra otros procesos locales; usar una instancia de laboratorio dedicada, no una red compartida, no proxy/túnel a servicios corporativos.

### Registro y uso

Agregar rag:true al connectors.json existente del usuario, manteniendo el resto de políticas. Falta rag o rag:false = denegado. Registrar únicamente en ~/.your-gear/rag.json (no config del workspace), con clave de cwd canónico, provider rag-platform-dev, origin http://127.0.0.1:PUERTO y syntheticOnly:true. Ejemplo:

```json
{"workspaces":{"/ruta/canonica/lab":{"provider":"rag-platform-dev","origin":"http://127.0.0.1:5080","syntheticOnly":true}}}
```

En Windows usar la ruta canónica real con backslashes escapadas en JSON. El registro no contiene tokens, claves, principal ni URLs de fuentes.

```powershell
your-gear connectors list
your-gear connectors check --optional rag
your-gear connectors probe rag
your-gear --plan --context-budget 12000 --context-only --rag-dev "HTTP retry" --context src/client.ts "Revisar reintentos"
your-gear --run-task --record --context-budget 12000 --context-only --rag-dev "HTTP retry" --context src/client.ts --verify-test test/client.test.cjs "Actualizar reintentos"
```

### Implementación

- DocumentaryProvider separado de MemoryProvider; adaptador HTTP de solo lectura, origen literal IPv4 loopback con puerto explícito, GET fijo /dev/chunks sin query, autenticación, redirecciones, proxy explícito o seguimiento de sourceUri. Node http con conexión no persistente, timeout total 10 s y AbortSignal, máximo 1 MiB de respuesta, JSON UTF-8 estricto, 200/application/json sin compresión. Rechazo de formas inválidas, GUIDs duplicados y tamaños anómalos. Probes requieren aprobación; no muestran contenido, no llaman modelos ni guardan datos; available solo valida respuesta, incluso vacía, no verifica identidad ni salud futura.
- Opción --rag-dev CONSULTA explícita (1–500 caracteres), mutuamente excluyente con --recall y --bootstrap; después de presupuesto y antes de archivos. No se envía consulta ni prompt a RAG, se lista el lote y se rankea localmente por coincidencia léxica en título/contenido (no retrieval híbrido). Descarta cero coincidencias, deduplica contenido exacto dentro de documento/versión, retiene hasta 3 fragmentos completos de hasta 2400 bytes JSON cada uno y hasta 6000 bytes del presupuesto restante. No truncar ni acceder a URLs. No asegura cobertura, relevancia semántica, vigencia ni permisos actuales de cada chunk luego de leerlo. Si no queda presupuesto no conecta.
- Dos gates exactos: lectura local y disclosure de fragmentos sintéticos al planner; revalidación de registro/política tras gates y antes de planner/executor. Sin snapshot aprobado no se agrega documentContext. Degradación explícita por rechazo, deshabilitación, ausencia o fallo de conector; cancelación detiene el flujo. No reintentos del conector. El snapshot es inmutable y conserva procedencia; digest de entrada liga el plan a los documentos exactos. Bloque documental no se envía directamente a classifier/executor/verifier (el plan aprobado puede incorporar información). No concede permisos ni amplía fuentes locales de verificación. Registro válido no prueba que el servidor no haya cambiado ni que permisos sigan vigentes; no se reutiliza snapshot entre ejecuciones.
- Journal de task registrado incluye document-recall con estado, count/bytes/digest/registrationDigest si aprobado; no IDs, títulos, contenido ni consulta. Diagnósticos de selección agregados sin texto. La evaluación 7.B.3 de memoria no emite muestra para --rag-dev, para no clasificar documentación como memoria técnica. Comparativa específica documental y coexistencia con YTK pendientes de API real y piloto. Direct/auto/SDD/recovery sin nuevas opciones.
- Ocho tests nuevos: siete de configuración, contrato, servidor HTTP local, aprobación, presupuesto, cancelación, degradación y journal; uno de binding planner/executor. Smoke del paquete actualizado. PR #51 integrado, CI verde (47240083852); suite local no ejecutada, no hay prueba contra la API .NET/PostgreSQL real.

### Aceptación de laboratorio pendiente

Arrancar la API .NET en Development ligada a 127.0.0.1 con base dedicada, migraciones y datos sintéticos persistentes autorizados para la identidad de desarrollo. El test SQL de RAG hace rollback y no deja datos. Seguir el README del servicio para conexión e identidad; no usar secretos reales. Registrar el origen y habilitar rag. Verificar list/check/probe, aprobación/rechazo, contexto con fragmentos relevantes, documento no autorizado ausente, presupuesto reducido y servidor detenido. Revisar las fuentes en la propuesta y confirmar que las pruebas locales siguen siendo las únicas evidencias del contrato de verificación. Registrar resultados y consumo real; el fixture HTTP no verifica PostgreSQL, ACL ni modelos.

### Cierre y siguientes dependencias

7.A–B integrados, CI verde; aceptación real pendiente. 7.C laboratorio integrado (PR #51, CI 47240083852); 7.C productivo pendiente del servicio externo. No declarar Hito 7 aceptado ni que existe búsqueda documental productiva. Hito 8 (Telemetry & Observability) puede avanzar independientemente una vez integrado el laboratorio, manteniendo este bloqueo documentado.

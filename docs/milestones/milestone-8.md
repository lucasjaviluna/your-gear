# Hito 8 — Telemetry & Observability

Base: main d8c2c1632156f3ea6a37df0aa00c8054d469ef74. Hito 7 laboratorio integrado por PR #51, CI 47240083852 verde; aceptación real de hitos 3–7 y RAG productivo pendientes. Observabilidad no otorga permisos ni reemplaza journal o evidencia.

## Roadmap incremental

| Corte | Entrega |
|---|---|
| 8.A.1 | Contrato versionado, eventos correlacionados de invocación, solicitud/workflow, fase, intento y cierre |
| 8.A.2 | Validación de streams, correlación de trazas completas/incompletas y diagnósticos |
| 8.B.1 | Identidad de modelo/rol, uso reportado y desconocido por intento, agregación sin doble conteo |
| 8.B.2 | Métricas de tools, gates, conectores y resultados de workflows |
| 8.C.1 | Persistencia local opt-in, consultas/reportes, límites y retención |
| 8.C.2 | Exportadores opt-in con alcance y protección verificables; evaluar OTLP/Grafana según piloto |

## 8.A.1 — Contrato de eventos

Activar con YOUR_GEAR_TELEMETRY=1 (valor exacto); desactivado por defecto. Help/version nunca emiten. Stream JSON con prefijo fijo en stderr, no cambia stdout, no crea archivos ni conecta destinos. Mismo runId UUID por invocación, incluyendo handoff auto; seq creciente desde 1, at UTC ISO, elapsedMs monotónico redondeado. Si todavía no existe identidad, requestId/workflowId están ausentes: no se inventan para operaciones autónomas ni fallos de configuración. Mode es una categoría cerrada, no argumentos del usuario.

| kind | Campos propios |
|---|---|
| invocation-start | mode |
| request-linked | route; requestId desde este evento |
| workflow-linked | workflowId desde este evento, parentWorkflowId solo si recuperación enlazada |
| phase-entered | phase del lifecycle existente, sin duplicar transición idéntica |
| model-attempt | operation, attempt global, status started/completed/failed/cancelled; durationMs al finalizar, failureCode tipado en fallo/cancelación |
| retry-scheduled | operation, retry global, delayMs |
| model-budget-exhausted | operation, attempts |
| invocation-end | exitCode, requestStatus si existe, failureCode si hubo fallo diagnosticado, cleanupUncertain, cleanupFailed, abortedDuringWork |

Las fases son observaciones del lifecycle de solicitudes identificadas, no cobertura universal de todas las suboperaciones. Intentos miden la llamada SDK administrada por Gear, no HTTP requests ni resultados de evaluación de negocio. Los errores se categorizan por el contrato existente, no por texto de proveedor; códigos desconocidos permanecen unknown. Estado de solicitud y exitCode pueden diferir por cleanup; aceptación no se reescribe por fallo de cierre. Exit code 0 de un comando informativo no acredita ejecución/aceptación de workflow. Eventos de fallo de intento pueden coexistir con éxito posterior. Códigos de error final ausentes no demuestran éxito. Sin inferencia de coste ni tokens en este corte.

### Aislamiento y privacidad

No hay campos deliberados para prompts, respuestas, código, ruta de workspace, nombres de archivos, credenciales, resultados de tools ni errores libres; las proyecciones son explícitas y validan enums/UUIDs/números. Los IDs aleatorios y timestamps son metadatos correlacionables, no anonimización. Las líneas de stderr anteriores siguen existiendo, pueden incluir datos sensibles; filtrar únicamente eventos con prefijo exacto en un entorno confiable. No compartir logs completos. No exportador ni retención automática. El contrato no acredita origen de logs copiados o ausencia de manipulación; no es registro de auditoría.

El observador se conecta por callback tipado al lifecycle y al presupuesto, nunca interpreta texto libre ni modifica decisiones. Excepciones síncronas del callback se contienen. No se garantiza entrega ante SIGKILL, crash, errores del proceso/stream o pérdida externa; una traza puede estar incompleta. La validación de streams queda para 8.A.2. Los errores del stderr general y la contrapresión del destino no se convierten en garantías de entrega.

### Validación

Seis tests nuevos: opt-in y help/version, correlación y secuencia, recuperación y cleanup, intentos y categorías, cancelación/retry y no copiar campos, aislamiento de callback y framing. Smoke del paquete verifica evento inicial/final en error de configuración anterior al request y desactivación. PR #52 integrado, CI verde (47244031759); suite local y modelos reales no ejecutados.

Piloto real pendiente: direct, auto→task, task registrado, SDD, recuperación, clasificación autónoma, cancelación, error de autenticación, fallo de proveedor y presupuesto agotado. Comparar eventos con lifecycle y journal sin interpretar telemetría como prueba de implementación. Confirmar que telemetría desactivada preserva las aprobaciones y resultados, que no se incluyen contenidos deliberadamente y que interrupción deja traza incompleta.

## 8.A.2 — Trace validation

- Nuevo comando `your-gear telemetry inspect ARCHIVO`. Lectura local de archivo explícito, regular, UTF-8 (BOM permitido), máximo 8 MiB, 4096 bytes por evento, 20000 eventos y 512 runs. No abre modelo, conectores, configuración de operación, lock ni journal. No emite telemetría de sí mismo. No se escribe archivo ni exporta. Rechaza symlink en entrada final; no es sandbox ni protección contra todos los cambios concurrentes del filesystem. Lectura síncrona acotada; no garantiza interrupción instantánea mientras el sistema operativo lee.
- Entrada: JSONL puro o stderr mixto con prefijo exacto. Si aparece el prefijo, ignora todas las líneas no prefijadas, sin devolverlas; no combinar formatos en el mismo archivo. Evento prefijado malformado o JSONL inválido rechaza la entrada completa con número de línea (incluido JSON truncado). No recupera fragmentos malformados. Valida schema 1, campos exactos, UUIDv4, timestamp UTC, enums, enteros no negativos y campos según kind/status. JSON.parse usa semántica habitual de claves duplicadas (última prevalece); no hay certificación criptográfica ni autenticación del origen.
- Agrupa por runId en orden de aparición, conserva orden de eventos por invocación (no ordena ni deduplica silenciosamente). Comprueba inicio/final, seq, tiempo transcurrido no regresivo, vínculos de request/workflow, fases y límites de intento (start/end, secuencia, rol, solapamientos), retries y presupuesto. Reporta issues cerrados, no eventos originales ni texto libre. Los huecos introducen incertidumbre: no se inventan eventos, y algunas inconsistencias dependientes de datos ausentes se consideran incompletas en vez de corrupción confirmada. El timestamp de pared puede cambiar; no se usa como orden. No comprueba toda semántica de negocio.
- Complete: no hay problemas detectados de estructura/correlación; no significa éxito, aceptación ni prueba de ejecución. Incomplete: falta inicio/final, hay huecos o intentos abiertos/faltantes sin inconsistencia adicional. Invalid: contradicción estructural observada. El resultado final observado se conserva separado de integridad y exit code; no se infiere resultado cuando no existe cierre. El informe incluye contadores, fases, IDs y categorías observadas; no tiene todavía consumo por modelo.
- Correlaciona parentWorkflowId con workflowId entre runs de la misma entrada; padre ausente se informa como not-in-input, no invalida una recuperación. Detecta reutilización de IDs entre runs, autoenlace y ciclos. No acredita que el padre sea legítimo ni que el journal corresponda al evento. No compara timestamps entre procesos.
- Exit 0 si todos complete; 2 si alguna incomplete/invalid (informe JSON disponible); 1 si archivo/esquema inválido, sin informe parcial; cancelación según manejo CLI existente. Entrada vacía sin eventos es error. No compartir stdout/stderr mezclados como si fueran telemetría sanitizada. En PowerShell antiguo guardar expresamente UTF-8; en workflows interactivos no redirigir stderr porque cambia condiciones TTY. Copiar eventos desde terminal.
- Ocho tests nuevos y smoke empaquetado (traza completa, incompleta y rechazo, independencia de configuración). PR #53 integrado, CI verde (47245510544); suite local y piloto real no ejecutados. Las observaciones no son fuente de permisos ni auditoría.

## 8.B.1 — Model & Token Metrics

- Schema de eventos 2: model-attempt started lleva model = {provider,modelId,authMode} o null; completed/failed/cancelled lleva usage = {reportedTokens,unknownUsage,messages} o null. Otros eventos mantienen la forma anterior; un run no mezcla versiones. Lector admite schema 1 y 2, incluso runs de diferentes versiones en un archivo; informe schema 2. Lectores antiguos deben actualizarse antes de consumir schema 2.
- Identidad del modelo seleccionado por Gear, no certificación de routing/billing real del proveedor. Se pasa al límite de operación desde direct/auto→simple/classifier/planner/executor/verifier y SDD, también en cada retry; no se atribuyen intentos si falla la preparación anterior a session.prompt. Identificadores limitados a 64/128 caracteres con sintaxis técnica; authMode enum. Si faltan o no son válidos, null. Los nombres de modelos personalizados pueden ser sensibles; no poner secretos en identificadores. No registrar config completa, API key, endpoint ni mensaje del proveedor. Telemetría sigue opt-in; diagnósticos de operación existentes no reciben los nuevos campos.
- Delta del presupuesto compartido capturado al inicio y al cierre (también fallo/cancelación): reportedTokens suma totalTokens de assistant message_end que ya valida reportedUsage; messages cuenta esos eventos; unknownUsage cuenta metadata inválida/faltante, overflow o falta de mensaje final. Cero explícitamente reportado en mensaje exitoso es válido; cero en error/abort es desconocido. No se suma prompt+completion+cache por separado ni se estima si falta metadata. No se instala otro subscriber, no cambia presupuesto ni semántica de retry. Depende de que el SDK emita un message_end por mensaje real; no deduplica retransmisiones arbitrarias de un SDK defectuoso. Una llamada SDK puede producir varios mensajes, incluye trabajo de herramientas/gates y retries internos del proveedor cuando sean reportados; durationMs es tiempo de operación, no latencia pura de inferencia.
- El lector agrega una sola vez por par start/end (attempt global por run). Contadores de completed/failed/cancelled, attempts, durationMs acumulada, reportedTokens subtotal, totalTokens solo si se conoce todo el uso del conjunto incluido, unknownUsage, messages, missingUsageAttempts y unknownModelAttempts. Uso ausente de schema 1 o terminal null incrementa missingUsageAttempts, no se interpreta como cero. Sin runs elegibles, totalTokens null. Sumas que exceden entero seguro pasan a null. No se mezcla subtotal conocido con estimación ni se calculan precios, cuotas de suscripción o consumo facturado. Sin desglose de input/output/cache en este corte: se conserva total reportado por contrato actual del presupuesto.
- ModelMetrics por traza estructuralmente complete y agregado global (includedRuns/excludedRuns) con total y byRoleAndModel, claves rol+provider+modelId+authMode; cada intento entra en un solo grupo. Se incluyen fallos y cancelaciones con traza completa; excluye completamente runs incompletos/invalid, incluidos duplicados y ciclos detectados globalmente. No sumar total y grupos entre sí, ni sumar logs de presupuesto al resultado. Reporte es observación de la muestra, no representa todo el consumo si hay exclusiones o pérdida externa; IDs y labels no prueban autenticidad.
- Seis tests nuevos: deltas/retry/roles, desconocido/cero, cancelación por presupuesto, compatibilidad y cambio de schema, exclusión de trazas, validación/overflow; actualización de tests anteriores y smoke de distribución. CI pendiente, suite local y comparación con SDK/modelos reales no ejecutadas.
- Piloto pendiente: una tarea con distintos modelos por rol y auto→simple/task, SDD, retry, cancelación, uso desconocido y error antes de modelo. Capturar únicamente eventos opt-in en UTF-8; contrastar suma por intento con budget.summary y metadata real del SDK, comprobar no duplicación ni atribución ficticia a facturación. Comparar durationMs con la latencia de la tarea, no con tiempo de inferencia aislado.

Siguiente 8.B.2: métricas de herramientas, conectores, gates y outcomes de workflows; conservar separación de autoridad y observación. No persistir ni exportar hasta 8.C.

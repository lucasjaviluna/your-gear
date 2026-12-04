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

Seis tests nuevos: opt-in y help/version, correlación y secuencia, recuperación y cleanup, intentos y categorías, cancelación/retry y no copiar campos, aislamiento de callback y framing. Smoke del paquete verifica evento inicial/final en error de configuración anterior al request y desactivación. CI pendiente; suite local y modelos reales no ejecutados.

Piloto real pendiente: direct, auto→task, task registrado, SDD, recuperación, clasificación autónoma, cancelación, error de autenticación, fallo de proveedor y presupuesto agotado. Comparar eventos con lifecycle y journal sin interpretar telemetría como prueba de implementación. Confirmar que telemetría desactivada preserva las aprobaciones y resultados, que no se incluyen contenidos deliberadamente y que interrupción deja traza incompleta.

Siguiente 8.A.2: lector estricto de streams, consistencia por run, eventos faltantes, intentos sin final, relaciones entre workflow y recuperación, manejo seguro de datos inválidos. No persistir ni exportar hasta 8.C.

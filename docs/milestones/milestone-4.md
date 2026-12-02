# Hito 4 — Unified Request Management

## 4.A — Primer corte: límite de aplicación directo

Base: main 5bfe4bde640cb9ced0ded6cbbd1e1daac3918d73; PR #32 integrado. El Hito 3 sigue abierto por A7/task-verificación y 3.E.4.C. El roadmap permite este avance paralelo. No se modifica el workflow SDD.

- Solicitud directa inmutable con UUID por intento, prompt y selección explícita de sesión/skill/MCP. Resultado correlacionado: completed, failed o cancelled. Completed significa respuesta finalizada, no aprobación de cambios ni rollback.
- `runDirectRequest` recibe runtime/modelo ya seleccionados, workspace, agentDir, señal y callbacks de interfaz. El CLI mantiene parsing, credenciales, selección de modelo, código de salida y redacción de errores. No exporta API estable ni hace persistencia de nuevas solicitudes.
- Conserva el gate de herramientas, aprobación serializada, no carga automática de recursos, startup MCP, cierre de sesión y streaming. Sin nuevas dependencias. El CLI emite el UUID en stderr; stdout no cambia.
- No interactivo: las autorizaciones devuelven false, MCP se rechaza antes de arrancar. Cancelación previa devuelve cancelled sin inicializar sesión. Errores se conservan para la redacción existente en CLI.
- Identidad y resultado de task/SDD, correlación con journal y selección semántica automática quedan pendientes. No se modifica schema del journal ni se guardan prompts adicionales. La capa no promete aislamiento de procesos, rollback ni seguridad de producción.

Referencia revisada: Your Harness v0, [Fase 2 Intake](https://github.com/lucasjaviluna/your-harness-v0/blob/main/docs/PHASE_2_INTAKE.md). Se adopta la identidad por solicitud; no se copia su persistencia Pi ni descubrimiento automático de contexto.

## Validación

Pruebas nuevas de identidad, cancelación previa y MCP no interactivo. Smoke del paquete exige el módulo compilado. Ejecutar typecheck, tests, build y pack:check en CI; no ejecutados en el entorno de edición (sin acceso a dependencias, Node local 22.16 inferior al mínimo). Repetir manualmente direct con modelo real: prompt simple, streaming, escritura aprobada/rechazada, Ctrl+C, persist/continue, y MCP explícito. Comparar stdout y códigos de salida con el comportamiento anterior; observar UUID diferente por intento.

Estado: primer corte propuesto, no aceptación de 4.A. Siguiente: contrato común y correlación task/SDD antes de entrada unificada.

## 4.A.2 — Contrato común de solicitud y resultado

4.A.1 integrado en [PR #33](https://github.com/lucasjaviluna/your-gear/pull/33); [CI 46796496001](https://github.com/lucasjaviluna/your-gear/actions/runs/46796496001) exitoso en Linux, Windows y macOS. Base: main 0db3d8d90b40aa18e3ede403bb97bbeb6bdff90f.

- `request.ts` define identidad inmutable por intento, prompt y ruta de ejecución explícita; direct reutiliza el contrato. El CLI crea identidad para task/SDD cuando dispone de una solicitud válida y emite un resumen final por stderr con requestId, route y status. La ruta indica el modo solicitado, no autorización ni recomendación del clasificador. Los errores previos a la creación de identidad (incluida recuperación asistida sin objetivo recuperado) no reciben UUID en este corte.
- Se distinguen completed (direct), accepted (verificación de workflow), failed, cancelled, blocked, needs-clarification, inconclusive y needs-review. Aceptación se toma del verificador, no de exit code ni de la respuesta del executor. El resumen representa el resultado de ejecución, no certifica cierre de recursos ni rollback. No incluye prompt, errores, código o datos del modelo.
- No se altera stdout, códigos de salida, rutas explícitas, gates ni formato/persistencia del journal. Consultas, planificación aislada y diagnóstico permanecen fuera del contrato de ejecución. No hay correlación persistente con workflowId todavía; 4.A.3 la abordará por separado, manteniendo compatibilidad de registros históricos.
- Pruebas nuevas: identidad, metadatos permitidos, decisiones y resultados. Smoke verifica inclusión del módulo. CI pendiente; no ejecutado localmente. Repetir direct y task/SDD en fixture real y comprobar que UUID de inicio y resultado coinciden, sin interpretar completed como aceptación. No se cierra Hito 3 ni 4.A.

## 4.A.3 — Correlación persistente

4.A.2 integrado en [PR #34](https://github.com/lucasjaviluna/your-gear/pull/34); [CI 46797344050](https://github.com/lucasjaviluna/your-gear/actions/runs/46797344050) exitoso. Base: main 41613dc17341d3b4be7ac9c38f38ef5bea4274a5.

- Journal v2 guarda requestId/requestRoute al crear el workflow; el modo solicitado no implica selección ni autorización. UUID de workflow permanece independiente. El registro sigue siendo optativo para task; SDD run y recuperación lo requieren como antes. Direct y task no registrada solo emiten trazas efímeras.
- `workflows` / `workflow ID` exponen la correlación disponible; stderr incluye workflowId en el resultado cuando se creó journal. No se persisten prompts, código ni errores. V1 conserva exactamente la forma serializada de lectura (necesaria para digests de recuperación) y no se modifica. Versiones anteriores del CLI no leen v2: no hay downgrade automático.
- La recuperación crea otro UUID de request y workflow con parentId/parentDigest existentes; no copia decisiones ni autoridad ni altera el registro anterior. No añade recuperación SDD especializada ni reanudación automática. Sin registro global, locks, índice nuevo ni dependencia.
- Tests deterministas: lectura/escritura v2 task/SDD, rechazo de cabeceras inválidas, forma histórica v1, correlación padre/hijo y salida de resultado. CI pendiente. Aceptación manual: ejecutar task con --record y openspec run en fixtures, consultar sus IDs con workflow; repetir task sin registro y verificar ausencia de workflowId. Recuperar un intento interrumpido tras comprobar que no sigue activo y verificar IDs nuevos y enlace al padre. No se declara cierre de Hito 3 ni aceptación real de Hito 4 por CI.

## 4.B.1 — Entrada unificada optativa

4.A.3 integrado en [PR #35](https://github.com/lucasjaviluna/your-gear/pull/35); [CI 46798133851](https://github.com/lucasjaviluna/your-gear/actions/runs/46798133851) exitoso. Base: main ece3d7bf019ce5f0a5cb9cffe178a24a6026972b.

- `your-gear --auto "solicitud"` crea request con modo auto, clasificación semántica aislada y revisión humana de estrategia. Requiere stdin/stdout/stderr TTY; no admite flags de skills, MCP, memoria ni persistencia. El prompt se envía al clasificador configurado; no se agrega contexto ni herramientas. No hay fallback ante fallos.
- Solo una recomendación simple seleccionada como simple delega al límite direct con mismo UUID, prompt original y sesión efímera. El modelo directo usa configuración general, no la del clasificador. La selección no otorga autorización a herramientas: se conservan los gates direct. El modo solicitado auto aparece en el resumen stderr; no se crea journal en este corte.
- Rechazo, aclaración y selección de task/SDD no ejecutan. No se admite bajar una recomendación task/SDD a simple. Para task o SDD se informa el comando explícito con requisitos; no se generan argumentos ni se activan conectores automáticamente. La salida direct conserva streaming; otros resultados auto son JSON, exit 1; abort/error siguen manejo existente.
- Pruebas de contrato con clasificador determinista y callback direct, no llamadas reales al proveedor. Smoke del paquete cubre rechazo sin TTY. CI pendiente. Validación real: ejecutar --auto con solicitud simple y revisar ruta, cancelar otra, probar clarify y task/SDD y comprobar que no se ejecutan; confirmar gates de escritura y UUID. No se declara aceptación de 4.A/4.B ni cierre de Hito 3. Siguiente: 4.B.2 dispatch task/SDD con contexto, pruebas y autorización.

## 4.B.2 — Dispatch dinámico

4.B.1 integrado en [PR #36](https://github.com/lucasjaviluna/your-gear/pull/36), [CI 46798933706](https://github.com/lucasjaviluna/your-gear/actions/runs/46798933706) exitoso. Base: main 627e2765323af010954c93ea62206e0fc2d5d808.

- `--auto` permite opciones explícitas antes de `--` y el prompt después. Task exige pruebas, SDD exige script/change/contexto/escritura/pruebas; no descubre ni inventa estos datos. Si faltan requisitos, bloquea y explica. No se descartan opciones para ejecutar simple. La decisión debe coincidir con la recomendación (task ya exige esa invariante).
- El despacho es una llamada interna a las ramas existentes del CLI con un handoff en memoria; no inicia otro proceso ni importa aprobaciones. Task reutiliza assessment/decision, SDD registra la decisión ya revisada; todos sus demás gates permanecen. No hay segunda llamada LLM de clasificación; la inicialización/configuración de runtime del workflow puede repetirse. No hay fallback ni reintento automático. El resultado terminal y stdout pertenecen al workflow delegado; dispatched es un marcador interno, no éxito.
- Task auto crea journal por defecto para trazabilidad; SDD ya lo exigía. Journal v2 admite requestRoute auto, conserva requestId y workflowId distintos y registra la ruta seleccionada como evento. Las versiones previas al corte no leen registros v2 con auto; v1/v2 previos no cambian. Direct auto permanece efímero. Sin nuevos flags para memoria/MCP/skills/persistencia.
- Cinco tests nuevos de parser, handoff, scope y bloqueo/fallo, más cobertura v2 auto. CI pendiente. Validar en terminal real con fixture task y OpenSpec: una sola clasificación/revisión, UUID único, gates completos, journal y resultado terminal; rechazar contexto/plan/ejecución/pruebas por separado y revisar efectos. No se declara aceptación real de 4.B ni cierre de Hito 3. 4.C.1 lifecycle y separación de coordinadores del CLI siguen pendientes.

## 4.C.1 — Ciclo de vida observable

4.B.2 integrado en [PR #37](https://github.com/lucasjaviluna/your-gear/pull/37), [CI 46799843305](https://github.com/lucasjaviluna/your-gear/actions/runs/46799843305) exitoso. Base: main a23a817b57a32b1954b8e4b9408fa852fe6d1afd.

- `request-lifecycle.ts` observa fases en memoria con avance sin retroceso y emite requestId/phase en stderr. Handoff auto conserva instancia e identidad; task explícita sin journal también reporta fases. Direct crea identidad antes de seleccionar runtime/modelo, después de configuración válida. Errores previos a identidad permanecen fuera. No cambia stdout, gates, journal ni digests históricos.
- Resultado final añade lifecycle: lastPhase, responseStarted/partialResponse (solo streaming direct), effectsMayHaveOccurred/partialWorkPossible (riesgo conservador, no evidencia de cambios), cleanupFailed, journalUncertain y parentWorkflowId si se registró recuperación. SDD se marca conservadoramente antes de planOpenSpec porque el script externo no está aislado; no significa que fue autorizado o ejecutado. No cuenta todos los efectos de persistencia/servicios ni certifica integridad. No guarda contenido de respuesta o errores en estos metadatos.
- Ctrl+C procesado con resultado cancelled devuelve 130; rechazo normal conserva 1. Cierre de memoria/journal fallido se distingue del resultado de ejecución, con salida no cero si antes era cero. No se reescribe aceptación por cancelación tardía. Journal sin cierre puede seguir activo; recuperación sigue guiada por ID, contexto vigente y nuevas aprobaciones. No se habilita recuperación de cerrados, replay, rollback ni reintentos automáticos.
- Seis pruebas deterministas del observador y resumen, smoke de módulo compilado. CI pendiente. Aceptación real 4.C.2: comprobar fase previa al fallo, streaming parcial con Ctrl+C, gates rechazados, task sin registro, recuperación con padre, journal y salida final; validar cada ruta auto con fixture. No se declara Hito 3 ni Hito 4 aceptado. No se extrajeron coordinadores task/SDD ni se añadió sesión interactiva; quedan como evolución separada según necesidad.

## 4.C.2 — Aceptación integral

4.C.1 integrado en [PR #38](https://github.com/lucasjaviluna/your-gear/pull/38); [CI 46801091319](https://github.com/lucasjaviluna/your-gear/actions/runs/46801091319) exitoso. Base: main 72b8f71910514e037125f5add1d3fc4e22fcd2ba.

- Amplía integración existente con auto task y SDD, sesiones Pi reales con respuestas simuladas, filesystem y pruebas Node reales; OpenSpec se simula con proceso fixture. Comprueba correlación, handoff único, alcance SDD, verificación y preservación de test/spec; recuperación simulada conserva requestId/parentWorkflowId y riesgo parcial. La composición de módulos no ejercita el CLI interactivo completo. No modifica código productivo.
- `npm run test:acceptance` ejecuta el subconjunto relevante; CI continúa ejecutando la suite completa. `scripts/prepare-request-lab.mjs [task|sdd]` crea workspace temporal nuevo sin instalar ni ejecutar proveedores. Guía: [matriz R1–R13](../spikes/milestone-4-acceptance.md). CI y pruebas reales pendientes para este PR; no se ejecutó localmente.
- Cierre condicionado a revisión de evidencia real, incluida clasificación, aprobación humana, cancelación y recuperación. Hito 3 conserva pendientes. No se declara Hito 4 cerrado por merge ni se anticipan conectores de Hito 5.

PR #39 integrado; [CI 46805687527](https://github.com/lucasjaviluna/your-gear/actions/runs/46805687527) exitoso. Aceptación interactiva R1–R13 pendiente. Por solicitud del usuario se inicia Hito 5 en paralelo, sin dar por aceptados Hitos 3/4.

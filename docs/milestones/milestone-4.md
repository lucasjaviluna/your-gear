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

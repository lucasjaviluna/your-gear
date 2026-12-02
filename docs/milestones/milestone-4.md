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

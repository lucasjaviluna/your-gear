# Hito 6 — Reliability & Resilience

Base: main cf2c072b3bef880171e9d6465029fcbe7e30c72c; PR #43 integrado, CI verde. El usuario solicitó avanzar tras merge, con aceptación real de Hitos 3–5 pendiente. No cerrar esos hitos por CI.

## Incrementos

| Corte | Entrega |
| --- | --- |
| 6.A.1 | Taxonomía inicial, diagnóstico accionable y deadline cooperativo |
| 6.A.2 | Límites por operación, cancelación y presupuesto explícito de intentos |
| 6.B.1 | Política de retry por operación, backoff y jitter; coordinación con Pi |
| 6.B.2 | Presupuesto de consumo y pruebas de fallos transitorios/permanentes |
| 6.C.1 | Reconciliación de efectos inciertos y recuperación asistida |
| 6.C.2 | Evaluación de exclusión por workspace, interrupciones y aceptación real |

## 6.A.1

- `GearFailure` y `describeFailure`: códigos internos tipados, acciones sugeridas, sin retry automático. Configuración, auth local, disponibilidad de modelo, stop reasons del proveedor, inicio MCP y fallo de conexión YTK clasificados en su frontera; errores no tipados quedan unknown. No inferir transitoriedad ni HTTP a partir de texto libre. Rechazos de gates que ya tienen un resultado de dominio conservan su contrato. Los errores absorbidos por adaptadores mantienen su resultado existente; no se fuerza un nuevo status global.
- CLI agrega diagnóstico JSON en stderr sin causas crudas ni argumentos, preserva stdout y mensajes humanos existentes. El redactado histórico de mensajes humanos no es garantía DLP. Conserva journal, estados, identidad y lifecycle. No cambia selección de proveedor ni permisos.
- Deadline global opt-in por variable de entorno YOUR_GEAR_TIMEOUT_MS, entero entre 1 y 86400000; ausente conserva comportamiento previo. No aplica a help/version. Incluye espera de aprobación y reutiliza AbortSignal. Timer se libera al terminar main, antes de cleanup. Primera causa de cancelación prevalece; timeout 124, SIGINT 130, error 1. Cancelación tardía durante cleanup no transforma un resultado accepted/completed. Cooperativo, no hard kill; no acota por sí solo llamadas SDK no cancelables, procesos descendientes o cleanup. Los límites existentes siguen vigentes. No se promete rollback.
- Seis tests focalizados y smoke del paquete (módulos y error de configuración); CI pendiente, suite local no ejecutada. Falta aceptación interactiva con modelo real.

## Criterios posteriores

Antes de permitir retries, identificar idempotencia, efectos posibles, consumo y comportamiento interno del SDK. Auth inválida, rechazo humano, cancelación, escritura incierta y ejecución parcial no son candidatos a retry automático. El próximo corte 6.A.2 deberá acotar las operaciones y contabilizar intentos sin duplicar los retries de Pi. Verificar éxito, cancelación, timeout, error permanente y fallo de cleanup. Registrar evidencia real de aceptación sin secretos.

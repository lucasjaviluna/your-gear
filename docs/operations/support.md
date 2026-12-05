# Runbook de soporte y mantenimiento

Ámbito: Your Gear candidato privado, ejecución local cooperativa. No es sandbox. El responsable de release, seguridad, soporte y proveedores debe ser designado por el titular antes de distribuir; no hay SLA acordado. Mantener versiones exactas de CLI/Node/npm/SDK, contratos y compatibilidad de conectores según [release](release.md).

## Triage

| Síntoma | Acción segura inicial |
|---|---|
| Auth/model no disponible | `your-gear doctor`, `your-gear auth status`; catálogo explícito `doctor --models` si autorizado. No introducir claves ni activar modo API para sortear suscripción. |
| Configuración inválida | `your-gear config show`, revisar precedencia de usuario/proyecto/env y permisos. No compartir archivos completos ni auth. |
| Workspace busy / cleanup incierto | `your-gear workspace status`, detener nuevas invocaciones; verificar procesos y efectos reales, no robar lock por PID/TTL. |
| Task fallida o cancelada | `your-gear workflows`, `your-gear workflow ID`, reconciliar archivos actuales con `workflow reconcile ID --context archivo`. No inferir rollback ni aceptación. |
| Connector no disponible | `your-gear connectors list`, `connectors check` con selección explícita; probe solo con consentimiento y binario confiable; no reintentar escrituras inciertas. |
| TUI bloqueada o terminal incompatible | Ctrl+C cooperativo, esperar cleanup real; no reiniciar en paralelo. Revisar estado y usar CLI equivalente si está libre. |
| Telemetría incompleta / cuota | `your-gear telemetry list`, `telemetry report`; revisar pendientes, permisos y retención. No eliminar activos ni enviar logs. |
| Sospecha de fuga, ejecución inesperada o dependencia comprometida | detener uso, aislar entorno con mecanismos aprobados, informar a seguridad, preservar evidencia mínima; rotar credenciales mediante proveedor si procede. No intentar continuar una tarea. |

## Recuperación

```mermaid
flowchart TD
  A[Error o interrupción] --> B[Detener nuevas ejecuciones]
  B --> C{Procesos y cleanup confirmados}
  C -->|No| D[Escalar y preservar estado]
  C -->|Sí| E[Revisar journal, diff y estado de lock]
  E --> F{Trabajo restante claro}
  F -->|No| D
  F -->|Sí| G[Nueva solicitud o recover explícito]
  G --> H[Nuevos gates y verificación]
```

Retirar manualmente un lock huérfano solo tras verificar que no existe dueño ni descendientes activos y revisar el directorio exacto; nunca rm recursivo indiscriminado. Recovery task: nuevo UUID, trabajo pendiente y test seleccionado; no importar aprobaciones ni repetir efectos. SDD: nuevo run explícito. Si el binario es incompatible seguir rollback de release, respaldar datos y confirmar esquemas; rollback no restaura archivos de usuario ni servicios remotos.

## Información para incidencias

Registrar severidad (crítica: riesgo de datos/efecto no autorizado; alta: pérdida de función/recuperación; normal: defecto acotado), commit y versión, Node/npm, OS/terminal, modo de autenticación sin secreto, categoría de fallo, resultado/exit y cleanup, pasos reproducibles con fixture. Los UUID/metadatos locales solo en canal privado autorizado. No pegar prompts, código corporativo, auth.json, sesiones, raw logs, URL con credenciales ni capturas sin revisión. No subir DB, journals ni evidencias privadas a issues públicos. Seguridad y titular definen canal, responsables, tiempos de respuesta y retención antes del piloto.

## Mantenimiento y decisión

- Mantener dependencias pinneadas, revisión de avisos/licencias fechada, CI tres OS, empaquetado y upgrade/rollback por cambio. No audit fix --force ni ampliar permisos por conveniencia.
- Cambios de schema: migración explícita con respaldo, compatibilidad y ensayo de reversión. No sobrescribir candidato distribuido; incrementar RC si los bytes cambiaron después de distribuir.
- Revisar [evidencia](readiness.md), riesgos residuales de [seguridad](security-review.md), tickets y hashes del candidato; responsable autorizado documenta hold o aprobación. Si falta evidencia, responsable, licencia o autorización de distribución, mantener hold. Bloquear RAG productivo no aceptado. El script local no es firma ni permiso, y el paquete sigue private/UNLICENSED.
- No publicar/taggear automáticamente ni hacer rollout masivo por CI verde. Si se aprueba un piloto, limitar alcance, permitir rollback del binario y detener ante incidente crítico. Revalidar el siguiente candidato con los mismos escenarios y evidencias.

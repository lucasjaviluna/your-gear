# Hito 6 — Aceptación real de Reliability & Resilience

Estado: pendiente de ejecución humana con modelo/proveedor real. CI y fixtures no sustituyen esta evidencia. Usar un repositorio descartable, archivos de prueba y configuración personal de Pi existente; no copiar credenciales ni datos de empresa.

## Preparación

- Instalar dependencias, ejecutar npm run typecheck, npm run test:resilience, npm run pack:check. Usar Node 22.19+.
- Preparar dos workspaces descartables con un archivo TS pequeño, README y una prueba Node que inicialmente pase; guardar copia o commit inicial. Abrir dos terminales en el mismo cwd canónico y una tercera en otro workspace.
- Usar `node /ruta/your-gear/src/cli.ts` o CLI instalado. Registrar versión/commit, OS, proveedor/modelo (sin auth), exit codes, UUIDs, mensajes de failure/operation budget, estados del journal y observaciones. No publicar prompts ni contenidos privados, ni hashes sensibles.

## Casos

| ID | Acción | Resultado esperado |
|---|---|---|
| R1 | Direct sin límites, solicitar respuesta breve sin herramientas. | completed, lock liberado, un intento reportado, tokens o desconocido. |
| R2 | Configurar timeout global muy corto en tarea de prueba; repetir con Ctrl+C durante una aprobación. | 124 para timeout y 130 para cancelación; sin ejecutar herramienta pendiente; no declarar éxito. |
| R3 | Configurar timeout por operación, solicitar generación larga. | deadline-exceeded, no nueva invocación, cleanup cooperativo; anotar latencia y efectos. |
| R4 | Limitar intentos a 1 y ejecutar task aprobando clasificación/plan según corresponda. | La segunda invocación queda bloqueada, exit 1, sin fallback. |
| R5 | Con auth ausente o modelo inválido (sin modificar credenciales personales), probar retry opt-in. | No retry ante error permanente; no repetir direct/executor. |
| R6 | Con max retries 2, observar fallo transitorio real si ocurre naturalmente o usar fixture automatizado. | Solo agentes sin herramientas y diagnóstico estructurado válido; nueva sesión y presupuesto compartido. No fabricar error en producción. |
| R7 | Configurar max reported tokens bajo y ejecutar tarea descartable. | consumption-budget-exceeded o usage-unavailable, exit 1, sin declarar aceptación. Comparar uso observado, sin afirmar cap estricto. |
| R8 | Mantener una solicitud en aprobación en terminal A. Iniciar otra en B (mismo cwd) y una en C (otro cwd). | B workspace-busy antes del modelo/efecto; C no bloqueada por A; workspace status es consultable. Terminar A normalmente y verificar free. |
| R9 | En task --record, seleccionar archivo y test, aprobar cambio inocuo y cancelar antes de aceptación. | workflow ID conservado, estado no aceptado; reconciliar archivo cambiado y test sin cambio. Revisar journal y diff manual. |
| R10 | Recuperar ID de R9 con contexto actual, tests y trabajo restante explícito. Rechazar una vez; luego aprobar. | Rechazo no inicia nuevo journal; aprobación nuevo UUID vinculado, nuevos gates. Cambiar archivo durante revisión debe bloquear. Padre inalterado. |
| R11 | En workspace descartable, mantener aprobación y terminar abruptamente el proceso CLI (usar PID exacto del proceso propio). | Lock permanece; nuevo proceso falla con workspace-busy; no auto-steal. Confirmar que CLI y descendientes terminaron, revisar diff/journal, detener otras instancias y retirar exclusivamente owner.json y directorio exacto informado si está vacío después. Reintentar y verificar adquisición. |
| R12 | Reconciliar workflow SDD parcial, intentar --recover ID como task. | Rechazado antes de modelo; nuevo openspec run requiere selección explícita y aprobaciones. Si no hay OpenSpec real, registrar pendiente. |

## Criterio de aceptación

Todos los casos aplicables con evidencia; R6 puede documentarse como fixture si el proveedor no expone un fallo transitorio, sin afirmar validación real del retry. R9–R11 nunca en un repositorio de trabajo real. No limpiar un lock si la ejecución o sus descendientes podrían seguir activos. Reportar fallos de cierre y efectos inciertos, sin prometer rollback. El cierre de implementación y CI se registra aparte de la aceptación operativa.

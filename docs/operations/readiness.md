# Hito 10.C — Validación y piloto de producción

Base: main 12cfb0756e46d1239a316bfcb7e5255c7aaf78be, PR #61 integrado, CI de PR 47550835877 verde. Esta entrega prepara y automatiza controles; no acredita pilotos no realizados. RC privado, no publicación ni distribución automática.

**Dependencia aprobada 2026-12-05:** completar la implementación de [9.D](../milestones/milestone-9.md#9d--configuration--developer-onboarding-plan-aprobado-pendiente) antes de generar el candidato destinado al piloto integral. Validar 9.D desde el ejecutable instalado, con perfil limpio, sin configurar JSON o variables manualmente para el recorrido normal. Registrar tareas reales equivalentes con/sin SDD, tiempos, tokens y resultado. La aceptación real de 9.D es bloqueante de producción; actualizar checklist ejecutable y guía de preproducción en 9.D.9. 9.D.9 incorpora configuration-regression (automated) y configuration-onboarding-pilot (pilot) al gate ejecutable, sin acreditar pruebas no realizadas. Ver [guía preproducción](../pre-production.md) y [matriz](../configuration-acceptance.md).

## 10.C.1 Matriz de aceptación

| Hito / requisito | Evidencia automatizada (fixture, no inferencia real) | Evidencia humana o externa requerida |
|---|---|---|
| 0–1 direct, sesión, tools | policy/gate/sdk-gate/sessions/direct-request; security-hardening | repetir Windows histórico con candidato exacto, suscripción autorizada y rechazo/aprobación, streaming, cancelación y persistencia |
| 2 MCP | mcp-lifecycle, connector-integration | servidor registrado confiable, allowlist, rechazo sin efecto, cancelación/cierre |
| 3 task, A7 | task-acceptance, task-orchestrator, verification-evidence | [A7](../spikes/milestone-3-acceptance.md) con criterios comprobables, evidencia dentro del workflow y aprobación humana final, no delegada |
| 3 classifier/SDD | classifier-eval, openspec-plan, openspec-executor, openspec-requirement-verifier | evaluación ampliada real y [3.E.4.C](../milestones/milestone-3.md) con OpenSpec real y trazabilidad por requisito; no sync/archive implícitos |
| 4 auto | auto-request, task-acceptance, request-lifecycle | [matriz 4](../spikes/milestone-4-acceptance.md) direct/task/SDD/clarify, un request y gates intactos |
| 5 conectores | test:connectors | [matriz 5](../spikes/milestone-5-acceptance.md) YTK real, MCP, capacidades habilitadas/deshabilitadas, fallos y cierre |
| 6 resiliencia | test:resilience, cross-process lock baseline | [matriz 6](../spikes/milestone-6-acceptance.md) cancelación/recuperación parcial, límites y fallos reales |
| 7 memoria y RAG | context-engine, recall-quality, rag-dev, context-evaluation | [piloto 7](../milestones/milestone-7.md) con YTK real, baseline/recall, backend RAG de laboratorio sintético; RAG productivo sigue bloqueado por backend y auth |
| 8 telemetría | telemetry-* y cuota/historial sintéticos | [piloto 8](../milestones/milestone-8.md) contrastar uso SDK, Collector real, revisión privacidad |
| 9 TUI/DX | developer-experience, tui-foundation/interactive | [piloto 9](../milestones/milestone-9.md) onboarding, terminales reales, rechazo, recuperación, teclado/resize |
| 9.D configuración/onboarding (pendiente de aceptación) | schema/precedencia, formularios, onboarding, Credential Store y preferencias por ámbito; portabilidad y regresión en revisión; exigir configuration-regression del candidato | instalación limpia, wizard y Settings completos, persistencia, fallos seguros, tareas reales con/sin SDD y métricas; ver Hito 9.D |
| 9.D.5 instalación y lifecycle YTK (pendiente) | implementados firma/descarga, init nativo, scope, suspensión/reactivación, composición y mantenimiento; matriz native-component integrada #91; releases/pins reales y piloto pendientes | desde wizard/settings: omitir/instalar/vincular, fallo seguro, misma base al reactivar sin reinicio, cero llamadas nuevas con YTK off, sesión limpia vs historia previa, backup/upgrade/rollback y aislamiento; comparar tareas con/sin memoria además de con/sin SDD; ver [9.D.5](../milestones/milestone-9.md#9d5--component-lifecycle-ytk-y-composición-de-capacidades) |
| 10 A/B | release.test, pack:check, release:upgrade-check, security-hardening, security:inventory | [release](release.md), [auditoría](security-review.md), permisos OS, avisos fechados y licencia |

Los resultados históricos siguen en sus documentos. A7, 3.E.4.C, RAG productivo y demás puntos pendientes no se cierran por esta matriz. El checklist es conservador: exige todos los casos definidos; no permite sustituir un piloto por un test automatizado. RAG lab no autoriza RAG productivo; cualquier distribución debe excluir/inhabilitar su uso productivo mientras ese backend no esté aceptado.

## 10.C.2 Baseline reproducible

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
npm run test:release
npm run test:readiness
npm run pack:check
npm run security:inventory
npm run eval:readiness
npm run eval:tui
```

CI ejecuta el baseline sintético y contratos del checklist en tres OS sin fail-fast de matriz; no publica artefactos. Las mediciones de latencia p50/p95, CPU user/system, RSS inicio/fin/máximo muestreado y delta heap se generan en el host de ejecución; no incluyen CPU/RSS de hijos ni pico instantáneo. Escenarios: 100 lecturas de contexto de 8 archivos, 100 pares de autorización/rechazo, 2 rondas de 4 contendientes de procesos independientes y reacquisición, 63 trazas finalizadas + 1 incompleta al límite de eventos, 10 consultas a cuota llena y 5 sesiones TUI sintéticas con 1 Mi de caracteres por sesión y cancelación con cleanup controlado. Comprueba invariantes, no SLA arbitrario. Reutiliza módulos compilados, no un modelo ni una copia de lógica. El benchmark TUI existente mide layout. No mide tiempo real de inferencia, terminal ni red. CI reporta el host y valores, no agregar muestras de hosts distintos como una sola población. Ejecutar 3 veces por plataforma en condiciones comparables, registrar commit/toolchain/CPU/memoria, revisar p95, crecimiento sostenido, bloqueos y cuota con responsable; acordar umbrales antes de aprobar performance-reviewed. No inventar métricas ni certificar estrés de larga duración con este ensayo corto.

## 10.C.3 Piloto opt-in

1. Responsable autorizado prepara candidato verificado por [release.md](release.md). Instalar en prefijo de usuario de prueba, no global corporativo. Usar cuenta/VM de prueba o HOME dedicado; no copiar tokens ni compartir credenciales. Autenticar Pi mediante mecanismo autorizado, no usar fallback API. Anotar Node/npm, OS, terminal, versión y modelo por rol en evidencia privada.
2. Dos desarrolladores como mínimo (propuesta de piloto, no participantes asignados), en Windows/PowerShell o Windows Terminal, Linux, macOS y VS Code integrado (pueden cubrir más de una plataforma). No afirmar compatibilidad no ejercitada. Repetir setup/doctor/config y CLI/TUI, comparar versiones, salida, resultado y cleanup.
3. Crear fixtures frescos con `node scripts/prepare-request-lab.mjs task` y `node scripts/prepare-request-lab.mjs sdd` desde checkout; seguir matrices vinculadas, usar OpenSpec aprobado y YTK real con base descartable. `node scripts/prepare-connector-lab.mjs` crea home separado; no cambiar registro personal. Rechazar gates en intentos independientes, verificar archivos antes/después y que no se recupere autoridad. No simular A7 aprobado mediante respuestas automáticas.
4. Usar telemetría opt-in solo para fixtures. Revisar report, cuota, uso desconocido; Collector real de prueba con destino explícito y consentimiento. No registrar prompts/código/secretos. Ejecutar instalación/actualización/rollback real por plataforma, detener instancias y verificar datos conservados; no revertir efectos de herramientas por rollback de binario.
5. Registrar por caso PASS/FAIL/BLOCKED, fecha UTC y ticket de evidencia protegido; anotar pasos, resultado observado, exit status, versión exacta, entorno, incidencias y aprobación/revisión humana. Capturar solo datos mínimos y revisar redacción antes de compartir. No adjuntar logs crudos ni auth. Si un escenario no se pudo ejecutar, BLOCKED o PENDING; no asignar PASS por analogía.

## 10.C.4 Gate de release (local, no autoridad)

```sh
npm run release:readiness -- --template
npm run release:readiness -- --check /ruta/privada/evidence.json
```

Copiar únicamente el JSON generado (sin cabeceras npm; usar npm run --silent si se redirige) a archivo fuera del checkout. El esquema se vincula al commit Git exacto y versión del manifiesto. Cada requisito tiene categoría fija automated/pilot/review. pending usa date/reference null; pass/fail/blocked requieren fecha YYYY-MM-DD y referencia opaca EV-numero a evidencia mantenida fuera del repo. No incluir rutas, nombres, credenciales ni texto libre. Completar solo tras verificar evidencia, no por salida de un LLM. decision hold por defecto; approve es una declaración del responsable autorizado después de revisar evidencia. El script rechaza checkout sucio, schema/commit/version incorrectos, requisitos duplicados, omitidos o cambiados y referencias inválidas. Exit 2 hold, 1 inválido, 0 eligible-for-authorized-release-review; no firma, no certifica identidad ni valida el contenido del ticket. Antes de entregar a alguien, corroborar los tickets, CI del commit, tarball/manifest confiables, riesgo residual, privacidad, soporte, licencia y autorización. Sin publicación automática. Ver [runbook](support.md).

Estado inicial: CI de este PR pendiente; suite y baseline no ejecutados localmente por el autor de este incremento. No se hizo piloto, auditoría externa, SLA, asignación de responsables ni decisión de release. Los resultados se registran por candidato sin sobrescribir historia. Un cambio de commit exige nuevo registro y revisión de evidencia aplicable.

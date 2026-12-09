# UX 2.0 — aceptación instalada (11.L)

Estado: protocolo preparado, **sin resultados acreditados**. Aplicar junto a [preproducción](pre-production.md), [hito 11](milestones/milestone-11.md) y [spikes](spikes/ux-11-b-c.md). Se requiere un commit exacto con CI completo, tarball y SHA-256 del artefacto, aceptación humana y confianza YTK independiente. Usar el procedimiento de release existente; no cambiar versión/tag hasta decisión de candidato.

## Preparación
Instalar el mismo tarball verificable en Windows, Linux y macOS compatibles, registrar Node, terminal y versión; ejecutar desde un workspace real autorizado, Git limpio, sin secretos ni datos productivos. Un segundo proyecto sirve para aislamiento. Usar `your-gear tui --conversation --auto` (flag inicial), y `your-gear tui` como control. El preview offline instalado comprueba empaquetado, no PTY ni UX. No sustituye P/C/G existentes.

| ID | Escenario real | Aceptación |
|---|---|---|
| UX01 | Inicio limpio, elegir auth, rechazar y reintentar, volver/omitir | Sin callejón sin salida ni cambios no aprobados, sin claves visibles. |
| UX02 | Configuración existente o inválida | No sobrescribir, diagnóstico y salida, conservar preferencias. |
| UX03 | Editor multilínea, pegar Unicode, cursor, resize, PgUp/PgDn, mouse si soportado | Sin pérdida ni controles ejecutados desde pegado; registrar limitaciones. |
| UX04 | Tarea simple y compleja SDD, plan, herramienta y rechazo | Enter único para ruta/plan, gates de efectos reforzados, sin bypass. |
| UX05 | Cancelar en streaming/gate, repetir Enter, resize | No segunda ejecución ni stale approval; esperar cleanup y revisar efectos. |
| UX06 | Ctrl+K, buscar auth/telemetría, volver, historial y recuperar tarea | Sin shell o envío al LLM; reconciliación y gates nuevos, no replay. |
| UX07 | Comparar /session-metrics con telemetría persistida | Consumo por modelo/rol y tiempos coherentes; omisiones/desconocidos explícitos. |
| UX08 | YTK ausente/bloqueado, instalado y externo tras promoción | Motivo y salida; init/reuse, registro y probe separados. |
| UX09 | Suspender/reactivar YTK y probar otro proyecto | Misma DB/registro; sin tools/instrucciones con memoria off; deny global prevalece. |
| UX10 | Cerrar/interrumpir/reabrir | Restaurar terminal, sin procesos huérfanos ni escrituras inesperadas. |

## Evidencia por plataforma
Copiar fila por escenario y plataforma. PASS solo con resultado reproducible, FAIL con pasos y EXPECTED/ACTUAL, BLOCKED con causa, NOT RUN si no ejecutado.

| Candidato/SHA | OS/terminal | UX ID | Resultado | Tarea/run | Evidencia sanitizada | Tiempo/observaciones |
|---|---|---|---|---|---|---|
| pendiente | pendiente | UX01–UX10 | NOT RUN | — | — | — |

Por tarea registrar tiempo de pared, tiempo de intentos de modelo, tokens reportados, uso desconocido, retries, gates, diff/tests y esfuerzo humano. Repetir desde misma base Git con/sin SDD y memoria si disponible; controlar modelo, contexto y entorno. Medir feedback de tecla a render real (objetivo p95 <100 ms, no demostrado). Registrar U01–U10 de spikes, especialmente bypass y terminales. No usar resultados sintéticos como evidencia humana.

## Cierre
No aceptar 11.L sin PTY/E2E y piloto humano, tres OS, evidencia del candidato exacto, resolución A–K o decisión explícita de alcance, checklist de distribución y autorización humana. Si YTK sigue bloqueado, UX08/09 quedan BLOCKED, no PASS. Sin PTY real, NOT RUN. No publicar candidato por aprobar este protocolo.

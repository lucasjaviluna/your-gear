# 3.E.4.C — Sync y Archive: evaluación y decisión de alcance (2026-12-06)

## Fuentes versionadas

Inspección de fuente upstream OpenSpec v2.2.0, commit f1cd852f4edce22b8df9548a4df889172ca8ff25:

- [CLI](https://github.com/Fission-AI/OpenSpec/blob/v2.2.0/docs/cli.md#openspec-archive)
- [Archive](https://github.com/Fission-AI/OpenSpec/blob/v2.2.0/src/core/archive.ts)
- [Sync workflow](https://github.com/Fission-AI/OpenSpec/blob/v2.2.0/src/core/templates/workflows/sync-specs.ts)
- [Delta parser](https://github.com/Fission-AI/OpenSpec/blob/v2.2.0/src/core/parsers/requirement-blocks.ts)
- [List markers](https://github.com/Fission-AI/OpenSpec/blob/v2.2.0/test/core/parsers/delta-list-markers.test.ts)
- [Rename integrity](https://github.com/Fission-AI/OpenSpec/blob/v2.2.0/test/core/parsers/renamed-pair-integrity.test.ts)

Esta revisión es estática, no evidencia de ejecución real ni garantía de atomicidad.

## Resultados y decisión propuesta

| Operación | Contrato upstream | Límite Your Gear |
|---|---|---|
| Sync | Workflow guiado por agente; lee las delta specs y edita specs principales. No es un comando CLI determinista independiente. | No ejecutar skills ni editar specs automáticamente. |
| Archive | CLI que valida, confirma, reclama destino, fusiona deltas y mueve el change a changes/archive/<fecha>-<change>. | Mantener fuera del workflow de implementación; no lanzar ni autorizar por aprobación de tarea. |
| Archive --skip-specs | Puede mover sin fusionar las specs. | No exponer como alternativa automática. |
| Archive --no-validate | Desactiva validación y modifica semántica de retirement. | No ofrecer. |
| Retirement | Puede eliminar la spec principal cuando desaparece su último requisito y el change autoriza retire_capabilities. | No considerar equivalente a remover un escenario; no automatizar eliminación de specs. |

Archive puede producir varios cambios coordinados en archivos y un movimiento de directorio. El código upstream contiene controles de colisión y restauración, pero no debe inferirse rollback infalible de un proceso externo o de una cancelación. Tampoco el resultado de un test acredita que todas las tareas de tasks.md estén completas. Sync requiere una autorización distinta de la implementación; no hay motivo para ejecutar sync seguido de archive de forma implícita, ya que archive también fusiona deltas.

**Decisión de implementación propuesta para v0.1:** mantener el ciclo documental en OpenSpec externo, explícitamente bajo control humano. El contrato SDD de Gear termina en implementación y revisión de evidencia; no se concede autoridad posterior. Esto evita un segundo motor de merge de specs y conserva reversibilidad mediante Git bajo control del operador. Una futura UI de lifecycle necesitará aprobación específica, preview/diff sobre copia, verificación del árbol y permisos, tratamiento de colisiones/cancelación/efectos parciales y nueva decisión de alcance. No se declara esa funcionalidad implementada.

## Laboratorio de aceptación del contrato externo

Usar OpenSpec 2.2.0 real, proyecto sintético descartable, home aislado y sin datos/credenciales privados. Registrar versión/OS/Node, commit Gear, ruta real del CLI, comandos, stdout/stderr, código de salida, lista y SHA-256 de archivos antes/después; revisar diff completo de specs y changes. No ejecutar sobre un workspace del usuario. No usar --no-validate.

1. Preparar change sintético completo con delta ADDED y una spec principal con un requisito no afectado. Marcar tasks completas manualmente solo después de inspección. Ejecutar validate; comprobar que no se alteró el árbol.
2. Repetir en copia nueva con MODIFIED que conserva escenarios; REMOVED en encabezado y bullet; RENAMED con FROM/TO y un requisito no afectado. Ejecutar validate y archive --yes; comparar spec resultante y árbol archivado con el esperado.
3. Repetir en copia con FROM sin TO o MODIFIED que pierde un escenario; revisar rechazo y diff. No asumir que solo el exit code prueba ausencia de efectos.
4. Copia con destino de archive ya existente; revisar resultado y no sobrescritura. Repetir el comando tras un archive exitoso y comprobar estado/diff.
5. Copia con tareas incompletas: revisar aviso/confirmación y comportamiento de --yes; no interpretar éxito como aceptación de implementación. Ejecutar validate --archived y revisar resultado.
6. Copia sin confirmación interactiva: comprobar que archive sin --yes se detiene antes de cambios. Probar Ctrl+C en un fixture separado, registrar si hubo efectos parciales; no repetir a ciegas.
7. Sync: revisar workflow upstream; solo si se desea probar, hacerlo mediante un agente separado y aprobación explícita de cada cambio en una copia sintética. Comparar deltas y specs, preservación de contenido y repetición. No confundir prueba de un agente con contrato del CLI.

Resultados reales todavía pendientes; no bloquear la implementación de Gear por la ausencia de un comando Sync inexistente. Registrar una decisión de alcance humana antes de declarar cerrado el Hito 3 y mantener las pruebas reales A7, clasificador y trazabilidad SDD pendientes.

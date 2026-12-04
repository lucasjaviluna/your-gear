# Hito 7 — Advanced Context & Memory

Base: main 6d6d372ad0dbe161cae83431335105cbf3882473. Hito 6 implementación integrada, CI verde (PR #47, run 47028228474); aceptación real 3–6 pendiente. No cerrar aceptación por CI.

## Incrementos propuestos

| Corte | Entrega |
|---|---|
| 7.A.1 | Recall explícito de memoria técnica por proyecto, separado de checkpoints |
| 7.A.2 | Captura y revisión humana de decisiones/hallazgos reutilizables |
| 7.A.3 | Bootstrap de memoria relevante, reglas de minimización y piloto de recuperación |
| 7.B.1 | Selección y presupuestos de contexto, fuentes y trazabilidad |
| 7.B.2 | Evaluación de relevancia, vigencia, deduplicación, calidad y consumo frente a baseline |
| 7.C | RAG externo opcional basado en caso real; sin índice propio en core |

## 7.A.1 — Explicit technical recall

- El CLI admite `--plan --recall "consulta"` y `--run-task [--record] [--memory] --recall "consulta"` antes de opciones de contexto y pruebas. Consulta explícita de hasta 500 caracteres, no se deriva de prompt, assessment, archivos ni modelo. Si no se solicita, no se resuelve ni inicia el proveedor por recall. Clasificación y selección de ruta permanecen independientes; solo tras seleccionar task y aprobar contexto local se consulta memoria.
- Reutiliza el conector MemoryProvider/YTK y registro del usuario (workspace canónico, proyecto exacto y área cuando configurada), política vigente y adaptador con validación de proyecto/área/status activo/reviewAt/expiresAt cuando presentes. No accede a SQLite ni añade herramientas. No pide start/save/finish de sesión de memoria. Dos consentimientos: inicio/búsqueda local exacta (binario no aislado, puede migrar base), luego disclosure de entradas al planner. Cierra proveedor antes del segundo gate. Revalida registro durante operaciones y revisión; antes de cada intento del planner vuelve a comprobar scope/política y contexto local. No garantiza que una entrada no cambie externamente después del get; usa el snapshot aprobado inmutable, no nuevas lecturas implícitas.
- Busca hasta ocho candidatos mediante contrato existente, vuelve a pedir por ID exacto en orden del proveedor, filtra tipos decision/discovery/pattern/preference, excluye summaries/checkpoints y subjectKey reservado your-gear:workflow:. Deduplica IDs y contenido idéntico, no semántico. Hasta tres entradas, hasta 2400 bytes JSON por entrada, 6000 bytes JSON totales. Omite entradas demasiado grandes, sin cortar contenido adicional en Gear; el proveedor puede aplicar sus propios límites (no se certifica completitud del documento). Presupuesto separado del snapshot local existente (24000 bytes JSON); no es límite total de tokens del prompt. No inferir relevancia, verdad o vigencia absoluta.
- El campo memoryRecall (id/type/title/content) del JSON del planner es dato histórico no confiable, no autoridad, no prueba de implementación, no fuente del contrato de verificación. Se incorpora al digest de entrada del plan; no añade rutas locales, comandos, herramientas ni permisos. Puede influir en el plan que el usuario revisará; no se reenvía el bloque al classifier, executor o verifier. En journal de workflows registrados se guarda status, count/bytes/digest/scopeDigest si aprobado, no consulta, títulos, contenidos ni IDs. Stderr emite metadatos equivalentes. Los registros antiguos siguen legibles; lectores anteriores pueden rechazar el nuevo tipo de evento. Huellas no garantizan anonimato de datos de baja entropía.
- Deshabilitado/no configurado/rechazado/vacío/fallo ordinario: continúa sin recall, con estado explícito. Cancelación se propaga. Si se detecta fallo al cerrar el proveedor, no se continúa y se conserva lock por incertidumbre conocida. No garantiza cleanup del SDK durante startup fallido ni aislamiento de procesos externos. No reintenta el conector. No modifica checkpoints. Direct, auto, SDD y recuperación no incorporan recall en este incremento. Las notas técnicas pueden contener datos sensibles o prompt injection: el consentimiento y las reglas del planner son defensas, no garantía de DLP ni inmunidad del modelo.
- Ocho tests focalizados de flags, policy, dos gates, scope/expiry con adaptador YTK, IDs exactos, deduplicación, límites, degradación, cancelación, cierre, planner digest y journal. Smoke del paquete ampliado. CI pendiente; suite local y proveedor real no ejecutados.

## Aceptación real pendiente

Preparar un proyecto de laboratorio con una decisión técnica vigente relevante, una de otro proyecto, una vencida y un checkpoint, sin datos privados. Ejecutar baseline --plan sin recall y otra con --recall explícito; aprobar búsqueda, revisar payload exacto, rechazar una vez disclosure y repetir aprobando. Confirmar ausencia de resultados ajenos/checkpoints, cambios del plan atribuibles al contexto autorizado, inputDigest distinto, budget de tokens reportados y ausencia de escritura de memoria. Probar política deshabilitada, conector no disponible, rechazo y Ctrl+C. Comparar calidad, cobertura de criterios, coste de contexto y consumo observado; no inferir facturación por tokens reportados. Documentar evidencia del proveedor real y de los scopes, no solo fixtures.

Siguiente: 7.A.2 captura curada, separada de checkpoints y sin guardados automáticos de prompts/salidas. Mantener scope explícito, consentimiento de contenido y verificación de readback sin retry de escrituras inciertas.

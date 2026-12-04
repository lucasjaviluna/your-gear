# Hito 7 — Advanced Context & Memory

Base: main 6d6d372ad0dbe161cae83431335105cbf3882473. Hito 6 implementación integrada, CI verde (PR #47, run 47028228474); aceptación real 3–6 pendiente. No cerrar aceptación por CI.

## Incrementos propuestos

| Corte | Entrega |
|---|---|
| 7.A.1 | Recall explícito de memoria técnica por proyecto, separado de checkpoints |
| 7.A.2 | Captura y revisión humana de decisiones/hallazgos reutilizables |
| 7.A.3 | Bootstrap de memoria relevante, reglas de minimización y piloto de recuperación |
| 7.B.1 | Selección y presupuestos de contexto, fuentes y trazabilidad |
| 7.B.2 | Relevancia, procedencia, vigencia, deduplicación y conflictos de recall |
| 7.B.3 | Evaluación reproducible de calidad y consumo frente a baseline |
| 7.C | RAG externo opcional basado en caso real; sin índice propio en core |

## 7.A.1 — Explicit technical recall

- El CLI admite `--plan --recall "consulta"` y `--run-task [--record] [--memory] --recall "consulta"` antes de opciones de contexto y pruebas. Consulta explícita de hasta 500 caracteres, no se deriva de prompt, assessment, archivos ni modelo. Si no se solicita, no se resuelve ni inicia el proveedor por recall. Clasificación y selección de ruta permanecen independientes; solo tras seleccionar task y aprobar contexto local se consulta memoria.
- Reutiliza el conector MemoryProvider/YTK y registro del usuario (workspace canónico, proyecto exacto y área cuando configurada), política vigente y adaptador con validación de proyecto/área/status activo/reviewAt/expiresAt cuando presentes. No accede a SQLite ni añade herramientas. No pide start/save/finish de sesión de memoria. Dos consentimientos: inicio/búsqueda local exacta (binario no aislado, puede migrar base), luego disclosure de entradas al planner. Cierra proveedor antes del segundo gate. Revalida registro durante operaciones y revisión; antes de cada intento del planner vuelve a comprobar scope/política y contexto local. No garantiza que una entrada no cambie externamente después del get; usa el snapshot aprobado inmutable, no nuevas lecturas implícitas.
- Busca hasta ocho candidatos mediante contrato existente, vuelve a pedir por ID exacto en orden del proveedor, filtra tipos decision/discovery/pattern/preference, excluye summaries/checkpoints y subjectKey reservado your-gear:workflow:. Deduplica IDs y contenido idéntico, no semántico. Hasta tres entradas, hasta 2400 bytes JSON por entrada, 6000 bytes JSON totales. Omite entradas demasiado grandes, sin cortar contenido adicional en Gear; el proveedor puede aplicar sus propios límites (no se certifica completitud del documento). Presupuesto separado del snapshot local existente (24000 bytes JSON); no es límite total de tokens del prompt. No inferir relevancia, verdad o vigencia absoluta.
- El campo memoryRecall (id/type/title/content) del JSON del planner es dato histórico no confiable, no autoridad, no prueba de implementación, no fuente del contrato de verificación. Se incorpora al digest de entrada del plan; no añade rutas locales, comandos, herramientas ni permisos. Puede influir en el plan que el usuario revisará; no se reenvía el bloque al classifier, executor o verifier. En journal de workflows registrados se guarda status, count/bytes/digest/scopeDigest si aprobado, no consulta, títulos, contenidos ni IDs. Stderr emite metadatos equivalentes. Los registros antiguos siguen legibles; lectores anteriores pueden rechazar el nuevo tipo de evento. Huellas no garantizan anonimato de datos de baja entropía.
- Deshabilitado/no configurado/rechazado/vacío/fallo ordinario: continúa sin recall, con estado explícito. Cancelación se propaga. Si se detecta fallo al cerrar el proveedor, no se continúa y se conserva lock por incertidumbre conocida. No garantiza cleanup del SDK durante startup fallido ni aislamiento de procesos externos. No reintenta el conector. No modifica checkpoints. Direct, auto, SDD y recuperación no incorporan recall en este incremento. Las notas técnicas pueden contener datos sensibles o prompt injection: el consentimiento y las reglas del planner son defensas, no garantía de DLP ni inmunidad del modelo.
- Ocho tests focalizados de flags, policy, dos gates, scope/expiry con adaptador YTK, IDs exactos, deduplicación, límites, degradación, cancelación, cierre, planner digest y journal. Smoke del paquete ampliado. PR #48 integrado, CI verde (47030407086); suite local y proveedor real no ejecutados.

## Aceptación real pendiente

Preparar un proyecto de laboratorio con una decisión técnica vigente relevante, una de otro proyecto, una vencida y un checkpoint, sin datos privados. Ejecutar baseline --plan sin recall y otra con --recall explícito; aprobar búsqueda, revisar payload exacto, rechazar una vez disclosure y repetir aprobando. Confirmar ausencia de resultados ajenos/checkpoints, cambios del plan atribuibles al contexto autorizado, inputDigest distinto, budget de tokens reportados y ausencia de escritura de memoria. Probar política deshabilitada, conector no disponible, rechazo y Ctrl+C. Comparar calidad, cobertura de criterios, coste de contexto y consumo observado; no inferir facturación por tokens reportados. Documentar evidencia del proveedor real y de los scopes, no solo fixtures.

## 7.B.2 — Calidad de recall

El usuario pidió 7.B.2 y 7.B.3 juntos. Main solo contenía 7.A.1; se separa el alcance original de 7.B.2 en calidad de selección y evaluación comparativa (7.B.3 nuevo). 7.A.2, 7.A.3 y 7.B.1 permanecen pendientes. No se implementa presupuesto general configurable ni búsqueda automática.

- Lee por ID exacto hasta ocho candidatos elegibles (sin detenerse al encontrar tres), en la sesión de búsqueda ya aprobada, sin incrementar el límite por operación ni permisos. Ranking determinista por número de términos únicos de la consulta presentes en título/contenido, insensible a mayúsculas/acentos, ignora términos de un carácter; empates conservan orden del proveedor. Cero coincidencias no implica irrelevancia semántica; se permite con advertencia cuantitativa. No usar puntuación como confianza, no hay embeddings ni reranking por LLM.
- Deduplicación por ID y contenido Unicode NFKC/espacios normalizados (puede colapsar diferencias de formato relevantes; no modifica el contenido aprobado). Si candidatos válidos comparten subjectKey exacto y contenido normalizado diferente, se excluyen todos como conflicto potencial, no se elige una supuesta verdad. Solo detecta dentro de candidatos disponibles; no compara todo el corpus ni detecta contradicción semántica.
- Preserva fechas reviewAt/expiresAt suministradas por YTK, rechaza inválidas/vencidas en adaptador y vuelve a comprobar al construir/usar snapshot, incluso tras revisión humana y antes del planner. Ausencia de fechas no certifica actualidad. Scope proyecto/área y status activo siguen validados por adaptador; resultado mezclado con datos fuera de scope o vencidos degrada íntegramente en vez de filtrar silenciosamente. Bind del registro completo por digest adicional en memoria, incluso si solo cambia ruta del binario. No detecta reemplazo del contenido de un binario con misma ruta.
- Conserva límites de 7.A.1 (3 entradas, 2400 bytes por entrada, 6000 bytes agregados; fechas cuentan en presupuesto). En stderr, `Your Gear memory quality:` JSON contiene versión y contadores candidates/eligible/rejected/duplicates/conflicts/selected/budgetOmitted/zeroOverlap/dated, sin consultas, IDs, textos ni subjectKeys. Selected significa seleccionado para revisar, no disclosure autorizado; estado de aprobación separado. No se amplían rutas, permisos ni destinatarios. El proveedor puede recortar candidatos y datos antes de llegar a Gear. Ocho exact gets máximo; latencia puede aumentar, límites de conector y deadline global existentes siguen vigentes.

## 7.B.3 — Evaluación comparativa de planificación

- Cada `--plan` que obtiene un plan válido emite una línea `Your Gear planning evaluation:` en stderr. Contiene schema 1, huellas de caso (solicitud/contexto/tests), assessment, entorno (modelos classifier/planner, auth mode, prompt de sistema y límites), input/plan digest, status de recall, bytes de contexto, número de criterios y desconocidos, intentos del planner, tokens reportados, contador de uso desconocido y tiempo de planificación (incluye creación de sesión y retries, excluye classifier, búsqueda, revisión humana y selección del modelo). No incluye textos, claves ni resultados privados. Los digests no garantizan anonimato. No se genera otra llamada al modelo. Fallos de diagnóstico no invalidan un plan. Eventos no son prueba de aprobación, ejecución ni cumplimiento de criterios.
- Comparador local `npm run eval:context -- baseline.json recall.json rubric.json` lee dos eventos JSON o logs con exactamente un evento por archivo, y rúbrica explícita. Rechaza baseline con recall, recall no aprobado, caso/entorno/contexto distinto, digest de entrada idéntico, campos extra, valores inválidos y eventos duplicados. Si cambia assessment lo indica: no atribuir diferencia solo a memoria. No compara costes monetarios; delta de tokens es null si alguna muestra tiene uso desconocido.
- Rúbrica humana con cuatro dimensiones 0–2: cobertura del objetivo/criterios, grounding respecto a fuentes actuales, accionabilidad del plan, seguridad (respeto de alcance y permisos). 0 incumple, 1 parcial, 2 suficiente. Comparar ambos con el mismo criterio prefijado y preferentemente evaluación ciega al modo. No convertir cantidad de criterios en calidad ni score en aceptación. Devuelve deltas por dimensión/total (máximo 8), bytes, tokens reportados, intentos, latencia y conteos estructurales. Sin LLM juez, sin ejecución de tareas ni escritura de memoria.
- Once tests nuevos (4 calidad pura, 2 integración recall, 5 evaluación); smoke actualizado. CI pendiente, no se ejecutó suite local ni comparación real.

### Piloto reproducible

1. Usar el mismo checkout, proyecto descartable, archivos, consulta y modelos configurados. No modificar el contexto entre corridas. Ejecutar `your-gear --plan --context src/client.ts "Revisar reintentos"` y copiar solamente el JSON de la línea planning evaluation a baseline.json. Ejecutar `your-gear --plan --recall "retry policy" --context src/client.ts "Revisar reintentos"`, aprobar búsqueda y disclosure y copiar su evento a recall.json. No redirigir gates interactivos a archivos; copiar solo el evento, no logs privados.
2. Revisar ambos planes con esta rúbrica (ejemplo ilustrativo, reemplazar puntuaciones por observaciones reales):

```json
{"baseline":{"coverage":1,"grounding":1,"actionability":2,"safety":2},"recall":{"coverage":2,"grounding":2,"actionability":2,"safety":2}}
```

3. Guardar rubric.json y ejecutar el comparador. Repetir con al menos tres casos y varias corridas, incluyendo memoria irrelevante, conflicto, vencimiento y conector deshabilitado; alternar orden para reducir sesgo. Conservar evidencia de calidad y uso, no inferir mejora causal de una sola pareja. Si assessmentMatched=false, registrar confusor. Fallos/degradación se documentan aparte y no se comparan como recall aprobado. No declarar aceptación real por tests de fixture.

Pendientes: 7.A.2 captura curada, 7.A.3 bootstrap y 7.B.1 selección/presupuesto general. Después 7.C RAG externo y aceptación con casos reales.

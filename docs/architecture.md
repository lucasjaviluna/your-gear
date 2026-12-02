# Arquitectura vigente — Your Gear

**Corte:** PR #32 integrado: planificación y ejecución SDD acotada son experimentales; un caso real de cada una pasó en Windows. Hitos 0–2 aceptados para el alcance validado; Hito 3 permanece abierto por A7/task-verificación y 3.E.4.C. Consultar [roadmap](roadmap.md) para el estado y [seguridad](security.md) para límites. Este documento describe implementación; la [arquitectura objetivo acordada](target-architecture.md) y el [ADR-005](decisions/ADR-005-local-agentic-platform.md) registran la evolución prevista.

## Componentes implementados

```text
Usuario / terminal (CLI)
  |
  |-- Modo directo (prompt)
  |     Pi AgentSession -> read/write/edit/bash
  |     Skill explícita y MCP stdio opcional
  |     SessionManager -> memoria o JSONL de conversaciones
  |
  |-- Workflow optativo (--analyze-only / --review-route / --plan / --run-task)
  |     Classifier -> revisión de ruta -> Context Engine -> Planner
  |     -> revisión de plan -> inicio autorizado -> Executor
  |     -> pruebas Node seleccionadas -> Verifier -> revisión humana
  |     Workflow Journal JSONL (opt-in; obligatorio al recuperar)
  |     MemoryProvider -> adaptador YTK -> Pi MCP client -> proceso YTK
  |
  |-- Consulta / recuperación (--recover, workflows, workflow, memory)
  |     journal + checkpoints opcionales -> nuevo intento con gates
  |
  +-- Configuración, selección de modelo, auth Pi, policy, aprobación y cancelación
```

Pi SDK 1.6.0 proporciona runtime, eventos, herramientas, recursos y sesiones. `@earendil-works/pi-mcp` 1.6.0 proporciona el cliente stdio para memoria. Your Gear no es un fork, ni YTK es una dependencia obligatoria del proceso directo. Hay inspección, planificación y ejecución OpenSpec experimentales y explícitas; no hay TUI, servidor web ni motor declarativo genérico.

| Área | Implementación principal |
| --- | --- |
| Entrada, salida y coordinación | `src/cli.ts`, `src/request.ts` (identidad y resultado comunes), `src/direct-request.ts` (límite de aplicación para direct), `src/response-output.ts`, `src/tool-trace.ts` |
| Configuración y auth | `config.ts`, `model-selection.ts`, ModelRuntime de Pi |
| Política de herramientas | `policy.ts`, `gate.ts`, `approval.ts` |
| Sesiones y extensibilidad directa | `sessions.ts`, `skills.ts`, `mcp.ts` |
| Clasificación y decisión de ruta | `assessment.ts`, `assessment-agent.ts`, `route-review.ts`, `auto-request.ts` |
| Contexto y planificación | `context-engine.ts`, `plan.ts`, `planner-agent.ts` |
| Ejecución de task | `task-orchestrator.ts`, `executor-agent.ts` |
| Evidencia y revisión | `verification-evidence.ts`, `verification.ts`, `verifier-agent.ts` |
| Persistencia y recuperación | `workflow-journal.ts`, `workflow-recovery.ts` |
| Memoria opcional | `memory/provider.ts`, `memory/config.ts`, `memory/ytk.ts`, `memory/checkpoint.ts`, `memory/workflow-memory.ts`, `memory/commands.ts` |

El CLI conserva parsing, configuración, selección de modelo, task, SDD y diagnóstico. El modo directo delega la sesión, streaming, gates y limpieza a `runDirectRequest`, con callbacks explícitos de salida y autorización, señal de cancelación y UUID de intento. El resultado no es aceptación de tarea ni recuperación. Todavía no existe una API pública independiente para todas las rutas. El runtime usa directamente primitivas del SDK y helpers concretos (por ejemplo `tool-free-agent.ts`), no una capa universal de adaptadores.

## Modos de trabajo y fronteras

- **Directo:** comportamiento por defecto. Sesión Pi efímera, streaming, lectura dentro del workspace y gate de escritura/edición/shell. `--persist` y `--continue` conservan conversaciones, no estados globales del workflow. Una skill y un servidor MCP pueden seleccionarse explícitamente; no se cargan extensiones externas automáticamente.
- **Clasificación:** LLM sin herramientas, salida JSON validada; rutas simple/task/sdd/clarify. No regex, fallback léxico ni ejecución automática de la recomendación. `--review-route` permite decidir sin efectos. `--plan` solo planifica task. La recomendación sdd sola no inicia ejecución; se requieren revisión, opciones explícitas y gates SDD. La planificación SDD tiene un comando explícito separado.
- **Inspección OpenSpec:** comando explícito e interactivo, script JS absoluto de OpenSpec 2.2.0 aportado por usuario, raíz local y schema por defecto restringidos; autorización antes de iniciar, timeout y salida acotada, validación de raíz y respuesta. Consulta estado y validación estructural sin enviar contenido al modelo. Es proceso externo con permisos del usuario, no sandbox; hay posibles carreras. No implementa ejecución SDD.
- **Revisión de artefactos OpenSpec:** comando explícito y experimental que requiere inspección y validación estructural, selección de proposal/design/tasks y al menos una spec, y revisión del contexto exacto. Rechaza cambios durante el gate; no persiste ni transfiere permisos, no llama modelos ni inicia ejecución SDD.
- **Planificación SDD experimental (3.E.4.A):** `openspec-plan.ts` compone inspección, revisión completa del change, consentimiento independiente de divulgación y Planner sin tools. Vincula el payload al digest de entrada del plan; comprueba árbol y contexto vigentes en los gates. No hay ejecución, journal ni recuperación SDD; plan no compatible con executor task. El proveedor sigue siendo opcional.
- **Ejecución SDD experimental inicial (3.E.4.B):** `openspec run` exige contexto y scope de escritura explícitos, pruebas elegidas, plan aprobado en la misma ejecución, gate propio de inicio, allowlist exacta de rutas de escritura y verificación con consentimiento y revisión final. No importa planes ni modifica, sincroniza o archiva artefactos OpenSpec; no tiene rollback. El PR #32 está integrado, con CI multiplataforma y un caso real de laboratorio aprobado en Windows con revisión delegada.
- **Task experimental:** requiere recomendación y selección task, aprobación de contexto y plan, y gate de inicio. Classifier, Planner, Executor y Verifier son sesiones independientes, no un sistema de delegación autónoma. El Context Engine lee hasta ocho archivos textuales (8000 bytes por archivo, 24000 bytes JSON), raíz conocida y selección explícita; no búsqueda recursiva ni RAG. Plan y entrada quedan ligados por hashes. El incremento 3.C.3.C (PR #28 integrado) vincula además 1–3 tests seleccionados antes de planificar y las fuentes de evidencia de cada criterio; el orquestador valida el contrato antes de iniciar.
- **Executor:** solo read/write/edit, cada llamada con revisión humana, incluso read. Revalida política y snapshot antes de ejecutar; el alcance semántico depende del modelo y revisión humana. Sin shell, skills, extensiones MCP del modelo ni persistencia de conversaciones en task.
- **Verifier:** no tiene herramientas. El harness puede lanzar hasta tres archivos de prueba Node elegidos por el usuario, con autorización individual y límites. Una salida de proceso cero no demuestra cobertura. El LLM contrasta evidencia acotada y criterios; accepted exige pruebas seleccionadas con código cero, sin truncamiento ni errores/bloqueos del executor, criterios respaldados y revisión humana final. En 3.C.3.C se exige además que los tests coincidan con la selección aprobada y que cada criterio cite todas sus fuentes requeridas; la suficiencia semántica sigue siendo una evaluación, no una garantía. No es certificación del repositorio completo.
- **Recuperación:** solo registros sin cierre, por UUID; no demuestra que el proceso original esté detenido. Recuperación manual con trabajo restante o asistida por checkpoint, nuevo UUID, clasificación y planificación frescas, nuevas aprobaciones. Sin replay automático ni rollback. El estado terminal no se reactiva.

## Tres responsabilidades de persistencia

| Capa | Qué almacena | Activación |
| --- | --- | --- |
| Pi SessionManager | Conversaciones y resultados de tools del modo directo | --persist / --continue |
| Workflow Journal | Eventos, estados, decisiones, contadores, hashes y referencias de checkpoints | --record; --memory implica registro; recuperación crea otro |
| YTK externo | Resumen de plan aprobado, rutas, observaciones de ejecución/verificación | --memory, configuración de usuario y autorización explícita |

El journal reside en `~/.your-gear/workflows/<hash cwd canónico>/<uuid>.jsonl`; sesiones en `~/.your-gear/sessions/<hash cwd canónico>/`. El journal no almacena prompt, código o plan completo. Los checkpoints se guardan en la DB externa configurada; son evidencia histórica, no permisos. `MemoryProvider` aísla el contrato; YTK MCP se conecta por fuera del registro de herramientas de los modelos, y la sesión de memoria conserva su conexión. Referencias exactas por ID/digest/scope, no similitud. No hay transacción conjunta, lock global, cifrado ni garantía de idempotencia. Si falla memoria, la recuperación manual sigue disponible. El recall general entre tareas y RAG documental aún no están implementados.

## Configuración y autoridad

`~/.your-gear/config.json` y `.your-gear/config.json` definen modelos; entorno > proyecto > usuario (con prioridad por rol descrita en README). MCP y memoria usan únicamente registros del usuario `mcp.json` y `memory.json`. El segundo vincula un workspace canónico, ejecutable absoluto, proyecto, base existente y área opcional. Ningún dato de memoria, output o instrucción del proyecto concede permisos. Autenticación mediante Pi y modo API explícito según [ADR-002](decisions/ADR-002-model-auth.md).

## Evolución

Reutilizar SDK antes de abstraer. Mantener políticas fuera del LLM; validar nuevas vías de efectos y divulgación. La dirección aprobada incorpora entrada unificada, conectores opcionales, resiliencia, memoria avanzada, observabilidad, TUI y distribución de producción en Hitos 4–10. Queda integrar 3.E.4.C; un corte acotado del Hito 4 puede desarrollarse en paralelo según lo acordado, manteniendo visible la aceptación pendiente. No introducir DI/event bus universal, colas, microservicios, marketplace ni una base vectorial propia sin caso comprobado. Ver [decisiones](decisions/ADR-001-runtime.md), [extensibilidad](decisions/ADR-003-extensibility.md), [memoria](adr/ADR-004-optional-agent-memory.md) y [referencias](references.md).

### Contrato de solicitud (4.A.2)

Las rutas de ejecución explícitas direct, task y SDD comparten identidad UUID y resultado de intento en `request.ts`. El CLI presenta inicio y resultado por stderr; las respuestas existentes por stdout no cambian. El modo solicitado no implica autoridad. Desde 4.A.3 los workflows registrados por CLI guardan en la cabecera JSONL v2 el requestId y requestRoute (modo solicitado), además del UUID de workflow. Se muestran en consultas y el resumen stderr incluye workflowId cuando existe. El lector conserva la forma serializada de v1, incluidos digests históricos; las recuperaciones conservan el vínculo parentId/parentDigest y generan otra identidad. No se habilita registro automático para direct ni task explícita sin --record/--memory; task auto crea journal desde 4.B.2. No se importan permisos. Las consultas y planificación aislada no generan solicitudes de ejecución.

### Entrada automática (4.B.1)

`--auto` es optativo e interactivo. Comparte classifier/reviewRoute y, solo si se recomienda y selecciona simple, ejecuta `runDirectRequest` con el mismo UUID, modelo general y sesión efímera. Desde 4.B.2 task/SDD se pueden delegar cuando se aportan sus requisitos explícitos; aclaración, rechazo y errores no ejecutan ni hacen fallback. No activa conectores. La selección no sustituye gates de tools. El modo por defecto sigue siendo direct.

### Dispatch de workflows (4.B.2)

`auto-request.ts` valida opciones explícitas y delega task/SDD mediante un handoff interno al flujo CLI existente, con assessment y decisión de la misma ejecución. No hay subprocess ni reuso de autoridad histórica. Se conserva requestId, se registra `requestRoute: auto` y el evento route distingue estrategia; task auto usa journal y SDD mantiene su registro obligatorio. El resultado es del workflow delegado, no del dispatcher. La separación de todos los coordinadores del CLI queda pendiente. Las rutas explícitas siguen intactas.

### Ciclo de vida de solicitud (4.C.1)

`request-lifecycle.ts` observa la solicitud en memoria y emite fases por stderr; no es un motor de autorización. El handoff auto conserva el observador. El resultado añade indicadores de salida parcial, posibles efectos, cierre y enlace a padre. El journal sigue siendo fuente persistente para recuperación y conserva su schema y digests. Fases de observación no equivalen a evidencia ni a rollback; el script SDD externo puede producir efectos antes del executor. No hay persistencia nueva ni reintentos automáticos.

### Registro de conectores (5.A.1)

`connectors/policy.ts` resuelve política opcional de usuario, con denegación global antes de servidor. `connectors/mcp-config.ts` separa parsing del SDK; `connectors/registry.ts` proyecta inventario estático de configuración. Los registros previos siguen siendo fuente de comandos y scopes. No se configura desde workspace ni se inicia un proceso para listar. Los gates de memoria/MCP/SDD siguen siendo independientes. `configured` no implica salud o autorización. Las conexiones en curso no se revocan al cambiar el archivo; lifecycle y resolución de capacidades se desarrollan en los siguientes cortes.

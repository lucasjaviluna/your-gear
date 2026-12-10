# Roadmap evolutivo — Your Gear

**Prioridad vigente (2026-12-09):** Hito 11 — UX & Developer Experience 2.0, acordado tras la primera prueba humana integral insatisfactoria. Se pausa la ampliación funcional y la promoción de distribución hasta resolver los bloqueos y validar la experiencia. Ver [plan del Hito 11](milestones/milestone-11.md). Los estados y cifras históricos siguientes no acreditan aceptación del candidato.

**Estado al 2026-12-07:** #94 (9.D.8–9.D.9) mergeado en main `20a4b49c0b22697a63547f6175521a712f56526d`. Desarrollo 9.D integrado para el alcance acordado; CI del PR [47886827861](https://github.com/lucasjaviluna/your-gear/actions/runs/47886827861) con nueve jobs exitosos y round-trip de credenciales macOS cancelado. CI main [47893274151](https://github.com/lucasjaviluna/your-gear/actions/runs/47893274151) en cola al revisar. No se acredita CI verde del commit, release instalado, promoción de YTK ni piloto humano.

**Resumen vigente:** Hitos 0–2 aceptados en su alcance; Hitos 3–8 implementados con aceptación real pendiente (RAG productivo bloqueado); Hito 9.A–D.9 integrado y pendiente CI exacto/piloto; Hito 10.A–C integrado (#60–#62), sin cierre operativo. Las notas cronológicas inferiores conservan el estado de cada corte al momento de escribirlo.

CI de implementación de referencia: [PR #28, run 45735634433](https://github.com/lucasjaviluna/your-gear/actions/runs/45735634433), exitoso en Windows, Linux y macOS: typecheck, tests, build, pack, instalación y smoke del CLI. No incluye inferencia real ni binario YTK real. El [CI del PR #23 documental](https://github.com/lucasjaviluna/your-gear/actions/runs/45506701591) también finalizó correctamente; se encuentra mergeado.

## Hito 0 — Fundaciones (completado para el alcance validado)

Visión, ADR, opciones de stack, riesgos de auth, seguridad, spike SDK Pi y scaffold mínimo. Entrega: decisiones reproducibles y criterios de aceptación.

## Hito 1 — Vertical slice funcional (completado para el alcance validado)

CLI ejecutable localmente; configuración de un proveedor permitido; prompt con streaming; sesión persistida; herramientas read/write/shell con gate de aprobación; cancelar/reanudar; logs y tests. No TUI compleja todavía.

**Criterio de aceptación:** una persona resuelve una tarea sobre un workspace temporal, inspecciona y aprueba cambios, y puede continuar la sesión con trazabilidad básica.

**Persistencia y cancelación:** persistencia nativa de Pi optativa con `--persist` y reanudación de la más reciente con `--continue`. Tests locales ejercitan el almacenamiento real de Pi y el aislamiento por workspace. El usuario reportó que recuperó la palabra guardada tras cancelar una generación y, en otra prueba, un comando aprobado que esperaba antes de escribir: se mostró `La ejecución fue cancelada`, el archivo no apareció y la sesión se reanudó. Esto no garantiza cancelación de todos los procesos ni reversión de efectos ya ocurridos. La privacidad depende de permisos y ACL del sistema; quedan pendientes su verificación en instalaciones reales y la compatibilidad multiplataforma.

**Trazabilidad inicial:** el CLI muestra en stderr el modo de sesión, el resultado de cada solicitud de aprobación y eventos de solicitud, bloqueo y finalización para herramientas integradas, sin argumentos ni resultados en esa traza. El usuario reportó lectura y escritura exitosas dentro del workspace, bloqueo de operaciones sobre un archivo externo y visualización de los mensajes de solicitud y finalización. También comprobó los mensajes de sesión en memoria, persistente y reanudada, y los resultados de aprobación rechazada y concedida.

**Aceptación:** el usuario confirmó en Windows el flujo de lectura y edición en un workspace temporal, la inspección y aprobación del cambio, el resultado del archivo y la recuperación del contexto al continuar la sesión. La vista previa se integró mediante el PR #7. El detalle y los límites de la evidencia están en [Hito 1](milestones/milestone-1.md).

## Hito 2 — Extensiones y distribución (aceptado para el alcance validado)

Skills y MCP bajo policy, configuración por usuario/proyecto, tests de herramientas, empaquetado `your-gear` con npm, docs de uso para Windows/macOS/Linux. TUI simple si mejora la UX sin acoplar al core.

**Estado:** incrementos 2.A–2.D integrados, CI multiplataforma exitoso y aceptación Windows para el alcance registrado. [Hito 2](milestones/milestone-2.md) y [matriz de aceptación](spikes/milestone-2-acceptance.md) detallan evidencia real y simulada y sus límites.

## Hito 3 — Workflows con humanos en el circuito (implementación 3.A–3.E.4.C integrada; aceptación pendiente)

| Incremento | Entrega integrada                                                | PR                                                                                                                  |
| ---------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 3.A        | Clasificador semántico LLM sin herramientas, sin fallback léxico | [#13](https://github.com/lucasjaviluna/your-gear/pull/13)                                                           |
| 3.B        | Decisión humana de ruta, modelos por rol, evaluación sintética   | [#14](https://github.com/lucasjaviluna/your-gear/pull/14)                                                           |
| 3.C.1      | Planner Agent y revisión de plan                                 | [#15](https://github.com/lucasjaviluna/your-gear/pull/15)                                                           |
| 3.C.2      | Context Engine de lectura acotada                                | [#16](https://github.com/lucasjaviluna/your-gear/pull/16)                                                           |
| 3.C.3.A    | Orquestador y executor read/write/edit                           | [#17](https://github.com/lucasjaviluna/your-gear/pull/17)                                                           |
| 3.C.3.B    | Pruebas Node explícitas y verificación basada en evidencia       | [#18](https://github.com/lucasjaviluna/your-gear/pull/18)                                                           |
| 3.C.3.C    | Contrato verificable entre planificación, ejecución y evidencia  | [#28](https://github.com/lucasjaviluna/your-gear/pull/28); CI exitoso, variantes manuales reportadas como aprobadas |
| 3.D.1      | Journal local JSONL y consulta                                   | [#19](https://github.com/lucasjaviluna/your-gear/pull/19)                                                           |
| 3.D.2      | Recuperación guiada con nuevo UUID y gates                       | [#20](https://github.com/lucasjaviluna/your-gear/pull/20)                                                           |
| 3.D.3      | MemoryProvider y adaptador YTK MCP opcional                      | [#21](https://github.com/lucasjaviluna/your-gear/pull/21)                                                           |
| 3.D.4      | Checkpoints opt-in y recuperación asistida por referencia exacta | [#22](https://github.com/lucasjaviluna/your-gear/pull/22)                                                           |
| 3.E.1      | Evaluación y decisión de proveedor OpenSpec opcional             | Integrado; [ADR-006](decisions/ADR-006-optional-openspec.md)                                                        |
| 3.E.2      | Inspección estructural de change existente                       | Integrado experimentalmente en PR #26                                                                               |
| 3.E.3      | Revisión explícita de artefactos OpenSpec                        | Integrado experimentalmente en [PR #27](https://github.com/lucasjaviluna/your-gear/pull/27)                         |
| 3.E.4.A    | Planificación SDD desde change completo revisado                 | Integrado en [PR #30](https://github.com/lucasjaviluna/your-gear/pull/30); sin ejecución                            |
| 3.E.4.B    | Enlace a executor y contrato de verificación con gates propios   | [PR #32](https://github.com/lucasjaviluna/your-gear/pull/32) integrado; CI y caso real de laboratorio aprobados     |
| 3.E.4.C    | Verificación SDD, sync/archive evaluados por separado            | Trazabilidad integrada (#77, CI verde); compatibilidad REMOVED/RENAMED y evaluación estática de lifecycle integradas (#78; CI verde); aceptación real pendiente                  |

Los PR #13–24, #26–30 y #32 están integrados; #25 se cerró sin merge por quedar reemplazado por #26/#27. El detalle de CI y alcance se conserva en [seguimiento del Hito 3](milestones/milestone-3.md). El modo directo permanece por defecto, task y SDD son optativos y experimentales. YTK sigue siendo opcional ([ADR-004](adr/ADR-004-optional-agent-memory.md)). `openspec plan` no ejecuta cambios; `openspec run` usa gates propios y un scope explícito de escritura. No sincroniza ni archiva specs.

**Pendientes antes de declarar aceptación del Hito 3:** A7 task/verificación terminó `inconclusive` por evidencia insuficiente dentro del workflow. El usuario reportó aprobadas las variantes A10, A11 sin sesión, A12 y del contrato; Y7 recuperó el checkpoint y llegó a planificación `needs-clarification` sin efectos. La evaluación real informada fue 12/12; el conjunto ampliado de 28 casos no está acreditado por esa ejecución. Ver [evidencia y límites](spikes/milestone-3-acceptance.md). 3.E.4.C incorpora mapeo y verificación de evidencia del mismo workflow (#77, CI 47714210667 verde). Compatibilidad de deltas y evaluación estática de sync/archive en revisión; falta aceptación real y decisión de alcance lifecycle. No certificar seguridad de producción.

**Siguiente:** validar el incremento de trazabilidad 3.E.4.C, evaluar sync/archive por separado y resolver A7 y evaluación ampliada del clasificador; conservar visibles sus límites de evidencia. Por acuerdo con el usuario puede iniciarse en paralelo un corte acotado del Hito 4, entrada unificada, manteniendo SDD opcional y experimental.

## Hitos 4–10 — Evolución de producto acordada

La visión de largo plazo fue aprobada por el usuario el 2026-11-24. Los Hitos 0–3 conservan su numeración, implementación y evidencia. Los antiguos Hitos 4 (contexto/memoria) y 5 (producción) se amplían y redistribuyen: contexto/memoria pasa a Hito 7; producción se consolida en Hito 10. Los números nuevos son el plan vigente, no avances ejecutados. Ver [visión](vision.md), [arquitectura objetivo](target-architecture.md) y [ADR-005](decisions/ADR-005-local-agentic-platform.md).

| Hito | Objetivo                   | Estado    |
| ---- | -------------------------- | --------- |
| 4    | Unified Request Management | 4.A–C.2 integrados; aceptación real pendiente |
| 5    | Connector Management       | 5.A.1–C.1 y preparación de 5.C.2 integrados; aceptación real pendiente |
| 6    | Reliability & Resilience   | 6.A–C integrados; CI verde; aceptación real pendiente |
| 7    | Advanced Context & Memory  | 7.A–B y 7.C laboratorio integrados; RAG productivo y aceptación pendientes |
| 8    | Telemetry & Observability  | 8.A–C integrados; piloto pendiente |
| 9 | Developer Experience & TUI | 9.A–D.9 integrados hasta #94; CI main pendiente; releases/pins YTK y aceptación real pendientes |
| 10 | Production Readiness | 10.A/B/C integrados (#60–#62); candidato, auditorías, pruebas y gate de distribución pendientes |

Los siguientes cortes son una descomposición inicial de la visión acordada. El alcance exacto y las pruebas se detallarán antes de implementar cada uno; no implican una API, dependencia o biblioteca elegida.

### Hito 4 — Unified Request Management

**Objetivo:** que el desarrollador envíe una solicitud y el harness coordine la estrategia apropiada, sin necesidad de conocer los comandos de cada agente.

- 4.A.1: `direct-request.ts` extrae la ejecución directa del CLI; PR #33 integrado y CI exitoso en tres plataformas. 4.A.2: contrato común `request.ts` y trazas de resultado en stderr para ejecución directa, task y SDD explícitas; PR #34 integrado y CI exitoso. 4.A.3: correlación persistente de requests con journal v2 para workflows registrados, lectura compatible de v1 y nuevos UUID en recuperación; PR #35 integrado y CI exitoso. Pendiente aceptación real; no cambia la entrada por defecto. Ver [seguimiento del Hito 4](milestones/milestone-4.md).
- 4.B.1: entrada opt-in `--auto` integrada en PR #36 y CI exitoso. 4.B.2: dispatch directo/task/SDD con misma identidad, una clasificación/revisión, parámetros de workflow explícitos y gates existentes. Task auto registrada; SDD sigue experimental. PR #37 integrado y CI exitoso. Rutas explícitas permanecen disponibles; aceptación real pendiente.
- 4.C.1: lifecycle observable en memoria, fases/indicadores de salida parcial y posibles efectos, cancelación y referencia de recuperación, sin persistencia extra; PR #38 integrado y CI exitoso. 4.C.2: pruebas de integración SDK con respuestas simuladas, laboratorio descartable y [matriz de aceptación real](spikes/milestone-4-acceptance.md). PR #39 integrado y CI exitoso. Pendiente ejecución real y revisión de resultados; no se declara cerrado Hito 4. No se agrega sesión interactiva ni TUI en este corte.

**Criterio:** una solicitud simple, una task y una SDD habilitada usan la misma entrada y conservan políticas, gates y resultados explícitos. La aclaración o ausencia de capacidad requerida no ejecuta efectos. El CLI directo y las rutas actuales mantienen sus pruebas de regresión. No introducir automáticamente fuentes externas de requests; evaluarlas según caso real.

### Hito 5 — Connector Management

**Objetivo:** habilitar y deshabilitar integraciones sin acoplar el núcleo a sus implementaciones.

- 5.A.1 (PR #40 integrado, CI exitoso): política de activación de usuario `connectors.json` e inventario sin conexiones; compatibilidad con registros previos, precedencia de denegación y sin arranque automático.
- 5.A.2 (PR #41 integrado, CI exitoso): resolución estática de capacidades requeridas/opcionales, scopes y procedencia/confianza, `connectors check` y preflight de selecciones explícitas. Ver [Hito 5](milestones/milestone-5.md).
- 5.B.1–B.2 (PR #42 integrado, CI exitoso): lifecycle de recursos y diagnóstico activo opt-in `connectors probe`, reusando MemoryProvider, cliente Pi MCP e inspección OpenSpec. Skills conservan su mecanismo propio; no hay pooling ni retry automático. Ver [Hito 5](milestones/milestone-5.md).
- 5.C.1: integración, fallos parciales, consentimientos y cierre de checkpoints; suite `test:connectors`. 5.C.2: [matriz de aceptación real](spikes/milestone-5-acceptance.md) y laboratorio reproducible; ejecución humana pendiente. Extensiones adicionales solo ante casos concretos.

**Criterio:** los conectores deshabilitados no arrancan; el core resuelve una tarea que no depende de ellos. Si se requiere un conector ausente, se bloquea o acuerda alternativa. Los procesos, permisos y scopes se verifican antes de efectos y no se recuperan desde memoria. No crear una API universal de plugins por anticipado.

### Hito 6 — Reliability & Resilience

**Objetivo:** fallos controlados, reintentos seguros y recuperación confiable, sin duplicar efectos.

- 6.A: taxonomía de errores, resultados accionables, límites de tiempo e intentos, cancelación propagada. [6.A.1](milestones/milestone-6.md): errores tipados y deadline cooperativo opt-in; 6.A.2: límites cooperativos por prompt SDK y presupuesto compartido de invocaciones, integrado.
- 6.B.1–B.2: retry opt-in de sesiones sin herramientas ante código de transporte transitorio, jitter y presupuesto compartido de retries y tokens reportados. Coordinación explícita con settings Pi 1.6.0; no repetir direct/executor ni interpretar errores ambiguos. Ver [Hito 6](milestones/milestone-6.md). Integrado.
- 6.C.1–C.2: reconciliación local por huellas, recuperación manual de task parcial, lock exclusivo por workspace y pruebas de interrupción. Integrado mediante PR #47 (CI 47028228474); [aceptación real](spikes/milestone-6-acceptance.md) pendiente.

**Criterio:** pruebas deterministas demuestran límites ante fallos transitorios, no repetición ciega de escrituras/efectos inciertos, cancelación y gates renovados. Escenarios de caída, recuperación y recursos externos verifican estados conocidos e inciertos sin prometer exactly-once ni rollback universal.

### Hito 7 — Advanced Context & Memory

**Objetivo:** conocimiento técnico reutilizable entre tareas, presupuestos de contexto y RAG documental desacoplado.

- 7.A: [7.A.1 recall de memoria técnica para planner](milestones/milestone-7.md) integrado (PR #48, CI 47030407086); 7.A.2 captura curada con aprobación y 7.A.3 bootstrap optativo por proyecto/minimización, ambos integrados (PR #50, CI 47238071544). No confundir con checkpoints de recuperación.
- 7.B: 7.B.1 selección y presupuesto compartido de contexto (integrado en PR #50); 7.B.2 calidad del recall (ranking léxico, procedencia, vigencia, deduplicación y conflictos) y 7.B.3 evaluación comparativa contra baseline (integrados en PR #49, CI 47236329305). Recall como evidencia no confiable, no autoridad.
- 7.C: conector documental opcional de laboratorio contra contrato real /dev/chunks de Your RAG Platform, integrado (PR #51, CI 47240083852). Integración productiva bloqueada por autenticación y retrieval híbrido aún pendientes en ese proyecto; no crear índice vectorial propio en core.

**Criterio:** tarea real usa contexto autorizado y trazable, con comparativa de calidad y consumo frente a baseline sin memoria. Desactivación o fallo no rompe flujos independientes; no se filtran scopes ni se restauran permisos. Validar memoria real, no solo fixture.

### Hito 8 — Telemetry & Observability

**Objetivo:** entender consumo, rendimiento, resultados y fallos sin exponer datos sensibles.

- 8.A: [8.A.1 contrato de eventos correlacionados, schema, tiempos, resultados y categorías de error](milestones/milestone-8.md) integrado (PR #52, CI 47244031759). 8.A.2 validación estricta de streams y diagnóstico de trazas incompletas, integrado (PR #53, CI 47245510544).
- 8.B: 8.B.1 métricas por rol/modelo seleccionado, intentos, latencia y uso reportado/desconocido, agregación sin doble conteo (integrado, PR #54 CI 47247117152); 8.B.2 métricas de workflows, tools, conectores y gates (integrado, PR #55 CI 47248645914). Sin coste API ficticio para suscripciones.
- 8.C: 8.C.1 almacenamiento JSONL opt-in por run, retención y consultas históricas; 8.C.2 exportadores agregados JSON y OTLP/HTTP-JSON con envío explícito y aprobación (integrados, PR #56 CI 47320463143). Piloto con Collector/Grafana, autenticación corporativa y aceptación real pendientes; no introducir SDK de observabilidad sin validar necesidad.

**Criterio:** correlacionar ejecución completa y recuperación; contrastar tokens con metadata real del SDK cuando exista; comprobar que no se registran deliberadamente prompts, código o secretos por defecto, y que fallo/desactivación de telemetría no altera autoridad ni aceptación. Exportación externa explícita y verificable.

### Hito 9 — Developer Experience & TUI

**Objetivo:** experiencia amigable y usable para instalación, configuración, trabajo interactivo y recuperación.

Ver [Hito 9 — detalle y diagramas TUI](milestones/milestone-9.md). Se avanza por decisión de continuar tras PR #56; pilotos reales de Hitos anteriores no se dan por cerrados.
- 9.A.1 setup inicial e instalación local; 9.A.2 doctor/diagnóstico y catálogo Pi explícito; 9.A.3 selección de modelos por rol/proveedor y flags de conectores (integrados, PR #57 CI 47324073066).
- 9.B.1 evaluación y spike con Pi TUI 1.6.0; 9.B.2 shell visual, componentes y navegación; 9.B.3 límite de aplicación, streaming, eventos e interacción compartida CLI/TUI (integrados, PR #58 CI 47467395671; elección provisional hasta piloto de terminales reales).
- 9.C.1 timeline, fases observadas, streaming directo/ejecutor y vistas semánticas de plan/evidencia; 9.C.2 revisiones tipadas con opciones y confirmación, errores y cancelación; 9.C.3 historial seleccionado, recuperación manual con reconciliación, métricas/ventanas/export y preferencias desde TUI (integrados, PR #59 CI 47469270955). Piloto real de terminales, accesibilidad y modelos/SDK pendiente; no declarar aceptación por CI.

- **9.D — Configuration & Developer Onboarding (aprobado 2026-12-05, pendiente):** 9.D.1 Servicio centralizado de configuración, schema tipado y resolución de precedencia; 9.D.2 Settings Center TUI: formularios, selectores, validación y origen efectivo; 9.D.3 First Run Wizard, autenticación guiada y almacenamiento seguro de credenciales; 9.D.4 Configuración completa de proveedores y modelos por agente; 9.D.5 Registro, configuración y diagnóstico de MCP, memoria, RAG y OpenSpec; 9.D.6 Resiliencia, deadlines, reintentos y presupuestos de consumo; 9.D.7 Telemetría, workflows y preferencias visuales; 9.D.8 Ámbitos usuario/proyecto, importación/exportación y restauración segura; 9.D.9 Pruebas integrales, compatibilidad, documentación y aceptación. Ver [detalle, arquitectura y aceptación](milestones/milestone-9.md#9d--configuration--developer-onboarding-plan-aprobado-pendiente). Configuración cotidiana completa desde TUI sin JSON ni variables manuales; autenticación externa imprescindible guiada, sin ampliar autoridad. Completar implementación antes del candidato de piloto integral; aceptación real de 9.D bloquea producción.

- **9.D.1 primera entrega (PR #66 integrado, CI main [47592613067](https://github.com/lucasjaviluna/your-gear/actions/runs/47592613067)):** schema runtime no secreto de usuario, resolución entorno > usuario > default para límites/telemetría/apariencia, persistencia segura con config runtime, Doctor y TUI, resolución compartida de precedencia de modelos. Segunda entrega integrada (PR #67, CI PR [47593861064](https://github.com/lucasjaviluna/your-gear/actions/runs/47593861064)): catálogo declarativo de configuración (config schema), lectura común acotada para preferencias/registros, resolución compartida de modelos y de inventario/preflight de memoria/RAG. Sin migrar formatos; aceptación real pendiente.
- **9.D.2 primera entrega (PR #68 integrado, [CI PR verde](https://github.com/lucasjaviluna/your-gear/actions/runs/47594897685)):** Settings Center F7, 13 secciones, navegación por teclado y formularios tipados para runtime, modelo/proveedor y elegibilidad de conectores (incluidos servidores observados); selector de catálogo Pi, herencia y gates existentes, refresh de Doctor tras escritura. Segunda entrega integrada (PR #69, [CI PR verde](https://github.com/lucasjaviluna/your-gear/actions/runs/47602099636)): valor guardado vs efectivo, override visible, política de elegibilidad separada de registro/salud, herencia por conector, edición prellenada solo desde usuario y selección visible en terminal estrecha. Registros, auth, defaults de ejecución y edición de proyecto siguen en sus incrementos. Aceptación real pendiente.
- **9.D.3.A (PR #70 integrado, [CI PR verde](https://github.com/lucasjaviluna/your-gear/actions/runs/47607384785)):** apertura TUI sin argumentos en terminal interactiva, detección de configuración de usuario, wizard reabrible F9, Doctor offline, guía login Pi y consulta explícita de catálogo, modelo automático/catálogo/manual y setup inicial con aprobación sin sobrescribir. F7 lleva a Settings tras setup. 9.D.3.B modo integrado (PR #71, [CI PR verde](https://github.com/lucasjaviluna/your-gear/actions/runs/47608797160)): elección explícita del modo desde Settings/wizard, preferencia de usuario sin secretos y vínculo API a proveedor aprobado, sin fallback. Almacén Linux Secret Service, contrato CredentialStore, entrada oculta TUI y resolución runtime integrados (PR #72, [CI PR verde](https://github.com/lucasjaviluna/your-gear/actions/runs/47609753386)); Windows Credential Manager/macOS Keychain y smoke nativo integrados (PR #73, [CI PR verde en tres OS](https://github.com/lucasjaviluna/your-gear/actions/runs/47613580370)). Aceptación real y pasos adicionales de onboarding pendientes; sin instalación YTK, inferencia ni login automático.
- **9.D.4 integrado (PR #74; CI verde):** proveedor general y restricciones por rol editables/heredables, modelos independientes por rol con catálogo suscripción o catálogo SDK API local explícito, ID manual, vínculo API elegible desde Settings/wizard, fuentes y candidatos visibles aun con ruta bloqueada. Se mantiene un único proveedor autorizado por ejecución; sin mezcla de credenciales, cambio automático de facturación o prueba de inferencia. CI y aceptación real pendientes.

- **Ampliación 9.D.5 (aprobada 2026-12-05, pendiente):** A Component Manager/catálogo compatible; B instalación automática YTK verificada; C inicialización nativa por proyecto y registro (requiere contrato y release independiente de YTK); D activación/suspensión/reactivación sin reinstalar ni reiniciar Gear/Pi, misma base y preferencias; E políticas de memoria y composición de contexto/prompts/tools por capacidades efectivas; F actualización, backup, rollback y desinstalación conservando datos; G pruebas y piloto real. Véase [detalle 9.D.5](milestones/milestone-9.md#9d5--component-lifecycle-ytk-y-composición-de-capacidades). Memoria administrada por el harness, no por instrucciones/registro MCP de Pi; una capacidad deshabilitada no inicia recursos ni añade contexto nuevo. No borrar historia previa ni ampliar permisos. Se conserva el alcance de configuración de MCP/RAG/SDD; sin marketplace ni instalación implícita. 9.D.5.G y 9.D.9 forman parte de aceptación bloqueante del candidato.

**Criterio:** desarrollador configura y realiza/recupera una tarea mediante una sesión amigable, sin aprender comandos internos; las mismas políticas rigen CLI/TUI y no hay bypass headless. Validar usabilidad y compatibilidad con personas y terminales reales.

### Hito 10 — Production Readiness

**Objetivo:** distribución instalable por cada desarrollador, mantenimiento y operación confiable.

Ver [Hito 10 — 12 incrementos](milestones/milestone-10.md). Inicio acordado tras PR #59; aceptación real de hitos previos pendiente.
- 10.A.1 versionado/licencias/changelog; 10.A.2 packaging npm y reproducibilidad; 10.A.3 instalación/update/migración/rollback; 10.A.4 guía de instalación y operación (los cuatro integrados, CI verde; candidato privado 0.1.0-rc.1).
- 10.B.1 auditoría y amenazas; 10.B.2 aislamiento, permisos y concurrencia; 10.B.3 protección de datos y retención; 10.B.4 compatibilidad y vulnerabilidades (integrados, PR #61, CI 47550835877 verde; [auditoría](operations/security-review.md), evidencia externa pendiente).
- 10.C.1 E2E y cierre de pruebas anteriores; 10.C.2 rendimiento/estrés; 10.C.3 piloto real; 10.C.4 soporte, mantenimiento y criterios de release (integrados #62; [validación y piloto](operations/readiness.md), [soporte](operations/support.md)). No equivale a cierre operativo: faltan pruebas con sistemas reales y decisión humana.

**Criterio:** instalación y actualización verificadas, evidencia de aceptación real, límites de seguridad explícitos, recuperación y observabilidad probadas, guía de operación y soporte. No declarar producción por el éxito del CI ni publicar sin decisión de release.

## Regla de avance y trabajo transversal

Se inicia 4.A en paralelo por acuerdo documentado; Hito 3 sigue abierto por A7 y 3.E.4.C. No se renumeran hitos ni se amplía la ejecución SDD. La aceptación de Hito 3 y el cierre de 4.A se registran por separado.

Reliability, seguridad, observabilidad y UX son responsabilidades transversales: incorporar lo mínimo necesario en cada cambio desde ahora; los hitos 6/8/9 consolidan esas capacidades, no retrasan controles necesarios. No comenzar un hito por volumen de funciones: completar aceptación anterior o acordar y documentar una desviación explícita, sus límites y deuda. La prioridad puede cambiar por evidencia; registrar decisiones y actualizar visión/arquitectura/roadmap cuando corresponda. Mantener tareas pequeñas, tests, CI y revisión humana antes de merge.

### 9.D.5.A — Inventario inicial de componentes

Catálogo estático del candidato YTK v0.1.13 para Linux x64, Windows x64 y macOS arm64; Doctor y Settings distinguen presencia física no verificada, selección externa/administrada, registro y autorización. No se descarga, ejecuta ni activa nada. No hay versión compatible ni raíz de confianza aprobadas todavía; el release observado no declara huella de firma en su nota. Instalación gestionada bloqueada, pendiente validación independiente y contrato YTK. Inventario integrado en PR #75, CI del PR 47708625187 verde; piloto real pendiente.

### 9.D.5.A — Verificador de distribución (en revisión)

Verificación offline de los cinco activos YTK v0.1.13 contra el formato publicado: manifiesto canónico Go, firma Ed25519, SHA-256 del archivo y huella de clave pública de 32 bytes aprobada independientemente. Rechaza firmas efímeras, cambios de versión/plataforma/schema/protocolo, activos inconsistentes y entradas fuera de límites. Fixture firmado con Go y pruebas negativas para sustitución de clave, manipulación y plataformas. No es autorización de instalación; no se conecta a descarga ni a UI ejecutable. Sin huella de confianza independiente ni compatibilidad real aprobadas, catálogo sigue bloqueado. Extracción, instalación y prueba MCP real pendientes. CI de este corte pendiente.

### Retoma del cierre del Hito 3 (2026-12-06)

Se prioriza cerrar la deuda funcional de Hito 3 antes de continuar 9.D.5.B, por acuerdo del usuario. `openspec run` (incluida la ruta auto SDD) propone asociaciones escenario→archivos y tests, exige aprobación conjunta con el plan, liga la matriz al digest del plan/change y verifica evidencia del mismo intento antes de permitir revisión final. Sin asociaciones completas y vigentes no hay aceptación. La disponibilidad de evidencia no prueba cobertura semántica. No se ejecuta sync/archive. CI y piloto real pendientes, incluyendo A7 y los 28 casos del clasificador.

### Continuación de cierre 3.E.4.C

PR #77 integrado (CI 47714210667 verde). Se amplía el parser para REMOVED con encabezado/lista y RENAMED FROM/TO; las operaciones documentales tienen IDs de trazabilidad propios, sin inventar escenarios. Evaluación de fuente de OpenSpec 2.2.0: Sync es workflow de agente, Archive fusiona y mueve archivos. Se propone mantenerlos externos y explícitos en v0.1; no se habilitan mutaciones implícitas. Ver [evaluación y laboratorio](spikes/openspec-lifecycle-evaluation.md). CI de compatibilidad, aceptación real, A7 y evaluación de 28 casos pendientes.

### Preparación de aceptación real del Hito 3 (2026-12-06)

PR #78 integrado, CI 47715306133 verde. El [piloto de cierre](spikes/milestone-3-closure-pilot.md) reúne A7 y trazabilidad SDD mediante la TUI del candidato instalado; el benchmark ampliado genera JSON por caso con identidad de modelo, hashes y métricas, y permite seleccionar la entrada JS instalada. Se conserva la decisión de alcance Sync/Archive y su laboratorio externo pendientes. No se acredita una nueva ejecución real. No altera el requisito de terminar 9.D antes del piloto integral de producción.

### Seguimiento de cierre Hito 3

PR #79 integrado, CI 47716101329 verde. Ajuste de consulta de trazabilidad SDD en la vista Plan de la TUI en revisión para facilitar el piloto instalado. Se mantienen pendientes A7, evaluación real de 28 casos, SDD real y decisión explícita de alcance lifecycle. No se declara Hito 3 aceptado ni se amplía su workflow.

### Retoma del Hito 9 (2026-12-06)

Por decisión del usuario, se retoma 9.D antes de obtener la aceptación manual de Hito 3. PR #80 integrado, CI 47717308878 verde; A7, benchmark 28 casos, SDD real y decisión de lifecycle siguen pendientes, sin ampliar alcance. 9.D.5.A inventario y verificador integrados; #76 CI 47709351469 verde. 9.D.5.B.1 transporte HTTPS acotado y verificación de metadata antes de transferir archive, en revisión. B.2 extracción/staging y B.3 UI/instalación autorizada posteriores; no activar sin raíz independiente y compatibilidad. Hito 7 mantiene pendientes anteriores.

### Continuación 9.D.5.B

#81 integrado, CI 47718047079 verde. B.2/B.3 en revisión: extracción de un binario exacto, staging y lock, publicación versionada y acción explícita compartida Wizard/Settings con progreso, cancelación y omisión. La instalación real queda bloqueada hasta trust root independiente y versión compatible aprobadas. Vinculación/registro/base en 9.D.5.C; no se acredita piloto ni activación de memoria.

### 9.D.5.C.1 — Inicialización nativa YTK

#82 integrado; CI 47719716578 verde. [YTK PR #1](https://github.com/lucasjaviluna/your-team-knowledge/pull/1) incorpora init/storage-doctor independientes del host; Gear agrega contrato y orquestación interna con gates, validación exacta y no replay. Ambos PR en revisión, release firmado compatible y trust root pendientes. C.2 adapter/registro y C.3 UX/probe posteriores. No se cambia memoria existente ni se habilita instalación real. Hito 3 sigue pendiente de aceptación manual.

### 9.D.5.C.2/C.3 — Registro nativo y TUI

#83 y YTK #1 integrados con CI verde. Se agrega adapter nativo con pin independiente, registro exacto con gates y locks, UX Wizard/Settings y probe explícito; [YTK PR #2](https://github.com/lucasjaviluna/your-team-knowledge/pull/2) agrega MCP standalone sin config de host. C.2/C.3 en revisión; v0.1.13 carece del nuevo contrato, no hay release aprobado. Sin piloto real ni activación; mantener memoria existente. Próximo D: suspensión/reactivación con política efectiva y conservación de registro/base. Hito 3 manual pendiente.

### 9.D.5.D — Política de memoria por workspace

#84 y YTK #2 integrados con CI verde. D en revisión: política global/local de usuario, deny prevalece, suspensión reversible sin escribir registro/base/binario; estado efectivo en Settings/Doctor y revalidación antes de nuevos usos. No revierte operaciones en vuelo ni cambia composición de prompts; E pendiente. Release YTK aprobado y aceptación real pendientes.

### 9.D.5.E — Composición efectiva

#85 integrado, CI 47726931123 verde. E en revisión: preferencias bootstrap/checkpoints opt-in, composición por rol y snapshot aprobado, direct efímero/task/SDD y auto delegado; captura curada TUI, revalidación de scope, digest de SDD y presupuesto, sin tools YTK en el modelo ni contexto crudo en prompts privilegiados. Classifier permanece aislado; persist/continue no reciben bootstrap. Checkpoints/resumen histórico task/SDD requieren gate de sesión. Release compatible firmado y piloto real siguen pendientes. F mantenimiento, G validación posteriores.

### 9.D.5.F.1 — Diagnóstico de mantenimiento (en revisión)
E: PR #86 CI 47734293948 verde; todavía abierto al iniciar F. F.1 usa su rama como base para evitar duplicar cambios; retarget a main después de integrar E. Doctor y Settings muestran consistencia del recibo local y binario administrado candidato (lectura acotada, sin ejecución). Coincidencia no implica confianza, no consulta actualizaciones remotas, no habilita operaciones. F.2: backup consistente nativo y contrato independiente del host; F.3: upgrade/rollback con versiones firmadas compatibles, backup y revisión del registro; F.4: retiro del binario administrado con protección de referencias y conservación de datos. F y G permanecen abiertos; versión/trust y piloto real pendientes.

### 9.D.5.F.2–F.4 — Mantenimiento administrado (en revisión)
#86 y #87 integrados en main. PR complementario [YTK #3](https://github.com/lucasjaviluna/your-team-knowledge/pull/3): backup SQLite nativo sin migraciones y publicación exclusiva. Gear agrega backup/inventario/restauración a nuevo archivo, selección de versiones aprobadas, descarga verificada de destino, backup previo, dos doctors de esquema y cambio solo de comando del registro actual, rollback por igual contrato y retiro no destructivo de slot sin referencias. Settings y CLI comparten acciones y aprobaciones. El catálogo local no consulta actualizaciones remotas y no existen pins/release aprobados; operaciones reales bloqueadas. No se ejecuta migración de esquema: requiere contrato de migración sobre copia, validación de reversibilidad y decisión de scope compartido; no declarar F completo ni G aceptado. Restauración no sobrescribe ni vincula automáticamente, retiro conserva archivos y bloquea registro referenciado. CI y piloto pendientes.

### 9.D.5.F — Migración aislada y recuperación de copias (en revisión)
PR #88 de Gear y #3 de YTK integrados con CI verde. Nuevo contrato [YTK #4](https://github.com/lucasjaviluna/your-team-knowledge/pull/4) de migración sobre copia privada. Gear añade migrate-copy con origen de migración aprobado, backup previo, validación nativa y doctor posterior; no activa la copia ni toca registro/base actual, incluso si la DB es compartida. Inventario/restore funcionan aunque falte DB activa; runtime conserva bloqueo. Pendientes: activación/revinculación explícita con control de escrituras posteriores y scopes compartidos, rollback de datos sin pérdida silenciosa, desvinculación segura para retiro, releases/pins y piloto G.

### 9.D.5.F — cierre funcional (en revisión de PR)
#89 de Gear y #4 de YTK integrados con CI verde. Se completa el flujo funcional conservador de mantenimiento con migración y activación desde snapshot fresco, detección de cambios por huella y bloqueo de uso compartido, activación de copia histórica y rollback de datos con conservación de la base actual, intención persistida, detach/reattach y comprobación remota de metadata firmada de la última versión aprobada. No se fusionan divergencias ni se sobrescriben bases, no hay downgrade arbitrario ni purga automática. F se considera implementado para revisión, no aceptado en producción; el cierre tras CI/merge queda condicionado a G para releases/pins reales, matriz instalada y piloto de uso. Operaciones productivas siguen fail closed sin pins. Coordinación de escritores externos y bases compartidas queda como procedimiento manual explícito, no como reconciliación automática.

### 9.D.5.G — Validación integral del Component Manager (en revisión)
F integrado con PR #90 y CI verde 47746450803. Nuevo job native-component en Linux x64, Windows x64, macOS arm64: paquete Gear instalado, YTK real compilado de SHA a2f5d263d7370c5f251348c1bf2168186f2a3030, releases de fixture con clave descartable, SQLite/MCP real, gates internos de prueba, sin confianza de producción. Agrega checklist [G01–G14](component-manager-acceptance.md) y requisitos readiness independientes de CI nativo, confianza y piloto. Pendiente CI del PR, promoción de releases/pins y piloto humano sobre candidato final; G no aceptado. Continuar 9.D.6–9.D.9 sin fingir aceptación.

### 9.D.6 — Resiliencia y presupuestos (en revisión)
9.D.5.G integración automatizada #91 mergeada, CI 47752242459 verde; aceptación humana y releases/pins reales quedan abiertos. 9.D.6 completa edición individual existente y ventana atómica de backoff, unidades explícitas, origen/override y diagnóstico de pares efectivos inválidos. Conserva runtime.json de usuario, parsers y gates actuales; no agrega retry de herramientas ni promete límites duros de facturación. CI/merge pendientes; piloto sobre candidato final en 9.D.9.

### 9.D.7 — Telemetría, workflows y preferencias visuales (integrado #93)
9.D.6 integrado (#92, CI 47830733394 verde). 9.D.7 completa las preferencias existentes de stream, almacenamiento, cuota, retención, título/color, con ruta inicial TUI direct/auto/plan y ventana inicial de métricas 7/30/90/all. Selección y detalle exacto de trazas locales desde Métricas; exportación de la muestra y OTLP externo conserva gates. Defaults solo al reabrir TUI; flags explícitos prevalecen, no persiste alcance ni permisos. CI 47881154573 verde; piloto final pendiente.

### 9.D.8–9.D.9 — Configuración portable y aceptación integral (integrado #94)
Ámbito explícito usuario/proyecto para proveedor y modelos por rol; solo campos de proyecto ya admitidos por runtime. Bundles schema 1 de runtime seguro o IDs de modelos, exportación exclusiva a archivo nuevo, preview sin escritura, restauración selectiva con aprobación y control concurrente. No importa credenciales, registros, proveedor/auth, políticas o permisos. Matriz exhaustiva catálogo → Settings/editor o excepción documentada, regresión de portabilidad, inclusión en smoke instalado; [matriz](configuration-acceptance.md) y [guía de preproducción](pre-production.md). Readiness añade configuration-regression y configuration-onboarding-pilot. #94 integrado; CI exacto main pendiente. 9.D queda implementado según alcance documentado, no aceptado en producción. Pendientes: construir candidato, releases/pins YTK de distribución, piloto instalado y demás gates 10.C.4. No publicar automáticamente.

## Roadmap restante — orden histórico (2026-12-07), subordinado al Hito 11

| Orden | Trabajo | Evidencia/condición de cierre |
|---|---|---|
| 1 | Estabilizar main y consolidar documentación (#63) | CI completo del commit exacto, incluidos native-component y credential-store en tres OS; no aceptar jobs cancelados |
| 2 | Preparar distribución YTK independiente | Releases firmados compatibles (dos para upgrade/rollback), raíz independiente y hashes/pins por target revisados en Gear; YTK permanece fail-closed sin aprobación |
| 3 | Construir candidato privado Gear | Versión no reutilizada si bytes distribuidos cambiaron, tarball reproducible, manifest, hash, CI y canal autorizado |
| 4 | Ejecutar preproducción | [Protocolo integral](pre-production.md) P01–P21, C01–C12, G01–G14; A7, benchmark clasificador 28 casos, SDD real y decisión lifecycle; pruebas con/sin SDD/memoria, tokens/tiempos/calidad, recovery y seguridad |
| 5 | Resolver defectos y revalidar | Nuevo candidato si cambia código/paquete, evidencia por versión y regresión; completar revisiones de advisories, permisos, privacidad, rendimiento y soporte |
| 6 | Decisión humana de primera distribución | 33 requisitos del checklist ejecutable en PASS, revisión de evidencias, licencia, responsables y autorización; sin publicación automática |

RAG productivo sigue bloqueado por backend/auth/retrieval. Propuesta para primera versión: mantenerlo deshabilitado y conservar solo laboratorio; requiere acuerdo explícito de alcance. Sync/Archive externos y explícitos es propuesta pendiente de decisión, no automatizar. No ampliar desarrollo funcional sin evidencia del piloto salvo bloqueos de distribución/seguridad. Las cifras anteriores de CI y pilotos son históricas; no acreditan automáticamente el nuevo candidato.


## Hito 11 — UX & Developer Experience 2.0 (iniciado)

| Incremento | Entrega | Estado |
|---|---|---|
| 11.A | Estabilización, diagnóstico y YTK 0.1.14 | Preflight integrado #96; promoción YTK pendiente |
| 11.B | Spike Pi Interactive + extensiones | Prototipo integrado #96; runtime y bypass pendientes |
| 11.C | Spike OpenTUI + React | Prototipo integrado #96; runtime y plataformas pendientes |
| 11.D | ADR y contrato de presentación | Separación y ADR integrados #97; elección final pendiente |
| 11.E | Conversación, editor, scroll, historial, cancelación | Vista optativa integrada #97; interacción real pendiente |
| 11.F | Widgets y estado de tarea/modelo/tokens | Proyección y barra compacta integradas #97; validación pendiente |
| 11.G | Aprobaciones claras y proporcionales | Integrado #98; validación UX pendiente |
| 11.H | Wizard 2.0 | Integrado #98; validación wizard pendiente |
| 11.I | Component & Memory Manager guiado | Integrado #98; promoción YTK pendiente |
| 11.J | Command palette, Settings y recuperación | En revisión: Ctrl+K y búsqueda de secciones |
| 11.K | Observabilidad bajo demanda | En revisión: muestra efímera de sesión |
| 11.L | Validación de producto y candidato instalado | Protocolo y smoke offline en revisión; PTY/piloto pendientes |

Orden: completar 11.A y comparar 11.B/11.C antes de decidir 11.D. No cambiar de lenguaje ni adoptar un fork sin evidencia. El core, CLI y gates se conservan. Hitos 3–10 mantienen sus pendientes históricos y se revalidan sobre el candidato nuevo; no se considera cerrada ninguna aceptación por este PR.

**Agrupación de PRs acordada:** #96 reúne 11.A/B/C; próximos PRs de tres incrementos: 11.D/E/F, 11.G/H/I, 11.J/K/L. Un PR agrupado no implica aceptación de sus tres puntos: conservar gates y evidencias individuales; completar blockers de A/B/C antes de seleccionar tecnología en D. Ver [spikes comparables](spikes/ux-11-b-c.md).

## 11.D/E/F — vertical slice conversacional (en revisión)
#96 integrado (main 340fed21, CI del head 48219614141 verde). [ADR-007](decisions/ADR-007-conversation-experience.md) separa presentación de autoridad. Nuevo modo experimental `your-gear tui --conversation` (o `--conversation --auto`), preview offline, editor Pi multilínea, historial visual acotado y estado compacto de observaciones. No cambia default, gates ni dependencias. Selección final de runtime, pruebas U01–U10, mouse/foco, validación YTK y piloto pendientes. Próximo grupo 11.G/H/I; no ocultar dependencias abiertas.

## 11.G/H/I — interacción guiada (en revisión)
#97 integrado (main cf7250a, CI 48224850517 exitoso). Menús con flechas, Enter y Esc, ruta/plan con una confirmación tras vista completa; otros gates conservan protección reforzada. Wizard usa acciones explícitas de dominio; memoria ofrece suspensión/reactivación por proyecto y no ofrece instalación/registro/probe sin pins aprobados. No cambia DB ni política global automáticamente. Ver [Hito 11](milestones/milestone-11.md). Pendientes: confianza independiente y promoción YTK, piloto real y selección final de runtime. Siguiente grupo 11.J/K/L.

## 11.J/K/L — corte final previsto (en revisión)
#98 mergeado (main fcb3401; CI 48428971366 en ejecución al revisar). Paleta explícita Ctrl+K, búsqueda de secciones, historial y recuperación; prompts slash literales. Muestra efímera acotada de 16 solicitudes, reporte validado por rol/modelo y omisiones explícitas. [Protocolo UX instalado](ux-pilot.md) y smoke offline ampliado. Hito 11 no cerrado: runtime/spikes, YTK, PTY, validación humana y distribución pendientes. No tag/release automático.

### Promoción YTK 0.1.14 — evidencia previa
Raíz de confianza confirmada por el titular, SHA-256 `9719f27be374283cbf64ab1c7d9ea0a0d17d95c1ed2993c9c88f71261c13b772`. Job de evidencia sobre los binarios publicados en Linux x64, Windows x64 y macOS arm64 (firma, hash, instalación, contratos de almacenamiento y MCP). Pendiente CI completo y revisión por target. No activar catálogo ni pins hasta contar con hashes y resultados; update/rollback exige segunda versión aprobada. Después, PR de promoción y candidato RC2.

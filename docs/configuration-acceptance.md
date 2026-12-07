# 9.D.8–9.D.9 — Configuración y aceptación

**Estado al 2026-12-07:** #94 (9.D.8–9.D.9) mergeado en main `20a4b49c0b22697a63547f6175521a712f56526d`. Desarrollo 9.D integrado para el alcance acordado; CI del PR [47886827861](https://github.com/lucasjaviluna/your-gear/actions/runs/47886827861) con nueve jobs exitosos y round-trip de credenciales macOS cancelado. CI main [47893274151](https://github.com/lucasjaviluna/your-gear/actions/runs/47893274151) en cola al revisar. No se acredita CI verde del commit, release instalado, promoción de YTK ni piloto humano. Ver [preproducción](pre-production.md) y [Component Manager](component-manager-acceptance.md).

## Matriz de configuración

El catálogo versionado de código (`config schema`) es la fuente de verdad exhaustiva de IDs, variables, defaults, tipos, rangos, ámbito, origen y editor. `test/configuration-acceptance.test.ts` verifica que cada entrada tiene superficie de Settings, editor cuando corresponde y ámbito permitido. No duplicar el schema de rangos en otro parser.

| Familia / variables o IDs | Superficie y alcance | Fuente efectiva | Evidencia |
|---|---|---|---|
| YOUR_GEAR_PROVIDER, YOUR_GEAR_MODEL y YOUR_GEAR_{CLASSIFIER,PLANNER,EXECUTOR,VERIFIER}_MODEL; provider por rol | Modelos: usuario y proyecto actual, F8 herencia | Entorno > rol proyecto > rol usuario > proyecto > usuario > default para modelo; proveedor general entorno > proyecto > usuario > default; restricción de rol proyecto > usuario | configuration-catalog, model-configuration, settings-effective, configuration-portability |
| YOUR_GEAR_AUTH_MODE, auth.provider, YOUR_GEAR_API_KEY | Autenticación, vínculo explícito, credential store del OS; Pi externo | Entorno explícito > usuario/almacén > default, binding obligatorio si configurado | authentication y credential-store, smoke OS; piloto real |
| YOUR_GEAR_TIMEOUT_MS, YOUR_GEAR_OPERATION_TIMEOUT_MS, YOUR_GEAR_MAX_MODEL_ATTEMPTS, YOUR_GEAR_MAX_RETRIES, YOUR_GEAR_RETRY_BASE_MS/CAP_MS, YOUR_GEAR_MAX_REPORTED_TOKENS | Resiliencia/Tokens, usuario; ventana de retry atómica | Entorno > usuario > default, parser compartido | runtime-settings, operation-budget, retry-consumption |
| YOUR_GEAR_TELEMETRY, YOUR_GEAR_TELEMETRY_STORAGE, YOUR_GEAR_TELEMETRY_MAX_RUNS, YOUR_GEAR_TELEMETRY_RETENTION_DAYS, YOUR_GEAR_TUI_METRICS_WINDOW | Telemetría, usuario; Métricas consultas/exportación | Entorno > usuario > default; envío siempre explícito | telemetry, tui-interactive, runtime-settings |
| YOUR_GEAR_TUI_DEFAULT_ROUTE, YOUR_GEAR_TUI_TITLE, YOUR_GEAR_TUI_COLOR, NO_COLOR | Workflows/Apariencia, usuario, próxima apertura; NO_COLOR externo | Entorno > usuario > default; flags de inicio prevalecen | runtime-settings, tui-interactive |
| connector.memory, mcp, sdd, rag, memoryWorkspace, memoryBootstrap, memoryCheckpoints, mcpServers | Agent Memory/MCP/RAG/SDD; elegibilidad usuario, deny global prevalece, no permisos | Política de usuario + selección explícita | connector-registry, memory-suspension, settings-center |
| component.ytk, registration, maintenance, capture, registry.memory | Agent Memory; instalación/registro/mantenimiento guiados y captura consentida; estado registro separado de salud | Catálogo/pins aprobados, registro usuario por workspace, política y gate | matriz nativa de G y casos G01–G14 |
| registry.mcp, registry.rag | Inventario y estado informativo; excepción: registro ejecutable y backend de laboratorio requieren configuración externa revisada; no importación como autoridad | Archivo de registro usuario | connector tests + piloto |
| execution.route/session/context/tools/memory/rag/sdd/evidence/tui | Ayuda informativa; selección explícita por invocación/flujo, no permiso persistente. Task/SDD requieren alcance y pruebas explícitos | Flags y gates | tui-interactive, task/SDD, auto-routing |
| execution.telemetry | Métricas; exportación agregada y destino OTLP explícito, inspect externo/prune manual CLI avanzada | Selección local; gate para red | telemetry commands, export, TUI |
| external.term, external.piTuiLog, auth.pi | Diagnóstico/instrucción externa, no editor de entorno ni tokens | Sistema/entorno/login Pi | doctor, TUI, piloto |
| preferences.portable | General: exportar, previsualizar, importar selectivamente | Solo guardados del ámbito elegido, no copia overrides | configuration-portability, configuration-acceptance |

Los controles internos de seguridad no son opciones desactivables. Registros MCP/RAG y selección avanzada de alcance de tarea/SDD siguen excepciones documentadas, no formularios que concedan autoridad. No prometer edición de ACL Windows ni configurar otros hosts.

## Portabilidad schema 1

Exporta un archivo nuevo bajo el directorio de usuario `preference-bundles`, no reemplaza. Seleccionar runtime (solo usuario) o models (usuario o proyecto actual) y campos explícitos. Los valores null representan herencia, no un valor efectivo. No se exporta título arbitrario, activaciones de telemetría, provider/auth, conectores, credenciales, paths, identidades de workspace, datos de memoria, sesiones ni decisiones de confianza. IDs técnicos de modelos requieren revisar privacidad antes de compartir. Runtime permite límites, cuota/retención y defaults enumerados/colores. Los modelos permiten únicamente IDs por rol. El bundle no es una prueba de identidad o confianza.

Previsualizar o importar indicando ruta absoluta canónica de archivo local regular, tamaño <= 32 KiB y sin enlaces; seleccionar destino y subconjunto. Preview no escribe. Import revisa antes/después y requiere gate interactivo; se valida el resultado completo, incluidos pares de backoff. Solo cambia un archivo por operación, preserva lo demás. Restaurar seleccionando un bundle anterior o F8 para heredar. No se sobrescriben configuraciones ilegibles ni se repara automáticamente. Cambio concurrente de bundle o destino bloquea. Proyecto usa exclusivamente .your-gear/config.json del cwd canónico con controles de escritura de usuario, no edita runtime o autenticación. Los modelos/proveedor por proyecto se muestran en opciones separadas con guardado y origen; proveedor no permite elegir otra cuenta autorizada. Verificar diff de repositorio antes de commit; no publicar bundles con IDs privados.

## Criterio de cierre

`configuration-regression`: CI de candidato exacto incluyendo test/configuration-acceptance.test.ts, test/configuration-portability.test.ts, suites existentes y smoke del paquete. `configuration-onboarding-pilot`: evidencia humana de C01–C12 (guía de preproducción) en Windows, Linux, macOS y terminal VS Code. No sustituir uno por otro ni por fixtures. La revisión humana y confianza de YTK siguen exigidas separadamente. Estado: implementación integrada #94; CI main, candidato y piloto pendientes.

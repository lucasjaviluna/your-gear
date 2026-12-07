# Hito 9 — Developer Experience & TUI

**Estado al 2026-12-07:** #94 (9.D.8–9.D.9) mergeado en main `20a4b49c0b22697a63547f6175521a712f56526d`. Desarrollo 9.D integrado para el alcance acordado; CI del PR [47886827861](https://github.com/lucasjaviluna/your-gear/actions/runs/47886827861) con nueve jobs exitosos y round-trip de credenciales macOS cancelado. CI main [47893274151](https://github.com/lucasjaviluna/your-gear/actions/runs/47893274151) en cola al revisar. No se acredita CI verde del commit, release instalado, promoción de YTK ni piloto humano.

Las notas por incremento son evidencia histórica, no estados actuales de revisión. Ver [preproducción](../pre-production.md) y [roadmap](../roadmap.md) para la secuencia de cierre.

## Objetivo y límites

Un desarrollador instala Your Gear en su equipo, prepara su entorno, elige preferencias y realiza o recupera tareas mediante una interfaz de terminal clara. La CLI sigue disponible. La TUI es una **proyección e interacción del mismo harness**, no una segunda implementación de clasificación, políticas, approvals, ejecución, verificación, recuperación o conectores.

Se avanza en Hito 9 tras integración del Hito 8 (PR #56, CI 47320463143), por decisión de continuar el roadmap. La aceptación con modelos/SDK reales, Collector/Grafana y pilotos anteriores sigue pendiente; este avance no certifica producción.

## Descomposición de incrementos

| Corte | Entrega | Estado |
|---|---|---|
| 9.A.1 | Setup inicial, instalación local documentada y configuración guiada | Integrado (PR #57) |
| 9.A.2 | Doctor, diagnóstico accionable offline y chequeo explícito de catálogo Pi | Integrado (PR #57) |
| 9.A.3 | Preferencias de modelos por rol, proveedor y elegibilidad de conectores | Integrado (PR #57) |
| 9.B.1 | Evaluar librerías TUI y spike real con terminales objetivo; decisión registrada | Integrado (PR #58) |
| 9.B.2 | Shell visual, componentes, navegación, layout adaptable y personalización | Integrado (PR #58) |
| 9.B.3 | Límite de aplicación reutilizable, estado y eventos de interacción/streaming; CLI preservada | Integrado (PR #58) |
| 9.C.1 | Progreso, agentes, planes, herramientas y evidencia en tiempo real | Integrado (PR #59) |
| 9.C.2 | Revisiones, approvals, rutas alternativas, errores y cancelación | Integrado (PR #59) |
| 9.C.3 | Historial, recuperación, métricas, accesibilidad y compatibilidad de terminales | Integrado (PR #59) |
| 9.D.1 | Servicio centralizado de configuración, schema tipado y resolución de precedencia | Integrado (PR #66/#67); aceptación real pendiente |
| 9.D.2 | Settings Center TUI: formularios, selectores, validación y origen efectivo | PR #68/#69 integrados; aceptación real pendiente |
| 9.D.3 | First Run Wizard, autenticación guiada y almacenamiento seguro de credenciales | PR #70–#73 integrados; CI nativo verde en tres OS; aceptación real pendiente |
| 9.D.4 | Configuración completa de proveedores y modelos por agente | PR #74 integrado; CI verde |
| 9.D.5 | Registro, configuración y diagnóstico de MCP, memoria, RAG y OpenSpec | Aprobado; pendiente |
| 9.D.6 | Resiliencia, deadlines, reintentos y presupuestos de consumo | Aprobado; pendiente |
| 9.D.7 | Telemetría, workflows y preferencias visuales | Integrado #93; CI verde; piloto pendiente |
| 9.D.8 | Ámbitos usuario/proyecto, importación/exportación y restauración segura | Implementación en revisión |
| 9.D.9 | Pruebas integrales, compatibilidad, documentación y aceptación | Automatización/documentación en revisión; piloto pendiente |

## 9.A — Developer Experience (implementación)

### 9.A.1 Setup

- Node.js >=22.19.0, instalación local reproducible desde checkout: npm ci, npm run build, npm pack, npm install -g ./your-gear-0.0.0.tgz; consultar el nombre real de tarball si cambia versión. No publicar ni instalar globalmente de forma implícita. Windows PowerShell y bash deben poder invocar el binario.
- your-gear setup --preview muestra propuesta sin tocar filesystem, iniciar Pi ni pedir aprobación. your-gear setup detecta preferencias existentes y no las reemplaza; en primer uso exige TTY, permite seleccionar modelo predeterminado o Enter (automático), muestra antes/después exactos y pide confirmación. El proveedor por defecto es openai (o el proveedor explícito del entorno con modo API explícito). No modifica variables de entorno ni crea registros de conectores.
- El usuario se autentica en Pi con /login → OpenAI → Sign in with ChatGPT; no leer/exportar/copiar tokens ni implementar OAuth paralelo. La selección por suscripción sigue limitada al proveedor openai y al catálogo compatible; api-key exige YOUR_GEAR_AUTH_MODE=api-key y YOUR_GEAR_API_KEY desde el entorno. Nunca inferir facturación por presencia de una key. Setup no instala Pi ni verifica suscripción automáticamente. El primer prompt de prueba es acción elegida por usuario, no llamada implícita.

### 9.A.2 Doctor

- your-gear doctor produce diagnóstico humano por categoría; --json devuelve schema 1 para CLI/TUI. Comprueba Node/TTY, archivos de configuración, precedencias, modos de autenticación y presencia de key solo en modo API, límites/reintentos/deadline, activación de telemetría/storage, lock del workspace, inventario estático de conectores. Un error no oculta otros diagnósticos.
- Offline por defecto; no carga ModelRuntime, inicia modelos, ejecuta comandos externos o conecta a MCP/YTK/RAG/SDD. --models carga explícitamente ModelRuntime de Pi y consulta el catálogo de suscripción (puede utilizar mecanismos internos de Pi para sesión/catálogo, no hace inferencia); compara los roles válidos con el filtro de catálogo compartido. No usa API de pago para diagnosticar; modo api-key devuelve not-checked para catálogo. Disponibilidad observada no garantiza generación posterior. No auto-repair de config, credenciales o locks. No genera telemetría ni toma workspace lock.
- Estados ok/warning/error/not-checked y acciones recomendadas. Exit 1 si algún error (incluido workspace ocupado), 0 sin errores aun si hay avisos/no verificados. El diagnóstico local de archivos de preferencias es conservador: UTF-8, 32 KiB, regulares, sin hardlinks/symlink final, directorio de usuario propio y no escribible por grupo/otros en POSIX. La inspección de conectores reutiliza inventario actual; no es prueba de salud, aislamiento o permisos. Los nombres técnicos de modelos/servidores pueden ser metadata sensible; no incluir secretos en esos nombres ni compartir resultados indiscriminadamente.

### 9.A.3 Preferencias

- your-gear config show presenta roles efectivos y origen: environment-role > environment > project-role > user-role > project > user > default. Para proveedor: environment > project > user > default. Usa parser y merge compartidos con runtime, no redefine reglas. Un modelo automático no es un modelo ya seleccionado. Fallos de resolución se muestran por rol sin datos crudos. No mostrar API key, auth store, rutas de registro ni comandos/argumentos MCP.
- your-gear config model ROLE MODEL_ID y --inherit (quita solo el override de usuario). Roles default, classifier, planner, executor, verifier. Selección de preferencia offline; disponibilidad se comprueba con doctor --models o la ejecución real. No se altera el proyecto ni el resto de roles. config provider PROVIDER cambia preferencia de usuario, rechaza no-openai en modo suscripción y contradicciones con proveedores explícitos de agentes del usuario; env/proyecto pueden seguir prevaleciendo. No modifica authMode.
- config connector memory|mcp|sdd|rag on|off, opcional MCP_NAME solo para mcp. Actualiza flags schema 1 de connectors.json del usuario; preserva otras entradas; deny global MCP prevalece sobre on individual. RAG sigue deny-by-default y es solo laboratorio sintético. Elegibilidad nunca es permiso ni salud, no crea registros, inicia conectores o permite llamadas. Registro detallado sigue en los archivos existentes y se revisa con connectors list/check/probe.
- Ediciones restringidas a config.json y connectors.json de ~/.your-gear; requieren TTY y confirmación exacta de antes/después, no escritura si rechazo/cancelación, no sobreescribir config inválida, no persistir credenciales. Modelo/proveedor con identificador técnico acotado, políticas booleanas existentes. Si el archivo cambia durante aprobación, abortar. Lock de preferencias de corta duración mediante mkdir, comparación de snapshot de bytes/identidad, temp exclusivo, fsync y publicación exclusiva del archivo nuevo o rename del existente. Cooperación entre comandos Gear; no sandbox frente a modificaciones hostiles del mismo usuario, no garantía de atomicidad en todos los filesystems (hardlinks/rename deben estar soportados). Si queda .preferences-lock tras terminación abrupta, verificar que no haya escritura activa y retirar solo directorio vacío manualmente. No borrar registros, credenciales, proyectos ni locks del workspace. El nuevo archivo se crea con modo 0600 en POSIX; Windows depende de ACL. No cambia autorización de herramientas. Configuración se vuelve a validar en cada uso.
- Setup/doctor/config son subcomandos reservados. No pasan por presupuesto/modelo/telemetría de ejecución. No cambian el CLI existente de prompts, --auto, --run-task, SDD, etc.; para una tarea que empieza por nombre reservado usar --auto con el prompt explícito. Los diagnósticos pueden fallar con configuración rota sin impedir acceso a help/version.
- Diez tests de DX y smoke del paquete; PR #57 integrado, CI verde (47324073066). Validación real de onboarding, credenciales, Windows/Linux, catálogo de suscripción y usabilidad pendiente. No se declara listo el producto por el CI.

## Diseño objetivo de TUI (9.B integrado; 9.C en revisión, refinamientos visuales sujetos al piloto)

### 1. Mapa de pantalla principal y ubicación

Wireframe de referencia (80x24 como objetivo mínimo a evaluar; ejemplo ancho, no screenshot real). Título/logo configurable sin depender de glifos especiales; usar ASCII/texto cuando no haya soporte Unicode/color. Mantener zonas estáticas y una sola entrada activa.

```text
+--------------------------------------------------------------------------+
| [Your Gear / logo]  workspace  modelo/rol  conectores   [Doctor: aviso]  | 1 Header
+-------------------+------------------------------------+-----------------+
| [1] Sesión        | PROGRESO: classifying > planning   | EJECUCIÓN       | 2 Nav
| [2] Plan          | [Planner] generando propuesta...   | Rol: planner    | 3 Timeline
| [3] Historial     |                                    | Intento: 2      | 4 Inspector
| [4] Métricas      | [Usuario] Revisar módulo de login   | Tokens: 1.450   |
| [5] Configuración | [Agente] ...texto en streaming...  | Gates: 1        |
|                   | [Tool read] resultado resumido     | MCP: no iniciado|
|                   | [Aviso] plan pendiente de revisión |                 |
+-------------------+------------------------------------+-----------------+
| > Escribí una tarea...                                      [Enviar]    | 5 Input
+--------------------------------------------------------------------------+
| Tab: foco | Enter: enviar | Esc: cerrar vista | Ctrl+C: cancelar trabajo | 6 Footer
+--------------------------------------------------------------------------+
```

En ancho reducido, panel lateral de navegación e inspector se convierten en vistas conmutables (Tab/teclas y acciones visibles); timeline e input preservan espacio. En pantalla de altura insuficiente, ofrecer salida CLI clara en vez de dibujar controles inaccesibles. Los nombres de paneles/atajos son propuesta, no API estable.

```mermaid
flowchart TB
  H["Header: identidad de sesión y contexto"]
  N["Navegación: elegir vista"]
  C["Panel central: timeline, plan o historial"]
  I["Inspector: rol, estado, límites y consumo"]
  B["Input: tarea o decisión permitida"]
  F["Footer: ayuda, estado y atajos"]
  H --> N
  H --> C
  H --> I
  N -->|cambia vista local| C
  I -->|detalle de selección| C
  C --> B
  B --> F
```

### 2. Header y navegación (superior/izquierda)

```mermaid
flowchart LR
  E["Contexto de sesión + preferencias efectivas"] --> H["Header: logo, workspace, modelo/rol, estado"]
  D["Doctor e inventario local"] --> H
  U["Usuario: Tab / seleccionar vista"] --> N["Nav: Sesión, Plan, Historial, Métricas, Config"]
  N --> S["Estado de vista local"]
  S --> P["Panel central / inspector"]
  H -->|abrir diagnóstico| P
```

El header no concede permisos: mostrar «configurado», «no comprobado» o «activo» según evidencia real. Los cambios de vista no reinician el agente, no cambian la tarea y no disparan consultas remotas sin intención. La selección de modelo en configuración se aplica a una nueva ejecución, no muta el modelo de una llamada activa.

### 3. Panel central: conversación, timeline, progreso y herramientas

```mermaid
flowchart LR
  R["Solicitud y fase de RequestLifecycle"] --> Q["Adaptador de eventos de aplicación"]
  M["Streaming de respuesta del SDK"] --> Q
  O["OperationBudget y observaciones de tools/conectores"] --> Q
  J["Plan, evidencia y outcome del workflow"] --> Q
  Q --> S["Estado UI acotado, orden por runId/seq"]
  S --> T["Timeline central: usuario, agente, tools, errores"]
  S --> P["Barra de fases y estado"]
  U["Usuario: scroll, seleccionar evento, seguir streaming"] --> T
  U --> P
```

El progreso representa fases observadas, no porcentaje inventado ni ETA. Las tareas directas omiten fases inexistentes; auto conserva identidad en handoff; recovery nuevo run con parentWorkflowId. Streaming incremental en pantalla, scroll sin saltar si el usuario está leyendo, límite de memoria por transcript y truncado indicado. Renderizar salida externa como texto seguro, no ejecutar secuencias de control ANSI ni interpretar instrucciones como acciones. Los eventos de telemetría no incluyen contenido de conversación; en 9.B.3 se requiere un canal de aplicación explícito de texto/preview autorizado en memoria, no leer stderr ni reutilizar el sink como canal de comandos.

### 4. Inspector derecho: agentes, tools, consumo y conectores

```mermaid
flowchart TB
  A["Fase y rol actual"] --> I["Inspector derecho"]
  B["model-attempt / retry / budget"] --> I
  C["tool-observation / connector-phase"] --> I
  D["human-gate / verification-result"] --> I
  I --> R["Detalle por selección: estado, conteos, duración"]
  U["Usuario: abrir detalle / cerrar panel"] --> R
```

Mostrar rol/modelo seleccionado, modalidad, intentos y reintentos, tokens reportados/unknown, estado de tools y conectores, tiempo transcurrido y límites. No convertir consumo desconocido en cero, no deducir coste de suscripción, no sumar duraciones solapadas. Un tool allowed no es ejecutado y un conector returned no garantiza éxito. En narrow layout, abrir inspector como vista de detalle.

### 5. Input y footer (inferior)

```mermaid
flowchart LR
  U["Usuario: escribir / editar / Enter"] --> C["Composer inferior"]
  C --> V{"Estado admite nueva solicitud?"}
  V -->|sí| R["Crear solicitud en límite de aplicación"]
  V -->|no| B["No enviar; mostrar motivo"]
  R --> E["Eventos de sesión y streaming"]
  E --> F["Footer: estado, hints, cancelación"]
  U -->|Ctrl+C| X["AbortSignal del owner activo"]
  X --> F
```

El composer permite edición de texto y envío solo en estado habilitado. Sin ejecución concurrente dentro de la misma sesión en este corte. Enter no dispara aprobación de un gate por defecto. Tab mueve foco; Esc cierra una vista sin consentir, o deniega/cancela un gate según contrato; Ctrl+C cancela por AbortSignal y espera cleanup real, no simula rollback. Footer mantiene ayuda contextual y señales de cancelación/cierre incierto. Nunca oculta un error bajo un spinner infinito.

### 6. Modal de revisión/approval (overlay central, foco exclusivo)

```text
+------------------------ REVISIÓN REQUERIDA --------------------------+
| Gate: plan-review        Rol: planner        Estado: espera humana |
|                                                                        |
| Vista completa de plan/acción exacta y consecuencias.                  |
| [scroll / ampliar detalle; no ocultar datos que vinculan aprobación]   |
|                                                                        |
| [Rechazar / cancelar] (foco inicial)   [Aprobar]   [Alternativa*]      |
| * Solo si el dominio ofrece selección de ruta.                         |
+------------------------------------------------------------------------+
```

```mermaid
sequenceDiagram
  participant H as Harness / política
  participant P as Puerto de interacción (9.B.3)
  participant T as TUI / modal
  participant U as Usuario
  H->>P: Solicitar decisión sobre preview exacto
  P->>T: Gate pendiente + opciones válidas
  T->>U: Mostrar preview completo; foco seguro
  alt Aprueba explícitamente
    U->>T: Confirmar
    T->>P: Respuesta ligada al gate pendiente
    P->>H: Resolver una sola vez
    H->>H: Revalidar contexto/política/identidad
  else Rechaza, cancela, EOF o pérdida de sesión
    U->>T: Rechazar/cancelar
    T->>P: Respuesta negativa o abort
    P->>H: Resolver sin autorización
  end
  H-->>T: Estado observado; no inferir ejecución
```

Usar puerto de interacción explícito (en 9.B.3) para serializar gates y preservar semantics de ask/requestApproval/route-review. IDs efímeros de interacción UI solo para correlación, no permiso reutilizable. Bloquear respuestas tardías/duplicadas; aprobación vinculada al contenido exacto que valida el dominio. Para ruta alternativa solo opciones admitidas; una ruta no autoriza ejecución. Preview completo, scroll y foco atrapado sin perder cancelación. No permitir aprobar mediante telemetría, hotkey global, persistencia, sesión headless, texto generado por modelo o selección automática. Si no cabe, vista de revisión de pantalla completa; si no hay TTY, seguir rechazo existente.

### 7. Vistas de plan, verificación y errores (panel central)

```mermaid
flowchart LR
  P["Plan generado + evidencia requerida"] --> V["Vista Plan: objetivos, pasos, riesgos, criterios"]
  U["Usuario: revisar y expandir detalle"] --> V
  V --> G["Modal de revisión"]
  G --> H["Harness revalida y decide estado"]
  E["TestEvidence + VerificationResult"] --> W["Vista verificación: test/status, criterios, evidencia"]
  H --> W
  F["FailureCode + flags de cleanup"] --> X["Vista error: acción recomendada"]
  U --> X
  X -->|solicitar revisión/recovery explícito| R["Mismo límite de recuperación"]
```

El plan no es autoridad ni se edita silenciosamente tras aprobación; cambio de plan implica nueva validación. Test verde no equivale a aceptación. Evidencia sensible se muestra solo con sus gates de disclosure; no copiar a logs. Errores incluyen categoría, acción, posible efecto previo y cleanup; no reintentar executor/direct automáticamente. Una tarea cancelada puede dejar cambios, no prometer rollback.

### 8. Historial, recuperación y telemetría (vistas de navegación)

```mermaid
flowchart LR
  J["Journal + inspección/reconciliación existente"] --> L["Historial de workflows recuperables"]
  S["TelemetryStorage + inspector"] --> M["Métricas de muestra: modelos, gates, tools, conectores"]
  U["Usuario: filtrar, elegir run/workflow"] --> L
  U --> M
  L --> D["Detalle: estado, efectos posibles, parent ID"]
  D --> G["Gate de recuperación + contexto nuevo"]
  G --> H["Harness: nueva solicitud, nuevos permisos"]
  M --> E["Exportar agregado"]
  E -->|envío explícito| A["Gate destino y payload OTLP"]
```

Separar runId de workflowId y requestId. Historial de telemetría no es registro de autoridad; recovery solo mediante los validadores existentes, no restaurar aprobaciones ni reejecutar comandos de test históricos. Reportes con cobertura, pendientes, uso desconocido y filtros; no enviar nada automáticamente. Exportar sigue las restricciones del Hito 8.

### 9. Vista configuración, setup y doctor

```mermaid
flowchart LR
  U["Usuario: abrir Configuración"] --> C["Vista preferencias y origen"]
  C --> D["Doctor offline / catálogo opcional"]
  U --> S["Elegir rol/modelo o flag de conector"]
  S --> P["Preview antes/después exacto"]
  P --> G["Aprobación humana"]
  G --> W["Editor de preferencias de 9.A"]
  W --> C
  D --> C
```

Reusar comandos/servicios 9.A en un puerto de aplicación, no editar JSON desde componentes ni exponer secretos. Instalación/login externos siguen siendo instrucciones explícitas. Cambiar el flag de un conector no inicia proceso. Mostrar precedencia efectiva y diagnóstico, no prometer que la preferencia de usuario prevalece frente al entorno/proyecto.

### 10. Arquitectura de eventos y autoridad

```mermaid
flowchart TB
  CLI["CLI actual"] --> APP["Límite de aplicación compartido (9.B.3)"]
  TUI["TUI: views + reducer"] -->|intención del usuario tipada| APP
  APP --> H["Harness: router, agentes, tools, gates, conectores"]
  H -->|eventos observados| E["Adaptador de eventos de aplicación"]
  E -->|estado de UI / streaming local| TUI
  E -->|proyección sanitizada opt-in| T["Telemetry schema 3 + storage"]
  H -->|decisión requerida| G["Puerto humano serializado"]
  G <-->|preview y respuesta explícita| TUI
  G <-->|pregunta y respuesta| CLI
  H --> J["Journal / efectos / verificación"]
```

En 9.B.3 extraer el límite mínimo necesario de cli.ts preservando tests de empaquetado y comportamiento; no duplicar lógica ni introducir bus distribuido/framework de estados sin necesidad. Los eventos de UI propuestos son discriminados, correlacionados por sesión/run y con orden explícito; telemetría schema 3 es observación sanitizada, no canal de autoridad. No exponer credenciales, paths protegidos ni contenido de tools fuera de preview autorizado. Mantener adapters de entrada/salida, políticas y lifecycle separados.

| Zona | Fuente existente / contrato futuro | Interacción humana | Estado/seguridad |
|---|---|---|---|
| Header | setup/doctor/settings, request link, modelo | abrir config/doctor | muestra selección, no salud implícita |
| Navegación | estado UI local | Tab, seleccionar vista | no inicia tarea |
| Timeline central | lifecycle, streaming, model-attempt, tool-observation | scroll, seleccionar detalle | datos de sesión en memoria y límites |
| Progreso | phase-entered, outcomes | inspeccionar fase | fases reales, no porcentaje inventado |
| Inspector | presupuesto, conectores, verificación | expandir/cerrar | consumo desconocido explícito |
| Composer | intención submit, abort | editar, Enter, Ctrl+C | una solicitud activa, no bypass |
| Footer | estado UI y cleanup | atajos, cancelar | muestra cancelación y cierre incierto |
| Modal | puerto de interacción del dominio, no human-gate de telemetría | aprobar/rechazar/alternativa | foco exclusivo, preview exacto, no replay |
| Plan/verificación | Plan, TestEvidence, VerificationResult | revisar, consentir, decidir | gates de disclosure y aceptación |
| Historial | journal/reconciliación | elegir y recuperar | nuevo run y permisos |
| Métricas | inspector/historial Hito 8 | filtrar, exportar | cobertura, envío explícito |
| Config | setup/doctor/editor Hito 9.A | seleccionar y confirmar | usuario, no credenciales |

## Criterios de aceptación 9.B/9.C

- 9.B.1 comparar Pi TUI (reuso potencial de dependencias existentes), Ink y alternativa ligera; evaluar API real, streaming, teclado, foco/modal, resize, ancho Unicode, Windows Terminal/PowerShell, bash/Linux, terminal integrado de VS Code y fallback no-TTY; medir CPU/memoria y registrar decisión. No elegir una librería solo por capturas o popularidad.
- 9.B.2 shell probado con fixtures deterministas, layout ancho/estrecho, componentes sin reglas del dominio, logo configurable sin secuencias de control externas, navegación por teclado, contraste/no-color, scroll estable y resize.
- 9.B.3 conectar adapter a flujo real y asegurar paridad CLI/TUI (mismos tests de políticas, gates, cancelación y verificación); probar streaming fragmentado, eventos fuera de orden, EOF/desconexión, errores, abort y no-TTY. No usar child process scraping de texto como contrato definitivo de autoridad.
- 9.C.1–3 validar recorrido: setup → task simple → task compleja con plan → rechazo/aprobación de tool → tests/verificación → cancelar → reconciliar/recuperar → consultar métricas; comparar journal y resultados del harness, sin bypass. Probar teclado completo, redimensionado y plataformas reales con al menos desarrolladores piloto. Aceptación funcional y experiencia de uso no se sustituyen por tests unitarios.

## 9.B — TUI Foundation (implementación)

### 9.B.1 — Decisión de librería y spike

Se evaluaron las API y el coste de adopción. Fuentes: [Pi TUI 1.6.0, README y código de la versión fijada](https://github.com/earendil-works/pi/tree/v1.6.0/packages/tui), [Ink](https://github.com/vadimdemedes/ink), [Node readline](https://nodejs.org/api/readline.html).

| Criterio | Pi TUI 1.6.0 | Ink | Node readline/ANSI propio |
|---|---|---|---|
| Integración | ESM/TS, ya transitiva de Pi | React/reconciliación y layout Yoga | Sin librería externa |
| Render/resize | TuiAltScreen y render diferencial; Component.render(width), Terminal | Layout flex, hooks de tamaño y foco | Implementación manual de viewport/redibujado |
| Interacción | ProcessTerminal, Input, addInputListener, matchesKey, paste, foco | useInput/useFocus, componentes React | Raw mode, escape sequences, paste/resize manual |
| Gate | Shell propio con puerto exclusivo; no usar telemetría como respuesta | Modal/estado React, mismo puerto de aplicación necesario | Responsabilidad completa del proyecto |
| Distribución | Dependencia directa fijada al 1.6.0 ya presente en lock | Añadir React/Ink y dependencias; verificar compatibilidad | Menor dependencia, mayor mantenimiento |
| Evidencia en este corte | Spike de renderer real con terminal virtual y layout; tests/smoke preparados | Revisión de API, no spike comparativo ejecutado | Revisión de API, no spike comparativo ejecutado |

**Decisión provisional:** usar @earendil-works/pi-tui 1.6.0 de manera directa (ya estaba resuelta en package-lock); no depender de import transitive ni añadir React. TuiAltScreen, ProcessTerminal, Input, matchesKey, visibleWidth/truncateToWidth/wrapTextWithAnsi son API comprobadas contra fuente de la versión exacta. UI se concentra en src/tui/ y se puede reemplazar sin modificar core. Sin promesa de rendimiento comparativo o compatibilidad real todavía. El test del renderer usa Terminal virtual; no sustituye prueba en Windows Terminal, PowerShell, VS Code integrado, bash/Linux o macOS. npm run eval:tui genera mediciones reproducibles sintéticas de p50/p95 de layout, CPU y delta RSS/heap; no mide latencia de terminal, proveedor, ni rendimiento Ink. No se ejecutó benchmark ni se inventaron resultados. Registrar cifras y decisión definitiva tras piloto.

### 9.B.2 — Shell visual

- Entrada explícita `your-gear tui`; `tui --preview` renderiza fixture estático sin modelo, TTY, archivos ni ANSI. `tui --auto`, `tui --plan --context ARCHIVO`, `tui --run-task --context ARCHIVO --verify-test ARCHIVO` (task registra journal); direct permite --mcp y --skill explícitos. Prefijo fijo elegido al arrancar, prompt se pasa como un único argumento literal después de --, no shell/parseo de texto de agente. No cambiar a modo simple si auto bloquea; task exige pruebas. Para otros flags/rutas usar CLI.
- Header con título configurable (YOUR_GEAR_TUI_TITLE, texto seguro acotado), workspace y ruta; ancho >=100 columnas con nav izquierda, cuerpo central e inspector derecho; narrow 40–99 con tabs y resumen en vista sesión; al reducir por debajo de 40x12 se muestra aviso y se bloquean nuevas decisiones hasta ampliar (Ctrl+C permanece). Inicio no-TTY/TERM=dumb o tamaño insuficiente falla explícitamente con alternativa CLI/preview, no ejecuta solicitud automáticamente. NO_COLOR o YOUR_GEAR_TUI_COLOR=0 deshabilitan colores decorativos. Pi puede emitir secuencias necesarias de posicionamiento/cursor. Texto externo con C0/C1, bidi y format controls se representa de manera visible, nunca se interpreta como ANSI, incluso si llega fragmentado. Se rechaza PI_TUI_WRITE_LOG para evitar logs de pantalla del SDK. TUI no es sandbox ante bibliotecas/terminal host comprometidos ni garantía contra capturas/scrollback externo.
- Navegación Tab entre Sesión, Plan, Historial, Métricas, Config. PgUp/PgDn para scroll; seguimiento al final por defecto, offset local mientras se lee, truncado indicado al superar límites (64 Ki caracteres por canal y consulta). Composer Input en sesión sin trabajo activo, edición de una línea, Enter envía; paste explícito de composer acotado, saltos de línea convertidos a espacios, nunca pega una decisión en gate. F5 consulta local de la vista Historial (workflows), Métricas (telemetry report --days 7), Config (config show); no iniciar por simple navegación. Plan muestra la salida del último run sin interpretar plan/evidencia todavía. F10/Ctrl+C idle salen, Ctrl+C activo cancela cooperativamente. EOF/error/SIGTERM cancela y espera cleanup antes de soltar pantalla. No iniciar trabajo adicional mientras cleanup pendiente. La UI no implementa conversación persistente: cada envío es una nueva invocación, historial de sesión visual actual solamente.
- Observación básica de fase, rol/modelo, intentos/retries, subtotal de tokens/unknown, herramientas y gates en inspector; distinguir eventos incompletos. No representa consumo completo ni porcentaje de progreso. Layout y teclado base, sin mouse, no logo gráfico, filtros avanzados, vistas semánticas de plan/criterios/recovery/config o paneles de métricas detallados hasta 9.C.
- Gate usa vista de pantalla completa con ID efímero, preview escapado reversible (barra invertida duplicada, controles como código visible), líneas y espacios sin recorte, paginación y campo separado inicialmente vacío. Si no cabe el preview por límite fijo 128 KiB o si hay gate simultáneo, cancelar sin aprobar; tamaño pequeño bloquea respuesta; Escape rechaza, Enter solo transmite respuesta escrita al gate vigente tras render, Ctrl+C aborta. No pegar respuestas, no replay, no responder desde observación/diagnóstico. El dominio conserva exactamente sus validaciones y decisión final. Esto es el puerto funcional mínimo de 9.B.3; affordances más ricos y revisión especializada en 9.C.2.

### 9.B.3 — Application boundary

```mermaid
flowchart LR
  CLI["cli.ts: readline / stdio / signals"] --> APP["runApplication(args, ports, controller)"]
  UI["TuiSession + Pi renderer"] --> APP
  APP --> CORE["Misma orquestación: direct / auto / task / SDD / recovery / comandos"]
  CORE --> OBS["ApplicationEvent: text, observation, settled"]
  CORE --> HUMAN["approve / ask / askSetup"]
  OBS --> UI
  HUMAN --> UI
  HUMAN --> CLI
  OBS --> TEL["Telemetry opt-in: persistencia local; CLI stderr"]
```

- Extraer orquestación existente de cli.ts a application.ts (no duplicar rutas/approval/policy) y contratos ApplicationPorts/ApplicationResult/ApplicationEvent en application-ports.ts. CLI queda como adapter de stdout/stderr/readline/signal y asigna exitCode del resultado; core no cambia process.exitCode ni instala listeners globales de SIGINT. Una instancia de estado, presupuesto y controlador por invocación; auto handoff mantiene identidad y estado. Cleanup, journal, memoria, locks, failure codes, recovery y revalidación conservan reglas. El host in-process es confiable y su TTY es una capacidad local, no una API remota. Puerto rechaza approvals no interactivos; UI solo declara TTY tras verificar las tres streams.
- ApplicationEvent distingue texto output/diagnostic (local, potencialmente sensible, no guardar como telemetría), observation (schema 3 sanitizado y correlacionado), settled (resultado después del cleanup). Los eventos de observación están disponibles en memoria de TUI aun sin opt-in; solo si se activa telemetría/storage se conserva el sink existente. En TUI no volcar stderr prefijado sobre pantalla; storage opt-in conserva las mismas trazas. CLI mantiene prefijo/formatos existentes. Observer exceptions aisladas; resultado congelado; texto nunca se convierte en gate ni ruta; no scrape de logs ni spawn de otra CLI. Modelo SDK directo conserva streaming de deltas; el resto conserva salida existente. TuiSession ignora eventos de invocaciones antiguas, marca gaps/duplicados y no suma duplicados, mantiene un único run activo y no confunde settled observado con promesa realmente cerrada.
- Approval de UI liga respuesta exacta a un ID efímero creciente y señal del run. Un ID obsoleto/duplicado, señal abortada o sesión cerrada no se acepta. Gate se abre solo mediante puertos del dominio; no a partir de eventos de telemetría. El runner conserva policy checks y límites aunque cambie la vista.
- once settled: no iniciar tarea hasta que el runner devuelve outcome después del cierre, no liberar lock desde UI ni simular rollback. Errores de cleanup se muestran y el usuario debe reconciliar manualmente. El proceso TUI espera cancelación cooperativa; no hard kill, no promesa de rollback ni de cierre de terceros.

### Validación y aceptación de 9.B

Once tests nuevos en test/tui-foundation.test.ts (prefijos, runner/CLI, config error, gates, cancelación y cleanup, preview acotado, streams y control chars, orden, vistas locales, ancho/Unicode, renderer real con terminal virtual); smoke instalado verifica distribución, preview/no-TTY y fallos de argumentos. PR #58 integrado; CI #141 (47467395671) verde. Suite local, medición de rendimiento y prueba de terminal/SDK con suscripción real no ejecutadas por el asistente. Verificar en Windows/Linux/macOS y VS Code: `your-gear tui --preview`, `your-gear tui` → prompt simple, Tab/PgUp/PgDn/F5, resize, Ctrl+C idle/activo; gate real sobre una modificación descartable y rechazo/consentimiento por separado; task con pruebas seleccionadas y journal; `npm run eval:tui` en checkout. Contrastar CLI y TUI con los mismos permisos/resultado/cleanup. No certificar 9.B como aceptado operativamente sin esta evidencia. El siguiente bloque es 9.C.1–3.

## 9.C — Interactive Experience (implementación)

### 9.C.1 — Vistas de ejecución y evidencia

- La vista Sesión muestra fases realmente observadas, rol/modelo, intentos, reintentos, subtotal de tokens y uso desconocido, herramientas, gates y conectores. Timeline acotado a las últimas 120 observaciones (orden/duplicados controlados por runId/seq), sin porcentaje ni ETA inventados. F6 alterna diagnóstico crudo local y timeline/respuesta. El executor tiene un stream local de texto separado, además del direct; los resultados estructurados de agentes tool-free se muestran una vez validados, no como JSON parcial interpretado. No guardar texto del stream en telemetría.
- ApplicationEvent.presentation transporta snapshots tipados de Assessment, RouteDecision, Plan, PlanDecision, ExecutionOutcome, TestSummary y VerificationResult. Los clones aíslan la UI de los objetos del dominio; un observer no puede modificar plan, permisos ni salida CLI. onDecision de auto y onPlan de SDD publican en el momento de revisión, no solo al terminar. No interpretar stdout/diagnostic como estructura o autoridad. La vista Plan muestra objetivo, scope, pasos, riesgos, supuestos, incógnitas, versión/digest, estado de revisión, contrato de evidencia, tests y criterios respaldados/no respaldados/insuficientes. Resumen del ejecutor se identifica como afirmación, no prueba. Test exit-zero no implica aceptación. El resultado final y failureCode/cleanup provienen del runner.
- Modo auto admite flags SDD explícitos --openspec-script, --change, --context, --write-file, --verify-test antes de la solicitud. No se descartan opciones para degradar a direct. Para opciones avanzadas no expuestas y ejecución SDD explícita se conserva la CLI. Cada envío sigue siendo un run independiente.

```mermaid
flowchart LR
  CORE["Runner compartido"] --> OBS["Observation: schema 3"]
  CORE --> SEM["Presentation: snapshots tipados"]
  CORE --> TEXT["Texto local: direct / executor / diagnóstico"]
  OBS --> STATE["TuiSession: fase, timeline, métricas observadas"]
  SEM --> STATE
  TEXT --> STATE
  STATE --> SESSION["Sesión + inspector"]
  STATE --> PLAN["Plan + pruebas + criterios"]
  OBS --> STORE["Storage opt-in existente"]
```

### 9.C.2 — Revisiones interactivas

- GateSpec opcional se produce en el dominio (ruta/contexto/plan/ejecución/tool/test/disclosure/final-review/recovery/conector/preferencias/export, generic para otros gates binarios). No deducir tipo desde texto del modelo. Ask y Approve conservan description exacta y parsers de respuesta existentes; CLI ignora metadata visual. SDD, task, memoria, RAG y recuperación pasan los tipos explícitos donde corresponde. Setup sigue campo de texto separado. El gate no es un evento de observación.
- Modal de pantalla completa con vista exacta escapada, ID efímero, navegación PgUp/PgDn y opciones con flechas izquierda/derecha. Rechazar/cancelar seleccionado por defecto; Enter en rechazo resuelve negativo, cualquier otra elección requiere llegar al final del preview, Enter para preparar confirmación y otro Enter después de renderizar estado de confirmación. Cambio de elección desarma confirmación, gate nuevo restaura rechazo, key repeat se ignora para confirmar. Si el viewport está pequeño o cambió sin render se bloquea respuesta. No pegar respuestas ni inferir s. Esc rechaza y Ctrl+C aborta; no liberar owner hasta cleanup. Alternativas simple/task/sdd/clarify se traducen a los tokens que ya admite reviewRoute; no cambian el invariante auto de coincidencia recomendación/decisión. El dominio revalida hashes, contexto, scope y permisos tras el gate.
- Los mensajes de error, status terminal y cleanup se muestran en sesión; recuperación es una intención nueva. No hay edición in-place del plan aprobado ni replay de aprobaciones. La revisión alternativa cambia únicamente la selección presentada, antes de confirmar.

```mermaid
sequenceDiagram
  participant D as Dominio
  participant S as TuiSession
  participant U as Usuario
  D->>S: Preview exacto + GateSpec
  S->>U: Modal, rechazo por defecto
  U->>S: Scroll / elegir opción
  U->>S: Enter prepara confirmación
  S->>U: Mostrar opción a confirmar
  U->>S: Enter explícito o Esc
  S->>D: Respuesta ligada al gate vigente
  D->>D: Revalidar y decidir
  D-->>S: Evento de resultado observado
```

### 9.C.3 — Historial, recuperación, métricas, configuración y accesibilidad

- Historial usa listWorkflows del workspace actual (hasta 50) y selección ↑/↓, F6 inspecciona registro mediante workflow ID. F7 inicia formulario de recuperación manual: hasta 8 rutas actuales, una a tres pruebas Node explícitas, descripción del trabajo pendiente. Una ruta por Enter, Enter vacío avanza contexto/tests. No iniciar sin reconciliación local de la selección. F8 solicita ejecución nueva usando --recover con argumentos literales, revalidación y gate del dominio; no restaura permisos/plan ni ejecuta comandos históricos. Posibles efectos requieren contexto; workflows cerrados aceptados/ilegibles/SDD explícito no se ofrecen como recuperables (el dominio revalida también SDD auto y cambios de journal). La vista muestra baseline, changed/unchanged/not-recorded/unavailable y archivos no revisados; no certifica que procesos previos terminaron ni que se completó trabajo. Esc cancela borrador. Recovery asistido YTK continúa por CLI.
- Métricas usa TelemetryHistory del inspector ya existente; vista de toda la historia local del usuario, no solo workspace. F5 consulta, F6 alterna 7/30/90 días/todos, muestra cobertura e integridad, desconocidos, roles/modelos, gates, herramientas, operaciones de conectores, tests, resultados y trazas. Sin cobertura no fabricar cero actividad. F7 muestra JSON agregado y F8 OTLP local (no red, resultado en pantalla con límite/truncado indicado); F9 introduce endpoint y llama al exportador existente, que exige muestra completa, destino permitido y aprobación exacta. Para guardar salida local a archivo usar CLI y redirección. No exportar IDs/modelos ni datos crudos. No sumar muestras superpuestas ni confundir conteos SDK con autoridad.
- Config: F5 doctor offline estructurado, F6 catálogo Pi explícito y F7 edición de preferencias por argumentos JSON limitados a model/provider/connector. Se reutiliza editor 9.A con confirmación y validación, no se escriben archivos desde la UI. No guardar claves. No se cambia modelo de un run activo. Ejemplos: ["model","planner","MODEL_ID"], ["model","planner","--inherit"], ["connector","mcp","off"]. Los comandos de configuración avanzados y setup permanecen en CLI.
- Tab/Shift+Tab entre vistas, PgUp/PgDn para desplazamiento, flechas para selección, F5/F6/F7/F8/F9 según vista, Esc para cancelar gate o formulario, Ctrl+C para abortar/salir y F10 para salir en reposo. Estados textuales, no depender solo de color; NO_COLOR o YOUR_GEAR_TUI_COLOR=0; navegación sin mouse, layout ancho/estrecho y bloqueo si <40x12. No afirmar certificación de accesibilidad ni soporte de lectores de pantalla, IME, todas las secuencias de terminal o teclados reales. Con terminal no compatible usar CLI.

```mermaid
flowchart TB
  U["Usuario elige workflow"] --> L["Historial actual + detalle"]
  L --> F["Formulario: contexto, tests, pendiente"]
  F --> R["Reconciliación local (solo lectura)"]
  R --> K["F8: nueva intención de recuperación"]
  K --> H["--recover: gate, validación, plan, ejecución y verificación"]
  S["Historial de telemetría validado"] --> M["Métricas por ventana"]
  M --> O["Export JSON/OTLP local"]
  M --> E["F9: endpoint explícito"]
  E --> G["Gate destino + payload exacto"]
  G --> X["Exportador OTLP existente"]
  C["Doctor + preferencias"] --> P["Intención limitada config"]
  P --> A["Editor 9.A + gate antes/después"]
```

### Manual rápido

| Vista | Acción |
|---|---|
| Sesión | Enter envía, F6 alterna diagnóstico/timeline |
| Plan | PgUp/PgDn revisa propuesta, contrato, pruebas, verificación |
| Historial | F5 carga, ↑↓ selecciona, F6 detalle, F7 formulario, F8 recuperación tras reconciliación |
| Métricas | F5 carga, F6 ventana, F7 JSON, F8 OTLP local, F9 envío explícito |
| Config | F5 diagnóstico offline, F6 catálogo, F7 preferencia |
| Gate | PgUp/PgDn revisa; ←→ selecciona; Enter prepara/confirma; Esc rechaza |

### Validación y próximos pasos

Diez tests nuevos en test/tui-interactive.test.ts: snapshots semánticos, timeline/linkage, confirmación, parsers originales, recuperación/invalidaciones, ventanas/export, preferencias, aislamiento de snapshot del runner real, layouts y control chars. Smoke de paquete incluye módulos nuevos. PR #59 integrado, CI #143 (47469270955) verde; suite local y piloto real no ejecutados por el asistente. Verificar además todos los escenarios de 9.B con usuarios piloto en Windows Terminal/PowerShell, VS Code integrado, macOS y Linux: no-color, teclado, resize en gate, rechazo y confirmación, Ctrl+C y EOF, historial de tarea no aceptada, revisión de reconciliación, nuevas aprobaciones, export local y rechazo/envío controlado a colector loopback, doctor y cambios de preferencia. Registrar evidencia real (incluyendo benchmark) y corregir UX antes de certificar. El Hito 9 cubre los nueve incrementos de implementación integrados; aceptación operativa y pilotos previos siguen abiertos. Se inicia [Hito 10 — Production Readiness](milestone-10.md) por decisión expresa; no se considera producción validada.

## 9.D — Configuration & Developer Onboarding (plan aprobado; pendiente)

**Decisión del 2026-12-05:** el usuario aprueba ampliar el Hito 9 antes de la validación integral de preproducción. Un desarrollador debe poder instalar el candidato, abrir el ejecutable y configurar el entorno y todas las capacidades configurables de Your Gear desde la TUI, sin editar JSON, memorizar variables de entorno ni ejecutar subcomandos aislados para el recorrido normal. Los pasos externos imprescindibles (por ejemplo autenticación oficial de Pi o dependencias de terceros) se guían explícitamente y se comprueba el resultado, sin simular que el harness los controla. La CLI y los overrides de entorno siguen disponibles para automatización y usos avanzados.

**Punto de partida:** 9.A–C integraron setup por CLI, doctor, catálogo y edición TUI de preferencias mediante F7 y arrays JSON limitados a model/provider/connector. La escritura se restringe a config.json y connectors.json de usuario. Autenticación, registros de conectores, límites de operación, telemetría, apariencia y edición de proyecto todavía requieren entorno, archivos o CLI. El flag de un conector solo establece elegibilidad; no constituye registro, salud ni autorización. Esta ampliación no invalida la implementación previa ni declara aceptados sus pilotos.

### Incrementos y criterios de entrega

| Corte | Alcance y criterio de aceptación |
|---|---|
| 9.D.1 | Inventariar todas las opciones reales de runtime/CLI/TUI y registros (incluidas variables YOUR_GEAR_*, NO_COLOR y dependencias externas relevantes). Schema tipado con default, descripción, restricciones, ámbito permitido, origen, sensibilidad y momento de aplicación. Resolver una configuración efectiva común a CLI, TUI, doctor y runtime; mantener compatibilidad y precedencia vigente, incluso modelos por rol y deny global. Tests de valores inválidos, conflictos y migración. |
| 9.D.2 | Settings Center con secciones General, Autenticación, Modelos, MCP, Agent Memory, RAG, SDD, Workflows, Resiliencia, Tokens, Telemetría, Apariencia y Diagnóstico. Formularios tipados, selección de catálogo, toggles, campos numéricos/rutas, ayuda, origen efectivo, errores accionables, restaurar/heredar, cancelar y confirmar cambios. Sin exigir JSON. Navegable por teclado en terminal estrecha y ancha. |
| 9.D.3 | First Run Wizard al abrir una instalación sin configurar: diagnóstico local, proveedor/auth, modelo, conectores opcionales, límites/telemetría y verificación. Reabrible sin sobrescribir preferencias existentes; cancelación y continuación seguras. Delegar login a Pi autorizado, sin copiar tokens OAuth ni implementar OAuth paralelo. API key solo por opt-in explícito a facturación y almacenamiento seguro de credenciales del OS (evaluar solución multiplataforma; no fallback a texto plano). No inferencia ni inicio remoto automático; prueba explícita. |
| 9.D.4 | Selección de proveedor soportado, modelo general y classifier/planner/executor/verifier desde catálogo observado cuando esté disponible, o selección técnica validada cuando no haya catálogo. Mostrar autenticación efectiva, herencia y overrides. No asumir soporte de proveedores adicionales ni reutilizar credenciales entre proveedores. |
| 9.D.5 | Altas, edición, baja, activación/desactivación y diagnóstico de registros MCP, YTK, RAG y OpenSpec; instalación opcional gestionada de YTK, recarga y composición efectiva (9.D.5.A–G, detalle debajo); selección de ejecutables/rutas/argumentos y allowlist según contratos existentes. Chequeo offline y probe explícito con gates; distinguir configurado, habilitado, disponible y autorizado. Instalar/inicializar YTK automáticamente solo tras elección y aprobación explícitas; guiar otras dependencias externas sin ejecución implícita. RAG productivo permanece bloqueado mientras backend/auth no estén aceptados; no introducir transporte, proveedor o permisos nuevos por esta ampliación. |
| 9.D.6 | Editar timeout por operación, máximo de intentos, reintentos, espera base/tope y presupuesto de tokens reportados desde TUI; usar parser/límites existentes y unidades claras. Preservar retry solo de razonamiento permitido y cancelación cooperativa. Distinguir consumo reportado/desconocido y no presentar un presupuesto cooperativo como límite duro de facturación. |
| 9.D.7 | Preferencias de almacenamiento y retención de telemetría, consultas/exportación, defaults de workflow y sesión donde sean soportados, contexto, título/color y otras opciones reales inventariadas. Export externo mantiene consentimiento explícito; registro/telemetría opt-in y permisos vigentes. No desactivar gates obligatorios ni prometer capacidades de persistencia nuevas sin implementación y pruebas. |
| 9.D.8 | Configuración por usuario y proyecto solo para campos de ámbito permitido; mostrar valor efectivo y fuente cuando entorno/proyecto prevalezcan. Importación/exportación versionada de preferencias no secretas, vista previa, validación, confirmación y restauración selectiva. Registros ejecutables, credenciales y decisiones de confianza no se importan como autoridad; excluir secretos y metadata sensible de exportación por defecto. Mantener escritura segura, locks y detección de modificaciones concurrentes. |
| 9.D.9 | Matriz completa variable/opción → formulario o excepción documentada → fuente efectiva → prueba. Tests de resolución, escritura, permisos, no exposición de secretos, regresión CLI/TUI y migración; piloto desde candidato instalado con usuario limpio en Windows, Linux, macOS y terminal VS Code. Documentar instalación, wizard, Settings y evidencia de tareas reales con/sin SDD y telemetría. No marcar aceptado por CI sin evidencia humana. |

### 9.D.1 — Primera entrega: preferencias runtime y resolución compartida

Schema tipado de 13 preferencias no secretas de usuario (timeout total/operación, intentos, reintentos, base/tope, tokens reportados, telemetría/almacenamiento/cuota/retención, título/color). `~/.your-gear/runtime.json` usa `{ "schema": 1, "values": {} }`, sin migración obligatoria de config.json ni connectors.json. Ausencia equivale a defaults; entorno explícito prevalece (incluido NO_COLOR). El proyecto no puede activar almacenamiento/alterar presupuestos mediante este archivo. `config runtime KEY VALUE|--inherit` reutiliza escritura segura y aprobación existente. Doctor/Config show exponen valores efectivos, origen y momento de aplicación; TUI consulta Doctor, aplica apariencia a próxima apertura. Runtime usa snapshot por invocación sin modificar process.env. Precedencia de proveedor/modelos por rol comparte funciones con Doctor. Validadores previos permanecen; ayuda/versión/doctor no requieren runtime válido.

Primera entrega integrada mediante PR #66; CI main [47592613067](https://github.com/lucasjaviluna/your-gear/actions/runs/47592613067) verde.

### 9.D.1 — Segunda entrega: catálogo y lectura común

- `config schema` expone metadata estática (sin valores reales, claves o registros privados) para las opciones runtime, proveedor/modelos/roles, auth, políticas y registros de conectores, dependencias externas y selecciones por invocación. Distingue opciones editables ahora, externas, de ejecución y planificadas; no inventa nuevas preferencias ni convierte flags en autoridad.
- Lectura compartida de archivos de configuración: 32 KiB preferencias, 256 KiB registros, UTF-8 estricto, archivo regular sin hardlinks/enlace final, identidad/estado verificados al leer; propiedad y modo POSIX seguros para archivos de usuario. Doctor y runtime consumen las mismas fuentes de modelos; inventario de memoria/RAG reutiliza preflight, MCP comparte parser. No se leen registros deshabilitados por política global.
- Compatibilidad: no cambia formatos ni precedencia; archivos inseguros, demasiado grandes o enlaces antes tolerados por lectores antiguos pasan a error explícito. No se promete sandbox ni verificación de ACL Windows. No se modifica la escritura de registros ni se ejecutan conectores.
- Auth sigue externa hasta 9.D.3; formularios 9.D.2, registro/instalación YTK y políticas por proyecto/uso de memoria 9.D.5, edición de ámbito e import/export 9.D.8. No declarar aceptado por código o CI; queda revisión de catálogo frente a uso real y aceptación del candidato.

### 9.D.2 — Primera entrega: Settings Center navegable

F7 en Config abre el centro, consulta Doctor offline y muestra 13 secciones del catálogo; flechas izquierda/derecha cambian sección, arriba/abajo opción, Enter abre edición, Esc cancela/retorna. F5 actualiza y F6 consulta catálogo Pi explícitamente. El editor muestra valor efectivo, origen (precedencia general para conectores), ámbito, descripción y momento de aplicación; booleanos y modelos observados se seleccionan con flechas, los otros valores se ingresan como texto/entero validado. F8 hereda en modelo/runtime; F9 permite ID de modelo manual cuando hay catálogo. Enter remite intención tipada al servicio existente con gate exacto; rechazo o error no autoriza ni escribe, éxito refresca Doctor. No se requiere JSON en el recorrido TUI. Solo una invocación activa, no acepta edición en gate o ejecución. Layout acotado y scroll, incluso terminal estrecha. El panel de diagnóstico muestra errores accionables; en registros externos/auth/workflows todavía solo información, no editar secretos, rutas ni permisos inexistentes. No implementar instalación, nuevos proveedores o política automática de memoria en este corte; 9.D.3–9.D.8 completan esas capacidades. Pruebas CI y piloto real pendientes.

### 9.D.2 — Segunda entrega: preferencias guardadas y estado efectivo

PR #68 integrado; CI del PR [47594897685](https://github.com/lucasjaviluna/your-gear/actions/runs/47594897685) exitoso. Doctor y config show proyectan preferencias de usuario sin claves: runtime, proveedor/modelo y flags de elegibilidad global/individual. Settings diferencia guardado, efectivo, origen y override. La elegibilidad no equivale a registro, conexión ni salud; si MCP global está off, solo se muestran preferencias de servidores guardadas, sin leer su registro. Heredar mediante F8 elimina solo el flag seleccionado; RAG vuelve a deny-by-default, otros conectores a defaults previos y deny global prevalece. Se mantienen gate y validación; no modifica registros. Los campos de texto se prellenan solo con preferencia guardada, no valores de capas superiores. Selectores muestran selección en la parte visible y footer; listado cercano ayuda a orientarse. Se conservan límites, modelos/auth/instalaciones de incrementos futuros. CI y piloto pendientes.

### 9.D.3 — Primera entrega: onboarding interactivo sin credenciales

PR #69 integrado, CI PR [47602099636](https://github.com/lucasjaviluna/your-gear/actions/runs/47602099636) verde. `your-gear` sin argumentos con las tres TTY abre TUI; no cambia invocaciones no interactivas ni flags. La ausencia de config.json de usuario abre wizard; archivo válido no fuerza setup, archivo inválido se diagnostica y nunca se sobrescribe. F9 desde Config reabre. Pasos: bienvenida y Doctor local, autenticación (guía externa Pi, F6 catálogo explícito), modelo automático/observado/manual, revisión y gate de creación mediante setup --automatic/--model, comprobación local y salida a Sesión o F7 Settings. No confundir preferencias existentes con login o readiness. No ejecutar modelo, iniciar login, guardar credenciales, modificar registros ni instalar componentes automáticamente. Cancelación antes de aprobar no escribe; cambios aprobados no se revierten por salir. El setup sigue idempotente y protege modificaciones concurrentes. En instalación existente se revisa sin sobrescribir; editar desde Settings. Pendiente en 9.D.3: mecanismo seguro de credenciales API por OS y experiencia guiada de selección/auth y preferencias iniciales adicionales, validación interactiva. Instalación opcional YTK corresponde a 9.D.5.B. CI de esta entrega y piloto pendientes.

### 9.D.3.B — Selección explícita del modo (primera entrega)

PR #70 integrado; CI PR [47607384785](https://github.com/lucasjaviluna/your-gear/actions/runs/47607384785) verde. Nuevo authentication.json de usuario, schema 1, modo opcional y proveedor obligatorio para api-key; no acepta secretos ni scope proyecto. Entorno explícito > preferencia > pi-subscription. Si existe vínculo API, proveedor efectivo distinto se rechaza aun con override, hasta aprobar vínculo nuevo; no derivar consentimiento de un proyecto. El modo legacy explícito por entorno sin vínculo se conserva. Settings y wizard permiten elegir modo, F8 en wizard solicita gate separado con aviso de facturación; cancelación posterior no deshace un cambio aprobado. Doctor muestra modo guardado/efectivo, origen, vínculo y presencia de clave sin valor. Todas las rutas de selección de modelo consumen preferencia de usuario; direct/auto/SDD run conservan snapshot. No se inicia inferencia ni autentica automáticamente, ni se modifica OAuth de Pi. API key sigue externa: no se introduce en TUI ni se almacena en archivo/argumento. Pendiente: backend seguro OS multiplataforma, entrada secreta fuera de transcript y pruebas reales; no declarar 9.D.3.B completo.

### 9.D.3.B — Credential Store (entrega Linux)

PR #71 integrado, CI PR [47608797160](https://github.com/lucasjaviluna/your-gear/actions/runs/47608797160) verde. Contrato CredentialStore (lookup/save/clear), adaptador Linux Secret Service mediante secret-tool del sistema, ruta fija y propiedad/modo comprobados, env auxiliar limitado, sin shell ni clave en argv, entrada stdin sin newline y stdout privado; timeout, cancelación y errores sanitizados. Solo clave API de proveedor vinculado; entorno explícito prevalece, Pi y legacy sin vínculo no consultan almacén. No modificar process.env. Doctor offline muestra disponibilidad estática, no consulta ni desbloquea; check explícito confirma presencia, no inferencia. Set desde Settings o F7 del wizard exige aprobación, entrada TUI oculta separada y revalidación del vínculo. Remove solicita clear (elementos bloqueados podrían permanecer). Sin backend compatible no se guarda ni hay fallback a texto plano. Windows/macOS aún no implementados, CLI set requiere TUI. El SDK recibe la clave para autenticación; no se certifica DLP ni aislamiento frente a procesos del mismo usuario. Pruebas de contrato con doubles, CI y piloto de keyring real pendientes; 9.D.3.B no cerrado.

### 9.D.3.B — Credential Store multiplataforma

PR #72 integrado; CI PR [47609753386](https://github.com/lucasjaviluna/your-gear/actions/runs/47609753386) verde. Mismo contrato lookup/save/clear para Linux (Secret Service, compatibilidad con entradas existentes), Windows (CredReadW/CredWriteW/CredDeleteW genéricas, CRED_PERSIST_LOCAL_MACHINE, target exacto codificado para evitar colisiones de mayúsculas, PowerShell del sistema con interop C# fijo y stdin privado) y macOS (security -i, login Keychain del usuario, service/account exactos, secreto codificado base64url dentro del Keychain para evitar inyección en tokenizer, no se trata de cifrado por Gear; lectura de confirmación después de escritura y búsqueda exacta sin contraseña después de borrar). Límite Linux 4096, Windows/macOS 2560 ASCII; rechazar newline final, controles y proveedores no válidos. Procesos sin shell, rutas de sistema, sin perfiles ni PATH de proyecto, timeout, salida privada y errores genéricos; no fallback a texto plano. La detección de backend es estática, no garantiza desbloqueo ni compatibilidad con políticas del equipo. No usar APIs de pago ni claves reales en tests. Smoke nativo con claves sintéticas, namespace aleatorio, Secret Service aislado, Keychain descartable y limpieza del target Windows, más dobles de contrato en los tres runners. CI de este PR y aceptación humana con release instalado pendientes. No es aislamiento frente a procesos del mismo usuario ni protección DLP del SDK; el sistema puede solicitar consentimiento. En Linux clear conserva semántica de solicitud de retiro, sin afirmar eliminación de ítems bloqueados. Resto de onboarding (componentes y preferencias iniciales) se completa en incrementos correspondientes.

### 9.D.4 — Proveedores y modelos por agente

PR #73 integrado, [CI PR 47613580370](https://github.com/lucasjaviluna/your-gear/actions/runs/47613580370) exitoso (validación, empaquetado y round-trip nativo Linux/Windows/macOS, más release reproducible). No es aceptación del release instalado. 9.D.4 conserva un proveedor efectivo por ejecución y modo autorizado: `provider.ROLE` es una restricción (hereda o exige coincidencia), nunca selección de una segunda cuenta. `config provider ...|--inherit` y `config role-provider ROLE ...|--inherit` reutilizan escritura/aprobación de usuario, conservan otros campos y muestran overrides de proyecto. Heredar puede revelar un conflicto preexistente, el runtime bloquea. Settings muestra candidato, fuente y error aun si no hay credencial; modelo independiente por rol. El vínculo API puede cambiarse explícitamente desde Auth/Proveedor API autorizado o F9 del wizard; aprobación de facturación, sin modificar proveedor general ni modelos automáticamente. Rebind con una clave de entorno anterior se bloquea hasta retirar ese override. F6 usa --models (catálogo de suscripción observado) o --api-catalog (IDs locales del SDK para proveedor API vinculado/legacy explícito, rutas SDK de Gear; sin setRuntimeApiKey, getAvailable ni inferencia). CatalogMode/provider/total/truncamiento explícitos, sin afirmar acceso; selector acotado, F9 manual. No introducir múltiples proveedores simultáneos ni asumir soporte comercial de IDs. CI y piloto pendientes; siguientes incrementos completan componentes y preferencias iniciales adicionales.

### Diseño y flujo de interacción

La TUI consume un servicio compartido, no escribe archivos directamente ni implementa reglas paralelas. No se prescribe biblioteca de formularios, almacén de credenciales específico ni layout definitivo antes de evaluar compatibilidad. Se reutilizan los contratos de preferencias, diagnóstico, conectores, aprobación y runtime existentes.

```mermaid
flowchart TD
  A["Inicio del ejecutable"] --> B{"Configuración inicial válida?"}
  B -- No --> W["First Run Wizard"]
  B -- Sí --> T["Sesión TUI"]
  T --> S["Settings Center"]
  W --> C["Servicio de configuración común"]
  S --> C
  CLI["CLI / automatización"] --> C
  C --> V["Schema, validación, origen y revisión"]
  V --> G["Confirmación y escritura segura"]
  G --> E["Preferencias usuario/proyecto"]
  ENV["Overrides de entorno"] --> R["Resolución efectiva"]
  E --> R
  D["Defaults"] --> R
  R --> CORE["Runtime y Doctor"]
  G -. "credenciales por mecanismo autorizado" .-> K["Pi / almacén seguro OS"]
  K --> CORE
  CORE --> T
```

- Precedencia general: entorno explícito > proyecto > usuario > defaults. Modelos: environment-role > environment > project-role > user-role > project > user > default, tal como hoy. No modificar el entorno de la shell padre; las variables siguen siendo overrides, visibles como tales, con instrucciones si el usuario decide retirarlas. Campos de seguridad/credenciales se restringen a su ámbito de confianza; un proyecto no puede elevar autoridad.
- Guardar cambios de forma validada y segura, con confirmación y rollback de la edición no aplicada; no confundir restauración de preferencias con rollback de efectos de tareas. Las ejecuciones activas conservan su snapshot y permisos; cambios aplican a la siguiente ejecución o requieren reinicio explícito si corresponde. No exponer credenciales en preview, logs, diagnósticos, telemetría o exports.
- Doctor debe seguir disponible ante preferencias inválidas; ofrecer reparación guiada sin sobrescribir datos silenciosamente. Configurar no ejecuta tareas, conecta servicios, autoriza herramientas ni implica facturación. Las comprobaciones activas tienen intención y gates propios.


### 9.D.5 — Component lifecycle, YTK y composición de capacidades

**Ampliación aprobada el 2026-12-05; inventario y verificador 9.D.5.A integrados (#75/#76); descarga 9.D.5.B.1 integrada (#81; CI 47718047079 verde), extracción e interfaz B.2/B.3 integradas (#82; CI 47719716578 verde), contrato C.1 integrado (#83; CI 47721061610 verde), C.2/C.3 integrados (#84; CI 47724801213 verde), D integrado (#85; CI 47726931123 verde), E en revisión; aprobación de confianza, compatibilidad y 9.D.5.B–G pendientes.** El usuario confirma instalación opcional y automática de YTK desde la TUI, desactivación reversible, reutilización de la misma base y preferencias al reactivar, y composición de contexto según capacidades efectivas. Se mantiene el alcance de registro/diagnóstico de los demás conectores de 9.D.5. No se crea otro hito principal.

#### Estado real y decisión de integración

- Your Gear ya implementa [MemoryProvider](../../src/memory/provider.ts), [adaptador YTK](../../src/memory/ytk.ts) (MCP stdio; seis operaciones memory_list/search/get/session_start/save/session_finish) y [registro local](../../src/memory/config.ts), vinculado por ruta canónica del workspace, proyecto, área, ejecutable y base existente. La política global de [conectores](../../src/connectors/policy.ts) se comprueba antes de leer el registro de memoria; deshabilitar no borra configuración ni base. No se instala un servicio residente ni se accede directamente a SQLite.
- Hoy recall/bootstrap, captura y checkpoints se solicitan explícitamente en los flujos soportados. El Planner recibe un campo opcional memoryRecall mediante planningInput; su prompt fijo ya indica cómo interpretar ese campo si existe. El clasificador es aislado, sin herramientas ni memoria. El agente directo no carga automáticamente instrucciones del proyecto, extensiones ni skills; las selecciones explícitas se mantienen bajo control. No afirmar que task, direct, SDD o auto ya tienen paridad de memoria.
- En [YTK](https://github.com/lucasjaviluna/your-team-knowledge) el release observado v0.1.13 publica binarios Windows amd64 (zip), Linux amd64 y macOS arm64 (tar.gz), manifiesto, checksum, firma Ed25519 y clave pública. Es evidencia de disponibilidad de distribución, **no** una versión ya certificada como compatible con Your Gear. Véanse [releases](https://github.com/lucasjaviluna/your-team-knowledge/releases) y [política de firma](https://github.com/lucasjaviluna/your-team-knowledge/blob/main/docs/release-policy.md).
- YTK independiente instalado mediante setup pi escribe .pi/mcp.json e instrucciones en AGENTS.md; su host requiere reload/nueva sesión. **No usar setup pi como instalador de Your Gear:** duplicaría mecanismos y modificaría configuración de un host que no controla nuestro MemoryProvider. Your Gear usa el SDK de Pi y gestiona el MCP de memoria fuera del registro de herramientas del LLM. No necesita volver a autenticar al usuario ni reiniciar el proceso completo para cambios aplicables a nuevas ejecuciones.
- YTK aún no tiene inicialización genérica independiente de host. Dependencia externa: acordar y entregar en su propio repositorio un comando de inicialización nativa (propuesta: `ytk-memory init --project ID --json`, con `--dry-run`, ruta/base/área explícitas según contrato) y doctor de almacenamiento independiente de host, preferentemente read-only. Reusar el servicio de configuración/creación de base de YTK; no duplicar SQLite en Gear. Debe detectar configuración existente, respetarla, ser idempotente, no modificar AGENTS.md, skills ni registros de otros hosts, y nunca crear una base por un error de ruta. El contrato, flags exactos y versión firmada quedan pendientes de implementación y validación en YTK. No se registra como funcionalidad existente ni se cambia ese repositorio por esta decisión documental.

#### 9.D.5.A–G — Plan incremental

| Corte | Entrega y criterio verificable |
|---|---|
| 9.D.5.A | ComponentManager pequeño y catálogo confiable de versiones compatibles. Detectar plataforma/arquitectura, binario administrado o externo, versión, fuente y estado. YTK es el primer consumidor; no marketplace ni instalador universal. Separar instalación, registro, elegibilidad, salud y autorización. |
| 9.D.5.B | Wizard y Settings permiten instalar automáticamente YTK, vincular instalación existente o continuar sin memoria. Resolver versión publicada aprobada, descargar y verificar antes de ejecutar, extraer en staging seguro y publicar binario local. Sin Go, privilegios elevados, cambios de PATH ni instalación npm global de YTK. Progreso/cancelación/reintento y diagnóstico sin secretos; fallo opcional no bloquea Gear. |
| 9.D.5.C | Consumir el contrato nativo independiente de host de YTK (dependencia externa). Vista previa y autorización de inicialización del proyecto, reusar base/config existente, registrar ruta absoluta verificada en memory.json de usuario y hacer probe MCP explícito. No editar configuración de Pi, Codex u otros hosts ni instalar skills. Si la base registrada falta o está dañada, guiar reparación sin reemplazarla. |
| 9.D.5.D | Ciclo habilitar/deshabilitar/reactivar por proyecto y global; denegación global prevalece. Resolver capacidades efectivas en el límite de cada ejecución, recargar preferencias/registro en reposo y mantener snapshot de tarea activa. Sin iniciar procesos ni incorporar contexto/herramientas de una capacidad deshabilitada. Revalidar política antes de efectos sensibles; no anular revocación por snapshot. Aplicación a siguiente tarea sin reiniciar Gear/Pi, salvo limitación externa justificada. Preservar base y preferencias. |
| 9.D.5.E | Preferencias de bootstrap, recall relevante, captura curada, checkpoints y resumen de cierre donde estén soportados; proponer uso según ruta y presupuesto, con consentimiento vigente para lectura, envío, guardado y recuperación. Context builder omite memoria no disponible/no aprobada. Composición de prompts por rol y capacidad efectiva (SystemPromptBuilder acotado si resulta necesario): mantener instrucciones de seguridad fijas, no inyectar datos históricos al system prompt, evitar instrucciones/tools de capacidades inactivas, preservar aislamiento del classifier. Evaluar direct/task/SDD/auto por separado; no prometer paridad sin pruebas. |
| 9.D.5.F | Mantenimiento desde Settings: comprobar actualizaciones, backup consistente, upgrade/migración autorizados y rollback compatible, diagnóstico, desactivar y desinstalar binario administrado. No tocar instalaciones externas ni bases referenciadas por otros proyectos/hosts; conservar memoria/backups por defecto. Eliminar datos es acción separada, explícita y confirmada. |
| 9.D.5.G | Tests de instalación firmada/fallos, integridad y seguridad, idempotencia, scopes, reactivación y context/prompt/toolset por ruta; piloto sobre candidato real con YTK compatible en tres plataformas soportadas. Validar sin memoria, con memoria, suspendida y reactivada en el mismo proyecto, así como fallo opcional/obligatorio, sesiones históricas y conservación de base. Documentar evidencia y actualizar matriz de preproducción. |

#### 9.D.5.A — Inventario inicial integrado (#75)

`src/components/catalog.ts` fija el candidato publicado v0.1.13 y los nombres exactos de artefactos para Linux x64, Windows x64 y macOS arm64. No usa latest ni permite instalar. La nota de ese release no contiene una huella de firma; no se establece confianza a partir del .pub descargado. Falta aprobar una raíz independiente y acreditar compatibilidad MCP/schema; no hay candidatos aprobados. `inspectYtkComponent` inspecciona solo metadata local del slot versionado, sin leer contenido del ejecutable ni ejecutar/descargar; rechaza enlaces finales, tipos inseguros, hardlinks y permisos POSIX inseguros en el slot. No escanea PATH. La selección externa solo proviene del registro de usuario válido y habilitado mediante preflight existente; con memoria deshabilitada no se lee el registro. Una coincidencia de ruta con el slot no acredita integridad ni versión. Doctor expone `ytkComponent`, Settings lo muestra en Agent Memory → registro. `observedVersion` es null y salud no verificada; siguen vigentes todos los gates. El inventario no modifica registro, configuración o base; tampoco verifica ACL Windows ni certifica seguridad frente a cambios concurrentes. Tests sintéticos y CI del PR #75 (47708625187) exitosos; piloto real pendiente. 9.D.5.A no se declara completo hasta confianza/compatibilidad; instalación, mantenimiento y probe corresponden a siguientes cortes.

#### 9.D.5.A — Verificación de releases (#76 integrado; CI 47709351469 verde)

`src/components/release-verifier.ts` implementa verificación offline del contrato de distribución de YTK v0.1.13 observado en el tag: manifiesto canónico UTF-8 con orden de campos de Go, firma Ed25519 (clave pública raw de 32 bytes y huella SHA-256 aprobada fuera de los activos), firma separada, checksum y hash del archivo. Limita manifiesto a 8 KiB y archivo a 64 MiB; rechaza firma efímera, claves alternativas aunque firmen correctamente, duplicados/campos adicionales, metadatos de versión/plataforma/formato/schema/protocolo diferentes y activos inconsistentes. Fixture sintético firmado con Go (clave de prueba pública, nunca válida para producción) y casos negativos de manipulación y targets. No se verifica estructura del archivo comprimido ni se extrae, descarga o ejecuta código. La huella es argumento interno del verificador, no preferencia de usuario/proyecto ni dato obtenido del paquete. No hay huella de distribución aprobada ni versión compatible acreditada: el catálogo y el resultado del verificador mantienen installationAllowed=false. No se cambia comportamiento de memoria existente. CI de este corte verde; aceptación real pendiente. La activación requiere raíz independiente, política de rotación/revocación y validación de compatibilidad; no se deduce de una firma válida.

#### 9.D.5.B.1 — Descarga verificada (#81 integrado; CI 47718047079 verde)

Transporte interno `src/components/release-download.ts`: fija el origen y nombre de los cinco activos a partir del catálogo; exige huella independiente antes de iniciar red. Descarga manifiesto/firma/clave/checksum y verifica firma y correspondencia antes de descargar el archivo grande; comprueba nuevamente metadata y digest final. HTTPS directo, sin credenciales o proxy configurado por Gear, TLS validado, sin descompresión HTTP, máximo tres redirects por activo solo a release-assets.githubusercontent.com u objects.githubusercontent.com, deadline total 120 s y cancelación. Limita cuerpos (manifest 8 KiB, firma 129 B, pub 65 B, checksum 512 B, archive 64 MiB), rechaza tamaño incorrecto, respuesta parcial/codificada y truncamiento; mensajes sin URL firmada. Proyecta fases metadata/archive/verified, no porcentaje inventado. Sin retries automáticos; eventual retry humano debe reiniciar la operación. Devuelve bytes en memoria, no escribe disco, no extrae, no ejecuta. Tests sintéticos de tres targets, secuencia, firma, digest, redirect, cancelación y límites de respuesta simulada. CI verde; no se ejecutó descarga real.

El transporte **no está conectado al CLI, Wizard o Settings**: v0.1.13 sigue candidato no aprobado, sin raíz de confianza distribuida ni compatibilidad acreditada. B.2: extracción estricta de un binario esperado, staging y publicación con lock, pruebas de archivos malformados y conflictos. B.3: UI y autorización de operación, progreso/cancelación/reintento y vínculo existente, solo tras disponer de versión aprobada y trust root. No se declara B completo por este corte.

#### 9.D.5.B.2 y B.3 — Extracción, publicación e interfaz (#82 integrado; CI 47719716578 verde)

Implementación interna `release-archive.ts` y `install.ts`, sin dependencias adicionales. Contrato de archivo basado en [empaquetador Go v0.1.13](https://github.com/lucasjaviluna/your-team-knowledge/blob/v0.1.13/native/ytk-memory/internal/release/release.go): un archivo regular exacto `ytk-memory` (USTAR + gzip) o `ytk-memory.exe` (ZIP Deflate con descriptor de Go); no se extraen rutas del archivo ni se preservan permisos del productor. Se verifican nombres, estructura, tamaño descomprimido (64 MiB), checksum TAR / CRC ZIP, entradas, padding y directorio local/central, y se rechazan traversal, enlaces, entradas adicionales, formato ambiguo o truncamiento. Subconjunto deliberadamente estrecho, no extractor universal; fixtures generados independientemente con Go. No se ha certificado compatibilidad de los archivos publicados reales.

El instalador exige release/fingerprint aprobados por el distribuidor (ninguno todavía), TTY y aprobación exacta del origen/target/destino. Antes de aprobar no escribe ni inicia red. Descarga y verifica mediante B.1, extrae en memoria, usa lock de directorio exclusivo en components/ytk-memory, staging privado de mismo filesystem y rename al slot versionado; escribe binario y recibo local de hashes con permisos restrictivos POSIX. No sobrescribe intencionalmente slots existentes ni elimina locks de otros procesos; cancela antes de publicar y limpia staging propio si conserva identidad. No promete aislamiento ante procesos del mismo usuario, ACL Windows, atomicidad frente a editores no cooperantes ni durabilidad frente a corte eléctrico. Un lock residual exige inspección manual. La extracción síncrona es acotada, no interrumpible en mitad de descompresión; se revisa cancelación antes de publicar.

Wizard finish F8 y Settings → Agent Memory → Instalar YTK Memory → install (omit por defecto) ejecutan el mismo comando `your-gear component install ytk-memory`, con resultado tipado y fases metadata/archive/verified/extracting/publishing; no se expone URL firmada ni se inicia un modelo. Enter en wizard permite continuar sin instalar; Settings permite omitir sin modificar preferencias. Fallo/bloqueo no impide uso sin memoria; una nueva selección reintenta explícitamente. No se instala desde solicitud LLM. **Instalación real permanece bloqueada** porque el catálogo no tiene versión compatible y raíz independiente aprobadas. No hay override desde UI, env o repo. El recibo no es prueba de confianza en futuras ejecuciones ni verificación de integridad persistente. Vincular un binario existente, inicializar/reusar base y escribir registro son acciones de 9.D.5.C; la UI informa esa separación, conserva registros existentes. No se activa memoria automáticamente. Tests de política, archivos Go sintéticos, staging, lock, colisión, cancelación y TUI; CI y prueba instalada reales pendientes.

#### 9.D.5.C.1 — Contrato nativo de almacenamiento (#83 y YTK #1 integrados)

Dependencia externa: [YTK PR #1](https://github.com/lucasjaviluna/your-team-knowledge/pull/1) implementa init y storage-doctor independientes del host. No usa setup pi ni modifica archivos del workspace, instrucciones o registros MCP. Contrato schema 1 con proyecto, ruta absoluta canónica y área explícitos; init --dry-run informa create/reuse, init --confirm --expect create|reuse exige la acción revisada, storage-doctor --json confirma esquema ready sin migración. Una base ausente cuando se pidió reuse se rechaza; una base previa no se reemplaza. Creación exclusiva usa migrador nativo de YTK en staging, no SQLite en Gear. Read-only no implica ausencia absoluta de sidecars ni prueba de integridad/propiedad de datos. Aún no existe release firmado aprobado con este contrato.

`src/components/storage-contract.ts` define argumentos fijos, validación acotada de respuesta JSON y orquestación interna preview → aprobación → confirm → doctor. Hay consentimiento previo al primer proceso; el puerto assertCurrent debe revalidar identidad del binario y selección, registro/política/lock antes y después de operaciones. La respuesta debe coincidir exactamente en schema/operación/estado/proyecto/ruta/área; no cambia de create a reuse ni viceversa, no reintenta automáticamente. Resultado ready-for-registry-review no registra ni activa. Tests sintéticos de contrato, aprobación, divergencia, cancelación y fallo posterior a creación. No se conecta aún un subprocess real ni se escribe memory.json; no se concede permiso por este módulo.

C.2: validar release y huellas independientes de binario, integrar adapter con timeout/salida limitada y cancelación, selección explícita y reutilización de entrada existente, snapshot, lock de workspace y commit de registro autorizado sin sobrescribir otros proyectos. C.3: Wizard/Settings para vincular/crear/reusar y probe MCP separado. Mantener bloqueo de producción hasta versión firmada y compatibilidad real. No se declara C completo.

#### 9.D.5.C.2/C.3 — Registro y conexión explícita (#84 y YTK #2 integrados)

#83 y YTK #1 integrados, CI 47721061610 y 47720977288 verdes. Al revisar el consumidor se detectó que el MCP YTK exige config local y hereda área. [YTK PR #2](https://github.com/lucasjaviluna/your-team-knowledge/pull/2) agrega `mcp --standalone` optativo con proyecto/base/área explícitos, sin descubrimiento de config o entorno, schema ready previo y SQLite mode=rw (no recrea archivo desaparecido). El modo anterior se conserva. v0.1.13 no incluye estos contratos; no hay release nuevo aprobado ni huella de distribución independiente. No se cambia el catálogo v0.1.13 por suposición.

Gear: `storage-native.ts` requiere pin de hash SHA-256 de binario y plataforma/versión revisados independientemente (sin valor productivo todavía), revalida lectura acotada y metadata, ejecuta argv fijo sin shell, maxBuffer 16 KiB y 60 s, sin reintento. `memory-registration.ts` permite seleccionar binario administrado o externo de igual digest aprobado, crear o reusar explícitamente, proyecto/área, ruta absoluta con padre existente; propone base nueva en directorio de usuario con hash de workspace. Si ya hay registro conserva scope y binario, solo reutiliza y agrega standalone tras confirmar; no cambia binario ni repara ni recrea base faltante. Requiere política habilitada; no la modifica. Gate de consulta, confirmación exacta y tercero de registro. Revalida binario, snapshot de registro, política y la identidad del padre/base; lock workspace y lock de registry, temporal fsync + publicación exclusiva o reemplazo del snapshot. Preserva otras entradas. Si se creó DB y se rechazó/falló el registro, la DB queda para reutilización explícita; no rollback destructivo ni replay. El nuevo campo opcional standalone:true es compatible con entradas antiguas; el adaptador MCP verifica pin en nuevos registros y agrega flag solo a estos. Las entradas legacy mantienen su flujo y confianza existente.

Wizard finish F9 configura; Settings → Agent Memory → Configurar YTK del workspace → configure / probe / omit. Los prompts de selección y gates usan la interfaz existente; no se copia configuración Pi ni archivos del repo. Probe separado, sin modelo ni llamadas a tools de memoria, reutiliza el ciclo MCP y no guarda salud ni concede autorización para tareas posteriores. Si memoria está denegada, no lee registro ni inicia procesos. Registro correcto no implica conector iniciado, ni habilitación automática de políticas. El bloqueo de producción se mantiene antes de pedir datos o iniciar procesos mientras no haya pin/contrato aprobado; tests con puertos sintéticos no prueban binario real.

Límites: revalidaciones y locks cooperativos, sin aislamiento ante atacante del mismo usuario, no certifican ACL Windows o durabilidad frente a corte eléctrico; execFile timeout/cancel no prueba reversión ni ausencia de descendientes; revisar estado ante errores. No se certifica integridad completa o exclusividad de datos por schema ready. El release nuevo firmado, aprobación independiente del pin y piloto de instalación/registro/probe en tres sistemas son requisitos pendientes; no marcar C aceptado. Integración de cambio de binario y actualización corresponde a F. D implementará control efectivo global/workspace y suspensión/reactivación sin recrear DB. E resolverá composición por capacidad.

#### 9.D.5.D — Suspensión y reactivación (#85 integrado)

#84 y YTK #2 integrados, CI 47724801213 y 47724214829 verdes. Política schema 1 de usuario `connectors.json`: conserva `memory` global y agrega mapa opcional `memoryWorkspaces` (SHA-256 de realpath del workspace, lowercase Windows, mismo criterio del lock). Global false siempre gana; local false suspende solo ese workspace; on o inherit local no levantan un global false. Ausencia de mapa conserva comportamiento anterior. No se lee política de archivos del proyecto, no se incluye ruta de otros proyectos en Doctor. Settings → Agent Memory distingue Memoria global y Memoria de este workspace; muestra preferencia almacenada, estado efectivo y global-deny. CLI `config connector memory on|off|--inherit --workspace` usa solo cwd, gate y escritura de preferencias existente, sin escritura en memory.json, base, binario o archivos del proyecto. La suspensión no necesita que el registro exista o sea válido; no se fuerza reparación. Reactivar conserva identidad y rutas y sigue requiriendo elegibilidad/registro/trust y gates de cada uso.

Preflight y lectura de registro comparten política efectiva; deny antes de leer memory.json. Registro y probe nuevos también comprueban política. Las rutas de recall/bootstrap, comandos de memoria, captura, checkpoint/recovery y diagnóstico pasan por esta resolución. Los gates y nuevas operaciones vuelven a comprobar configuración, se rechazan respuestas si cambió el alcance y no se publica referencia de checkpoint revocado antes del readback. Se cierra el transporte incluso si memoria se suspende; no se solicita finish si denegado/degradado, posible sesión previa incompleta para reconciliación. No se pretende rollback de operaciones ya iniciadas, revocación instantánea de procesos externos, revocación de información previamente enviada al modelo, ni aislamiento ante procesos del mismo usuario. TUI no edita settings con ejecución activa; efectos a siguiente solicitud sin reinicio. Una revocación externa observada durante la ejecución impide operaciones posteriores en los límites comprobados, no cancela una llamada en vuelo. No activar recall automático ni cambiar prompts en D; E lo resolverá. La nueva instalación/registro sigue bloqueada por release/pin independiente no aprobado.

Pruebas sintéticas de dos workspaces, precedencia global, reactivación con mismo archivo/identidad y registro, herencia, rechazo, política inválida, registro corrupto no leído bajo deny, cero inicio/consulta en rutas suspendidas, revocación durante gate y checkpoint. CI y piloto real pendientes.

#### 9.D.5.E — Composición efectiva por rol y capacidades (en revisión)

#85 integrado, CI 47726931123 verde. `capability-composition.ts`: reglas de seguridad base estables, fragmentos constantes de memoria técnica/documentos sintéticos solo cuando existe snapshot revisado del rol permitido; no interpola registros históricos, scope, rutas, URLs o texto del usuario al system prompt. El planner base no contiene reglas específicas de memoria o RAG cuando no hay contribución. El loader Pi 1.6.0 usa overrides para no incorporar APPEND_SYSTEM.md ambiente; direct además deja que Pi construya el prompt base por defecto, no carga un SYSTEM.md ambiente. Skills/MCP explícitos conservan su selección y gates; no se añade ningún tool YTK al LLM. Classifier/executor/verifier no reciben el snapshot ni fragmentos específicos; executor recibe plan aprobado/contexto local, que puede reflejar indicios históricos ya revisados, no la memoria cruda. Recovery asistido previo es selección humana de un objetivo histórico (no recall automático al classifier). La desactivación no puede retirar datos ya divulgados, ni impedir que el usuario los vuelva a escribir o autorice explícitamente lectura por herramientas generales.

Preferencias user-only `memoryBootstrap` y `memoryCheckpoints` en connectors.json, default false, on/off/inherit; solo ofrecen operaciones, global/workspace deny precede y configuración elegible requerida, no concede autorización. Settings Agent Memory muestra estado efectivo, almacenado, origen, y acción Guardar nota técnica (tipo/título/contenido escritos por usuario, preview y readback existentes, sin modelo ni extracción automática). No cambia el registro ni activa por sí solo la memoria. Se aplica a próxima solicitud. Bootstrap enumera hasta 8 candidatos del alcance; ranking local de la solicitud (no enviar prompt a YTK), hasta 3 entradas/6000 bytes con límites de contexto. Consentimiento separado de inicio y disclosure; snapshot sin checkpoints y con conflictos/fechas filtrados. Recall explícito sigue disponible y prevalece sobre bootstrap ofrecido. RAG explícito conserva exclusión mutua; no se activa automáticamente. Toolsets y permisos no se amplían.

- Direct efímero: opt-in ofrece bootstrap y disclosure para el agente directo, agrega campo memoryRecall al request JSON y fragmento constante al prompt solo con snapshot aprobado. No se ofrece a --persist/--continue ni a no interactivo, no guarda checkpoints. Revalida scope antes de prompt, conserva herramientas direct/MCP explícito y limpieza. Sin contribución conserva request literal.
- Task/plan: después de route/local context review ofrece bootstrap o recall explícito, usa presupuesto restante; planner recibe snapshot aprobado y fragmento correspondiente, plan ligado a inputDigest y revalidado antes de ejecución. Preferencia checkpoints propone sesión tras aprobar plan task con journal local; plan-only no guarda. --memory explícito conserva semántica previa. TUI task/plan acepta --recall, --bootstrap, --context-budget, --context-only; task también --memory; orden canónico. Para baseline de evaluación mantener oferta bootstrap off; environmentDigest incluye versión del esquema de composición (fragmentos dependientes del tratamiento).
- SDD run/plan: tras revisión de artefactos/contexto, ofrece bootstrap con presupuesto restante, disclosure exacto del payload SDD incluye memoria y su digest de entrada. Se revalida scope y fuente antes/después de planner y antes de ejecución, trace/evidencia siguen vinculados, executor no recibe entradas históricas. SDD run puede ofrecer checkpoints de plan, ejecución, revisión histórica, con gate separado; plan-only no guarda. No convertir recuperación SDD a task; continúa revisión explícita del change. El cierre de sesiones y los resúmenes de estado usan las operaciones/checkpoints ya aprobados, no auto-captura de conversaciones ni un nuevo resumen generado por modelo.
- Auto: clasifica sin snapshot y aplica el comportamiento de la ruta elegida (direct/task/SDD) solo después de revisión humana de ruta; no fallback, sin flags implícitos de ejecución. Preferencias de usuario se resuelven de nuevo en cada invocación/delegación.

Diagnóstico/telemetría de recall y bootstrap: estado, conteo, bytes, digest; no nuevos payloads crudos persistidos por el harness. Las notas aprobadas o planes/resultados derivados pueden contener información histórica; el envío no es revocable. Rechazo/unavailable opcional continúa sin contexto; cambios de scope tras aprobación invalidan ejecución en vez de reutilizar una decisión obsoleta. No se agregan herramientas de memoria para agentes ni se cambia sistema de aprobación de archivos/pruebas. La composición es un mecanismo acotado para nuevas contribuciones, no un framework genérico de plugins ni activación automática de otros MCP/RAG.

Tests agregados: matriz de oferta por ruta/deny/reactivación/persistencia, payload directo, composición sin registros en prompt, SDK Pi real con modelo simulado y roles aislados, digest/disclosure SDD y revocación, flags y acciones TUI. CI, uso de modelos reales, nueva versión firmada de YTK y piloto G pendientes. No se acredita paridad operacional real por pruebas sintéticas.

#### Component Manager: distribución y confianza

Propuesta de ruta administrada (adaptada a plataforma): `~/.your-gear/components/ytk-memory/<version>/ytk-memory[.exe]`, junto a metadata de instalación y manifiesto. Una instalación de binario puede servir a varios workspaces; cada registro conserva identidad/ruta de base propias. No asumir sincronización ni compartir bases entre proyectos. No guardar bases dentro del directorio versionado del binario.

El catálogo debe fijar una versión o rango probado y fuente aprobada, plataforma, contrato MCP/schema y clave pública o huella confiable obtenida independientemente del paquete. No ejecutar el binario descargado para verificar su propia firma; usar verificador confiable previo (contrato y formato de manifiesto YTK, Ed25519 y SHA-256), comprobar firma del manifiesto, digest/tamaño del artefacto y metadata esperada. No confiar en .pub recibida junto al paquete como raíz de confianza, ni usar latest implícitamente. Contemplar rotación y revocación de claves y versiones; si no hay confianza establecida, bloquear instalación gestionada. Selección explícita de binario existente no sustituye validación de confianza/compatibilidad.

Descarga HTTPS acotada y cancelable, fuente/redirects permitidos, staging privado, archivos de tamaño limitado, extracción sin traversal, enlaces ni entradas inesperadas, permisos seguros, publicación atómica y lock de instalación. Validar versión/contrato solo después de verificar integridad y procedencia; no activar si falla diagnóstico. No instalar silenciosamente desde scripts del proyecto ni ante una solicitud del modelo. No requerir red durante uso normal de memoria local. Para plataformas no soportadas, ofrecer opción existente compatible aprobada o continuar sin memoria; no prometer binarios no publicados.

#### Arquitectura y experiencia desde la TUI

```mermaid
flowchart TD
  U["First Run Wizard / Settings: Agent Memory"] --> P{"Instalar, vincular o continuar sin memoria"}
  P -->|Instalar| C["Component Manager: catálogo, descarga y firma"]
  P -->|Vincular| V["Validar binario existente"]
  C --> I["Binario verificado"]
  V --> I
  I --> N["YTK init / doctor de almacenamiento"]
  N --> R["Registro de usuario por workspace"]
  R --> G["Connector Manager: política y probe aprobado"]
  G --> M["MemoryProvider / adaptador MCP stdio"]
  M --> D["YTK: base SQLite del proyecto"]
  P -->|Omitir| O["Gear sin memoria"]
  G --> A["Capacidades efectivas de próxima tarea"]
  A --> B["Context builder / sesiones por rol"]
```

El wizard ofrece instalar automáticamente (con revisión de origen, versión y efectos), vincular binario existente, o saltar el paso. Se puede volver desde Settings. Agent Memory muestra versión, origen administrado/externo, proyecto, estado de instalación/configuración/elegibilidad/salud (última comprobación, no inferir conexión viva) y preferencias. Acciones separadas: activar, suspender, diagnóstico/probe autorizado, explorar memoria solo si habilitada, actualización, backup y desinstalación. No consultar YTK solo para mostrar contadores cuando está deshabilitado; si se muestra un valor previo debe marcarse histórico/no actualizado.

#### Estados, recarga y conservación de memoria

| Acción | Binario | Configuración de proyecto | Base SQLite | Efecto en nuevas tareas |
|---|---|---|---|---|
| Instalar y configurar | instalar o vincular | crear/reusar con aprobación | crear solo por init explícito o reusar | habilitar tras validar |
| Desactivar | conservar | conservar, cambiar solo flag | conservar, sin abrir desde Gear | no recall, captura, checkpoints ni nuevas sesiones de YTK |
| Reactivar | reusar | reusar identidad, ruta y preferencias | misma base, validar disponibilidad | recuperar capacidad según consentimiento |
| Actualizar | activar versión verificada | conservar | backup y migración explícita si necesaria | nueva versión tras cleanup |
| Desinstalar | retirar solo binario administrado sin referencias activas | desregistrar selección tras revisión | conservar por defecto | capacidad no disponible |

```mermaid
stateDiagram-v2
  [*] --> NoInstalado
  NoInstalado --> Configurado: instalar/vincular e inicializar
  Configurado --> Habilitado: aprobar y verificar
  Habilitado --> Suspendido: desactivar
  Suspendido --> Habilitado: reactivar y revalidar
  Habilitado --> Suspendido: fallo o incompatibilidad
  Suspendido --> NoInstalado: desinstalación autorizada
```

- Desactivación global y por workspace independientes; deny global prevalece sobre on local. Configuración ejecutable y confianza siguen en ámbito de usuario; un repo no puede reactivar un conector denegado. Mantener preferencias de comportamiento al suspender. La memoria puede cambiar por otros hosts externos; la promesa de no leer/escribir se refiere al harness, no a controlar procesos ajenos.
- La TUI actual crea una invocación nueva por solicitud y no admite edición de preferencias durante un run. Mantener esta frontera: cambios de UI en reposo, o intención diferida visible hasta terminar/cerrar recursos. No cambiar proveedor, modelo, tools, conexión o prompts en mitad de la tarea. Si política/configuración se revoca o altera externamente, revalidar antes de operaciones sensibles y degradar/cancelar conforme a reglas existentes; el snapshot no es autorización permanente. Ante cleanup incierto, bloquear cambios destructivos y guiar reconciliación. Considerar otras instancias de Gear y otros consumidores YTK al actualizar/desinstalar.
- Reactivar no reinstala ni crea una base nueva si binario, identidad y ruta siguen válidos. No requiere wizard completo, nuevo login ni reload de Pi. Si proyecto se movió, versión incompatible, base ausente/dañada o binario no disponible, mostrar causa y reparación explícita; no reconfigurar a ciegas. Las tareas realizadas en el intervalo deshabilitado no se ingieren retroactivamente.
- Si un conector es opcional, mostrar degradación y seguir sin él cuando sea seguro. Si es requerido por el contrato aprobado, bloquear o pedir alternativa explícita. No reutilizar approvals ni atribuir éxito a memoria histórica.

#### System prompt, context builder y herramientas

La memoria es administrada por el harness. El modelo no requiere conocer YTK, su ejecutable, esquema ni protocolo MCP. El prompt base del Planner ya contiene una cláusula condicional de seguridad y planningInput incorpora memoryRecall solo si hay snapshot aprobado. Deshabilitar memoria no exige eliminar esa regla ni modificar el prompt base. No convertir recuerdos en instrucciones privilegiadas, ni exponer automáticamente las seis operaciones como tools de Pi.

Para la evolución multi-conector, evaluar composición determinista de prompts por rol (un builder pequeño, no motor genérico de plantillas): base estable, secciones adicionales únicamente por capacidades seleccionadas, disponibles y permitidas en esa sesión. Se conserva siempre la política de seguridad, incluso frente a contexto no confiable; las secciones nunca conceden permisos. El context builder agrega evidencia histórica separada y acotada solo con consentimiento. El conjunto de tools y gates se deriva de las mismas capacidades efectivas, no de texto del modelo. No incorporar memoria al classifier ni ampliar herramientas/autoridad de planner/verifier por este cambio.

```mermaid
flowchart LR
  S["Snapshot de configuración y ruta"] --> R["Resolución de capacidades y política"]
  R --> P["Prompt base + secciones aplicables"]
  R --> T["Toolset permitido"]
  R --> C["Contexto actual"]
  R -->|YTK habilitado + autorizado| Y["Recall acotado y revisado"]
  Y --> C
  P --> L["Nueva sesión del rol"]
  C --> L
  T --> L
```

Con YTK deshabilitado, omitir memoryRecall, no iniciar su MCP, no registrar tools ni agregar instrucciones operativas de memoria. Con YTK activo pero recall rechazado/no disponible, tampoco enviar recuerdos. La diferencia de tokens debe medirse, no prometer ahorro: la cláusula condicional actual es pequeña y memoria puede agregar contexto aunque ayude a reducir retrabajo. Conservar provenance, límites y aprobaciones del Hito 7; no guardar memoria automáticamente sin política y consentimiento definidos.

Desactivar YTK no borra sesiones persistidas, journals, checkpoints, archivos de proyecto ni datos ya enviados al modelo. Una sesión anterior, un plan o un archivo puede contener conocimiento histórico; para probar ausencia de memoria usar sesión nueva, contexto controlado, sin recuperación de artefactos previos ni MCP externo que proporcione YTK. No prometer olvido retroactivo. Recuperación de workflows con memoria suspendida debe ofrecer ruta manual segura, no recrear datos ni restaurar permisos.

#### Evidencia de aceptación desde el ejecutable

- Perfil limpio sin YTK: elegir omitir y completar tarea; elegir instalación en otro perfil; cancelar, simular descarga corrupta/firma no confiable, fallo de red y plataforma no soportada; comprobar no ejecución del artefacto y recuperación sin memoria.
- Instalar versión aprobada, inicializar workspace, reabrir wizard y comprobar idempotencia; vincular instalación existente sin sobrescribirla. Probar dos repositorios con bases distintas, mismos binarios, sin lectura cruzada.
- Ejecutar task con memoria autorizada, guardar decisión sintética verificable y checkpoint; verificar mediante UI/evidencia local de YTK. Desactivar en Settings, ejecutar nuevas tareas sin memoria, verificar cero inicios/llamadas YTK atribuibles a Gear y ausencia de memoryRecall/tools en request instrumentado sin datos sensibles. Comprobar misma base/config y que no se añadieron memorias. Reactivar, recuperar decisión anterior (si vigente), sin reinstalar/configurar ni reiniciar Gear, y demostrar persistencia tras cerrar/reabrir.
- Comprobar denegación global frente a on local, rechazo de consentimientos, configuración alterada, base ausente y fallo de cierre. Comparar sesión nueva frente a continuación histórica, sin pretender borrar el historial. Verificar roles y rutas direct/task/SDD/auto soportadas, baseline sin memoria y con memoria, calidad de resultados, tiempos, tokens reportados/desconocidos, uso de conectores y gates; no tratar consumo SDK como coste facturado.
- Probar backup/actualización/rollback/desinstalación con base descartable, datos conservados, sin afectar otro proyecto/host ni borrar datos por omisión. Registrar versiones exactas Gear/YTK, origen/resultado de firma, OS/arquitectura/terminal, configuración no sensible, resultados PASS/FAIL/BLOCKED y referencias protegidas. No adjuntar prompts, secretos ni base real. Integrar casos en 9.D.9 y gate de readiness; CI sintético no equivale a aceptación humana.

**Dependencias y límites:** A/B pueden avanzar con releases firmados compatibles y fixtures; C y el piloto end-to-end dependen del contrato nativo y release de YTK. D/E reutilizan el servicio de configuración de 9.D.1, UI 9.D.2/3 y políticas existentes de hitos 5/7; coordinar ámbito de 9.D.8. F exige contrato de migración/backup de YTK. G y 9.D.9 cierran la evidencia antes del release productivo. No añadir instaladores automáticos de otros componentes sin caso real; MCP/RAG/SDD conservan el alcance de configuración acordado y RAG productivo sigue bloqueado. Inventario inicial 9.D.5.A integrado; verificador en revisión. Confianza real, compatibilidad e instalación/mantenimiento restantes no se han acreditado.

### Aceptación operativa y dependencia con Hito 10

El criterio de producto es una experiencia de instalación y uso real: perfil limpio, abrir ejecutable, completar wizard (o cancelar/reabrir), seleccionar autenticación autorizada, modelos y conectores, configurar consumo/telemetría, reiniciar y verificar persistencia/origen, cambiar ámbito y restaurar, comprobar fallos y rechazos seguros. Ejecutar tareas reales equivalentes con y sin SDD, revisar tiempos, tokens reportados/desconocidos, resultado, gates y evidencia, y verificar que la configuración efectiva coincide con la seleccionada. Registrar candidato/commit, OS/terminal, modelo por rol, configuración no sensible, pasos de interfaz, resultado PASS/FAIL/BLOCKED y referencias privadas; no adjuntar credenciales ni logs crudos.

No se exige configurar controles internos de seguridad como preferencias desactivables. Las excepciones por limitación externa deben estar justificadas y guiadas desde la TUI. Los tests de unidad/CI son necesarios pero no sustituyen la experiencia de usuario real. El Hito 9.D debe implementarse antes de generar el candidato destinado al piloto integral de preproducción; su aceptación real forma parte de ese piloto y bloquea la decisión de producción de 10.C.4. Se permiten builds de desarrollo y pruebas focalizadas antes de 9.D. La entrega de 9.D.9 debe actualizar matriz/checklist ejecutable de readiness y guía pre-production si existe; esta decisión documental no modifica el gate ejecutable ni acredita resultados.

**Estado:** plan aprobado; 9.D.1 integrado (PR #66/#67; CI PR #67 exitoso); 9.D.2 integrado (#68/#69); 9.D.3.A integrado (#70); selección de modo 9.D.3.B integrada (#71); almacén Linux integrado (#72); Credential Store multiplataforma integrado (#73; CI nativo verde); 9.D.4 integrado (PR #74; CI verde); resto de onboarding y 9.D.5–9.D.9 pendientes de implementación/aceptación. No se genera/publica un release.

#### 9.D.5.F.1 — Diagnóstico de mantenimiento (en revisión)

Sobre E (PR #86, CI 47734293948 verde, pendiente de merge al iniciar este corte), `src/components/maintenance.ts` inspecciona exclusivamente el slot administrado del candidato fijo de catálogo. Doctor informa `ytkMaintenance` y Settings → Agent Memory → registro proyecta el estado del recibo. El recibo debe ser un archivo regular, de un solo enlace, máximo 4096 bytes, schema/target/nombre/hashes esperados; se compara SHA-256 local del binario (máximo 64 MiB, lectura en bloques) con el recibo. Revalidación de identidad/metadata de archivos y directorios; no es protección frente a un proceso del mismo usuario ni una prueba de firma. Estados: not-applicable, missing-receipt, invalid, drift y matches-untrusted-receipt. No expone hashes, contenido ni rutas adicionales. El inventario anterior sigue siendo metadata-only; el nuevo diagnóstico separado puede leer el binario administrado incluso con memoria suspendida, pero no lee registro adicional, base, binario externo ni inicia YTK. Coincidencia de recibo local mutable no establece confianza; updates=not-checked y mutationAllowed=false. No descarga, modifica, repara ni desinstala.

F.2: definir/verificar contrato YTK de backup consistente (incluye WAL y concurrencia mediante API nativa; no copiar SQLite activo), previsualización, autorización y restaurabilidad. F.3: actualización/rollback con release/pin independiente por target, compatibilidad de esquema y backup comprobado, bloqueo y revalidación de referencias; no migrar automáticamente. F.4: retiro no destructivo de binario administrado, verificación de todas las referencias incluso suspendidas bajo acción explícita separada; si no se puede comprobar ausencia de uso, bloquear. No borrar bases/backups ni instalaciones externas. Verificar contratos en YTK antes de implementarlos. Aceptación F/G y confianza compatible pendientes; no se ejecutó piloto real.

#### 9.D.5.F.2–F.4 — Mantenimiento administrado (en revisión)

**F.2:** [YTK PR #3](https://github.com/lucasjaviluna/your-team-knowledge/pull/3) agrega storage-backup host-independent: SQLite mode=ro sin migraciones, VACUUM INTO (snapshot completo, puede incluir otros proyectos), schema y quick_check en staging privado y publicación exclusiva. El contrato requiere --confirm, --json y source/destination/project/area exactos; no usa config de host. Gear solo invoca desde registro standalone y binario pinneado, con elegibilidad, lock de workspace, gate de snapshot completo, revalidación de registro y archivos, respuesta exacta y no replay. Snapshots bajo ytk-backups/<hash workspace>/backup-UUID.sqlite; list-backups lista nombres, no garantiza integridad; restore selecciona un backup y crea restore-UUID.sqlite sin cambiar DB activa/registro ni borrar archivos. Si hay fallo después de publicar, conservar para inspección manual. No recuperar DB registrada ausente por este flujo; no realizar restore en sitio.

**F.3:** catálogo/verificador/transporte/instalación admiten versión semver explícita; solo pins de distribución y binario revisados independientemente por distribuidor, no de env ni recibo. Check-updates informa versiones aprobadas del catálogo local (no consulta remoto). Update/rollback seleccionan dirección y versión explícita, solo desde binario administrado con recibo y pin, instalan destino por flujo verificado si falta, conservan ambos slots. Backup previo obligatorio, gate separado para storage-doctor read-only de ambos binarios contra DB actual, y gate final para sustituir únicamente command del registro del workspace con lock y revalidación. El esquema debe ser compatible con ambos; no se migra ni se revierte contenido. Un fallo conserva backup/destino si fueron publicados. Runtime standalone acepta los pins aprobados; la lista de producción permanece vacía. Migraciones entre esquemas incompatibles, rollback de datos, actualización remota del catálogo/trust, y certificación real pendientes; no introducir migración en sitio ni cambiar base compartida automáticamente.

**F.4:** uninstall retira (rename a .retired-VERSION-UUID) solo slot administrado verificado de exactamente binario y recibo, previa confirmación; locks de instalación y registro; todas las entradas de Gear incluidas suspendidas, rutas canónicas y DB dentro del slot protegen referencias, registros ilegibles bloquean. No borra archivos, datos, backups, preferencias ni instalaciones externas. No prueba ausencia de otros hosts/procesos: el usuario debe confirmar; si hay dudas no retirar. Un registro referenciado exige una desvinculación o transición explícita previa; no se repara/borra registro automáticamente. No se afirma desinstalación definitiva ni limpieza automática.

Settings → Agent Memory → Mantenimiento YTK, omit por defecto; acciones check-updates, backup, list-backups, restore, update, rollback, uninstall, compartidas con CLI component ACTION ytk-memory. Gates y resultado tipado; no herramientas del modelo ni telemetría de contenido. Tests sintéticos de backup/list/restore, rechazo, política, modificación de registro, transición de dos pins, esquema incompatible, rollback, referencias suspendidas, retiro y TUI. Sin ejecución local de suites ni release real. Locks cooperativos, sin garantías frente a mismo usuario, otros hosts, ACL Windows o durabilidad ante apagado; snapshot no congela otros escritores. F sigue abierto por migración y aceptación real; G incluye matriz multiplataforma con release firmado compatible, huellas aprobadas, piloto instalado y conservación de datos.

#### 9.D.5.F.3 — Migración aislada y recuperación (incremento posterior a #88)

- `component migrate-copy ytk-memory` y Settings → Agent Memory → Mantenimiento YTK: se selecciona versión administrada superior cuya pin independiente declara `migrationFrom` incluyendo versión actual aprobada. No se infiere compatibilidad del semver ni de recibos. Destino existente se verifica o se instala por flujo firmado. Backup nativo previo con binario de origen; gate explícito de migración de snapshot completo. El binario destino ejecuta `storage-migrate-copy` únicamente sobre backup a archivo nuevo `migrated-UUID.sqlite`; verifica contrato exacto, no reemplazo y doctor de destino. Original, backup y registro permanecen intactos. Puede haber otras escrituras en DB original después del snapshot; no se activa copia automáticamente. No replay de operaciones inciertas. No se promete downgrade de esquema ni migración arbitraria. Contrato nativo en [YTK #4](https://github.com/lucasjaviluna/your-team-knowledge/pull/4).
- `list-backups` y `restore` leen metadata de registro standalone con política activa, pin y scope validados aun si la DB original falta. Restore mantiene aprobación, copia exclusiva y no reescribe ni recrea la DB ausente. Runtime `readMemoryConfig` continúa exigiendo ambos archivos; no arranca MCP. No se vincula una copia restaurada automáticamente. Se requiere binario registrado compatible disponible; no se pretende recuperar toda instalación perdida.
- Tests: ruta forward aprobada/no aprobada, backup como único origen de migración, doctor de destino inválido, DB compartida y registro preservados, restauración con DB activa ausente, política deny y elección TUI. CI pendiente para este corte. Pendiente autorización explícita de activación/revinculación y estrategia de reconciliación de escrituras posteriores al snapshot y uso compartido, retiro referenciado y release firmado/pins reales. F y G no cerrados.

#### 9.D.5.F — Cierre funcional del ciclo de mantenimiento

**Estado de implementación:** #88/#89 de Gear y #3/#4 de YTK integrados con CI verde. Este corte completa las acciones conservadoras de ciclo de vida; pendiente CI/merge del PR actual. La aceptación operativa de releases firmados y plataformas es G. No se marca G ni producción como validados.

| Acción | Contrato |
| --- | --- |
| check-updates | Catálogo local; con pin de distribución para última versión aprobada y consentimiento, comprueba exclusivamente los cuatro assets de metadata y su firma. No consulta latest ni descarga el archivo ejecutable ni garantiza su disponibilidad. |
| backup / list-backups / restore | Snapshot nativo completo consistente; inventario y restore-to-new-file aun sin base activa. No activa ni recrea archivos perdidos. |
| update / rollback | Cambio entre binarios compatibles, backup previo, ambos doctors y aprobación de cambio de registro. |
| migrate-copy | Copia migrada aislada, origen aprobado, no cambio de registro. |
| migrate-activate | Migración fresca desde estado actual, no reutiliza copia antigua; backup, doctor, aprobación de cutover y switch atómico de registro a nuevo archivo. |
| activate-copy | Selecciona restore/migrated del workspace y pin de destino compatible; clona a archivo activo nuevo y valida doctor; aprobación explícita de retroceso histórico. |
| rollback-data | Selecciona backup y versión igual o anterior aprobada compatible; crea copia activa nueva y conserva base actual y backup de seguridad. |
| detach / reattach | Desvincula solo el registro del workspace con intención archivada, incluso suspendido, sin ejecutar YTK. Revincula selección anterior únicamente con política activa, pin aprobado, DB existente, doctor y consentimiento; si el binario administrado falta y existe distribución aprobada, reinstala la versión exacta con gate separado. Nunca sustituye registro existente. |
| uninstall | Retira el slot administrado verificado cuando no tenga referencias; detach permite liberar la referencia. Conserva datos/archivos y no toca instalaciones externas; no purga automática. |

**Reconciliación conservadora:** antes de migrate-activate/activate-copy/rollback-data detener todos los escritores Gear y otros hosts. El operador debe confirmar ausencia de escritores externos (no verificable por Gear); no se eliminan sidecars. Se exige ruta canónica, archivo regular único, ausencia de WAL/SHM/journal y huella SHA-256 con identidad, tamaño, mtime/ctime estable (máx. 256 MiB por archivo para cutover; por encima, procedimiento manual). Revalidar antes/después de operaciones, aprobaciones y publicación. Locks de workspace/registry coordinan Gear; no congelan otros procesos. Si detecta cambio, cancelar sin cambiar registro: repetir migrate-activate desde una copia fresca incorpora las escrituras actuales; no mezclar snapshots divergentes. Bloquear si otro workspace registrado, incluso suspendido, comparte origen/copia/destino, o referencias ambiguas. Bases compartidas externas requieren coordinación humana. Una recuperación histórica exige aceptar explícitamente que los cambios posteriores no estarán en la nueva DB activa: se mantienen en original y backup de seguridad; no se destruyen. Si falta original no se crea backup actual; si existe pero no puede validarse/respaldarse, bloquear. No promete reconciliación semántica automática, exclusión de procesos no cooperativos, recuperación física ni downgrade de esquema. La procedencia/alcance de snapshots históricos se confirma manualmente; doctor verifica esquema, no pertenencia de datos a un proyecto.

**Reconciliación tras interrupción:** intenciones JSON privadas y exclusivas en ytk-maintenance-history, con workspace, before, after y ruta de backup/copia cuando corresponda; no contienen memorias. Persistir antes de publicar registro. Son intención, no prueba de commit. Consultar memory.json actual y las bases/paths; si coincide before, no aplicado; si coincide after, publicado; si diverge, revisión manual. No reejecutar automáticamente, no borrar copias inciertas. Activos nuevos se nombran active-UUID.sqlite y no se enumeran como snapshots. TUI muestra resultado y ruta de intención. Reattach usa únicamente intención detach del workspace elegido y verifica nuevo binario/DB, nunca convierte una intención en permiso de ejecución por sí misma. Verificar el hash independiente de binario antes de publicar una distribución de transición/reinstalación.

**Aceptación automatizada prevista:** rutas forward permitidas/rechazadas, fuente modificada durante migración, sidecars, registro compartido, cutover fresco, rollback que conserva escrituras posteriores, activación con base perdida y confirmación rechazada, detach suspendido/ocupado y preservación de otros registros, reattach del mismo workspace y rechazo de otro, metadata firmada sin archivo y mismatch de pin del binario. CI del PR actual es la evidencia pendiente, sin ejecución local completa. **G:** release compatible firmado y raíz de confianza aprobada independientemente, digest de binarios y rutas de migración aprobadas, Linux/Windows/macOS instalados, piloto real de usuarios y fallos/recuperación. No habilitar operaciones productivas ni marcar aceptación sin esa evidencia.

#### 9.D.5.G — Evidencia automática con binarios nativos y aceptación humana

F integrado (#90, CI 47746450803 verde). Job native-component construye YTK desde commit exacto a2f5d263d7370c5f251348c1bf2168186f2a3030, firma dos paquetes de fixture con clave descartable y verifica/extracción/publicación local vía servicios del tarball Gear instalado. SQLite y MCP reales: registro, sesión y recuperación, scope, suspensión/reactivación, backup/restore, update/rollback, migración aislada, cutover sobre DB de fixture elegible, rollback histórico, detach/reattach y retiro protegido. No credenciales de modelo ni releases públicos; transporte de assets local y pins internos inyectados para integración, no cambios en política de confianza productiva. Las dos etiquetas empaquetan el mismo código y no acreditan cambios históricos de esquema. CI del PR pendiente; exigir tres targets soportados, no skip.

Guía [Component Manager acceptance](../component-manager-acceptance.md) define preparación de releases firmados y pins independientes, matriz de 14 casos desde TUI instalada, evidencia sin secretos y límites de operación. Readiness ahora exige component-native-fixture, ytk-release-trust y component-manager-pilot por separado; no sustituir uno por otro. No se generó tag, release ni aprobación productiva. Falta CI de este corte y evidencia humana con candidato final de 9.D.9; G permanece abierto, 9.D.6 es siguiente incremento de desarrollo.

#### 9.D.6 — Configuración de resiliencia y consumo desde Settings

#91 integrado y CI 47752242459 verde en las tres plataformas. G conserva pendiente evidencia de distribución aprobada y piloto humano. La edición individual de los siete límites ya existía en 9.D.1/2; este incremento completa el recorrido con unidades y edición conjunta de backoff sin estados intermedios inválidos.

| Campo | Unidad y rango | Herencia/default |
|---|---|---|
| timeoutMs | 1–86400000 ms | Sin deadline total |
| operationTimeoutMs | 1–86400000 ms | Sin deadline por modelo |
| maxModelAttempts | 1–1000 intentos SDK | Sin presupuesto explícito |
| maxRetries | 0–5 intentos adicionales compartidos de razonamiento elegible | 0 |
| retryBaseMs / retryCapMs | 1–60000 ms; base <= tope | 500 / 5000 ms |
| maxReportedTokens | 1–99999999 tokens reportados | Sin presupuesto explícito |

Settings → Resiliencia y Tokens, Enter edita, F8 hereda, Esc cancela. Mostrar valor efectivo, unidad, fuente, guardado y prevalencia de entorno. Nueva ventana de reintentos acepta base,tope (ej. 10000,20000) o inherit por valor; F8 hereda ambos; comando tipado config retry-window BASE CAP. Se valida par final y se usa una sola aprobación de antes/después y una escritura atómica del servicio existente. No se copia override al archivo. El resolver marca las dos filas inválidas ante conflicto efectivo base > tope y Doctor bloquea ejecución mediante parser existente, indicando corrección de override si corresponde. Guardado puede seguir siendo válido aunque entorno lo contradiga; informar, no cambiar entorno ni repararlo silenciosamente. No se modifica un run activo: próxima invocación. Deadline total incluye gates; timeout de modelo cooperativo; reintentos únicamente classifier/planner/verifier elegibles sin herramientas, no direct/executor ni replay. Presupuesto compartido de intentos y tokens reportados; uso desconocido con límite activo cancela; no es límite duro de costo, cuota de proveedor o facturación. No se añaden opciones de proyecto ni políticas nuevas.

Pruebas: pares que requieren cambio simultáneo, herencia, límites, override inválido, rechazo, concurrencia, intents tipados y unidades. CI pendiente. Para piloto final: editar desde TUI, reiniciar/verificar guardado y fuente, usar tareas con/sin SDD, medir intentos/tiempo/tokens reportados y desconocidos, provocar deadline/presupuesto/rechazo en fixture, confirmar cancelación y no replay, restaurar preferencias iniciales. Próximo desarrollo 9.D.7.

#### 9.D.7 — Telemetría, workflows y apariencia

9.D.6 integrado en #92, CI 47830733394 verde. Se reutilizan los controles ya implementados de runtime y las vistas de Historial/Métricas; no se introduce otro almacén ni collector.

| Settings | Comportamiento |
|---|---|
| Telemetría | Stream opt-in (off), persistencia local opt-in (off), cuota de trazas y retención configurables; Doctor muestra combinación efectiva y avisa si guardar sin stream. |
| Ventana inicial de métricas | 7/30/90/all (default 7), aplicada al reabrir; F6 cambia temporalmente la ventana, no retención. |
| Workflows | Ruta inicial TUI direct/auto/plan (default direct), solo al abrir sin flags. La CLI no cambia; flags explícitos, incluso --preview, prevalecen. No se persiste --record/--persist/--continue, selección de herramientas, archivos, SDD, verificación ni gates. Task/SDD y alcance siguen selección explícita. |
| Apariencia | Título y colores existentes, al reabrir; NO_COLOR prevalece. |

Preferencias nuevas tuiDefaultRoute y tuiMetricsWindow en runtime.json user-only con enum estricto, origen/valor efectivo/guardado/herencia (F8), aprobación de antes/después y escritura segura existente. Overrides YOUR_GEAR_TUI_DEFAULT_ROUTE / YOUR_GEAR_TUI_METRICS_WINDOW prevalecen; valor no admitido cae en default seguro y Doctor avisa, sin exponer entrada inválida ni cambiar entorno. No modifica una sesión en curso. Desde Métricas: F5 consulta local, F6 ventana, ↑↓ selecciona traza legible por ID y Enter consulta detalle exacto con telemetry show; F5 vuelve a la muestra. Mientras se muestra detalle no se permite exportar accidentalmente la muestra completa, cambiar ventana o editar endpoint. F7 JSON y F8 OTLP local siguen mostrando agregados, F9 envío requiere endpoint y aprobación explícita; no se guarda destino ni se manda automáticamente. Cuota/retención afectan almacenamiento futuro según servicio existente; retención automática del servicio elimina solo cerradas elegibles. Prune manual y archivo externo inspect siguen CLI avanzada (no incorporar borrado adicional a la UI). No inferir costo ni uso desconocido; gates y política de privacidad vigentes.

Pruebas nuevas: enums, precedencia, herencia, rutas inválidas, flags explícitos, detalle exacto de traza y bloqueo de exportación de muestra en detalle. Piloto pendiente: editar desde Settings, reabrir, comprobar modo inicial/ventana/apariencia, ejecutar tareas reales con y sin SDD según ruta explícita, comprobar trazas solo con opt-in, retención/cuota con fixtures, detalle, rechazo y aprobación OTLP en collector de prueba. No se añade almacenamiento de sesión ni defaults de permiso. CI/merge pendientes; siguiente 9.D.8.

#### 9.D.8 y 9.D.9 — Ámbitos, portabilidad y cierre de desarrollo

9.D.7 integrado (#93, CI 47881154573 verde). Implementación conjunta: Settings Modelos distingue guardado de usuario y proyecto y efectiva precedencia, edición explícita del cwd canónico, proveedor restringido a autenticación autorizada, herencia por campo. General ofrece export/preview/import de bundles schema 1 de runtime seguro o IDs de modelo, selección de ámbito y campos, null = heredar. Export escribe un archivo exclusivo, import valida entrada acotada y resultado completo, preview no modifica, restore usa el mismo gate y bloqueo de escritura existente, detecta cambios concurrentes. Se excluyen credenciales, auth/provider, políticas, registros, rutas, activaciones de telemetría y título libre. No se cambian permisos ni configuración de otros hosts. Un archivo por transacción, no importación masiva de configuración.

[Matriz de aceptación](../configuration-acceptance.md) documenta fuente, formulario/excepción y pruebas; test de inventario impide nuevas entradas sin superficie, tests de portabilidad y scope y smoke instalado. [Pre-production](../pre-production.md) cubre C01–C12, G01–G14 y tareas reales comparables con/sin SDD/memoria, cuatro terminales y evidencia. Readiness agrega configuration-regression y configuration-onboarding-pilot. No se ejecutaron pilotos ni se promovieron releases/pins YTK, no se declara aceptación real. PR #94 integrado; CI main pendiente. Desarrollo 9.D completo en el alcance acordado; aceptación del candidato sigue bloqueante de 10.C.4.

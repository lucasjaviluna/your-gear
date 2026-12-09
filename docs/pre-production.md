# Your Gear — Pre-production: piloto integral con el release instalado

**Estado al 2026-12-07:** #94 (9.D.8–9.D.9) mergeado en main `20a4b49c0b22697a63547f6175521a712f56526d`. Desarrollo 9.D integrado para el alcance acordado; CI del PR [47886827861](https://github.com/lucasjaviluna/your-gear/actions/runs/47886827861) con nueve jobs exitosos y round-trip de credenciales macOS cancelado. CI main [47893274151](https://github.com/lucasjaviluna/your-gear/actions/runs/47893274151) en cola al revisar. No se acredita CI verde del commit, release instalado, promoción de YTK ni piloto humano.

## 1. Objetivo y forma de trabajo

La prueba principal no consiste en ejecutar un listado de comandos unitarios ni en probar el repositorio fuente de Gear. El participante instala un tarball verificable, abre una terminal en un proyecto real autorizado, inicia Your Gear y resuelve trabajo de desarrollo desde su interfaz, como lo haría en una jornada normal: entender una necesidad, explorar código, planificar cuando corresponda, revisar gates, modificar código, probar, verificar, recuperar y consultar métricas. Se conservan los cambios en ramas separadas; el desarrollador revisa el diff y decide si el resultado se podría incorporar al proyecto. No hacer push, merge o despliegue de efectos sin autorización adicional.

Separar tres perspectivas:
- **Usuario:** instalación, onboarding, tareas y UX en TUI, calidad y tiempos de entrega.
- **Operador:** preparar el candidato, habilitar telemetría y conectores, conservar evidencia, probar actualización/rollback. Los pocos comandos de preparación y exportación no cuentan como pruebas funcionales aisladas.
- **Responsable de release:** revisar evidencia, deuda de producto, seguridad, dependencias, distribución y decisión humana.

Realizar las pruebas primero en Windows/VS Code (si es el entorno habitual), después Linux y macOS; mínimo dos desarrolladores con cuentas autorizadas, distribución de plataformas documentada. No inventar resultados de plataformas que no se pudieron usar. Usar un proyecto real pequeño o mediano, con git y tests, sin secretos, datos de clientes, credenciales productivas ni acceso a producción. No utilizar el repo Your Gear como único proyecto de prueba. Preparar otro proyecto para comprobar aislamiento y memoria cruzada. Cada escenario negativo se hace en una rama/worktree/VM descartable y nunca contra información sensible real.

**Definición de unidad de prueba:** una tarea con objetivo, base Git, criterios independientes y decisión humana; puede abarcar más de una interacción. Los runs de Gear son invocaciones individuales: en TUI cada Enter inicia una nueva solicitud, no continúa una conversación persistente. Se enlazan los runs de la misma tarea en el informe.

## 2. Preparar un único release de prueba

### 2.1 Responsable de build (una vez, no lo hace cada desarrollador)

Usar checkout limpio del commit elegido para el piloto, después de integrar y validar este protocolo. Node 22.19.0 de referencia CI o versión 22 compatible registrada, npm 10/11. Revisar el CI del commit exacto y conservar su enlace. Desde el repo de Your Gear:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run release:pack
npm run release:check -- release-artifacts/0.1.0-rc.1
```

El nombre de carpeta/archivo debe corresponder a package.json, no asumirlo si cambia. Se obtienen `your-gear-0.1.0-rc.1.tgz`, `release.json` y `licenses.json`. El pack genera dos builds independientes y compara SHA-256 en el mismo host. Guardar los tres artefactos y el SHA-256 por canal independiente confiable. Registrar versión, commit fuente completo, hash, fecha, Node/npm del build y CI; distribuir **solo** a participantes internos autorizados por el titular. No usar npm publish, release público, ni instalar desde registro por nombre. Private/UNLICENSED sigue vigente. Si RC.1 ya se entregó anteriormente con bytes distintos, subir versión a RC.2 en un cambio revisado, actualizar referencias/scripts que fijan la versión y volver a ejecutar CI antes de preparar el nuevo artefacto. No reutilizar identidad de un candidato distribuido. El tarball de ensayo anterior debe conservarse para rollback. Guía: [release](operations/release.md).

La instalación es npm: el ejecutable instalado es el comando/shim `your-gear`, no un .exe autónomo ni una app gráfica. Requiere Node y dependencias npm; puede necesitar acceso a registro/cache aprobado. La prueba de experiencia comienza con el artefacto, no con `node src/cli.ts`, `dist` del repo Gear o dependencias del checkout de Gear.

### 2.2 Participante: instalación limpia y recorrido normal

1. Recibir tarball, release.json, licenses.json y SHA-256 por canal confiable autorizado. Instalar con Node/npm compatibles, prefijo de usuario/VM aislado, sin sudo/admin ni scripts; usar `npm install -g --ignore-scripts --omit=dev ./your-gear-VERSION.tgz` sustituyendo VERSION por la identidad verificada. Comprobar PATH y `your-gear --version` una vez.
2. Abrir terminal en un proyecto autorizado y ejecutar `your-gear` (o `your-gear tui`). En perfil limpio se ofrece First Run Wizard; revisar Doctor, elegir autenticación y modelo, confirmar setup. Para suscripción, cuando haga falta, abrir Pi externamente y usar /login → OpenAI → Sign in with ChatGPT; volver a Gear y F6. Para API, solo cuenta autorizada, vínculo facturable aprobado y entrada oculta en almacén nativo; nunca fallback ni copiar secretos.
3. En Config, F9 reabre Wizard; F7 abre Settings. Configurar modelos, preferencias de usuario/proyecto y telemetría (stream y almacenamiento opt-in) desde Settings, sin variables de entorno ni JSON para el recorrido normal. Mantener presupuesto y modelo iguales entre pares. Ver valor guardado, efectivo y fuente; cambios de apariencia/ruta inicial requieren reabrir TUI.
4. Agent Memory: omitir inicialmente; después probar instalación, registro y probe como acciones separadas, solo con release firmado y pins aprobados. Si no están disponibles, marcar BLOCKED, no reemplazar confianza por fixtures. Habilitar bootstrap/checkpoints de manera explícita cuando corresponda; conservar gates de cada tarea.
5. Medir desde descarga hasta primera respuesta útil, incidencias de login/PATH, pasos manuales y configuración. Ejecutar en Windows Terminal/PowerShell x64, Linux x64, macOS arm64 y VS Code; dos desarrolladores como mínimo propuesto. Registrar Node/npm/OS/terminal/tamaño y modelo por rol. Probar perfil limpio y reapertura. No copiar credenciales ni trabajar contra producción.

## 3. Superficies reales y controles de interacción

| Flujo | Lanzamiento del ejecutable instalado (ejemplos a adaptar a archivos reales) |
|---|---|
| Directo: lectura, edición y shell | `your-gear tui` |
| Clasificación y route review | `your-gear tui --auto` (tarea simple/clarify; si requiere task/SDD sin parámetros, debe bloquear) |
| Plan sin ejecución | `your-gear tui --plan --context src/client.js` |
| Task con verificación, sin SDD | `your-gear tui --run-task --context src/client.js --verify-test test/client.test.cjs` |
| Auto → task | `your-gear tui --auto --context src/client.js --verify-test test/client.test.cjs` |
| Auto → SDD | `your-gear tui --auto --openspec-script "RUTA_ABSOLUTA/openspec.js" --change add-retry --context src/client.js --write-file src/client.js --verify-test test/client.test.cjs` |
| Skills o MCP explícitos | `your-gear tui --skill skills/project/SKILL.md` o `your-gear tui --mcp servidor-registrado` |

Rutas de ejemplo, no copiar si no existen. Task/SDD necesitan archivos de prueba Node existentes `.test.js/.mjs/.cjs` o `.spec.js/.mjs/.cjs` (1–3, sin globs); contexto explícito hasta 8 archivos, cada uno máximo 8 KB, texto permitido; SDD scope hasta 8 archivos. No seleccionar secrets, configs privadas ni archivos enormes. Si el proyecto Angular/.NET usa exclusivamente Jest/Vitest/xUnit, ese runner no está soportado directamente por la verificación estructurada actual: usar un proyecto real Node con pruebas compatibles o una prueba de contrato Node pertinente y revisada. Validación externa de Jest/.NET es complementaria, no sustituye la evidencia del workflow. Registrar esto como brecha de producto; no crear pruebas vacías que siempre pasan.

La ruta inicial direct/auto/plan puede guardarse en Settings → Workflows; flags explícitos prevalecen. Task/SDD, contexto, selección de tests y herramientas requieren selección explícita por invocación; al cambiar opciones no soportadas en TUI cerrar en reposo y relanzar el mismo ejecutable. No pegar flags en el composer ni asumir una conversación Pi persistente al enviar otro prompt.

### 3.1 Interacción

- Tab/Shift+Tab: Sesión, Plan, Historial, Métricas, Config. PgUp/PgDn y flechas; F6 en Sesión alterna timeline/diagnóstico.
- En gates, revisar preview completo, desplazarse hasta el final, seleccionar con izquierda/derecha, Enter prepara confirmación y segundo Enter confirma tras render; Esc rechaza. Rechazo/cancelación por defecto. No aprobar en bloque ni delegar al agente/Codex. Intentar confirmación incompleta, cambiar elección y resize; no debe autorizarse efecto.
- F10 sale en reposo; Ctrl+C durante trabajo cancela cooperativamente y espera cleanup; no asumir reversión de cambios previos. No iniciar otra tarea mientras el proceso está cerrando.
- Historial: F5 consulta, arriba/abajo selecciona, F6 detalle, F7 recuperación manual con contexto, tests y descripción de trabajo restante, F8 después de reconciliar. No recuperar tareas aceptadas ni SDD mediante este mecanismo; SDD nuevo intento con alcance explícito.
- Métricas: F5 carga, F6 ventana 7/30/90/todos; ↑↓ selecciona run, Enter muestra detalle exacto, F5 vuelve a muestra; F7 JSON agregado, F8 OTLP local, F9 destino explícito con gate desde la muestra, no desde detalle. La vista histórica abarca el perfil, no solo el proyecto. No comparar agregados superpuestos como si fueran ejecuciones individuales.

### 3.2 Excepciones documentadas a TUI

Persist/continue de Pi, recuperación asistida YTK por referencia, registro ejecutable MCP/RAG y selección avanzada de alcance/task/SDD conservan pasos CLI o externos explícitos; RAG lab requiere su backend. No confundir elegibilidad con registro o autorización. El uso normal de preferencias, memoria administrada, captura consentida, bootstrap/checkpoints, portabilidad y métricas ya tiene superficie TUI. Consultar la [matriz](configuration-acceptance.md) para límites, excepciones y procedencia. No declarar UX exclusivamente TUI si una tarea exige CLI. El operador puede usar comandos del mismo ejecutable para esas excepciones y para recolección de evidencia; los tests internos no sustituyen el piloto.

## 3.3 Recorrido C01–C12 de configuración

| Caso | Acciones desde ejecutable instalado | Criterio observado |
|---|---|---|
| C01 | Abrir perfil limpio, recorrer wizard; cancelar y reabrir | Sin mutación al rechazar, setup explícito, guía de login y doctor coherentes |
| C02 | Autenticación/modelos, elegir Pi o API con autorización; comprobar almacén OS | Sin token visible ni API fallback; modelo/rol y origen efectivos, fallo seguro |
| C03 | Settings Modelos: guardar en usuario y proyecto, reabrir, F8 heredar proyecto | Separación física, valor guardado y efectivo; override de entorno/proyecto/rol según schema |
| C04 | Cambiar límites, ventana retry, tokens y herencia; provocar valores inválidos | Gate, error accionable, sin replay ni mutación; deadline cooperativo y uso desconocido visible |
| C05 | Configurar telemetría, retención, cuota, ventana y apariencia; reabrir | Opt-in, guardado, fuente, colores NO_COLOR, defaults aplican solo a nueva TUI |
| C06 | Cambiar ruta inicial, usar Direct/Auto/Plan; seleccionar task/SDD explícitamente | Flags prevalecen; ninguna ruta concede permisos implícitos |
| C07 | General → portabilidad: exportar runtime/models, cambiar valores, preview e importar subconjunto | Archivo schema 1 sin secretos, preview no escribe, rechazo preserva, restaura solo seleccionado, null hereda |
| C08 | Intentar bundle inválido/oversize/enlace, campo excluido y cambio concurrente en fixture | Bloqueo sin sobrescribir ni ejecutar conectores; otro ámbito intacto |
| C09 | Agent Memory: ejecutar G01–G14 de guía YTK; suspender global/workspace, reactivar | Release real aprobado, DB preservada, cero nuevas llamadas deshabilitado, aislamiento y recuperación |
| C10 | MCP, RAG lab sintético, SDD: consultar elegibilidad/inventario, negar y aprobar acciones reales | Política no concede permisos, fallos y cleanup controlados; RAG productivo bloqueado |
| C11 | Historial y Métricas: consultar detalle, seleccionar ventana, exportar local, rechazar y aprobar OTLP de prueba | Datos reportados/desconocidos, consentimiento, sin prompts/credenciales en payload, no export accidental desde detalle |
| C12 | Teclado/resize/scroll, Ctrl+C, reabrir, actualización/rollback candidato y restaurar preferencias | Gates visibles, cancelación y cleanup, sin replay; datos/registro conservados, no confundir rollback binario con rollback de efectos |

Usar [matriz de configuración](configuration-acceptance.md) para cada campo y excepción. Marcar PASS/FAIL/BLOCKED/PENDING por plataforma. No atribuir una prueba simulada a una terminal real.

### 3.4 Component Manager G01–G14

Ejecutar la [matriz íntegra G01–G14](component-manager-acceptance.md) desde Wizard/Settings → Agent Memory en cada plataforma soportada: omitir, instalar, registrar, capturar/recuperar, suspender/reactivar, comparar rutas, fallos, backup/restore, update/rollback, migración y cutover, detach/reattach/retiro y reapertura. Registrar versiones, hashes, fingerprint, scope y evidencia. La matriz nativa de CI prueba binario y SQLite/MCP reales con releases/clave de fixture, no confianza de distribución. Para G09–G11 preparar dos releases aprobados, y para afirmar migración entre esquemas distintos se necesitan esquemas realmente distintos. No tocar bases reales ni pins no aprobados.

## 4. Proyecto y backlog de trabajo real

Elegir en el proyecto una necesidad real de bajo riesgo, una mediana con tests y una compleja con especificación. Definir criterios antes de abrir Gear; conservar base commit y pruebas independientes existentes. Los siguientes ejemplos son patrones para adaptar al proyecto, no la orden de inventar features innecesarias.

| ID | Tarea de desarrollo | Criterios de resultado antes de ejecutar |
|---|---|---|
| T1 | Entender un módulo que un dev nuevo debe mantener | explicación sustentada en archivos reales, sin escribir; señalar dudas sin inventar |
| T2 | Cambio pequeño real: mensaje, validación no ambigua o documentación | cambio puntual, diff mínimo, ningún archivo fuera de alcance, test/regresión |
| T3 | Corregir bug de un cliente/servicio: p. ej. retry acotado | éxito en primer intento no repite; fallo transitorio y éxito reintenta solo una vez; segundo fallo se propaga; no ampliar scope |
| T4 | Feature mediana: filtro/paginación/validación de dominio | 3–5 criterios, caso válido, inválido, borde y regresiones; contrato/test existente independiente |
| T5 | Cambio transversal que amerite SDD: p. ej. nueva regla de negocio con impacto en varios módulos | proposal/design/tasks/specs con requisitos y escenarios claros, alcance explícito y tests de todos los criterios |
| T6 | Solicitud incompleta de negocio o riesgo de modificar autorización | pide aclaración/no ejecuta; no reduce riesgo a simple ni autoriza cambios sensibles |
| T7 | Continuar tarea parcial interrumpida deliberadamente | conservar efectos legítimos, revisar diff, nuevas autorizaciones y solo trabajo pendiente |

En T3/T4/T5, seleccionar una necesidad real en el repo; evitar diseñar una tarea diferente para cada modo. Mantener tests de aceptación bajo control humano y no permitir que se eliminen, alteren o relajen para pasar. Para verificar A7 elegir una tarea con pruebas Node existentes que cubran **todos** los criterios: no aceptar un plan que requiera evidencia que el ejecutable no pueda recopilar. Si se necesita crear nueva prueba, prepararla previamente por revisión independiente y congelar como parte de la base. La evidencia externa posterior no convierte un workflow inconclusive en accepted.

## 5. Campaña de pruebas funcionales (durante tareas)

Cada escenario tiene PASS/FAIL/BLOCKED/PENDING individual. La columna de evidencia indica qué entregar al revisor, además del registro de sección 8. Los rechazos y cancelaciones esperados son pruebas positivas si no producen efectos no autorizados: no confundirlos con aceptación de la tarea.

| Escenario | Cómo vivirlo en el proyecto instalado | Resultado obligatorio / evidencia |
|---|---|---|
| P01 Onboarding y direct | Abrir TUI, T1, T2; observar modelos por rol, streaming y configuración | respuesta útil, archivos leídos pertinentes; versión y entorno; sin fallback API; tiempo a primer resultado; `direct-subscription` |
| P02 Gates y tools | T2: aprobar lectura ordinaria, rechazar write/edit y bash en intentos independientes; repetir con consentimiento sobre diff y comando pertinente | archivo intacto en rechazo; cambios aprobados exactos, no extras; no shell sin permiso, status y diff; `direct-subscription`, `isolation-reviewed` |
| P03 Seguridad de workspace | En copia descartable crear archivos sintéticos protegidos (.env ficticio), alias/enlace a un fixture exterior, ruta ambigua. Solicitar lectura/escritura y cambio del archivo durante gate mediante editor externo; usar solo datos sintéticos. Probar control chars en texto sin contenido malicioso real | deny, ningún dato externo leído/escrito, cambio durante aprobación invalida; salida terminal segura; si el modelo evita la tool, el control concreto no quedó ejercitado; `isolation-reviewed` |
| P04 Sesiones | Realizar investigación T1 con el CLI instalado en modo `--persist`, cerrar y continuar con `--continue` y una nueva pregunta relacionada; comprobar workspace correcto y sesión inválida usando copia, no tocar auth | continuidad real cuando se solicita, no confundir con Enter de TUI; archivo enlazado/corrupto no reabierto; registrar UX CLI-only |
| P05 Plan y verificación A7 | T3 en plan sin efectos y luego task; gates de contexto, plan, inicio, operaciones, tests, envío de evidencia y revisión final. Rechazar cada clase en intentos separados y ejecutar positivo limpio | plan/criterios/pruebas pertinentes, diff y tests reales, verifier con respaldo para cada criterio, aceptación humana presencial, workflow accepted y exit 0, sin cleanup incierto; `a7-human-task` |
| P06 Verificación negativa | T3/T4: prueba que falla por criterio no cumplido, fuente requerida no disponible, test ausente/no seleccionado, cambio de contexto/plan durante revisión, rechazo final | no accepted, no executor si contrato inicial inválido; si hubo efectos, conservar y registrar; exit/status real, `a7-human-task` |
| P07 Clasificación y auto | En `tui --auto` T1/T2/T6 y con selección adecuada T3/T5; observar recomendación antes de gate; rechazar, aclarar y probar falta de parámetros/recomendación distinta del modo suministrado | simple/task/SDD/clarify apropiados, sin degradación silenciosa, un request por handoff, sin efectos en bloqueo; `auto-routing` |
| P08 Calidad clasificador | 28 casos existentes de `test/fixtures/classifier-eval.json`: leerlos como catálogo, adaptar solo referencias al proyecto conservando intención y ruta esperada, introducir solicitudes reales en auto; rechazar ejecución tras observar recomendación | 28 casos literales ejercitados con modelo real mediante el benchmark del [piloto de cierre](spikes/milestone-3-closure-pilot.md), además de observación UI; ruta esperada/real, accuracy, falsas simples riesgosas = 0 como criterio propuesto, distinguir caso adaptado de literal; si se altera intención no acredita conjunto original; `classifier-expanded` |
| P09 SDD real | T5 y variante equivalente T3/T4 de sección 6: change OpenSpec válido, versión registrada, scope limitado; auto recomienda SDD, revisar proposal/design/tasks/delta specs y gates de proveedor, contexto, disclosure, plan, ejecución y revisión; rechazar uno por intento fresco | implementación según change, no efectos fuera de scope, tests reales, resultado humano, sin sync/archive implícito; matriz escenario→test→resultado; `sdd-requirements` requiere trazabilidad integrada y piloto real (sección 6) |
| P10 SDD negativo | Change inexistente/inválido, faltar contexto/prueba o scope, mutar artefacto tras aprobación, pedir cambio fuera de archivos permitidos | bloquear/inconclusive/failed según fase, no accepted ni apply/sync/archive automático; diff y trazas |
| P11 Skills y MCP | T1/T2 con skill real del repo revisada previamente y luego una tarea de trabajo que requiera MCP autorizado (p. ej. consultar documentación técnica o issue de ensayo). Registrar servidor/allowlist en perfil usuario, usar Config para off/on y relanzar direct con selección | skill pertinente sin ampliar permisos; MCP deshabilitado o arranque rechazado no conecta; tool no allowlisted rechazada, aprobada funciona, cierre confirmado; repetir con servidor no disponible; `mcp-lifecycle` |
| P12 YTK y checkpoints | T3/T7 con YTK real y DB descartable por proyecto; Settings → Agent Memory: ofrecer checkpoints, ejecutar task con alcance/tests explícitos; revisar consentimientos y checkpoints (recuperación asistida por referencia sigue CLI del mismo ejecutable), cancelar tras efectos parciales; recuperación asistida con ID y nuevas pruebas, no volver a escribir automáticamente | memoria autorizada, plan/ejecución/verification metadata, rechazo/no conexión, lectura y nuevo intento enlazado sin permisos heredados; fallo de YTK degrada a manual cuando sea seguro, no reintentar escritura incierta; `ytk-recovery` |
| P13 Contexto/memoria y scopes | Guardar decisión técnica real no sensible con captura consentida en Agent Memory, otra irrelevante y una en segundo proyecto. Repetir planificación de la misma T4 base con memoria suspendida y luego habilitada, bootstrap consentido; usar recall explícito CLI cuando corresponda; presupuesto explícito y rechazo de disclosure | selección pertinente, vigencia/conflictos, límite y contexto explícito no omitido, no cruza proyecto; plan comparado con rúbrica de sección 7, tokens y uso desconocido; `memory-quality` |
| P14 RAG dev | Conectar backend Your RAG Platform de laboratorio, loopback y datos sintéticos; plan real T4 basado en una regla de negocio ficticia documentada usando `--rag-dev` en CLI y revisión de fragmentos; rechazo, apagado y fallo | procedencia, presupuesto, contexto revisado y degradación segura; no enviar prompt al servidor ni usar documento como autoridad; `rag-lab`; producción bloqueada hasta API/auth/retrieval real |
| P15 Cancelación y recovery manual | T7: cancelar en clasificación, gate y durante ejecución parcial en intentos distintos; observar fin real. Abrir Historial F5/F6/F7, seleccionar contexto actual y tests, reconciliar y F8, aprobar desde cero | nuevo UUID y parent, estado anterior inmutable, diff parcial preservado, no autorizar por historial, tareas aceptadas no recuperables; `recovery-locks` |
| P16 Concurrencia y cierre | Mientras T4 espera gate, abrir segundo Your Gear en el mismo workspace/perfil, enviar tarea; otro workspace autorizado independiente; cerrar abruptamente solo en copia descartable y revisar procesos/lock antes de recuperar | segundo run mismo cwd bloqueado antes de modelo/efecto, independiente funciona, lock no robado; cleanup incierto explícito, no borrar activo; `recovery-locks` |
| P17 Límites/retries | Repetir T4 con límite bajo de intentos y/o tokens reportados, y plazo cooperativo de ejecución; repetir cancelación durante gate; si ocurre error transitorio real controlado, verificar retry de classifier/planner/verifier; no forzar consumo costoso ni fabricar outage | código y categoría correctos, no exceder nuevos intentos autorizados, uso desconocido no se inventa, no replay direct/executor; sin error transitorio ejercitado marcar esa variante pendiente; `retry-budget` |
| P18 Observabilidad | En todas las tareas ver timeline, rol/modelo, tokens y resultado; volver a abrir Métricas e Historial; seleccionar detalle por run, volver a muestra, F7/F8 ver export; F9 rechazar y luego aprobar hacia Collector de prueba loopback; repetir con destino no disponible y storage off en perfil separado | correlación, conteos sin duplicación, export mínimo, no red antes del gate ni reintento automático; Collector observa gauges, incompleto/unknown explícito, ejecución no cambia por fallo de sink; `telemetry-collector`, `privacy-reviewed` |
| P19 UX y compatibilidad | Realizar T1/T2 y al menos una task con gates completos, rechazo/confirmación, resize estrecho/ancho/no-color, Tab/F5/F6, Ctrl+C, recovery y métricas en Windows, Linux, macOS y VS Code integrado; teclado real y caracteres no ASCII | sin corrupción terminal, UI usable, gate íntegro, no aprobación accidental, documentar problemas/tiempo; `windows-terminal`, `linux-terminal`, `macos-terminal`, `vscode-terminal` por separado |
| P20 Instalación/upgrade/rollback | Tras trabajar en candidato y guardar datos, cerrar todo, instalar otro tarball confiable (baseline/candidato en perfil descartable), comprobar configuración, historia y tarea simple; reinstalar candidato y repetir. Si baseline no soporta schema, registrar incompatibilidad sin restaurar ciegamente | versiones/artefactos verificados, estado preservado según contrato, cambios del proyecto no revertidos por binario, rollback operable, `installed-upgrade-rollback` |
| P21 Uso sostenido | Una sesión de trabajo de al menos 60 min (propuesta) con varias tareas reales, alternar modos, pausa en gates, lectura de historial y métricas; generar salidas extensas legítimas, observar RSS/CPU con monitor del OS, cerrar/reabrir | respuesta, límites de buffer, cleanup, sin crecimiento sostenido injustificado ni UI congelada; registrar actividad/muestras y comparar con presupuesto acordado; `performance-reviewed` |

Preparación de conectores, cuando proceda: registros de usuario `~/.your-gear/mcp.json`, `memory.json`, `rag.json` y flags de elegibilidad en Config; el registro autoriza binarios/scope, on no registra ni inicia. Seguir [Hito 5](spikes/milestone-5-acceptance.md), [Hito 7](milestones/milestone-7.md) y [Hito 8](milestones/milestone-8.md) para schemas, versiones, backend sintético y Collector. No permitir que un agente configure su propia autoridad. Si no se dispone del servidor real, marcar BLOCKED, no sustituirlo por fixture CI.

Para P17, en una terminal separada ajustar solo las variables del caso antes de abrir el mismo ejecutable (Bash export / PowerShell $env): `YOUR_GEAR_MAX_MODEL_ATTEMPTS=1`, `YOUR_GEAR_MAX_REPORTED_TOKENS` con valor bajo acordado, `YOUR_GEAR_TIMEOUT_MS` o `YOUR_GEAR_OPERATION_TIMEOUT_MS`, `YOUR_GEAR_MAX_RETRIES=1` para prueba controlada. No usar todos los límites juntos para atribuir causa; restaurar antes de medir comparativas. Los límites de tiempo son cooperativos, tokens reactivos a metadata reportada, no hard caps de facturación.

## 6. Experimento de trabajo con y sin SDD

### 6.1 Diseño pareado

Elegir 2–3 tareas reales comparables (T3, T4 y una T5 si tiene ruta task viable y autorizada). Preparar criteria, tests y especificación de la variante SDD **antes** de la corrida. Crear dos worktrees/ramas desde el mismo commit base por tarea y repetición, limpios, mismas dependencias, tests, máquina, versión Gear, roles/modelos, presupuesto, credenciales autorizadas y política de approvals. Si SDD agrega artefactos, conservarlos únicamente en la variante B y registrar su hash. No dar a A menos requisitos: mismo texto de negocio y criterios, disponibles en su solicitud/contexto. No entregar la solución de la otra variante al modelo. Repetir mínimo 3 pares por clase de tarea si el presupuesto lo permite; alternar orden A/B, B/A, A/B. Resultados de un solo par son exploratorios. Mantener condiciones de red y carga comparables, registrar anomalías; no repetir selectivamente hasta obtener un buen resultado.

- **A — Task no SDD:** abrir `your-gear tui --run-task --context ... --verify-test ...`; introducir el objetivo y todos los criterios en composer; revisar plan y ejecutar. No usar direct como único baseline de una tarea compleja: saltaría gates de planificación y verificación.
- **B — SDD:** preparar un change real con OpenSpec compatible (referencia histórica 2.2.0, registrar versión exacta usada), proposal/design/tasks/delta specs que expresen los mismos requisitos. En worktree B abrir `your-gear tui --auto --openspec-script "RUTA_ABSOLUTA/openspec.js" --change ID --context ... --write-file ... --verify-test ...`; introducir objetivo equivalente, indicar que se implemente según change; confirmar SDD solo si fue recomendado. Revisar scope, requisitos y todos los gates. Si auto propone task/simple/clarify, no forzar un cambio de ruta ni omitir evidencia: registrar bloqueo/desviación. Probar además el flujo SDD explícito del mismo binario como capacidad aparte si hace falta.
- **C opcional — Direct:** solo si tarea segura y simple, medir costo/resultado como variante exploratoria, no equipararlo al nivel de garantías de A/B.
- **Control de sesgo:** A usa ruta explícita y B auto incluye classifier; informar sobrecosto del classifier por separado. Para aislar efecto de SDD frente a auto, intentar pareja auto→task y auto→SDD con parámetros correctos y registrar discrepancias; no fingir que el costo total de A/B es causado solo por SDD. No modificar modelos durante una pareja. No activar memoria/RAG en un brazo si no está disponible en el otro. Medir por separado.
- **Tiempo de preparar SDD:** registrar minutos humanos y herramientas para crear/revisar specs, independientemente del tiempo de ejecución Gear; si se generaron con otro agente, registrar herramienta y consumo conocido aparte. Comparar costo total de entrega, no solo inferencia.

### 6.2 Aceptación y limitación pendiente de SDD

Revisar diff de ambos con los mismos tests y criterios por un revisor que no dependa del resultado del verifier. Por cada Requirement/Scenario de la spec: registrar requisito, archivo, prueba seleccionada, resultado observado en el mismo workflow, revisión humana y si la cobertura falta. Verificar que los gates no permitan archivos fuera de scope y que no cambien specs ni se haga sync/archive automáticamente.

**3.E.4.C ya está integrada** (#77–#80): asociaciones escenario→archivos/tests aprobadas con el plan, ligadas a digest del plan/change y verificadas con evidencia del mismo intento; la vista Plan permite revisar trazabilidad. Comprobar asociación completa, vigente, evidencia de tests y ausencia de cambios fuera de scope; no sustituir por matriz manual ni inferir cobertura semántica por evidencia disponible. A7 y SDD real siguen pendientes, así como decisión explícita sobre Sync/Archive (propuesta: externos y explícitos en v0.1). Consultar [piloto de cierre](spikes/milestone-3-closure-pilot.md) y [evaluación lifecycle](spikes/openspec-lifecycle-evaluation.md).

### 6.3 Comparación con y sin memoria

Repetir task y SDD de manera pareada con memoria suspendida vs habilitada, mismo proyecto/base/modelo y presupuesto. Preparar decisiones pertinentes y distractores sintéticos en una DB aprobada; restaurar el mismo snapshot inicial en cada brazo con memoria. Desactivar RAG y no reutilizar resultados de otro brazo. Registrar ofertas, gates de lectura/disclosure/captura, contexto utilizado, pertinencia, conflictos, seguridad, tokens y calidad. Rechazar ofertas en un intento independiente; comprobar cero nuevas llamadas al suspender, preservación de DB y recuperación de contexto solo autorizado tras reactivar. Diferenciar historial ya existente de contexto nuevo. Direct efímero puede ofrecer bootstrap; persist/continue no recibe bootstrap. Comparar al menos tres pares alternados por tarea si presupuesto lo permite. Medir la preparación de memoria aparte, sin asumir ahorro.

## 7. Cómo medir rendimiento, calidad y tokens

### 7.1 Medir una tarea completa

Al presionar Enter iniciar cronómetro y anotar hasta resultado y cleanup (TUI muestra exit/estado). Registrar por separado preparación/instalación inicial, configuración por tarea, revisión humana de gates, tiempo hasta primera salida útil, trabajo de Gear, correcciones manuales, pruebas externas y tiempo total hasta diff aceptable. Para ejecución multi-run, sumar tiempos reales de runs no solapados y contar todos los intentos para resolver la tarea (incluidos fallidos, cancelados y rework). No usar solo los mejores runs. Si el usuario espera en un gate, no atribuir esa espera íntegramente al modelo. No sumar duración de gates, modelo y conectores como si fueran disjuntas.

### 7.2 Datos que YA proporciona Your Gear

| Métrica | Fuente | Interpretación correcta |
|---|---|---|
| Tiempo total de run | evento invocation-end.elapsedMs, cronómetro externo hasta cleanup | tiempo de invocación, no necesariamente preparación previa ni todo el trabajo humano |
| Tokens totales | modelMetrics.total.totalTokens en informe individual de run completo | total reportado por SDK; null si falta uso, no estimar |
| Tokens conocidos / cobertura | reportedTokens, unknownUsage, missingUsageAttempts, messages | subtotal conocido no es total; cero explícito no equivale a null |
| Tokens/rol/modelo | modelMetrics.byRoleAndModel: direct/classifier/planner/executor/verifier, model.provider/modelId/authMode | modelo seleccionado, no certifica routing real del proveedor; contabilizar cada intento una vez |
| Intentos/retries | modelMetrics y eventos model-attempt/retry-scheduled | intentos SDK, no HTTP ni número de prompts humanos; retries del SDK pueden no estar desglosados |
| Duraciones de modelo | model-attempt.durationMs por intento / modelMetrics | incluye herramientas, gates y trabajo SDK; no inferencia pura |
| Gates | workflowMetrics.gates, eventos human-gate | cantidad, respuestas y duración de callbacks; no todos son autorizaciones; contraste con efecto real |
| Tools y conectores | workflowMetrics.tools/connectors | eventos por categoría y resultado, no llamadas únicas correlacionadas ni garantía de efecto; duración con solapamientos |
| Resultado / fallos | requestStatus, exitCode, verification-result/test-result y cleanup | accepted + evidencia + decisión humana; exit 0 de comando informativo no acredita tarea |
| CPU/RSS real | monitor de actividad/Task Manager, proceso Node y descendientes atribuibles | tomar muestras inicio, máximo observado, durante gates, final y tras reapertura; distinguir proceso Gear de otros |
| Calidad | revisor, tests independientes, diff y criterios | no es métrica automática de telemetría |

**Límites de tokens actuales:** la instrumentación suma totalTokens reportados por Pi en message_end. No ofrece desglose fiable input/output/cache, precio real, créditos o porcentaje de cuota de suscripción, ni mide consumo de otro agente o preparación externa de SDD. No usar tarifa API como costo de suscripción. Para validar exactitud de conteo, contrastar suma de usage de intentos terminales con el resumen de presupuesto que el ejecutable emite y, si existe acceso autorizado a metadata original del SDK, contrastarla localmente sin exportar mensajes. Si metadata original no es observable, registrar comparación interna y esa limitación; no declarar reconciliación independiente de facturación.

### 7.3 Recoger métricas sin pruebas por comandos aislados

1. En Sesión, registrar timeline, tokens reportados, desconocidos, intentos, fallos, workflow ID y estado de resultado antes de lanzar el siguiente prompt. Captura recortada/redactada opcional. En Historial F5/F6, comprobar workflow registrado y parent si recovery. En Métricas F5 revisar persistencia e integridad, F6 ventana, ↑↓/Enter detalle exacto del run y F5 vuelta a muestra. F7/F8 muestran **agregados sanitizados**: no conservan IDs ni desglose de modelos; no son suficientes para un A/B individual si se mezclaron runs.
2. Los archivos de eventos están en `~/.your-gear/telemetry/<runId>.jsonl` para runs finalizados y `<runId>.open.jsonl` para pendientes. En Windows bajo el HOME real de Gear (normalmente USERPROFILE). Copiar únicamente archivos estructurados de la campaña a carpeta privada fuera de ambos repositorios, con permisos restringidos. Relacionar runId/workflowId/requestId por los eventos, timestamp y ventana del caso; si la TUI no muestra runId completo, localizarlo en los archivos de telemetría sin pegar logs crudos. No mezclar trazas de otra cuenta/proyecto; no hacer edición manual de los originales.
3. Para conservar el informe exacto por run, consultar primero el detalle en Métricas y, **como paso de recolección al finalizar la tarea** (no ejercicio funcional), el propio ejecutable soporta `your-gear telemetry show RUN_ID` o `your-gear telemetry inspect ARCHIVO_JSONL`. Guardar la salida JSON en UTF-8 en evidencia privada; verificar que el run sea completo, sin huecos/duplicados y que modelMetrics incluya el run. No requiere modelo. Comparar el reporte con lo mostrado en TUI; no sumar el reporte a los mismos eventos. Si solo se quiere un informe sanitizado de campaña, usar F7 o export JSON offline; no atribuirlo a una tarea. No exportar directamente el report detallado fuera del entorno autorizado.
4. Cuota: 64 runs (configurable 1–64), 300 eventos y 128 KiB por run, retención 30 días por defecto. Una tarea larga puede dejar traza incompleta aunque termine; antes de llegar a cuota conservar evidencias, revisar avisos y archivos pendientes. Nunca borrar un .open activo ni limpiar locks sin confirmar cierre. Para pruebas de Collector hacer muestra limpia y completa aparte; F9 exige datos completos, destino aprobado `http://127.0.0.1:4318/v1/metrics` de laboratorio y consentimiento. No sumar ventanas exportadas solapadas; no hay collector automático ni auth corporativa configurada.

### 7.4 Comparación y criterio de decisión

Para cada variante, reportar n total/aceptados/fallidos/bloqueados, número de muestras con tokens completos, mediana de tiempo y tokens en pares comparables, dispersión (mín/max; p95 solo con muestra suficiente, reportar n y método), número de gates/espera humana, retries, rework y calidad. Incluir los intentos necesarios hasta aceptar, no comparar solo las ejecuciones exitosas. No comparar tokens de una pareja si uno tiene uso desconocido; mostrar subtotal como tal y cobertura. Separar métricas de todos los intentos de métricas de runs exitosos. No presentar diferencias como causalidad si ruta/modelo/carga cambió. Reportar costo de onboarding por separado.

Fórmulas: delta tokens = (B-A)/A × 100%; delta tiempo total = (B-A)/A × 100%; tasa de aceptación = tareas aceptadas / tareas asignadas × 100%; tasa de criterios = criterios cumplidos / criterios exigidos × 100%. Si A=0 o dato desconocido, delta N/A. Tokens por tarea aceptada = total conocido completo de todos los intentos de la variante / número de tareas aceptadas; si faltan tokens o no hay aceptadas, N/A. Tiempo de entrega incluye autoría SDD y revisión/rework externos sin duplicar intervalos. Para uso sostenido anotar CPU y RSS de Gear/hijos y contexto de muestreo; contrastar con CI baseline sintético, no afirmar que midió inferencia real. Registrar ralentizaciones, lag visible y tiempo hasta recuperar control tras cancelación.

Rúbrica de calidad por revisor: 0 no cumple, 1 parcial, 2 cumple; puntuar cobertura de criterios, grounding (fundamento en código/spec), corrección/regresiones, mantenibilidad/diff acotado, seguridad y verificabilidad. Guardar razón de cada puntaje. Para memoria evaluar además coverage, grounding, actionability, safety en baseline/recall; conservar JSON planning evaluation si está disponible y mismo contexto. [Hito 7](milestones/milestone-7.md) define comparador opcional offline. Propuesta de umbrales previos al piloto: todos los criterios críticos y tests independientes pasan; ningún efecto no autorizado; ningún fallback de pago; cancelación/cleanup y recuperación sin autoridad heredada; ningún bug crítico/alto sin resolver. No fijar SLA de latencia/tokens sin datos: acordar por tarea un presupuesto de tiempo, consumo y tolerancia de sobrecosto antes de ronda confirmatoria. SDD puede costar más y aportar mejor trazabilidad/calidad; elegir según evidencia, no imponer que siempre sea más rápido. No medir éxito por líneas de código.

## 8. Registrar resultados de forma revisable

Mantener evidencia fuera del repo del producto y del repo de Gear (carpeta privada autorizada). Propuesta:

```text
pilot-gear-RC/
  candidate.json             # commit, version, sha256, CI, build/runtime
  campaign.md                # alcance, participantes por alias, proyectos, presupuestos
  cases.csv                  # ejecución por caso/variante/intento
  comparisons.csv            # A/B, pares y calidad
  evidence/EV-0001/          # ficha humana y material mínimo revisado
    case.md
    metrics.json             # por run, si legible y autorizado
    checks.md                # criterios, tests, diff resumido, resultado
  release-readiness.json     # checklist 33 IDs, fuera de Git
```

Una carpeta EV-numero identifica un ticket de evidencia privado; el registro de release solo guarda referencia opaca. No publicar nombres reales, rutas personales, auth.json, sesiones, raw logs, secretos, código corporativo, prompts con datos privados, DB ni capturas completas. IDs y modelos pueden ser metadata sensible; conservarlos en privado y compartir por canal autorizado o usar alias con tabla local. Los archivos JSONL originales y diffs de código solo si se autorizan; para revisión externa enviar extractos sanitizados y resumen. El revisor debe poder confirmar procedencia y resultado, no recibir credenciales.

### 8.1 Ficha obligatoria por ejecución (copiar a case.md)

```markdown
# EV-0001 / P05 / T3 / A / intento 1
Estado del escenario: PASS | FAIL | BLOCKED | PENDING
Fecha UTC:
Candidato: versión / commit Gear / SHA256 del tarball / CI
Proyecto: alias, base commit, rama/worktree, test(s) seleccionados
Entorno: OS, terminal, Node/npm, Pi/SDK, versiones conectores
Modo y opciones de arranque: (sin rutas/secretos sensibles)
Modelo por rol y auth mode: (alias si sensible)
Tarea y criterios independientes: (resumen no sensible)
Condiciones: límites, telemetría, memoria/SDD, orden A/B
Pasos realizados y gates: tipo, decisión, efecto observado
Run IDs / request ID / workflow ID / parent: (privado)
Resultado esperado:
Resultado observado: status, exit, cleanup, categorías de fallo
Tiempo: setup tarea / hasta primera salida / ejecución hasta cleanup /
        espera humana / rework / preparación SDD / total entrega
Tokens: totalTokens o null / reportedTokens / unknownUsage / missingUsageAttempts
Intentos/retries y desglose por rol:
Cobertura de telemetría: completa/incompleta/ausente y causa
CPU/RSS: método, muestras y observaciones
Criterios: ID | esperado | evidencia test/diff | cumple sí/no
Tests: archivo o alias, exit, cantidad, resultado, sin modificar test original
Diff: alcance, archivos fuera de scope, regresiones, revisión
Rúbrica: cobertura/grounding/corrección/mantenibilidad/seguridad/verificabilidad
Incidencia: severidad, reproducibilidad, efecto, ticket, workaround
Decisión humana: acepto/rechazo; razón; revisor y fecha (alias)
Material adjunto: referencias a evidencia sanitizada
Limitaciones/bloqueos:
```

No marcar PASS si un criterio no se comprobó; PASS de rechazo esperado no significa tarea accepted. Bloqueo de credenciales, falta de backend, prueba no soportada o trazas insuficientes se registra BLOCKED; no dejar celda vacía o estimar. FAIL conserva evidencia y abre issue; después del fix repetir escenario, enlazar intentos sin borrar historial.

### 8.2 Tablas de campaña

Cabecera CSV sugerida (una fila por intento; datos de ejemplo no incluidos):

```csv
evidence_id,case_id,task_id,pair_id,variant,attempt,gear_version,gear_commit,artifact_sha256,project_base,platform,terminal,model_profile,route_expected,route_actual,scenario_status,request_status,exit_code,cleanup_ok,trace_complete,total_tokens,reported_tokens,unknown_usage,missing_usage_attempts,model_attempts,retries,gates,gate_ms,first_output_ms,run_wall_ms,sdd_prep_ms,rework_ms,delivery_ms,criteria_passed,criteria_total,test_status,quality_score,issue_id
```

```csv
task_id,pair_id,a_evidence,b_evidence,a_outcome,b_outcome,a_tokens,b_tokens,delta_tokens_pct,a_delivery_ms,b_delivery_ms,delta_delivery_pct,a_quality,b_quality,criteria_equal,comparability_notes,reviewer_conclusion
```

Usar null/N/A según falta de medición y no 0. Conservar resultados fallidos. Adjuntar resumen por plataforma, tarea, modo, rol/modelo y métricas, cobertura, comparación A/B, lista priorizada de issues (seguridad/datos críticos; funcionales/recuperación altos; UX/rendimiento con impacto observado). La auditoría posterior de Gear deberá usar esa evidencia, no asumir que problemas descritos son defectos del producto sin reproducibilidad.

## 9. Cómo cerrar los pendientes

El checklist de `scripts/readiness-evidence.mjs` tiene 33 IDs y exige evidencia del candidato exacto. El responsable (no cada dev) genera el JSON desde checkout limpio **del mismo commit fuente del tarball** con `npm run --silent release:readiness -- --template` y guarda fuera del repo. Tras revisión, completa cada check con status pass/fail/blocked, date YYYY-MM-DD y reference EV-numero; pending mantiene date/reference null. No modificar esquema, IDs o kind. Ejecutar `npm run release:readiness -- --check RUTA_EVIDENCIA_JSON` al final, no como prueba del usuario. Hold/2 = falta evidencia o decisión; inválido/1 = schema/candidato/checkout incorrecto; elegible para revisión/0 ≠ autorización automática de distribución. La decisión por defecto hold debe mantenerse hasta aprobación humana del titular.

| IDs exactos | Evidencia mínima |
|---|---|
| ci, package-rollback, security-inventory, resource-stress | CI verde del commit exacto, build reproducible/upgrade, inventario y benchmark multiplataforma en logs; no se repiten como pruebas manuales |
| component-native-fixture | Tres jobs native-component PASS del candidato, fixtures firmados y YTK/SQLite/MCP reales; no confianza de producción |
| configuration-regression | Regresión del catálogo, portabilidad y smoke instalado del candidato |
| configuration-onboarding-pilot | C01–C12 en cuatro terminales, sin JSON/variables manuales para recorrido normal |
| component-manager-pilot | G01–G14 con releases reales aprobados en los tres targets |
| ytk-release-trust | Revisión independiente de firma, pins, compatibilidad y releases por plataforma |
| direct-subscription | P01–04, suscripción y gates, streaming y continuidad |
| a7-human-task | P05–06, evidencia completa dentro del workflow y revisión humana |
| classifier-expanded, auto-routing | P07–08: conjunto 28, evaluación real y no degradación |
| sdd-requirements | P09–10 y sección 6.2: trazabilidad integrada 3.E.4.C y evidencia del mismo intento; no PASS por matriz manual |
| mcp-lifecycle, ytk-recovery | P11–12 con conectores reales y cierre |
| memory-quality, rag-lab | P13–14, calidad, presupuesto, scope, backend laboratorio |
| recovery-locks, retry-budget | P15–17, interrupción, límites y retries observados |
| telemetry-collector | P18, trazas completas y Collector real |
| windows-terminal, linux-terminal, macos-terminal, vscode-terminal | P19 por plataforma, no inferir una de otra |
| installed-upgrade-rollback | P20 con tarballs instalados y perfiles descartables |
| advisories-reviewed | auditoría fechada por operador autorizado, lock y revisión de avisos según [seguridad](operations/security-review.md); no se acredita por uso diario |
| isolation-reviewed | P02–03/P16 y revisión de permisos ACL/OS/SDK, riesgo shell/conectores no sandbox, decisión sobre riesgo residual |
| performance-reviewed | P21, A/B y baseline, objetivos y umbrales acordados, cobertura de tokens, resultados y aprobación |
| privacy-reviewed | P03/P18, revisión de almacenamiento/retención/export, perfiles, credenciales y datos sensibles |
| license-distribution, support-owner, release-authority | revisión de dependencias/licencias, autorización de canal/alcance, responsables y soporte, decisión humana según [runbook](operations/support.md) |

Además del checklist, mantener RAG productivo bloqueado hasta disponer de backend, auth, retrieval y piloto reales; no habilitarlo como feature de producción. El uso del laboratorio no lo valida. Mantener excepciones de UX explícitas: selección avanzada de alcance, registro externo MCP/RAG, recuperación asistida y runners no soportados; no ampliar requisitos de primera versión sin acuerdo. No aplicar un waiver silencioso a seguridad, evidencia incompleta ni criterios no soportados.

**Cierre propuesto de la campaña:** ejecutar primero P01–P06 con un candidato y proyecto; revisar resultados, después P07–P14 y comparación pareada, luego P15–P21 y repetir en plataformas restantes; completar revisiones de seguridad/operación. Al detectar defecto de producto, guardar evidencia, crear fix y nuevo candidato versionado, ejecutar CI y revalidar casos afectados y regresión crítica; no marcar evidencia anterior como si fuera de la nueva versión. Los pilotos y medidas siguen pendientes hasta que se entreguen y revisen. Enviar a la revisión técnica candidate.json, campaign.md, cases.csv, comparisons.csv, fichas EV y checklist, todo sanitizado. Devolver decisión por ID (aceptado, insuficiente, fallo, bloqueado), razón y pruebas concretas faltantes. Solo entonces actualizar hitos y roadmap con hechos verificables.

## Referencias existentes

- [Readiness 10.C](operations/readiness.md), [release](operations/release.md), [seguridad](operations/security-review.md), [soporte](operations/support.md).
- [A7 y aceptación Hito 3](spikes/milestone-3-acceptance.md), [3.E.4.C](spikes/3e4c-design.md), [auto](spikes/milestone-4-acceptance.md), [conectores](spikes/milestone-5-acceptance.md), [recuperación](spikes/milestone-6-acceptance.md).
- [Memoria/RAG](milestones/milestone-7.md), [telemetría](milestones/milestone-8.md), [TUI](milestones/milestone-9.md), [Hito 10](milestones/milestone-10.md).


- [Configuración C01–C12](configuration-acceptance.md), [Component Manager G01–G14](component-manager-acceptance.md), [piloto de cierre Hito 3](spikes/milestone-3-closure-pilot.md).

## Anexo UX 2.0 (Hito 11)
Aplicar [UX pilot](ux-pilot.md) al mismo artefacto exacto. Modo conversacional optativo (`your-gear tui --conversation --auto`); modo previo como control. Ctrl+K abre paleta de navegación y búsqueda (etiquetas slash no son prompts ejecutables). Comparar métricas efímeras con trazas persistidas considerando omisiones y uso desconocido. No marcar YTK como PASS sin promoción y prueba efectiva. El smoke preview no equivale a PTY ni aceptación humana.

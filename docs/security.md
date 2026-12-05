# Seguridad y ejecución — política vigente y límites

**Corte:** Hito 10.B en revisión; ver [auditoría de hardening](operations/security-review.md). Las evidencias históricas se conservan. El prototipo NO es un sandbox ni un sistema DLP. Usar workspaces descartables y código confiable mientras estén pendientes las pruebas reales del Hito 3. CI multiplataforma verifica contratos, fixtures y paquete, no aislamiento de OS ni inferencia real.

## Fronteras de autorización

| Vía | Control vigente | Límites |
| --- | --- | --- |
| Directo read | Política de ruta, lectura dentro del workspace | No detecta todos los secretos; sin gate interactivo por lectura |
| Entrada --auto (4.B.2) | Clasificador sin tools, revisión interactiva, coincidencia de recomendación y selección, requisitos explícitos y gates de cada ruta | Envía prompt al clasificador y a la ruta elegida; no es sandbox ni prueba de clasificación correcta; sin fallback ni alcance inventado |
| Directo write/edit/bash | Vista previa y autorización por operación, sin TTY se deniega | Bash puede afectar fuera del workspace y heredar entorno |
| Skill explícita | Validación de ruta antes de cargar; no autodescubrimiento | Texto no confiable, no elimina la necesidad de gate |
| MCP directo | Registro de usuario, gate de arranque, allowlist exacta y aprobación por llamada | El servidor puede iniciar efectos fuera de las tools, heredar entorno y crear descendientes |
| Clasificador / planner / verifier | Sesiones sin herramientas; validación de JSON | No garantiza veracidad de razonamiento ni ausencia de inyección |
| Contexto task | Selección acotada, vista previa y consentimiento de envío | Archivos seleccionados únicamente, no DLP ni inventario completo |
| Executor task | Ruta task recomendada y elegida, plan/entrada y snapshot vigentes, contrato de evidencia y selección de tests (3.C.3.C), gate de inicio y por read/write/edit | Alcance semántico supervisado, no enforcement exhaustivo; efectos previos pueden persistir |
| Tests task | Archivo Node explícito, preview, gate, relectura, timeout y límite de salida | Código/imports arbitrarios, red, filesystem, entorno y procesos; no sandbox |
| Planificación SDD (3.E.4.A) | Proceso externo autorizado, schema y specs completas, revisión local, divulgación explícita y revisión de plan, relectura de digests | Sin sandbox del proveedor, sin garantía contra TOCTOU ni inyección semántica; no ejecución ni aprobación reutilizable |
| Ejecución SDD inicial (3.E.4.B) | Plan aprobado en la misma ejecución, contexto y tests seleccionados, gate de inicio, allowlist exacta de escritura, aprobaciones por operación, verificación y aceptación separadas | Archivos solo existentes; cambios parciales posibles y sin rollback; lectura dentro del workspace requiere autorización; no sincroniza ni archiva specs; no es sandbox. Un caso real de laboratorio pasó con revisión delegada; no generaliza seguridad ni cobertura |
| Verificación | Consentimiento de envío de evidencia, esquema por criterio, fuentes aprobadas citadas (3.C.3.C) y aceptación final humana | Exit-zero no prueba cobertura ni relevancia; evaluación parcial |
| YTK | Registro exclusivo del usuario, scope, autorización de inicio; checkpoints opt-in con preview | Binario confiable puede migrar DB y acceder a recursos; sin aprobación por checkpoint tras consentir |
| Recuperación | Journal del mismo workspace, referencia exacta, revisión humana y nuevos gates | Sin lock global, rollback, replay ni garantía de que el padre dejó de ejecutar |

El gate debe ocurrir antes de efectos. Una recomendación, un hash, una memoria o una aprobación histórica no son permisos. No ampliar alcance por salida del modelo. Se excluyen rutas protegidas conocidas, entre ellas .git, .ssh, .pi, .your-gear, .ytk-memory, .ytk-memory.json, .env y archivos de credenciales conocidos. El Context Engine añade restricciones sobre archivos ocultos, enlaces, hardlinks, tamaños y tipos. El control de paths tiene riesgo TOCTOU y no cubre todos los alias o secretos. No usar un proceso MCP no confiable.

## Información sensible y autenticación

- Modo suscripción usa Pi ModelRuntime; API key solo opt-in por entorno, sin fallback. Ver [ADR-002](decisions/ADR-002-model-auth.md). La configuración de modelos del proyecto no concede autorización comercial ni activa modo API.
- El prompt se envía al proveedor seleccionado; las vistas previas de contexto y evidencia pueden incluir datos sensibles. Los errores redactados y trazas omiten argumentos/resultados en rutas específicas, no garantizan eliminar todos los secretos. Revisar terminal, logs, capturas y permisos.
- Las sesiones Pi persistidas pueden guardar conversaciones y tool results sin cifrado. El journal registra metadatos y referencias, no prompts/código crudos; la cabecera v2 añade UUID de solicitud y modo solicitado, no autoridad. Hashes no anonimizan ni constituyen firma; un journal local no es un registro a prueba de manipulación. Checkpoints YTK pueden contener datos sensibles derivados del plan y rutas; revisar preview, no almacenar secretos. No hay retención automática ni auditoría inmutable. No incluir DBs, auth, logs ni secretos en git.
- YTK recibe solamente operaciones del adaptador, no herramientas concedidas al LLM. Proyecto y área son alcance lógico, no aislamiento OS. Verifica ID/subjectKey/digest/scope y lifecycle; si falta memoria válida, usar recuperación manual. No reintentar automáticamente una escritura incierta. Puede quedar un checkpoint huérfano ante una caída entre SQLite y JSONL. La memoria recuperada se revisa antes de enviarla al LLM; no se confía como estado actual.

## Fallos y cancelación

Se usan señales de cancelación, aprobaciones serializadas y bloqueos después de rechazo/cancelación. Código 130 cuando se procesa cancelación, no se garantiza detener todos los descendientes o revertir efectos. Sin rollback. No se acepta una tarea sin evidencia respaldada y revisión humana. Un workflow sin cierre puede estar activo o haber fallado su registro: comprobar procesos antes de recuperar. Los archivos dañados no se reparan automáticamente. El lock cooperativo del workspace protege invocaciones participantes con el mismo directorio de usuario; no protege procesos externos ni es un lock global.

## Evidencia y deuda de validación

- Hitos 0/1: usuario reportó Windows con inferencia, streaming, herramientas, rutas externas, no-TTY, cancelación y continuidad; no prueba exhaustiva ni modelo/Node exactos registrados. Ver [registro histórico](spikes/manual-smoke-windows.md).
- Hito 2: CI/fixtures cubren arranque MCP, gates, cancelación y paquete instalado; [aceptación Windows](spikes/milestone-2-acceptance.md) registrada. La llamada extra no autorizada se forzó con modelo simulado, no real; el servidor no está aislado.
- Hito 3: CI de PR #22 [exitoso](https://github.com/lucasjaviluna/your-gear/actions/runs/45504735165) en Linux, Windows y macOS (typecheck, tests, build/pack/install/smoke); modelos simulados y servidor MCP fixture. [Aceptación manual](spikes/milestone-3-acceptance.md), evaluación semántica y smoke con binario YTK real pendientes.
- Antes de producción: aislamiento de procesos/filesystem, pruebas adversariales de rutas, exposición y concurrencia, políticas de datos/retención, compatibilidad real por plataforma, cancelación de procesos y revisión de logs. No declarar garantía integral a partir de CI.
# Inspección experimental de OpenSpec

`openspec inspect` requiere ruta absoluta a un script local, terminal y autorización previa; corre Node y el script con permisos del usuario. Rechaza enlaces simbólicos y duros en el árbol y compara sus contenidos y el script antes y después de la autorización, entre procesos y al finalizar. La respuesta de estado debe pasar validación de raíz antes de iniciar `validate`. Eso no cubre dependencias del script, ni evita carreras posteriores ni confina el proceso o sus descendientes. Se usa un directorio de configuración temporal y se eliminan variables Node relevantes; no es aislamiento de red, credenciales o sistema de archivos. Se limitan tiempo y salida, se exige OpenSpec 2.2.0 y se valida la raíz devuelta. No se consume contenido ni rutas de artefactos; la validación estructural no autoriza efectos ni demuestra corrección. No habilita SDD automático. Smoke interactivo en Windows con fixture; aceptación en otras plataformas pendiente.

`openspec review` muestra el contenido de archivos seleccionados y contexto predeterminado antes de su confirmación; puede contener datos sensibles y no se envía a modelos. Usa los límites de lectura de contexto y comprueba su digest después de la revisión. No prueba corrección semántica, completitud de todas las specs ni ausencia de carreras posteriores, y la confirmación no autoriza ejecución o divulgación posterior.

Los indicadores de lifecycle (4.C.1) son conservadores: efectos posibles no prueban modificaciones; respuesta parcial no certifica trabajo. El journal sigue siendo histórico, no autoridad. El cierre fallido se reporta aparte de la aceptación; no asumir rollback ni reanudar automáticamente. No se guardan nuevos contenidos en los diagnósticos.

### Política de conectores (5.A.1)

Solo la configuración de usuario `connectors.json` controla elegibilidad de memoria/MCP/SDD. Ausencia conserva selección explícita, false impide selección por la ruta correspondiente. Una política inválida falla cerrada para conectores; no bloquea direct sin conectores. El workspace no puede habilitar servidores ni anular denegaciones. No otorga permisos, no revoca procesos existentes, no es sandbox ni bloqueo de ejecución de binarios vía otras herramientas autorizadas. El inventario no inicia procesos y omite comandos, argumentos, rutas y scope concreto; nombres de servidores y conteos son metadatos. Verificar permisos del directorio de usuario; no se auditan ACL ni se garantiza inmutabilidad durante la sesión.

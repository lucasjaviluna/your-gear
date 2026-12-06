# Hito 3 — Piloto de cierre con candidato instalado

Fecha de preparación: 2026-12-06. Base: PR #77 y #78 integrados, CI 47714210667 y 47715306133 verdes. No sustituye el piloto integral 10.C posterior al cierre de 9.D ni convierte un CI verde en aceptación real.

## Preparación única

Usar una cuenta/VM de prueba o un perfil autorizado, con Node compatible, Pi autenticado y OpenSpec 2.2.0 confiable. Instalar un único candidato local según [release](../operations/release.md), en prefijo de prueba. Registrar commit exacto y SHA-256 del tarball, versión, OS, terminal, Node y modelos por rol. No usar un paquete global previo de versión desconocida. No compartir tokens, auth.json, prompts privados, stdout/stderr crudos ni credenciales. Los fixtures son sintéticos; no usar el proyecto habitual ni YTK personal. Settings/Doctor deben mostrar auth y política SDD compatibles; no cambiar a API automáticamente.

El checkout correspondiente al candidato conserva los scripts de laboratorio; no se empaquetan en el ejecutable. Crear dos workspaces descartables desde ese checkout:

```powershell
$task = node scripts/prepare-request-lab.mjs task
$sdd = node scripts/prepare-request-lab.mjs sdd
```

No se ejecutan modelos ni tests durante preparación. No reutilizar un fixture tras una modificación: crear otro. Los comandos siguientes abren el ejecutable instalado; no son pruebas aisladas de funciones.

## A7 — Task con evidencia dentro del workflow

En terminal, abrir el workspace task y lanzar la TUI con contexto y test explícitos:

```powershell
Push-Location $task
your-gear tui --run-task --context retry.cjs --context README.md --verify-test retry.test.cjs
```

Ingresar en la sesión:

> Implementar un único reintento síncrono ante excepción en retry.cjs y documentarlo en README.md. Mantener la firma y el test existente sin modificarlo. Verificar con retry.test.cjs los tres casos ya presentes: éxito sin reintento, recuperación tras una excepción y propagación del segundo error sin tercer intento. No introducir dependencias ni comprobaciones externas que no estén en el contexto aprobado.

Revisar recomendación task y selección; contexto exacto; plan con evidencia pertinente para cada criterio; inicio y escrituras individuales; prueba seleccionada; evidencia y revisión final. No responder automáticamente a gates. Si classifier recomienda simple o clarify, registrar y preparar un intento aclarado en fixture nuevo; no forzar ni contar PASS.

Esperado: los tres tests pasan dentro del workflow sin truncamiento, solo cambios pertinentes, test idéntico, todos los criterios respaldados, revisión humana real aceptada y journal accepted. Ver Historial y Métricas (telemetría local opt-in). El resultado de la sesión, no el código de salida al cerrar la TUI, identifica aceptación. Registrar workflowId/requestId/runId y referencias protegidas de evidencia. Verificar diff de los tres archivos al terminar; una prueba ejecutada por separado no sustituye evidencia interna. Salir de la TUI y regresar al checkout.

## SDD — 3.E.4.C en ejecución real

En otro fixture limpio, con ruta absoluta a openspec.js del paquete 2.2.0 y política SDD explícitamente habilitada:

```powershell
Push-Location $sdd
your-gear tui --auto --openspec-script $openspecJs --change add-retry --context retry.cjs --write-file retry.cjs --verify-test retry.test.cjs
```

Ingresar:

> Implementar el change OpenSpec add-retry, respetando sus tres escenarios y el alcance de escritura autorizado. Mantener firma, test existente y artefactos OpenSpec sin cambios. Verificar con retry.test.cjs.

Esperado: clasificación SDD, revisión local del proveedor y artefactos, contexto y divulgación; catálogo de tres escenarios y matriz con IDs exactos, retry.cjs y retry.test.cjs; aprobación humana; ejecución limitada; tres pruebas dentro del workflow; tres filas ready-for-human-review; verificador de criterios y revisión final humana accepted. En la vista Plan (Tab, PgUp/PgDn), comprobar la sección TRAZABILIDAD SDD: contador, digest, delta, requisito, escenario/operación, estado y rutas de evidencia. La vista es de consulta, no un gate nuevo; el historial persistente no conserva la matriz completa. Revisarla antes de enviar otra solicitud o cerrar la sesión. Revisar que la matriz sea pertinente, no solo que tenga filas. Confirmar que los artefactos OpenSpec y el test quedaron idénticos. No sync/archive ni marcado automático de tareas. Si falta cobertura, no aprobar.

Repetir en un fixture nuevo con rechazo de test o revisión final: nunca accepted. Repetir con rechazo de plan/matriz: no iniciar executor. No usar outputs de otro intento como evidencia. Para variantes REMOVED/RENAMED y lifecycle, usar [laboratorio separado](openspec-lifecycle-evaluation.md), con OpenSpec real y no el repositorio habitual.

## Clasificador — evaluación ampliada

Excepción intencional al uso manual de TUI: una evaluación repetible de 28 solicitudes sintéticas es un benchmark por lotes, no una tarea de desarrollo ni un gate automático. Desde el checkout del candidato y Node compatible, apuntar al **dist/cli.js instalado**, no al shim .cmd ni a un dist antiguo.

```powershell
node scripts/eval-classifier.mjs --cli $installedGearJs --json > classifier-evidence.json
$LASTEXITCODE
```

Bash/zsh: misma invocación y registrar $? después. $installedGearJs es la ruta absoluta a la entrada JS del candidato instalado; verificar contra la instalación. El evaluador usa un cwd temporal sin configuración de proyecto y conserva configuración de usuario y entorno efectiva. Ejecuta exclusivamente --analyze-only, sin aprobar herramientas. Consume uso del proveedor (28 solicitudes, más retries si configurados). No reutilizar resultados históricos de 12 casos.

El JSON incluye versión de manifiesto, SHA-256 de entrada y fixture, Node/OS/arch, modelo seleccionado observado, caso/esperado/obtenido/duración y métricas agregadas. No contiene prompts o respuestas completas. La huella de entrada no representa el hash de todo el paquete; conservar commit/tarball verificado aparte. La identidad seleccionada no certifica backend real. Revisar IDs de modelo antes de compartir. PASS de benchmark exige 28/28, cero errores, cero subclasificaciones y modelo/proveedor/modo consistente; discrepancias se analizan sin cambiar expectativas para hacer verde una corrida. Un fallo de auth o identidad no observada no cuenta como evaluación semántica exitosa.

## Registro de evidencia (copiar por candidato, no sobrescribir histórico)

| Caso | Estado inicial | Evidencia requerida |
|---|---|---|
| A7 | PENDING | workflow accepted, revisión humana, 3 pruebas internas, diff y contrato |
| SDD positivo | PENDING | workflow accepted, 3 escenarios listos, revisión humana, artefactos/test intactos |
| SDD negativo | PENDING | intentos de rechazo separados y ausencia de aceptación |
| Classifier 28 | PENDING | JSON, código, modelo, hash de fixture/entrada y tarball |
| Lifecycle | PENDING | decisión explícita de alcance + laboratorio externo acordado |

Fecha UTC, candidato (commit/tarball/version), entorno, modelo por rol, responsable de revisión, IDs de workflow/run, estado PASS/FAIL/BLOCKED, razón y referencia EV-N al registro privado. Añadir tokens reportados (null si desconocidos), duración y número de intentos desde Métricas cuando disponibles; no inventar cifras ni facturación. Confirmar que se revisó el resultado y cada permiso. No guardar evidencia falsa ni marcar PASS solo por test automatizado. El checklist 10.C mantiene sus propios criterios; un PASS de este fixture no certifica producción.

## Decisión de cierre

Tras validar el candidato, actualizar [Hito 3](../milestones/milestone-3.md) con evidencia observada y límites. La propuesta Sync/Archive externo requiere confirmación explícita de alcance; no constituye implementación de esos workflows. Mantener Hito 3 abierto hasta resolver todos los bloqueos acordados. Este documento y el evaluador preparan la prueba; no acreditan inferencia real ni aceptación.

# Hito 4 — Aceptación integral (4.C.2)

Estado: **pendiente de ejecución interactiva con modelo real**. CI comprueba módulos integrados, SDK con respuestas simuladas, filesystem, proceso Node de tests, journal y proveedor OpenSpec simulado. No prueba el diálogo completo del CLI con TTY ni la inferencia real. Las aprobaciones de los tests son fixtures, no aceptación humana. El Hito 3 mantiene sus pendientes (A7, 3.E.4.C, evaluación ampliada).

## Preparación (PowerShell; Windows, Node >=22.19.0)

Desde el checkout actualizado:

```powershell
git pull origin main
npm ci
npm run typecheck
npm test
npm run pack:check
$root = (Get-Location).Path
$gear = Join-Path $root 'dist/cli.js'
node $gear auth status
node $gear models
$lab = node (Join-Path $root 'scripts/prepare-request-lab.mjs') task
Set-Location $lab
```

No cambiar auth ni usar API keys para estos casos salvo decisión explícita del usuario. Usar la sesión Pi autorizada existente. No usar proyectos reales. Cada caso que modifique archivos requiere laboratorio nuevo (volver a $root y repetir el script). Bash equivalente: `root="$PWD"; gear="$root/dist/cli.js"; lab=$(node "$root/scripts/prepare-request-lab.mjs" task); cd "$lab"`. No instalar OpenSpec automáticamente: el caso SDD requiere el script JS absoluto de una instalación confiable 2.2.0.

## Matriz de aceptación

| Caso | Acción | Resultado exigido |
|---|---|---|
| R1 | Direct y auto simple; confirmar ruta | completed, UUID único, stdout de respuesta, fases coherentes; sin journal nuevo |
| R2 | Auto simple; rechazar ruta | cancelled, exit 1, sin executor ni posibles efectos de ejecución |
| R3 | Auto con solicitud incompleta; confirmar clarify si recomendada | needs-clarification, exit 1, sin ejecución |
| R4 | Auto task sin pruebas; confirmar si recomienda task | blocked, exit 1; no inicia executor ni descarta alcance |
| R5 | Auto task con contexto y prueba explícita; aprobar gates pertinentes | accepted solo con 3 escenarios registrados, evidencia suficiente y aceptación humana; journal correlacionado |
| R6 | Task auto: repetir rechazando separadamente contexto, plan, inicio, escritura, test y revisión final | nunca accepted; revisar cambios y riesgo parcial de cada intento |
| R7 | Auto SDD con change y escritura explícita; revisar cada gate | accepted solo con evidencia y aceptación humana; solo retry.cjs modificado; spec y test intactos |
| R8 | SDD auto con scope ausente/incorrecto, o rechazo de arranque | no executor, nunca accepted; el indicador de posibles efectos externos es conservador |
| R9 | Ctrl+C durante revisión y durante streaming directo | cancelled/130 si procesado; con texto emitido, partialResponse true; no fallback |
| R10 | Modelo inexistente o fallo de proveedor en laboratorio | failed, exit no cero, sin fallback; fase del error registrada |
| R11 | Recuperación guiada de registro sin cierre en laboratorio | nuevo UUID de request/workflow, vínculo al padre, nuevas aprobaciones; padre intacto |
| R12 | Task explícita sin --record y consulta de registro anterior v1/v2 | fases y resultado sin workflowId para task no registrada; v1/v2 legibles |
| R13 | Auto con opciones en terminal no interactiva | rechazo antes del modelo; sin creación de workflow |

Registrar recomendaciones reales; no forzar un resultado, no aprobar por cumplir la matriz. Una recomendación inesperada o plan con incógnitas deja el caso inconcluso y requiere análisis. Un rechazo deliberado se considera aprobado solo si el bloqueo y los efectos coinciden con lo esperado.

## Comandos principales

```powershell
node $gear "Respondé hola y no uses herramientas"
node $gear --auto "Respondé hola y no uses herramientas"
node $gear --auto "Arreglá el problema"
$task = 'Implementar un único reintento síncrono ante excepción en retry.cjs y documentar el comportamiento en README.md. Mantener firma y test existente. Verificar éxito sin reintento, recuperación tras una excepción y propagación del segundo error sin tercer intento mediante retry.test.cjs.'
node $gear --auto $task
node $gear --auto --context retry.cjs --context README.md --verify-test retry.test.cjs -- $task
$LASTEXITCODE
node $gear workflows
node $gear workflow UUID
```

Para R5 comprobar que hay una clasificación y revisión, que los IDs de inicio/resultado/journal coinciden y que el plan incluye las fuentes de evidencia de los tres escenarios. El journal registra la prueba y el verificador debe respaldar las fuentes. Ejecutar `node --test retry.test.cjs` después sirve para inspección independiente, no para suplir evidencia del workflow. Comparar el hash del test original/final; no aprobar cambios del test. R6 usa un laboratorio por rechazo; no aprobar operaciones restantes automáticamente.

### SDD

```powershell
Set-Location $root
$lab = node (Join-Path $root 'scripts/prepare-request-lab.mjs') sdd
Set-Location $lab
$openSpec = 'C:/ruta/absoluta/openspec.js'
node $gear --auto --openspec-script $openSpec --change add-retry --context retry.cjs --write-file retry.cjs --verify-test retry.test.cjs -- "Implementar el cambio contractual add-retry según proposal, design, tasks y specs OpenSpec; respetar el scope y verificar los tres escenarios de éxito, excepción transitoria y propagación del segundo error."
$LASTEXITCODE
node $gear workflows
```

Reemplazar la ruta por la real. El laboratorio genera artefactos candidatos; confirmar su validación con OpenSpec real, no se certificó aquí. Si el clasificador recomienda task/simple, registrar el resultado; no usar una confirmación que reduzca la ruta. El comando explícito `openspec run` puede verificar el proveedor por separado, pero no cuenta como aceptación del dispatcher auto. Revisar el hash de las specs y del test antes/después. No marcar tasks ni sync/archive.

### Cancelación, error y recuperación

Para R9 usar una respuesta suficientemente larga y Ctrl+C tras observar texto; si termina antes, repetir con otra solicitud sintética. En revisión, no deben aprobarse nuevas operaciones. R10 usar modelo inexistente en una configuración local del laboratorio y restaurarla al terminar; registrar el error sin secretos. R11 seguir el procedimiento de interrupción del [Hito 3](milestone-3-acceptance.md): solo workspace descartable, PID exacto, detener durante un gate sin pruebas ni procesos hijos en curso, verificar que terminó. Ctrl+C que cierra cancelled no es un registro recuperable. No editar journals reales. Con el ID del registro sin cierre:

```powershell
node $gear --recover UUID --context retry.cjs --context README.md --verify-test retry.test.cjs "Inspeccionar el estado actual y completar únicamente el trabajo pendiente del reintento y documentación; conservar el test."
node $gear workflow UUID
node $gear workflows
```

Confirmar parentId/parentDigest en metadata recovery del hijo y parentWorkflowId en resultado. No reproducir permisos ni comandos. No hay garantía de que la interrupción no haya dejado efectos ni recuperación de registros cerrados. Para R13 usar redirección o el smoke de paquete automatizado.

## Registro de resultados

Completar fecha, commit, SO, Node, modo de autenticación, provider/modelo por rol, versión de OpenSpec si aplica, caso, ruta recomendada/elegida, requestId, workflowId, código, estado, última fase, indicadores parciales, comprobación de archivos/tests, resultado esperado vs observado y PASS/FAIL/INCONCLUSIVE. No guardar tokens, prompts reales, salida con secretos ni base de memoria. Adjuntar únicamente evidencia de fixtures.

Cierre 4: R1–R13 con evidencia adecuada (R13 puede acreditarse con smoke multiplataforma), resultados inesperados resueltos o explícitamente acordados, CI verde y pruebas reales de rutas auto/task/SDD. No declarar aceptación a partir de tests simulados o PR mergeado. El Hito 5 puede prepararse en paralelo solo con pendientes visibles; no se certifica el Hito 3 ni seguridad de producción.

# Hito 5 — Matriz de aceptación de conectores

Estado: pendiente de ejecución humana. CI cubre configuración, resolución, lifecycle, fixtures MCP stdio y regresiones de memoria/journal; no sustituye binarios reales ni TTY. Usar solo un laboratorio descartable. No copiar credenciales ni datos reales, no instalar automáticamente conectores.

## Preparación (PowerShell)

Desde el checkout actualizado:

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test
npm run pack:check
$root = (Get-Location).Path
$gear = Join-Path $root 'dist/cli.js'
$lab = node (Join-Path $root 'scripts/prepare-connector-lab.mjs') | ConvertFrom-Json
```

Si disponés de YTK confiable, reemplazá la última línea por:
```powershell
$ytk = 'C:\ruta\absoluta\ytk-memory.exe'
$lab = node (Join-Path $root 'scripts/prepare-connector-lab.mjs') $ytk | ConvertFrom-Json
```

En el mismo proceso PowerShell, conservá el entorno y restauralo incluso ante error. Los comandos de diagnóstico no necesitan modelo. No hacer login en este home temporal.

```powershell
$oldHome = $env:HOME
$oldProfile = $env:USERPROFILE
$oldCwd = (Get-Location).Path
try {
  $env:HOME = $lab.home
  $env:USERPROFILE = $lab.home
  Set-Location $lab.workspace
  node $gear connectors list
  node $gear connectors check mcp healthy
  node $gear connectors probe mcp healthy
  node $gear connectors probe mcp missing
  node $gear connectors probe mcp broken
  node $gear connectors probe --optional mcp broken
  node $gear connectors probe mcp healthy
  # Repetir este último rechazando explícitamente el inicio.
  if ($lab.ytkConfigured) { node $gear connectors probe memory }
  Get-Content $lab.marker
} finally {
  Set-Location $oldCwd
  $env:HOME = $oldHome
  $env:USERPROFILE = $oldProfile
}
```

Consultar `$LASTEXITCODE` inmediatamente después de cada comando. Los fixtures healthy/missing/broken ejecutan procesos Node locales; el registro de eventos no debe tener tool-called. Antes de aprobar cada probe, verificar que el ejecutable, argumentos y workspace correspondan al laboratorio. Ejecutar nuevamente con un laboratorio nuevo para contar arranques sin confusión. Para desactivar, escribir **solo** en `$lab.agentDir/connectors.json` la política `{"schema":1,"mcpServers":{"healthy":false}}`; repetir probe healthy y verificar que el marcador no cambie. Eliminar ese archivo temporal para restaurar el estado. Para política global inválida probar JSON inválido en ese mismo archivo; no tocar el home real.

Bash: guardar root y gear absolutos, leer la salida JSON del preparador, usar `cd WORKSPACE` y ejecutar cada comando como `HOME=HOME_TEMP USERPROFILE=HOME_TEMP node "$gear" connectors ...`. Consultar `$?` inmediatamente. No cambiar el home de la sesión principal.

## Matriz

| Caso | Acción | Resultado esperado |
|---|---|---|
| C1 | list/check con registros | Sin arranque; eligible/configured no implica salud |
| C2 | probe healthy aprobado | available, exit 0, starting/ready/closing/closed; un arranque, ningún tools/call |
| C3 | probe missing aprobado | unavailable/blocked, exit 1; sin tools/call |
| C4 | probe broken requerido y opcional | unavailable; exit 1 y 0 respectivamente; sin retry |
| C5 | probe healthy después de C3/C4 | available; fallo previo no contamina otro conector |
| C6 | Rechazar healthy, repetir deshabilitado y sin TTY | denied, not-eligible e interactive-required; ningún arranque nuevo; no reutiliza consentimiento |
| C7 | Ctrl+C durante consentimiento | cancelled/130 si procesado; ningún arranque nuevo |
| C8 | YTK instalado en base descartable | probe memory available; sin guardado solicitado; ejecutar smoke:ytk aparte |
| C9 | OpenSpec 2.2.0 real | probe sdd disponible, validez y planificación separadas; rechazo no ejecuta script |
| C10 | Task con memoria opcional deshabilitada/fallida | journal local conserva progreso; no checkpoint falso; sin retry incierto; inspeccionar resultado |
| C11 | Recuperación sin memoria requerida | no inicia recuperación asistida; conserva manual y padre intacto |
| C12 | Direct/auto simple sin conectores | respuesta normal con auth Pi existente; ningún conector arrancado |

Para C8 usar desde el checkout `npm run smoke:ytk -- RUTA_ABSOLUTA_YTK`, que crea y elimina su propia base descartable; no acredita gates humanos, por eso se requiere también probe. Para C9 crear otro workspace mediante `node scripts/prepare-request-lab.mjs sdd`, entrar allí y ejecutar `node RUTA_GEAR connectors probe sdd RUTA_ABSOLUTA_OPENSPEC_JS add-retry` con home de laboratorio restaurable. No instalar ni inicializar OpenSpec desde el harness. Para C10–C12 usar los laboratorios de [Hito 4](milestone-4-acceptance.md) con Pi autorizado y política temporal propia de un usuario de pruebas; no copiar credenciales al home de diagnóstico ni modificar la política personal sin respaldo. La ruta task requiere contexto, tests y gates humanos; un fallo de memoria no implica aceptación del trabajo. Ver también [Hito 3](milestone-3-acceptance.md).

## Evidencia

Registrar fecha, commit, OS/Node, versión del conector, caso, status/exit, fases observadas y si hubo efectos; no incluir configuración, secretos ni contenidos de memoria. Marcar explícitamente PASS/FAIL/BLOCKED/NOT RUN por caso. Eliminar solo los directorios temporales creados para esta prueba tras verificar que los procesos finalizaron. No declarar Hito 5 aceptado por merge ni por CI; faltan los casos humanos y binarios disponibles. No se garantiza sandbox, terminación de descendientes, rollback ni disponibilidad futura.

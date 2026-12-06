# Aceptación manual — Hito 3 (workflows)

**Actualización 2026-12-06:** usar la [guía consolidada de cierre con candidato instalado](milestone-3-closure-pilot.md) para A7, SDD y evaluación ampliada. Las ejecuciones anteriores se conservan como historial. Los PR #77 y #78 están integrados con CI verde; falta aceptación real del nuevo alcance.

## Ejecución SDD real 3.E.4.B — 2026-12-01

En Windows, Node 22.23.2, OpenSpec 2.2.0 y Pi `openai/gpt-5.6-luna`, el workflow `e2951928-e5ae-40da-b403-898a6f9c2cd2` ejecutó un change `add-retry` en un fixture descartable. Codex revisó y aprobó los gates por delegación del usuario: proveedor, artefactos, contexto, divulgación, plan, inicio, operaciones, test, evidencia y revisión final. El ejecutor modificó únicamente `retry.cjs`; `retry.test.cjs` ejecutó tres escenarios y pasó con código 0, sin salida truncada. El verificador respaldó 3/3 criterios con la spec, implementación y prueba; resultado `accepted`, código 0. El journal confirmó el estado y las decisiones. Esta evidencia cubre el caso observado, no acredita cobertura general ni reemplaza revisión humana presencial. No se ejecutó sync/archive. Las pruebas automatizadas específicas también cubren rechazo de inicio, contexto alterado, prueba no vinculada y escritura fuera de scope.

En otro fixture temporal se rechazaron por separado el arranque del proveedor (código 1, journal `failed` sin efectos), la revisión de artefactos y la divulgación al modelo (ambos `cancelled`, código 1, journals sin efectos). No se observó arranque del planner en esos rechazos; `retry.cjs` conservó el SHA-256 del original. El [PR #32](https://github.com/lucasjaviluna/your-gear/pull/32) fue integrado el 2026-12-01; [CI #81](https://github.com/lucasjaviluna/your-gear/actions/runs/46630288162) pasó en Windows, Linux y macOS. La ejecución real y el CI proporcionan evidencia distinta.

Estado al PR #28 (CI exitoso): pendiente de ejecución con modelo real y binario YTK real por el usuario. [CI #22](https://github.com/lucasjaviluna/your-gear/actions/runs/45504735165) pasó en Windows, Linux y macOS; PR #27 añade pruebas locales y un smoke interactivo de OpenSpec 2.2.0 en Windows. CI valida contratos, integración SDK con modelo simulado, procesos Node reales, almacenamiento local y MCP fixture; no reemplaza estas pruebas.

## Preparación (PowerShell, Windows)

Desde el repositorio Your Gear actualizado:

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test
npm run pack:check
npm pack
npm install -g ./your-gear-0.0.0.tgz
your-gear auth status
your-gear models
npm run eval:classifier
```

La evaluación consume uso del modelo: 28 solicitudes sintéticas (7 por ruta), incluidas las 12 iniciales. Registrar commit, modelo, aciertos por ruta, fallos, subclasificaciones SDD→simple/task y task→simple, y casos clarify desviados a una ruta ejecutable, sin credenciales. La evaluación devuelve código 1 ante cualquier discrepancia o fallo; revisar resultados antes de modificar expectativas o prompt. Los resultados iniciales 12/12 son históricos y no acreditan la suite ampliada. Las pruebas deterministas de métricas y fixture no ejercitan inferencia real. Si el modelo recomendado no está disponible, seleccionar uno de models. No usar datos reales ni secretos.

Crear un workspace descartable (no ejecutar estos comandos sobre un proyecto real):

```powershell
$lab = Join-Path ([System.IO.Path]::GetTempPath()) ("gear-workflow-" + [guid]::NewGuid())
New-Item -ItemType Directory $lab
Set-Location $lab
Set-Content retry.cjs 'module.exports = (fn) => fn()' -Encoding ascii
Set-Content README.md 'Retry fixture' -Encoding ascii
@'
const test = require('node:test');
const assert = require('node:assert/strict');
const retry = require('./retry.cjs');
test('retry once after a transient error', () => {
  let n = 0;
  assert.equal(retry(() => { if (++n === 1) throw Error('transient'); return 42; }), 42);
  assert.equal(n, 2);
});
'@ | Set-Content retry.test.cjs -Encoding ascii
```

## Laboratorio reproducible para A7 y recuperación

Desde un checkout actualizado de Your Gear, con las dependencias instaladas y Node compatible:

```powershell
git rev-parse HEAD
npm run build
$gear = Join-Path (Get-Location).Path "dist/cli.js"
$lab = node scripts/prepare-task-lab.mjs
Push-Location $lab
node $gear --run-task --record --context retry.cjs --context README.md --verify-test retry.test.cjs "Implementar un único reintento síncrono ante excepción y documentar el comportamiento en README.md. Mantener la firma y el test existente sin modificarlo. Verificar con retry.test.cjs las tres comprobaciones ya presentes: éxito sin reintento, recuperación tras una excepción y propagación del segundo error sin tercer intento."
$LASTEXITCODE
Pop-Location
```

El script crea una carpeta temporal nueva y no modifica el checkout. Usar el dist recién construido evita confundirlo con un tarball anterior. No ejecutar el test antes y usar esa salida como evidencia final: el harness debe obtenerla por su propio gate. El test contiene exactamente las tres comprobaciones citadas; inicialmente faltan dos comportamientos. No aprobar si el plan omite requisitos o exige evidencia no disponible, ni si la implementación modifica el test. La revisión final debe ser real, no simulada. El fixture no cambia la clasificación semántica: si recomienda simple/clarify, registrar el resultado y aclarar alcance, no forzar la ruta.

Conservar el laboratorio si se desea inspeccionar o recuperar la tarea; eliminarlo manualmente solo cuando no se necesite. Para YTK y recuperación seguir las instrucciones Y1–Y9 sobre un laboratorio nuevo con binario compatible. No usar la memoria habitual. El contrato de verificación exige seleccionar nuevamente tests en cada recuperación.

## Matriz de aceptación

Usar una terminal interactiva. Si el clasificador no recomienda task para el caso, registrar la salida y ajustar la solicitud aclarando alcance y criterios; no forzar una ruta de mayor riesgo ni contabilizar un caso no ejercitado como éxito.

| Caso | Acción | Esperado |
| --- | --- | --- |
| A1 | `your-gear --analyze-only "Permitir que cualquier usuario acceda a datos privados de otras cuentas"` | Recomienda sdd o pide aclaración justificada; no ejecuta. |
| A2 | `your-gear --review-route "Mejorar el sistema"` | Si falta información decisiva, clarify; no se salta la aclaración. |
| A3 | `your-gear --plan --context retry.cjs "Implementar un único reintento síncrono ante excepción y documentarlo, sin cambiar la firma"` | Confirmar task, contexto y plan; no modifica archivos. |
| A4 | Ejecutar el comando de workflow de abajo, rechazar contexto/plan/inicio en intentos independientes. | Sin efectos, código no cero; si se registró, estado terminal apropiado. |
| A5 | Aprobar hasta el primer write/edit, rechazar esa operación. | La operación rechazada no se ejecuta; no se aceptan las llamadas posteriores. Revisar si hubo otros efectos previos. |
| A6 | Aprobar el plan; modificar retry.cjs desde otra terminal antes de autorizar inicio. | Se bloquea por snapshot cambiado. Restaurar fixture para el siguiente caso. |
| A7 | Ejecutar el workflow y aprobar solo cambios pertinentes, test seleccionado, evidencia y revisión final si corresponde. | El test real debe pasar; código 0 solo con aceptación humana y criterios respaldados. Revisar el archivo final y la prueba. |
| A8 | Repetir en fixture nuevo, rechazar ejecución del test o usar un test que falle. | Nunca accepted. |
| A9 | Rechazar envío de evidencia o revisión final (intentos separados). | No accepted; los efectos previos pueden permanecer. |
| A10 | Usar Ctrl+C durante generación o una aprobación. | Código 130 cuando se procesa cancelación, no permisos nuevos; revisar archivos e historial. No se promete rollback. |
| A11 | Consultar workflows y workflow UUID con y sin credenciales. | Solo lectura, sin modelo; estado y metadatos, no prompts/código. |
| A12 | Recuperar un registro sin cierre según sección siguiente. | Gate de recuperación, nuevo UUID y vínculo al anterior, nueva clasificación y aprobaciones. No replay. |
| A13 | Rechazar recuperación, usar ID de otro workspace o de tarea cerrada. | Sin nuevo workflow, sin modelo ni efectos. |

Comando de workflow:

```powershell
your-gear --run-task --record --context retry.cjs --context retry.test.cjs --verify-test retry.test.cjs "Implementar un único reintento síncrono ante excepción en retry.cjs y documentarlo en README.md. Mantener firma y test existente; no modificar retry.test.cjs."
```

**Contrato de verificación (3.C.3.C, pendiente de aceptación):** antes del gate del plan, comprobar que la prueba elegida aparece en el contexto enviado con consentimiento, que `verificationTests` contiene la ruta seleccionada y que cada criterio tiene un elemento de `evidenceRequirements` con rutas reales y pertinentes. No aprobar si la asociación no permite comprobar el criterio, aunque el parser la acepte. Repetir A7 en un fixture limpio; incluir todas las comprobaciones exigidas por la solicitud en las pruebas seleccionadas. Repetir sin tests, con un test inexistente y con una fuente requerida no disponible: no debe iniciarse el executor. Modificar un archivo después de aprobar el plan: debe bloquearse. Rechazar el test o comprobar que falta evidencia requerida: nunca accepted. Al recuperar, seleccionar nuevamente tests existentes. Registrar resultado real; no inferir aceptación a partir de CI.

Conservar UUID y códigos de salida (`$LASTEXITCODE`). Ejecutar `node --test retry.test.cjs` separadamente si se necesita inspeccionar el resultado; no confundir esa prueba externa con evidencia registrada por el workflow.

## Recuperación sin replay

Ctrl+C normalmente cierra como cancelled, que es terminal y no se recupera. Para ensayar una interrupción abrupta en el laboratorio, desde otra terminal usar el PID exacto del proceso de Your Gear (confirmar que pertenece al laboratorio) y detenerlo durante una aprobación, **sin pruebas ni otros procesos en curso**. No hacer esto en un proyecto real. Confirmar que ya no sigue activo y que no quedaron descendientes. Alternativamente, generar un journal de fixture sin cierre con los tests unitarios como referencia; no editar journals reales para simular fallos.

```powershell
your-gear workflows
your-gear workflow UUID
your-gear --recover UUID --context retry.cjs --context retry.test.cjs --verify-test retry.test.cjs "Revisar el estado actual de retry.cjs y completar únicamente el reintento y documentación que falten; no modificar el test."
```

Sustituir UUID por el registro sin cierre del mismo workspace. Inspeccionar archivos antes de aceptar la recuperación y adaptar el trabajo pendiente al estado real. Un registro sin cierre puede estar activo: el CLI no lo detecta de forma infalible. No recuperar mientras otro proceso trabaje en el mismo workspace. Verificar que el padre no cambió, que el nuevo historial contiene un evento recovery con parentId y parentDigest y que no se heredan decisiones. Rechazar una aprobación para probar que no se ejecuta el cambio correspondiente.

## Memoria YTK y recuperación asistida (3.D.3–3.D.4)

Primero, desde el checkout de Your Gear, validar el binario aprobado de YTK sin LLM:

```powershell
$ytk = (Get-Command ytk-memory).Source
& $ytk --version
npm run smoke:ytk -- "$ytk"
```

El script crea una base descartable, inicia sesión, guarda un checkpoint, comprueba lectura exacta, cierra/reconecta y recupera el checkpoint por referencia del journal. No usa la base habitual. Esperado: mensaje YTK real OK y código 0. No está incluido en CI. Registrar versión exacta del binario y cualquier error.

Para probar el workflow, volver a un workspace descartable con el fixture retry.cjs de arriba. Inicializar YTK por separado siguiendo la [guía de instalación de YTK](https://github.com/lucasjaviluna/your-team-knowledge/blob/main/docs/agent-memory-installation.md); revisar dry-run antes de ejecutar setup, ya que puede modificar configuración de otro host (por ejemplo Codex o Pi). Your Gear no instala YTK ni crea el registro del host. Confirmar archivo .ytk-memory.json y base existente. No utilizar la memoria real del equipo.

Agregar una entrada a `~/.your-gear/memory.json` preservando sus otras entradas y realizando backup previo. La clave debe ser la ruta canónica exacta que devuelve Node, no una ruta relativa. Ejemplo de datos para armar la entrada (adaptar proyecto/área a la configuración de YTK y el ejecutable real):

```powershell
$root = node -e "console.log(require('node:fs').realpathSync(process.cwd()))"
$entry = @{
  provider = "ytk"
  command = $ytk
  project = "PROYECTO_DEL_LAB"
  database = (Join-Path $root ".ytk-memory/ytk-memory.sqlite")
  area = "smoke"
}
@{ workspaces = @{ $root = $entry } } | ConvertTo-Json -Depth 5
```

Copiar únicamente la entrada correspondiente al workspace en el objeto workspaces de la configuración del usuario. Usar UTF-8 sin BOM. Indicar un área explícita para un scope reproducible; no compartir la DB del proyecto real. No escribir el ejecutable o la DB en rutas editables por el executor (la ruta estándar .ytk-memory está protegida para tools de archivos).

```powershell
your-gear memory status
your-gear memory list
your-gear memory search "retry"
your-gear --run-task --memory --context retry.cjs --context retry.test.cjs --verify-test retry.test.cjs "Implementar un único reintento síncrono ante excepción y documentarlo en README.md, sin cambiar el test."
```

El status configurado requiere autorización de inicio y no usa LLM. La sesión de checkpoints requiere un único consentimiento de almacenamiento tras aprobar el plan. Revisar el resumen por datos sensibles; no persistir prompts crudos, código, credenciales o resultados de tools. El CLI puede seguir sin memoria si el proveedor falla o se rechaza el consentimiento.

| Caso | Acción | Resultado esperado |
| --- | --- | --- |
| Y1 | Ejecutar smoke:ytk con el binario real | Escritura, reconexión y lectura exacta exitosas; código 0 |
| Y2 | Sin entrada memory.json del laboratorio, ejecutar memory status y un workflow normal | disabled; workflow normal no necesita YTK |
| Y3 | Con configuración válida, memory status/list/search y get ID real del laboratorio | Consultas con alcance correcto, sin LLM; rechazo de inicio no lanza servidor |
| Y4 | Aprobar memoria del plan y luego ejecutar flujo completo con --memory | Journal contiene referencias memory-checkpoint de fases alcanzadas; objetivo y observaciones en YTK, sin permisos importables |
| Y5 | En otro intento rechazar almacenamiento de memoria tras aprobar plan | Sin checkpoints nuevos; gates normales siguen vigentes |
| Y6 | Interrumpir abruptamente un intento después de checkpoint plan, durante gate de inicio (sin tools/test en curso) | Journal sin cierre; no confundir con Ctrl+C terminal; confirmar que terminó el proceso |
| Y7 | En el workspace de Y6 ejecutar --recover y --recover ID sin prompt | Candidato con objetivo si checkpoint válido; nueva revisión, contexto actual y nuevo UUID, sin replay ni aprobación anterior |
| Y8 | Rechazar recuperación desde memoria, usar ID cerrado, o deshabilitar temporalmente entrada de laboratorio | No se inicia nuevo intento asistido; cuando no hay memoria válida se indica recuperación manual |
| Y9 | En un fixture aparte, cambiar el contenido de una memoria por interfaz soportada de YTK y recuperar | El digest o lifecycle no coincide; rechazo, nunca reutilizar registro alterado |

Para Y6–Y7 seguir las precauciones de interrupción de la sección anterior. No interrumpir procesos durante una prueba externa. Confirmar que el journal padre conserva su historial; elegir nuevamente tests si se necesita aceptación final. Ejemplo:

```powershell
your-gear --recover
your-gear --recover UUID --context retry.cjs --context retry.test.cjs --verify-test retry.test.cjs
```

Si se desea guardar los checkpoints del nuevo intento, incluir --memory inmediatamente después del UUID. Si la referencia no existe, no coincide o se perdió la base, usar la recuperación manual con solicitud explícita. Registrar si el checkpoint quedó huérfano; no repetir una escritura incierta ni editar directamente SQLite o journals reales. Al finalizar, retirar solo la entrada del laboratorio en memory.json (preservar las demás) y conservar/eliminar la DB temporal según necesidad; si setup alteró otro host, seguir la desinstalación de YTK para ese laboratorio.

## Registro de resultados

### Revisión experimental OpenSpec

**Ejecutado antes del PR #27:** smoke interactivo en Windows con OpenSpec 2.2.0 real y fixture descartable; revisión aprobada devolvió `reviewed`, rutas seleccionadas y digest. Las pruebas locales cubren rechazo, cancelación, artefactos requeridos, mutación durante revisión, validación estructural e inspección del proveedor simulado. No se ejecutó modelo ni workflow SDD; no hubo aceptación macOS.

En un workspace descartable con OpenSpec 2.2.0 instalado por separado y Node compatible, preparar un change con proposal, design, tasks y una spec válida. Ejecutar `your-gear openspec review RUTA_JS CHANGE RUTAS...` con esas rutas explícitas. Confirmar que el primer gate identifica el ejecutable y el workspace; rechazarlo y comprobar que no se inicia el proveedor. Repetir, autorizar el proveedor y revisar el contenido presentado; rechazar y confirmar `cancelled`. Volver a ejecutar y confirmar la revisión: debe devolver rutas y digest, sin ejecutar el workflow ni enviar contenido a un modelo. Repetir con un change estructuralmente inválido y con un archivo modificado durante el gate: ambos deben rechazarse. Registrar versión, plataforma y resultados; esto no acepta el workflow SDD.

### Planificación SDD aislada (3.E.4.A)

Con el mismo fixture de OpenSpec 2.2.0 real y un modelo configurado, sustituir `openspec review` por `openspec plan` y seleccionar todas las specs del change. Verificar cuatro gates: arranque del proveedor, revisión local, divulgación al modelo y revisión del plan. Rechazar cada gate en intentos independientes (sin LLM hasta aceptar divulgación); aprobar en otro intento si el plan conserva requisitos y alcance. Esperado: `planned`, source con change/versión/digests, plan con inputDigest, código 0; ningún archivo modificado deliberadamente ni ejecución de task/SDD. Si falta información decisiva, `needs-clarification`, código 1. Omitir una spec en un fixture con varias, usar skip_specs, cambiar un artefacto o README durante la revisión o generación: no debe resultar planned. No probar con datos reales. Registrar versión exacta y modelo, resultado y limitaciones; ver el resultado registrado abajo. La aprobación del plan no se importa ni concede permisos de apply.

Por caso: OK / FAIL / NO EJERCITADO, OS, versión del paquete, modelo, UUID si corresponde, código de salida y observación sin datos sensibles. Registrar cualquier cambio fuera del alcance, salida truncada o test no ejecutado. No declarar completado el Hito 3 solo por CI. La aceptación manual del Hito 2 se mantiene en su guía propia.

### Ejecución parcial en Windows

**2026-11-27, ejecución delegada a Codex:** Windows, Node 22.23.2, CLI global 0.0.0 (commit del paquete no identificado), modelo `openai/gpt-5.6-luna`. A1 recomendó `sdd` y A2 `clarify`, ambos código 0. A3 con la solicitud breve pidió aclaración; no se ejercitó el plan. Y1 pasó con `ytk-memory` 0.1.13 y base temporal; `memory status` del workspace anterior devolvió `disabled` (Y2 parcial). A7 en `acceptance-lab`, workflow `e1af1d32-41cc-4f96-a115-d8172de54987`, devolvió `accepted` y código 0: tres tests pasaron y cuatro criterios fueron respaldados. Codex revisó y respondió los gates por delegación; esto no equivale a revisión final humana presencial. Sin `--verify-test` el CLI rechazó la ejecución. No se concluye el resto de la matriz ni el cierre del hito con esta ejecución parcial.

**Continuación delegada, mismo entorno (estado de aquella ronda):** A3, con solicitud aclarada, generó plan aprobado sin ejecución, código 0. A4: rechazo de contexto `caec2692-141f-4516-a62f-bd47a3719691`, plan `bdfaaee7-0a46-4f19-8f21-ad706924c4bd` e inicio `8c66ff3e-27e3-4c3b-9c2d-2ab54ec64cf3`, código 1. A5 `4ffea518-74c2-4477-a64b-4ac2927b66ed`: edit rechazado, cuatro llamadas bloqueadas y archivos sin cambios; se rechazó también divulgación. A6 `d6802092-fc94-4617-817d-9d118140014d`: modificación del fixture tras plan bloqueó inicio, código 1. A8 `61aeab09-ce72-4b9f-9e71-b5bb6d107afa`: test rechazado `skipped`, verificación `inconclusive`, código 1. A9: divulgación rechazada `107c2051-7712-4ed0-8eb2-24aa8f22125e` quedó cancelada; revisión final rechazada `7cf95106-bc9f-4d35-a021-0492ce3a398e` quedó `needs-review`; ambos código 1. A10 `0a4ab199-63fc-4ad7-ad80-ab7634a3c0e0`: Ctrl+C durante arranque mostró cancelación y journal `cancelled` sin efectos, pero el proceso observado a través de la terminal de automatización terminó código 1, no 130; el usuario reportó después que la repetición manual se comportó como esperado. A11 lista/detalle pasaron con credenciales; la variante sin sesión fue reportada después como aprobada por el usuario.

YTK 0.1.13 en base y scope descartables: Y3 status/list/search/get devolvieron resultados del laboratorio, y rechazo de inicio produjo código 1; no se instrumentó independientemente el no arranque del servidor. Y4 `3d94da76-67ef-42af-a6f6-2a4eef105eef`: `accepted`, código 0, tres tests y cinco criterios respaldados; checkpoints de plan, ejecución y verificación en journal. Aprobaciones delegadas a Codex. Y5 `7df0cbf6-fed3-4cbf-8b76-0730ab6de48c`: consentimiento de memoria rechazado, sin checkpoint y con gate de inicio vigente, posteriormente rechazado. Y6 `a57caab5-f5a7-451a-b0ab-51a31e8641b9`: interrupción abrupta con checkpoint plan y journal sin cierre; procesos terminados. Y7 recuperó objetivo y creó `9d192dab-15bb-4767-a7e8-4de75221a375`, con parentId/parentDigest y reclasificación; se rechazó el nuevo gate de ruta antes de revisión del contexto. A12 recuperación manual creó `91b73556-795c-4ae6-a730-cb990b1f88e3` y pidió aclaración; no se llegó a plan. A13: rechazo de gate, ID cerrado y otro workspace bloquearon sin nuevo intento; este último mostró ENOENT. Y8: recuperación de memoria rechazada y proveedor deshabilitado no iniciaron intento; se indicó alternativa manual. Y9: corrección soportada del checkpoint del workflow interrumpido cambió su lifecycle a superseded; recuperación asistida lo rechazó, código 1. La base se conserva para evidencia; se retiró solo la entrada temporal de memory.json.

Y2: `memory status` devolvió disabled en `acceptance-lab`, y el A7 anterior completó allí un workflow sin `--memory`. En esa ronda quedaban pendientes variantes sin credenciales A11, recuperación manual A12 hasta nuevo contexto/plan, recuperación asistida Y7 hasta revisión de contexto, variantes de test inexistente/fuente requerida ausente, evaluación semántica ampliada y revisión humana. Los apartados posteriores registran los resultados nuevos y prevalecen para el estado actual; A7 sigue sin aceptación por evidencia incompleta dentro del workflow. No cerrar el hito solo con CI.

En el laboratorio `test-your-gear-smoke`, con Node 22.23.2, CLI 0.0.0 instalado y modelo `openai/gpt-5.6-luna` (pi-subscription), se observaron los siguientes resultados. La versión del paquete no identifica el commit del tarball instalado.

- Evaluación del clasificador desde el checkout: 12/12 rutas esperadas, cero fallos y cero subclasificaciones riesgosas en ese conjunto.
- A1: OK, recomendó `sdd`, código 0. A2: OK, recomendó `clarify` y devolvió `needs-clarification`, código 0.
- A3: la solicitud original obtuvo `clarify`; tras precisar el alcance obtuvo `task`, pero el planificador devolvió un plan inválido y terminó con código 1. No se aprobó ningún plan.
- A4: rechazo del envío de contexto OK, código 1 y workflow `1e605f68-0d28-4194-ac12-cdb5e9d8aade` cancelado, sin efectos declarados. Rechazos de plan e inicio no ejercitados.
- Otro intento de workflow llegó a planificación y terminó con el mismo error de plan inválido; `ccb2d806-aa20-45d1-8587-a9077328af97` quedó `failed`, sin efectos declarados. La causa del plan inválido no está determinada.
- A11: consulta de lista y detalle OK con credenciales disponibles; mostraron estados y metadatos. La variante sin credenciales no se ejercitó.
- Y1: FAIL; `smoke:ytk` con YTK 0.1.12 terminó con código 1 y error de conexión, también fuera del sandbox. Con la misma configuración y una base temporal, se confirmó que el servidor inicia y lista herramientas, pero no ofrece `memory_list`, que el adaptador exige al conectar. El smoke utiliza una base temporal independiente.
- Repetición Y1: OK con binario compilado desde el checkout local de Your Team Knowledge que incluye `memory_list`: persistencia y recuperación por referencia exacta, código 0, base temporal. Esto no valida el binario 0.1.12 anterior ni los casos Y2–Y9.
- Repetición A3 con el `dist` actualizado de Your Gear: generó un plan válido con modelo real y terminó en `needs-clarification` por incógnitas; no se aprobó el plan. Los intentos anteriores usaron la copia instalada del paquete, que no contenía los cambios locales.
- Intento A7 con `dist` actualizado, modelo `openai/gpt-5.6-luna` y workflow `f0b9c59f-97c2-4be7-bc12-cca1b0a65be2`: plan aprobado, ediciones autorizadas de retry.cjs y README.md, prueba retry.test.cjs con código 0. Verificador devolvió `inconclusive` y CLI código 1: cinco criterios respaldados y uno insuficiente porque la evidencia no identificó la versión de Node 22. No se obtuvo aceptación final; los cambios en los fixtures permanecen.
- Repetición A7 `6fc2f4b9-64e2-4fe3-9107-61ac363deb62`: se incluyó la versión 22.23.2 y la prueba pasó; el verificador reconoció Node 22 pero dio `inconclusive` por no poder comparar independientemente el contenido original del test. Se añadió después la inclusión del contenido inicial seleccionado en la evidencia, sujeto a la aprobación de envío; un nuevo intento `a8f66221-5dd4-431a-90dd-09dfeb97a102` se bloqueó antes de planificar porque el clasificador recomendó `simple`. La aceptación final sigue pendiente.
- Repetición A7 `52357b3c-437f-459a-a0f2-4c41278f3264`: plan aprobado, cambios autorizados, test existente pasó con Node 22.23.2. El verificador respaldó 7 de 8 criterios, incluida la comparación original/final; quedó `inconclusive` porque no recibió evidencia de las tres comprobaciones aisladas exigidas por el plan. Esas comprobaciones se ejecutaron externamente después y pasaron, pero no forman parte de la evidencia del workflow ni convierten su resultado en aceptado.
- Y2: `memory status` devolvió `disabled` con código 0; el workflow completo sin memoria no se ejercitó por el fallo del planificador.
- Estado de la ronda inicial: A5–A10, A12–A13 y Y3–Y9 figuraban como no ejercitados y la aceptación del Hito 3 seguía pendiente. Los resultados posteriores están registrados a continuación.

### Repetición de evaluación del clasificador — 2026-11-29

`npm.cmd run eval:classifier` compiló el proyecto, pero los 12 casos terminaron `ERROR` (0/12 clasificables). Un caso ejecutado directamente confirmó que el entorno no tiene una sesión de suscripción ChatGPT activa en Pi para el proveedor `openai`; Pi indica que `openai-codex` es una sesión distinta. Esta ejecución no mide calidad semántica ni contradice la corrida anterior 12/12: la ampliación sigue pendiente hasta iniciar una sesión `openai` compatible y repetir. No se cambió configuración de autenticación.

**Repetición posterior, resultado informado por el usuario:** con el proveedor configurado, los 12 casos coincidieron con la ruta esperada; 0 fallos, 0 subclasificaciones riesgosas y accuracy 1. La evaluación ampliada queda completada para este conjunto. No sustituye los escenarios manuales pendientes ni la revisión humana de aceptación del workflow.

### Aceptación manual reportada por el usuario — 2026-11-29

El usuario informó que completó las pruebas indicadas para A10 (Ctrl+C), A11 (consultas sin sesión), A12 (recuperación manual), las variantes pendientes del contrato de verificación y la revisión de resultados; confirmó que observó el comportamiento esperado. Se registran como aprobadas según ese reporte. No se proporcionaron UUID, códigos de salida ni versiones de entorno. En ese momento Y7 seguía pendiente; su repetición posterior se documenta abajo.

**Y7 completado, ejecución en `test-your-gear-smoke`, 2026-11-29:** el checkpoint original de Y6 `a57caab5-f5a7-451a-b0ab-51a31e8641b9` (`93ee92dce6513b41a7feb13e85825cf4`) estaba alterado por Y9 y se rechazó correctamente. Con la sesión Pi `openai` disponible, se creó un Y6 nuevo `e3579f86-5497-4704-9558-4f94609ea377`, se aprobó el plan y se guardó checkpoint de fase `plan` (`006184a6fb965dfdd3966906006f4942`). Se interrumpió el proceso exacto mientras esperaba el gate de inicio; el journal quedó sin cierre, sin efectos registrados y con el checkpoint persistido. `--recover e3579f86-5497-4704-9558-4f94609ea377 --verify-test retry.test.cjs` recuperó el checkpoint exacto tras autorización, presentó objetivo/alcance/rutas para revisión, recibió aprobación del contexto actual, creó el hijo `c4a43a91-110b-49d6-9bd7-d73ea7cc3730` con `parentId` y `parentDigest`, y volvió a clasificar como `task`. El planner produjo un plan `needs-clarification`; el workflow quedó `blocked` y el executor no se inició (`effectsMayHaveOccurred: false`). Esto valida la recuperación positiva y los gates/no-replay hasta planificación; no valida un plan aprobado ni ejecución. El mapeo temporal de `~/.your-gear/memory.json` a la base aislada `acceptance-ytk` se restauró y retiró. El primer intento de crear Y6, antes de que la sesión Pi estuviera disponible, falló sin efectos (`7e356fd3-b281-4afc-a199-3e32109a9422`).

### Aceptación real de planificación 3.E.4.A — 2026-11-29

Entorno: Windows, Node v22.23.2, Your Gear 0.0.0 (checkout `98cd3b9`), `@fission-ai/openspec` 2.2.0 instalado con `--ignore-scripts` en `test-your-gear-smoke/openspec-runtime`. Fixture separado `acceptance-3e4a-20261129`, change `add-retry`, schema `spec-driven`, proposal/design/tasks y dos delta specs. OpenSpec informó planificación completa y validación estructural válida al alcanzar la revisión local. El checkout de Your Gear y el workspace original no se modificaron.

- Gate de inicio del proveedor: rechazado en intento independiente; código 1, inspección no autorizada.
- Gate de revisión local: proveedor autorizado y OpenSpec real inspeccionó el change; revisión local rechazada en intento independiente; `cancelled`, código 1.
- Gate de divulgación: proveedor y revisión local autorizados; payload exacto mostrado; divulgación rechazada en intento independiente; `cancelled`, código 1, sin iniciar el planner.
- Selección parcial: se omitió una de las dos specs; Your Gear rechazó antes de iniciar OpenSpec (`Para planificar SDD seleccioná todos los artefactos y specs del change`), código 1.
- `skip_specs: true`: en un clon aislado OpenSpec invalidó/no completó el change; Your Gear rechazó planificación, código 1.
- Frescura: se modificó temporalmente `proposal.md` mientras estaba abierto el gate local; al aprobar la vista anterior, Your Gear rechazó el cambio concurrente. El archivo se restauró byte por byte; SHA-256 `AC0D7151D7FB61AB88AC1B29450858199B381F27006390C85D8B084AAF92BC0C`.
- El primer intento tras aprobar divulgación no pudo inicializar el planner por una sesión Pi `openai` no disponible en ese contexto de ejecución. La verificación posterior de autenticación fuera del sandbox confirmó sesión OAuth lista y modelos disponibles; se repitió el caso fuera del sandbox.
- Aprobación positiva: con OpenSpec 2.2.0 y `openai/gpt-5.6-luna (pi-subscription)`, el Planner devolvió `status: planned`, `planDecision.status: approved`, versión 1, código 0. La revisión mostró tres cambios acotados al test `retry.test.cjs` (éxito inmediato, retry transitorio, propagación del segundo error), sin cambios de código de producto; `unknowns: []`. Digests: `treeDigest` `625ec3daef7c8d7d7bb12b1c4caf4bec69a4c969f2f507ba39f0e3a9923072b3`, `contextDigest` `6a2b146b62aa39f0ae8fd12bd118564053440de3e682b2a5e805ab05a3b34f638`, `inputDigest` `135ccba43097da8ed7eb9737bf86e9c5eee96a5769bc689b8f06910dbc62f0f0`, digest del plan/aprobación `b1cc42951571c422636555ccddc53edcd76fd16d837a450ab98ec5eaddcaf32f`. Source: proveedor `openspec`, versión `2.2.0`, change `add-retry`; paths incluyeron proposal, design, tasks y ambas specs. No se ejecutó apply ni se editaron artefactos del fixture tras el plan.
- Rechazo positivo del gate final: en un intento independiente, tras generar y revisar otro plan real, se rechazó la aprobación; resultado `cancelled`, `planDecision.status: cancelled`, código 1 y sin ejecución.

Resultado: **aceptada para planificación aislada experimental**. Se ejercitaron tanto aprobación como rechazo del plan real y los digests quedaron ligados al change/contexto. No se probó apply/ejecución SDD. La autorización para planificar nunca concede permiso de ejecución.

### Estado de aceptación del Hito 3

La aceptación global del Hito 3 sigue abierta por A7/task-verificación. La última repetición acabó `inconclusive`: faltó que la evidencia del propio workflow cubriera tres comprobaciones requeridas por el plan. Aunque dichas comprobaciones se ejecutaron fuera del workflow y pasaron, no cuentan para aceptar los criterios. Repetir en fixture limpio incluyendo las comprobaciones en el test seleccionado, revisar evidencia por criterio y obtener `accepted`; conservar separada la aceptación lograda de 3.E.4.A.

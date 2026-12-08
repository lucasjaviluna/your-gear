# Your Gear

**Your Gear** es una plataforma local de ejecución y orquestación de trabajo agéntico, extensible, configurable, resiliente y observable, con una experiencia terminal-first. Esta es la dirección de producto acordada; las capacidades implementadas se detallan debajo.

> **Estado al 2026-12-07:** #94 (9.D.8–9.D.9) mergeado en main `20a4b49c0b22697a63547f6175521a712f56526d`. Desarrollo 9.D integrado para el alcance acordado; CI del PR [47886827861](https://github.com/lucasjaviluna/your-gear/actions/runs/47886827861) con nueve jobs exitosos y round-trip de credenciales macOS cancelado. CI main [47893274151](https://github.com/lucasjaviluna/your-gear/actions/runs/47893274151) en cola al revisar. No se acredita CI verde del commit, release instalado, promoción de YTK ni piloto humano. Hitos 0–2 aceptados en su alcance; Hitos 3–10 pendientes de aceptación final. Consultar [roadmap](docs/roadmap.md), [preproducción](docs/pre-production.md), [arquitectura](docs/architecture.md) y [seguridad](docs/security.md).

## Una plataforma local para desarrollar con IA

**Local-first · Terminal-first · Human-in-the-loop · Modelos configurables · Conectores opcionales**

Your Gear coordina el ciclo de trabajo: recibe una solicitud, selecciona una estrategia cuando corresponde, prepara contexto, ejecuta con políticas y aprobaciones, contrasta evidencia y permite observar o recuperar el trabajo.

| Explorar | Qué encontrarás |
| --- | --- |
| **[Portal visual y técnico](site/index.html)** | 17 secciones: producto, arquitectura, modos, algoritmos, agentes, memoria, conectores, seguridad, métricas y roadmap. |
| **[Primer uso](#inicio-rápido-suscripción-chatgpt-a-través-de-pi)** | Instalación local, Pi, Wizard y configuración. |
| **[Arquitectura](docs/architecture.md)** | Componentes y contratos; consultar también el [diseño objetivo](docs/target-architecture.md). |
| **[Preproducción](docs/pre-production.md)** | Pruebas sobre el candidato, rendimiento, consumo y evidencia de aceptación. |
| **[Roadmap](docs/roadmap.md)** | Estado de hitos, bloqueos y próximos pasos. |

> **Consultar el portal:** abrir `site/index.html` en el navegador desde un checkout del repositorio. Es HTML estático, responsive, con buscador, modo claro/oscuro y enlaces a fuentes. No necesita Node, modelos, servicios externos ni credenciales. GitHub muestra el archivo fuente, no lo publica automáticamente como web. Para servirlo localmente (si tenés Python 3), desde la raíz del repo: `python -m http.server 8000 --bind 127.0.0.1`; luego abrir <http://127.0.0.1:8000/site/>. El portal vive fuera del tarball candidato; los documentos Markdown siguen en el paquete.

### Cómo encajan las piezas

```mermaid
flowchart TD
    UI["CLI / TUI"] --> REQ["Request management"]
    REQ --> DIRECT["Direct · Pi"]
    REQ --> AUTO["Auto · clasificador + revisión"]
    AUTO --> DIRECT
    AUTO --> TASK["Task · plan y verificación"]
    AUTO --> SDD["SDD · OpenSpec"]
    AUTO --> CLARIFY["Clarify · detener"]
    REQ --> TASK
    REQ --> SDD
    TASK --> CORE["Contexto → plan → ejecución → evidencia"]
    SDD --> CORE
    DIRECT --> CONTROL["Políticas / gates / runtime"]
    CORE --> CONTROL
    CONTROL --- EXT["MCP / skills / YTK / SDD"]
    CONTROL --- OBS["Resiliencia / journal / observabilidad"]
```

El diagrama es lógico: no todas las rutas pasan por todos los conectores. El modelo recomienda y ejecuta dentro de límites, pero no se concede autoridad a sí mismo.

### Elegí una forma de trabajo

| Modo | Para qué sirve |
| --- | --- |
| Direct (default) | Preguntas y trabajo interactivo con herramientas de Pi. |
| Auto | Clasificar, revisar ruta y delegar con requisitos explícitos. |
| Plan / Task | Acordar alcance, implementar y verificar mediante evidencia seleccionada. |
| SDD | Trabajar sobre un change OpenSpec con trazabilidad y scope explícitos. |
| Recovery | Reconciliar un workflow interrumpido con un nuevo intento y nuevas aprobaciones. |

### Capacidades y madurez

- **Core:** CLI/TUI, roles especializados, clasificación LLM, políticas, contexto, verificación y recuperación.
- **Extensiones:** skills, MCP, memoria YTK y OpenSpec opcionales; RAG únicamente de laboratorio.
- **Operación:** configuración por ámbito, credenciales OS, métricas, exportación opt-in y distribución privada verificable.
- **Límites vigentes:** aceptación real de Hitos 3–10 pendiente, releases/pins de YTK pendientes, RAG productivo bloqueado. No equivale a un producto certificado para producción.

---

## Inicio rápido: suscripción ChatGPT a través de Pi

Requiere **Node.js >=22.19.0**, npm y `@earendil-works/pi-coding-agent@1.6.0`. Your Gear no implementa ni lee tokens OAuth: consulta el **ModelRuntime de Pi** con las credenciales que Pi ya administra.

1. Instalar dependencias del checkout: `npm ci --ignore-scripts`.
2. Iniciar sesión en **Pi** (ejecutar `pi`, usar `/login`, seleccionar **OpenAI → Sign in with ChatGPT**). El login bajo `openai-codex` es diferente y no se reutiliza como `openai`.
3. Confirmar desde Your Gear:
   ```sh
   node src/cli.ts auth status
   node src/cli.ts models
   ```
4. En un **workspace temporal sin datos sensibles**, ejecutar:
   ```sh
   node /ruta/a/your-gear/src/cli.ts "Respondé hola y no uses herramientas"
   ```

Por defecto se usa `YOUR_GEAR_AUTH_MODE=pi-subscription`, el proveedor `openai` y el primer modelo disponible que también figura en el catálogo Codex de Pi. Para fijar uno, definir `YOUR_GEAR_MODEL` con un ID de `models`. La disponibilidad real depende de la cuenta y del backend. El CLI informa el modelo seleccionado y muestra los errores del proveedor sin imprimir tokens. El uso está sujeto a los límites y condiciones de la suscripción y al permiso aprobado en el login.

### Configuración por usuario y proyecto

Opcionalmente, crear `~/.your-gear/config.json` o `.your-gear/config.json` dentro del workspace con `provider` y/o `model` como cadenas:

```json
{ "provider": "openai", "model": "ID_DEL_MODELO" }
```

El proyecto prevalece sobre el usuario y las variables `YOUR_GEAR_PROVIDER` y `YOUR_GEAR_MODEL` prevalecen sobre ambos. Se rechazan opciones desconocidas y JSON inválido. La autenticación y las claves se configuran mediante las variables de entorno documentadas; los archivos no pueden activar el modo API ni almacenar claves.

### Primera ejecución (9.D.3, primera entrega)

En una terminal interactiva, `your-gear` sin argumentos (o `your-gear tui`) abre la TUI. Si no existe config.json de usuario, ofrece First Run Wizard. Enter avanza por diagnóstico, autenticación, selección de modelo y revisión; Esc omite sin escribir si aún no se aprobó setup. F9 en Config reabre el asistente sin sobrescribir preferencias existentes. F6 consulta explícitamente el catálogo Pi, sin inferencia; si falta login, usar `pi` en otra terminal y `/login` → OpenAI → Sign in with ChatGPT, luego reintentar F6. Ingresar claves solo mediante F7 (entrada oculta) después de aprobar el vínculo; modo API puede elegirse explícitamente desde Autenticación (←/→ y F8), con gate de uso facturable; la clave puede venir del almacén OS o del entorno explícito. La creación de config.json usa el gate existente; no implica login válido. Al terminar, F7 abre Settings para las preferencias disponibles o Enter lleva a Sesión. No inicia pruebas ni instala YTK sin decisión explícita; el paso opcional de instalación/registro está disponible, bloqueado sin release/pins aprobados. `setup --automatic` y `setup --model MODEL_ID` usan la misma creación protegida desde CLI; TTY obligatoria para escribir.

### Modo de autenticación (9.D.3.B, primera entrega)

Settings → Autenticación → Modo permite elegir pi-subscription, api-key o heredar. El wizard permite elegir con flechas y revisar con F8. `your-gear config auth api-key [PROVIDER]` requiere aprobación explícita de uso facturable y vincula la elección al proveedor de usuario/entorno, nunca al proyecto. Un proveedor efectivo distinto del vínculo bloquea el uso API; se requiere nueva aprobación de vínculo y selección coherente de proveedor. `config auth pi-subscription` o `--inherit` restaura suscripción si no hay override. Precedencia de modo: entorno explícito > preferencia de usuario > suscripción. Los cambios afectan la próxima ejecución. Las claves API se administran en el almacén OS o por entorno explícito; no se guardan en authentication.json ni se pasan como argumentos. La entrada en TUI es exclusivamente el gate oculto. `auth status` y `models` siguen consultando Pi, no la API de pago. Almacén seguro del OS disponible según plataforma y servicio.

### Credenciales seguras (9.D.3.B, multiplataforma)

En Linux con `/usr/bin/secret-tool` y Secret Service operativo, Windows con Windows PowerShell y Credential Manager, o macOS con `/usr/bin/security` y login Keychain disponible, Settings → Autenticación → Credencial API ofrece check, set y remove para el proveedor API vinculado. En el paso autenticación del wizard, F7 permite guardar la clave tras aprobar el vínculo API. Set pide aprobación antes de una entrada oculta, independiente del composer; no se imprime ni pasa la clave por argv, entorno de procesos auxiliares o JSON. El runtime usa primero YOUR_GEAR_API_KEY explícita; si falta, consulta el almacén solo en modo API con vínculo de usuario. No consulta el almacén en suscripción ni sin vínculo. Doctor offline solo detecta disponibilidad del adaptador, no abre el keyring ni prueba la API. Check explícito confirma presencia, no validez con proveedor. Remove solicita retiro de elementos desbloqueados; verificar gestor (también se puede retirar un proveedor anterior con `config credential remove PROVIDER`). CLI set requiere TUI. Sin almacén compatible/desbloqueado, se puede elegir credencial externa explícita; no fallback a texto plano. Windows guarda una credencial genérica local persistente (hasta 2560 bytes), macOS una entrada genérica del login Keychain (hasta 2560 bytes, codificada dentro del almacén cifrado para evitar interpretación de comandos), Linux mantiene el límite de 4096. El sistema puede requerir desbloqueo o consentimiento nativo. El adaptador Windows usa PowerShell del sistema con código interop fijo, sin perfil; políticas empresariales pueden impedirlo. macOS verifica escritura y borrado en el Keychain exacto; la ruta de login Keychain debe ser ASCII, sin comillas ni barras invertidas, y el comando debe caber en el límite de 4000 bytes. Si no se puede representar con seguridad, la operación falla sin guardar.  No hay dependencias npm nuevas. La matriz CI agrega el smoke nativo `scripts/smoke-credential-store.mjs` con credenciales sintéticas y entornos aislados; no ejecutar este smoke sobre un almacén personal sin revisar el alcance (crea y elimina entradas de prueba). No se certifica aislamiento frente a procesos del mismo usuario ni DLP del SDK. Piloto real pendiente.

### Proveedor y modelos por rol (9.D.4)

Settings → Modelos: proveedor general y modelos default/classifier/planner/executor/verifier. Cada rol puede tener una restricción de proveedor (o heredar), no una cuenta distinta; una restricción incompatible bloquea el run. F8 hereda el proveedor/modelo/restricción del usuario. F6 consulta el catálogo según modo observado: `doctor --models` usa suscripción Pi; `doctor --api-catalog` lee IDs del catálogo local del SDK para el proveedor API autorizado (o legacy explícito), sin consultar claves, `getAvailable` ni inferencia; no confirma acceso. El catálogo SDK API usa las rutas auth/models de Your Gear, no el perfil de suscripción. Se conserva ID manual con F9 en selector de modelos. Doctor muestra candidatos aun si están bloqueados, restricciones, fuentes y modo de autenticación. Para cambiar a otro proveedor API, usar Autenticación → Proveedor API autorizado (o F9 en el paso auth del wizard): requiere aprobación explícita, después ajustar proveedor general y restricciones incompatibles y guardar la credencial propia. Si hay una clave de entorno previa, retirar el override antes de cambiar vínculo a otro proveedor (también al establecer un primer vínculo diferente del proveedor de usuario/entorno). No cambia automáticamente modelos ni reutiliza claves entre proveedores. `config provider PROVIDER|--inherit`, `config role-provider ROLE PROVIDER|--inherit`, `config model ROLE MODEL_ID|--inherit` editan solo usuario. Un proyecto o entorno puede prevalecer; el runtime rechaza discrepancias de autorización. Los modelos de API no observados en catálogo local pueden ingresarse técnicamente, pero el SDK determinará disponibilidad al ejecutar.

### Preferencias runtime de usuario (9.D.1)

Los límites, telemetría y apariencia pueden persistirse sin editar el entorno mediante `your-gear config runtime KEY VALUE` (TTY y aprobación; `--inherit` quita solo la preferencia). Ejemplos: `your-gear config runtime maxRetries 2`, `your-gear config runtime telemetry true`. El archivo local `~/.your-gear/runtime.json` usa schema 1; el entorno mantiene precedencia y el proyecto no puede definir estas preferencias. `config show` o `doctor --json` muestran valor y origen; apariencia se aplica al volver a abrir TUI, límites/telemetría a próxima ejecución. Booleanos true/false, enteros decimales y título sin controles. El modo de autenticación puede guardarse en authentication.json (solo usuario, sin secretos); las claves se administran en el almacén del OS o por entorno explícito. No guarda secretos ni modifica la shell. En la TUI, Config → F7 abre Settings Center. ←/→ cambia sección, ↑/↓ opción, Enter edita y revisa, Esc cancela o vuelve. F5 actualiza diagnóstico, F6 consulta catálogo Pi, F8 hereda modelo/runtime y políticas de conectores, F9 permite ID manual de modelo si hay catálogo. Los campos aún no implementados se muestran como informativos. Se mantiene aprobación antes de guardar; no se exige JSON. `your-gear config schema` devuelve el catálogo de opciones, ámbito, tipo, default, origen/precedencia y momento de aplicación, sin leer configuración ni valores de credenciales. Lectores de preferencias y registros rechazan archivos no regulares, hardlinks, enlaces finales, UTF-8 inválido y tamaño superior a 32 KiB (preferencias) o 256 KiB (registros); en POSIX los archivos de usuario deben pertenecer al usuario y no admitir escritura de grupo/otros.

### Paquete local

Con las dependencias de desarrollo instaladas, `npm pack` compila el CLI y genera un tarball. Para probarlo, instalá ese archivo con `npm install -g --ignore-scripts --omit=dev ./your-gear-0.1.0-rc.1.tgz` y ejecutá `your-gear` en una terminal. En Windows, macOS y Linux se requiere Node.js 22.19 o superior. `your-gear --help` y `your-gear --version` permiten comprobar la instalación sin credenciales. Para generar e instalar el paquete en un prefijo temporal y verificar su ejecutable sin publicar ni modificar instalaciones globales, ejecutar `npm run pack:check`. El paquete sigue marcado como privado (UNLICENSED); publicación y decisión de licencia pendientes. Para generar el candidato verificable, seguir la [guía de release](docs/operations/release.md); npm pack de desarrollo no equivale a un release.

### Analizar una tarea sin ejecutarla

```sh
your-gear --analyze-only "Agregar permisos por rol"
```

El clasificador usa el modelo configurado mediante la autenticación existente de Pi y devuelve JSON validado con ruta recomendada (`simple`, `task`, `sdd` o `clarify`), confianza cualitativa, razones, áreas e incógnitas. Utiliza una sesión aislada en memoria sin herramientas, skills, MCP ni instrucciones del proyecto. Envía la solicitud al proveedor y consume uso del modelo. Si falla la evaluación, informa el error sin recomendar una ruta por defecto. No concede permisos ni ejecuta workflows. Usá el comando directo habitual para conservar el comportamiento anterior.

### Modelo específico y revisión de ruta

En la configuración de usuario o proyecto:

```json
{
  "provider": "openai",
  "model": "MODELO_GENERAL",
  "agents": {
    "classifier": { "provider": "openai", "model": "MODELO_CLASIFICADOR" },
    "planner": { "model": "MODELO_PLANIFICADOR" },
    "executor": { "model": "MODELO_EJECUTOR" },
    "verifier": { "model": "MODELO_VERIFICADOR" }
  }
}
```

El modelo del clasificador se selecciona en este orden: `YOUR_GEAR_CLASSIFIER_MODEL`, `YOUR_GEAR_MODEL`, configuración del agente (proyecto sobre usuario), modelo general (proyecto sobre usuario) y selección por defecto. Si el agente declara proveedor, debe coincidir con el proveedor efectivo de autenticación; no se comparten claves entre proveedores ni se cambia el modo de facturación. La misma precedencia aplica a planner, executor y verifier con YOUR_GEAR_PLANNER_MODEL, YOUR_GEAR_EXECUTOR_MODEL y YOUR_GEAR_VERIFIER_MODEL. El CLI directo no usa la configuración por rol. No se leen archivos .env automáticamente; .env.example es referencia de variables, no un cargador.

```sh
your-gear --review-route "Agregar permisos por rol"
```

En una terminal interactiva muestra recomendación, razones e incógnitas. Permite aceptar, elegir otra ruta o cancelar; si el modelo solicita aclaración no permite saltarla. Devuelve JSON con evaluación y decisión, sin ejecutar ni persistir workflows. Para reevaluar, emitir una nueva solicitud con la aclaración. `npm run eval:classifier` ejecuta 12 casos sintéticos con el modelo real (consume uso; no se ejecuta automáticamente en CI).

### Generar y revisar un plan

```sh
your-gear --plan "Agregar reintentos HTTP con pruebas"
```

En una terminal interactiva, clasifica la solicitud y pide confirmar la ruta. Si seleccionás `task`, el harness recopila contexto local de solo lectura y solicita autorización para enviarlo al proveedor. Después, el Planner Agent genera un plan con objetivo, alcance, pasos, criterios de aceptación, riesgos, supuestos e incógnitas. Podés aprobar exactamente la versión presentada o cancelar. Si hay incógnitas bloqueantes, no se solicita aprobación. El resultado es JSON; no hay implementación, persistencia ni ejecución de herramientas. El planificador recibe únicamente el snapshot aprobado, no tiene acceso directo al filesystem.

```sh
your-gear --plan --context src/retry.ts --context docs/design.md "Agregar reintentos HTTP con pruebas"
```

El Context Engine considera archivos conocidos de la raíz (README.md, AGENTS.md y manifiestos de proyecto) y permite seleccionar hasta 8 archivos relativos al directorio actual; los explícitos tienen prioridad. Solo acepta texto UTF-8 y aplica política de lectura, exclusiones de rutas sensibles y enlaces, máximo 8000 bytes por archivo y 24000 bytes del JSON de contexto. Los archivos opcionales fuera de límites se omiten; un archivo explícito inválido detiene el flujo. Revisá la vista previa antes de autorizar el envío: la protección por nombres no detecta todos los secretos. Rechazarla cancela la planificación. El plan queda vinculado al hash de la entrada y a su versión; esto no garantiza que los archivos no cambien luego ni sustituye las políticas de herramientas.

Opcionalmente agregá `"planner": { "model": "MODELO_PLANIFICADOR" }` dentro de `agents` o definí `YOUR_GEAR_PLANNER_MODEL`. Usa las mismas reglas de precedencia y autenticación que classifier.

### Ejecutar una tarea (experimental)

```sh
your-gear --run-task --context src/retry.js --verify-test test/retry.test.mjs "Agregar reintentos HTTP y documentar su comportamiento"
```

Usar únicamente un workspace descartable, sin datos sensibles. Requiere terminal interactiva, recomendación y selección de `task`, autorización del contexto, plan aprobado y confirmación adicional de inicio. El harness revalida el snapshot de contexto antes de ejecutar. El Executor Agent recibe el plan y dispone únicamente de read/write/edit, cada llamada con autorización humana. No admite shell, skills, herramientas MCP del modelo ni sesiones conversacionales persistidas en este modo. El harness puede ejecutar pruebas Node seleccionadas y, opcionalmente, usar YTK fuera del registro de tools del modelo. Opcionalmente configurar `agents.executor.model` o `YOUR_GEAR_EXECUTOR_MODEL` siguiendo la misma precedencia que classifier/planner.

La ejecución produce `awaiting-verification` y después pasa a verificación. No hay rollback ni garantía de aislamiento; un cambio puede permanecer incluso si se cancela. El plan y su hash no son permisos importables; el alcance semántico requiere supervisión humana. Para planificar sin cambios, utilizar `--plan`.

### Verificar el resultado (experimental)

```sh
your-gear --run-task --context src/retry.js --verify-test test/retry.test.mjs "Agregar reintentos HTTP y documentarlos"
```

Seleccioná entre uno y tres archivos de test Node (.test/.spec.js/.mjs/.cjs), existentes en el workspace antes de planificar. Se incorporan automáticamente al contexto sujeto a consentimiento, dentro del límite total de ocho archivos y presupuesto de contexto. El Planner recibe las rutas exactas y debe asignar a cada criterio las fuentes de evidencia disponibles (`evidenceRequirements`: `files` y `tests`). El plan aprobado vincula tanto el contrato como las pruebas seleccionadas. Si faltan fuentes o hay incógnitas bloqueantes, no se inicia la ejecución. `--plan` sigue siendo una consulta sin ejecución y no requiere tests. Cada prueba se aprueba por separado tras ver su contenido y el comando exacto; el modelo no puede proponer comandos ejecutables automáticamente. Se ejecutan mediante Node sin shell, con timeout y límite de salida. **Un test puede ejecutar código arbitrario y tener efectos fuera del workspace**, acceder al entorno y crear procesos; revisá también sus imports. Solo usar código confiable en workspaces descartables.

El harness observa el snapshot de contexto posterior y los resultados de los procesos. Tras autorizar el envío de esa evidencia, un Verifier Agent independiente evalúa cada criterio del plan. Opcionalmente configurar `agents.verifier.model` o `YOUR_GEAR_VERIFIER_MODEL`. El reporte del executor no prueba que un criterio se cumpla. El estado `accepted` requiere pruebas seleccionadas con código 0, sin salida truncada ni errores o bloqueos del executor, criterios respaldados con todas sus fuentes requeridas citadas y aceptación humana final. La selección de tests ejecutados debe coincidir con la aprobada. Sin evidencia suficiente, devuelve `inconclusive`. La asociación de fuentes por criterio comprueba disponibilidad y citas, no relevancia semántica de forma determinista: el modelo y la revisión humana deben evaluarla. Código 0 no significa por sí solo que se hayan ejecutado pruebas relevantes. Se verifica solo el contexto seleccionado, no todo el repositorio. La salida incluye estados de tests y criterios, no los extractos completos de stdout/stderr. El flujo con modelo real sigue pendiente de aceptación. Para repetir A7 sobre un fixture reproducible con tres comprobaciones, usar `node scripts/prepare-task-lab.mjs` desde el checkout y seguir la [guía de aceptación](docs/spikes/milestone-3-acceptance.md); el script no invoca modelos ni ejecuta el workflow.

### Registrar y consultar workflows (experimental)

```sh
your-gear --run-task --record --context src/retry.js --verify-test test/retry.test.mjs "Agregar reintentos HTTP y documentarlos"
your-gear workflows
your-gear workflow UUID
```

`--record` debe ir inmediatamente después de `--run-task`. Activa un registro local de eventos con identificador UUID mostrado al inicio. Guarda etapas, digests del contexto y plan, respuestas de aprobación, contadores y estados de pruebas/verificación, no texto del prompt, contenido de archivos, respuestas del modelo, argumentos de herramientas ni salidas de pruebas. No guarda el plan completo. Se almacena en `~/.your-gear/workflows/<hash del workspace>/<UUID>.jsonl` sin cifrado, con permisos dependientes del sistema operativo. El registro es optativo; --memory implica registro y cada recuperación crea un nuevo journal. Desde 4.A.3 el journal v2 incluye requestId y requestRoute; los comandos de consulta muestran ambos cuando están disponibles. El resumen de solicitud por stderr incluye workflowId si se creó un journal. Los registros v1 siguen legibles sin migración ni identidad inventada; versiones anteriores del CLI no leen v2.

Los comandos de consulta funcionan sin modelo ni credenciales y solo leen registros del directorio de trabajo actual. `complete: false` indica que falta cierre, no que el proceso esté necesariamente detenido. `effectsMayHaveOccurred: true` advierte que se alcanzó una fase con posibles modificaciones o pruebas. La consulta no reanuda ni ejecuta tareas. Para recuperar un registro sin cierre, revisá primero el proyecto y usá el comando de recuperación guiada. No repitas a ciegas operaciones tras una interrupción. Los permisos anteriores no se reutilizan. La consulta rechaza registros dañados sin modificarlos. No constituye una auditoría inmutable, y no hay limpieza automática.

### Recuperar un workflow sin cierre (experimental)

```sh
your-gear --recover UUID --context src/retry.js --verify-test test/retry.test.mjs "Completar solo el trabajo pendiente descrito aquí"
```

Seleccioná el UUID del workspace actual. Confirmá que la ejecución anterior y sus descendientes terminaron y que inspeccionaste los cambios que quedaron. El CLI no puede comprobarlo de manera infalible; no hay lock global del workspace. Si hubo posibles efectos, se exige al menos un archivo de contexto explícito. En recuperación manual se requiere describir el trabajo restante, porque el journal no contiene el prompt o plan completos. Si hay checkpoint válido, la recuperación asistida de abajo evita reescribirlo.

La recuperación crea un UUID nuevo con vínculo al registro anterior, vuelve a clasificar y planificar con contexto actual, y exige todas las aprobaciones de nuevo. No reproduce comandos, no restaura permisos ni modifica el journal anterior. Si este cambia, se impiden nuevas operaciones al revalidarlo. Una tarea cerrada (incluidas las canceladas con Ctrl+C) no se recupera con este comando: para retomar trabajo, iniciá una solicitud nueva. No hay rollback automático ni garantía de idempotencia semántica; revisá el alcance de cada cambio. Ver [aceptación manual del Hito 3](docs/spikes/milestone-3-acceptance.md).

### Consultar Agent Memory (experimental, opcional)

Instalá YTK por separado siguiendo su [guía](https://github.com/lucasjaviluna/your-team-knowledge/blob/main/docs/agent-memory-native-consumer-guide.md), inicializá el proyecto por el mecanismo de instalación de YTK y comprobá su base. El servidor real requiere .ytk-memory.json en el proyecto o un padre; Your Gear no lo crea ni registra un host de terceros automáticamente. En `~/.your-gear/memory.json` (configuración de usuario, no del repo) registrá el workspace con su ruta canónica exacta. Ejemplo para Linux, adaptar rutas a la instalación:

```json
{
  "workspaces": {
    "/home/dev/proyecto": {
      "provider": "ytk",
      "command": "/home/dev/bin/ytk-memory",
      "project": "proyecto",
      "database": "/home/dev/proyecto/.ytk-memory/ytk-memory.sqlite"
    }
  }
}
```

```sh
your-gear memory status
your-gear memory list
your-gear memory search "reintentos HTTP"
your-gear memory get ID
```

Las rutas de ejecutable y base deben ser absolutas y existentes. Opcionalmente indicar `area`; si se omite, YTK resuelve su área según su propia configuración. El proceso se inicia tras confirmación interactiva, sin LLM. Puede migrar la base al abrirla y no es sandbox: usar binario confiable. Sin configuración para ese workspace, status devuelve disabled. Los comandos memory solo consultan. Los workflows normales siguen independientes de YTK.

### Checkpoints de memoria y recuperación asistida (experimental)

Primero validar el binario YTK instalado desde el repositorio de Your Gear:

```sh
npm run smoke:ytk -- /ruta/absoluta/ytk-memory
```

El smoke usa una base y un workspace descartables, sin LLM. Luego, solo en un proyecto de pruebas con memory.json configurado:

```sh
your-gear --run-task --memory --context src/retry.js --verify-test test/retry.test.mjs "Agregar reintentos HTTP"
your-gear --recover
your-gear --recover UUID --verify-test test/retry.test.mjs
```

`--memory` implica journal y pide autorización explícita para guardar un resumen del plan aprobado y rutas; los checkpoints siguientes solo agregan estados y contadores. No guarda deliberadamente prompt crudo, código ni salidas de herramientas; el texto generado del plan puede contener datos sensibles o fragmentos, por lo que debe revisarse antes de consentir. El briefing general de YTK no se envía al modelo todavía. El binario y base deben quedar fuera del alcance editable (por ejemplo base en .ytk-memory). Se degrada a recuperación manual si falla YTK.

`--recover` lista tareas sin cierre y, cuando hay memoria autorizada, objetivos de hasta cinco de ellas. `--recover UUID` sin prompt reconstruye el objetivo desde el último checkpoint por ID y digest. Revisa la información recuperada, selecciona contexto actual y requiere nuevos gates. No reutiliza pruebas ni permisos; es obligatorio seleccionar nuevamente entre uno y tres tests existentes con `--verify-test`, reemplazar rutas con `--context`. Si se necesita un nuevo checkpoint, agregar `--memory` después del UUID. Si falta memoria válida, proporcionar el trabajo restante de forma explícita como antes.

No reanuda automáticamente efectos ni tareas cerradas, no verifica que el proceso anterior terminó y no guarda cada operación del executor. El checkpoint puede estar desactualizado; inspeccioná el workspace. No usar con datos reales hasta validar interoperabilidad con YTK y aceptación integral.

### Referencia rápida de modos

| Comando | Resultado | LLM |
| --- | --- | --- |
| `your-gear "prompt"` | Sesión directa, herramientas según policy | Sí |
| `--persist` / `--continue` | Conversación del modo directo | Sí |
| `--analyze-only` / `--review-route` | Recomendación / decisión sin efectos | Sí |
| `--auto` | Clasificación, revisión y dispatch direct/task/SDD según requisitos | Sí |
| `--plan` | Plan task sin ejecutar | Sí |
| `--run-task [--record] [--memory] --verify-test archivo` | Workflow task y verificación | Sí |
| `workflows` / `workflow ID` | Journal local | No |
| `--recover` | Candidatos sin cierre, con objetivos si hay memoria | No |
| `--recover ID --verify-test archivo` | Nuevo intento con memoria válida o solicitud explícita | Sí, tras revisión |
| `memory status/list/search/get` | Consulta local, arranque autorizado si configurado | No |

Las opciones de contexto y pruebas van después de --record/--memory (si se usan) y antes de la solicitud. --memory debe ir después de --record o del UUID de recuperación. Los modos de revisión y recuperación requieren terminal interactiva. La ruta SDD admite inspección, revisión y planificación explícitas; `openspec run` añade ejecución optativa con gates propios y scope de escritura restringido.

La inspección experimental `your-gear openspec inspect RUTA_ABSOLUTA_JS CHANGE` consulta un change existente con OpenSpec 2.2.0 y requiere terminal y autorización. La ruta apunta a `bin/openspec.js` instalado por el usuario. Solo admite `openspec/config.yaml` con `schema: spec-driven` y comentarios, sin esquemas locales ni enlaces bajo `openspec/`. Ejecuta Node y el script con permisos del usuario, no como sandbox; puede leer o modificar archivos. No instala ni inicializa OpenSpec y no envía contenido al modelo. El resultado de planificación y validación estructural no acredita implementación ni aceptación. Requiere Node compatible con OpenSpec (>=22.20.0); se probó el CLI interactivo en un fixture temporal de Windows, y la aceptación en macOS sigue pendiente.

Para revisar un change ya preparado, `your-gear openspec review RUTA_ABSOLUTA_JS CHANGE ARCHIVOS...` requiere las rutas relativas a `openspec/changes/CHANGE/` de `proposal.md`, `design.md`, `tasks.md` y al menos una `specs/.../spec.md` (hasta ocho archivos en total). Primero inspecciona OpenSpec con autorización; después muestra los archivos seleccionados y el contexto predeterminado acotado y solicita confirmar su revisión. El resultado identifica rutas y digest, no guarda aprobación ni envía contenido a un modelo. No inicia planificación ni ejecución SDD. Se aplican los límites de contexto de task.

**Planificación SDD experimental (3.E.4.A):**

```sh
your-gear openspec plan /ruta/absoluta/openspec.js add-retry openspec/changes/add-retry/proposal.md openspec/changes/add-retry/design.md openspec/changes/add-retry/tasks.md openspec/changes/add-retry/specs/retry/spec.md
```

**Ejecución SDD experimental (primer corte 3.E.4.B):** `openspec run` solicita por separado revisión local de artefactos y contexto, consentimiento de divulgación, aprobación del plan y autorización de inicio. Requiere al menos un archivo de contexto, un `--write-file` existente contenido en ese contexto y una a tres pruebas existentes. El ejecutor no puede modificar rutas fuera de `--write-file`; cada lectura y operación de escritura conserva sus propios gates. La verificación envía evidencia con consentimiento y pide aceptación final. El plan aprobado por `openspec plan` no se importa ni concede permisos.

```powershell
your-gear openspec run RUTA_ABSOLUTA_JS CHANGE `
  --context src/retry.cjs --context README.md --context test/retry.test.cjs `
  --write-file src/retry.cjs --write-file README.md `
  --verify-test test/retry.test.cjs `
  --request "Implementar los requisitos del change OpenSpec respetando el diseño y el scope seleccionado"
```

Solo se admiten archivos existentes en el workspace y OpenSpec 2.2.0 con schema `spec-driven`. La ejecución puede dejar cambios parciales y no tiene rollback; no modifica, sincroniza ni archiva artefactos OpenSpec. Este corte es experimental: una ejecución real en un fixture Windows fue aceptada con revisión delegada a Codex; ver la [evidencia](docs/spikes/milestone-3-acceptance.md).

Para `openspec plan`, usar todas las specs del change (no solo la del ejemplo), dentro del límite de ocho archivos explícitos y 24 KB de contexto. Exige schema `spec-driven`, los cuatro artefactos `done` sin skips y validación estructural. Primero se autoriza el proceso de OpenSpec, luego la revisión local, el envío exacto de contexto al Planner configurado y finalmente el plan. Solo después del consentimiento de envío se inicializa el modelo. El resultado `planned` incluye el plan, la decisión y el origen (change, versión, digest del árbol y del contexto); el `inputDigest` vincula exactamente la entrada del modelo. Si cambian los artefactos o contexto durante la revisión, generación o aprobación, repetir el flujo. No permite selección parcial ni carga automática de skills. Este comando no ejecuta cambios ni genera journal; el plan puede pedir aclaración si falta contexto y no es una aprobación reutilizable. La planificación y el comando separado `openspec run` cuentan con aceptación real acotada en Windows con OpenSpec 2.2.0 y modelo Pi.

### Continuar una sesión

Las ejecuciones son efímeras por defecto. Para guardar una conversación y luego continuar la más reciente del mismo directorio de trabajo:

```sh
node /ruta/a/your-gear/src/cli.ts --persist "Recordá la palabra faro"
node /ruta/a/your-gear/src/cli.ts --continue "¿Qué palabra te pedí recordar?"
```

`--continue` informa un error si no existe una sesión guardada para ese workspace. Pi guarda los mensajes y resultados de herramientas en archivos JSONL bajo `~/.your-gear/sessions/`, separados por ruta de workspace. Pueden contener información sensible y no están cifrados por Your Gear; usá un workspace descartable para la prueba. El usuario reportó que recuperó contexto después de cancelar una generación y un comando en espera; una prueba puntual no garantiza la cancelación de todos los procesos ni revierte efectos ya realizados.

### Seleccionar una skill

Para usar una skill confiable del workspace, indicá explícitamente su archivo `SKILL.md` antes del prompt:

```sh
your-gear --skill ./skills/ejemplo/SKILL.md "Aplicá la skill a esta tarea"
```

Solo se carga la skill indicada. La ruta debe estar dentro del workspace y fuera de rutas protegidas; se rechazan enlaces que salgan del workspace. La skill aporta instrucciones al modelo y las herramientas siguen sujetas a la política y aprobación normales. Revisá el contenido antes de seleccionarla: el proceso no es un sandbox. Para continuar una sesión con esa skill, indicá `--skill` de nuevo junto con `--continue`.

### MCP experimental (stdio local)

MCP está deshabilitado por defecto. Para seleccionar un único servidor confiable, registralo en `~/.your-gear/mcp.json` (no se consulta configuración MCP del proyecto). Ejemplo para adaptar a rutas absolutas reales del equipo:

```json
{
  "example": {
    "command": "/absolute/path/to/node",
    "args": ["/absolute/path/to/trusted-server.js"],
    "tools": ["search"]
  }
}
```

```sh
your-gear --mcp example "Usá la herramienta search"
```

Se exige aprobación del arranque antes de cargar la extensión y aprobación de cada llamada a un nombre exacto permitido. Sin TTY el CLI rechaza MCP antes de cargar configuración o autenticar. No se admiten transportes remotos, env ni auto-descubrimiento de servidores. El servidor puede tener efectos propios al iniciarse, heredar el entorno del proceso y acceder fuera del workspace: **no es un sandbox**. No uses servidores no confiables ni secretos en argumentos. La salida del servidor puede contener datos sensibles; revisá el log MCP de Pi y la persistencia antes de utilizar datos reales. Al continuar una sesión, volvé a seleccionar y autorizar el servidor. Las aprobaciones se serializan. Ctrl+C cancela las aprobaciones pendientes, la espera de registro de herramientas y bloquea nuevas llamadas a través del gate; el CLI solicita abortar la sesión y ejecuta su cierre MCP. No garantiza interrumpir la inicialización interna del SDK, detener procesos descendientes ni deshacer efectos.

Las opciones se indican antes del prompt y se rechazan si son desconocidas. Si el prompt comienza con un guion, usá `--` para separar las opciones del texto: `node src/cli.ts -- "--texto literal"`.

Al reanudar, si el archivo más reciente contiene JSONL inválido o no pertenece al workspace, el CLI informa el problema y no descarta líneas ni cambia a una sesión anterior. Si el directorio o archivo no se puede leer, informa un error de acceso. Conservá una copia antes de intentar reparar una sesión dañada.

La carpeta de sesiones nueva se solicita con permisos `0700` en sistemas POSIX, sujetos al sistema y a la configuración existente; Pi crea los archivos usando los permisos predeterminados del proceso. En Windows el control de acceso depende de las ACL heredadas. Your Gear no verifica ni ajusta ACL existentes: revisá los permisos de `~/.your-gear` si compartís el equipo. Las sesiones pueden incluir el historial completo, rutas y resultados de herramientas; el hash del directorio no cifra esos datos ni los anonimiza.

### Modo API key opcional

El uso de API **no** es un fallback automático: requiere habilitarlo deliberadamente y puede facturarse por separado.

```sh
export YOUR_GEAR_AUTH_MODE=api-key
export YOUR_GEAR_PROVIDER=openai
export YOUR_GEAR_MODEL=MODELO_DISPONIBLE
export YOUR_GEAR_API_KEY=CLAVE_API_AUTORIZADA
node src/cli.ts "Hola"
```

En PowerShell, definir variables con `$env:NOMBRE='valor'`. No publicar, compartir ni versionar secretos. La sesión de Pi para ChatGPT no autoriza reutilizar tokens Claude.ai: **Claude Pro/Max por OAuth no se ofrece a través de este SDK de terceros**; un adaptador separado para el binario oficial Claude Code queda sujeto a sus condiciones.

## Seguridad

Las lecturas se restringen de manera conservadora al workspace; las escrituras y comandos shell requieren confirmación interactiva y se deniegan en modos sin TTY. El usuario reportó pruebas reales de las herramientas habilitadas en Windows. **El prototipo no es un sandbox**; las skills y MCP requieren selección explícita. Usar proyectos descartables para el smoke.

El CLI informa en stderr el modo de sesión, el resultado de cada solicitud de aprobación y cuándo una herramienta integrada se solicita, se bloquea o finaliza, sin registrar argumentos ni resultados en esa traza. La solicitud de aprobación muestra la ruta y el contenido propuesto para escrituras, los textos a reemplazar y propuestos para ediciones, o el comando para shell. Los textos se muestran escapados y pueden incluir información sensible. Las sesiones persistidas pueden contener el detalle de las herramientas.

## Documentación

- [Referencias técnicas](docs/references.md)
- [Visión](docs/vision.md)
- [Arquitectura vigente](docs/architecture.md)
- [Arquitectura objetivo de largo plazo](docs/target-architecture.md)
- [Evaluación tecnológica](docs/tech-stack.md)
- [Seguridad y límites](docs/security.md)
- [ADR-001: runtime](docs/decisions/ADR-001-runtime.md)
- [ADR-002: autenticación autorizada](docs/decisions/ADR-002-model-auth.md)
- [ADR-003: extensibilidad](docs/decisions/ADR-003-extensibility.md)
- [ADR-004: memoria opcional](docs/adr/ADR-004-optional-agent-memory.md)
- [ADR-005: plataforma local de trabajo agéntico](docs/decisions/ADR-005-local-agentic-platform.md)
- [Hito 0: seguimiento](docs/milestones/milestone-0.md)
- [Hito 1: seguimiento](docs/milestones/milestone-1.md)
- [Hito 2: seguimiento](docs/milestones/milestone-2.md)
- [Aceptación del Hito 2](docs/spikes/milestone-2-acceptance.md)
- [Hito 3: seguimiento](docs/milestones/milestone-3.md)
- [Aceptación del Hito 3 y memoria](docs/spikes/milestone-3-acceptance.md)
- [Smoke manual en Windows](docs/spikes/manual-smoke-windows.md)
- [Roadmap](docs/roadmap.md)

## Objetivos

Núcleo pequeño, interfaces justificadas, herramientas con human-in-the-loop, CLI primero, sesiones recuperables y providers autorizados. Skills, MCP, workflow task, journal y memoria YTK optativa tienen implementación inicial. SDD/OpenSpec sigue opcional y experimental. El [roadmap acordado](docs/roadmap.md) amplía los hitos futuros: entrada unificada (4), gestión de conectores (5), resiliencia y recuperación (6), contexto/memoria avanzada y RAG (7), observabilidad (8), experiencia y TUI (9), producción y distribución (10). Consultar el estado por hito; las capacidades integradas no implican aceptación operativa. El paquete sigue privado; setup, doctor y gestión acotada de conectores están disponibles. Sin sobreingeniería. [Your Harness v0](https://github.com/lucasjaviluna/your-harness-v0) y [agent-harness-lab](https://github.com/lucasjaviluna/agent-harness-lab) son referencias técnicas; no se copia su arquitectura automáticamente.

## Licencia

Por definir antes de distribuir públicamente.

### Entrada unificada experimental (4.B.1)

```bash
your-gear --auto "Respondé hola y no uses herramientas"
```

Requiere terminal interactiva. Clasifica la solicitud con el agente LLM existente y pide revisar la estrategia; solo simple recomendada y confirmada ejecuta el modo directo con sus gates y modelo general. Conserva el mismo requestId y no persiste sesión ni activa skills, MCP o memoria. Para task/SDD se requieren las opciones explícitas descritas en 4.B.2; no reduce automáticamente el alcance. Clarify y rechazo no ejecutan. El prompt se envía al proveedor del clasificador y, al ejecutar, al proveedor configurado para la ruta. El modo directo habitual sigue sin cambios.

### Dispatch automático de task y SDD (4.B.2)

```bash
your-gear --auto --context src/retry.js --verify-test test/retry.test.mjs -- "Implementá reintentos HTTP y verificalos"
your-gear --auto --openspec-script /ruta/absoluta/openspec.js --change add-retry --context src/retry.js --write-file src/retry.js --verify-test test/retry.test.mjs -- "Implementá el change add-retry"
```

Los paths son ejemplos: seleccioná archivos existentes y un change válido. Las opciones de workflow van antes de `--`; el prompt después. Sin opciones sigue funcionando `--auto "prompt"`. Se clasifica y revisa una vez; solo se ejecuta la ruta recomendada y confirmada. Si faltan requisitos o sobran opciones para la ruta, se bloquea. Task auto registra journal, SDD siempre lo registra; se conserva el mismo UUID de solicitud. Siguen todos los gates de contexto, plan, escritura y verificación. No hay selección de archivos por el LLM, recuperación automática, ni activación de memoria/MCP/skills. `requestRoute: auto` en journal v2 requiere un CLI actualizado. Los comandos explícitos no cambian.

### Ciclo de vida de solicitudes (4.C.1)

El CLI emite `Your Gear request phase:` con UUID y fase por stderr. El resultado final incluye `lifecycle.lastPhase`, `responseStarted`, `partialResponse`, `effectsMayHaveOccurred`, `partialWorkPossible`, `cleanupFailed`, `journalUncertain` y, en recuperación registrada, `parentWorkflowId`. Son observaciones de ejecución, no prueba de cambios ni autorización. `partialResponse` indica streaming directo iniciado sin resultado exitoso; `partialWorkPossible` indica que puede haber efectos sin aceptación/finalización exitosa. Ctrl+C procesado en una solicitud cancelada retorna 130. Un cierre fallido no invalida por sí solo la revisión ya realizada, pero devuelve salida no cero. Consultá el journal para recuperación de registros sin cierre; no se reintenta ni se reanuda automáticamente. Los metadatos no contienen prompt ni respuesta. Stdout conserva sus formatos.

### Aceptación del Hito 4 (4.C.2)

`npm run test:acceptance` ejecuta pruebas de integración y contratos de solicitud, sin modelos remotos. `node scripts/prepare-request-lab.mjs task` (o `sdd`) crea un laboratorio descartable para ejecutar con el CLI recién construido y Pi autorizado. Ver [matriz y comandos de aceptación real](docs/spikes/milestone-4-acceptance.md). CI no sustituye ejecución interactiva y aceptación humana.

### Registro de conectores (5.A.1)

```bash
your-gear connectors list
```

Inventario local sin modelo ni conexiones. Opcionalmente crear `~/.your-gear/connectors.json` (en Windows, `%USERPROFILE%\.your-gear\connectors.json`):

```json
{
  "schema": 1,
  "memory": false,
  "mcp": true,
  "sdd": false,
  "mcpServers": { "fixture": false }
}
```

Los flags omitidos conservan el comportamiento anterior: selección explícita, nunca arranque automático. `false` global prevalece sobre cualquier permiso de servidor. `true` solo permite seleccionar; no concede aprobación ni registra procesos. Las definiciones existentes `mcp.json` y `memory.json` permanecen sin migración. SDD todavía necesita script/change explícitos. El archivo del workspace no puede anular esta política. Si falta memoria o está deshabilitada, sigue aplicando el fallback opcional de checkpoints y la recuperación manual; si se solicita un MCP o SDD deshabilitado se rechaza. Una política malformada bloquea los conectores, no el núcleo sin conectores. El inventario distingue disabled, not-configured, configured, invalid y selection-required; no comprueba conexión ni disponibilidad remota. No expone ejecutables, argumentos, bases o proyecto. No revoca sesiones en curso.

### Resolución de capacidades (5.A.2)

```bash
your-gear connectors check memory
your-gear connectors check --optional memory
your-gear connectors check mcp fixture
your-gear connectors check sdd /ruta/absoluta/openspec.js add-retry
```

El preflight local no invoca modelos ni inicia procesos. `eligible` significa únicamente que la selección supera las validaciones estáticas; no acredita disponibilidad, confianza ni permisos. `blocked` devuelve código 1 para una capacidad requerida; `degraded` devuelve código 0 para una opcional no resuelta. El resultado distingue política inválida, desactivación, falta de registro, registro/selección inválidos y selección faltante. Reporta tipo de scope y procedencia sin exponer rutas, argumentos, proyecto ni credenciales. MCP comprueba el registro exacto y el conteo de herramientas, no su existencia remota. SDD comprueba un script local regular y el identificador de change, no el contenido ni la versión. La memoria se restringe al workspace canónico registrado.

El CLI aplica preflight a selecciones MCP y SDD explícitas, incluida la delegación auto SDD. Los checkpoints y la enumeración de recuperación usan memoria opcional; recuperar desde un checkpoint sin prompt requiere memoria válida. Las aprobaciones y validaciones de los adaptadores se conservan; no se activa un conector desde el prompt, no se cambia de ruta ni se reutilizan permisos. El núcleo sin conectores conserva su comportamiento.

### Lifecycle y diagnóstico activo (5.B.1–5.B.2)

```bash
your-gear connectors probe memory
your-gear connectors probe mcp fixture
your-gear connectors probe sdd /ruta/absoluta/openspec.js add-retry
your-gear connectors probe --optional memory
```

`list` y `check` siguen siendo inspecciones estáticas sin procesos. `probe` es una comprobación puntual, sin LLM, que exige terminal interactiva y aprobación explícita del proceso exacto. No reutiliza permisos ni guarda resultados. MCP negocia la conexión y verifica nombres de herramientas permitidas mediante tools/list (no ejecuta tools); YTK comprueba su contrato MCP sin leer ni escribir memorias deliberadamente; OpenSpec reutiliza su inspección aprobada de versión/status/validate y reporta por separado disponibilidad, schema, planificación y validez estructural. Disponibilidad no significa que el change esté listo ni que una futura conexión funcione. Los procesos pueden realizar efectos al iniciar (YTK puede migrar su base): usar solo binarios confiables, no es sandbox.

El diagnóstico devuelve `available`, `unavailable`, `denied`, `cancelled`, `not-eligible` o `interactive-required`, sin errores crudos, comandos ni datos. El resultado requerido no disponible sale con código 1, el opcional se degrada con 0; cancelación sale con 130. Las fases de recursos MCP/YTK incluyen starting, ready, failed/cancelled, closing, closed, close-failed y cleanup-uncertain; `closed` indica que el callback de cierre retornó, no demuestra que todos los descendientes terminaron. OpenSpec usa procesos breves con su propio cleanup, no una sesión reutilizable. MCP directo y consultas de memoria emiten fases por stderr; stdout conserva sus formatos. Los cierres de YTK y checkpoints se coalescen, sin retry de cierre incierto. No hay pooling, retries automáticos ni garantía de detener toda inicialización interna del SDK. Un probe opcional no disponible no activa otro conector ni autoriza continuar una tarea que lo necesita.

### Aceptación de conectores (5.C.1–5.C.2)

`npm run test:connectors` ejecuta las pruebas focalizadas sin credenciales ni LLM, incluyendo fallos de inicio/cierre, aislamiento, recuperación y checkpoints inciertos. `node scripts/prepare-connector-lab.mjs` crea un workspace y home temporales con servidores MCP de prueba (healthy, missing, broken). Opcionalmente pasar la ruta absoluta de un binario YTK confiable para registrar una base descartable; el preparador no ejecuta conectores ni cambia la configuración personal. Seguí la [matriz de aceptación del Hito 5](docs/spikes/milestone-5-acceptance.md) para probar gates interactivos, YTK y OpenSpec reales y flujos con Pi. La aceptación humana sigue pendiente. Los workflows de memoria revalidan el registro después del consentimiento, y no guardan nuevos checkpoints una vez solicitado el cierre; las escrituras inciertas no se reintentan. No se revocan conexiones ya activas.

### Reliability: diagnóstico y plazo cooperativo (6.A.1)

Los errores conocidos del CLI agregan una línea JSON en stderr prefijada `Your Gear failure:` con `code`, `action`, `automaticRetry: false`. Se mantienen los mensajes humanos y stdout. No se clasifica por regex sobre textos de proveedor ni se vuelcan causas crudas al diagnóstico estructurado. Los errores no tipados son `unknown`. No se implementan reintentos en este corte; el SDK conserva su comportamiento interno.

Opcional: `YOUR_GEAR_TIMEOUT_MS` (entero de 1 a 86400000, milisegundos) establece un plazo cooperativo para una invocación, incluidas aprobaciones. Bash: `YOUR_GEAR_TIMEOUT_MS=120000 your-gear "tu tarea"`. PowerShell: `$env:YOUR_GEAR_TIMEOUT_MS='120000'; your-gear 'tu tarea'` y luego `Remove-Item Env:YOUR_GEAR_TIMEOUT_MS`. Por defecto no hay plazo global nuevo. `--help` y `--version` no dependen de este valor. Cuando se procesa el vencimiento, se propaga AbortSignal y el exit es 124; Ctrl+C 130; los errores habituales 1. No es hard kill, no limita cleanup ni garantiza interrumpir operaciones del SDK que no consumen la señal. No revierte efectos ni altera aceptación ya determinada. Los flags de lifecycle siguen siendo conservadores. Los límites existentes de subprocess y conectores permanecen vigentes.

### Reliability: presupuestos por operación (6.A.2)

`YOUR_GEAR_MAX_MODEL_ATTEMPTS` (1–1000) limita las invocaciones de `session.prompt()` por invocación del CLI, compartidas por todos los roles y handoff auto. `YOUR_GEAR_OPERATION_TIMEOUT_MS` (1–86400000) limita cooperativamente cada prompt, incluida su espera de herramientas y aprobaciones. Ambos son opcionales; no hay límite nuevo por defecto. No cuentan HTTP, tokens ni retries internos del SDK; tampoco incluyen preparación de sesión. Para un plazo global usar `YOUR_GEAR_TIMEOUT_MS`. Al agotarse los intentos se aborta la solicitud antes del siguiente prompt (exit 1, `attempt-budget-exceeded`); timeout 124 y Ctrl+C 130. El harness espera settlement y cleanup; no es hard kill ni rollback. Se informa conteo por rol y fases en stderr; stdout no cambia. No hay retries nuevos ni fallback.

PowerShell: `$env:YOUR_GEAR_MAX_MODEL_ATTEMPTS='4'; $env:YOUR_GEAR_OPERATION_TIMEOUT_MS='120000'`. Bash: `YOUR_GEAR_MAX_MODEL_ATTEMPTS=4 YOUR_GEAR_OPERATION_TIMEOUT_MS=120000 your-gear "tu tarea"`. Para quitar las variables en PowerShell: `Remove-Item Env:YOUR_GEAR_MAX_MODEL_ATTEMPTS,Env:YOUR_GEAR_OPERATION_TIMEOUT_MS`.

### Reliability: retry y consumo (6.B.1–6.B.2)

Los retries de agente y provider configurables de Pi quedan deshabilitados en settings en memoria de Your Gear, sin tocar configuración personal. Se deshabilita cache warming. Gear solo reintenta classifier/planner/verifier con sesión nueva ante código de transporte estructurado conocido sin contenido parcial. Direct/executor, auth, cuota, cancelación, errores ambiguos y efectos inciertos no se reintentan. Por defecto no hay retry automático de Gear; los adaptadores pueden tener recuperación interna no controlable. No hay fallback de auth o modelo.

| Variable | Rango | Default |
|---|---|---|
| YOUR_GEAR_MAX_RETRIES | 0–5 adicionales por invocación | 0 |
| YOUR_GEAR_RETRY_BASE_MS | 1–60000 | 500 |
| YOUR_GEAR_RETRY_CAP_MS | 1–60000, >= base | 5000 |
| YOUR_GEAR_MAX_REPORTED_TOKENS | 1–99999999 | sin límite |

Ejemplo PowerShell: `$env:YOUR_GEAR_MAX_RETRIES='2'; $env:YOUR_GEAR_MAX_MODEL_ATTEMPTS='6'; $env:YOUR_GEAR_MAX_REPORTED_TOKENS='30000'`. Los retries respetan presupuesto de intentos, usan backoff exponencial con full jitter y se cancelan con la señal raíz. El resumen de stderr incluye retries programados, tokens reportados y uso desconocido. Si se alcanza el límite observado o no se puede verificar uso con límite configurado, se aborta (exit 1); no se revierten efectos. Es un umbral reactivo sobre assistant message_end, no una garantía de cuota, facturación, tokens máximos ni cantidad de HTTP. Con límite desactivado, el uso desconocido solo se reporta. Un error sin diagnóstico estructurado no habilita retry. Ver [Hito 6](docs/milestones/milestone-6.md).

### Reliability: reconciliación y exclusión (6.C.1–6.C.2)

`your-gear workspace status` muestra free/locked/uncertain y la ruta local del lock (PID cuando disponible). Las solicitudes Gear se excluyen por cwd canónico y directorio de usuario; auto conserva su lock al delegar. No espera ni roba locks. Si una ejecución muere, inspeccioná procesos, cambios y journal antes de retirar manualmente solo el marcador y directorio exactos informados, sin borrar recursivamente. Nunca hacerlo mientras pueda existir otro proceso activo. No cubre otras cuentas, directorios anidados distintos ni procesos externos.

`your-gear workflow reconcile ID --context src/file.ts --context test/file.test.ts` compara huellas históricas de workflows registrados con archivos actuales; no acredita qué trabajo terminó ni detecta todos los efectos. Sin baseline o acceso a un archivo, informa incertidumbre. No usa LLM ni altera el journal. Para task parcial, incluso cerrado como failed/cancelled/inconclusive con posibles efectos: `your-gear --recover ID --context src/file.ts --verify-test test/file.test.ts "solo trabajo pendiente"`. Requiere confirmación y todas las aprobaciones nuevas; no restaura permisos ni ejecuta rollback. SDD debe iniciar un nuevo openspec run con su alcance explícito. Ver [Hito 6](docs/milestones/milestone-6.md) y [aceptación](docs/spikes/milestone-6-acceptance.md). Suite focalizada: `npm run test:resilience`.

### Advanced Context & Memory — recall explícito (7.A.1)

Con la memoria YTK previamente configurada para el workspace, podés solicitar una búsqueda local explícita antes de planificar:

```powershell
your-gear --plan --recall "retry policy" --context src/client.ts "Revisar reintentos del cliente"
your-gear --run-task --record --recall "retry policy" --context src/client.ts --verify-test test/client.test.cjs "Actualizar reintentos"
```

La opción va antes de --context/--verify-test y después de --record/--memory si se usan. No habilita guardados, ni envía automáticamente la solicitud a YTK. Primero se aprueba la búsqueda local exacta; después se revisan las entradas seleccionadas antes de enviar al planner. Máximo tres entradas de tipos decision/discovery/pattern/preference, 2400 bytes JSON por entrada y 6000 bytes JSON totales; checkpoints y resúmenes quedan fuera. La memoria es histórica/no confiable, no otorga permisos ni sustituye evidencia local. Sin memoria, deshabilitada, rechazada o con fallo ordinario, continúa el plan sin recall; cancelación y cierre incierto bloquean. Solo --plan/--run-task; no se integra todavía en direct, auto, SDD ni --recover. No modifica el comportamiento de --memory para checkpoints. Ver [Hito 7](docs/milestones/milestone-7.md).

### Calidad y evaluación del contexto (7.B.2–7.B.3)

El recall explícito ordena hasta ocho candidatos por coincidencia léxica, deduplica contenido normalizado y excluye conflictos potenciales de subjectKey. Conserva fechas del proveedor cuando existen y revalida vigencia y registro aprobado. No garantiza relevancia semántica ni vigencia absoluta. Los límites de recall se mantienen; puede haber más lecturas exactas por búsqueda. El diagnóstico `Your Gear memory quality:` muestra solo contadores.

Para evaluar el efecto de memoria, ejecutar dos `--plan` con la misma tarea, contexto, checkout y modelos; uno sin recall y otro con recall aprobado. Copiar los JSON de `Your Gear planning evaluation:` a baseline.json y recall.json. Puntuar ambos planes (0–2 por coverage, grounding, actionability, safety) en rubric.json y ejecutar `npm run eval:context -- baseline.json recall.json rubric.json` desde el repo. El comparador es local, no llama a modelos ni ejecuta código del plan. Reporta calidad humana y deltas de bytes, tokens reportados, intentos y tiempo del planner; uso desconocido invalida delta de tokens. Consultar el [piloto del Hito 7](docs/milestones/milestone-7.md). La aceptación real está pendiente.

### Captura, bootstrap y presupuesto (7.A.2–7.A.3 / 7.B.1)

```powershell
your-gear memory capture decision "Retry policy" "Use bounded retries for transient errors only."
your-gear --plan --bootstrap --context src/client.ts "Revisar HTTP retry policy"
your-gear --run-task --record --context-budget 12000 --context-only --bootstrap --context src/client.ts --verify-test test/client.test.cjs "Actualizar HTTP retry policy"
```

Captura manual: dos aprobaciones, guardado exacto y readback, sin LLM ni extracción automática. No usar secretos en argumentos (historial del shell). Una escritura incierta exige revisar la base antes de repetir; no se reintenta. Bootstrap lista memorias del proyecto y ordena localmente según la tarea; nunca transmite la solicitud a YTK ni omite aprobación de disclosure. Con --context-budget (2–30000 bytes JSON) se priorizan archivos y pruebas explícitos, luego metadatos raíz opcionales y finalmente memoria hasta 6000 bytes del restante. --context-only excluye defaults. Flags de presupuesto antes de --bootstrap/--recall. No es límite de tokens. Ver [Hito 7](docs/milestones/milestone-7.md) para criterios y piloto real pendiente.

### Conector documental RAG de laboratorio (7.C)

Solo datos sintéticos: Your RAG Platform aún no ofrece retrieval híbrido ni autenticación de consumidores. El adaptador utiliza GET /dev/chunks de Development, identidad fija del servidor y conexión literal a 127.0.0.1 con puerto. No usar documentos reales ni exponer el endpoint en redes compartidas. Activar rag:true en connectors.json del usuario y registrar el workspace en rag.json con provider rag-platform-dev, origin y syntheticOnly:true (ver [Hito 7](docs/milestones/milestone-7.md)). Deshabilitado por defecto.

```powershell
your-gear connectors check --optional rag
your-gear connectors probe rag
your-gear --plan --context-budget 12000 --context-only --rag-dev "HTTP retry" --context src/client.ts "Revisar reintentos"
```

La consulta se utiliza localmente, no se transmite al servidor. Dos aprobaciones, hasta tres fragmentos con procedencia, presupuesto restante de hasta 6000 bytes, sin follow de URI ni escritura. Alternativa excluyente de --recall/--bootstrap. Solo planner recibe el bloque documental; nunca autoridad ni evidencia de ejecución. Integración productiva y piloto real pendientes.

### Telemetría opt-in (8.A.1)

En PowerShell, `$env:YOUR_GEAR_TELEMETRY = "1"`; en bash, `export YOUR_GEAR_TELEMETRY=1`. Con valor exacto 1, Your Gear añade a stderr líneas `Your Gear telemetry: <JSON>` con schema 3 (lector compatible con schema 1 y 2), runId, secuencia, timestamp UTC, tiempo transcurrido, vínculos de request/workflow/recuperación, fases, intentos de modelo y resultado final. No guarda archivos por defecto; el almacenamiento requiere un segundo opt-in (8.C.1). Nunca envía datos automáticamente. Otros valores desactivan; --help/--version quedan intactos. No incluye deliberadamente prompts, contenido, rutas, errores libres ni eventos crudos del SDK. Las otras líneas de stderr conservan su comportamiento anterior: no compartir logs completos como si fueran telemetría sanitizada. Ver [Hito 8](docs/milestones/milestone-8.md) para alcance, límites y siguientes incrementos.

### Inspección local de trazas (8.A.2)

```powershell
your-gear telemetry inspect trace.jsonl
```

Lee un archivo UTF-8 regular de hasta 8 MiB con eventos JSONL o líneas con prefijo `Your Gear telemetry:` de stderr mixto. Si hay líneas prefijadas, solo se procesan esas líneas. Conserva orden por runId, verifica esquema y correlación, distingue complete/incomplete/invalid y vincula workflows recuperados cuando el padre está en la entrada. No inicia modelos, no toma lock, no escribe archivos ni activa telemetría para el lector. Exit 0: todas las trazas completas (no significa éxito del workflow); 2: al menos una incompleta o inconsistente; 1: error de lectura/esquema. No redirigir stderr de flujos interactivos porque afecta los gates de terminal; copiar eventos desde la terminal a un archivo UTF-8. No compartir logs mixtos con contenido sensible. Consultar [Hito 8](docs/milestones/milestone-8.md).

### Métricas de modelos y tokens (8.B.1)

Con `YOUR_GEAR_TELEMETRY=1`, el evento model-attempt de inicio incluye el modelo seleccionado (provider, modelId, authMode) o null; al finalizar incluye usage (reportedTokens, unknownUsage, messages) como diferencia del presupuesto existente, no otra suma de eventos SDK. La inspección offline acepta schema 1, 2 y 3 y devuelve modelMetrics por traza completa y agregado de runs completos: total y grupos byRoleAndModel, intentos, fallos/cancelaciones, duración y consumo. reportedTokens es subtotal conocido; totalTokens es null si falta uso, hay observaciones desconocidas o desbordamiento. No se calculan costes ni se estiman tokens faltantes. Modelos personalizados pueden contener identificadores sensibles: revisar antes de compartir telemetría. El modelo seleccionado no certifica el backend realmente utilizado. Excluye runs incompletos/invalid del agregado; revisar includedRuns/excludedRuns. Ver [Hito 8](docs/milestones/milestone-8.md).

### Métricas de workflow (8.B.2)

Con telemetría opt-in, `your-gear telemetry inspect trace.jsonl` incluye workflowMetrics para runs completos de schema 3. Observa categorías de respuestas humanas y tiempo de espera del callback, decisiones de autorización de herramientas y eventos de ejecución SDK por categoría read/write/edit/bash/mcp/other, operaciones y fases de conectores, resultados de tests y verificación, y estado final. No registra texto de gates, rutas, argumentos, resultados, nombres MCP ni identificadores arbitrarios de herramientas. Las categorías approval/review representan el canal de respuesta, no permisos; affirmed no implica que una acción haya sido autorizada o realizada. Los contadores de herramientas son observaciones independientes, no pares por call ID. Las operaciones de conectores pueden incluir aprobación, trabajo y cleanup; returned no certifica éxito. No sumar fases y operaciones ni tiempos solapados. coveredRuns, legacyRuns y excludedRuns separan cobertura. El lector acepta schema 1/2/3; las versiones previas no aportan estas métricas. Ver [Hito 8](docs/milestones/milestone-8.md).

### Historial local y exportadores (8.C.1–8.C.2)

Activar en PowerShell:

```powershell
$env:YOUR_GEAR_TELEMETRY = "1"
$env:YOUR_GEAR_TELEMETRY_STORAGE = "1"
$env:YOUR_GEAR_TELEMETRY_RETENTION_DAYS = "30"
$env:YOUR_GEAR_TELEMETRY_MAX_RUNS = "64"
```

Bash: usar `export NOMBRE=valor` para las mismas variables. Los dos primeros valores deben ser exactamente 1. Se guardan únicamente eventos estructurados bajo `~/.your-gear/telemetry`, nunca stderr completo; sin cambiar gates ni stdout. Archivos JSONL por run, sufijo .open.jsonl mientras no se finaliza y .jsonl al cerrar. Retención (1–365 días, default 30) se aplica a archivos finalizados por mtime al asignar un nuevo run. Cuota 1–64 archivos (default 64), 128 KiB/300 eventos por run. Si se alcanza un límite o falla el almacenamiento se conserva lo observado y continúa el harness; no se eliminan automáticamente archivos pendientes. Consultar diagnóstico y copia de seguridad antes de retirar manualmente un pendiente; confirmar que su proceso terminó. Deshabilitar almacenamiento no borra historia.

```powershell
your-gear telemetry list --days 7
your-gear telemetry show RUN_ID
your-gear telemetry report --days 30
your-gear telemetry prune --days 30
your-gear telemetry export json --days 7
your-gear telemetry export otlp --days 7
your-gear telemetry export otlp --days 7 --endpoint http://127.0.0.1:4318/v1/metrics
```

List/show/report/exports locales son offline y devuelven JSON a stdout. El formato json de export es agregado, otlp genera gauges de muestra histórica (no contadores acumulativos). Con endpoint se exige TTY, muestra completa y aprobación del destino y payload exactos; solo HTTPS con TLS validado o HTTP 127.0.0.1 literal, /v1/metrics, sin credenciales/query/fragmentos, sin redirección ni retry. No se envían nombres de modelo, IDs de runs/workflows, prompts ni datos por archivo. No sumar muestras repetidas. No autenticación de colector ni envío periódico en este corte. Piloto real pendiente. Consultar [Hito 8](docs/milestones/milestone-8.md) para límites, exit codes, mantenimiento y configuración de Collector.

### Primer uso y preferencias (9.A)

Desde el checkout, Node.js >=22.19.0:

```powershell
npm ci
npm run build
npm pack
npm install -g ./your-gear-0.1.0-rc.1.tgz
your-gear --version
your-gear setup --preview
your-gear setup
your-gear doctor
```

Usá el nombre real del tarball emitido por npm pack si cambia la versión. El setup no instala Pi, no inicia sesión ni ejecuta inferencia. Iniciá Pi y usá /login → OpenAI → Sign in with ChatGPT para suscripción. El modo api-key sigue siendo exclusivamente opt-in vía entorno; no se guardan claves en preferencias. La configuración ya existente no se sobrescribe en setup.

```powershell
your-gear doctor --json
your-gear doctor --models
your-gear config show
your-gear models
your-gear config model default MODEL_ID
your-gear config model planner MODEL_ID
your-gear config model planner --inherit
your-gear config connector mcp off
your-gear config connector mcp on fixture
your-gear config connector rag off
```

Reemplazá MODEL_ID por un ID compatible del catálogo y fixture por un nombre registrado. Doctor es offline por defecto; --models consulta explícitamente el catálogo Pi de suscripción sin generar texto. config model/provider modifica preferencias de usuario (env/proyecto pueden prevalecer), config connector cambia elegibilidad (no registra, inicia ni concede permisos). El flag global mcp off prevalece sobre flags individuales. Para configurar otro proveedor se exige modo API explícito y no se guarda authMode ni key. Los cambios muestran antes/después exactos y exigen TTY/aprobación; no reparan JSON inválido ni modifican el proyecto. Si el archivo cambia durante confirmación se rechaza. Consultá [Hito 9](docs/milestones/milestone-9.md) para arquitectura, precedencia, recuperación de lock y wireframes de la futura TUI.

### TUI base (9.B)

```powershell
your-gear tui --preview
your-gear tui
your-gear tui --auto
your-gear tui --plan --context src/config.ts
your-gear tui --run-task --context src/config.ts --verify-test test/example.test.cjs
```

Reemplazá test/example.test.cjs por una prueba Node .test.js/.mjs/.cjs o .spec.js/.mjs/.cjs existente y seleccionada explícitamente. Preview estático sin modelo. La TUI interactiva usa Pi TUI 1.6.0 y el mismo runner que la CLI. Requiere TTY y al menos 40x12; a partir de 100 columnas muestra navegación/inspector lateral. Cada envío inicia una nueva invocación; no hay memoria conversacional automática. En modo task el journal queda registrado. Tab cambia vista; PgUp/PgDn desplazan; F5 consulta historial/métricas/config locales; Enter envía; en gate exclusivo se elige con flechas y se confirma explícitamente tras revisar el preview; Esc rechaza gate y Ctrl+C cancela la ejecución esperando cleanup. F10 o Ctrl+C en reposo salen. No se ejecutan comandos pegados ni se concede permiso por navegar. El título se personaliza con YOUR_GEAR_TUI_TITLE, colores decorativos se pueden desactivar con NO_COLOR o YOUR_GEAR_TUI_COLOR=0. No usar PI_TUI_WRITE_LOG. El contenido se mantiene local en memoria, no se escribe como telemetría; storage sanitizado solo opt-in. Vistas avanzadas disponibles en 9.C; piloto real pendiente. Consultá [Hito 9](docs/milestones/milestone-9.md) y ejecutá npm run eval:tui para medir layout sintético en checkout.

### TUI interactiva (9.C)

En la interfaz `your-gear tui`, Tab/Shift+Tab cambia de vista:

| Vista | Acciones |
|---|---|
| Sesión | Enter: nueva solicitud; F6: timeline/diagnóstico; Ctrl+C: cancelar |
| Plan | PgUp/PgDn: objetivo, criterios, evidencia y estado |
| Historial | F5: listar; ↑/↓: seleccionar; F6: detalle; F7: recuperación manual; F8: iniciar tras reconciliación |
| Métricas | F5: informe; F6: ventana 7/30/90/todo; F7: JSON; F8: OTLP local; F9: destino y aprobación de export |
| Config | F5: doctor; F6: catálogo Pi; F7: edición de preferencias |

Los gates muestran preview completo con scroll. Rechazo por defecto; flechas ←/→ seleccionan, una elección no negativa exige llegar al final y confirmar con Enter dos veces (la segunda tras render de confirmación). Esc rechaza; Ctrl+C cancela y espera cleanup. La TUI no revalida por su cuenta permisos o evidencia: lo hace el harness.

Recuperación manual: en Historial, seleccioná un workflow, F7, ingresá cada ruta de contexto (Enter vacío continúa), cada test (Enter vacío continúa), trabajo pendiente. Revisá reconciliación antes de F8; se inicia una nueva solicitud con todos sus gates. No es rollback/replay. Config F7 abre Settings Center con formularios y selectores; los cambios pasan por la revisión antes/después. Esc vuelve a Config. Métricas exportadas localmente se visualizan con límite; para guardar a archivo usar CLI. Envío F9 usa exportador existente, no automático. Para una ruta SDD desde auto se requieren los flags --openspec-script, --change, --context, --write-file y --verify-test explícitos al iniciar. Ver [Hito 9](docs/milestones/milestone-9.md) para diagramas, límites y checklist de piloto; la aceptación real sigue pendiente.

## Distribución candidata (10.A)

Versión candidata privada: 0.1.0-rc.1. No publicada ni autorizada para distribución a terceros. Ver [changelog](CHANGELOG.md), [aviso de distribución](NOTICE.md), [Hito 10](docs/milestones/milestone-10.md) y [guía de release](docs/operations/release.md).

Desde checkout limpio con Node 22.19.0 y npm 10/11:
```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run release:pack
npm run release:check -- release-artifacts/0.1.0-rc.1
```
Dos builds independientes, comparación SHA-256 y manifest local. No constituye firma ni autorización de producción. El CI prueba actualización y rollback del baseline 0.0.0 en Linux aislado; instalación global real, seguridad y pilotos pendientes. No instalar por nombre desde un registro público. No publicar ni distribuir automáticamente.

## Production readiness

Ver [validación, piloto y criterios de release](docs/operations/readiness.md) y [soporte y recuperación](docs/operations/support.md). `npm run test:readiness`, `npm run eval:readiness` y `npm run security:inventory` son locales y sintéticos, sin credenciales. `npm run release:readiness -- --template` produce un checklist vacío asociado al commit actual; guardarlo fuera del repo. `npm run release:readiness -- --check EVIDENCIA.json` devuelve hold (2) si falta una prueba o decisión, inválido (1) para datos incorrectos/checkout sucio, o elegible para revisión autorizada (0). No publica, firma ni verifica de manera independiente las referencias declaradas. No declarar producción por CI verde.

### Inventario de YTK Memory (9.D.5.A, primera entrega)

`your-gear doctor --json` y Settings → Agent Memory → registro muestran el candidato de distribución v0.1.13 (Linux x64, Windows x64 y macOS arm64), presencia local no verificada, selección y estado de registro. No se consulta el registro cuando memoria está deshabilitada. El diagnóstico no instala, descarga, ejecuta ni autoriza YTK; no verifica su versión real. La instalación gestionada permanece bloqueada hasta aprobar confianza de firma y compatibilidad. El uso manual existente conserva sus gates.

La siguiente entrega incorpora un verificador offline de distribución Ed25519/SHA-256 compatible con el formato publicado de YTK v0.1.13. No se acepta una clave pública incluida en el paquete como origen de confianza: se exige una huella aprobada independientemente. El verificador no descarga, extrae, ejecuta, ni autoriza instalación; no hay flujo de instalación automático habilitado todavía.

### YTK Memory administrado (9.D.5.B)

Desde Wizard al finalizar F8, o Settings → Agent Memory → Instalar YTK Memory, se solicita instalación opcional del binario. También existe `your-gear component install ytk-memory`. Selección omit por defecto; no se modifica registro ni se crea/abre una base. En este candidato la acción informa bloqueo por falta de release compatible y raíz de confianza independiente aprobada; no descarga ni ejecuta. Vinculación de instalación existente y base corresponde a 9.D.5.C. Ver [Hito 9](docs/milestones/milestone-9.md).

**9.D.5.C.1 (antecedente):** contrato de almacenamiento independiente del host ([YTK PR #1](https://github.com/lucasjaviluna/your-team-knowledge/pull/1)). Gear prepara preview/confirm/doctor con scope explícito y no recreación automática; el registro se integró en 9.D.5.C.2/C.3, pero no hay release aprobado. No usar setup pi como sustituto.

**9.D.5.C:** Wizard F9 o Settings → Agent Memory → Configurar YTK del workspace permite seleccionar crear/reutilizar y registrar, y solicitar probe por separado. Comandos `your-gear component register ytk-memory` y `your-gear component probe ytk-memory`. La configuración y probe nuevos se bloquean hasta aprobar un release firmado compatible con init/storage-doctor/standalone MCP ([YTK PR #2](https://github.com/lucasjaviluna/your-team-knowledge/pull/2)). No se alteran entradas legacy ni se recrea una base ausente. El registro no inicia MCP; la política y aprobaciones siguen vigentes.

**9.D.5.D:** en Settings → Agent Memory, Memoria global y Memoria de este workspace permiten on/off/herencia. CLI `your-gear config connector memory off --workspace` suspende solo el actual; `on --workspace` reactiva si global permite. No modifica memory.json, binario ni DB. Se aplica a próximas solicitudes sin reinicio; no revierte efectos anteriores ni autoriza operaciones. El modo automático y composición de prompts se integraron en E.

**9.D.5.E:** Settings → Agent Memory → Ofrecer contexto histórico / Ofrecer checkpoints y cierre (ambos off por defecto). Equivalentes `your-gear config connector memoryBootstrap on|off|--inherit` y `your-gear config connector memoryCheckpoints on|off|--inherit`. Son ofertas, no permisos: inicio, divulgación y escritura requieren sus gates. Direct efímero, task/plan, SDD y auto delegado ofrecen bootstrap local relevante si se habilitó y hay registro elegible. Persist/continue no inyectan recuerdos. Task/SDD pueden ofrecer checkpoints de estado tras aprobar plan. Guardar nota técnica permite captura manual (`your-gear memory capture --guided`). TUI task/plan soporta `--bootstrap` o `--recall CONSULTA`, `--context-budget N`, `--context-only`; task también `--memory`. Las preferencias no reemplazan scopes/pruebas de auto/SDD. Para un benchmark baseline, apagar bootstrap ofrecido. No se exponen herramientas YTK al modelo. La instalación/registro nuevo sigue condicionado al release firmado compatible.

### Mantenimiento YTK (9.D.5.F.1)

Doctor (incluido JSON) y Settings → Agent Memory → registro muestran el estado del recibo y su consistencia con el binario administrado del candidato fijo. La lectura local es acotada; no ejecuta YTK, lee SQLite ni inspecciona binarios externos. Un recibo coincidente es mutable y no constituye firma, autorización o comprobación de actualización. Backup, actualización, rollback y desinstalación gestionados permanecen pendientes y bloqueados; no se modifican datos ni preferencias.

### Mantenimiento YTK (9.D.5.F.2–F.4)

Settings → Agent Memory → Mantenimiento YTK (omit por defecto) o `your-gear component ACTION ytk-memory` con check-updates, backup, list-backups, restore, update, rollback, uninstall. Check-updates consulta catálogo local, no disponibilidad remota. Backup nativo de DB completa (no filtrado por proyecto) y restore a archivo nuevo sin registro automático. Update/rollback de versiones administradas exige pins aprobados, backup, doctor de ambos binarios con esquema compatible y aprobación de cambio de registro; no migra datos ni sobrescribe DB. Uninstall retira slot sin referencias conservando archivos, no borra DB/backups; confirmar ausencia de uso externo. No hay releases aprobados de mantenimiento ni piloto real, por lo que las operaciones reales siguen bloqueadas. Migración de esquema y aceptación pendientes. Ver [Hito 9](docs/milestones/milestone-9.md).

**Migración aislada:** `your-gear component migrate-copy ytk-memory` o Settings → Agent Memory → Mantenimiento YTK. Requiere ruta forward aprobada por distribuidor y backup; crea y valida una nueva copia migrada sin cambiar base activa ni registro. List/restore permiten recuperar una copia cuando falta la DB registrada (binario aprobado y política vigente requeridos); no recrean la DB perdida. Activación de copias y reconciliación de escrituras quedan pendientes. No hay pins de producción aprobados todavía.

**Ciclo de mantenimiento F:** desde Settings → Agent Memory → Mantenimiento YTK o `your-gear component ACTION ytk-memory`: check-updates, backup, list-backups, restore, update, rollback, migrate-copy, migrate-activate, activate-copy, rollback-data, detach, reattach, uninstall. Para activar una migración fresca o recuperar una copia, detener todos los escritores externos; Gear verifica huellas y sidecars, bloquea bases compartidas registradas y conserva original y backup. Si cambia la fuente, repetir con snapshot fresco; no hay fusión automática de divergencias. Rollback histórico requiere aceptación explícita de que cambios posteriores quedan en la base anterior/safety backup, no en la nueva activa. Intenciones privadas antes del cambio de registro, no replay automático. Detach/reattach preservan datos y preferencias; uninstall retira binario sin purga. Límite de cutover 256 MiB por archivo. Check remoto solo de metadata firmada de versión aprobada; no latest. Releases/pins reales y aceptación G pendientes; ver [Hito 9](docs/milestones/milestone-9.md).

**Validación G:** ver [aceptación integral del Component Manager](docs/component-manager-acceptance.md). CI incorpora prueba del tarball Gear instalado con YTK Go/SQLite/MCP real y firma descartable en tres targets. No acredita release productivo, HTTPS real ni experiencia humana TUI. Releases/pins de distribución revisados y piloto G01–G14 del candidato final son gates separados en readiness.

**Resiliencia y tokens (9.D.6):** Settings → Resiliencia / Tokens permite editar límites efectivos con unidad, fuente e herencia. Ventana de reintentos: base,tope en milisegundos (por ejemplo 10000,20000; inherit por valor), un gate y una escritura; CLI equivalente `your-gear config retry-window 10000 20000`. F8 hereda ambos. Si entorno crea conflicto, Doctor lo señala y la ejecución se bloquea; no modifica entorno. Los cambios aplican al próximo run. Presupuesto de tokens cooperativo sobre uso reportado, cancela si no puede verificar consumo cuando está activo, no garantiza un tope de facturación.

**Telemetría, workflows y apariencia (9.D.7):** Settings → Telemetría configura stream, almacenamiento, cuota, retención y ventana inicial (7/30/90 días o all). Métricas: F5 consulta, F6 cambia ventana temporal, ↑↓/Enter selecciona e inspecciona una ejecución; F5 vuelve a muestra; F7 JSON, F8 OTLP local y F9 envío con aprobación explícita. Settings → Workflows elige ruta inicial TUI direct/auto/plan sin flags; no persiste permisos, SDD ni contexto. Apariencia: título/color; preferencias de inicio al reabrir, overrides de entorno prevalecen. Prune manual e inspect de archivo externo quedan en CLI avanzada.

**Ámbitos y portabilidad (9.D.8–9.D.9):** Settings → Modelos incluye edición explícita de usuario y proyecto; solo proveedor/modelos admitidos, sin credenciales ni permisos. Settings → General permite exportar, previsualizar e importar/restaurar campos seleccionados desde bundles versionados. Se excluyen registros, trust, auth, políticas, secretos, título libre y activaciones de telemetría; IDs de modelo requieren revisión de privacidad. Ver [matriz de configuración](docs/configuration-acceptance.md) y [guía de preproducción](docs/pre-production.md). La aceptación real sigue bloqueante; CI verde no certifica un piloto.

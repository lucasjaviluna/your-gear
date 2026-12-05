# Hito 10.B — Revisión de seguridad (2026-12-05)

Base auditada: main b7898e54a1249fdb2b283c0680162ca2da3ab36f, PR #60, [CI verde](https://github.com/lucasjaviluna/your-gear/actions/runs/47522035736). Revisión focalizada de policy, gates, executor, direct, sesiones, config/preferencias, workspace lock y telemetría. No pentest completo ni certificación de producción. Riesgos priorizados por impacto potencial, no CVSS.

## B.1 — Activos, flujo y amenazas

```mermaid
flowchart LR
  U[Humano] --> H[Harness local / gates]
  W[Workspace: datos no confiables] --> H
  H --> P[Pi / modelo externo]
  P --> H
  H --> T[Tools y procesos con permisos del usuario]
  T --> W
  H --> M[Conectores explícitos]
  H --> L[HOME: sesiones, journal, métricas, auth]
  L --> E[Exportación OTLP explícita]
```

| Riesgo / frontera | Control / evidencia | Residual |
|---|---|---|
| Crítico: bash, tests, MCP, OpenSpec, YTK o dependencia ejecuta código con permisos del usuario | Gate de inicio/operación según ruta, allowlist, timeout y cleanup; no extensions automáticas | No sandbox OS, red y descendientes no confinados. No usar código/binarios no confiables. |
| Alto: prompt injection mediante repo, skill, memoria, RAG o resultado | Datos no son autoridad; herramientas separadas, scopes y gates; rechazar ampliación | Direct read envía al proveedor sin gate por archivo; el modelo puede proponer efectos engañosos. |
| Alto: rutas alias, symlink, junction, hardlink y carreras | Validar forma, lexicografía y nombres reales; negar enlaces y archivos especiales; revalidar identidad/estado tras aprobación | Carrera posterior al check, normalización del SDK y filesystem, alias de volumen y permisos OS. |
| Alto: modificación simultánea, recuperación, grant obsoleto | Workspace lock cooperativo, approvals serializadas, revisión de journal; comprobar snapshot tras aprobación | No coordina otros usuarios/HOME ni procesos externos; no rollback ni atomicidad de autorización+efecto. |
| Alto: secretos y sesiones manipuladas | Rechazar enlaces y archivos no regulares, tamaño acotado al reabrir; redacción y escape de controles en CLI | Pi escribe sesiones; no cifrado/DLP, no protección frente al mismo UID o ACL de Windows, TOCTOU al reabrir SDK. |
| Alto: proveedor/dependencia comprometida | Pin, lock, candidato reproducible, inventario offline | Sin sandbox, firma de candidato ni revisión externa de avisos en este PR. |
| Medio: exportación/logs y engaño terminal | Opt-in, payload agregado, confirmación, sin redirects, escape CLI, fixtures de secretos | stdout no TTY permanece crudo; revisar logs, TUI y capturas. |

## B.2 — Aislamiento y permisos

Se niegan rutas ambiguas, enlaces incluso internos, hardlinks y archivos no regulares; se verifica el árbol existente sin seguir enlaces dentro del workspace. La política conserva read directo y gate de write/edit/bash/MCP. Para write/edit se registra identidad y metadatos del destino y padres existentes antes de aprobar, se recalculan decisión, argumentos y snapshot después; la diferencia invalida el grant. No es una transacción: un cambio posterior aún puede ocurrir. Los paths con .., prefijos @/~ o aliases Windows en el sufijo del workspace se deniegan intencionalmente; usar rutas explícitas. La raíz confiable puede contener una tilde (por ejemplo, un directorio temporal Windows con nombre 8.3); no se permite usar ese tipo de alias dentro del workspace. La contención, enlaces y nombres protegidos se siguen verificando. No se amplía allowlist ni autoridad. Las operaciones de shell/MCP no están sujetas a la política de archivos.

El lock en HOME usa mkdir atómico por workspace canónico y marcador de propietario. No se roba por TTL/PID. Revisar procesos y reconciliar manualmente antes de retirar un lock huérfano. No se certifica exclusión entre usuarios ni con procesos ajenos. No probar técnicas destructivas en un repo real.

Evaluación de aislamiento: contenedor/VM con HOME separado, workspace descartable, sin montajes del host/credenciales innecesarias y red restringida reduce alcance; su eficacia depende del runtime y configuración. Windows/macOS requieren validar virtualización, permisos y paths; Linux también requiere restricciones efectivas. No se incorpora un wrapper Docker, no se cambia la ejecución Pi ni se promete aislamiento de OS. Hasta piloto, usar únicamente código y binarios confiables y revisar permisos.

## B.3 — Matriz de datos y retención

| Datos | Destino | Activación / retención |
|---|---|---|
| Prompt, contexto, tool results | proveedor/modelo | solicitud explícita; revisar información y contrato del proveedor; retención remota no controlada por harness |
| Auth Pi / API key | HOME Pi/Gear y entorno, proveedor correspondiente | suscripción por defecto; API explícita, sin fallback; no copiar ni registrar secretos |
| Direct session | memoria o HOME sessions | memoria por defecto; persist/continue explícitos; sin cifrado ni purga automática; revisar ACL/backup y borrar manualmente solo después de detener instancias |
| Journal y fingerprints | HOME | record explícito según ruta; no código crudo, metadatos potencialmente sensibles; no borrado automático, conservación para reconciliación |
| YTK / RAG / MCP | backend/proceso registrado | elegibilidad no otorga permiso; scope lógico y gates; retención del tercero, no garantizada |
| Telemetría | memoria/local opt-in | local por defecto desactivado; 64 runs y 30 días por defecto, solo finalizados expiran; pendientes no se purgan automáticamente |
| OTLP | destino autorizado | agregado, envío explícito, sin auth, sin retries; el receptor controla retención |
| Terminal | stdout/stderr, TUI, capturas/logs del operador | puede contener prompts, código, previews, respuestas; no exportar sin revisión |

Sesiones: validar directorios administrados, archivos regulares de un solo enlace, propietario y no escritura por grupo/otros en POSIX; máximo 16 MiB para reabrir. Los archivos se leen mediante fd acotado y se verifica la identidad antes/después. El SDK vuelve a abrirlos y escribe bajo su propio contrato: no es cifrado, ACL ni protección completa frente a carreras. Una sesión insegura bloquea continue sin fallback a otra sesión. No migrar ni borrar sesiones automáticamente. En POSIX conservar HOME/datos con acceso exclusivo (0700 directorios, 0600 archivos cuando corresponda); Windows revisar ACL con el operador. CLI interactivo escapa controles ANSI/C1/bidi; JSON/pipes conservan formato. Redacción de errores con valores entrecomillados es defensa limitada, no DLP.

## B.4 — Inventario y avisos

Lock v3 de la base: 124 entradas sin raíz, 123 no marcadas dev, 0 optional, 0 sin licencia declarada, 0 sin integrity, registro npmjs. Son entradas del lock, no licencias aprobadas ni cantidad de vulnerabilidades. Pi coding-agent, MCP y TUI 1.6.0 exactos. Node 22.19.0 referencia; npm 10/11 para shrinkwrap. Matriz CI Linux/Windows/macOS no equivale a piloto. Mantener lock y evitar updates masivos.

```sh
npm run security:inventory
npm audit --omit=dev --ignore-scripts --json
npm audit --ignore-scripts --json
```

Inventario offline comprueba pin runtime, versión del lock, integrity/metadata/licencia y origen declarado. Audit es una operación explícita que transmite inventario al registro npm configurado; ejecutar solo con autorización, sin credenciales o metadatos privados en el informe compartido. No se consultaron advisories externos desde este entorno; resultado **pendiente**, no cero vulnerabilidades. Registrar fecha UTC, commit, Node/npm, registro aprobado, severidad, dependencia/ruta, impacto aplicable, decisión y responsable. Fallo de red o respuesta no válida = desconocido. Bloquear distribución si existen críticos/altos no evaluados o falta evidencia. Actualizar solo tras revisión de advisory y compatibilidad, pin+lock en PR separado, npm ci sin scripts, matriz CI, pack/upgrade/rollback. No ejecutar npm audit fix --force. Revisar NOTICE y obligaciones de terceros antes de distribuir.

## Evidencia y gate

Siete pruebas nuevas sintéticas para links, rutas, grant mutado, terminal/redacción y sesiones; ejecutar npm test, npm run typecheck, npm run pack:check, npm run security:inventory. No se ejecutó suite local ni auditoría en red aquí; CI del PR y piloto real pendientes. Conservar Hitos 3–9 pendientes de aceptación. Para cerrar seguridad de producción se requiere evaluación externa de avisos, revisión de SDK y ACL/aislamiento real por plataforma, y pruebas adversariales con procesos reales. No autorizar release por este documento ni por CI verde.

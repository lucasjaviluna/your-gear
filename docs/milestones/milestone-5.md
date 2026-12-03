# Hito 5 — Connector Management

Base: main 9853742d139f2374ae9e5491863598b280150d58; PR #39 integrado y CI exitoso. El usuario solicita iniciar Hito 5; aceptación real de Hitos 3 y 4 permanece pendiente. No se cambia el modo por defecto ni se cierra un hito por merge.

## Plan incremental

| Corte | Entrega |
| --- | --- |
| 5.A.1 | Política de activación e inventario estático |
| 5.A.2 | Resolución de capacidades requeridas/opcionales, scopes y procedencia |
| 5.B.1 | Lifecycle compartido donde sea útil, reutilizando adaptadores |
| 5.B.2 | Disponibilidad, diagnóstico y degradación explícita |
| 5.C.1 | Integración, compatibilidad y fallos parciales |
| 5.C.2 | Aceptación real con conectores disponibles |

## 5.A.1 — Registro y activación

- Archivo opcional exclusivamente del usuario `~/.your-gear/connectors.json` con schema 1 y flags booleanos memory/mcp/sdd, mapa mcpServers. Ausencia de opción conserva comportamiento legado (elegible para selección explícita, no activado ni autorizado). Global false prevalece sobre true individual. Sin overrides de workspace ni CLI, sin migración de registros actuales; opciones inválidas no se ignoran. Se lee solo al seleccionar un conector o consultar inventario; el core directo sin conectores no necesita política válida.
- `mcp.json` y `memory.json` conservan sus contratos de registro, comandos, allowlists y scope exacto. No se definen ejecutables en la política. MCP valida política antes de resolver servidor y antes de runtime en CLI interactivo. Memoria deshabilitada se comporta como no configurada; consulta status devuelve disabled, operaciones explícitas no conectan, checkpoints opcionales se degradan según contrato existente. SDD comprueba política en la entrada CLI openspec, incluida delegación auto, antes de inspección externa. No es una prohibición global de ejecutar programas por otras vías autorizadas; no afecta llamadas programáticas internas ni revoca conexiones en curso.
- `your-gear connectors list` no inicializa modelo, SDK MCP ni procesos. Solo lee registros y valida configuración/archivos existentes en memoria. configured no significa conectado ni healthy. MCP no verifica ejecutable ni tools remotas en este corte; informa nombres válidos y conteos, sin comandos/args/rutas/DB/proyecto. Errores de un registro no ocultan otros; política común inválida bloquea consulta. No modifica archivos.
- Referencias revisadas: [Your Harness v0 configuración](https://github.com/lucasjaviluna/your-harness-v0/blob/main/docs/CONFIGURATION.md), [MCP Fase 13](https://github.com/lucasjaviluna/your-harness-v0/blob/main/docs/PHASE_13_MCP.md), [Lab MCP](https://github.com/lucasjaviluna/agent-harness-lab/blob/main/examples/config/harness.mcp.example.json) y [Lab memoria](https://github.com/lucasjaviluna/agent-harness-lab/blob/main/examples/config/harness.memory.example.json). Se toma selección explícita e inventario sin conexión; no se copia carga de módulos ni fallback a defaults ante política inválida, ni se habilitan excepciones de aprobación.
- Seis pruebas de política/inventario/compatibilidad/denegación y smoke del paquete, sin nuevos deps. PR #40 integrado en main; CI exitoso. Suite local no ejecutada en la sesión de implementación. La aceptación real requerirá validar procesos reales y gates. Siguiente: 5.A.2, resolución de capacidades y requisitos. No se altera MemoryProvider, journal ni API de Pi.

## 5.A.2 — Resolución de capacidades

- Contrato de selección explícita `CapabilitySelection` y diagnóstico `CapabilityResolution`: required/optional, estado estático, eligible/blocked/degraded, scope, procedencia, confianza no verificada y aprobación requerida. No concede permisos ni inicia procesos. No se leen registros de capacidades deshabilitadas ni no seleccionadas; un fallo de registro no invalida otro servidor válido.
- `connectors check [--optional] memory|mcp NOMBRE|sdd RUTA_JS CHANGE` consulta sin credenciales; código 1 solo para resultado bloqueado (o error de uso). No incluye rutas, argumentos, proyecto, credenciales ni datos de memoria. `eligible` no es un health check. SDD valida forma del change y script regular existente, no el árbol completo ni la versión; MCP comprueba registro, no herramientas remotas.
- Preflight obligatorio en CLI MCP y SDD explícito (incluida delegación auto); los adaptadores retienen sus validaciones y aprobaciones. Checkpoints y listado de recuperación son opcionales; recuperación asistida requiere configuración de memoria válida. No agrega selección de conectores por el modelo, fallback de ruta, API de plugins ni revocación de conexiones en curso.
- Seis pruebas unitarias nuevas para selección, outcomes, scopes, precedencia, privacidad y ausencia de inicio. PR #41 integrado; CI exitoso tras restaurar precedencia de TTY y ampliar smoke. Suite local no ejecutada. Siguiente 5.B.1: lifecycle compartido solo donde sea útil; 5.B.2 verificará disponibilidad real y diagnóstico.

## 5.B.1 — Lifecycle de recursos

- `connectors/lifecycle.ts` comparte límites cancelables de operaciones SDK, cierre coalescido y wrapper para startup/uso/cleanup de recursos propios. Intenta cerrar tras startup parcial, mantiene el fallo primario si también falla cleanup, no reintenta cierres inciertos. Fases observables sin argumentos, contenido ni secretos. No modifica autoridad ni gates. El callback de cierre completado no acredita eliminación de procesos descendientes.
- MCP directo conserva extensión y gate de Pi; verifica readiness antes del prompt, emite fases y solicita shutdown una sola vez. YTK reutiliza límites y cierre coalescido; `memory` usa lifecycle y revalida configuración aprobada. El cierre de checkpoints es coalescido sin nuevos guardados ante degradación. OpenSpec conserva procesos breves, límites y cleanup de directorio temporal; no se inventa una conexión persistente.

## 5.B.2 — Diagnóstico activo y degradación

- `connectors probe [--optional] memory|mcp NOMBRE|sdd RUTA_JS CHANGE` distingue preflight, TTY, rechazo, cancelación, disponibilidad observada y fallo. No invoca LLM ni arranca conectores no elegibles. Tras consentimiento, verifica MCP handshake/tools/list con allowlist, YTK contrato y OpenSpec mediante inspect existente (versión/schema/status/validate). No ejecuta tools MCP ni lee/guarda entradas de memoria; procesos no sandbox y posible migración YTK se advierten antes de iniciar. Revalida registros/política tras aprobación. No cachea salud ni reusa permisos. Requerido no disponible bloquea (1), opcional degrada (0), cancelado 130. En SDD se separa disponibilidad de validez del change.
- Tests: lifecycle, doble fallo, cancelación, close coalescido, no inicio sin TTY/permiso, cambio de política, privacidad, memoria simulada, SDD simulado y MCP stdio fixture real; smoke de paquete incluye módulos y comandos nuevos. PR #42 integrado; CI exitoso (run 47019316382). Suite local no ejecutada. No se acredita uso de binario YTK u OpenSpec reales con este PR. Siguiente 5.C.1 y 5.C.2; quedan aceptación e integración ante fallos parciales. No introducir retries automáticos ni ampliar SDD.

## 5.C.1 — Integración y compatibilidad

- Regresiones de memoria opcional: startup parcial, cierre, journal local, lectura de confirmación fallida tras save, no retry ni referencia no confirmada, checkpoints posteriores al cierre. La configuración de memoria se revalida después de consentimiento en workflows/recuperación/listado. SDD explícito revalida política después de autorizar el proceso. Probe MCP y memoria refrescan resolución tras aprobación. No se amplían permisos ni se revocan conexiones activas. Las operaciones del workflow siguen secuenciales; no se ofrece una API concurrente de checkpoints.
- Siete tests de integración adicionales. `npm run test:connectors` agrupa suites de conectores; `npm test` conserva inclusión por glob. PR #43 integrado; CI exitoso (run 47020401418). Suite local no ejecutada.

## 5.C.2 — Preparación de aceptación real

- [Matriz de aceptación](../spikes/milestone-5-acceptance.md), 12 casos, laboratorio MCP stdio con home separado y registro de arranques, configuración YTK descartable opcional y reutilización de prepare-request-lab y smoke:ytk. No toca home real ni instala dependencias de terceros. Probes no requieren credenciales.
- Pendiente ejecutar matriz interactiva con conectores disponibles y registrar evidencia PASS/FAIL/BLOCKED/NOT RUN. No declarar aceptado Hito 5 hasta validar casos requeridos o acordar explícitamente desviación. Hitos 3/4 mantienen pendientes. El usuario confirmó merge y solicitó avanzar; se inicia 6.A en paralelo con aceptación real de Hitos 3–5 explícitamente pendiente.

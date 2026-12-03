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
- Seis pruebas de política/inventario/compatibilidad/denegación y smoke del paquete, sin nuevos deps. CI pendiente y suite local no ejecutada. La aceptación real requerirá validar procesos reales y gates. Siguiente: 5.A.2, resolución de capacidades y requisitos. No se altera MemoryProvider, journal ni API de Pi.

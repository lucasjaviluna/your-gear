# Hito 11 — UX & Developer Experience 2.0

## Contexto y decisión
Acordado el 9 de diciembre de 2026 después de una prueba humana del producto instalado: wizard confuso, errores sin recuperación clara, selección/confirmación doble, flechas y scroll poco intuitivos, YTK no instalable desde el asistente. CI sintético no equivale a aceptación UX. Mantener TypeScript/Node y core; preferir Pi Interactive extendido **si** las APIs públicas permiten control completo. Alternativa OpenTUI + React si falla la prueba. No migrar el core a Go/Rust por problemas de interacción.

## Incrementos y aceptación
| ID | Entrega verificable |
|---|---|
| 11.A | Preflight YTK antes de ofrecer instalación, diagnóstico accionable, continuar sin memoria. Verificar release 0.1.14, trust root independiente, firma, contrato nativo/MCP por plataforma y promover solo tras evidencia. |
| 11.B | Spike con Pi 1.6.0: editor, interceptar toda entrada, streaming de múltiples sesiones, eventos, gate/abort, footer/widgets, slash commands, ausencia de bypass (incluidos atajos, extensiones y herramientas nativas). Sin fork significativo. |
| 11.C | Spike OpenTUI con mismos escenarios, React, foco, scroll, pegado, resize, y paquete instalado en Windows/Linux/macOS. Validar dependencias nativas. |
| 11.D | ADR con comparación reproducible, decisión y contrato tipado de presentación; estrategia de coexistencia y rollback. |
| 11.E | Conversación principal, editor multilínea, historial y navegación consistente, streaming y cancelación; continuidad contextual explícita sin inventar persistencia. |
| 11.F | Estado compacto: modo, modelo, memoria, fase, clasificación, agente, progreso y tokens reportados; sin saturar pantalla. |
| 11.G | Revisión legible, selección y Enter para gates rutinarios cuando sea seguro; confirmación reforzada para alto riesgo; rechazo por defecto, revalidación, sin ampliar autoridad ni replay. |
| 11.H | Wizard: bienvenida, auth, modelo, memoria opcional, preferencias, verificación; volver/omitir/reintentar sin pérdida ni credenciales en logs. |
| 11.I | Detectar, instalar versión aprobada, inicializar/reutilizar DB, registrar, probe, activar con gates; desactivar sin eliminar datos ni instrucciones/herramientas en nuevas ejecuciones; reactivar conservando DB. |
| 11.J | Comandos slash y Settings con búsqueda, ayuda, scopes, historial, recuperación; mantener CLI no interactiva. |
| 11.K | Métricas por sesión/tarea/agente/modelo, tiempos, reintentos y trazas; uso desconocido explícito y sin costos inventados de suscripción. |
| 11.L | PTY, E2E y piloto humano sobre paquete instalado en los tres OS, con y sin SDD/YTK; evidencias y decisión humana de distribución. |

## Principios de interacción
Conversación primero; footer de estado, widgets durante trabajo y paneles bajo demanda. Flechas según foco, Enter selecciona, Esc vuelve/cancela, Tab cambia foco, PgUp/PgDn y mouse cuando soportado; F-keys nunca obligatorias en el diseño final. Todo error presenta causa conocida, impacto comprobable y acciones siguientes; no prometer rollback ni ausencia de efectos si no hay evidencia. Un único dueño de ejecución: todo prompt pasa por Gear Application, no por un agente Pi paralelo. Las aprobaciones, locks, journals, límites, aislamiento, conectores, políticas y cancelación siguen en dominio.

## 11.A — corte inicial
El catálogo de Gear sigue en 0.1.13, sin release aprobada; YTK publicó [0.1.14](https://github.com/lucasjaviluna/your-team-knowledge/releases/tag/v0.1.14) el 8/12 con assets Linux amd64, Windows amd64 y macOS arm64. No se deriva una raíz de confianza del .pub ni de la nota de release. Verificar fingerprint por canal independiente y compatibilidad de schema/protocolo, init/storage-doctor, MCP y mantenimiento en binarios distribuidos. Hasta entonces se conserva el bloqueo, sin cambiar el catálogo de ejecución ni los pins históricos. Primer corte: preflight compartido con instalador, aviso antes de ofrecer instalar, guard en wizard sin invocar componente, salida explícita y flechas verticales en selector auth. No es el wizard final; F-keys y doble confirmación se revisan en 11.G/H. CI y piloto pendientes.

## Gate de aceptación de producto
Complementar [preproducción](../pre-production.md) y sus requisitos existentes. Ejecutar desde paquete distribuido en terminales reales (Windows Terminal/VS Code, Linux, macOS). PTY: teclas, scroll, pegado, resize, cancelación, foco y salida/restauración de terminal. Pruebas humanas: onboarding limpio y existente sin docs, auth autorizada, YTK instalado y externo, fallo recuperable, uso sin memoria, desactivar/reactivar conservando DB, tarea simple y compleja SDD, aprobación/rechazo, cancelación, recuperación y consulta de tokens. Objetivos: cero callejones sin salida; cero F-keys obligatorias; una confirmación por decisión rutinaria sin regresión de seguridad; feedback visual objetivo <100 ms medido, no supuesto; cero pérdida de datos al suspender memoria. Registrar versión, entorno, pasos, evidencia y fallos, sin datos sensibles. No cerrar por CI verde ni pruebas sintéticas.

## Agrupación de entregas
Por decisión del usuario: #96 = 11.A/B/C; siguientes PRs = 11.D/E/F, 11.G/H/I, 11.J/K/L. Los incrementos se agrupan para revisión, no se omiten dependencias ni criterios individuales. Prototipos y protocolo reproducible en [11.B/C](../spikes/ux-11-b-c.md). No declarar B/C aceptados sin ejecutar las interfaces reales y comprobar rutas de bypass, ni A cerrado sin la promoción independiente de YTK.

## 11.D/E/F — corte experimental
[#96](https://github.com/lucasjaviluna/your-gear/pull/96) integrado; CI 48219614141 exitoso. [ADR-007](../decisions/ADR-007-conversation-experience.md) decide separación, no runtime definitivo. Modo explícito `your-gear tui --conversation --preview` (offline) y `your-gear tui --conversation --auto` (tareas reales, permisos actuales). `--conversation` debe ser primer flag. Enter envía; Alt+Enter intenta nueva línea según terminal, pegado completo se añade al final del editor, PgUp/PgDn revisan transcript, Tab conserva vistas, Ctrl+C cancela. Historial visual de ocho solicitudes anteriores más actual, solo memoria del proceso; no aporta contexto conversacional. Tokens parciales y estado YTK de diagnóstico se distinguen de salud real. Las métricas son por invocación, no costo ni total de sesión. Gate anterior y wizard intactos. No se ha comprobado comportamiento real del Editor, cursor, scroll con mouse, ni pruebas multiplataforma. Pruebas unitarias de proyección y regresión añadidas. Salir y ejecutar `your-gear tui` recupera modo anterior; no se cambia default ni distribución.

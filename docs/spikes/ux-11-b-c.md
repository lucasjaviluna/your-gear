# 11.B / 11.C — comparación reproducible de TUI
Estado: código de laboratorio en revisión, **no ejecutado en terminal real**. No se incorpora al binario ni se cambia el lockfile/producto. Fixture compartido sin LLM, red, herramientas, credenciales ni efectos externos. No es un adaptador de producción ni demuestra cumplimiento de políticas reales.

## Pi Interactive (11.B)
La extensión [extension.mjs](../../spikes/ux/pi/extension.mjs) explora input handled, widget/status, mensajes sin triggerTurn, selector seguro por defecto y comandos propios. Hook user_bash devuelve un resultado bloqueado y tool_call rechaza. La documentación actual de Pi indica que comandos de extensión se resuelven antes de input y que shell tiene ruta separada. Por tanto interceptar input **no basta** para afirmar control total. Se debe comprobar exactamente 1.6.0, incluyendo /new, /resume, /reload, /login, !/!!, teclas de steering, compaction, extensiones y skills. No autorizar uso real hasta impedir toda ruta de efectos nativa o redirigirla a Gear. API de streaming de mensajes externos y cancelación mientras input espera diálogo requieren validación; no asumir que /gear-cancel funciona mientras Pi está ocupado.

Ensayo manual **solo en VM descartable sin credenciales, sin proyectos, red bloqueada**. Instalar dependencias antes de desconectar, copiar los archivos del spike y usar el ejecutable Pi 1.6.0 instalado por Gear. Desde la VM verificar pi --version y pi --help; si los flags están disponibles, lanzar desde un cwd vacío con rutas absolutas:
```
pi --no-session --no-tools --no-extensions --no-skills --no-prompt-templates -e /ruta/spikes/ux/pi/extension.mjs
```
No ejecutar en perfil habitual: el spike no controla todos los comandos nativos. Si Pi exige modelo/autenticación para iniciar incluso sin inferencia, registrar bloqueo; no agregar credenciales reales para sortearlo. Si el loader no acepta .mjs, registrar y comprobar formato soportado de extensión (copiar a .ts dentro del mismo directorio). La prueba final debe construir una sesión SDK controlada y verificar explícitamente la superficie de comandos.

## OpenTUI (11.C)
[app.tsx](../../spikes/ux/opentui/app.tsx): React, scrollbox sticky, textarea multilínea, foco, selector, status, streaming fixture. Dependencias exactas directas aisladas; no se ha generado lockfile ni comprobado instalación. Se eligió Bun para no aumentar Node >=22 de Gear; OpenTUI actual requiere Bun o Node moderno con FFI según versión. Validar 0.5.11 en cada plataforma; si no está disponible, registrar bloqueo y revisar pin antes de cambiarlo.
```
cd spikes/ux/opentui
bun install
bun run start
```
Conservar bun.lock producido para reproducibilidad en un siguiente corte tras validar dependencias. No distribuir el spike dentro del release de Gear.

## Escenarios idénticos (por plataforma)
| ID | Acción | Evidencia requerida |
|---|---|---|
| U01 | Enviar texto multilínea/pegar | Una solicitud; texto intacto; sin inferencia |
| U02 | Rechazar plan | Sin chunks de executor; sesión utilizable |
| U03 | Aprobar con flechas/Enter | 24 chunks; status cambia por fase |
| U04 | Cancelar durante gate/stream | Termina fixture, no más chunks, siguiente prompt funciona |
| U05 | Intentar segundo prompt | No hay ejecución concurrente |
| U06 | Scroll anterior/durante stream, resize | Contenido y foco recuperables |
| U07 | Comandos y shell nativos (Pi) | Cero ejecución fuera de Gear; bloqueo si no demostrable |
| U08 | Cerrar normal y cancelar | Terminal restaurada; no proceso colgado |
| U09 | Instalación | Windows x64, Linux x64, macOS arm64; versiones, dependencia nativa, tamaño, tiempo |
| U10 | Integración futura con ApplicationPorts | Prompt/eventos/gates/abort reales; no duplicar propietario ni permisos |

Ejecutar fixture común: `node --test spikes/ux/shared/fixture.test.mjs`. Esto solo acredita comportamiento simulado, no los adaptadores. Registrar resultados PASS/FAIL/BLOCKED por ID y SO con commit, versiones, terminal, pasos y evidencia. Comparar especialmente scroll, recuperación y coste de mantener un fork. Decisión 11.D bloqueada hasta obtener evidencia suficiente: Pi preferido si controla toda entrada/efectos mediante APIs públicas, OpenTUI si no; medir también impacto de segundo runtime y distribución.

## Fuentes
- https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md (documentación rama main, no garantía de 1.6.0).
- https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md
- https://opentui.com/docs/bindings/react/
- https://opentui.com/docs/components/textarea/
- https://opentui.com/docs/components/scrollbox/
- https://opentui.com/docs/getting-started/runtime-support/

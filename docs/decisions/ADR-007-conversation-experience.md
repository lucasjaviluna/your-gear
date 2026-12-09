# ADR-007 — Presentación conversacional y decisión de runtime por evidencia

Estado: arquitectura de separación aceptada para el incremento; selección tecnológica final **pendiente** de 11.B/C. No se acepta un fork de Pi ni una migración de lenguaje sin evidencia.

## Decisión
Mantener TypeScript, Node y ApplicationPorts como frontera de ejecución. Solo runApplication posee el workflow; TuiSession conserva el dueño único, gates con identidad, cancelación y espera de cleanup. Los renderizadores observan una proyección sin autoridad. Los mensajes anteriores se muestran localmente, no se reinyectan como contexto. No persistir contenido de la nueva vista ni habilitar tools/commands del host Pi.

11.E/F: crear una variante optativa de la TUI existente mediante las primitivas públicas de Pi (editor multilínea y renderizador actual), conversación a ancho completo y estado compacto. Conserva vistas de plan, historial de workflows, métricas, settings y gate anterior. Es una vertical slice reutilizable para validar diseño y contrato, no la adopción definitiva de Pi Coding Agent Interactive. La alternativa OpenTUI permanece en evaluación; sus requisitos de runtime y empaquetado no están demostrados.

## Evidencia y condiciones
#96 integrado en main 340fed21; CI del head e13535e (48219614141) exitoso. No acredita ejecución real de los spikes. Según documentación actual de Pi, el modo main-screen conserva scrollback y alt-screen ofrece ScrollView y Editor; las APIs de extensiones no garantizan interceptar todos los comandos nativos. OpenTUI requiere validación de FFI/runtime en plataformas objetivo. Referencias: https://github.com/earendil-works/pi/blob/main/packages/tui/README.md y https://opentui.com/docs/getting-started/runtime-support/.

Antes de promover nueva interfaz: U01–U10 de 11.B/C, cero bypass, matriz instalada, comparación de foco/scroll y mantenimiento, decisión explícita. El incremento no pretende resolver mouse, confirmaciones, wizard o YTK. Rollback: omitir --conversation; no cambia config, registro ni formato de almacenamiento.

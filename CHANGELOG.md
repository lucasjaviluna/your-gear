# Changelog

Este archivo registra versiones candidatas y cambios relevantes para operadores. Las versiones previas a 1.0 no prometen estabilidad de API o formato fuera de los contratos explícitos. No confundir una entrada con una publicación.

## [0.1.0-rc.1] — candidata, no publicada

- Primer candidato de distribución privada por tarball npm, con manifest de integridad, verificación de reproducibilidad y ensayo de actualización/rollback.
- Incluye capacidades integradas hasta Hito 9: ejecución direct/auto/task, SDD experimental, herramientas con gates, conectores opcionales, memoria y RAG de laboratorio, límites/reintentos, recuperación, telemetría y TUI.
- CLI y TUI comparten el runner. Se preservan contratos de configuración y formatos de almacenamiento existentes; no hay migración automática de datos en esta versión.
- Hardening 10.B: rutas y enlaces, revalidación de aprobaciones, sesiones acotadas al reabrir, protección de terminal y redacción de diagnósticos.
- Validación 10.C: baseline sintético multiplataforma, checklist de evidencia fail-closed y runbooks de piloto/soporte. Licencias, auditoría externa de vulnerabilidades, aceptación con modelos/terminales/conectores reales y decisión de distribución siguen pendientes.

## [0.0.0] — baseline de desarrollo

Scaffold y entregas incrementales Hitos 0–9. Baseline de ensayo de distribución: commit 1fe48d9df3b3c27c0f97cc33ab23ca2943916ea5 (PR #59).
